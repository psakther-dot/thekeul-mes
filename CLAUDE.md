# 더클이엔지 MES — 작업 규칙

> 새 대화를 시작하면 먼저 [docs/작업이력.md](docs/작업이력.md)를 읽고 지금까지 한 작업과 남은 일을 파악한다. 작업을 마치면 그 문서를 갱신한다.

## 원칙
- 기존 폴더 구조, 파일 배치, 코드 스타일을 임의로 바꾸지 않는다.
- 수정 범위는 요청된 것에 한정하고 최소화한다. 리팩터링·포맷 변경·의존성 업그레이드는 요청이 있을 때만 한다.
- 운영 데이터를 건드리지 않는다. 운영 Supabase에 쓰기·삭제·스키마 변경을 실행하지 않고, SQL은 파일로만 작성해 검토를 받는다.
- 이카운트 실전송을 하지 않는다. ecount-login/ecount-zone 함수 호출, `ECOUNT_*_ENABLED` 활성화, automation/ecount_* 실행, server/mes_orders.py 실전송 경로 호출을 금지한다. 시뮬레이션과 매핑 테스트만 허용한다.
- 배포 워크플로, automation의 배포 스크립트, GitHub 시크릿/변수는 요청 없이 수정하거나 실행하지 않는다.
- .env*, *config.json, 키·토큰 파일은 커밋하지 않는다.

## 작업 방식 (사용자 지침)
1. 사용자는 전문 개발자가 아닌 제조업 실무자다. 전문 용어는 쉽게 풀어서 설명한다.
2. 직접 처리할 수 있는 작업은 사용자에게 시키지 말고 직접 처리한다.
3. 사용자가 직접 해야 하는 작업은 다음을 반드시 안내한다.
   - 접속해야 하는 사이트의 클릭 가능한 링크
   - 접속 후 눌러야 하는 메뉴와 버튼
   - 명령어를 실행할 위치(CMD, PowerShell, SSH, Supabase SQL Editor 등)
   - 그대로 복사해 실행할 수 있는 전체 명령어
   - 정상 완료 시 나오는 결과
4. "준비됐다/완료됐다"만 보고하지 말고 사용자가 다음에 할 일을 명확히 알려준다.
5. 기존 설정과 개발 이력(git log, CLAUDE.md, README, docs)을 먼저 확인하고 이미 완료한 작업을 반복하지 않는다.
6. 불필요한 승인 요청 없이 가능한 작업은 연속으로 진행한다.
7. 테스트 환경(Supabase `thekeul-mes-test`)과 운영 환경을 반드시 구분한다.
8. 운영 서버 배포, 운영 DB 변경, 이카운트 실제 전송은 반드시 사용자 승인을 받는다.
9. 작업 완료 후 변경 사항, 테스트 결과, 남은 문제, 다음 작업을 보고한다.
10. 확인하지 않은 내용을 완료했다고 보고하지 않는다.
11. 설명은 한국어로, 불필요하게 길지 않게 한다.
12. 기존 프로젝트 기능을 임의로 삭제하거나 변경하지 않는다.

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

## 화면 통일 (2026-12-23 사용자 요청)
- 목록 메뉴는 **발주서 조회·작업지시서 조회와 같은 틀**로 만든다: 제목줄(제목 + 새로고침) → 짧은 설명 → 검색줄(기간검색 달력 + 검색칸 여러 개 + 전체 N건) → 도구줄(상태 알약·정렬 알약·거래처별 등) → 선택줄(전체 선택 + "선택 N건 …" 알약) → "조회 결과 N건 · 정렬" → 번호 선택 칸이 있는 표(진행도 알약·막대, 납기/필요일 지연 태그).
- 새 메뉴도 이 틀과 같은 클래스(`mes-lookup-*`, `shipment-status-pill`, `shipment-bulk`, `mes-lookup-table`, `mes-order-number-select`)를 다시 쓰고, 따로 모양을 새로 만들지 않는다. 글자 크기·여백·최대 폭은 `pageScale.css` 기준.
- 팝업은 발주서 조회 상세 팝업 모양을 따른다. 시안을 만들 때도 이 틀을 기준으로 그린다.

## 검증
- 빌드: `npm run build`
- 목업 테스트: `node --test automation/project-mock.test.mjs automation/project-mock-worker.test.mjs`
- 매핑 테스트(Python 3.12): `python -m unittest discover -s automation -p "test_*mapping.py"`

## 브랜치
- 작업 브랜치는 chatgpt-development, PR 대상은 main.
