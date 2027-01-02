// TK MES 앱(PWA) 공용 기능(2027-01-02, 시안 docs/mockup/pwa-app.html): 설치, 새 버전 확인, 인터넷 끊김, 작성 중 확인.
// 파일 이름 규칙: 운영 배포는 assets/ 안의 파일만 받고 "이름이 같은데 내용이 다른 파일"은 거부한다.
// 그래서 public/assets/tkmes-* 를 고칠 때는 이름 끝 번호를 올리고 index.html·tkmes-app-*.json·아래 SW도 같이 바꾼다.
import {useSyncExternalStore} from 'react';
const SW='tkmes-sw-2.js';
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
type State={canPrompt:boolean;installed:boolean;update:boolean;down:boolean;back:boolean;okAt:number;unsure:boolean;blocked:boolean;saved:boolean};
let s:State={canPrompt:false,installed:false,update:false,down:false,back:false,okAt:Date.now(),unsure:false,blocked:false,saved:false};
const subs=new Set<()=>void>();
export const setPwa=(p:Partial<State>)=>{if((Object.keys(p) as (keyof State)[]).every(k=>s[k]===p[k]))return;s={...s,...p};subs.forEach(f=>f());};
export const usePwa=()=>useSyncExternalStore(f=>{subs.add(f);return()=>{subs.delete(f);};},()=>s);

/* ---- 설치 ---- */
const ua=typeof navigator==='undefined'?'':navigator.userAgent;
export const isIos=/iPhone|iPad|iPod/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1);
export const isInApp=/KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV/i.test(ua); // 카카오톡 등 앱 안 화면에서는 설치할 수 없다
export const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||(navigator as Navigator&{standalone?:boolean}).standalone===true;
export const isTouch=()=>window.matchMedia('(hover:none) and (pointer:coarse)').matches;
const DONE='mes-installed'; // 이 브라우저에서 이미 설치함(브라우저로 다시 열었을 때 안내를 또 띄우지 않게)
export const wasInstalled=()=>{try{return localStorage.getItem(DONE)==='1';}catch{return false;}};
let ask:InstallEvent|null=null;
export async function promptInstall(){const e=ask;if(!e)return false;ask=null;setPwa({canPrompt:false});await e.prompt();return (await e.userChoice).outcome==='accepted';}

/* ---- 작성 중: 지금 메뉴나 팝업에 입력한 값이 저장 전인지. 저장이 되거나 그 화면을 닫으면 풀린다 ---- */
let roots=new Set<Element>();let writing=0;
const SKIP='.mes-lookup-tools,.shipment-toolbar,.mes-topbar,.pr-resline,[type=search],[type=checkbox],[type=radio]';
function onTyped(e:Event){const t=e.target;if(!(t instanceof Element)||!t.matches('input,textarea,select,[contenteditable=true]')||t.closest(SKIP)||/검색/.test((t.getAttribute('placeholder')||'')+(t.getAttribute('aria-label')||'')))return;
 const r=t.closest('[role=dialog],.mes-lookup-detail,.mes-content');if(r)roots.add(r);}
export const isBusyWriting=()=>{roots=new Set([...roots].filter(r=>r.isConnected));return writing>0||roots.size>0;};

/* ---- 인터넷 끊김: DB로 가는 모든 요청이 여기를 지난다 ---- */
const READ=/\/rpc\/(get|list|search|match|count|preview)_|\/rpc\/read_mes_notices|\/object\/(sign|list|info)\/|\/functions\/v1\//;
const saveError=(message:string,name='저장 안 됨')=>Object.assign(new Error(message),{name});
// 저장마다 고유번호를 붙인다: 답이 끊기면 브라우저가 같은 요청을 스스로 다시 보내는데, DB(mes_pre_request)가 같은 번호의 두 번째를 막는다
const ONCE='x-mes-request-id';
function newKey(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return [...b].map((x,i)=>([4,6,8,10].includes(i)?'-':'')+x.toString(16).padStart(2,'0')).join('');}
function withKey(input:RequestInfo|URL,init?:RequestInit):RequestInit{const h=new Headers(init?.headers??(input instanceof Request?input.headers:undefined));h.set(ONCE,newKey());return {...init,headers:h};}
const isDup=async(r:Response)=>r.status===409&&(await r.clone().text().catch(()=>'')).includes('"MES_DUP"');
let fails=0;
export const netFetch:typeof fetch=async(input,init)=>{
 const url=typeof input==='string'?input:input instanceof URL?input.href:input.url,method=(init?.method||(input instanceof Request?input.method:'GET')).toUpperCase();
 const write=method!=='GET'&&method!=='HEAD'&&!url.includes('/auth/v1/')&&!READ.test(url);
 if(write&&!navigator.onLine){setPwa({down:true,blocked:true});throw saveError('인터넷이 끊겨 저장하지 않았습니다. 연결된 뒤 다시 눌러 주세요.');}
 if(write)writing++;const req=write&&url.includes('/rest/v1/')?withKey(input,init):init;
 try{const res=await fetch(input,req);fails=0;if(s.down)restored();else s.okAt=Date.now();if(write&&res.ok)roots.clear();
  if(write&&await isDup(res)){roots.clear();setPwa({saved:true});throw saveError('이미 저장됐습니다. 다시 누르지 마세요.','저장됨');}
  return res;}
 catch(e){if((e as Error)?.name==='저장됨'||(e as Error)?.name==='AbortError'||init?.signal?.aborted)throw e;
  if(++fails>1||!navigator.onLine)setPwa({down:true,back:false});
  // 서버가 받았는지 알 수 없다: 저절로 다시 보내지 않고 사용자가 확인하게 한다
  if(write){setPwa({unsure:true});throw saveError('인터넷 문제로 저장됐는지 확인하지 못했습니다. 새로고침해서 확인한 뒤 다시 해 주세요.');}
  throw e;}
 finally{if(write)writing--;}
};
function restored(){fails=0;setPwa({down:false,blocked:false,back:true,okAt:Date.now()});setTimeout(()=>setPwa({back:false}),5000);}

/* ---- 새 버전: 서버의 첫 화면이 가리키는 파일 이름이 지금 것과 다르면 새 버전. 저절로 새로고침하지 않는다 ---- */
const bundle=(t:string)=>[...new Set(t.match(/assets\/index-[A-Za-z0-9_-]+\.(?:js|css)/g)||[])].sort().join();
const here=()=>location.href.split(/[?#]/)[0];
let checkedAt=0;
async function checkUpdate(){if(!navigator.onLine||s.update||Date.now()-checkedAt<60000)return;checkedAt=Date.now();
 try{const mine=bundle([...document.querySelectorAll('script[src],link[href]')].map(e=>e.getAttribute('src')||e.getAttribute('href')).join(' '));
  const r=await fetch(here(),{cache:'no-store'});if(!r.ok||!mine)return;const now=bundle(await r.text());if(now&&now!==mine)setPwa({update:true});}catch{/* 다음에 다시 확인 */}}
/** 브라우저에 남은 옛 첫 화면을 새것으로 바꾼 다음 다시 연다 */
export async function applyUpdate(){if(isBusyWriting())return false;const r=await fetch(here(),{cache:'reload'}).catch(()=>null);if(!r?.ok||isBusyWriting())return false;location.reload();return true;}

let sw:Promise<ServiceWorkerRegistration|null>=Promise.resolve(null);
/** 켜진 서비스 워커(푸시 알림용). 개발 화면(5173)에는 없다 */
export async function swReady(){const r=await sw;if(!r)return null;for(let i=0;i<50&&!r.active;i++)await new Promise(f=>setTimeout(f,100));return r.active?r:null;}
export function installPwa(){
 setPwa({installed:standalone(),down:!navigator.onLine});
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();ask=e as InstallEvent;try{localStorage.removeItem(DONE);}catch{/* 선택 사항 */}setPwa({canPrompt:true});});
 window.addEventListener('appinstalled',()=>{try{localStorage.setItem(DONE,'1');}catch{/* 선택 사항 */}setPwa({installed:true,canPrompt:false});});
 window.addEventListener('offline',()=>setPwa({down:true,back:false}));
 window.addEventListener('online',()=>{if(s.down)restored();});
 document.addEventListener('input',onTyped,true);document.addEventListener('change',onTyped,true);
 if(!import.meta.env.PROD)return;
 window.addEventListener('beforeunload',e=>{if(isBusyWriting())e.preventDefault();});
 setInterval(()=>void checkUpdate(),300000);setTimeout(()=>void checkUpdate(),60000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkUpdate();});
 // 서비스 워커는 아무것도 저장하지 않는다(끊겼을 때 안내 화면만). 서버가 범위를 허락하지 않으면 좁은 범위로 등록된다
 if('serviceWorker' in navigator){const f=import.meta.env.BASE_URL+'assets/'+SW,o={updateViaCache:'none'} as const;sw=navigator.serviceWorker.register(f,{...o,scope:import.meta.env.BASE_URL}).catch(()=>navigator.serviceWorker.register(f,o)).catch(()=>null);/* 없어도 MES는 그대로 */}
}
