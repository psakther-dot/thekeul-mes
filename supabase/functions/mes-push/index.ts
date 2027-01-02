// 푸시 알림 보내기(2027-01-03). DB(20270103120000_web_push.sql)가 깨우면 밀린 알림을 가져와 각 기기의 브라우저 알림 서버(구글·애플 등)로 보낸다.
// 내용은 그 기기만 풀 수 있게 암호화해서 보낸다(RFC 8291). 발송 비밀키(VAPID)는 처음 한 번 여기서 만들어 DB에만 둔다: 화면·기록에 남기지 않음.
// JWT 확인을 켠 채로 배포한다(DB는 공개용 anon 키로 통과). DB만 아는 x-mes-push 값이 없으면 키 준비 말고는 아무 일도 하지 않는다.
declare const Deno: { serve(h: (r: Request) => Promise<Response>): unknown; env: { get(k: string): string | undefined } };
type Job = { id: number; kind: string; title: string; body: string; target: unknown; endpoint: string; p256dh: string; auth: string };
type Config = { url: string | null; public_key: string | null; private_key: JsonWebKey | null; secret: string };
type Bytes = Uint8Array<ArrayBuffer>;

const text = new TextEncoder();
const un64 = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const to64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const join = (...a: Uint8Array[]): Bytes => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const hkdf = async (salt: Bytes, ikm: Bytes, info: Bytes, len: number): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), len * 8));
const ECDH = { name: 'ECDH', namedCurve: 'P-256' }, ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };

export async function encrypt(plain: string, p256dh: string, auth: string): Promise<Bytes> {
  const ua = un64(p256dh), mine = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey)), salt = crypto.getRandomValues(new Uint8Array(16));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', ua, ECDH, false, []) }, mine.privateKey, 256));
  const ikm = await hkdf(un64(auth), shared, join(text.encode('WebPush: info\0'), ua, pub), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text.encode(plain), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), pub, data);
}
export async function vapid(origin: string, subject: string, pub: string, priv: JsonWebKey): Promise<string> {
  const part = (o: unknown) => to64(text.encode(JSON.stringify(o)));
  const head = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await crypto.subtle.importKey('jwk', priv, ECDSA, false, ['sign']), text.encode(head));
  return `vapid t=${head}.${to64(sig)}, k=${pub}`;
}
export async function newKeys() {
  const k = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']) as CryptoKeyPair;
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', k.privateKey);
  return { pub: to64(await crypto.subtle.exportKey('raw', k.publicKey)), priv: { kty, crv, x, y, d } as JsonWebKey };
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
async function main(req: Request): Promise<Response> {
  const base = Deno.env.get('SUPABASE_URL')!, role = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const rpc = async (name: string, args: unknown = {}) => {
    const r = await fetch(`${base}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: role, Authorization: 'Bearer ' + role, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!r.ok) throw new Error(`${name} ${r.status}`);
    const t = await r.text(); return t ? JSON.parse(t) : null;
  };
  try {
    let c = await rpc('mes_push_get_config') as Config;
    if (!c.private_key) { const k = await newKeys(); await rpc('mes_push_setup', { p_url: base + '/functions/v1/mes-push', p_public: k.pub, p_private: k.priv, p_anon: Deno.env.get('SUPABASE_ANON_KEY') }); c = await rpc('mes_push_get_config') as Config; }
    if (req.headers.get('x-mes-push') !== c.secret) return reply({ ok: true });
    const auth = new Map<string, Promise<string>>();
    const send = async (j: Job) => {
      try {
        const origin = new URL(j.endpoint).origin;
        if (!auth.has(origin)) auth.set(origin, vapid(origin, base, c.public_key!, c.private_key!));
        const r = await fetch(j.endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { Authorization: await auth.get(origin)!, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '21600', Urgency: 'high' },
          body: await encrypt(JSON.stringify({ kind: j.kind, title: j.title, body: j.body, target: j.target }), j.p256dh, j.auth),
        });
        await r.body?.cancel();
        return { id: j.id, ok: r.ok, gone: r.status === 404 || r.status === 410, error: r.ok ? null : 'HTTP ' + r.status };
      } catch (e) { return { id: j.id, ok: false, gone: false, error: (e as Error).name }; }
    };
    let sent = 0;
    for (let i = 0; i < 6; i++) {
      const jobs = await rpc('claim_mes_push') as Job[];
      if (!jobs.length) break;
      await rpc('finish_mes_push', { p_results: await Promise.all(jobs.map(send)) });
      sent += jobs.length; if (jobs.length < 50) break;
    }
    return reply({ ok: true, sent });
  } catch (e) { console.error('mes-push', (e as Error).message); return reply({ ok: false }, 500); }
}
Deno.serve(main);
