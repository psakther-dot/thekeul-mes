// 공장 날씨(2027-01-02): 기상청 단기예보(공공데이터포털 15084084)를 받아 20분 동안 담아 두고 로그인한 직원에게 보여 준다.
// 인증키는 Supabase 비밀 값 KMA_SERVICE_KEY에만 둔다(코드·화면·기록에 남기지 않음). 기상청에는 격자 번호와 시각만 보낸다.
declare const Deno: { serve(h: (r: Request) => Promise<Response>): unknown; env: { get(k: string): string | undefined } };

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const API = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/';
const FRESH = 20 * 60e3, STALE = 6 * 3600e3, MIN = 60e3;

type Item = { category: string; fcstDate?: string; fcstTime?: string; fcstValue?: string; obsrValue?: string; baseDate?: string; baseTime?: string };
class KmaError extends Error { constructor(public code: string) { super(code); } }

// 한국 시각의 날짜·시
const kst = (t: number) => { const s = new Date(t + 9 * 3600e3).toISOString(); return { d: s.slice(0, 10).replace(/-/g, ''), h: Number(s.slice(11, 13)) }; };
const p2 = (n: number) => String(n).padStart(2, '0');
// 단기예보는 02·05·08·11·14·17·20·23시 발표, 10분 뒤부터 받을 수 있다. back번째 이전 발표
const villageBase = (now: number, back = 0) => {
  const k = kst(now - 12 * MIN), slot = Math.floor((k.h + 1) / 3) - 1 - back; // 02시=0 … 23시=7
  const day = Math.floor(slot / 8), s = slot - day * 8;
  return { date: kst(now - 12 * MIN + day * 86400e3).d, time: p2(s * 3 + 2) + '00' };
};
const num = (v?: string) => { const n = parseFloat(v ?? ''); return Number.isFinite(n) && Math.abs(n) < 900 ? n : null; }; // ±900 이상은 값 없음
// "강수없음"·"1mm 미만"·"3.0mm"·"30.0~50.0mm"·"50.0mm 이상". 단위가 없으면(먼 날의 약함/강함 코드) 모르는 것으로 둔다
const amount = (v?: string) => {
  const s = (v ?? '').trim(); if (!s) return null; if (/없음/.test(s) || s === '0' || s === '-') return 0;
  if (!/(mm|cm)/.test(s)) return null; const n = parseFloat(s); if (!Number.isFinite(n)) return null; return /미만/.test(s) ? n / 2 : n;
};

async function kma(op: string, key: string, q: Record<string, string>): Promise<Item[]> {
  const k = key.includes('%') ? key : encodeURIComponent(key); // 포털의 Encoding·Decoding 키 둘 다 됨
  const r = await fetch(`${API}${op}?serviceKey=${k}&${new URLSearchParams({ pageNo: '1', dataType: 'JSON', ...q })}`, { signal: AbortSignal.timeout(10000) });
  const text = await r.text(); let body: any;
  try { body = JSON.parse(text)?.response; } catch { // 키 오류는 JSON을 달라고 해도 XML·글자로 온다
    throw new KmaError(/LIMITED_NUMBER/i.test(text) ? 'LIMIT' : r.status === 401 || r.status === 403 || /SERVICE.?KEY|ACCESS.?DENIED|DEADLINE|Unauthorized|Forbidden/i.test(text) ? 'BAD_KEY' : 'KMA_DOWN');
  }
  const code = String(body?.header?.resultCode ?? '');
  if (code === '03') return []; // 아직 발표 전
  if (code === '22') throw new KmaError('LIMIT');
  if (['20', '30', '31', '32'].includes(code)) throw new KmaError('BAD_KEY');
  if (code !== '00') throw new KmaError('KMA_DOWN');
  return body?.body?.items?.item ?? [];
}

export async function loadWeather(key: string, nx: number, ny: number, now: number) {
  const at = { nx: String(nx), ny: String(ny) }, today = kst(now).d;
  const village = async () => { for (const b of [0, 1]) { const v = villageBase(now, b); const r = await kma('getVilageFcst', key, { ...at, numOfRows: '1000', base_date: v.date, base_time: v.time }); if (r.length) return r; } return []; };
  const current = async () => { for (const b of [0, 1]) { const k = kst(now - 12 * MIN - b * 3600e3); const r = await kma('getUltraSrtNcst', key, { ...at, numOfRows: '20', base_date: k.d, base_time: p2(k.h) + '00' }); if (r.length) return r; } return []; };
  // 오늘 최저·최고는 02시 발표에만 다 들어 있다
  const early = async () => now < Date.parse(`${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6)}T02:12:00+09:00`) ? [] : await kma('getVilageFcst', key, { ...at, numOfRows: '300', base_date: today, base_time: '0200' });
  const [fc, nc, mm] = await Promise.all([village(), current().catch(() => [] as Item[]), early().catch(() => [] as Item[])]); // 예보가 되면 나머지는 없어도 보여 준다
  if (!fc.length) throw new KmaError('KMA_DOWN');
  const hours = new Map<string, any>(), days: Record<string, { min: number | null; max: number | null }> = {};
  for (const i of [...fc, ...mm]) if (i.category === 'TMN' || i.category === 'TMX') { const d = days[i.fcstDate!] ??= { min: null, max: null }; if (i.category === 'TMN') d.min ??= num(i.fcstValue); else d.max ??= num(i.fcstValue); }
  for (const i of fc) {
    const k = i.fcstDate! + i.fcstTime!; let h = hours.get(k);
    if (!h) hours.set(k, h = { d: i.fcstDate, h: Number(i.fcstTime!.slice(0, 2)), t: null, pop: null, pty: 0, sky: null, rain: null, snow: null, reh: null, wind: null });
    const v = i.fcstValue;
    if (i.category === 'TMP') h.t = num(v); else if (i.category === 'POP') h.pop = num(v); else if (i.category === 'PTY') h.pty = num(v) ?? 0; else if (i.category === 'SKY') h.sky = num(v);
    else if (i.category === 'PCP') h.rain = amount(v); else if (i.category === 'SNO') h.snow = amount(v); else if (i.category === 'REH') h.reh = num(v); else if (i.category === 'WSD') h.wind = num(v);
  }
  const last = kst(now + 2 * 86400e3).d, o = Object.fromEntries(nc.map((i) => [i.category, num(i.obsrValue)]));
  return {
    now: nc.length ? { d: nc[0].baseDate, h: Number((nc[0].baseTime ?? '0').slice(0, 2)), t: o.T1H ?? null, reh: o.REH ?? null, wind: o.WSD ?? null, pty: o.PTY ?? 0, rain: o.RN1 ?? null } : null,
    hours: [...hours.values()].filter((h) => h.d >= today && h.d <= last).sort((a, b) => (a.d + p2(a.h)).localeCompare(b.d + p2(b.h))), days,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'METHOD' }, 405);
  const url = Deno.env.get('SUPABASE_URL'), anon = Deno.env.get('SUPABASE_ANON_KEY'), service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return json({ error: 'SERVER' }, 503);
  const auth = req.headers.get('Authorization') || '';
  try {
    const user = await fetch(url + '/auth/v1/user', { headers: { apikey: anon, Authorization: auth } });
    if (!auth.startsWith('Bearer ') || !user.ok) return json({ error: 'LOGIN' }, 401);
    const rest = { apikey: service, Authorization: 'Bearer ' + service, 'Content-Type': 'application/json' };
    const get = async (path: string) => { const r = await fetch(url + '/rest/v1/' + path, { headers: rest }); if (!r.ok) throw new Error('DB'); return await r.json(); };
    const place = (await get('mes_ui_settings?key=eq.weather_place&select=value'))[0]?.value;
    const nx = Number(place?.nx), ny = Number(place?.ny);
    if (!(nx > 0 && nx < 150 && ny > 0 && ny < 254)) return json({ error: 'NO_PLACE' });
    const id = nx + ',' + ny, name = String(place.name || '공장').slice(0, 30), now = Date.now();
    const saved = (await get(`mes_weather_cache?place=eq.${encodeURIComponent(id)}&select=data,fetched_at`))[0], age = saved ? now - Date.parse(saved.fetched_at) : Infinity;
    if (age < FRESH) return json({ place: name, at: saved.fetched_at, ...saved.data });
    const key = (Deno.env.get('KMA_SERVICE_KEY') || '').trim();
    let code = 'NO_KEY';
    if (key) try {
      const data = await loadWeather(key, nx, ny, now), at = new Date(now).toISOString();
      await fetch(url + '/rest/v1/mes_weather_cache?on_conflict=place', { method: 'POST', headers: { ...rest, Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ place: id, data, fetched_at: at }) });
      return json({ place: name, at, ...data });
    } catch (e) { code = e instanceof KmaError ? e.code : 'KMA_DOWN'; }
    if (age < STALE) return json({ place: name, at: saved.fetched_at, old: true, ...saved.data }); // 기상청이 잠깐 안 되면 아까 받은 것을 보여 준다
    return json({ error: code });
  } catch { return json({ error: 'SERVER' }, 500); }
});
