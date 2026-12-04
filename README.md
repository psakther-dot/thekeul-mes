# 더클이엔지 MES

더클이엔지 생산관리(MES) 웹 앱입니다. 수주·생산승인·작업지시서·생산실적·출하·달력 화면을 제공하고, 이카운트 ERP 주문서 연동(기본 차단)을 포함합니다.

- 프런트엔드: React 19 + TypeScript + Vite (`src/`)
- 데이터베이스/인증: Supabase (`supabase/`)
- 서버(이카운트 프록시): FastAPI 라우터 `server/mes_orders.py`
- 운영 주소: https://thekeul-ecount.duckdns.org/app/

> 작업 규칙(구조 유지, 최소 수정, 운영 데이터·이카운트 실전송 금지)은 [CLAUDE.md](CLAUDE.md)를 따릅니다.

## 로컬 실행

필요한 것: **Node 22**(20 이상), **Docker Desktop**, Supabase CLI(`npx supabase`). DB는 로컬 Supabase만 사용하고 운영 URL/키는 넣지 않습니다. PC별 준비 순서는 [CLAUDE.md](CLAUDE.md)의 로컬 실행 항목을 따릅니다.

1. 저장소 루트에 `.env.local`을 만듭니다. [.env.example](.env.example)을 복사해 값을 채웁니다.
   - Supabase 대시보드 > Project Settings > API에서 **Project URL**과 **anon(Publishable) 키**를 복사합니다.
   - `service_role`/Secret 키는 절대 넣지 마세요.
   - 파일은 BOM 없는 UTF-8로 저장합니다(메모장: 인코딩 `UTF-8`).
2. 의존성 설치 후 실행합니다. Windows에서는 `START-MES.cmd`를 실행해도 됩니다.
   ```
   npm ci
   npm run dev
   ```
3. 브라우저에서 http://localhost:5173 에 접속해 로그인합니다.

`.env.local`이 없으면 화면에 "Supabase 연결정보가 없습니다"만 표시됩니다. 환경변수를 바꾼 뒤에는 개발 서버를 재시작해야 합니다.

⚠️ `.env.local`에는 로컬 Supabase 값(`http://127.0.0.1:54321`)만 넣습니다. 운영 URL/키를 넣으면 로컬 화면이 **운영 DB**에 쓰게 됩니다. 로컬 테스트 계정: `admin@local.test` / `local-admin-1234` (`supabase/seed.sql`).

## 환경변수

| 위치 | 변수 | 비고 |
|---|---|---|
| 프런트(`.env.local`) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | 없으면 `public/mes-config.js`의 `supabaseUrl`/`supabasePublishableKey` 사용 |
| Edge Functions(Supabase 시크릿) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ECOUNT_LOGIN_ENABLED`, `ECOUNT_ZONE_ENABLED`, `ECOUNT_COM_CODE`, `ECOUNT_USER_ID`, `ECOUNT_API_CERT_KEY` | 로컬 실행에 불필요 |
| `automation/ecount_*.py` | `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`, `PGSSLROOTCERT`, `PGCONNECT_TIMEOUT` | 서버 운영자 전용 |
| 서버 `mes_orders.py` | `/opt/ecount-proxy/*.json` 파일 | 서버 전용 |
| GitHub Actions | `MES_SSH_*`, `MES_FRONTEND_*` 시크릿, `MES_FRONTEND_MANUAL_PUBLISH` 변수 | 배포 전용 |

## 폴더 구조

| 경로 | 내용 |
|---|---|
| `src/` | 프런트엔드 화면과 스타일 (`main.tsx`가 진입점) |
| `public/mes-config.js` | 배포 환경에서 Supabase 설정을 주입하는 런타임 설정 |
| `supabase/` | 스키마·기능별 SQL(SQL Editor에서 직접 실행), Edge Functions(`ecount-login`, `ecount-zone`) |
| `server/` | 이카운트 주문 전송 FastAPI 라우터 |
| `automation/` | 배포·승인 스크립트, 이카운트 검증 도구, 테스트, 격리 검증용 SQL 초안(`automation/sql/`) |
| `docs/` | 프런트엔드 배포 절차 |
| `tools/` | 품목 내보내기 등 보조 스크립트 |
| `.github/workflows/` | CI, 격리 DB 테스트, 배포 워크플로 |

## 검증

```
npm run build
node --test automation/project-mock.test.mjs automation/project-mock-worker.test.mjs
python -m unittest discover -s automation -p "test_*mapping.py"
```

Python 테스트는 Python 3.12 기준입니다.

## 배포

- `chatgpt-development`에 푸시하면 **MES isolated CI**가 빌드·테스트 후 스테이징 서버에 후보를 올립니다. 운영에는 반영되지 않습니다.
- 서버(`mes_orders.py`) 운영 반영: [automation/DEPLOYMENT_GATES.md](automation/DEPLOYMENT_GATES.md)
- 프런트엔드 운영 반영: [docs/frontend-release.md](docs/frontend-release.md)
- 두 경우 모두 서버 관리자의 별도 승인이 필요합니다.

## 버전 이력

v65부터는 Git 커밋과 PR로 이력을 관리합니다. 아래는 그 이전 ZIP 배포본의 요약입니다. 원본 `README_V*.txt`는 삭제되었으며 Git 이력에서 볼 수 있습니다.

| 버전 | 내용 |
|---|---|
| v53 | 관리자 > 이카운트 연동관리: 주문서 JSON 미리보기(SaveSaleOrder 형식). API 호출·DB 변경 없음 |
| v54 | 관리자 메뉴 주문서 입력 화면(행 추가·삭제, TSV 붙여넣기, 금액 계산, JSON 미리보기) |
| v55 | v54 소스 + v53 package-lock 통합 실행본, `START-MES.cmd` 추가 |
| v56 | 품목 검색, 기타코드(00073 품목명 직접 입력), 품목 마스터 JSON 수동 가져오기(localStorage) |
| v57 | 중앙 품목 검색 — `supabase/20261129_v57_product_search.sql` 실행 필요 |
| v58 | 품목코드 Enter 자동입력·단일 결과 자동선택. **v57 SQL을 다시 실행하지 말 것** |
| v59 | 거래처코드/명 Enter·F3 검색(기존 `ecount_customers` 사용) |
| v60 | 주문 저장 — `supabase/20261129_v60_orders.sql` |
| v61 | 이카운트 TEST 서버 전송 화면. 결과 불명 시 재전송 금지 |
| v62 | 관리자 전송 복구(sending/unknown 상태) |
| v63 | 품목별 공급가액·부가세 원 단위 HALF_UP 반올림 |
| v64 | 모의 전송 검증(`/mes/orders/simulate`), 실제 전송은 서버에서 차단 |
| v65 | 프로젝트 마스터·요청 — [V65_TEST_PLAN.md](V65_TEST_PLAN.md), 검증 결과 `V65_*_RESULTS.md` |

이카운트 일반 전송은 현재 비활성화되어 있습니다. 운영 1건 검증 기록은 [automation/DEPLOYMENT_GATES.md](automation/DEPLOYMENT_GATES.md)에 있습니다.
