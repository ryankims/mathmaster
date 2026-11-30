# 우리 반 수학 평가 v0.1

크롬북용 수학 평가 사이트의 초기 구현입니다. GitHub Pages(웹 화면) + Supabase(PostgreSQL RPC) 조합으로 운영합니다. 실제 학생 사용 전 테스트 및 학교 승인 필요.

## 1. Supabase 설정
1. https://supabase.com/dashboard 에서 새 프로젝트 생성.
2. SQL Editor에서 `setup.sql` 전체를 한 번 실행합니다. 기존 프로젝트/기존 DB에는 실행하지 마세요.
3. 아래 SQL을 SQL Editor에서 별도로 실행해 최초 담임 계정을 만듭니다. 비밀번호는 반드시 직접 정한 12자 이상 임의 비밀번호로 바꾸고, GitHub에 저장하지 마세요.

```sql
insert into assessment_private.accounts(login,name,role,password_hash)
values('teacher','담임','teacher',extensions.crypt('REPLACE_WITH_STRONG_PASSWORD',extensions.gen_salt('bf',12)));
```

4. Project Settings / API Keys에서 프로젝트 URL과 legacy anon public key를 확인해 `config.js`에 입력합니다. service_role/secret 키는 절대 넣지 마세요.

```js
window.MA_CONFIG = {url:'https://YOUR_PROJECT.supabase.co',anonKey:'YOUR_LEGACY_ANON_PUBLIC_KEY'};
```

## 2. GitHub Pages
1. https://github.com/new 에서 `math-assessment`라는 새 공개 저장소 생성(README 추가 선택).
2. ZIP을 풀고 `index.html`, `app.js`, `config.js`, `README.md`, `setup.sql`을 저장소 루트에 업로드합니다. 시험지/학생 명단/비밀번호/정답은 업로드 금지.
3. Settings → Pages → Build and deployment → Deploy from a branch → main / (root) → Save.
4. Pages의 실제 공개 주소에 접속합니다. 페이지 자체는 공개되지만 평가 데이터는 서버 로그인 및 권한 검사를 거쳐서만 제공됩니다.

## 3. 사용 방법
- 담임: `teacher`로 로그인 → 학생 계정 일괄 생성(한 줄 한 명; 접두사 601이면 60101부터 생성). 일회성 화면에 무작위 비밀번호가 표시되므로 안전하게 보관/개별 전달. 동일 ID 중복 생성은 전체 취소됩니다.
- 담임: 새 평가 등록 → DOCX 선택 → 문항 이미지/정답 확인 → 게시.
- 학생: 발급받은 계정으로 로그인 → 응시 → 손글씨 또는 키보드 풀이 → 숫자 답안 → 최종 제출. 결과는 문항별 O/X만 제공.
- 담임: 결과 보기 → 학생별 O/X 및 제출된 풀이 확인.

## 4. Word 파일 규칙
- `.docx`만 지원. 문항당 표 셀 하나, 첫 줄은 `1. 문제` 형태, 문항 번호는 1부터 연속(최대 10개).
- 문항 셀에 PNG/JPEG 등 도형 삽입. 답 줄은 `답 ____ cm²` 형태. 복수 정답은 `답 (1) ____ cm² (2) ____ cm²`.
- 문서 뒤 `정답 및 풀이` 제목 다음에 `1. 56.52 cm²`, `4 (1). 39.25 cm²` 같은 줄을 사용. 정답 없는 경우 교사가 입력.
- 숫자(정수, 소수) 채점만 지원. 56.520은 56.52와 동일. 복수 답안은 모두 맞아야 O. 임의 Word 레이아웃, 워드 자체 도형, 분수/수식 개체는 미지원. 교사 미리보기에서 그림과 답을 확인하세요.

## 5. 저장과 보안
- 로컬 임시 저장 + 온라인 상태에서 0.7초 지연 서버 저장. 오프라인이면 기존 화면에서 계속 작성 가능하며 재연결 후 저장. 오프라인 신규 로그인/시험 열기/최종 제출은 불가. 공유 크롬북은 학생별 브라우저 프로필 권장. 서버 확인 전 기기에 남은 임시 저장은 해당 브라우저에 존재하므로 공유 기기 정책 확인.
- 서버는 계정 역할과 담임 소유 관계 확인, 비공개 테이블/RLS, bcrypt 비밀번호 해시, 해시된 임의 세션 토큰(12시간), 로그인 시도 제한, DB 고유키 및 행 잠금으로 중복 제출 방지. 서버에서만 채점하며 정답 키는 학생에게 전송하지 않음.
- 이 버전은 자체 계정/세션 RPC 방식이며 Supabase Auth 연동은 하지 않습니다. 운영 전 외부 보안 검토, 비밀번호 재설정/회수 절차, 로그 및 데이터 보존/삭제 정책, 백업, 브라우저/CDN 정책 확인이 필요합니다. 같은 계정 여러 기기에서 동시에 작성하는 사용 방식은 지원하지 않습니다.
- JavaScript 구문 검사와 샘플 DOCX XML 구조 검증 완료. 실제 Supabase SQL 실행, 브라우저 손글씨, 계정 로그인/저장/채점, GitHub 배포 통합 시험은 아직 수행하지 못했습니다. 학생의 실제 개인정보 사용 전 가명 테스트 계정으로 확인하세요.
