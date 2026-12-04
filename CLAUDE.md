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
- Node 22 권장(20 이상), Docker Desktop, Supabase CLI(`npx supabase`).
- DB는 로컬 Supabase(`npx supabase start`)만 쓴다. 운영 Supabase URL/키를 `.env.local`에 넣지 않는다.
- 로컬 스키마는 PC마다 운영에서 구조만 덤프해 `supabase/migrations/`에 둔다(커밋 금지, .gitignore 처리).
- `supabase/seed.sql`이 로컬 테스트 관리자(admin@local.test)를 만든다. 계정이 없으면 `npx supabase db reset`.
- `.env.local`: VITE_SUPABASE_URL=http://127.0.0.1:54321, VITE_SUPABASE_ANON_KEY=로컬 키. `npm ci` → `npm run dev`
- 운영 배포, 데이터 삭제, 실제 이카운트 전송은 사용자 별도 승인 후에만.
- 6번째 공정 이름은 "포밍"(form)이다. "포장" 아님.

## 검증
- 빌드: `npm run build`
- 목업 테스트: `node --test automation/project-mock.test.mjs automation/project-mock-worker.test.mjs`
- 매핑 테스트(Python 3.12): `python -m unittest discover -s automation -p "test_*mapping.py"`

## 브랜치
- 작업 브랜치는 chatgpt-development, PR 대상은 main.
