// 휴대폰·PC 푸시 알림 켜기/끄기(2027-01-03). DB 20270103120000_web_push.sql, 보내기 supabase/functions/mes-push, 띄우기 public/assets/tkmes-sw-*.js
import type {SupabaseClient} from '@supabase/supabase-js';
import {isInApp,isIos,standalone,swReady} from './pwa';
import type {AlarmTarget} from './alarm';
import {qrTarget} from './qr';
export type PushInfo={key:string|null;on:boolean;brief:boolean;off:string[];kinds:string[]};
export type PushTarget=AlarmTarget&{notice?:string|null;/* 종이 QR로 들어옴 */qr?:boolean};
const WHO='mes-push-user',OPEN='mes-push-settings';
export const openPushSettings=()=>window.dispatchEvent(new Event(OPEN));
export function onPushSettings(f:()=>void){window.addEventListener(OPEN,f);return()=>window.removeEventListener(OPEN,f);}
/** 이 기기에서 알림을 켤 수 없는 까닭. 켤 수 있으면 '' */
export function pushBlock():string{
 if(!window.isSecureContext)return '알림은 https로 시작하는 주소에서만 켤 수 있습니다. 지금은 시험용 주소입니다.';
 if(isInApp)return '카카오톡 같은 앱 안에서는 켤 수 없습니다. 다른 브라우저로 열어 주세요.';
 if(isIos&&!standalone())return '아이폰·아이패드는 먼저 앱으로 설치한 뒤, 홈 화면의 TK MES로 열어야 켤 수 있습니다.';
 if(!('PushManager' in window)||!('Notification' in window)||!('serviceWorker' in navigator))return '이 브라우저는 알림을 지원하지 않습니다. 크롬이나 삼성 인터넷으로 열어 주세요.';
 if(Notification.permission==='denied')return isIos?'이 기기에서 알림이 막혀 있습니다. 아이폰 설정 → 알림 → TK MES에서 허용해 주세요.':'이 기기에서 알림이 막혀 있습니다. 주소창 왼쪽 그림(또는 앱 정보) → 알림 → 허용으로 바꿔 주세요.';
 return '';
}
const b64=(b:ArrayBuffer|null)=>b?btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''):'';
const bytes=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const mine=async()=>{const r=await swReady();return r?.pushManager?await r.pushManager.getSubscription():null;};
const who=(v?:string|null)=>{try{if(v===undefined)return localStorage.getItem(WHO);v===null?localStorage.removeItem(WHO):localStorage.setItem(WHO,v);}catch{/* 선택 사항 */}return null;};
const device=()=>{const u=navigator.userAgent;return isIos?'아이폰·아이패드':/Android/.test(u)?'안드로이드 '+(/SamsungBrowser/.test(u)?'삼성 인터넷':'크롬'):'PC '+(/Edg\//.test(u)?'엣지':/Firefox/.test(u)?'파이어폭스':'크롬');};
export async function getPush(db:SupabaseClient){const s=await mine().catch(()=>null);const {data,error}=await db.rpc('get_mes_push',{p_endpoint:s?.endpoint||''});if(error)throw new Error(/schema cache|does not exist/i.test(error.message)?'알림 DB가 아직 적용되지 않았습니다.':error.message);return data as PushInfo;}
async function subscribe(db:SupabaseClient,uid:string,key:string){
 const r=await swReady();if(!r)throw new Error('앱 준비가 안 됐습니다. 화면을 새로고침한 뒤 다시 눌러 주세요.');
 let s=await r.pushManager.getSubscription();if(s&&b64(s.options.applicationServerKey)!==key){await s.unsubscribe();s=null;}
 s=s||await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes(key)});
 const {error}=await db.rpc('save_mes_push_device',{p_endpoint:s.endpoint,p_p256dh:b64(s.getKey('p256dh')),p_auth:b64(s.getKey('auth')),p_name:device()});if(error){await s.unsubscribe().catch(()=>{});throw new Error(error.message);}
 who(uid);
}
export async function pushOn(db:SupabaseClient,uid:string,key:string|null){
 if(!key)throw new Error('알림 보내는 서버가 아직 준비되지 않았습니다.');
 const p=await Notification.requestPermission();if(p!=='granted')throw new Error(p==='denied'?pushBlock():'알림 허용을 눌러야 켜집니다.');
 await subscribe(db,uid,key);
}
export async function pushOff(db:SupabaseClient){const s=await mine().catch(()=>null);who(null);if(!s)return;const {error}=await db.rpc('drop_mes_push_device',{p_endpoint:s.endpoint});await s.unsubscribe().catch(()=>false);if(error)throw new Error(error.message);}
/** 로그인 뒤: 다른 사람이 켜 둔 기기면 끊고, 내가 켜 둔 기기인데 등록이 사라졌으면 다시 잇는다 */
export async function syncPush(db:SupabaseClient,uid:string){const w=who();if(!w||pushBlock())return;
 if(w!==uid){const s=await mine();who(null);await s?.unsubscribe();return;}
 if(Notification.permission!=='granted')return;const i=await getPush(db);if(i.key&&!i.on)await subscribe(db,uid,i.key);}
/** 로그아웃: 이 기기 알림을 먼저 끊는다(다음에 쓰는 사람에게 안 가게). 늦어도 3초 안에 로그아웃한다 */
export async function leave(db:SupabaseClient){if(who())await Promise.race([pushOff(db).catch(()=>{}),new Promise(r=>setTimeout(r,3000))]);await db.auth.signOut();}

/* ---- 알림을 눌러 들어옴 ---- */
let wait:PushTarget|null=null;let tell:(()=>void)|null=null;
const put=(t:PushTarget)=>{if(!t?.kind||(t.kind as string)==='test')return;wait=t;tell?.();};
export const openTarget=put;
export function installPush(){
 const q=new URLSearchParams(location.search),v=q.get('open');
 if(v){const[kind,order_id,notice]=v.split('.');put({kind:kind as PushTarget['kind'],order_id:order_id||null,notice:notice||null});q.delete('open');const s=q.toString();history.replaceState(history.state,'',location.pathname+(s?'?'+s:'')+location.hash);}
 const qr=qrTarget(q.get('q'));if(qr){put(qr);q.delete('q');const s=q.toString();history.replaceState(history.state,'',location.pathname+(s?'?'+s:'')+location.hash);}
 navigator.serviceWorker?.addEventListener('message',e=>{if(e.data?.mesOpen)put(e.data.mesOpen);});
}
export const takePush=()=>{const t=wait;wait=null;return t;};
export const peekPush=()=>wait;
export function onPushOpen(f:()=>void){tell=f;return()=>{if(tell===f)tell=null;};}
