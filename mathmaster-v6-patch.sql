-- MathMaster v0.6: 기존 시험지 공유, 종료 기능, 학생 명단을 안전하게 적용합니다.
-- 기존 계정/시험지/제출 기록/학급별 배포 상태는 유지합니다.
begin;
alter table assessment_private.exams add column if not exists distributed boolean not null default false;
-- MathMaster 6학년 공용 시험지. 기존 프로젝트에 실행. 시험지/답안/계정 유지.

create table if not exists assessment_private.exam_distributions(
  exam uuid not null references assessment_private.exams(id) on delete cascade,
  teacher uuid not null references assessment_private.accounts(id),
  enabled boolean not null default false,
  primary key(exam,teacher)
);
alter table assessment_private.exam_distributions enable row level security;
revoke all on assessment_private.exam_distributions from public,anon,authenticated;
insert into assessment_private.exam_distributions(exam,teacher,enabled)
select id,teacher,distributed from assessment_private.exams
on conflict(exam,teacher) do nothing;

create or replace function assessment_private.ma_can_share(creator uuid, classroom uuid)
returns boolean language sql stable security definer
set search_path=pg_catalog,assessment_private as $$
  select creator=classroom or exists(
    select 1 from accounts p, accounts c
    where p.id=creator and c.id=classroom
      and p.role='teacher' and c.role='teacher'
      and p.login in ('60100','60200','60300','60400','60500')
      and c.login in ('60100','60200','60300','60400','60500')
  )
$$;
revoke all on function assessment_private.ma_can_share(uuid,uuid) from public,anon,authenticated;

create or replace function public.ma_list(t text)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; class_id uuid;
begin
  a:=who(t);
  class_id:=case when a.role='teacher' then a.id else a.owner end;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',e.id,'title',e.title,'submitted',x.submitted,
      'distributed',coalesce(d.enabled,false),
      'is_owner',a.role='teacher' and e.teacher=a.id,
      'can_delete',a.role='teacher' and e.teacher=a.id
        and not exists(select 1 from exam_distributions dd where dd.exam=e.id and dd.enabled)
        and not exists(select 1 from attempts xx where xx.exam=e.id),
      'creator',case when a.role='teacher' then p.name end
    ) order by e.created desc)
    from exams e
    join accounts p on p.id=e.teacher
    left join exam_distributions d on d.exam=e.id and d.teacher=class_id
    left join attempts x on x.exam=e.id and x.student=a.id
    where ma_can_share(e.teacher,class_id)
      and (a.role='teacher' or coalesce(d.enabled,false) or x.submitted is not null)
  ),'[]'::jsonb);
end;
$$;

create or replace function public.ma_open(t text,eid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams; x attempts; class_id uuid;
begin
  a:=who(t);
  class_id:=case when a.role='teacher' then a.id else a.owner end;
  select * into e from exams where id=eid and ma_can_share(teacher,class_id);
  if e.id is null then raise exception '권한 없음'; end if;
  select * into x from attempts where exam=eid and student=a.id;
  if a.role='student' and x.submitted is null and not exists(
    select 1 from exam_distributions where exam=eid and teacher=class_id and enabled
  ) then raise exception '현재 배포되지 않은 평가입니다'; end if;
  return jsonb_build_object('title',e.title,'instruction',e.instruction,
    'questions',e.questions,'work',x.work,'submitted',x.submitted,'result',x.result);
end;
$$;

create or replace function public.ma_save(t text,eid uuid, payload jsonb, finish boolean) returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions as $$declare a accounts; e exams; x attempts; i int; j int; ok boolean; v text; r jsonb:='[]'; begin a:=who(t); if a.role<>'student' then raise exception '권한 없음'; end if; select * into e from exams where id=eid and ma_can_share(teacher,a.owner) for share; if e.id is null then raise exception '권한 없음'; end if; if jsonb_array_length(payload)<>jsonb_array_length(e.questions) or length(payload::text)>4000000 then raise exception '답안 형식 오류'; end if; insert into attempts(exam,student) values(eid,a.id) on conflict do nothing; select * into x from attempts where exam=eid and student=a.id for update; if x.submitted is not null then return jsonb_build_object('submitted',x.submitted,'result',x.result); end if; if not exists(select 1 from exam_distributions where exam=eid and teacher=a.owner and enabled) then raise exception '평가 배포가 중지되었습니다. 작성 내용은 이 기기에 임시 저장됩니다'; end if; if finish then for i in 0..jsonb_array_length(e.keys)-1 loop ok:=true; for j in 0..jsonb_array_length(e.keys->i)-1 loop v:=trim(coalesce(payload->i->'answers'->>j,'')); if v !~ '^[+-]?[0-9]+(\.[0-9]+)?$' or length(v)>50 then ok:=false; elsif v::numeric<>(e.keys->i->>j)::numeric then ok:=false; end if; end loop; r:=r||jsonb_build_array(ok); end loop; update attempts set work=payload,submitted=now(),result=r,updated=now() where exam=eid and student=a.id returning * into x; else update attempts set work=payload,updated=now() where exam=eid and student=a.id; end if; return jsonb_build_object('submitted',x.submitted,'result',x.result); end$$;

create or replace function public.ma_report(t text,eid uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions as $$declare a accounts; begin a:=who(t); if a.role<>'teacher' or not exists(select 1 from exams where id=eid and ma_can_share(teacher,a.id)) then raise exception '권한 없음'; end if; return coalesce((select jsonb_agg(jsonb_build_object('name',s.name,'login',s.login,'submitted',x.submitted,'result',x.result,'work',case when x.submitted is not null then x.work end) order by s.login) from accounts s left join attempts x on x.student=s.id and x.exam=eid where s.owner=a.id and s.role='student'),'[]'); end$$;

create or replace function public.ma_distribute(t text,eid uuid,enabled boolean)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams;
begin
  a:=who(t);
  if a.role<>'teacher' or enabled is null then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and ma_can_share(teacher,a.id) for update;
  if e.id is null then raise exception '권한 없음'; end if;
  insert into exam_distributions(exam,teacher,enabled)
  values(eid,a.id,enabled)
  on conflict(exam,teacher) do update set enabled=excluded.enabled;
end;
$$;

create or replace function public.ma_delete_exam(t text,eid uuid)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams;
begin
  a:=who(t);
  if a.role<>'teacher' then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and teacher=a.id for update;
  if e.id is null then raise exception '시험지 등록 담임만 삭제할 수 있습니다'; end if;
  if exists(select 1 from exam_distributions where exam=eid and enabled) then
    raise exception '모든 학급의 배포를 중지해야 삭제할 수 있습니다';
  end if;
  if exists(select 1 from attempts where exam=eid) then
    raise exception '학생 작성 기록이 있는 시험지는 삭제할 수 없습니다';
  end if;
  delete from exams where id=eid and teacher=a.id;
end;
$$;

revoke all on function public.ma_list(text),public.ma_open(text,uuid),public.ma_save(text,uuid,jsonb,boolean),public.ma_report(text,uuid),public.ma_distribute(text,uuid,boolean),public.ma_delete_exam(text,uuid) from public,authenticated;

grant execute on function public.ma_list(text),public.ma_open(text,uuid),public.ma_save(text,uuid,jsonb,boolean),public.ma_report(text,uuid),public.ma_distribute(text,uuid,boolean),public.ma_delete_exam(text,uuid) to anon;
-- MathMaster: 학급별 평가 종료 및 자동 제출. 공용 시험지 패치 적용 후 실행.

alter table assessment_private.exam_distributions add column if not exists closing_at timestamptz;
alter table assessment_private.exam_distributions add column if not exists ended_at timestamptz;
alter table assessment_private.attempts add column if not exists auto_submitted boolean not null default false;

create or replace function assessment_private.ma_blank(q jsonb)
returns jsonb language sql immutable set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'answers',(select coalesce(jsonb_agg(''::text),'[]'::jsonb) from jsonb_array_elements(v->'units')),
    'text','','strokes','[]'::jsonb) order by n),'[]'::jsonb)
  from jsonb_array_elements(q) with ordinality as z(v,n)
$$;

create or replace function assessment_private.ma_grade(k jsonb,p jsonb)
returns jsonb language plpgsql immutable set search_path=pg_catalog as $$
declare i int; j int; v text; ok boolean; r jsonb:='[]';
begin
  for i in 0..jsonb_array_length(k)-1 loop
    ok:=true;
    for j in 0..jsonb_array_length(k->i)-1 loop
      v:=trim(coalesce(p->i->'answers'->>j,''));
      if v !~ '^[+-]?[0-9]+(\.[0-9]+)?$' or length(v)>50 then ok:=false;
      elsif v::numeric<>(k->i->>j)::numeric then ok:=false; end if;
    end loop;
    r:=r||jsonb_build_array(ok);
  end loop;
  return r;
end;
$$;

create or replace function assessment_private.ma_finalize_due(eid uuid,cid uuid)
returns boolean language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare e exams; d exam_distributions;
begin
  if not exists(select 1 from exam_distributions where exam=eid and teacher=cid and closing_at<=clock_timestamp() and ended_at is null) then return false; end if;
  select * into e from exams where id=eid for share;
  select * into d from exam_distributions where exam=eid and teacher=cid for update;
  if d.closing_at is null or d.closing_at>clock_timestamp() or d.ended_at is not null then return false; end if;
  update attempts x set
    work=case when jsonb_array_length(x.work)=jsonb_array_length(e.questions) then x.work else ma_blank(e.questions) end,
    result=ma_grade(e.keys,x.work), submitted=d.closing_at, auto_submitted=true, updated=clock_timestamp()
  where x.exam=eid and x.submitted is null and exists(
    select 1 from accounts a where a.id=x.student and a.role='student' and a.owner=cid
  );
  update exam_distributions set ended_at=d.closing_at,enabled=false where exam=eid and teacher=cid;
  return true;
end;
$$;

create or replace function assessment_private.ma_finalize_class(cid uuid)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare item record;
begin
  for item in select exam from exam_distributions where teacher=cid and closing_at<=clock_timestamp() and ended_at is null order by exam loop
    perform ma_finalize_due(item.exam,cid);
  end loop;
end;
$$;

create or replace function public.ma_end_exam(t text,eid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams; d exam_distributions;
begin
  a:=who(t);
  if a.role<>'teacher' then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and ma_can_share(teacher,a.id) for update;
  if e.id is null then raise exception '권한 없음'; end if;
  select * into d from exam_distributions where exam=eid and teacher=a.id for update;
  if d.ended_at is not null or d.closing_at is not null then
    return jsonb_build_object('closing_at',d.closing_at,'ended_at',d.ended_at);
  end if;
  if d.exam is null then raise exception '먼저 평가를 배포하세요'; end if;
  update exam_distributions set enabled=false,closing_at=clock_timestamp()+interval '10 seconds'
    where exam=eid and teacher=a.id returning * into d;
  return jsonb_build_object('closing_at',d.closing_at,'ended_at',d.ended_at);
end;
$$;

create or replace function public.ma_distribute(t text,eid uuid,enabled boolean)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams; d exam_distributions;
begin
  a:=who(t);
  if a.role<>'teacher' or enabled is null then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and ma_can_share(teacher,a.id) for update;
  if e.id is null then raise exception '권한 없음'; end if;
  select * into d from exam_distributions where exam=eid and teacher=a.id for update;
  if d.closing_at is not null or d.ended_at is not null then raise exception '종료한 평가는 다시 배포할 수 없습니다'; end if;
  insert into exam_distributions(exam,teacher,enabled) values(eid,a.id,enabled)
  on conflict(exam,teacher) do update set enabled=excluded.enabled;
end;
$$;

create or replace function public.ma_list(t text)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; class_id uuid;
begin
  a:=who(t); class_id:=case when a.role='teacher' then a.id else a.owner end;
  perform ma_finalize_class(class_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',e.id,'title',e.title,'submitted',x.submitted,
      'distributed',coalesce(d.enabled,false),'closing_at',d.closing_at,'ended_at',d.ended_at,
      'is_owner',a.role='teacher' and e.teacher=a.id,
      'can_delete',a.role='teacher' and e.teacher=a.id
        and not exists(select 1 from exam_distributions dd where dd.exam=e.id and (dd.enabled or dd.closing_at is not null))
        and not exists(select 1 from attempts xx where xx.exam=e.id),
      'creator',case when a.role='teacher' then p.name end
    ) order by e.created desc)
    from exams e join accounts p on p.id=e.teacher
    left join exam_distributions d on d.exam=e.id and d.teacher=class_id
    left join attempts x on x.exam=e.id and x.student=a.id
    where ma_can_share(e.teacher,class_id)
      and (a.role='teacher' or coalesce(d.enabled,false) or x.submitted is not null)
  ),'[]'::jsonb);
end;
$$;

create or replace function public.ma_open(t text,eid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams; x attempts; d exam_distributions; class_id uuid;
begin
  a:=who(t); class_id:=case when a.role='teacher' then a.id else a.owner end;
  select * into e from exams where id=eid and ma_can_share(teacher,class_id) for share;
  if e.id is null then raise exception '권한 없음'; end if;
  perform ma_finalize_due(eid,class_id);
  if a.role='student' then
    select * into d from exam_distributions where exam=eid and teacher=class_id for update;
    select * into x from attempts where exam=eid and student=a.id;
    if x.submitted is null then
      if not coalesce(d.enabled,false) or d.closing_at is not null then raise exception '현재 응시할 수 없는 평가입니다'; end if;
      insert into attempts(exam,student,work) values(eid,a.id,ma_blank(e.questions)) on conflict do nothing;
      select * into x from attempts where exam=eid and student=a.id;
    end if;
  end if;
  return jsonb_build_object('title',e.title,'instruction',e.instruction,'questions',e.questions,
    'work',x.work,'submitted',x.submitted,'result',x.result,'auto_submitted',x.auto_submitted);
end;
$$;

create or replace function public.ma_status(t text,eid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; d exam_distributions; x attempts;
begin
  a:=who(t);
  if a.role<>'student' or not exists(select 1 from exams where id=eid and ma_can_share(teacher,a.owner)) then raise exception '권한 없음'; end if;
  perform ma_finalize_due(eid,a.owner);
  select * into d from exam_distributions where exam=eid and teacher=a.owner;
  select * into x from attempts where exam=eid and student=a.id;
  return jsonb_build_object('distributed',coalesce(d.enabled,false),'closing_at',d.closing_at,'ended_at',d.ended_at,
    'submitted',x.submitted,'result',x.result,'auto_submitted',x.auto_submitted);
end;
$$;

create or replace function public.ma_save(t text,eid uuid,payload jsonb,finish boolean)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams; x attempts; d exam_distributions;
begin
  a:=who(t); if a.role<>'student' then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and ma_can_share(teacher,a.owner) for share;
  if e.id is null then raise exception '권한 없음'; end if;
  select * into d from exam_distributions where exam=eid and teacher=a.owner for update;
  if d.closing_at is not null and d.closing_at<=clock_timestamp() then
    perform ma_finalize_due(eid,a.owner);
    select * into d from exam_distributions where exam=eid and teacher=a.owner;
  end if;
  select * into x from attempts where exam=eid and student=a.id for update;
  if x.submitted is not null then return jsonb_build_object('submitted',x.submitted,'result',x.result,'auto_submitted',x.auto_submitted,'accepted',false); end if;
  if d.ended_at is not null then raise exception '종료된 평가입니다'; end if;
  if not coalesce(d.enabled,false) and (d.closing_at is null or x.student is null) then raise exception '평가 배포가 중지되었습니다'; end if;
  if jsonb_typeof(payload) is distinct from 'array' or jsonb_array_length(payload)<>jsonb_array_length(e.questions) or length(payload::text)>4000000 then raise exception '답안 형식 오류'; end if;
  insert into attempts(exam,student,work) values(eid,a.id,ma_blank(e.questions)) on conflict do nothing;
  if finish then
    update attempts set work=payload,submitted=clock_timestamp(),result=ma_grade(e.keys,payload),
      auto_submitted=(d.closing_at is not null),updated=clock_timestamp()
    where exam=eid and student=a.id returning * into x;
  else
    update attempts set work=payload,updated=clock_timestamp() where exam=eid and student=a.id;
  end if;
  return jsonb_build_object('submitted',x.submitted,'result',x.result,'auto_submitted',x.auto_submitted,'accepted',true);
end;
$$;

create or replace function public.ma_report(t text,eid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts;
begin
  a:=who(t);
  if a.role<>'teacher' or not exists(select 1 from exams where id=eid and ma_can_share(teacher,a.id)) then raise exception '권한 없음'; end if;
  perform ma_finalize_due(eid,a.id);
  return coalesce((select jsonb_agg(jsonb_build_object(
    'name',s.name,'login',s.login,'started',x.student is not null,'submitted',x.submitted,
    'auto_submitted',x.auto_submitted,'result',x.result,'work',case when x.submitted is not null then x.work end
  ) order by s.login) from accounts s left join attempts x on x.student=s.id and x.exam=eid
  where s.owner=a.id and s.role='student'),'[]'::jsonb);
end;
$$;

create or replace function public.ma_delete_exam(t text,eid uuid)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams;
begin
  a:=who(t); if a.role<>'teacher' then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and teacher=a.id for update;
  if e.id is null then raise exception '시험지 등록 담임만 삭제할 수 있습니다'; end if;
  if exists(select 1 from exam_distributions where exam=eid and (enabled or closing_at is not null)) then raise exception '배포 또는 종료 기록이 있는 시험지입니다'; end if;
  if exists(select 1 from attempts where exam=eid) then raise exception '학생 작성 기록이 있는 시험지는 삭제할 수 없습니다'; end if;
  delete from exams where id=eid and teacher=a.id;
end;
$$;
revoke all on function assessment_private.ma_blank(jsonb),assessment_private.ma_grade(jsonb,jsonb),assessment_private.ma_finalize_due(uuid,uuid),assessment_private.ma_finalize_class(uuid) from public,anon,authenticated;
revoke all on function public.ma_end_exam(text,uuid),public.ma_status(text,uuid),public.ma_distribute(text,uuid,boolean),public.ma_list(text),public.ma_open(text,uuid),public.ma_save(text,uuid,jsonb,boolean),public.ma_report(text,uuid),public.ma_delete_exam(text,uuid) from public,authenticated;
grant execute on function public.ma_end_exam(text,uuid),public.ma_status(text,uuid),public.ma_distribute(text,uuid,boolean),public.ma_list(text),public.ma_open(text,uuid),public.ma_save(text,uuid,jsonb,boolean),public.ma_report(text,uuid),public.ma_delete_exam(text,uuid) to anon;
create or replace function public.ma_roster(t text)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts;
begin
  a:=who(t);
  if a.role is distinct from 'teacher' then raise exception '권한 없음'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('login',s.login,'name',s.name) order by s.login)
    from accounts s where s.owner=a.id and s.role='student'),'[]'::jsonb);
end;
$$;
revoke all on function public.ma_roster(text) from public,authenticated;
grant execute on function public.ma_roster(text) to anon;
create or replace function public.ma_login(p_login text,p_password text) returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions as $$declare a accounts; t text; k text:=lower(trim(p_login)); lim login_limits; begin if k is null or p_password is null or length(k)>40 or octet_length(p_password)>72 then return jsonb_build_object('error','로그인 정보 오류'); end if; select * into a from accounts where login=k; if a.id is null then return jsonb_build_object('error','아이디 또는 비밀번호가 틀렸습니다'); end if; insert into login_limits(login) values(k) on conflict do nothing; select * into lim from login_limits where login=k for update; if lim.since<now()-interval '15 minutes' then update login_limits set failures=0,since=now() where login=k; lim.failures:=0; end if; if lim.failures>=8 then return jsonb_build_object('error','로그인 시도 횟수 초과. 15분 후 다시 시도하세요'); end if; if a.password_hash is distinct from extensions.crypt(p_password,a.password_hash) then update login_limits set failures=failures+1 where login=k; return jsonb_build_object('error','아이디 또는 비밀번호가 틀렸습니다'); end if; delete from login_limits where login=k; delete from sessions where expires<now(); t:=encode(extensions.gen_random_bytes(32),'hex'); insert into sessions(token_hash,account) values(extensions.digest(t,'sha256'),a.id); return jsonb_build_object('token',t,'id',a.id,'name',a.name,'role',a.role); end$$;
commit;
-- 적용 확인: 학급별 공용 시험지 수와 학생 계정 수 (비밀번호/답안 미포함).
select c.name as "학급",c.login as "담임 아이디",
  (select count(*) from assessment_private.exams e where assessment_private.ma_can_share(e.teacher,c.id)) as "공용 시험지 수",
  (select count(*) from assessment_private.accounts s where s.owner=c.id and s.role='student') as "학생 계정 수"
from assessment_private.accounts c
where c.role='teacher' and c.login in ('60100','60200','60300','60400','60500')
order by c.login;
