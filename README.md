# MathMaster – 우리 반 수학 평가

크롬북용 수학 평가 웹사이트입니다. GitHub Pages + Supabase로 운영합니다.

초기 배포 준비 중입니다. 공개 저장소에는 학생 개인정보, 실제 시험지, 정답, 비밀번호 및 Supabase 비밀 키를 저장하지 않습니다.

## 설치
1. v0.1 소스 파일을 저장소 루트에 배치합니다.
2. 새 Supabase 프로젝트의 SQL Editor에서 setup.sql을 실행합니다.
3. 최초 담임 계정을 생성하고 config.js에는 프로젝트 URL과 공개 anon 키만 설정합니다.
4. Settings → Pages → Deploy from a branch → main / (root) → Save.
5. 가명 학생 계정으로 로그인, 저장, 제출, 채점을 테스트한 뒤 사용합니다.

실제 학생 데이터 사용 전 학교의 개인정보 보호 및 보안 정책을 확인해야 합니다.
