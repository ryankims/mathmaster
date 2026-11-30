-- MathMaster 배포 기능: 기존 프로젝트에서 실행 (등록된 시험은 배포 대기로 전환, 답안 유지).

begin;

alter table assessment_private.exams add column if not exists distributed boolean not null default false;

create or replace function public.ma_list(t text) returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions as $$declare a accounts; begin a:=who(t); return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'submitted',x.submitted,'distributed',e.distributed) order by e.created desc) from exams e left join attempts x on x.exam=e.id and x.student=a.id where e.teacher=case when a.role='teacher' then a.id else a.owner end and (a.role='teacher' or e.distributed or x.submitted is not null)),'[]'); end$$;

create or replace function public.ma_open(t text,eid uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions as $$declare a accounts; e exams; x attempts; begin a:=who(t); select * into e from exams where id=eid and teacher=case when a.role='teacher' then a.id else a.owner end; if e.id is null then raise exception '권한 없음'; end if; select * into x from attempts where exam=eid and student=a.id; if a.role='student' and not e.distributed and x.submitted is null then raise exception '현재 배포되지 않은 평가입니다'; end if; return jsonb_build_object('title',e.title,'instruction',e.instruction,'questions',e.questions,'work',x.work,'submitted',x.submitted,'result',x.result); end$$;

create or replace function public.ma_save(t text,eid uuid, payload jsonb, finish boolean) returns jsonb language plpgsql security definer set search_path=pg_catalog,assessment_private,extensions as $$declare a accounts; e exams; x attempts; i int; j int; ok boolean; v text; r jsonb:='[]'; begin a:=who(t); if a.role<>'student' then raise exception '권한 없음'; end if; select * into e from exams where id=eid and teacher=a.owner for share; if e.id is null then raise exception '권한 없음'; end if; if jsonb_array_length(payload)<>jsonb_array_length(e.questions) or length(payload::text)>4000000 then raise exception '답안 형식 오류'; end if; insert into attempts(exam,student) values(eid,a.id) on conflict do nothing; select * into x from attempts where exam=eid and student=a.id for update; if x.submitted is not null then return jsonb_build_object('submitted',x.submitted,'result',x.result); end if; if not e.distributed then raise exception '평가 배포가 중지되었습니다. 작성 내용은 이 기기에 임시 저장됩니다'; end if; if finish then for i in 0..jsonb_array_length(e.keys)-1 loop ok:=true; for j in 0..jsonb_array_length(e.keys->i)-1 loop v:=trim(coalesce(payload->i->'answers'->>j,'')); if v !~ '^[+-]?[0-9]+(\.[0-9]+)?$' or length(v)>50 then ok:=false; elsif v::numeric<>(e.keys->i->>j)::numeric then ok:=false; end if; end loop; r:=r||jsonb_build_array(ok); end loop; update attempts set work=payload,submitted=now(),result=r,updated=now() where exam=eid and student=a.id returning * into x; else update attempts set work=payload,updated=now() where exam=eid and student=a.id; end if; return jsonb_build_object('submitted',x.submitted,'result',x.result); end$$;

create or replace function public.ma_distribute(t text,eid uuid, enabled boolean)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare a accounts;
begin
  a:=who(t);
  if a.role<>'teacher' or enabled is null then raise exception '권한 없음'; end if;
  update exams set distributed=enabled where id=eid and teacher=a.id;
  if not found then raise exception '권한 없음'; end if;
end;
$$;

revoke all on function public.ma_distribute(text,uuid,boolean) from public,authenticated;

grant execute on function public.ma_distribute(text,uuid,boolean) to anon;

commit;
