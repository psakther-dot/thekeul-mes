import {PhoneHome} from './phone';
import {addDays,goDay,lateDays} from './dispatchTypes';
import './dispatchMore.css';
import React,{useEffect,useMemo,useState} from 'react';
import {isShipCode} from './shipCode';
import {finishDue,type FinishKind,type FinishSent} from './finish';
import type {SupabaseClient} from '@supabase/supabase-js';
import {CheckCircle2,ClipboardList,Clock,Factory,ListChecks,PackageCheck,PackageOpen,RefreshCw,Send,Truck} from 'lucide-react';
import WeatherCard from './WeatherCard';
import './insightsBoard.css';

// 운영 대시보드(2026-12-15 디자인 시안 적용, 공정 등록 폐지 후 흐름 기준)
// 작업지시 전(임시저장 포함) → 작업지시(미완료) → 완료 체크(출하팀) → 출고요청 → 출고완료
// - 품목 완료 = 작업지시서에서 출하팀·관리자가 완료 체크한 품목(list_mes_line_ready)
// - 작업지시 전 건수는 list_mes_unissued_orders(작업지시 권한 계정만, 권한이 없으면 0, 오류면 "—"). 2026-12-15 작업대기 메뉴 없앰
// - 2026-12-16 사용자 요청으로 주요 알림·발주서별 진행현황·납기순 작업지시·최근 10일 추이·거래처별 완료율 카드를 뺌(예전 코드는 커밋 4c70309)
// - 2026-12-16 품목 구분별 현황 카드도 빼고 오늘 납기 카드를 넣음
// - 읽기 전용 화면. 데이터를 바꾸지 않는다.

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;shipment_status?:string;created_at?:string};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;order_qty:number;treatment?:string|null};
type Dispatch={id:string;status:string;created_at:string;dispatched_at?:string|null;method:'vehicle'|'deliver'|'powder'|'parcel';unload_at:string|null;unload_type?:string|null;car_no?:string;dispatch_request_items:{line_id:string;qty:number}[]};
type Props={db:SupabaseClient;orders:Order[];lines:Line[];dispatches:Dispatch[];ready:Record<string,{at:string;name:string}>;isShipped?:(o:Order,l:Line)=>boolean;
  onGo:(tab:string,view?:string)=>void;onOpenOrder?:(a:Pick<OrderAlert,'order_id'|'sales_order_id'>)=>void;onRefresh:()=>void;
  /** 구매 납품 지연(2026-12-23 시안 purchase-more 5번): 납품 요청일이 지났는데 다 안 들어온 구매발주서 수·가장 오래 지난 날 수. 0이면 카드 안 보임 */
  taskTodo?:number;purchaseLate?:{late:number;oldest:number}};
// 취소·수정 알림(DB list_mes_order_alerts). 취소 해제·작업지시 취소는 보여주지 않는다(2026-12-16 사용자 요청)
export type OrderAlert={id:string;kind:'cancel'|'restore'|'return'|'edit';at:string;by:string;order_id:string|null;sales_order_id:string|null;order_no:string;customer:string;project:string;
  changes:{label:string;before:string;after:string}[];detail:{dispatch_cancelled?:number;dispatch_partial?:number;ready_lines?:number}};
type St='shipped'|'done'|'partial'|'open';
// 작업지시 전 발주서(list_mes_unissued_orders) 중 이 화면에서 쓰는 값
type Unissued={id:string;order_no:string;customer:string|null;project:string|null;due:string|null;line_count:number;draft?:boolean};

const ymd=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const localYmd=(iso?:string|null)=>{if(!iso)return '';const d=new Date(iso);return Number.isFinite(d.getTime())?ymd(d):''};
const pct=(a:number,b:number)=>b?Math.round(a/b*100):0;
const ACTIVE=['requested','confirmed'];

// 후처리 현황(2026-12-17 사용자 요청): 후처리 관리(list_mes_finish)와 같은 기준. 도금·도장 따로 보낼 품목 / 진행중(업체에 가 있음) / 최근 7일 입고, 업체별 진행중 표
type FinShip={id:string;line_id:string;kind:'plate'|'paint';vendor:string;qty:number;got:number;sent_on:string;last_on:string|null;receipts:{qty:number;received_on:string}[]};
type FinData={kinds:Record<string,FinishKind>;sent:FinishSent[];shipments:FinShip[]};
const KIND_NAME:Record<string,string>={plate:'도금',paint:'도장'};

export default function InsightsBoard({taskTodo,db,orders,lines,dispatches,ready,isShipped,onGo,onOpenOrder,onRefresh,purchaseLate}:Props){
 const [fin,setFin]=useState<FinData|null>(null);const [finError,setFinError]=useState('');
 useEffect(()=>{let live=true;void db.rpc('list_mes_finish').then(({data,error})=>{if(!live)return;setFinError(error?error.message:'');if(!error){/* 응답 모양이 다르면(빈 배열 등) 카드만 비우고 화면은 그대로 — 화면 검사(field-work-browser)가 첫 화면에서 멈추던 것 */const d=data as Partial<FinData>|null;setFin(d&&typeof d==='object'&&!Array.isArray(d)?{kinds:d.kinds||{},sent:d.sent||[],shipments:d.shipments||[]}:null);}});return ()=>{live=false};},[db,orders]);
 const [unissued,setUnissued]=useState<Unissued[]|null>(null);const queue=unissued?unissued.length:null;
 useEffect(()=>{let live=true;void db.rpc('list_mes_unissued_orders').then(({data,error})=>{if(!live)return;setUnissued(error||!Array.isArray(data)?null:data as Unissued[]);});return ()=>{live=false};},[db,orders]);
 // 취소·수정 알림
 const [alerts,setAlerts]=useState<OrderAlert[]|null>(null);const [alertError,setAlertError]=useState('');
 const [alertView,setAlertView]=useState<'all'|'cancel'|'edit'>('all');const [alertOpen,setAlertOpen]=useState('');const [alertWeek,setAlertWeek]=useState(false);
 useEffect(()=>{let live=true;void db.rpc('list_mes_order_alerts',{p_days:8}).then(({data,error})=>{if(!live)return;setAlertError(error?error.message:'');if(!error)setAlerts((data as OrderAlert[])||[]);});return ()=>{live=false};},[db,orders]);
 // 기본은 오늘 하루, 고르면 오늘 포함 7일
 const alertFrom=ymd(new Date(Date.now()-(alertWeek?6:0)*86400000));
 const periodAlerts=(alerts||[]).filter(a=>(a.kind==='cancel'||a.kind==='edit')&&localYmd(a.at)>=alertFrom);
 // 취소했다가 다시 해제한 발주서는 취소 줄에 표시만 해 둔다(아직 취소된 줄로 오해하지 않게)
 const undone=(a:OrderAlert)=>(alerts||[]).some(x=>x.kind==='restore'&&x.order_no===a.order_no&&x.at>a.at);
 const shownAlerts=periodAlerts.filter(a=>alertView==='all'||(alertView==='edit')===(a.kind==='edit'));
 const alertTime=(s:string)=>{const d=new Date(s),h=d.getHours();const t=(h<12?'오전 ':'오후 ')+(h%12||12)+':'+String(d.getMinutes()).padStart(2,'0');return alertWeek?(d.getMonth()+1)+'/'+d.getDate()+' ('+'일월화수목금토'[d.getDay()]+') '+t:t;};
 const alertText=(a:OrderAlert)=>{
  if(a.kind==='edit'){const all=alertOpen===a.id;const list=all?a.changes:a.changes.slice(0,2);
   return <>{list.map((c,i)=><div key={i} className="ib-change"><b>{c.label}</b>{c.before&&<s>{c.before}</s>}{c.before&&c.after&&' → '}{c.after&&<span>{c.after}</span>}{!c.after&&!/삭제$/.test(c.label)&&<span>(비움)</span>}</div>)}
    {a.changes.length>2&&<button type="button" className="ib-more" onClick={()=>setAlertOpen(all?'':a.id)}>{all?'접기':`외 ${a.changes.length-2}건 더 보기`}</button>}</>;}
  const n=(a.detail.dispatch_cancelled||0)+(a.detail.dispatch_partial||0);const t=[n?`출고요청 ${n}건 함께 취소`:'',a.detail.ready_lines?`완료된 품목 ${a.detail.ready_lines}개 있음`:''].filter(Boolean).join(' · ')||'발주서가 취소되었습니다';return undone(a)?<>{t} <small>(지금은 해제됨)</small></>:t;};
 const today=ymd(new Date());
 const days=(d:string|null)=>{if(!d)return null;const a=new Date(today+'T00:00:00').getTime(),b=new Date(d.slice(0,10)+'T00:00:00').getTime();return Number.isFinite(b)?Math.round((b-a)/86400000):null};

 const m=useMemo(()=>{
  // 택배·화물 표시용 코드는 완료 계산에서 뺀다
  const codes=new Set(lines.filter(l=>isShipCode(l.item_name)).map(l=>l.id));
  const byOrder=new Map<string,Line[]>();for(const l of lines){if(codes.has(l.id))continue;const a=byOrder.get(l.order_id);if(a)a.push(l);else byOrder.set(l.order_id,[l]);}
  // 전 품목이 발주수량만큼 출고됐으면 출고완료로 본다(발주서 조회의 진행도와 같은 기준, main.tsx orderStates)
  const out=new Map<string,number>();for(const d of dispatches)if(d.status==='dispatched')for(const i of d.dispatch_request_items||[])out.set(i.line_id,(out.get(i.line_id)||0)+Number(i.qty));
  const info=orders.map(o=>{const ls=byOrder.get(o.id)||[];const done=ls.filter(l=>ready[l.id]).length;
   const st:St=o.shipment_status==='shipped'||(ls.length>0&&ls.every(l=>(out.get(l.id)||0)>=Number(l.order_qty)))?'shipped':ls.length&&done===ls.length?'done':done>0?'partial':'open';
   const d=days(o.due_date);return {o,ls,done,st,d,late:st!=='shipped'&&st!=='done'&&d!==null&&d<0,soon:st!=='shipped'&&st!=='done'&&d!==null&&d>=0&&d<=3};});
  const live=info.filter(x=>x.st!=='shipped');
  const working=live.filter(x=>x.st!=='done');
  const doneOrders=live.filter(x=>x.st==='done');
  const activeDisp=dispatches.filter(d=>ACTIVE.includes(d.status));
  const weekAgo=ymd(new Date(Date.now()-6*86400000));
  const shippedWeek=dispatches.filter(d=>d.status==='dispatched'&&localYmd(d.dispatched_at)>=weekAgo).length;
  const wLines=working.flatMap(x=>x.ls),wDone=wLines.filter(l=>ready[l.id]).length;
  return {info,live,working,doneOrders,activeDisp,shippedWeek,wLines,wDone,
   late:working.filter(x=>x.late),soon:working.filter(x=>x.soon)};
 },[orders,lines,dispatches,ready,today]);

 // 오늘 납기인 발주서(취소 제외). 아직 할 일이 남은 것부터, 출고완료는 맨 아래
 const dueToday=[
  ...(unissued||[]).filter(r=>(r.due||'').slice(0,10)===today).map(r=>({key:'u'+r.id,ref:{order_id:null,sales_order_id:r.id},no:r.order_no,customer:r.customer||'거래처 미등록',project:r.project||'',rank:0,tag:'wait',name:r.draft?'임시저장':'작업지시 전',items:`${r.line_count}개`})),
  ...m.info.filter(x=>x.d===0).map(x=>({key:x.o.id,ref:{order_id:x.o.id,sales_order_id:null},no:x.o.order_no,customer:x.o.customer||'거래처 미등록',project:x.o.project||'',rank:x.st==='shipped'?3:x.st==='done'?2:1,
   tag:x.st==='shipped'?'wait':x.st==='done'?'done':'part',name:x.st==='shipped'?'완료':x.st==='done'?'출고가능':'진행중',items:`${x.done} / ${x.ls.length}`})),
 ].sort((a,b)=>a.rank-b.rank||a.no.localeCompare(b.no));
 const dueLeft=dueToday.filter(x=>x.rank<3).length;

 const f=useMemo(()=>{
  if(!fin)return null;
  const orderById=new Map(orders.map(o=>[o.id,o])),lineById=new Map(lines.map(l=>[l.id,l]));
  // 보낼 품목: 출고완료·택배 코드·취소(목록에 없음) 제외, 아직 보내야 할 수량이 있는 것(후처리 관리와 같은 finishDue). 완료 체크해도 안 보냈으면 센다(2026-12-27)
  const toSend={plate:0,paint:0};
  for(const x of finishDue(fin,lines.filter(l=>{const o=orderById.get(l.order_id);return !!o&&!isShipCode(l.item_name)&&!(isShipped&&isShipped(o,l));})))toSend[x.kind]++;
  const away=fin.shipments.filter(s=>Number(s.qty)-Number(s.got)>0.0005);
  // 업체별 묶음: 품목 수, 발주서 수, 가장 오래 나가 있는 날
  const byVendor=new Map<string,{vendor:string;kind:string;items:number;orders:Set<string>;oldest:string}>();
  for(const s of away){const key=s.kind+':'+s.vendor;const v=byVendor.get(key)||{vendor:s.vendor,kind:s.kind,items:0,orders:new Set<string>(),oldest:s.sent_on};
   v.items++;const l=lineById.get(s.line_id);if(l)v.orders.add(l.order_id);if(s.sent_on<v.oldest)v.oldest=s.sent_on;byVendor.set(key,v);}
  const vendors=[...byVendor.values()].sort((a,b)=>a.oldest.localeCompare(b.oldest)||a.vendor.localeCompare(b.vendor,'ko'));
  const weekAgo=ymd(new Date(Date.now()-6*86400000));
  // 도금·도장 따로(2026-12-17 사용자 요청)
  const kinds=(['plate','paint'] as const).map(k=>{const a=away.filter(s=>s.kind===k);
   return {k,name:KIND_NAME[k],send:toSend[k],away:a.length,oldest:a.reduce((m,s)=>!m||s.sent_on<m?s.sent_on:m,''),
    back:fin.shipments.filter(s=>s.kind===k&&(s.receipts||[]).some(r=>r.received_on>=weekAgo)).length};});
  return {kinds,vendors:vendors.sort((a,b)=>(a.kind===b.kind?0:a.kind==='plate'?-1:1))};
 },[fin,orders,lines,isShipped]);
 const daysOut=(d:string)=>{const n=Math.round((new Date(today+'T00:00:00').getTime()-new Date(d.slice(0,10)+'T00:00:00').getTime())/86400000);return Number.isFinite(n)?n:0;};
 const outTag=(d:string)=>{const n=daysOut(d);return <span className={'ib-tag '+(n>=7?'late':n>=3?'soon':'done')}>{n<=0?'오늘 보냄':n+'일째'}</span>;};

 const kpis=[
  {icon:<ClipboardList/>,t:'진행 발주서',v:m.live.length,go:'lookup',view:'all'},
  {icon:<ListChecks/>,t:'작업지시 전',v:queue,go:'lookup',view:'waiting'},
  {icon:<Clock/>,t:'납기임박',em:'(3일 이내·지연)',v:m.soon.length+m.late.length,cls:'red',go:'work'},
  {icon:<Factory/>,t:'진행중',v:m.working.length,go:'lookup',view:'in_progress'},
  {icon:<CheckCircle2/>,t:'출고가능',v:m.doneOrders.length,cls:'green',go:'lookup',view:'ready'},
  {icon:<Truck/>,t:'출고요청',v:m.activeDisp.length,go:'dispatch',view:'all'},
 ];
 // 그림 색은 예전 숫자 카드와 같게(파랑, 출고가능 초록)
 const flow:{icon:React.ReactNode;n:string;c:number|null;sub?:string;bar?:number;go:string;view?:string;cls?:string;warn?:{t:string;go:string}}[]=[
  {icon:<ClipboardList/>,n:'진행 발주서',c:m.live.length,sub:'출고완료 전 전체',go:'lookup',view:'all'},
  {icon:<ListChecks/>,n:'작업지시 전',c:queue,sub:'임시저장 포함',go:'lookup',view:'waiting'},
  {icon:<Factory/>,n:'진행중',c:m.working.length,sub:`품목 ${pct(m.wDone,m.wLines.length)}% 완료`,bar:pct(m.wDone,m.wLines.length),go:'lookup',view:'in_progress'},
  {icon:<CheckCircle2/>,n:'출고가능',c:m.doneOrders.length,sub:'품목 모두 완료',go:'lookup',view:'ready',cls:'green'},
  {icon:<Truck/>,n:'출고요청',c:m.activeDisp.length,sub:'처리 중',go:'dispatch',view:'all'},
  {icon:<Truck/>,n:'출고완료',c:m.shippedWeek,sub:'최근 7일',go:'dispatch',view:'dispatched'},
 ];

 return <div className="ib">
  <div className="ib-head"><span>{today.replace(/-/g,'.')} 기준 · 작업지시서 완료 체크를 바탕으로 계산한 참고 지표</span><button type="button" className="secondary" onClick={onRefresh}><RefreshCw size={14}/> 새로고침</button></div>
  {/* 위쪽 숫자 카드 6개는 업무 진행 흐름과 겹쳐 뺌(2026-12-17 사용자 요청). 진행 발주서 칸 아래 빨간 "납기임박·지연 N건"도 뺌(2026-12-23 사용자 요청). kpis 목록은 참고용으로 둠 */}
  <WeatherCard db={db}/>
  {/* 폰 홈(시안 phone-ui 7): 날씨 한 줄 + 숫자 4개 + 먼저 할 것. PC·태블릿에서는 안 나오고, 폰에서는 아래 카드들이 안 보인다(phone.css) */}
  <PhoneHome tiles={[{n:'납기 지남',c:m.late.length,red:true,go:()=>onGo('work')},{n:'오늘 나갈 것',c:dispatches.filter(d=>!['rejected','cancelled'].includes(d.status)&&!lateDays(d,today)&&goDay(d,today)===today).length,go:()=>onGo('dispatch','today')},{n:'진행중',c:m.working.length,go:()=>onGo('lookup','in_progress')},{n:'내 업무요청',c:taskTodo||0,go:()=>onGo('tasks')}]}
   cards={[...m.working].sort((a,b)=>(a.o.due_date||'9999').localeCompare(b.o.due_date||'9999')).slice(0,5).map(x=>({key:x.o.id,name:x.o.customer||'거래처 미등록',sub:[x.o.project,x.ls[0]&&x.ls[0].item_name+(x.ls.length>1?` 외 ${x.ls.length-1}건`:'')].filter(Boolean).join(' · '),no:x.o.order_no,tag:x.d===null?null:<span className={'ph-tag'+(x.d<0?' is-late':x.d<=3?' is-soon':' is-ok')}>{x.d<0?`${-x.d}일 지남`:x.d===0?'오늘 납기':`${x.d}일 남음`}</span>,done:x.done,total:x.ls.length,onOpen:()=>onOpenOrder?onOpenOrder({order_id:x.o.id,sales_order_id:null}):onGo('work')}))}/>

  <div className="ib-row r2">
   <div className="ib-card"><div className="ib-h"><h3>업무 진행 흐름</h3></div>
    <div className="ib-flow">{flow.map((f,i)=><React.Fragment key={f.n}>{i>0&&<span className="ib-arrow">›</span>}
     <button type="button" className={'ib-step ib-flow-step '+(f.cls||'')} onClick={()=>onGo(f.go,f.view)}>{f.icon}<b>{f.n}</b><span className="c">{f.c??'—'} <small>건</small></span>
      {f.bar!==undefined?<span className="p"><span className="ib-bar"><i style={{width:f.bar+'%'}}/></span>{f.bar}%</span>:<span className="p">{f.sub}</span>}
      {f.warn&&<span className="ib-step-warn" role="link" title="작업지시서에서 보기" onClick={e=>{e.stopPropagation();onGo(f.warn!.go);}}>{f.warn.t}</span>}</button></React.Fragment>)}</div>
   </div>
   <div className="ib-card"><div className="ib-h"><h3>오늘 납기 <small>({dueToday.length}건{dueLeft<dueToday.length?` · 남은 것 ${dueLeft}건`:''})</small></h3></div>
    {!dueToday.length?<p className="ib-empty">오늘 납기인 발주서가 없습니다.</p>:
    <div className="ib-table ib-due-list"><table><thead><tr><th>발주번호</th><th>거래처 / 현장</th><th>진행도</th><th className="num">완료 품목</th></tr></thead>
     <tbody>{dueToday.map(x=><tr key={x.key} className="static"><td>{onOpenOrder?<button type="button" className="ib-no" title="발주서 상세 보기" onClick={()=>onOpenOrder(x.ref)}>{x.no}</button>:x.no}</td><td className="wrap">{x.customer}{x.project&&x.project!==x.customer?` / ${x.project}`:''}</td><td><span className={'ib-tag '+x.tag}>{x.name}</span></td><td className="num">{x.items}</td></tr>)}</tbody></table></div>}
   </div>
  </div>

  {/* 오늘·내일 나갈 것(2026-12-23 시안 dispatch-more 4번): 누르면 출고요청 목록이 그 날로 걸러져 열림. 지난 것이 없으면 빨간 카드는 안 나옴 */}
  {(()=>{const live=dispatches.filter(d=>!['rejected','cancelled'].includes(d.status)),late=live.filter(d=>lateDays(d,today)>0),td=live.filter(d=>!lateDays(d,today)&&goDay(d,today)===today),tm=live.filter(d=>!lateDays(d,today)&&goDay(d,today)===addDays(today,1));const done=td.filter(d=>d.status==='dispatched').length,noCar=tm.filter(d=>d.method==='vehicle'&&!d.car_no&&d.status!=='dispatched').length;
   return <div className="ib-gos">
    <button type="button" className="ib-card ib-go" onClick={()=>onGo('dispatch','today')}><i>🚚</i><span><b>오늘 나갈 것</b><small>{td.length?`${done}건 완료 · ${td.length-done}건 남음`:'오늘 나갈 출고요청이 없습니다'}</small></span><strong>{td.length}건</strong></button>
    <button type="button" className="ib-card ib-go" onClick={()=>onGo('dispatch','tomorrow')}><i>📅</i><span><b>내일 나갈 것</b><small>{noCar?`${noCar}건 차량 없음`:tm.length?'차량 모두 정해짐':'내일 나갈 출고요청이 없습니다'}</small></span><strong>{tm.length}건</strong></button>
    {late.length>0&&<button type="button" className="ib-card ib-go is-late" onClick={()=>onGo('dispatch','late')}><i>⏰</i><span><b>하차일 지남</b><small>아직 출고완료 안 됨</small></span><strong>{late.length}건</strong></button>}
   </div>;})()}
  {!!purchaseLate?.late&&<button type="button" className="ib-card ib-pdelay" onClick={()=>onGo('purchase_po','late')} title="구매발주서 목록 납품 지연에서 보기"><span className="ib-pdelay-i">🛒</span><span><b>구매 납품 지연</b><small>납품 요청일이 지났는데 다 안 들어온 구매발주서 · 가장 오래된 것 {purchaseLate.oldest}일 지남</small></span><strong>{purchaseLate.late}건</strong><span className="ib-pdelay-go">구매발주서 ›</span></button>}

  <div className="ib-card ib-fin"><div className="ib-h"><h3>후처리 현황 <small>(도금·도장)</small></h3><button type="button" className="ib-fin-link" onClick={()=>onGo('finish')}>후처리 관리 ›</button></div>
   {finError?<p className="ib-empty">후처리 현황을 불러오지 못했습니다: {finError}</p>:!f?<p className="ib-empty">불러오는 중…</p>:<>
   {f.kinds.map(x=><div key={x.k} className={'ib-fin-steps is-'+x.k}><span className={'ib-fin-kind fin-'+x.k}>{x.name}</span>
    <button type="button" className="ib-step" onClick={()=>onGo('finish','send:'+x.k)}><Send/><b>보낼 품목</b><span className="c">{x.send} <small>개</small></span><span className="p">아직 안 보냄</span></button>
    <span className="ib-arrow">›</span>
    <button type="button" className={'ib-step'+(x.away?' on':'')} onClick={()=>onGo('finish','away:'+x.k)}><PackageOpen/><b>진행중</b><span className="c">{x.away} <small>개</small></span><span className="p">{x.away?`업체에 가 있음 · 최장 ${Math.max(0,daysOut(x.oldest))}일`:'업체에 가 있음'}</span></button>
    <span className="ib-arrow">›</span>
    <button type="button" className="ib-step" onClick={()=>onGo('finish','back:'+x.k)}><PackageCheck/><b>입고 완료</b><span className="c">{x.back} <small>개</small></span><span className="p">최근 7일</span></button>
   </div>)}
   {!f.vendors.length?<p className="ib-empty">지금 후처리 업체에서 진행중인 품목이 없습니다.</p>:
   <div className="ib-table ib-fin-list"><table><thead><tr><th>업체</th><th>구분</th><th className="num">발주서</th><th className="num">품목</th><th>가장 먼저 보낸 날</th><th>진행 기간</th></tr></thead>
    <tbody>{f.vendors.map(v=><tr key={v.kind+':'+v.vendor} onClick={()=>onGo('finish','away:'+v.kind)} title="후처리 관리 '진행중'에서 보기"><td><b>{v.vendor}</b></td><td><span className={'ib-tag fin-'+v.kind}>{KIND_NAME[v.kind]||v.kind}</span></td><td className="num">{v.orders.size}건</td><td className="num">{v.items}개</td><td>{v.oldest.slice(5).replace('-','/')}</td><td>{outTag(v.oldest)}</td></tr>)}</tbody></table></div>}
   </>}
  </div>

  <div className="ib-card"><div className="ib-h"><h3>취소·수정 알림 <small>({alertWeek?'최근 1주일':'오늘'})</small></h3>
    <div className="ib-tabs" role="group" aria-label="알림 기간"><button type="button" className={alertWeek?'':'on'} aria-pressed={!alertWeek} onClick={()=>setAlertWeek(false)}>오늘</button><button type="button" className={alertWeek?'on':''} aria-pressed={alertWeek} onClick={()=>setAlertWeek(true)}>1주일</button></div>
    <div className="ib-tabs is-next" role="group" aria-label="알림 종류">{([['all','전체'],['cancel','취소'],['edit','수정']] as const).map(([k,t])=><button type="button" key={k} className={alertView===k?'on':''} aria-pressed={alertView===k} onClick={()=>setAlertView(k)}>{t} <span>{periodAlerts.filter(a=>k==='all'||(k==='edit')===(a.kind==='edit')).length}</span></button>)}</div></div>
   {alertError?<p className="ib-empty">알림을 불러오지 못했습니다: {alertError}</p>:alerts===null?<p className="ib-empty">불러오는 중…</p>:!shownAlerts.length?<p className="ib-empty">{alertWeek?'최근 1주일 동안':'오늘'} 취소되거나 수정된 발주서가 없습니다.</p>:
   <div className="ib-table ib-alert-list"><table><thead><tr><th>시각</th><th>구분</th><th>발주번호</th><th>거래처 / 현장</th><th>내용</th><th>처리한 사람</th></tr></thead>
    <tbody>{shownAlerts.map(a=><tr key={a.id} className="static"><td>{alertTime(a.at)}</td><td><span className={'ib-tag a-'+a.kind}>{a.kind==='edit'?'수정':'발주 취소'}</span></td>
     <td>{onOpenOrder?<button type="button" className="ib-no" title="발주서 상세 보기" onClick={()=>onOpenOrder(a)}>{a.order_no}</button>:a.order_no}</td><td className="wrap">{a.customer}{a.project?` / ${a.project}`:''}</td><td className="wrap">{alertText(a)}</td><td>{a.by}</td></tr>)}</tbody></table></div>}
  </div>
 </div>;
}
