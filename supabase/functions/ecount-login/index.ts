// v52: ECOUNT login diagnostic, admin-only, two independent locks, single attempt.
// No API key or SESSION_ID is logged, returned, or stored.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const cors = { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods':'POST, OPTIONS' };
const reply = (obj: unknown, status=200) => new Response(JSON.stringify(obj), { status, headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'} });
const obj = (x:unknown):Record<string,unknown>|null => x && typeof x==='object' && !Array.isArray(x) ? x as Record<string,unknown> : null;
const str = (x:unknown, n=80) => typeof x==='string'||typeof x==='number' ? String(x).slice(0,n) : null;
Deno.serve(async req => {
 if(req.method==='OPTIONS') return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST') return reply({ok:false,message:'POST만 허용'},405);
 const auth=req.headers.get('Authorization')||'';
 if(!auth.startsWith('Bearer ')) return reply({ok:false,message:'로그인 필요'},401);
 const url=Deno.env.get('SUPABASE_URL');
 const anon=Deno.env.get('SUPABASE_ANON_KEY');
 const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!anon||!secret) return reply({ok:false,message:'서버 설정 누락'},503);
 try {
  const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
  const {data:{user},error:ue}=await userClient.auth.getUser();
  if(ue||!user) return reply({ok:false,message:'인증 실패'},401);
  const {data:profile,error:pe}=await userClient.from('profiles').select('role').eq('user_id',user.id).single();
  if(pe||profile?.role!=='admin') return reply({ok:false,message:'관리자 전용'},403);
  const service=createClient(url,secret,{auth:{persistSession:false}});
  const raw=await req.text(); let action='status';
  if(raw.trim()) { try { const data=obj(JSON.parse(raw)); action=data?.action==='login'?'login':data?.action==='status'?'status':'invalid'; } catch {return reply({ok:false,message:'잘못된 JSON'},400);} }
  if(action==='invalid') return reply({ok:false,message:'지원하지 않는 요청'},400);
  if(action==='status') {
   const {data:g,error:ge}=await service.from('ecount_login_guard').select('gate,attempts,allowed_attempts,updated_at').eq('id',1).single();
   const {data:h,error:he}=await service.from('ecount_login_attempts').select('started_at,finished_at,outcome,upstream_http_status,api_status,api_error_code,diagnostic').order('started_at',{ascending:false}).limit(5);
   if(ge||he||!g) return reply({ok:false,message:'DB 안전장치 확인 필요'},503);
   return reply({ok:true,enabled:Deno.env.get('ECOUNT_LOGIN_ENABLED')==='true',guard:g,history:h});
  }
  // Both gates must pass before the outbound call.
  if(Deno.env.get('ECOUNT_LOGIN_ENABLED')!=='true') return reply({ok:false,message:'로그인 API 잠금 상태 (외부 호출 없음)'},423);
  const com=Deno.env.get('ECOUNT_COM_CODE')||'';
  const uid=Deno.env.get('ECOUNT_USER_ID')||'';
  const key=Deno.env.get('ECOUNT_API_CERT_KEY')||'';
  if(!/^\d{6}$/.test(com)||!uid||!key) return reply({ok:false,message:'서버 인증정보 설정 누락 (외부 호출 없음)'},400);
  const {data:claim,error:ce}=await service.rpc('ecount_login_claim');
  if(ce) return reply({ok:false,message:'DB 잠금 함수 오류 (외부 호출 없음)'},503);
  if(claim?.ok!==true||typeof claim.attempt_id!=='string') return reply({ok:false,message:'DB 잠금 상태 (외부 호출 없음)'},423);
  const id=claim.attempt_id as string;
  let outcome:'success'|'error'='error';let http:number|null=null;let status:string|null=null;let errorCode:string|null=null;
  let diagnostic:Record<string,unknown>={};
  try {
   const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),8000);
   let response:Response;
   try {response=await fetch('https://oapiAC.ecount.com/OAPI/V2/OAPILogin',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({COM_CODE:com,USER_ID:uid,API_CERT_KEY:key,LAN_TYPE:'ko-KR',ZONE:'AC'}),signal:ctl.signal
   });} finally {clearTimeout(t);}
   http=response.status;
   if(!response.ok) errorCode=`HTTP_${response.status}`;
   else {
    const result=obj(await response.json());
    status=str(result?.Status,40);
    const err=obj(result?.Error);
    errorCode=str(err?.Code ?? err?.code,80);
    const data=obj(result?.Data);
    // Accept object and array variants without retaining session values.
    const rawDatas=data?.Datas;
    const datasType=Array.isArray(rawDatas)?'array':rawDatas===null?'null':typeof rawDatas;
    const candidates:Record<string,unknown>[]=[];
    const direct=obj(rawDatas);
    if(direct) candidates.push(direct);
    if(Array.isArray(rawDatas)) for(const item of rawDatas.slice(0,20)) {
     const candidate=obj(item);
     if(candidate) candidates.push(candidate);
    }
    const hasSession=candidates.some(item=>typeof item.SESSION_ID==='string' && item.SESSION_ID.trim().length>0);
    // API-level 200 can still contain a login rejection in Data.Code.
    const dataCode=str(data?.Code,40);
    const hasDataMessage=typeof data?.Message==='string' && data.Message.trim().length>0;
    const datasIsString=typeof rawDatas==='string';
    // Store only structural metadata, never the response body or session value.
    diagnostic={
     responseKeys:result?Object.keys(result).slice(0,15):[],
     dataKeys:data?Object.keys(data).slice(0,15):[],
     datasType,
     datasLength:Array.isArray(rawDatas)?rawDatas.length:null,
     datasKeys:candidates[0]?Object.keys(candidates[0]).slice(0,20):[],
     hasSession,
     hasError:result?.Error!=null,
     dataCode,
     hasDataMessage,
     datasIsString,
     sessionFieldPresent:candidates.some(item=>Object.prototype.hasOwnProperty.call(item,'SESSION_ID'))
    };
    if(status==='200' && !errorCode && result?.Error==null && hasSession) outcome='success';
    else if(!errorCode) errorCode=hasSession?'LOGIN_STATUS_MISMATCH':(dataCode && dataCode!=='00' && dataCode!=='0' && dataCode!=='200' ? 'LOGIN_DATA_CODE_REJECTED' : 'SESSION_NOT_FOUND');
   }
  } catch(e) {errorCode=e instanceof Error&&e.name==='AbortError'?'TIMEOUT':'NETWORK_OR_PARSE';}
  const {data:saved,error:fe}=await service.rpc('ecount_login_finish',{
   p_attempt_id:id,p_outcome:outcome,p_upstream_http_status:http,p_api_status:status,p_api_error_code:errorCode,p_diagnostic:diagnostic
  });
  if(fe||saved!==true) return reply({ok:false,message:'진단 저장 실패. 추가 호출 금지'},503);
  if(outcome==='success') return reply({ok:true,message:'로그인 API 인증 성공 (세션은 저장하지 않음)'});
  return reply({ok:false,message:'로그인 API 진단 실패. 추가 호출 금지',diagnostic:{upstreamHttpStatus:http,apiStatus:status,errorCode}},502);
 } catch {return reply({ok:false,message:'서버 처리 오류. 추가 호출 금지'},503);}
});
