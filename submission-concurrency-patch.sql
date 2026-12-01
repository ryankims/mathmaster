-- v0.9 제출 동시성 보완. v0.6 통합 SQL 적용 후 실행.
-- 기존 답안/시험지/계정/배포 상태는 수정하지 않습니다.
begin;
create or replace function public.ma_save(t text,eid uuid,payload jsonb,finish boolean)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams; x attempts; d exam_distributions;
begin
  a:=who(t); if a.role<>'student' then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and ma_can_share(teacher,a.owner) for share;
  if e.id is null then raise exception '권한 없음'; end if;
  -- Finalize before taking the shared distribution lock, avoiding lock upgrades.
  perform ma_finalize_due(eid,a.owner);
  select * into d from exam_distributions where exam=eid and teacher=a.owner for share;
  select * into x from attempts where exam=eid and student=a.id for update;
  if x.submitted is not null then return jsonb_build_object('submitted',x.submitted,'result',x.result,'auto_submitted',x.auto_submitted,'accepted',false); end if;
  if d.ended_at is not null then raise exception '종료된 평가입니다'; end if;
  if d.closing_at is not null and d.closing_at<=clock_timestamp() then raise exception '평가 종료 처리 중입니다. 저장된 답안으로 자동 채점됩니다'; end if;
  if not coalesce(d.enabled,false) and (d.closing_at is null or x.student is null) then raise exception '평가 배포가 중지되었습니다'; end if;
  if jsonb_typeof(payload) is distinct from 'array' then raise exception '답안 데이터 형식 오류'; end if;
  if jsonb_array_length(payload)<>jsonb_array_length(e.questions) then raise exception '답안 문항 수 불일치'; end if;
  if length(payload::text)>4000000 then raise exception '손글씨 포함 답안 저장 용량 한도 초과'; end if;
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
revoke all on function public.ma_save(text,uuid,jsonb,boolean) from public,authenticated;
grant execute on function public.ma_save(text,uuid,jsonb,boolean) to anon;
notify pgrst,'reload schema';
commit;
