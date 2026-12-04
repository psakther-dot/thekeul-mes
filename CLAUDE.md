# 더클이엔지 MES — 작업 규칙

## 원칙
- 기존 폴더 구조, 파일 배치, 코드 스타일을 임의로 바꾸지 않는다.
- 수정 범위는 요청된 것에 한정하고 최소화한다. 리팩터링·포맷 변경·의존성 업그레이드는 요청이 있을 때만 한다.
- 운영 데이터를 건드리지 않는다. 운영 Supabase에 쓰기·삭제·스키마 변경을 실행하지 않고, SQL은 파일로만 작성해 검토를 받는다.
- 이카운트 실전송을 하지 않는다. ecount-login/ecount-zone 함수 호출, `ECOUNT_*_ENABLED` 활성화, automation/ecount_* 실행, server/mes_orders.py 실전송 경로 호출을 금지한다. 시뮬레이션과 매핑 테스트만 허용한다.
- 배포 워크플로, automation의 배포 스크립트, GitHub 시크릿/변수는 요청 없이 수정하거나 실행하지 않는다.
- .env*, *config.json, 키·토큰 파일은 커밋하지 않는다.

## 로컬 실행
- 로컬 PC에서만 개발·테스트한다. 운영 배포, 자동 배포(Vercel, Netlify, Actions 배포) 설정 금지.
- Node 22 권장(20 이상), Git. 모든 PC가 같은 **테스트용 Supabase 클라우드 프로젝트**에 연결한다(계정·데이터 공유).
- `.env.local`에는 테스트 프로젝트 URL/Publishable(anon) 키만 넣는다. 운영 Supabase URL/키는 절대 넣지 않는다.
- 스키마 변경은 `supabase/migrations/`에 migration 파일로 작성해 커밋하고, 테스트 프로젝트에 먼저 적용한다.
  운영 적용은 사용자 승인 후 migration만 적용한다. `supabase link`는 쓰지 않고 `--db-url`로 대상을 명시한다.
- 운영 덤프 파일(`*_prod_schema.sql`, `*_roles.sql`)은 커밋하지 않는다(.gitignore).
- 오프라인용 대안: Docker + `npx supabase start` 로컬 DB, `supabase/seed.sql`이 admin@local.test 생성.
- `npm ci` → `npm run dev` → http://localhost:5173
- 운영 배포, 데이터 삭제, 실제 이카운트 전송은 사용자 별도 승인 후에만.
- 6번째 공정 이름은 "포밍"(form)이다. "포장" 아님.

## 검증
- 빌드: `npm run build`
- 목업 테스트: `node --test automation/project-mock.test.mjs automation/project-mock-worker.test.mjs`
- 매핑 테스트(Python 3.12): `python -m unittest discover -s automation -p "test_*mapping.py"`

## 브랜치
- 작업 브랜치는 chatgpt-development, PR 대상은 main.
