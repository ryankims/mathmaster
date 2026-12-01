-- Emergency save optimization. Apply after the v0.6 shared-exam migration.
-- Replaces only the RPC; existing accounts, answers, results and distribution are preserved.
begin;
create or replace function public.ma_save(t text,eid uuid,payload jsonb,finish boolean)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions
set statement_timeout='12s'
as $$
declare
  a accounts;
  k jsonb;
  d exam_distributions;
  previous_submitted timestamptz;
  previous_result jsonb;
  previous_auto boolean;
  started boolean;
  stamp timestamptz;
  graded jsonb;
  auto_flag boolean;
begin
  a:=who(t);
  if a.role is distinct from 'student' then raise exception '권한 없음'; end if;

  -- Read only the small answer key, not the image-heavy question data.
  select e.keys into k from exams e
    where e.id=eid and ma_can_share(e.teacher,a.owner) for share;
  if not found then raise exception '권한 없음'; end if;

  perform ma_finalize_due(eid,a.owner);
  select * into d from exam_distributions
    where exam=eid and teacher=a.owner for share;

  -- Lock only this student's attempt and return only small metadata.
  select x.submitted,x.result,x.auto_submitted
    into previous_submitted,previous_result,previous_auto
    from attempts x where x.exam=eid and x.student=a.id for update;
  started:=found;
  if previous_submitted is not null then
    return jsonb_build_object('submitted',previous_submitted,'result',previous_result,
      'auto_submitted',previous_auto,'accepted',false);
  end if;
  if d.ended_at is not null then raise exception '종료된 평가입니다'; end if;
  if d.closing_at is not null and d.closing_at<=clock_timestamp() then
    raise exception '평가 종료 처리 중입니다. 저장된 답안으로 자동 채점됩니다';
  end if;
  if not coalesce(d.enabled,false) and (d.closing_at is null or not started) then
    raise exception '평가 배포가 중지되었습니다';
  end if;
  if jsonb_typeof(payload) is distinct from 'array' then raise exception '답안 데이터 형식 오류'; end if;
  if jsonb_array_length(payload)<>jsonb_array_length(k) then raise exception '답안 문항 수 불일치'; end if;
  if length(payload::text)>4000000 then raise exception '손글씨 포함 답안 저장 용량 한도 초과'; end if;

  -- Only create missing attempts. Never regenerate blank answers or read the exam images.
  if not started then
    insert into attempts(exam,student,work) values(eid,a.id,payload) on conflict do nothing;
    select x.submitted,x.result,x.auto_submitted
      into previous_submitted,previous_result,previous_auto
      from attempts x where x.exam=eid and x.student=a.id for update;
    if previous_submitted is not null then
      return jsonb_build_object('submitted',previous_submitted,'result',previous_result,
        'auto_submitted',previous_auto,'accepted',false);
    end if;
  end if;

  if finish then
    graded:=ma_grade(k,payload);
    stamp:=clock_timestamp();
    auto_flag:=d.closing_at is not null;
    update attempts set work=payload,submitted=stamp,result=graded,
      auto_submitted=auto_flag,updated=stamp where exam=eid and student=a.id;
    return jsonb_build_object('submitted',stamp,'result',graded,
      'auto_submitted',auto_flag,'accepted',true);
  else
    update attempts set work=payload,updated=clock_timestamp()
      where exam=eid and student=a.id;
    return jsonb_build_object('submitted',null,'result',null,'auto_submitted',false,'accepted',true);
  end if;
end;
$$;
revoke all on function public.ma_save(text,uuid,jsonb,boolean) from public,authenticated;
grant execute on function public.ma_save(text,uuid,jsonb,boolean) to anon;
notify pgrst,'reload schema';
notify pgrst,'reload config';
commit;
