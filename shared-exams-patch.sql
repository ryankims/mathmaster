-- MathMaster 6학년 공용 시험지. 기존 프로젝트에 실행. 시험지/답안/계정 유지.

begin;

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

commit;
