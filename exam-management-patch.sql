-- MathMaster: 안전한 평가 삭제. 기존 프로젝트에서 한 번 실행.
begin;
create or replace function public.ma_delete_exam(t text,eid uuid)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts; e exams;
begin
  a:=who(t);
  if a.role<>'teacher' then raise exception '권한 없음'; end if;
  select * into e from exams where id=eid and teacher=a.id for update;
  if e.id is null then raise exception '권한 없음'; end if;
  if e.distributed then raise exception '먼저 배포를 중지하세요'; end if;
  if exists(select 1 from attempts where exam=eid) then
    raise exception '학생의 임시 저장 또는 제출 기록이 있는 평가는 삭제할 수 없습니다';
  end if;
  delete from exams where id=eid and teacher=a.id;
end;
$$;
revoke all on function public.ma_delete_exam(text,uuid) from public,authenticated;
grant execute on function public.ma_delete_exam(text,uuid) to anon;
commit;
