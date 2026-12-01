-- MathMaster v0.8: 학급별 평가 결과 경량 조회 및 개별 풀이 조회.
-- v0.6 통합 패치 적용 후 실행. 기존 시험지/계정/답안 삭제 또는 변경 없음.
begin;
create or replace function public.ma_report_summary(t text,eid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; q jsonb;
begin
  a:=who(t);
  if a.role is distinct from 'teacher' then raise exception '권한 없음'; end if;
  select e.questions into q from exams e where e.id=eid and ma_can_share(e.teacher,a.id);
  if q is null then raise exception '시험지를 찾을 수 없거나 권한이 없습니다'; end if;
  perform ma_finalize_due(eid,a.id);
  return jsonb_build_object(
    'questions',(select coalesce(jsonb_agg(jsonb_build_object('number',v->'number') order by n),'[]'::jsonb)
      from jsonb_array_elements(q) with ordinality as z(v,n)),
    'students',(select coalesce(jsonb_agg(jsonb_build_object(
      'id',s.id,'name',s.name,'login',s.login,'started',x.student is not null,
      'submitted',x.submitted,'auto_submitted',coalesce(x.auto_submitted,false),
      'result',x.result,'updated',x.updated
    ) order by s.login),'[]'::jsonb)
    from accounts s left join attempts x on x.student=s.id and x.exam=eid
    where s.owner=a.id and s.role='student'));
end;
$$;

create or replace function public.ma_report_work(t text,eid uuid,sid uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; x attempts; q jsonb; student_name text;
begin
  a:=who(t);
  if a.role is distinct from 'teacher' then raise exception '권한 없음'; end if;
  select s.name into student_name from accounts s where s.id=sid and s.owner=a.id and s.role='student';
  if student_name is null then raise exception '우리 반 학생만 조회할 수 있습니다'; end if;
  select e.questions into q from exams e where e.id=eid and ma_can_share(e.teacher,a.id);
  if q is null then raise exception '시험지를 찾을 수 없거나 권한이 없습니다'; end if;
  perform ma_finalize_due(eid,a.id);
  select * into x from attempts where exam=eid and student=sid;
  if x.submitted is null then raise exception '아직 제출된 답안이 없습니다'; end if;
  return jsonb_build_object('name',student_name,'questions',q,'work',x.work,'result',x.result,'submitted',x.submitted);
end;
$$;
revoke all on function public.ma_report_summary(text,uuid),public.ma_report_work(text,uuid,uuid) from public,authenticated;
grant execute on function public.ma_report_summary(text,uuid),public.ma_report_work(text,uuid,uuid) to anon;
notify pgrst,'reload schema';
commit;
-- 학급별 등록 학생 수 및 제출 건수 확인 (계정 비밀번호와 개별 답안 미포함)
select c.login as "담임",c.name as "학급",
 (select count(*) from assessment_private.accounts s where s.owner=c.id and s.role='student') as "학생 수",
 (select count(*) from assessment_private.attempts x join assessment_private.accounts s on s.id=x.student where s.owner=c.id and x.submitted is not null) as "제출 건수"
from assessment_private.accounts c where c.role='teacher' and c.login in ('60100','60200','60300','60400','60500') order by c.login;
