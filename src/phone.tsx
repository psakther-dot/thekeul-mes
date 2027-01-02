// 폰 화면(2027-01-02 사용자 선택: docs/mockup/phone-ui.html 추천안 1A·2A·3A·4A·5A·6A). 폭 650px 이하에서만 쓰고 PC·태블릿은 그대로 둔다.
// 공용 틀: 제목줄 단추, 아래 단추 5개, 전체 메뉴, 검색 한 칸 + [필터] 창, 길게 눌러 여러 건 선택. 모양은 phone.css
import {openPushSettings} from './push';
import {openQrScan} from './qr';
import React,{useEffect,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeftRight,BarChart3,BellRing,Boxes,Building2,CalendarDays,ChevronLeft,ClipboardList,ClipboardPaste,Download,Factory,FilePlus2,FileText,LayoutGrid,PaintBucket,Phone,MapPin,Package,PackagePlus,Receipt,RefreshCw,ScanQrCode,Search,ShoppingCart,SlidersHorizontal,Tags,TrendingUp,Truck,UserCog} from 'lucide-react';
import {useBackLayer,useCanGoBack,goBack} from './backNav';
import {addressForMap} from './OrderInfoCards';
import './phone.css';

const MQ='(max-width:650px)';
const mql=typeof window==='undefined'?null:window.matchMedia(MQ);
const subMq=(fn:()=>void)=>{mql?.addEventListener('change',fn);return()=>mql?.removeEventListener('change',fn);};
export const usePhone=()=>useSyncExternalStore(subMq,()=>!!mql?.matches);

// ---- 검색·필터·선택 상태(메뉴를 옮기면 비운다) ----
type State={q:string;sheet:boolean;pick:boolean;host:HTMLElement|null;on:number;home:boolean};
let state:State={q:'',sheet:false,pick:false,host:null,on:0,home:true};
const subs=new Set<()=>void>();
const set=(p:Partial<State>)=>{state={...state,...p};document.documentElement.classList.toggle('ph-pick',state.pick);subs.forEach(f=>f());};
const sub=(f:()=>void)=>{subs.add(f);return()=>{subs.delete(f);};};
const useStore=<K extends keyof State>(k:K)=>useSyncExternalStore(sub,()=>state[k]);
const resets=new Set<()=>void>();
/** [필터] 창의 빈 자리. 늘 같은 함수여야 다시 그릴 때 자리가 비었다고 잘못 알지 않는다 */
const hostRef=(el:HTMLElement|null)=>queueMicrotask(()=>set({host:el}));

/** 폰 검색칸에 적은 말(PC에서는 늘 빈칸) */
export const usePhoneQuery=()=>{const q=useStore('q'),phone=usePhone();return phone?q:'';};
/** 띄어 적은 말이 모두 들어 있으면 맞는 것으로 본다 */
export const phoneHit=(q:string,v:unknown[])=>{if(!q.trim())return true;const s=v.filter(Boolean).join(' ').toLowerCase();return q.trim().toLowerCase().split(/\s+/).every(w=>s.includes(w));};

/** 폰에서는 [필터] 창 안에, PC·태블릿에서는 제자리에 보이는 도구. active=조건이 걸려 있음(필터 단추에 점), reset=[초기화]를 누를 때 */
export function PhoneFilter({cls,active=false,reset,children}:{cls:string;active?:boolean;reset?:()=>void;children:React.ReactNode}){
 const phone=usePhone(),host=useStore('host'),open=useStore('sheet');
 useEffect(()=>{if(!phone||!active)return;set({on:state.on+1});return()=>set({on:state.on-1});},[phone,active]);
 useEffect(()=>{if(!reset)return;resets.add(reset);return()=>{resets.delete(reset);};});
 if(!phone)return <>{children}</>;
 return open&&host?createPortal(<div className={cls}>{children}</div>,host):null;
}

const ROW='.mes-lookup-table tbody tr.mes-lookup-row,.fw-list tbody tr:not(.fw-group-row)';
const SEL='.mes-content .mes-lookup-table .mes-order-number-select';
const endPick=async()=>{for(const b of Array.from(document.querySelectorAll<HTMLButtonElement>(SEL+'.is-selected')))if(b.isConnected){b.click();await new Promise(r=>setTimeout(r,0));}set({pick:false});};
// 카드를 길게 누르면 여러 건 선택. 선택 중에는 카드 어디를 눌러도 선택/해제
function useLongPress(phone:boolean){
 useEffect(()=>{
  if(!phone)return;
  let t=0,x=0,y=0,eat=false;
  const rowOf=(e:Event)=>{const el=e.target instanceof Element?e.target:null;const r=el?.closest(ROW);return r&&r.closest('.mes-content')&&!el!.closest('.mes-lookup-detail-row,.sk-acts,a')?r:null;};
  const btn=(r:Element)=>r.querySelector<HTMLButtonElement>('.mes-order-number-select:not(:disabled)');
  const down=(e:PointerEvent)=>{eat=false;const r=rowOf(e);clearTimeout(t);if(!r||state.pick||!btn(r)||!document.querySelector('.mes-content .shipment-bulk,.mes-content .fw-toolbar-bulk'))return;x=e.clientX;y=e.clientY;t=window.setTimeout(()=>{eat=true;set({pick:true});btn(r)?.click();navigator.vibrate?.(20);},450);};
  const move=(e:PointerEvent)=>{if(Math.abs(e.clientX-x)>10||Math.abs(e.clientY-y)>10)clearTimeout(t);};
  const up=()=>clearTimeout(t);
  const click=(e:MouseEvent)=>{if(!e.isTrusted&&(e.target as Element)?.closest?.('.mes-order-number-select'))return;const r=rowOf(e);if(!r)return;if(eat){eat=false;e.preventDefault();e.stopPropagation();return;}if(!state.pick)return;e.preventDefault();e.stopPropagation();btn(r)?.click();};
  document.addEventListener('pointerdown',down);document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);document.addEventListener('pointercancel',up);window.addEventListener('scroll',up,true);document.addEventListener('click',click,true);
  return()=>{clearTimeout(t);document.removeEventListener('pointerdown',down);document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',up);window.removeEventListener('scroll',up,true);document.removeEventListener('click',click,true);};
 },[phone]);
}

// ---- 아래 단추 ----
const ICON:Record<string,typeof Truck>={my:Package,ship:Truck,stock_in:PackagePlus,insights:BarChart3,tasks:BellRing,lookup:ClipboardList,dispatch:Truck,calendar:CalendarDays,work:Factory,order_import:ClipboardPaste,sales_order:FilePlus2,admin:FilePlus2,accounts:UserCog,finish:PaintBucket,purchase:ShoppingCart,purchase_po:FileText,purchase_vendor:Building2,purchase_stats:TrendingUp,dispatch_stats:TrendingUp,dispatch_sales:Receipt,stock:Boxes,stock_items:Tags,outsource:ArrowLeftRight,ecount_admin:ClipboardList};
const SHORT:Record<string,string>={my:'내 발주',ship:'출하',stock_in:'재고 넣기',insights:'홈',tasks:'업무요청',lookup:'발주서',work:'작업지시서',dispatch:'출고',finish:'후처리',purchase:'구매요청',purchase_po:'구매발주',purchase_vendor:'구매처',purchase_stats:'구매현황',dispatch_stats:'출고현황',dispatch_sales:'판매대기',stock:'재고',stock_items:'품목',order_import:'발주등록',sales_order:'주문서',accounts:'계정관리',ecount_admin:'이카운트',admin:'생산승인',calendar:'캘린더'};
const BY_DEPT:Record<string,string[]>={'생산부':['work','finish','stock','tasks'],'출하':['ship','work','finish','tasks'],'영업부':['my','lookup','work','tasks'],'구매부':['purchase','purchase_po','stock','tasks'],'대표':['insights','lookup','dispatch','tasks'],'경영관리부':['insights','lookup','dispatch','tasks']};
const pick4=(tabs:string[],dept:string,mine:string[]|null)=>{const base=(mine||BY_DEPT[dept]||['insights','lookup','work','dispatch']).filter(t=>tabs.includes(t));if(mine&&base.length)return base.slice(0,4);return [...base,...['lookup','work','dispatch','tasks','purchase','stock'].filter(t=>tabs.includes(t)&&!base.includes(t))].slice(0,4);};
const load=(k:string):string[]|null=>{try{const v=JSON.parse(localStorage.getItem(k)||'null');return Array.isArray(v)?v.map(String):null;}catch{return null;}};
const BIG='mes-phone-big';
const applyBig=(on:boolean)=>document.documentElement.classList.toggle('ph-big',on);
try{applyBig(localStorage.getItem(BIG)==='1');}catch{/* 선택 사항 */}

type Nav={userId:string;dept:string;name:string;tabs:string[];active:string;label:Record<string,string>;badge:Record<string,[number,string]>;groups:{name:string;tabs:string[]}[];go:(t:string)=>void;onSignOut:()=>void;onInstall?:()=>void;onView?:()=>void;onOrder?:()=>void};
/** 부서별 폰 첫 화면(PhoneDept.tsx). 로그인하면 이 메뉴부터 열린다 */
export const DEPT_HOME:Record<string,string>={'영업부':'my','출하':'ship'};
/** 아래에 큰 [QR 찍기]를 두는 메뉴. 다른 메뉴는 제목줄 그림 단추 */
const BIG_SCAN=['insights','work'];
/** 아래 단추 줄 + [전체] 화면 */
export function PhoneNav(p:Nav){
 const phone=usePhone();useLongPress(phone);
 const key='mes-phone-tabs:'+p.userId;
 const[more,setMore]=useState(false),[find,setFind]=useState(''),[mine,setMine]=useState<string[]|null>(()=>load(key)),[edit,setEdit]=useState<string[]|null>(null),[big,setBig]=useState(()=>document.documentElement.classList.contains('ph-big'));
 const pick=useStore('pick');
 useBackLayer(phone&&more,()=>{if(edit)setEdit(null);else setMore(false);});
 useBackLayer(phone&&pick,()=>void endPick());
 useEffect(()=>{set({q:'',sheet:false,pick:false});setMore(false);setEdit(null);setFind('');window.scrollTo(0,0);},[p.active]);
 useEffect(()=>{if(!phone)set({sheet:false,pick:false});},[phone]);
 const four=pick4(p.tabs,p.dept,mine),home=four.includes(p.active);
 useEffect(()=>{set({home});},[home]);
 if(!phone)return null;
 const go=(t:string)=>{setMore(false);setFind('');if(state.pick)void endPick();p.go(t);};
 const n=(t:string)=>p.badge[t]?.[0]>0?<em title={p.badge[t][1]}>{p.badge[t][0]>99?'99+':p.badge[t][0]}</em>:null;
 const rest=p.tabs.filter(t=>!four.includes(t)&&!(t==='dispatch'&&four.includes('ship'))&&!(t==='ship'&&four.includes('dispatch'))).reduce((s,t)=>s+(p.badge[t]?.[0]||0),0);
 const save=(l:string[]|null)=>{setMine(l);setEdit(null);try{l?localStorage.setItem(key,JSON.stringify(l)):localStorage.removeItem(key);}catch{/* 저장 못 해도 이번에는 쓴다 */}};
 return <>{more&&<div className="ph-more" role="dialog" aria-label="전체 메뉴"><div className="ph-more-h"><b>{edit?'아래 단추 고르기':'전체 메뉴'}</b></div>
  {edit?<p className="ph-note">아래에 둘 메뉴를 4개까지 고르세요. 이 폰에만 적용됩니다. ({edit.length}/4)</p>:<label className="ph-find"><Search size={19}/><input placeholder="메뉴 찾기" aria-label="메뉴 찾기" value={find} onChange={e=>setFind(e.target.value)}/></label>}
  {p.groups.map(g=>{const l=g.tabs.filter(t=>!find.trim()||((p.label[t]||t)+g.name).replace(/\s/g,'').includes(find.replace(/\s/g,'')));return !l.length?null:<React.Fragment key={g.name}><h3>{g.name}</h3><div className="ph-tiles">{l.map(t=>{const I=ICON[t]||FileText,at=edit?edit.indexOf(t):-1;return <button type="button" key={t} className={(edit?at>=0:t===p.active)?'is-on':''} aria-pressed={edit?at>=0:undefined} onClick={()=>{if(!edit){go(t);return;}setEdit(at>=0?edit.filter(x=>x!==t):edit.length<4?[...edit,t]:edit);}}><I size={23} strokeWidth={1.8}/>{p.label[t]||t}{edit?at>=0&&<em className="is-no">{at+1}</em>:n(t)}</button>;})}</div></React.Fragment>;})}
  {edit?<div className="ph-two"><button type="button" onClick={()=>save(null)}>처음대로</button><button type="button" className="is-pri" disabled={!edit.length} onClick={()=>save(edit)}>저장</button></div>
  :<><h3>설정</h3><div className="ph-two"><button type="button" aria-pressed={big} className={big?'is-on':''} onClick={()=>{const v=!big;setBig(v);applyBig(v);try{localStorage.setItem(BIG,v?'1':'0');}catch{/* 선택 사항 */}}}>글자 크게 {big?'켜짐':'꺼짐'}</button><button type="button" onClick={()=>{setFind('');setEdit(four);}}>아래 단추 바꾸기</button><button type="button" onClick={()=>{setMore(false);openPushSettings();}}><BellRing size={17}/> 알림 받기</button>
   {p.onView&&<button type="button" onClick={()=>{setMore(false);p.onView!();}}>계정별 화면 보기</button>}{p.onInstall&&<button type="button" onClick={p.onInstall}><Download size={17}/> 앱 설치</button>}{p.onOrder&&<button type="button" onClick={p.onOrder}>메뉴 순서</button>}<button type="button" onClick={p.onSignOut}>로그아웃</button></div><p className="ph-note">{p.name}{p.dept?' · '+p.dept:''}</p></>}
 </div>}
 {!more&&!pick&&BIG_SCAN.includes(p.active)&&<button type="button" className="ph-scan" onClick={openQrScan}><ScanQrCode size={22}/>QR 찍기</button>}
 <div className="ph-tabs" role="navigation" aria-label="아래 메뉴">{four.map(t=>{const I=ICON[t]||FileText;const on=!more&&t===p.active;return <button type="button" key={t} className={on?'is-on':''} aria-current={on?'page':undefined} onClick={()=>go(t)}><I size={23} strokeWidth={on?2.2:1.8}/><span>{SHORT[t]||p.label[t]}</span>{n(t)}</button>;})}
  <button type="button" className={more||!four.includes(p.active)?'is-on':''} aria-expanded={more} onClick={()=>{setEdit(null);setMore(v=>!v);}}><LayoutGrid size={23} strokeWidth={1.8}/><span>전체</span>{rest>0&&<i aria-label="처리할 것 있음"/>}</button></div></>;
}

/** 제목줄 왼쪽: 열린 창이 있거나 아래 단추에 없는 메뉴면 ‹, 여러 건 선택 중이면 취소 */
export function PhoneBack(){
 const phone=usePhone(),layer=useCanGoBack(),any=useCanGoBack(true),home=useStore('home'),can=home?layer:any,pick=useStore('pick');
 if(!phone)return null;
 if(pick)return <button type="button" className="ph-head-tx" onClick={()=>void endPick()}>취소</button>;
 return can?<button type="button" className="ph-head-btn" aria-label="뒤로" onClick={goBack}><ChevronLeft size={27}/></button>:null;
}
export function PhoneHeadRight({onRefresh,active}:{onRefresh:()=>void;active:string}){
 const phone=usePhone(),pick=useStore('pick');
 if(!phone)return null;
 if(pick)return <button type="button" className="ph-head-tx" onClick={()=>document.querySelector<HTMLElement>('.mes-content .shipment-bulk label input,.mes-content .fw-toolbar-bulk .fw-pick-all')?.click()}>전체</button>;
 // 메뉴마다 따로 불러오는 것이 있어 그 화면의 [새로고침]을 대신 누른다(폰에서는 단추가 안 보인다)
 return <>{!BIG_SCAN.includes(active)&&<button type="button" className="ph-head-btn" aria-label="QR 찍기" onClick={openQrScan}><ScanQrCode size={21}/></button>}<button type="button" className="ph-head-btn" aria-label="새로고침" onClick={()=>{const b=Array.from(document.querySelectorAll<HTMLButtonElement>('.mes-content button')).find(x=>x.textContent?.trim()==='새로고침');if(b)b.click();else onRefresh();}}><RefreshCw size={20}/></button></>;
}

const PLACE:Record<string,string>={lookup:'거래처·번호·품목 검색',work:'거래처·번호·품목 검색',dispatch:'거래처·번호·품목·차량 검색',finish:'거래처·번호·품목 검색',dispatch_sales:'거래처·번호·품목 검색',purchase:'품목·거래처·구매처 검색',purchase_po:'구매처·번호·품목 검색',purchase_vendor:'구매처·담당·전화 검색',stock:'품목명·규격 검색',tasks:'할 일·거래처·이름 검색'};
const NO_FILTER=['purchase_vendor','stock'];
/** 검색 한 칸 + [필터] 창 */
export function PhoneSearch({tab}:{tab:string}){
 const phone=usePhone(),q=useStore('q'),open=useStore('sheet'),on=useStore('on'),pick=useStore('pick');
 const[canPick,setCanPick]=useState(false);
 useBackLayer(phone&&open,()=>set({sheet:false}));
 useEffect(()=>{if(open)setCanPick(!!document.querySelector('.mes-content .shipment-bulk label,.mes-content .fw-toolbar-bulk'));},[open]);
 if(!phone||!PLACE[tab])return null;
 const root=document.querySelector('.mes-app-root')||document.body;
 return <>{!pick&&<div className="ph-search"><label className="ph-find"><Search size={19}/><input type="search" enterKeyHint="search" placeholder={PLACE[tab]} aria-label={PLACE[tab]} value={q} onChange={e=>set({q:e.target.value})} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}/></label>
   {!NO_FILTER.includes(tab)&&<button type="button" className={'ph-filter'+(on>0?' is-on':'')} onClick={()=>set({sheet:true})}><SlidersHorizontal size={18}/>필터</button>}</div>}
  {open&&createPortal(<div className="ph-ov" role="presentation" onClick={()=>set({sheet:false})}><div className="ph-sheet" role="dialog" aria-modal="true" aria-label="필터" onClick={e=>e.stopPropagation()}><i className="ph-grip"/><h3>필터</h3>
   <div className="ph-sheet-b" ref={hostRef}/>
   {canPick&&<button type="button" className="ph-pickstart" onClick={()=>set({sheet:false,pick:true})}>여러 건 선택 <small>카드를 길게 눌러도 됩니다</small></button>}
   <div className="ph-sheet-f"><button type="button" onClick={()=>{set({q:''});resets.forEach(f=>f());}}>초기화</button><button type="button" className="is-pri" onClick={()=>set({sheet:false})}>결과 보기</button></div></div></div>,root)}</>;
}

// ---- 전화·지도 ----
export const phoneNo=(...v:(string|null|undefined)[])=>{for(const t of v){const m=String(t||'').match(/0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/);if(m)return m[0].replace(/\D/g,'');}return '';};
/** [전화] [지도]: 번호나 주소가 없으면 그 단추는 안 나온다 */
export function CallMap({tel,address}:{tel:string;address?:string|null}){
 const a=(address||'').trim();const addr=a==='-'?'':a;
 return <>{tel&&<a className="ph-act" href={'tel:'+tel} onClick={e=>e.stopPropagation()}><Phone size={16}/>전화</a>}{addr&&<a className="ph-act" href={'https://map.naver.com/p/search/'+encodeURIComponent(addressForMap(addr))} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()}><MapPin size={16}/>지도</a>}</>;
}

// ---- 홈 ----
export type HomeCard={key:string;name:string;sub:string;no:string;tag:React.ReactNode;done:number;total:number;onOpen:()=>void};
export function PhoneHome({tiles,cards}:{tiles:{n:string;c:number;red?:boolean;go:()=>void}[];cards:HomeCard[]}){
 if(!usePhone())return null;
 return <div className="ph-home"><div className="ph-kpi">{tiles.map(t=><button type="button" key={t.n} className={t.red&&t.c?'is-red':''} onClick={t.go}>{t.n}<b>{t.c.toLocaleString()}<small>건</small></b></button>)}</div>
  <h3>먼저 할 것</h3>{!cards.length&&<p className="ph-note">진행중인 발주서가 없습니다.</p>}
  {cards.map(c=><button type="button" key={c.key} className="ph-card" onClick={c.onOpen}><span className="ph-l"><b>{c.name}</b>{c.tag}</span><small>{c.sub}</small><span className="ph-l"><ProgressBar done={c.done} total={c.total}/><small>{c.no}</small></span></button>)}</div>;
}
export const ProgressBar=({done,total}:{done:number;total:number})=><span className="ph-bar"><i className={total>0&&done>=total?'is-done':''}><u style={{width:(total?Math.round(done/total*100):0)+'%'}}/></i><b>{done}/{total}</b></span>;
