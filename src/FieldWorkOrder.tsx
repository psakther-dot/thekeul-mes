import React,{useEffect,useMemo,useRef,useState} from 'react';
import './fieldWorkOrder.css';
import './workOrderList.css';
import {useBackLayer} from './backNav';
import {qrSvg} from './qr';
import {PhoneFilter,phoneHit,usePhone,usePhoneQuery} from './phone';
import PhoneWork from './PhoneWork';
import {openTaskDialog} from './alarm';
import ManagerPills,{managerLabel,managerMatch,type ManagerFilter} from './ManagerPills';
import {isShipCode} from './shipCode';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useOrderStock,StockCell,shareStock,shareLabel} from './orderStock';
import {PurchaseTags,MakeNotInDialog,isMake,makeNotIn,type MakeWarn,type PurchaseRow} from './Purchase';

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;special_note?:string;order_remark?:string;customer_contact?:string;our_contact?:string;freight_terms?:string;site_address?:string};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;thickness:string;treatment:string;order_qty:number;order_unit:string;production_unit:string;factor:number;item_note?:string};
type Stage={line_id:string;stage:string;sort_order?:number};
// 4단계: 작업장·실제 작업자(처리자). 실적 등록·취소 때 함께 기록(record_production_by·correct_production_by)
export type WorkActor={workstationId:string|null;workerId:string|null};
export type FieldActors={workstations:{id:string;name:string;processes:string[];workers:string[]}[];workers:{id:string;name:string}[]};
type Correction={id:string;line_id:string;stage:string;qty:number;reason:string;created_at:string};
// 목록 납기일자(발주서 조회와 같은 모양): 12-24(목) + 남은 날 알약
const shortDue=(date?:string|null)=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(date||'');if(!m)return date||'미정';return `${m[2]}-${m[3]}(${'일월화수목금토'[new Date(Number(m[1]),Number(m[2])-1,Number(m[3])).getDay()]})`;};
const dueTag=(date?:string|null)=>{if(!date)return null;const d=Math.round((new Date(date.slice(0,10)+'T00:00:00').getTime()-new Date(new Date().toDateString()).getTime())/86400000);if(!Number.isFinite(d))return null;return <span className={'fw-due-tag '+(d<0?'is-late':d<=3?'is-soon':'is-ok')}>{d<0?`${-d}일 지연`:d===0?'오늘 납기':`${d}일 남음`}</span>;};
const states = {all:'전체', waiting:'작업대기', working:'작업중', complete:'공정완료'};
const doneStates = {all:'전체', waiting:'진행중', working:'일부 완료', complete:'완료'};
type WorkState=Exclude<keyof typeof states,'all'>;
type Entry={line:Line;quantity:number};
type Action={kind:'entry'|'batch'|'correction'|'history'|'orders';orderId:string;stage:string;entries:Entry[];orderIds?:string[]};
type Props={
 orders:Order[];lines:Line[];matchingLines:Line[];stages:Stage[];names:Record<string,string>;corrections:Correction[];
 search:string;onSearch:(value:string)=>void;assignedStage?:string|null;worker:boolean;
 initialOrderId?:string;initialStage?:string;
 /** 재고관리(2026-12-18): 작업지시 때 재고에서 쓰기로 한 수량(품목 id → 수량). 수량 칸은 만들 양(발주 − 재고 사용)으로 보여 줌 */
 stockUse?:Record<string,number>;
 /** 상세 표 "재고" 칸(2026-12-21, 발주서 조회 팝업과 같은 칸): 현재고·잡아 둔 재고를 불러올 때 씀 */
 db?:SupabaseClient|null;
 workNotes?:{line_id:string;note:string;stage_notes:Record<string,string>}[];
 // 품목 구분(line_id → 구매품·재고·외주·사급). 공정 있는 품목은 품목명 옆, 공정 없는 품목은 표 아래 목록에 보여준다.
 noneReasons?:Record<string,string>;
 // 구매 상태(2026-12-23 시안 purchase-more 7번): line_id → 구매요청(취소 제외). 화면에만, 인쇄엔 안 나옴
 linePurchases?:Record<string,PurchaseRow[]>;
 done:(id:string,stage:string)=>number;remaining:(line:Line,stage:string)=>number;
 record:(line:Line,stage:string,quantity:number,actor?:WorkActor)=>Promise<void>;
 correct:(line:Line,stage:string,quantity:number,reason:string,actor?:WorkActor)=>Promise<void>;refresh:()=>Promise<void>;
 // 이 로그인 계정이 속한 작업장들과 작업자 목록(없으면 예전처럼 동작)
 actors?:FieldActors;
 // 관리자만: 전체 공정 보기에서 작업지시서를 골라 통째로 삭제(true = 처리됨, 선택 해제)
 onDelete?:(orderIds:string[])=>Promise<boolean>;
 // 작업지시 취소(작업지시 전으로 되돌리기): 작업지시 권한 계정만, 완료 체크한 품목이 하나도 없는 작업지시서만
 onReturn?:(orderIds:string[])=>Promise<boolean>;
 canPrint?:boolean;
 /** 담당자별로 보기(발주서 조회와 같은 값, 2026-12-27) */
 managers?:ManagerFilter;
 // 2026-12-14 공정 등록 폐지: 완료 체크 모드. 공정·실적 대신 품목 완료 여부(출하팀·관리자만 체크)를 보여준다. 화면 양식은 그대로.
 doneMode?:{ready:Record<string,{at:string;name:string}>;canCheck:boolean;setReady:(lineIds:string[],ready:boolean)=>Promise<void>};
};
const format=(qty:number)=>qty.toLocaleString('ko-KR',{maximumFractionDigits:3});
const round=(qty:number)=>Math.round(qty*1000)/1000;
const validPlan=(line:Line)=>!!line.production_unit?.trim()&&Number.isFinite(Number(line.factor))&&Number(line.factor)>0;
const workstationKey='mes-workstation-view'; // 'all'(전체 공정)·'mine'(담당공정 전체) 또는 공정 코드. 예전 키(mes-workstation-stage)는 쓰지 않음
const workerKey='mes-field-worker'; // 이 기기에서 마지막으로 고른 작업자(처리자)

// MES 숫자 키패드: 태블릿 기본 키보드 대신 화면 안의 큰 숫자 버튼으로 수량 입력 (소수점 3자리까지)
function Keypad({value,onChange,disabled}:{value:string;onChange:(next:string)=>void;disabled?:boolean}){
 const press=(key:string)=>{
  if(key==='back')return onChange(value.slice(0,-1));
  if(key==='clear')return onChange('');
  if(key==='.'){if(value.includes('.'))return;return onChange((value||'0')+'.');}
  if(/\.\d{3}$/.test(value)||value.replace('.','').length>=9)return;
  onChange(value==='0'?key:value+key);
 };
 const keys=['7','8','9','4','5','6','1','2','3','.','0','back'];
 return <div className="fw-keypad" role="group" aria-label="숫자 키패드">
  {keys.map(key=><button key={key} type="button" className={'secondary'+(key==='back'?' fw-key-back':'')} disabled={disabled} aria-label={key==='back'?'한 글자 지우기':key==='.'?'소수점':key} onClick={()=>press(key)}>{key==='back'?'⌫':key}</button>)}
  <button type="button" className="secondary fw-key-clear" disabled={disabled} onClick={()=>press('clear')}>전체 지우기</button>
 </div>;
}
const sortKey='mes-workorder-sort';
// 납기 빠른순/늦은순은 둘 중 하나, 거래처별은 따로 켜고 끄는 묶음(함께 고를 수 있음, 2026-12-15 사용자 요청)
const sorts={due:'납기 빠른순',due_desc:'납기 늦은순'};
type Sort=keyof typeof sorts;
const groupKey='mes-workorder-group-customer';

export default function FieldWorkOrder(props:Props){
 const {orders,lines,matchingLines,stages,names,corrections,search,onSearch,assignedStage,worker,done,remaining,record,correct,refresh,initialOrderId,initialStage,workNotes,noneReasons,onDelete,onReturn,doneMode,stockUse,db,linePurchases,canPrint=true,managers}=props;
 const stockOf=(line:Line)=>Number(stockUse?.[line.id]||0);
 const makeQty=(line:Line)=>(Number(line.order_qty)-stockOf(line))/Number(line.factor);
 const dm=!!doneMode;
 const isReady=(line:Line)=>!!doneMode?.ready[line.id];
 const actors=props.actors??{workstations:[],workers:[]};
 // 담당공정: 내가 속한 작업장들의 공정(표시 순서). 없으면 작업자 계정의 기존 담당 공정
 const myStages=Object.keys(names).filter(code=>actors.workstations.some(w=>w.processes.includes(code)));
 const hasMine=myStages.length>0;
 // 처리 권한(화면): 관리자·생산관리 등은 전부, 작업자 계정은 기존 담당 공정 + 작업장 담당공정. 조회는 모두 가능
 const canWriteStage=(code:string)=>!worker||code===assignedStage||myStages.includes(code);
 // view: 'mine'=담당공정 전체, 'all'=전체 공정, 아니면 공정 코드
 const [view,setView]=useState(()=>{
  if(initialStage&&names[initialStage])return initialStage;
  try{const saved=localStorage.getItem(workstationKey);if(saved&&(names[saved]||saved==='all'||(saved==='mine'&&hasMine)))return saved;}catch{/* Optional preference. */}
  if(hasMine)return 'mine';
  if(worker&&assignedStage)return assignedStage;
  return worker?'cut':'all';
 });
 // 여러 공정을 칸으로 보는 화면(전체 공정·담당공정 전체)
 const all=!dm&&(view==='all'||(view==='mine'&&hasMine));
 const scopeLabel=view==='mine'&&hasMine?'담당공정 전체':view==='all'?'전체 공정':'';
 // 처리자(실제 작업자): 이 기기에서 마지막으로 고른 사람. 작업장에 작업자가 등록돼 있으면 등록 전에 골라야 한다
 const [workerId,setWorkerIdState]=useState(()=>{try{return localStorage.getItem(workerKey)||'';}catch{return '';}});
 const setWorkerId=(id:string)=>{setWorkerIdState(id);try{localStorage.setItem(workerKey,id);}catch{/* 선택 사항 */}};
 const activeWorker=actors.workers.find(w=>w.id===workerId);
 const needWorker=hasMine&&actors.workers.length>0;
 const actorFor=(code:string):WorkActor|undefined=>{
  if(!hasMine)return undefined;
  const ws=actors.workstations.find(w=>w.processes.includes(code));
  return {workstationId:ws?.id??null,workerId:activeWorker?.id??null};
 };
 const myWorkerIds=new Set(actors.workstations.flatMap(w=>w.workers));
 // 전체 공정 보기에서 칸을 눌러 등록할 때의 공정. 공정별 보기에서는 view와 같다.
 const [cellStage,setCellStage]=useState('cut');
 const stage=all?cellStage:view;
 const setStage=(code:string)=>setView(code);
 // 칸으로 볼 공정: 담당공정 전체면 내 공정만, 전체 공정이면 모두(표시 순서)
 const stageOrder=view==='mine'&&hasMine?myStages:Object.keys(names);
 const colSet=new Set(stageOrder);
 // 품목별 공정 순서(작업지시 때 정한 순서, line_stages.sort_order)
 const lineFlow=new Map<string,{stage:string;order:number}[]>();
 for(const item of stages){const list=lineFlow.get(item.line_id)??[];list.push({stage:item.stage,order:item.sort_order??0});lineFlow.set(item.line_id,list);}
 for(const list of lineFlow.values())list.sort((a,b)=>a.order-b.order);
 const lineStageMap=new Map<string,string[]>([...lineFlow].map(([id,list])=>[id,list.map(x=>x.stage)]));
 const stagesOf=(line:Line)=>stageOrder.filter(code=>lineStageMap.get(line.id)?.includes(code));
 // 앞 공정: 품목 공정 순서에서 바로 앞. 앞 공정이 완료한 수량까지만 이 공정을 완료할 수 있다(DB check_mes_stage_flow와 같은 규칙)
 const prevOf=(line:Line,code:string)=>{const list=lineStageMap.get(line.id)??[];const i=list.indexOf(code);return i>0?list[i-1]:null;};
 const flowCap=(line:Line,code:string)=>{const p=prevOf(line,code);return p?round(Math.max(0,done(line.id,p)-done(line.id,code))):Infinity;};
 const leftAt=(line:Line,code:string)=>round(Math.max(0,remaining(line,code)));
 // 지금 완료할 수 있는 수량 = 잔여와 앞 공정 여유 중 작은 것
 const availAt=(line:Line,code:string)=>Math.min(leftAt(line,code),flowCap(line,code));
 const waitingPrev=(line:Line,code:string)=>leftAt(line,code)>0&&availAt(line,code)<=0;
 const doneAt=(line:Line,code:string)=>validPlan(line)&&remaining(line,code)<=1e-9;
 const lineAllDone=(line:Line)=>{const list=stagesOf(line);return list.length>0&&list.every(code=>doneAt(line,code));};
 const lineStarted=(line:Line)=>stagesOf(line).some(code=>done(line.id,code)>0);
 const [orderId,setOrderId]=useState(()=>initialOrderId||'');
 const [detailFilter,setDetailFilter]=useState<'all'|'pending'|'complete'>('all');
 const [listState,setListState]=useState<keyof typeof states>('all');
 const [from,setFrom]=useState('');
 const [to,setTo]=useState('');
 // 칸별 검색(발주번호·거래처·프로젝트·품목명/규격) — 발주서 조회와 같은 방식
 const [qNo,setQNo]=useState('');
 const [qCustomer,setQCustomer]=useState('');
 const [qProject,setQProject]=useState('');
 const [qItem,setQItem]=useState('');
 const [periodOpen,setPeriodOpen]=useState(false);
 const pq=usePhoneQuery(),phone=usePhone();
 const [sort,setSortState]=useState<Sort>(()=>{
  try{const saved=localStorage.getItem(sortKey);if(saved&&saved in sorts)return saved as Sort;}catch{/* Optional preference. */}
  return 'due';
 });
 const setSort=(next:Sort)=>{setSortState(next);try{localStorage.setItem(sortKey,next);}catch{/* Optional preference. */}};
 // 거래처별 묶기(예전 저장값 'customer'도 켜진 것으로 본다)
 const [byCustomer,setByCustomerState]=useState(()=>{try{return localStorage.getItem(groupKey)==='1'||localStorage.getItem(sortKey)==='customer';}catch{return false;}});
 const setByCustomer=(on:boolean)=>{setByCustomerState(on);try{localStorage.setItem(groupKey,on?'1':'0');if(localStorage.getItem(sortKey)==='customer')localStorage.setItem(sortKey,'due');}catch{/* Optional preference. */}};
 const [customer,setCustomer]=useState('');
 const listRef=useRef<HTMLDivElement>(null);
 const listPosition=useRef(0);
 const previousOrder=useRef('');
 const listButton=useRef<HTMLButtonElement>(null);
 const [picked,setPicked]=useState<Set<string>>(new Set());
 const [pickedOrders,setPickedOrders]=useState<Set<string>>(new Set());
 const [last,setLast]=useState<Action|null>(null);
 const [action,setAction]=useState<Action|null>(null);
 const [quantity,setQuantity]=useState('');
 const [reason,setReason]=useState('');
 const [status,setStatus]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 useBackLayer(!!orderId,()=>{if(!busy)setOrderId('')});
 // 전체화면: 메뉴·상단바를 숨기고(화면 class), 지원하는 브라우저면 주소창까지 숨긴다(Fullscreen API, http에서도 동작).
 const [full,setFull]=useState(false);
 const browserFull=()=>{const d=document as any;return !!(d.fullscreenElement||d.webkitFullscreenElement);};
 function setFullMode(on:boolean){
  setFull(on);
  const d=document as any,el=document.documentElement as any;
  try{
   if(on&&!browserFull()){const req=el.requestFullscreen||el.webkitRequestFullscreen;if(req)Promise.resolve(req.call(el)).catch(()=>{/* 미지원: 화면 확대만 */});}
   if(!on&&browserFull()){const exit=d.exitFullscreen||d.webkitExitFullscreen;if(exit)Promise.resolve(exit.call(d)).catch(()=>{/* 무시 */});}
  }catch{/* 미지원: 화면 확대만 */}
 }
 useEffect(()=>{document.body.classList.toggle('fw-fullscreen',full);},[full]);
 useEffect(()=>{if(!orderId&&full)setFullMode(false);},[orderId]);
 useEffect(()=>{
  const sync=()=>{if(!browserFull())setFull(false);};
  document.addEventListener('fullscreenchange',sync);document.addEventListener('webkitfullscreenchange',sync);
  return()=>{document.removeEventListener('fullscreenchange',sync);document.removeEventListener('webkitfullscreenchange',sync);document.body.classList.remove('fw-fullscreen');if(browserFull())setFullMode(false);};
 },[]);
 const scroll=useRef<HTMLDivElement>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 const canWrite=dm?!!doneMode?.canCheck:canWriteStage(stage);
 const stageIds=new Set(stages.filter(item=>all?colSet.has(item.stage):item.stage===stage).map(item=>item.line_id));
 const stageLines=dm?lines:lines.filter(line=>stageIds.has(line.id));
 const matchingIds=new Set(matchingLines.map(line=>line.id));
 const order=orders.find(item=>item.id===orderId);
 const stockRows=useOrderStock(dm?db:null,orderId||null,stockUse);
 // 같은 재고 품목 여러 줄이면 위 줄부터 나눠 쓰기(2026-12-22 시안 A)
 const stockShare=useMemo(()=>shareStock(stockRows,Object.fromEntries(lines.filter(l=>l.order_id===orderId).map(l=>[l.line_no,Number(l.order_qty)]))),[stockRows,lines,orderId]);
 const left=(line:Line)=>availAt(line,stage); // 지금 등록 가능한 수량(앞 공정 여유 반영)
 const groups=new Map<string,Line[]>();
 for(const line of stageLines){
  const group=groups.get(line.order_id);
  if(group)group.push(line);
  else groups.set(line.order_id,[line]);
 }
 const items=groups.get(orderId)??[];
 // 택배·화물 표시용 코드(대신-현불택배 등)는 완료 체크 대상이 아니고 완료율에서도 뺀다
 const isSkip=(line:Line)=>dm&&isShipCode(line.item_name);
 const isDone=(line:Line)=>isSkip(line)?false:dm?isReady(line):all?lineAllDone(line):validPlan(line)&&remaining(line,stage)<=1e-9;
 const summarize=(all0:Line[])=>{
  const group=all0.filter(line=>!isSkip(line));
  const completed=group.filter(isDone).length;
  const pending=group.length-completed;
  const state:WorkState=!group.length?'waiting':!pending?'complete':group.some(line=>dm?isReady(line):all?lineStarted(line):done(line.id,stage)>0)?'working':'waiting';
  return {completed,pending,state,percent:group.length?Math.floor(completed/group.length*100):0};
 };
 const summary=summarize(items);
 const everyRows=orders.flatMap(item=>{
  const group=groups.get(item.id);
  if(!group?.some(line=>matchingIds.has(line.id)))return [];
  if((from&&(!item.due_date||item.due_date<from))||(to&&(!item.due_date||item.due_date>to)))return [];
  const has=(v:string|null|undefined,q:string)=>!q.trim()||String(v||'').toLowerCase().includes(q.trim().toLowerCase());
  if(!phoneHit(pq,[item.order_no,item.customer,item.project,...group.map(line=>line.item_name+' '+(line.spec||''))]))return [];
  if(!has(item.order_no,qNo)||!has(item.customer,qCustomer)||!has(item.project,qProject))return [];
  if(qItem.trim()&&!group.some(line=>has(line.item_name+' '+(line.spec||''),qItem)))return [];
  return [{order:item,count:group.filter(line=>!isSkip(line)).length,...summarize(group)}];
 });
 const baseRows=everyRows.filter(row=>managerMatch(managers,row.order.our_contact));
 // 거래처 선택 목록(현재 공정·검색 조건 기준, 가나다순)
 const customerCounts=new Map<string,number>();
 for(const row of baseRows)customerCounts.set(row.order.customer,(customerCounts.get(row.order.customer)??0)+1);
 const customerList=[...customerCounts.keys()].sort((a,b)=>a.localeCompare(b,'ko'));
 const activeCustomer=customer&&customerCounts.has(customer)?customer:'';
 const due=(row:{order:Order})=>row.order.due_date||'9999-12-31';
 const byDue=(a:{order:Order},b:{order:Order})=>due(sort==='due_desc'?b:a).localeCompare(due(sort==='due_desc'?a:b));
 const doneLast=(a:{state:WorkState},b:{state:WorkState})=>Number(a.state==='complete')-Number(b.state==='complete');
 const rows=baseRows.filter(row=>!activeCustomer||row.order.customer===activeCustomer).sort((a,b)=>
  (byCustomer?a.order.customer.localeCompare(b.order.customer,'ko'):0)||doneLast(a,b)||byDue(a,b)||
  a.order.order_no.localeCompare(b.order.order_no));
 const counts={all:rows.length,waiting:0,working:0,complete:0};
 for(const row of rows)counts[row.state]++;
 const listRows=rows.filter(row=>listState==='all'||row.state===listState);
 // 작업지시서 통째 완료: 현재 공정에서 등록 가능한 품목(환산 확인·잔여 있음)이 하나라도 있는 작업지시서만 선택 가능
 const orderKey=(id:string)=>stage+':'+id;
 const completable=(id:string)=>(groups.get(id)??[]).filter(line=>dm?!isReady(line)&&!isSkip(line):validPlan(line)&&left(line)>0);
 const returnable=(id:string)=>dm&&!!onReturn&&!(groups.get(id)??[]).some(isReady);
 const canComplete=(id:string)=>canWrite&&completable(id).length>0;
 const canPick=(id:string)=>canComplete(id)||returnable(id);
 const pickableOrders=!all?listRows.filter(row=>canPick(row.order.id)):[];
 const pickedOrderRows=pickableOrders.filter(row=>pickedOrders.has(orderKey(row.order.id)));
 const completeRows=pickedOrderRows.filter(row=>canComplete(row.order.id)),returnRows=pickedOrderRows.filter(row=>returnable(row.order.id));
 const allOrdersPicked=pickableOrders.length>0&&pickedOrderRows.length===pickableOrders.length;
 const toggleOrder=(id:string)=>setPickedOrders(old=>{const next=new Set(old);const key=orderKey(id);if(next.has(key))next.delete(key);else next.add(key);return next;});
 const toggleAllOrders=()=>setPickedOrders(old=>{const next=new Set(old);for(const row of pickableOrders){if(allOrdersPicked)next.delete(orderKey(row.order.id));else next.add(orderKey(row.order.id));}return next;});
 // 관리자 삭제용 선택(전체 공정 보기에서만, 공정 완료 선택과 따로)
 const [delPicked,setDelPicked]=useState<Set<string>>(new Set());
 const canDelete=!!onDelete&&all; // 완료 체크 모드에서는 번호 칸을 완료 체크 선택에 쓴다(삭제는 발주서 조회에서)
 const delRows=canDelete?listRows.filter(row=>delPicked.has(row.order.id)):[];
 const allDelPicked=canDelete&&listRows.length>0&&delRows.length===listRows.length;
 const toggleDel=(id:string)=>setDelPicked(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next;});
 const toggleAllDel=()=>setDelPicked(allDelPicked?new Set():new Set(listRows.map(row=>row.order.id)));
 async function deletePicked(){
  if(!onDelete||!delRows.length||lock.current)return;
  lock.current=true;setBusy(true);
  try{if(await onDelete(delRows.map(row=>row.order.id)))setDelPicked(new Set());}
  finally{lock.current=false;setBusy(false);}
 }
 // 아직 다 안 들어온 제작외주를 완료 체크하면 한 번 물어봄(막지는 않음, 2026-12-27 시안 outsource ④)
 const[makeAsk,setMakeAsk]=useState<{rows:MakeWarn[];answer:(ok:boolean)=>void}|null>(null);
 async function markReady(ids:string[],on:boolean,label:string):Promise<boolean>{
  if(!doneMode||!ids.length||lock.current)return false;
  if(on){const warn=ids.flatMap(id=>{const l=lines.find(x=>x.id===id),list=makeNotIn(linePurchases?.[id]);return l&&list.length?[{line_no:l.line_no,item_name:l.item_name,list}]:[];});
   if(warn.length){const go=await new Promise<boolean>(answer=>setMakeAsk({rows:warn,answer}));setMakeAsk(null);if(!go)return false;}}
  lock.current=true;setBusy(true);
  try{await doneMode.setReady(ids,on);setStatus(`${ids.length}품목 ${label}했습니다.`);setPicked(new Set());return true;}
  catch(e){setStatus('완료 체크를 저장하지 못했습니다: '+(e instanceof Error?e.message:String(e)));return false;}
  finally{lock.current=false;setBusy(false);}
 }
 async function returnPicked(){
  if(!onReturn||lock.current||!returnRows.length)return;
  lock.current=true;setBusy(true);
  try{if(await onReturn(returnRows.map(row=>row.order.id)))setPickedOrders(new Set());}
  finally{lock.current=false;setBusy(false);}
 }
 function openOrdersComplete(){
  const ids=completeRows.map(row=>row.order.id);
  if(!ids.length)return;
  if(dm){const lineIds=ids.flatMap(id=>completable(id).map(line=>line.id));if(window.confirm(`작업지시서 ${ids.length}건의 남은 품목 ${lineIds.length}개를 모두 완료로 체크할까요?\n\n${completeRows.map(r=>'- '+r.order.order_no+' '+r.order.customer).join('\n')}`))void markReady(lineIds,true,'완료 체크').then(ok=>{if(ok)setPickedOrders(new Set());});return;}
  open({kind:'orders',orderId:'',stage,orderIds:ids,entries:ids.flatMap(id=>completable(id).map(line=>({line,quantity:left(line)})))});
 }
 async function submitOrders(action:Action){
  if(lock.current||!canWrite||action.stage!==stage||!action.orderIds?.length)return;
  lock.current=true;setBusy(true);setError('');
  let saved=0,writeError='';
  try{
   for(const id of action.orderIds){
    // 각 품목의 남은 수량을 전량 등록 → 이 공정의 품목이 모두 완료됨
    for(const line of completable(id)){
     await record(line,stage,left(line),actorFor(stage));
     saved++;
    }
    setPickedOrders(old=>{const next=new Set(old);next.delete(orderKey(id));return next;});
   }
  }catch(failure){writeError=failure instanceof Error?failure.message:String(failure);}
  try{await refresh();}catch{writeError+=(writeError?' · ':'')+'화면을 새로고침해 실적을 확인하세요.';}
  if(writeError)setStatus(`${saved?saved+'품목 완료 처리 후 중단 · ':''}${writeError} · 현황을 확인하세요.`);
  else setStatus(`${names[stage]} 공정 · 작업지시서 ${action.orderIds.length}건(${saved}품목)을 완료 처리했습니다.`);
  lock.current=false;setBusy(false);close();
 }
 const shown=items.filter(line=>detailFilter==='all'||(!isSkip(line)&&(detailFilter==='complete'?isDone(line):!isDone(line)))).sort((a,b)=>(dm?0:Number(isDone(a))-Number(isDone(b)))||a.line_no-b.line_no); // 출하 완료 체크 화면은 완료해도 번호 순서 그대로(2026-12-21 사용자 요청)
 const selectionKey=(line:Line)=>stage+':'+line.id;
 const targets=items.filter(line=>picked.has(selectionKey(line))&&(dm?!isReady(line)&&!isSkip(line):validPlan(line)&&left(line)>0));
 // 전체 선택 대상: 지금 보이는 품목 중 등록 가능한 것(환산 확인됨·미완료·잔여 있음)
 const selectable=shown.filter(line=>dm?!isReady(line)&&!isSkip(line):validPlan(line)&&!isDone(line)&&left(line)>0);
 const allPicked=selectable.length>0&&selectable.every(line=>picked.has(selectionKey(line)));
 const lastHere=last&&last.orderId===order?.id&&last.stage===stage?last:null;
 const first=action?.entries[0]?.line;
 useEffect(()=>{
  if(!orderId&&listRef.current){
   listButton.current?.focus({preventScroll:true});
   window.scrollTo(0,listPosition.current); // 목록은 안쪽 스크롤 없이 페이지로 스크롤(2026-12-16)
  }
 },[orderId]);

 function openOrder(id:string){
  listPosition.current=window.scrollY;
  previousOrder.current=id;
  setDetailFilter('all');setOrderId(id);
 }

 useEffect(()=>{
  if(action&&!dialog.current?.open)dialog.current?.showModal();
 },[action]);
 useEffect(()=>{
  if(scroll.current)window.scrollTo(0,0); // 품목 표도 페이지로 스크롤(2026-12-16)
 },[view,order?.id]); // 전체 공정에서 칸 눌러 공정이 바뀔 때는 스크롤 유지

 function open(next:Action){
  setQuantity(next.kind==='correction'?String(next.entries[0].quantity):'');
  setReason('');setError('');setAction(next);
 }
 function close(){
  if(lock.current)return;
  dialog.current?.close();setAction(null);
 }
 function toggle(line:Line){
  const key=selectionKey(line);
  setPicked(old=>{const next=new Set(old);if(next.has(key))next.delete(key);else next.add(key);return next;});
 }
 // 인쇄: 지금 보고 있는 작업지시서(전체 공정 또는 선택한 공정)를 새 창에 A4 양식으로 만들어 인쇄. 품목 필터와 상관없이 모든 품목을 번호순으로.
 function printOrder(){
  if(!order)return;
  const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
  const list=[...items].sort((a,b)=>a.line_no-b.line_no);
  const cols=all?stageOrder.filter(code=>list.some(line=>stagesOf(line).includes(code))):[];
  const noteOf=(line:Line)=>{const wn=workNotes?.find(n=>n.line_id===line.id);const parts=[wn?.note?'특이 '+wn.note:'',!all&&wn?.stage_notes?.[stage]?names[stage]+' '+wn.stage_notes[stage]:''].filter(Boolean);return parts.length?'<br><small class="wn">'+parts.map(esc).join(' · ')+'</small>':'';};
  // 2026-12-21 사용자 선택(docs/mockup/workorder-print-screen.html 2번): 화면 상세 모양 그대로, 인쇄에 필요 없는 단추·막대·선택칸·처리 칸은 빼고, 색칠 없이 검정 선·글자만(토너 절약). 빈 값은 빈칸.
  const qtyOf=(line:Line)=>validPlan(line)?esc(format(makeQty(line))):'';
  // 재고 칸: 출하 완료 체크 화면은 화면 재고 칸과 같은 기준(현재고 있거나 이 발주서가 잡아 둔 재고), 공정 화면은 이 품목이 재고를 쓰면 "재고있음"
  const hasStock=(line:Line)=>{if(dm){return !!stockRows[line.line_no];}return stockOf(line)>0;};
  const stockCol=dm||list.some(hasStock);
  const head=all?['No.','품목명','두께','규격','단위','수량',...(stockCol?['재고']:[]),...cols.map(code=>names[code])]:['No.','품목명','두께','규격','단위','수량',...(stockCol?['재고']:[]),'적요'];
  const body=list.map(line=>{
   const base='<td class="c">'+line.line_no+'</td><td><b>'+esc(line.item_name)+'</b>'+(linePurchases?.[line.id]?.some(isMake)?' <span class="stk">외주</span>':'')+(noneReasons?.[line.id]?' ['+esc(noneReasons[line.id])+']':'')+(line.treatment?'<br><small>'+esc(line.treatment)+'</small>':'')+noteOf(line)+'</td><td class="c">'+esc(line.thickness||'')+'</td><td>'+esc(line.spec||'')+'</td><td class="c">'+esc(line.production_unit||'')+'</td><td class="c q">'+qtyOf(line)+'</td>'+(stockCol?'<td class="c">'+(hasStock(line)?'<span class="stk">'+(dm?shareLabel(stockShare[line.line_no])||'재고있음':'재고있음')+'</span>':'')+'</td>':'');
   if(all)return '<tr>'+base+cols.map(code=>{if(!stagesOf(line).includes(code))return '<td class="c none">—</td>';const d=round(done(line.id,code));return doneAt(line,code)?'<td class="c ok">완료</td>':'<td class="r">'+(d>0?esc(format(d)):'')+'</td>';}).join('')+'</tr>';
   return '<tr>'+base+'<td>'+esc(line.item_note||'')+'</td></tr>';
  }).join('');
  const info='<table class="info"><colgroup><col style="width:15%"><col style="width:35%"><col style="width:15%"><col></colgroup><tbody>'
   +'<tr><th>거래처명</th><td class="big">'+esc(order.customer)+'</td><th>납기일자</th><td class="big">'+esc(order.due_date||'미정')+'</td></tr>'
   +'<tr><th>프로젝트</th><td colspan="3">'+esc(order.project||'')+'</td></tr>'
   +'<tr><th>거래처 담당자</th><td>'+esc(order.customer_contact||'')+'</td><th>당사 담당자</th><td>'+esc(order.our_contact||'')+'</td></tr>'
   +'<tr><th>현장주소</th><td>'+esc(order.site_address||'')+'</td><th>운임부담</th><td>'+esc(order.freight_terms||'')+'</td></tr>'
   +'<tr><th>비고</th><td colspan="3">'+esc(order.order_remark||'')+'</td></tr>'
   +'<tr><th>특이사항</th><td colspan="3" class="note">'+esc(order.special_note||'').replace(/\n/g,'<br>')+'</td></tr>'
   +'</tbody></table>';
  const scope=dm?'전체 품목':all?scopeLabel:names[stage]+' 공정';
  const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>작업지시서 '+esc(order.order_no)+'</title><style>'
   +'*{box-sizing:border-box}body{font-family:Pretendard,"Noto Sans KR","Malgun Gothic",Arial,sans-serif;color:#000;margin:0;padding:18px 18px 40px;font-size:13.5px;letter-spacing:-.01em}'
   +'.hd{display:grid;grid-template-columns:1fr auto 1fr;align-items:end;padding-bottom:6px;border-bottom:3px double #000;margin-bottom:12px}'
   +'.hd .co{font-size:14px;font-weight:700}.hd .co i{font-style:normal;font-weight:900;margin-right:4px}h1{font-size:26px;letter-spacing:8px;margin:0;text-align:center}'
   +'.hd .no{display:flex;justify-content:flex-end;align-items:center;gap:4px;font-size:16px;font-weight:800}.qr{width:24mm;height:24mm;flex:none;margin:-2mm 0}.hd .no b{display:block;font-size:13px;font-weight:700}.hd .no small{display:block;font-size:11px;font-weight:400}'
   +'table{border-collapse:collapse;width:100%}th,td{border:1px solid #000;padding:7px 9px;text-align:left;vertical-align:middle}th{font-weight:700;text-align:center;white-space:nowrap}'
   +'.info{margin-bottom:12px}.info .big{font-size:15px;font-weight:800}.info .note{font-weight:700}'
      +'.sum{font-size:13px;font-weight:700;margin:0 0 6px}.items thead th{border-bottom:2px solid #000}.items td b{font-weight:800}.items .q{font-weight:800;white-space:nowrap}'
   +'small{font-size:11.5px}.wn{font-weight:700}.stk{display:inline-block;border:1px solid #000;border-radius:3px;padding:0 5px;font-size:11px;font-weight:700;white-space:nowrap}'
   +'.c{text-align:center}.r{text-align:right;white-space:nowrap}.ok{font-weight:700}.none{color:#999}'
   +'.foot{position:fixed;left:0;right:0;bottom:0;text-align:center;font-size:13px}'
   +'@page{size:A4 '+(all&&cols.length>3?'landscape':'portrait')+';margin:12mm 12mm 16mm;@bottom-center{content:"(주)더클이엔지  ·  " counter(page) " / " counter(pages);font-family:"Malgun Gothic",Arial,sans-serif;font-size:12px;color:#000}}'
   +'@media print{body{padding:0}.foot{display:none}tr{break-inside:avoid}thead{display:table-header-group}}'
   +'</style></head><body>'
   +'<div class="hd"><span class="co"><i>TK</i>더클이엔지</span><h1>작업지시서</h1><span class="no">'+qrSvg('work',order.id)+'<span>'+esc(order.order_no)+'<b>&lt;'+esc(scope)+'&gt;</b><small>출력 '+esc(new Date().toLocaleString('ko-KR'))+'</small></span></span></div>'
   +info
   +'<p class="sum">품목 '+list.length+'개'+(all?' (공정 칸: 완료 수량)':'')+'</p>'
   +'<table class="items"><thead><tr>'+head.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+(body||'<tr><td colspan="'+head.length+'">품목이 없습니다.</td></tr>')+'</tbody></table>'
   +'<div class="foot">(주)더클이엔지</div>'
   +'</body></html>';
  const popup=window.open('','_blank');
  if(!popup){setStatus('인쇄 창이 차단되었습니다. 브라우저 팝업을 허용해 주세요.');return;}
  popup.document.open();popup.document.write(html);popup.document.close();popup.focus();popup.print();
 }
 async function submit(action:Action|null, qty:number){
  if(needWorker&&!activeWorker&&action&&action.kind!=='history'){setError('처리자(작업자)를 먼저 고르세요. 화면 위 "처리자"에서 이름을 누르세요.');return;}
  if(action?.kind==='orders')return submitOrders(action);
  if(!action||action.kind==='history'||lock.current||!canWrite||!order||action.stage!==stage||action.orderId!==order.id)return;
  const current=items.find(line=>line.id===action.entries[0]?.line.id);
  if(action.kind!=='batch'){
   const max=current?(action.kind==='entry'?left(current):round(done(current.id,stage))):0;
   if(!current||!Number.isFinite(qty)||qty<=0||qty!==round(qty)||qty>max){setError('가능한 수량 이내에서 소수 셋째 자리까지 입력하세요.');return;}
  }
  if(action.kind==='entry'&&(!current||!validPlan(current)))return;
  if(action.kind==='correction'&&reason.trim().length<2){setError('취소 사유를 두 글자 이상 입력하세요.');return;}
  lock.current=true;setBusy(true);setError('');
  const saved:Entry[]=[];
  let writeError='';
  try{
   if(action.kind==='correction'){
    await correct(current!,stage,qty,reason.trim(),actorFor(stage));
    const latest=lastHere?.entries[0];
    if(latest?.line.id===current!.id)setLast(null);
   }else{
    const entries=action.kind==='entry'?[{line:current!,quantity:qty}]:action.entries.flatMap(({line})=>{
     const live=items.find(item=>item.id===line.id);
     return live&&validPlan(live)&&left(live)>0?[{line:live,quantity:left(live)}]:[];
    });
    for(const entry of entries){
     await record(entry.line,stage,entry.quantity,actorFor(stage));
     saved.push(entry);
     setLast({kind:'correction',orderId:order.id,stage,entries:[entry]});
     setPicked(old=>{const next=new Set(old);next.delete(selectionKey(entry.line));return next;}); // 부분 등록이어도 선택 해제
    }
   }
  }catch(failure){writeError=failure instanceof Error?failure.message:String(failure);}
  try{await refresh();}catch{writeError+=(writeError?' · ':'')+'화면을 새로고침해 실적을 확인하세요.';}
  if(writeError)setStatus(`${saved.length? saved.length+'품목 등록 후 중단 · ':''}${writeError} · 현황을 확인하세요.`);
  else setStatus(action.kind==='correction'?'실적 취소를 기록했습니다.':saved.length+'품목의 생산실적을 등록했습니다.');
  lock.current=false;setBusy(false);close();
 }

 // 공정 탭: 담당공정이 있으면 [담당공정 전체][내 공정들][전체 공정], 없으면 [전체 공정][모든 공정]
 const tabList:[string,string][]=hasMine?[['mine','담당공정 전체'],...myStages.map(c=>[c,names[c]] as [string,string]),['all','전체 공정']]:[['all','전체 공정'],...Object.entries(names)];
 const workerBar=hasMine&&<div className="fw-worker-bar" role="group" aria-label="처리자 선택">
  <span className="fw-worker-label">처리자</span>
  {actors.workers.length===0?<small>작업자가 등록되지 않았습니다(관리자: 공정·작업장 설정 → 작업자)</small>:<>
   {actors.workers.filter(w=>myWorkerIds.has(w.id)).map(w=><button type="button" key={w.id} className={workerId===w.id?'':'secondary'} aria-pressed={workerId===w.id} disabled={busy} onClick={()=>setWorkerId(w.id)}>{w.name}</button>)}
   <select aria-label="다른 작업자" value={activeWorker&&!myWorkerIds.has(activeWorker.id)?activeWorker.id:''} disabled={busy} onChange={e=>{if(e.target.value)setWorkerId(e.target.value);}}>
    <option value="">{myWorkerIds.size?'다른 작업자…':'작업자 고르기…'}</option>{actors.workers.filter(w=>!myWorkerIds.has(w.id)).map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select>
   {!activeWorker&&<small className="fw-worker-need">처리자를 골라야 등록할 수 있습니다</small>}</>}
 </div>;

 const stateLabel=dm?doneStates:states;
 return <><section className="field-work" aria-label="현장 작업지시서">
  {!dm&&!order&&workerBar}
  {/* 상세는 목록 위 팝업(2026-12-21, 발주서 조회 팝업처럼) — 목록은 뒤에 그대로 둔다 */}
  {<>
   <div className="fw-list-heading"><strong>작업지시서 조회</strong><span className="fw-list-heading-side">
    <button type="button" className="secondary fw-refresh" onClick={()=>void refresh()}>새로고침</button>
    {!dm&&<button type="button" className="secondary fw-save-default" title="이 기기에서 작업지시서를 열 때 지금 고른 공정이 먼저 나오게 저장합니다" onClick={()=>{
     try{localStorage.setItem(workstationKey,view);setStatus((all?scopeLabel:names[stage])+'을 이 기기의 기본 화면으로 저장했습니다.');}
     catch{setStatus('기기 기본 공정을 저장하지 못했습니다.');}
    }}>기본 공정으로 사용</button>}</span></div>
   {!dm&&<div className="fw-stages" role="group" aria-label="공정 선택">
    {tabList.map(([code,label])=><button type="button" key={code} className={(view===code?'':'secondary')+(code==='mine'?' fw-tab-mine':'')} aria-pressed={view===code} onClick={()=>{listPosition.current=0;previousOrder.current='';setStage(code);}}>{label}</button>)}
   </div>}
   <p className="fw-list-hint">작업지시서를 한눈에 볼 수 있습니다. 행을 누르면 품목별 상세와 완료 체크가 열립니다.</p>
   {/* 검색줄: 발주서 조회와 같은 모양(기간검색 달력 + 발주번호·거래처·프로젝트·품목 칸, 2026-12-15 사용자 요청) */}
   <PhoneFilter cls="field-work" active={!!(from||to)} reset={()=>{setFrom('');setTo('');setCustomer('');setListState('all');managers?.setPick('all');}}><div className="mes-lookup-tools mes-lookup-multifilter fw-lookup-filters">
    <div className="mes-lookup-period-filter">
     <span className="mes-lookup-period-label">기간검색</span>
     <div className="mes-lookup-period-anchor">
      <button type="button" className={'mes-lookup-period-trigger'+(periodOpen?' is-open':'')} aria-label="납기일 기간검색 달력 열기" aria-expanded={periodOpen} onClick={()=>setPeriodOpen(v=>!v)}><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg></button>
      {(from||to)&&<span className="mes-lookup-period-value">{from||'전체'} ~ {to||'전체'}</span>}
      {periodOpen&&<div className="mes-lookup-period-popover">
       <div className="mes-lookup-period-popover-title">납기일 기간 선택</div>
       <label>시작일<input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label>
       <label>종료일<input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
       <div className="mes-lookup-period-actions"><button type="button" className="secondary" onClick={()=>{setFrom('');setTo('');}}>기간 지우기</button><button type="button" onClick={()=>setPeriodOpen(false)}>확인</button></div>
      </div>}
     </div>
    </div>
    <input aria-label="발주번호 검색" placeholder="발주번호 검색" value={qNo} onChange={e=>setQNo(e.target.value)}/>
    <input aria-label="거래처 검색" placeholder="거래처 검색" value={qCustomer} onChange={e=>setQCustomer(e.target.value)}/>
    <input aria-label="프로젝트 검색" placeholder="프로젝트 검색" value={qProject} onChange={e=>setQProject(e.target.value)}/>
    <input aria-label="품목 검색" placeholder="품목 검색" value={qItem} onChange={e=>setQItem(e.target.value)}/>
    <span>전체 {counts.all.toLocaleString()}건</span>
   </div></PhoneFilter>
   {/* 2026-12-22 사용자 요청: 도구줄도 발주서 조회와 같은 순서 — 1줄: 상태 탭 · 정렬 · 거래처별 · 거래처 / 2줄: 전체 선택·처리 버튼 / 3줄: 조회 결과 N건 */}
   <div className="fw-toolbar">
    <div className="fw-toolbar-main" role="group" aria-label="공정 상태">
    <span className="fw-state-tabs">{(Object.keys(states) as (keyof typeof states)[]).map(key=><button key={key} type="button" className={listState===key?'':'secondary'} aria-pressed={listState===key} onClick={()=>setListState(key)}>{stateLabel[key]} <span className="fw-filter-count">{counts[key]}</span></button>)}</span>
    {managers&&<PhoneFilter cls="field-work" active={managers.pick!=='all'}><ManagerPills look="work" filter={managers} contacts={everyRows.filter(row=>listState==='all'||row.state===listState).map(row=>row.order.our_contact)}/></PhoneFilter>}
    <PhoneFilter cls="field-work" active={!!activeCustomer}><div className="fw-sortbar">
    <div className="fw-sort" role="group" aria-label="정렬 방법"><span className="fw-sort-label">정렬</span>
     <span className="fw-sort-tabs">{(Object.keys(sorts) as Sort[]).map(key=><button key={key} type="button" className={sort===key?'':'secondary'} aria-pressed={sort===key} onClick={()=>setSort(key)}>{sorts[key]}</button>)}</span><label className="fw-group-check" title="거래처별로 묶어서 보기(납기순과 함께 쓸 수 있음)"><input type="checkbox" checked={byCustomer} onChange={e=>setByCustomer(e.target.checked)}/> 거래처별</label>
    </div>
    <label className="fw-customer-pick"><span>거래처</span>
     <select value={activeCustomer} onChange={e=>setCustomer(e.target.value)} aria-label="거래처 선택">
      <option value="">전체 거래처 ({baseRows.length}건)</option>
      {customerList.map(name=><option key={name} value={name}>{name} ({customerCounts.get(name)}건)</option>)}
     </select>
    </label>
    {activeCustomer&&<button type="button" className="secondary fw-customer-clear" onClick={()=>setCustomer('')}>✕ 거래처 해제</button>}
    </div></PhoneFilter>
    </div>
    {(canDelete||((canWrite||(dm&&!!onReturn))&&!all))&&<div className="fw-filters fw-toolbar-bulk">
    {canDelete&&<div className="fw-pick-actions fw-list-actions">
     <button type="button" className="secondary fw-pick-all" disabled={busy||!listRows.length} aria-pressed={allDelPicked} onClick={toggleAllDel}><span className="fw-pick-box" aria-hidden="true">{allDelPicked?'✓':''}</span>{allDelPicked?'전체 해제':'전체 선택'}</button>
     <button type="button" className="fw-pick-submit mes-admin-delete" disabled={busy||!delRows.length} title="관리자: 고른 작업지시서를 통째로 삭제합니다" onClick={()=>void deletePicked()}>선택 삭제<span className="fw-pick-count">{delRows.length}</span></button>
    </div>}
    {(canWrite||(dm&&!!onReturn))&&!all&&<div className="fw-pick-actions fw-list-actions">
     <button type="button" className="secondary fw-pick-all" disabled={busy||!pickableOrders.length} aria-pressed={allOrdersPicked} onClick={toggleAllOrders}><span className="fw-pick-box" aria-hidden="true">{allOrdersPicked?'✓':''}</span>{allOrdersPicked?'전체 해제':'전체 선택'}</button>
     {dm&&onReturn&&<button type="button" className="secondary fw-pick-return" disabled={busy||!returnRows.length} title="고른 작업지시서를 작업지시 전으로 되돌립니다(완료 체크한 품목이 없는 것만)" onClick={()=>void returnPicked()}>작업지시 취소<span className="fw-pick-count">{returnRows.length}</span></button>}
     {canWrite&&<button type="button" className="fw-pick-submit" disabled={busy||!completeRows.length} onClick={openOrdersComplete}>{dm?'완료 체크':'공정 완료'}<span className="fw-pick-count">{completeRows.length}</span></button>}
    </div>}
    </div>}
   </div>
   <div className="fw-list-result">조회 결과 <strong>{listRows.length.toLocaleString()}</strong>건 <span>· {managerLabel(managers)}{byCustomer?'거래처별 · ':''}{sorts[sort]}</span></div>
   <div className="fw-scroll fw-list" ref={listRef}>
    {/* 2026-12-22 사용자 요청: 발주서 조회 목록과 같은 칸 순서·모양(시안 docs/mockup/workorder-list.html). 선택·진행도·거래처명·프로젝트명·품목명(요약)·납기일자 */}
    <table className="mes-lookup-table fw-list-v2" aria-label="작업지시서 목록"><colgroup>{['62px','118px','118px','180px','26%','','118px'].map((w,i)=><col key={i} style={w?{width:w}:undefined}/>)}</colgroup>
     <thead><tr>{['선택','발주번호','진행도','거래처명','프로젝트명','품목명(요약)','납기일자'].map((label,i)=><th key={label} scope="col" className={'fw-lc-'+i}>{label}</th>)}</tr></thead>
     <tbody>{(()=>{/* 거래처별 묶음 색(시안 G, 묶음 순서대로 팔레트) */const gc=new Map<string,string>();if(byCustomer)for(const r of listRows)if(!gc.has(r.order.customer))gc.set(r.order.customer,['#2f6bff','#f59e0b','#16a34a','#7c3aed','#db2777','#0d9488'][gc.size%6]);return listRows.map((row,i,list)=>{const gs=byCustomer?({['--gc']:gc.get(row.order.customer)} as React.CSSProperties):undefined;return <React.Fragment key={row.order.id}>
      {byCustomer&&(i===0||list[i-1].order.customer!==row.order.customer)&&<tr className="fw-group-row" style={gs}><td colSpan={7}><div className="mes-group-head"><span className="mes-group-pill">{row.order.customer||'거래처 미등록'}<em>{list.filter(r=>r.order.customer===row.order.customer).length}</em></span><span className="mes-group-line"/></div></td></tr>}
      <tr style={gs} className={(canDelete?delPicked.has(row.order.id):pickedOrders.has(orderKey(row.order.id))&&canPick(row.order.id))?'is-selected':undefined} onClick={()=>openOrder(row.order.id)}>
      <td className="fw-select-cell" onClick={e=>e.stopPropagation()}>{(()=>{const n0=listRows.indexOf(row)+1;if(canDelete){const on=delPicked.has(row.order.id);return <button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${n0}번 ${row.order.order_no} 삭제 ${on?'선택 해제':'선택'}`} title={`${n0}번 작업지시서 선택(관리자 삭제)`} disabled={busy} onClick={()=>toggleDel(row.order.id)}>{n0}</button>;}const can=canPick(row.order.id);const on=can&&pickedOrders.has(orderKey(row.order.id));const n=listRows.indexOf(row)+1;return <button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${n}번 ${row.order.order_no} ${on?'선택 해제':'선택'}`} title={can?`${n}번 발주서 선택`:row.state==='complete'?(dm?'이미 완료':'이미 공정 완료'):'선택할 수 없음'} disabled={busy||!can} onClick={()=>toggleOrder(row.order.id)}>{n}</button>;})()}</td>
      <td className="fw-order-id"><button type="button" ref={previousOrder.current===row.order.id?listButton:undefined} className="fw-order-link" onClick={e=>{e.stopPropagation();openOrder(row.order.id);}}>{row.order.order_no}</button>
      </td>
      <td className="fw-progress" title={`완료 ${row.completed}/${row.count}품목 · 잔여 ${row.pending}`}><span className={'fw-state '+row.state}>{stateLabel[row.state]}</span><span className="fw-prog"><span className="fw-prog-track"><span className={row.state} style={{width:row.percent+'%'}}/></span><b>{row.percent}%</b><em className="ph-nm">{row.completed}/{row.count}</em></span>{all&&<span className="fw-stage-mini">{stageOrder.filter(code=>(groups.get(row.order.id)??[]).some(line=>stagesOf(line).includes(code))).map(code=>{const g=(groups.get(row.order.id)??[]).filter(line=>stagesOf(line).includes(code));const c=g.filter(line=>doneAt(line,code)).length;const st=c===g.length?'is-done':g.some(line=>done(line.id,code)>0)?'is-partial':'';return <em key={code} className={st}>{names[code]} {c}/{g.length}</em>;})}</span>}</td>
      <td className="fw-customer"><strong>{row.order.customer||'거래처 미등록'}</strong></td>
      <td className="fw-project" title={row.order.project||''}>{row.order.project||'—'}</td>
      {(()=>{const ls=lines.filter(l=>l.order_id===row.order.id&&!isShipCode(l.item_name)).sort((a,b)=>a.line_no-b.line_no);const t=ls.length?`${ls[0].item_name}${ls[0].spec?' ['+ls[0].spec+']':''}${ls.length>1?' 외 '+(ls.length-1)+'건':''}`:'등록 품목 없음';return <td className="fw-summary" title={ls.map(l=>l.item_name+' '+(l.spec||'')).join(' / ')}>{t}</td>;})()}
      <td className="fw-due">{shortDue(row.order.due_date)}{row.state!=='complete'&&dueTag(row.order.due_date)}</td>
     </tr></React.Fragment>;});})()}</tbody>
    </table>
    {!counts[listState]&&<p className="fw-empty">해당하는 작업지시서가 없습니다.</p>}
   </div>
  </>}
  {!order&&<p role="status">{status}</p>}
  <dialog ref={dialog} className="fw-dialog" aria-labelledby="fw-dialog-title" onCancel={e=>{e.preventDefault();close();}}>
   <form onSubmit={event=>{event.preventDefault();void submit(action,Number(quantity));}} noValidate>
    <h3 id="fw-dialog-title">{action?.kind==='history'?'실적 이력':action?.kind==='batch'?'선택 품목 등록':action?.kind==='orders'?'공정 완료 처리':action?.kind==='correction'?'생산실적 취소':'생산실적 등록'}</h3>
    {action?.kind==='history'?<><p>{first?.item_name} · 누적 완료 {first?format(done(first.id,stage)):''} {first?.production_unit}</p>{corrections.filter(row=>row.line_id===first?.id&&row.stage===stage).map(row=><p key={row.id}>{format(Number(row.qty))} · {row.reason} · {new Date(row.created_at).toLocaleString('ko-KR')}</p>)}</>:action?.kind==='batch'?<p>{names[stage]} · {action.entries.length}품목 잔여 전량 등록</p>:action?.kind==='orders'?<>
     <p className="fw-orders-confirm"><strong>{names[stage]}</strong> 공정 · 작업지시서 <strong>{action.orderIds?.length}건</strong> · <strong>{action.entries.length}품목</strong>의 잔여 수량을 전량 완료 처리합니다.</p>
     <ul className="fw-orders-list">{action.orderIds?.map(id=>{const o=orders.find(item=>item.id===id);return <li key={id}>{o?.order_no} · {o?.customer}</li>;})}</ul>
     {action.orderIds?.some(id=>(groups.get(id)??[]).some(line=>!validPlan(line)))&&<p className="fw-paper-readonly">환산 확인이 안 된 품목은 제외됩니다.</p>}
    </>:first&&<>
     <table className="fw-dialog-info" aria-label="등록할 품목"><tbody>
      <tr><th scope="row">품목</th><td colSpan={3}><b>{first.line_no}번</b> {first.item_name}</td></tr>
      <tr><th scope="row">규격</th><td colSpan={3}>{first.spec||'—'}</td></tr>
      <tr><th scope="row">공정</th><td className="fw-dialog-stage">{names[stage]}</td><th scope="row">완료</th><td>{format(done(first.id,stage))} {first.production_unit}</td></tr>
      <tr className="fw-dialog-left"><th scope="row">잔여</th><td colSpan={3}><strong>{format(leftAt(first,stage))}</strong> {first.production_unit}{action?.kind!=='correction'&&left(first)<leftAt(first,stage)&&<small className="fw-prev-wait"> · 앞 공정({names[prevOf(first,stage)||'']}) 완료분까지 지금 {format(left(first))} 가능</small>}</td></tr>
      {hasMine&&<tr><th scope="row">처리자</th><td colSpan={3}>{activeWorker?.name||<span className="fw-worker-need">화면 위에서 처리자를 고르세요</span>}{actorFor(stage)?.workstationId&&<small> · {actors.workstations.find(w=>w.id===actorFor(stage)?.workstationId)?.name}</small>}</td></tr>}
     </tbody></table>
     <label>{action?.kind==='correction'?'취소수량':'이번 생산수량'}<input className="fw-keypad-display" type="text" inputMode="none" autoComplete="off" disabled={busy} value={quantity} placeholder="0" onChange={e=>setQuantity(e.target.value.replace(/[^0-9.]/g,''))}/></label>
     <Keypad value={quantity} onChange={setQuantity} disabled={busy}/>
     {action?.kind==='correction'?<><label>취소 사유<input value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
      {corrections.some(row=>row.line_id===first.id&&row.stage===stage)&&<details><summary>취소 이력</summary>{corrections.filter(row=>row.line_id===first.id&&row.stage===stage).map(row=><p key={row.id}>{format(Number(row.qty))} {first.production_unit} · {row.reason} · {new Date(row.created_at).toLocaleString('ko-KR')}</p>)}</details>}</>:
      <div className="fw-tools">{[1,5,10].map(n=><button key={n} type="button" className="secondary" disabled={busy} onClick={()=>setQuantity(String(round(Math.min(left(first),(Number(quantity)||0)+n))))}>+{n}</button>)}<button type="button" className="secondary" disabled={busy} onClick={()=>setQuantity(String(left(first)))}>전량</button></div>}
    </>}
    {error&&<p role="alert">{error}</p>}
    <div className="fw-tools"><button type="button" className="secondary" disabled={busy} onClick={close}>닫기</button>{action?.kind!=='history'&&<button type="submit" disabled={busy}>{busy?'처리 중…':action?.kind==='correction'?'취소 확인':action?.kind==='orders'?'완료 처리':'등록'}</button>}</div>
   </form>
  </dialog>
 </section>
  {/* 상세 팝업은 목록 section 밖에 둔다: 목록 전용 모양(:has(>.fw-list))이 팝업 버튼에 번지지 않게 */}
  {order&&phone&&dm&&<PhoneWork key={order.id} order={order} items={[...items].sort((a,b)=>a.line_no-b.line_no)} isSkip={isSkip} isDone={isDone} byOf={line=>doneMode?.ready[line.id]} canWrite={canWrite} busy={busy} status={status}
   extra={line=><>{noneReasons?.[line.id]&&<span className="fw-none-tag">{noneReasons[line.id]}</span>}<PurchaseTags list={linePurchases?.[line.id]}/>{stockRows[line.line_no]&&<StockCell row={stockRows[line.line_no]} qty={Number(line.order_qty)} share={stockShare[line.line_no]}/>}</>}
   note={line=>[line.item_note,workNotes?.find(n=>n.line_id===line.id)?.note].filter(Boolean).join(' · ')}
   mark={markReady} onClose={()=>setOrderId('')} onAsk={()=>openTaskDialog({id:order.id,order_no:order.order_no,customer:order.customer||''})} onPrint={canPrint?printOrder:undefined}/>}
  {order&&!(phone&&dm)&&<div className="fw-modal" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setOrderId('');}}><section className="field-work fw-modal-box" role="dialog" aria-modal="true" aria-label={order.order_no+' 작업지시서 상세'}>
   <button type="button" className="fw-modal-close" aria-label="작업지시서 상세 닫기" title="닫기" disabled={busy} onClick={()=>setOrderId('')}>✕</button>
   {!dm&&workerBar}
  <div className="fw-paper">
   <div className="fw-paper-nav"><button type="button" className={'secondary fw-full-toggle'+(full?' is-on':'')} aria-pressed={full} onClick={()=>setFullMode(!full)}>{full?'전체화면 끄기':'⛶ 전체화면'}</button><button type="button" className="secondary" title="이 작업지시서에 대해 직원에게 업무요청 보내기" onClick={()=>openTaskDialog({id:order.id,order_no:order.order_no,customer:order.customer||''})}>🙋 업무요청</button>{canPrint&&<button type="button" className="secondary fw-print" onClick={printOrder} title={dm?'작업지시서를 인쇄합니다':'지금 보고 있는 공정 기준으로 작업지시서를 인쇄합니다'}>🖨 인쇄</button>}</div>
   <div className="fw-title"><span><b>TK</b> 더클이엔지</span><strong>작업지시서</strong><span>{order.order_no}</span></div>
   {/* 위쪽 표(2026-12-21 사용자 선택 시안 1, docs/mockup/workorder-detail.html): 펼치기 없이 담당자·현장주소·운임을 바로, 납기는 늦으면 빨강+N일 지남, 특이사항 줄은 노랗게 */}
   {(()=>{const dd=order.due_date?Math.round((new Date(order.due_date+'T00:00:00').getTime()-new Date(new Date().toDateString()).getTime())/86400000):null;return <table className="fw-paper-meta"><colgroup><col style={{width:'12%'}}/><col style={{width:'38%'}}/><col style={{width:'12%'}}/><col/></colgroup><tbody>
    <tr><th>거래처명</th><td><strong>{order.customer}</strong></td><th>납기일자</th><td className={dd!==null&&dd<0?'fw-due-late':dd!==null&&dd<=3?'fw-due-soon':''}><strong>{order.due_date||'미정'}</strong>{dd!==null&&<span className="fw-due-tag">{dd<0?`${-dd}일 지남`:dd===0?'오늘':`${dd}일 남음`}</span>}</td></tr>
    <tr><th>프로젝트</th><td colSpan={3}>{order.project||''}</td></tr>
    <tr><th>거래처 담당자</th><td>{order.customer_contact||''}</td><th>당사 담당자</th><td>{order.our_contact||''}</td></tr>
    <tr><th>현장주소</th><td>{order.site_address||''}</td><th>운임부담</th><td>{order.freight_terms||''}</td></tr>
    <tr><th>비고</th><td colSpan={3}>{order.order_remark||''}</td></tr>
    <tr className="fw-note-row"><th>특이사항</th><td colSpan={3} className="fw-note">{(order.special_note||'').split('\n').map((line,i)=><span key={i} className={/^\s*\*{2,}/.test(line)?'fw-warning':''}>{line}{'\n'}</span>)}</td></tr>
   </tbody></table>;})()}
   {!dm&&<div className="fw-paper-stages" role="group" aria-label="상세 공정 선택">{tabList.map(([code,label])=><button type="button" key={code} disabled={busy} className={view===code?'':'secondary'} aria-pressed={view===code} onClick={()=>{setStage(code);setDetailFilter('all');}}>{label}</button>)}</div>}
   <div className="fw-paper-summary"><strong>{dm?'품목 완료 현황':(all?scopeLabel:names[stage])+' 작업현황'}</strong>{dm&&summary.completed+summary.pending>0&&<span className="fw-sum-bar" role="progressbar" aria-label="완료 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(summary.completed/(summary.completed+summary.pending)*100)}><i style={{width:Math.round(summary.completed/(summary.completed+summary.pending)*100)+'%'}}/></span>}<span>{items.filter(l=>!isSkip(l)).length}품목 / <b>완료 {summary.completed}</b> / 잔여 {summary.pending}</span><span className="fw-state-legend" aria-label="품목 색 구분"><i className="is-none"/>{dm?'미완료':'미진행'} {items.filter(l=>!isSkip(l)&&!isDone(l)&&!(all?lineStarted(l):round(done(l.id,stage))>0)).length}{!dm&&<><i className="is-partial"/>진행중 {items.filter(l=>!isDone(l)&&(all?lineStarted(l):round(done(l.id,stage))>0)).length}</>}<i className="is-done"/>완료 {items.filter(l=>isDone(l)).length}</span></div>
   {dm&&!canWrite&&<p className="fw-paper-readonly">조회 전용 · 완료 체크는 출하팀(출고 담당자)과 관리자만 할 수 있습니다</p>}
   {!dm&&!all&&!canWrite&&<p className="fw-paper-readonly">조회 전용 · 처리 가능 공정 {(hasMine?myStages:assignedStage?[assignedStage]:[]).map(c=>names[c]).join(', ')||'미지정'}</p>}
   <div className="fw-paper-filters"><div role="group" aria-label="품목 상태">{(['all','pending','complete'] as const).map((key,i)=><button type="button" key={key} className={detailFilter===key?'':'secondary'} aria-pressed={detailFilter===key} onClick={()=>setDetailFilter(key)}>{['전체','미완료','완료'][i]}</button>)}</div>
    {all?<small className="fw-all-hint">공정 칸을 누르면 그 공정 실적을 바로 등록합니다</small>:<div className="fw-pick-actions">{canWrite&&selectable.length>0&&<button type="button" className="secondary fw-pick-all" disabled={busy} aria-pressed={allPicked} onClick={()=>setPicked(old=>{const next=new Set(old);for(const line of selectable){if(allPicked)next.delete(selectionKey(line));else next.add(selectionKey(line));}return next;})}><span className="fw-pick-box" aria-hidden="true">{allPicked?'✓':''}</span>{allPicked?'전체 해제':'전체 선택'}</button>}
    {dm?<>{canWrite&&<button type="button" className="fw-pick-submit" disabled={!targets.length||busy} onClick={()=>void markReady(targets.map(l=>l.id),true,'완료 체크')}><i className="fw-ck-dot" aria-hidden="true">✓</i>선택 완료하기<span className="fw-pick-count">{targets.length}</span></button>}</>:<button type="button" className="fw-pick-submit" disabled={!targets.length||busy||!canWrite} onClick={()=>open({kind:'batch',orderId:order.id,stage,entries:targets.map(line=>({line,quantity:left(line)}))})}>등록하기<span className="fw-pick-count">{targets.length}</span></button>}</div>}
   </div>
   {all?<div className="fw-scroll fw-paper-scroll" ref={scroll} key="all">{(()=>{
    const cols=stageOrder.filter(code=>items.some(line=>stagesOf(line).includes(code)));
    return <table aria-label="전체 공정 작업 품목" className="fw-detail-table fw-all-table"><colgroup><col style={{width:'7%'}}/><col style={{width:'22%'}}/><col style={{width:'17%'}}/><col style={{width:'9%'}}/>{cols.map(code=><col key={code}/>)}</colgroup>
     <thead><tr>{['No.','품목명','규격','수량'].map(label=><th key={label} scope="col">{label}</th>)}{cols.map(code=><th key={code} scope="col">{names[code]}</th>)}</tr></thead>
     <tbody>{shown.map(line=>{
      const ready=validPlan(line);const finished=lineAllDone(line);
      return <tr key={line.id} className={finished?'fw-finished':lineStarted(line)?'fw-partial':''}>
       <td><span className="fw-all-no">{line.line_no}</span></td>
       <td><strong>{line.item_name}</strong>{noneReasons?.[line.id]&&<span className="fw-none-tag" title="품목 구분">{noneReasons[line.id]}</span>}<PurchaseTags list={linePurchases?.[line.id]}/><small>{line.thickness?line.thickness+' · ':''}{line.treatment||''}</small>{(()=>{const wn=workNotes?.find(n=>n.line_id===line.id);return wn?.note?<span className="fw-work-note"><em>특이 {wn.note}</em></span>:null;})()}</td>
       <td>{line.spec}</td>
       <td>{ready?format(makeQty(line)):'—'}<small>{line.production_unit||''}</small>{stockOf(line)>0&&<small className="fw-stock-use">재고 {format(stockOf(line))} 사용</small>}</td>
       {cols.map(code=>{
        if(!stagesOf(line).includes(code))return <td key={code} className="fw-cell-none">—</td>;
        const d=round(done(line.id,code)),l=leftAt(line,code),fin=doneAt(line,code),a=availAt(line,code),wp=waitingPrev(line,code),w=canWriteStage(code);
        const st=fin?'is-done':d>0?'is-partial':'is-wait';
        // 처리 가능한 공정만 등록·취소, 앞 공정 대기면 등록 대신 이력/취소
        const kind:Action['kind']=!ready?'history':l>0&&a>0&&w?'entry':d>0&&w?'correction':'history';
        const hasHistory=corrections.some(row=>row.line_id===line.id&&row.stage===code);
        return <td key={code} className={'fw-cell '+st}><button type="button" className={'fw-cell-btn '+st} disabled={busy||!ready||(kind==='history'&&!hasHistory)}
         aria-label={`${line.line_no}번 ${names[code]} ${fin?'완료 (누르면 취소)':'등록'}`}
         onClick={()=>{setCellStage(code);open({kind,orderId:order.id,stage:code,entries:[{line,quantity:kind==='correction'?d:a}]});}}>
         <b>{format(d)}</b><small>{fin?'완료':wp?'앞공정 대기':'잔여 '+format(l)}</small></button></td>;
       })}
      </tr>;
     })}{!shown.length&&<tr><td colSpan={4+cols.length}>표시할 품목이 없습니다.</td></tr>}</tbody>
    </table>;})()}</div>:
   <div className="fw-scroll fw-paper-scroll" ref={scroll} key={stage}>
    <table aria-label="공정별 작업 품목" className="fw-detail-table"><colgroup>{(dm?[6,22,5,19,5,8,11,10,14]:[7,19,6,21,6,9,9,6,6,11]).map((w,i)=><col key={i} style={{width:w+'%'}}/>)}</colgroup>
     <thead><tr>{(dm?['No.','품목명','두께','규격','단위','수량','재고','적요','처리']:['No.','품목명','두께','규격','단위','수량','적요','완료','잔여','실적']).map((label,i)=><th key={i} scope="col">{label}</th>)}</tr></thead>
     <tbody>{shown.map(line=>{
      const ready=validPlan(line), remainingQty=leftAt(line,stage), availQty=left(line), doneQty=round(done(line.id,stage)), finished=isDone(line);
      const prev=prevOf(line,stage), wait=waitingPrev(line,stage);
      const checked=picked.has(selectionKey(line))&&!finished;
      const rd=dm?doneMode!.ready[line.id]:undefined;
      const makeAction=(kind:Action['kind'],quantity:number):Action=>({kind,orderId:order.id,stage,entries:[{line,quantity}]});
      const hasHistory=corrections.some(row=>row.line_id===line.id&&row.stage===stage);
      return <tr key={line.id} className={checked?'fw-selected':finished?'fw-finished':doneQty>0?'fw-partial':''}>
       <td><button type="button" className="fw-number-check" role="checkbox" aria-checked={checked} aria-label={line.line_no+'번 품목 선택'} disabled={busy||!canWrite||(!dm&&!ready)||finished||isSkip(line)} onClick={()=>toggle(line)}>{line.line_no}</button></td><td><strong>{line.item_name}</strong>{noneReasons?.[line.id]&&<span className="fw-none-tag" title="품목 구분">{noneReasons[line.id]}</span>}<PurchaseTags list={linePurchases?.[line.id]}/>{line.treatment?<small>{line.treatment}</small>:null}{(()=>{const wn=workNotes?.find(n=>n.line_id===line.id);const sn=wn?.stage_notes?.[stage];return wn&&(wn.note||sn)?<span className="fw-work-note">{wn.note&&<em>특이 {wn.note}</em>}{sn&&<em>{names[stage]} {sn}</em>}</span>:null;})()}</td>
       <td>{line.thickness||''}</td><td>{line.spec}</td><td>{line.production_unit||''}</td>
       <td>{ready?format(makeQty(line)):'—'}{(stockOf(line)>0||line.order_unit!==line.production_unit||Number(line.factor)!==1)&&<small>수주 {format(Number(line.order_qty))} {line.order_unit}</small>}{!dm&&stockOf(line)>0&&<small className="fw-stock-use">재고 {format(stockOf(line))} 사용</small>}</td>
       {dm&&<td className="fw-stock"><StockCell row={stockRows[line.line_no]} qty={Number(line.order_qty)} share={stockShare[line.line_no]}/></td>}<td className="fw-note-cell">{line.item_note||''}</td>{dm?<>
       {/* 처리 칸 하나로(2026-12-21 사용자 요청): 완료/미완료 칸을 빼고, 완료면 취소 버튼 밑에 체크한 사람·날짜 */}
       <td className="fw-act">{isSkip(line)?null:<>{/* 처리 칸(2026-12-21 시안 workorder-tap.html 3번): 동그라미 체크 "완료하기" → 초록 "완료". 취소는 밑의 작은 "되돌리기"로만(실수 방지) */}{canWrite?(finished?<span className="fw-ck is-on"><i aria-hidden="true">✓</i>완료</span>:<button type="button" className="fw-ck" disabled={busy} title="누르면 완료" aria-label={line.line_no+'번 완료 체크'} onClick={()=>void markReady([line.id],true,'완료 체크')}><i aria-hidden="true">✓</i>완료하기</button>):<small className={finished?'fw-act-done':'fw-act-wait'}>{finished?'완료':'미완료'}</small>}{rd&&<small className="fw-act-by" title={'완료 체크 '+new Date(rd.at).toLocaleString('ko-KR')}>{rd.name} {new Date(rd.at).toLocaleDateString('ko-KR',{month:'2-digit',day:'2-digit'}).replace(/\.\s?/g,'-').replace(/-$/,'')}</small>}{canWrite&&finished&&<button type="button" className="fw-undo" disabled={busy} title="완료를 취소하고 진행중으로 되돌립니다" aria-label={line.line_no+'번 완료 취소'} onClick={()=>{if(!window.confirm(line.line_no+'번 '+line.item_name+' 완료를 되돌릴까요?'))return;void markReady([line.id],false,'완료 취소');}}>되돌리기</button>}</>}</td></>:<><td className="fw-paper-done">{format(doneQty)}</td><td>{ready?format(remainingQty):'—'}{prev&&ready&&!finished&&<small className={wait?'fw-prev-wait':'fw-prev'}>앞 {names[prev]||prev} {format(round(done(line.id,prev)))}{wait?' · 대기':''}</small>}</td>
       <td>{canWrite&&ready&&!finished&&!wait?<button type="button" disabled={busy||!availQty} aria-label={line.line_no+'번 실적 등록'} onClick={()=>open(makeAction('entry',availQty))}>등록</button>:<small>{!ready?'환산 확인':finished?'완료':wait?'앞공정 대기':'조회'}</small>}
       {(doneQty>0||hasHistory)&&<button type="button" className="secondary fw-paper-history" disabled={busy} aria-label={line.line_no+'번 실적 수정'} onClick={()=>open(makeAction(canWrite&&doneQty>0?'correction':'history',doneQty))}>수정</button>}</td></>}
      </tr>;
     })}{!shown.length&&<tr><td colSpan={dm?9:10}>표시할 품목이 없습니다.</td></tr>}</tbody>
    </table>
   </div>}
   {!dm&&(()=>{const none=lines.filter(line=>line.order_id===order.id&&!lineStageMap.has(line.id)).sort((a,b)=>a.line_no-b.line_no);
    return none.length>0&&<details className="fw-none-lines" open={none.length<=5}><summary><strong>공정 없음 품목 {none.length}개</strong><small> · 작업 없이 출고(구매품·재고 등){none.length>5?' · 눌러서 펼치기':''}</small></summary>
     <ul>{none.map(line=><li key={line.id}><b>{line.line_no}</b> {line.item_name}{line.spec?<small> {line.spec}</small>:null} · {format(Number(line.order_qty))} {line.order_unit}{noneReasons?.[line.id]&&<span className='fw-none-tag'>{noneReasons[line.id]}</span>}<PurchaseTags list={linePurchases?.[line.id]}/></li>)}</ul></details>;})()}
   {!dm&&<div className="fw-paper-footer"><button type="button" className="secondary" disabled={!lastHere||busy||!canWrite} onClick={()=>{if(lastHere)open(lastHere);}}>마지막 등록 취소</button><small>수량·완료·잔여는 생산단위 기준</small></div>}
  </div>
  <p role="status">{status}</p>
  </section></div>}
  {makeAsk&&<MakeNotInDialog rows={makeAsk.rows} onAnswer={makeAsk.answer}/>}
 </>;
}
