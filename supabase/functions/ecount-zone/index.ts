// ECOUNT Zone lookup: admin-only, double-locked, one-shot, and audited.
// No ECOUNT request is sent unless BOTH ECOUNT_ZONE_ENABLED=true and
// the DB gate is manually armed. Never auto-retry or auto-unlock.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
const safeText = (value: unknown, limit: number): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value).replace(/[\r\n\t]/g, ' ').slice(0, limit);
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, message: 'POST만 허용합니다.' }, 405);

  // Require real admin credentials even for status lookup; never trust the client role.
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ ok: false, message: '로그인이 필요합니다.' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) {
    return json({ ok: false, message: 'Supabase 서버 환경변수 누락 (외부 API 호출 없음).' }, 503);
  }
  try {
    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: auth } } });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return json({ ok: false, message: '로그인 확인 실패' }, 401);
    const { data: profile, error: profileError } = await userClient
      .from('profiles').select('role').eq('user_id', user.id).single();
    if (profileError || profile?.role !== 'admin') {
      return json({ ok: false, message: '관리자만 실행할 수 있습니다.' }, 403);
    }

    const service = createClient(url, serviceKey, { auth: { persistSession: false } });
    let action: string = 'lookup';
    const bodyText = await req.text();
    if (bodyText.trim()) {
      try {
        const payload = record(JSON.parse(bodyText));
        action = payload?.action === 'status' ? 'status' : payload?.action === 'lookup' ? 'lookup' : 'invalid';
      } catch { return json({ ok: false, message: '요청 JSON 형식 오류' }, 400); }
    }
    if (action === 'invalid') return json({ ok: false, message: '지원하지 않는 요청' }, 400);

    // Diagnostic status query only: no ECOUNT API calls, no gate changes.
    if (action === 'status') {
      const { data: guard, error: guardError } = await service
        .from('ecount_zone_guard')
        .select('gate,attempts,allowed_attempts,updated_at')
        .eq('id', 1).single();
      const { data: history, error: historyError } = await service
        .from('ecount_zone_attempts')
        .select('started_at,finished_at,outcome,upstream_http_status,api_status,api_error_code,api_error_message,diagnostic,zone')
        .order('started_at', { ascending: false }).limit(5);
      if (guardError || historyError || !guard) {
        return json({ ok: false, message: 'DB 보호장치가 준비되지 않았습니다. SQL 적용 여부를 확인하세요.' }, 503);
      }
      return json({ ok: true, enabled: Deno.env.get('ECOUNT_ZONE_ENABLED') === 'true', guard, history });
    }

    // Fail closed before any database claim or outgoing network activity.
    if (Deno.env.get('ECOUNT_ZONE_ENABLED') !== 'true') {
      return json({ ok: false, message: '안전 잠금: ECOUNT_ZONE_ENABLED가 비활성화되어 외부 API를 호출하지 않았습니다.' }, 423);
    }
    const companyCode = Deno.env.get('ECOUNT_COM_CODE') || '';
    if (!/^\d{6}$/.test(companyCode)) {
      return json({ ok: false, message: 'ECOUNT_COM_CODE 6자리 설정 오류 (외부 API 호출 없음).' }, 400);
    }

    // Atomic DB lock: prevents simultaneous clicks AND repeated requests.
    const { data: claim, error: claimError } = await service.rpc('ecount_zone_claim');
    if (claimError) {
      return json({ ok: false, message: 'DB 호출 제한 장치 오류. 외부 API 호출 없음. SQL 적용 여부를 확인하세요.' }, 503);
    }
    if (claim?.ok !== true || typeof claim?.attempt_id !== 'string') {
      return json({ ok: false, message: 'ZONE 조회 잠금 상태. 이카운트 API를 호출하지 않았습니다.' }, 423);
    }

    const attemptId = claim.attempt_id;
    let outcome: 'success' | 'error' = 'error';
    let upstreamHttpStatus: number | null = null;
    let apiStatus: string | null = null;
    let errorCode: string | null = null;
    let errorMessage: string | null = null;
    let zone: string | null = null;
    let domain: string | null = null;
    let diagnostic: Record<string, unknown> = {};
    let clientMessage = '이카운트 ZONE 조회 실패. 자동 재시도하지 않습니다.';

    // Exactly ONE upstream attempt; no retry on timeout/error/invalid response.
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let response: Response;
      try {
        response = await fetch('https://oapi.ecount.com/OAPI/V2/Zone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ COM_CODE: companyCode }),
          signal: controller.signal,
        });
      } finally { clearTimeout(timer); }
      upstreamHttpStatus = response.status;
      if (!response.ok) {
        errorCode = `HTTP_${response.status}`;
        clientMessage = `이카운트 HTTP 오류 (${response.status}). 자동 재시도하지 않습니다.`;
      } else {
        // No raw response is logged/stored; only bounded, non-credential diagnostics.
        const responseText = await response.text();
        let result: Record<string, unknown> | null = null;
        try { result = record(JSON.parse(responseText)); }
        catch { errorCode = 'INVALID_JSON'; }
        if (!result) {
          errorCode = errorCode || 'INVALID_BODY';
          clientMessage = '이카운트 응답 형식 오류. 자동 재시도하지 않습니다.';
        } else {
          apiStatus = safeText(result.Status, 40);
          const data = record(result.Data);
          const err = record(result.Error);
          errorCode = safeText(err?.Code ?? err?.code, 80);
          errorMessage = safeText(err?.Message ?? err?.message ?? result.Error, 300);
          const zoneValue = data?.ZONE;
          const receivedZone = typeof zoneValue === 'string' ? zoneValue.trim() : '';
          const hasError = Boolean(errorCode || errorMessage);
          diagnostic = {
            responseKeys: Object.keys(result).slice(0, 20),
            dataKeys: data ? Object.keys(data).slice(0, 20) : [],
            hasData: Boolean(data),
            zoneType: zoneValue == null ? 'missing' : typeof zoneValue,
            hasErrorField: result.Error !== undefined && result.Error !== null,
            hasError,
          };
          if (apiStatus === '200' && !hasError && /^[A-Z0-9]{1,10}$/.test(receivedZone)) {
            outcome = 'success';
            zone = receivedZone;
            domain = safeText(data?.DOMAIN, 120);
            clientMessage = 'ZONE 조회 성공';
          } else {
            clientMessage = '이카운트 응답 검증 실패. 상태 조회에서 오류코드/진단정보를 확인하세요.';
          }
        }
      }
    } catch (e) {
      errorCode = e instanceof Error && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_OR_PARSE';
      errorMessage = null; // Do not persist exceptions that might embed credentials.
      clientMessage = errorCode === 'TIMEOUT'
        ? '이카운트 요청 시간 초과. 자동 재시도하지 않습니다.'
        : '이카운트 연결/응답 처리 오류. 자동 재시도하지 않습니다.';
    }

    // If writeback fails, DB stays in_flight (fail closed; never retry automatically).
    const { data: saved, error: finishError } = await service.rpc('ecount_zone_finish', {
      p_attempt_id: attemptId,
      p_outcome: outcome,
      p_upstream_http_status: upstreamHttpStatus,
      p_api_status: apiStatus,
      p_api_error_code: errorCode,
      p_api_error_message: errorMessage,
      p_diagnostic: diagnostic,
      p_zone: zone,
      p_domain: domain,
    });
    if (finishError || saved !== true) {
      return json({ ok: false, message: '진단 결과 저장 실패. 잠금 유지 중이며 재호출하지 마세요.' }, 503);
    }
    if (outcome === 'success') return json({ ok: true, zone, domain, message: clientMessage });
    return json({ ok: false, message: clientMessage, diagnostic: { upstreamHttpStatus, apiStatus, errorCode } }, 502);
  } catch {
    // Fail closed; never attempt external ECOUNT calls in this handler.
    return json({ ok: false, message: '서버 처리 오류. 추가 조회를 중단하세요.' }, 503);
  }
});
