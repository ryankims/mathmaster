-- TEST PROJECT ONLY. Existing production records must remain untouched.
-- Requires v0.6 shared-exam schema and v0.8 report RPCs.
begin;
create table if not exists assessment_private.sync_receipts_v1(
 exam uuid not null, student uuid not null, request_id uuid not null,
 fingerprint bytea not null, version timestamptz not null, response jsonb not null,
 primary key(exam,student), foreign key(exam,student) references assessment_private.attempts(exam,student) on delete cascade
);
alter table assessment_private.sync_receipts_v1 enable row level security;
revoke all on assessment_private.sync_receipts_v1 from public,anon,authenticated;
-- No regrading existing attempts.
create or replace function assessment_private.ma_grade(k jsonb,p jsonb)
returns jsonb language plpgsql immutable set search_path=pg_catalog as $$
declare i int; j int; v text; ok boolean; r jsonb:='[]';
begin
  for i in 0..jsonb_array_length(k)-1 loop
    ok:=true;
    for j in 0..jsonb_array_length(k->i)-1 loop
      v:=regexp_replace(trim(coalesce(p->i->'answers'->>j,'')), '[[:space:]]*\.[[:space:]]*', '.', 'g');
      if v !~ '^[+-]?[0-9]+(\.[0-9]+)?$' or length(v)>50 then ok:=false;
      elsif v::numeric<>(k->i->>j)::numeric then ok:=false; end if;
    end loop;
    r:=r||jsonb_build_array(ok);
  end loop;
  return r;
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
  update exam_distributions set enabled=false,closing_at=clock_timestamp()+interval '45 seconds'
    where exam=eid and teacher=a.id returning * into d;
  return jsonb_build_object('closing_at',d.closing_at,'ended_at',d.ended_at);
end;
$$;
create or replace function public.ma_open_v1(t text,eid uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; info jsonb; stamp timestamptz; rid uuid;
begin
 a:=who(t); if a.role is distinct from 'student' then raise exception '권한 없음'; end if;
 info:=public.ma_open(t,eid);
 select x.updated,r.request_id into stamp,rid from attempts x
 left join sync_receipts_v1 r on r.exam=x.exam and r.student=x.student and r.version=x.updated
 where x.exam=eid and x.student=a.id;
 return info||jsonb_build_object('version',stamp,'last_request',rid);
end; $$;

create or replace function public.ma_sync_v1(t text,eid uuid,base_version timestamptz,rid uuid,changes jsonb,finish boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions
set statement_timeout='12s' as $$
declare a accounts; k jsonb; d exam_distributions; x attempts; r sync_receipts_v1;
 item jsonb; i int; n int; seen int[]:='{}'; merged jsonb; part jsonb;
 stamp timestamptz; graded jsonb; reply jsonb; fp bytea;
begin
 a:=who(t); if a.role is distinct from 'student' then raise exception '권한 없음'; end if;
 if rid is null or finish is null or base_version is null or jsonb_typeof(changes) is distinct from 'array' then raise exception '요청 형식 오류'; end if;
 if jsonb_array_length(changes)>10 or length(changes::text)>4000000 then raise exception '답안 용량 한도 초과'; end if;
 select e.keys into k from exams e where e.id=eid and ma_can_share(e.teacher,a.owner) for share;
 if not found then raise exception '권한 없음'; end if;
 n:=jsonb_array_length(k);
 perform ma_finalize_due(eid,a.owner);
 select * into d from exam_distributions where exam=eid and teacher=a.owner for share;
 select * into x from attempts where exam=eid and student=a.id for update;
 if not found then raise exception '먼저 평가를 열어 주세요'; end if;
 fp:=extensions.digest(convert_to(jsonb_build_array(base_version,finish,changes)::text,'UTF8'),'sha256');
 select * into r from sync_receipts_v1 where exam=eid and student=a.id;
 if r.request_id=rid then
   if r.fingerprint<>fp then raise exception '동일 요청 번호의 답안이 다릅니다'; end if;
   if r.version=x.updated then return r.response; end if;
 end if;
 if x.submitted is not null then return jsonb_build_object('submitted',x.submitted,'result',x.result,'auto_submitted',x.auto_submitted,'version',x.updated,'accepted',false); end if;
 if x.updated is distinct from base_version then return jsonb_build_object('conflict',true,'version',x.updated,'accepted',false); end if;
 if d.ended_at is not null or (d.closing_at is not null and d.closing_at<=clock_timestamp()) then raise exception '평가가 종료되었습니다'; end if;
 if not coalesce(d.enabled,false) and d.closing_at is null then raise exception '평가 배포가 중지되었습니다'; end if;
 if jsonb_typeof(x.work) is distinct from 'array' or jsonb_array_length(x.work)<>n then raise exception '기존 답안 형식 확인 필요'; end if;
 merged:=x.work;
 for item in select value from jsonb_array_elements(changes) loop
   if jsonb_typeof(item) is distinct from 'object' or coalesce(item->>'i','') !~ '^[0-9]$' then raise exception '문항 번호 오류'; end if;
   i:=(item->>'i')::int;
   if i>=n or i=any(seen) then raise exception '문항 번호 오류'; end if;
   seen:=array_append(seen,i); part:=item->'work';
   if jsonb_typeof(part) is distinct from 'object' or jsonb_typeof(part->'answers') is distinct from 'array'
     or jsonb_typeof(part->'text') is distinct from 'string' or jsonb_typeof(part->'strokes') is distinct from 'array' then raise exception '문항 답안 형식 오류'; end if;
   if jsonb_array_length(part->'answers')<>jsonb_array_length(k->i) then raise exception '정답 칸 수 오류'; end if;
   if exists(select 1 from jsonb_array_elements(part->'answers') as v(val) where jsonb_typeof(val)<>'string' or length(val#>>'{}')>200) then raise exception '숫자 답안 형식 오류'; end if;
   merged:=jsonb_set(merged,array[i::text],part,false);
 end loop;
 if length(merged::text)>4000000 then raise exception '전체 답안 용량 한도 초과'; end if;
 stamp:=greatest(clock_timestamp(),x.updated+interval '1 microsecond');
 if finish then
   graded:=ma_grade(k,merged);
   update attempts set work=merged,updated=stamp,submitted=stamp,result=graded,auto_submitted=(d.closing_at is not null) where exam=eid and student=a.id;
   reply:=jsonb_build_object('accepted',true,'version',stamp,'submitted',stamp,'result',graded,'auto_submitted',d.closing_at is not null);
 else
   update attempts set work=merged,updated=stamp where exam=eid and student=a.id;
   reply:=jsonb_build_object('accepted',true,'version',stamp,'submitted',null);
 end if;
 insert into sync_receipts_v1(exam,student,request_id,fingerprint,version,response) values(eid,a.id,rid,fp,stamp,reply)
 on conflict(exam,student) do update set request_id=excluded.request_id,fingerprint=excluded.fingerprint,version=excluded.version,response=excluded.response;
 return reply;
end; $$;
revoke all on function assessment_private.ma_grade(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.ma_open_v1(text,uuid),public.ma_sync_v1(text,uuid,timestamptz,uuid,jsonb,boolean) from public,authenticated;
grant execute on function public.ma_open_v1(text,uuid),public.ma_sync_v1(text,uuid,timestamptz,uuid,jsonb,boolean) to anon;
-- Explicit teacher recovery for unsubmitted attempts only. No installation-time record edits.
create table if not exists assessment_private.recovery_audit_v1(
  id uuid primary key default gen_random_uuid(),
  exam uuid not null, student uuid not null, teacher uuid not null,
  action text not null, prior_version timestamptz, performed_at timestamptz not null default now()
);
alter table assessment_private.recovery_audit_v1 enable row level security;
revoke all on assessment_private.recovery_audit_v1 from public,anon,authenticated;

create or replace function public.ma_teacher_draft_v1(t text,eid uuid,sid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $
declare a accounts; x attempts; q jsonb; student_name text;
begin
  a:=who(t);
  if a.role is distinct from 'teacher' then raise exception '권한 없음'; end if;
  select s.name into student_name from accounts s where s.id=sid and s.owner=a.id and s.role='student';
  if student_name is null then raise exception '우리 반 학생만 조회할 수 있습니다'; end if;
  select e.questions into q from exams e where e.id=eid and ma_can_share(e.teacher,a.id);
  if q is null then raise exception '권한 없음'; end if;
  select * into x from attempts where exam=eid and student=sid;
  if not found then raise exception '저장된 응시 기록 없음'; end if;
  return jsonb_build_object('name',student_name,'questions',q,'work',x.work,'result',x.result,'submitted',x.submitted,'version',x.updated);
end;
$;
create or replace function public.ma_teacher_finish_saved_v1(t text,eid uuid,sid uuid,expected_version timestamptz)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions
set statement_timeout='12s' as $
declare a accounts; x attempts; k jsonb; stamp timestamptz; graded jsonb;
begin
  a:=who(t);
  if a.role is distinct from 'teacher' or expected_version is null then raise exception '권한 없음'; end if;
  if not exists(select 1 from accounts s where s.id=sid and s.owner=a.id and s.role='student') then raise exception '우리 반 학생만 제출할 수 있습니다'; end if;
  select e.keys into k from exams e where e.id=eid and ma_can_share(e.teacher,a.id) for share;
  if not found then raise exception '권한 없음'; end if;
  perform 1 from exam_distributions where exam=eid and teacher=a.id for share;
  select * into x from attempts where exam=eid and student=sid for update;
  if not found then raise exception '저장된 응시 기록 없음'; end if;
  if x.submitted is not null then raise exception '이미 제출된 결과는 수정할 수 없습니다'; end if;
  if x.updated is distinct from expected_version then raise exception '학생 답안이 변경되었습니다. 저장 답안을 다시 확인하세요'; end if;
  if jsonb_typeof(x.work) is distinct from 'array' or jsonb_array_length(x.work)<>jsonb_array_length(k) then raise exception '저장 답안 형식 오류'; end if;
  graded:=ma_grade(k,x.work); stamp:=greatest(clock_timestamp(),x.updated+interval '1 microsecond');
  update attempts set result=graded,submitted=stamp,auto_submitted=true,updated=stamp where exam=eid and student=sid;
  insert into recovery_audit_v1(exam,student,teacher,action,prior_version,performed_at)
    values(eid,sid,a.id,'confirmed_saved_draft_submission',expected_version,stamp);
  return jsonb_build_object('submitted',stamp,'result',graded);
end;
$;
revoke all on function public.ma_teacher_draft_v1(text,uuid,uuid),public.ma_teacher_finish_saved_v1(text,uuid,uuid,timestamptz) from public,authenticated;
grant execute on function public.ma_teacher_draft_v1(text,uuid,uuid),public.ma_teacher_finish_saved_v1(text,uuid,uuid,timestamptz) to anon;

notify pgrst,'reload schema';
commit;
