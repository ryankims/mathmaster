-- 기존 MathMaster 프로젝트에서 한 번 실행. 기존 계정 및 평가 데이터는 변경하지 않음.
create or replace function public.ma_students(t text, students jsonb)
returns void language plpgsql security definer
set search_path=pg_catalog,assessment_private,extensions as $$
declare
  a accounts;
  s jsonb;
  student_login text;
  student_password text;
begin
  a:=who(t);
  if a.role<>'teacher' or a.login !~ '^[0-9]{3}00$' then
    raise exception '학급 담임 계정이 필요합니다';
  end if;
  if jsonb_typeof(students) is distinct from 'array' then
    raise exception '학생 계정 형식 오류';
  end if;
  if jsonb_array_length(students) not between 1 and 99 then
    raise exception '1~99명까지 생성할 수 있습니다';
  end if;
  for s in select * from jsonb_array_elements(students) loop
    student_login:=coalesce(s->>'login','');
    student_password:=coalesce(s->>'password','');
    if student_login !~ ('^'||left(a.login,3)||'(0[1-9]|[1-9][0-9])$') then
      raise exception '자기 반 학생 아이디만 생성할 수 있습니다';
    end if;
    if length(trim(coalesce(s->>'name','')))=0
       or octet_length(student_password)>72
       or (student_password<>student_login and length(student_password)<10) then
      raise exception '학생 계정 형식 오류';
    end if;
    insert into accounts(login,name,role,password_hash,owner)
    values(student_login,trim(s->>'name'),'student',
      extensions.crypt(student_password,extensions.gen_salt('bf',10)),a.id);
  end loop;
end;
$$;
revoke all on function public.ma_students(text,jsonb) from public,authenticated;
grant execute on function public.ma_students(text,jsonb) to anon;
