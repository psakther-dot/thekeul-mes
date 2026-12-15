// 테스트 DB(thekeul-mes-test)에만 SQL 파일을 적용하는 도구 (2026-12-15)
// 사용: node automation/apply-test-sql.mjs supabase/migrations/파일.sql
//       node automation/apply-test-sql.mjs --check      (접속만 확인, 아무것도 바꾸지 않음)
// 접속 주소는 커밋되지 않는 .env.db 의 TEST_DB_URL 에서 읽는다(화면·로그에 비밀번호를 출력하지 않음).
// 안전장치: .env.local 의 VITE_SUPABASE_URL(테스트 프로젝트) 과 같은 프로젝트가 아니면 실행하지 않는다.
//           운영 DB에는 이 도구를 쓰지 않는다(운영 적용은 사용자 승인 후 별도 절차).
// 필요: pg 패키지 — 없으면 `npm install --no-save pg` (package.json은 바꾸지 않음, npm ci 후 다시 설치)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const readEnv = (file) => {
  const p = path.join(root, file);
  if (!fs.existsSync(p)) return {};
  return Object.fromEntries(fs.readFileSync(p, 'utf8').split(/\r?\n/)
    .map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
};
const fail = (m) => { console.error('중단: ' + m); process.exit(1); };

const dbUrl = readEnv('.env.db').TEST_DB_URL;
if (!dbUrl) fail('.env.db 에 TEST_DB_URL 이 없습니다.');
const testRef = (readEnv('.env.local').VITE_SUPABASE_URL || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
if (!testRef) fail('.env.local 에서 테스트 프로젝트 주소(VITE_SUPABASE_URL)를 찾지 못했습니다.');
let u;
try { u = new URL(dbUrl); } catch { fail('TEST_DB_URL 형식이 올바르지 않습니다(postgresql://로 시작해야 함).'); }
// 직접 연결 db.<ref>.supabase.co 또는 풀러 사용자 postgres.<ref>
const urlRef = u.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/)?.[1] || decodeURIComponent(u.username).match(/^postgres\.([a-z0-9]+)$/)?.[1];
if (!urlRef) fail('TEST_DB_URL 에서 프로젝트를 알아내지 못했습니다(Supabase 접속 주소인지 확인).');
if (urlRef !== testRef) fail('TEST_DB_URL 이 테스트 프로젝트(.env.local)와 다른 프로젝트입니다. 운영 DB일 수 있어 실행하지 않습니다.');

const arg = process.argv[2];
if (!arg) fail('적용할 SQL 파일을 지정하세요. 예: node automation/apply-test-sql.mjs supabase/migrations/파일.sql');
let pg;
try { pg = (await import('pg')).default; } catch { fail('pg 패키지가 없습니다. 먼저 실행: npm install --no-save pg'); }

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  const who = await client.query('select current_database() as db, current_user as usr');
  console.log(`접속 확인: 테스트 프로젝트 ${testRef} (${who.rows[0].db}, ${who.rows[0].usr})`);
  if (arg === '--check') process.exit(0);
  const file = path.resolve(root, arg);
  if (!fs.existsSync(file)) fail('파일이 없습니다: ' + arg);
  const sql = fs.readFileSync(file, 'utf8');
  await client.query('begin');
  try {
    await client.query(sql);
    await client.query('commit');
  } catch (e) {
    await client.query('rollback');
    fail('SQL 오류로 아무것도 바뀌지 않았습니다(되돌림): ' + e.message);
  }
  // PostgREST(화면이 쓰는 API)가 새 함수를 바로 알도록
  await client.query("notify pgrst, 'reload schema'");
  console.log('적용 완료: ' + path.relative(root, file));
} finally {
  await client.end();
}
