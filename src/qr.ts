// 종이 QR(2027-01-03 사용자 선택, docs/mockup/order-qr.html 1A·2B·3A·4B): 작업지시서·발주서를 찍으면 그 건이 열린다.
// QR에는 이 MES 주소와 발주서 고유값만 넣는다(거래처·금액 없음). 발주번호가 바뀌어도 열리고, 로그인해야 보인다.
import qrcode from 'qrcode-generator';
import type {PushTarget} from './push';
export type QrKind='work'|'order';
const hex=(id:string)=>id.replace(/-/g,'');
/** 고유값(UUID)을 22글자로 줄여 QR 칸을 크게 한다 */
const pack=(id:string)=>btoa((hex(id).match(/../g)||[]).map(h=>String.fromCharCode(parseInt(h,16))).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unpack=(s:string)=>Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
/** 주소의 q= 값 → 열 곳. 우리 것이 아니면 null */
export function qrTarget(q:string|null):PushTarget|null{
 const m=/^([wo])([\w-]{22})$/.exec(q||'');if(!m)return null;
 try{return {kind:m[1]==='w'?'work':'order',order_id:unpack(m[2]),qr:true};}catch{return null;}
}
/** 찍은 글에서 열 곳만 꺼낸다. 적힌 주소로는 가지 않는다 */
export const qrRead=(text:string)=>{try{return qrTarget(new URL(text.trim()).searchParams.get('q'));}catch{return null;}};
export const qrLink=(kind:QrKind,id:string)=>location.origin+location.pathname.replace(/[^/]*$/,'')+'?q='+(kind==='work'?'w':'o')+pack(id);
/** 인쇄용 검정 QR. 둘레 흰 여백 4칸까지 들어 있다 */
export function qrSvg(kind:QrKind,id:string){
 const q=qrcode(0,'M');q.addData(qrLink(kind,id));q.make();const n=q.getModuleCount();let d='';
 for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))d+=`M${c+4} ${r+4}h1v1h-1z`;
 return `<svg class="qr" viewBox="0 0 ${n+8} ${n+8}" shape-rendering="crispEdges" role="img" aria-label="폰으로 찍는 QR"><path fill="#000" d="${d}"/></svg>`;
}
const SCAN='mes-qr-scan';
export const openQrScan=()=>window.dispatchEvent(new Event(SCAN));
export function onQrScan(f:()=>void){window.addEventListener(SCAN,f);return()=>window.removeEventListener(SCAN,f);}
