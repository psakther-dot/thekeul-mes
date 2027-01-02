import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Pager,savedPageSize} from './StockBoard';
import {addDays,dayWord,goDay,hasTime,isCarry,methodClass,methodName,needsInfo,isOpenDispatch,lateDays,ymdIso,ymdOf,type DispatchMethod,type DispatchRequest} from './dispatchTypes';
import {EditDialog,LoadDialog,BUCKET,PhotoPanel,PrintDialog,DirectInfoDialog,ShipInfoDialog,UndoDialog,dbErr,type Photo} from './DispatchDialogs';
import type {PrintDoc,PrintLine} from './dispatchPrint';
import {CallMap,PhoneFilter,phoneHit,phoneNo,usePhone,usePhoneQuery} from './phone';
import {useBackLayer} from './backNav';
import DispatchStats from './DispatchStats';
import PhoneDept,{type SalesHome} from './PhoneDept';
import {managerOf} from './ManagerPills';
import {isShipCode} from './shipCode';
import './purchase.css';
import './stockBoard.css';
import './dispatchMore.css';

// 출고관리(2026-12-23 사용자 선택: 전부 A, docs/mockup/dispatch-more.html). 발주서 조회 틀 + [표]/[날짜 칸] 바꾸기, 하위 메뉴 출고관리(2026-12-27 출고요청에서 이름 바꿈)·출고 현황
// 접수 확인·출고완료·반려·반려 취소·요청 취소·삭제는 예전 main.tsx에 있던 것을 그대로 옮김(같은 DB 함수)
type Order={id:string;order_no:string;customer:string;project:string;our_contact?:string|null;special_note?:string|null};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;order_qty:number;order_unit:string;item_note?:string};
type Change={id:number;kind:'edit'|'load'|'undo';changes:{label:string;before:string;after:string}[];reason:string;at:string;by:string};
type Detail={changes:Change[];photos:Photo[];done_by?:string|null};
type Day='all'|'today'|'tomorrow'|'week'|'late';
type Dlg={k:'info'|'fill'|'edit'|'undo'|'load';id:string}|{k:'print';ids:string[]}|null;
const S:Record<string,[string,string]>={requested:['출고요청','req'],confirmed:['진행중','ing'],dispatched:['출고완료','done'],rejected:['반려','rej'],cancelled:['취소','can']};
const p2=(n:number)=>String(n).padStart(2,'0'),WD='일월화수목금토';
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const uniq=(l:string[])=>[...new Set(l.filter(Boolean))];
const when=(iso?:string|null)=>{if(!iso)return '';const t=new Date(iso);return Number.isFinite(t.getTime())?`${p2(t.getMonth()+1)}-${p2(t.getDate())} (${WD[t.getDay()]}) ${p2(t.getHours())}:${p2(t.getMinutes())}`:'';};
const dayName=(ymd:string)=>{const[y,m,d]=ymd.split('-').map(Number);return y?`${ymd.slice(5)} (${WD[new Date(y,m-1,d).getDay()]})`:'날짜 없음';};
const VIEW_KEY='mes-dispatch-view';

export default function DispatchBoard({db,view,start,dispatches,orders,lines,cancellations,role,canDelete,canInvoice,userId,canProcess,canRequest,refresh,onMessage,home,sales}:{/** 폰 부서 첫 화면(PhoneDept.tsx): 목록 대신 카드. sales가 있으면 영업부 */home?:boolean;sales?:SalesHome;db:SupabaseClient;view:'list'|'stats';start?:string;dispatches:DispatchRequest[];orders:Order[];lines:Line[];cancellations:Record<string,unknown>;role:string;canDelete:boolean;canInvoice:boolean;userId:string;canProcess:boolean;canRequest:boolean;refresh:()=>Promise<unknown>|void;onMessage:(m:string)=>void}){
 const today=ymdOf(new Date()),tomorrow=addDays(today,1),weekEnd=addDays(today,(7-new Date().getDay())%7);
 const st0=start&&S[start]?start:'all',day0:Day=start==='today'||start==='tomorrow'||start==='late'?start:'all';
 const[mode,setMode]=useState<'table'|'days'>(()=>{try{return localStorage.getItem(VIEW_KEY)==='days'?'days':'table';}catch{return 'table';}});
 const[status,setStatus]=useState(st0);const[day,setDay]=useState<Day>(day0);const[method,setMethod]=useState<'all'|DispatchMethod|'check'>('all');const[sort,setSort]=useState<'go'|'req'>('go');
 const[q,setQ]=useState({no:'',customer:'',item:'',car:''});const[from,setFrom]=useState('');const[to,setTo]=useState('');const[periodOpen,setPeriodOpen]=useState(false);
 const[sel,setSel]=useState<Set<string>>(new Set());const[page,setPage]=useState(0);const[size,setSize]=useState(savedPageSize);
 const[openId,setOpenId]=useState<string|null>(null);const[dlg,setDlg]=useState<Dlg>(null);
 const[rejecting,setRejecting]=useState(false);const[reason,setReason]=useState('');const[busy,setBusy]=useState<string|null>(null);const[msg,setMsgRaw]=useState('');
 const[detail,setDetail]=useState<Detail|null>(null);const[detailErr,setDetailErr]=useState('');const[detailKey,setDetailKey]=useState(0);const[photoN,setPhotoN]=useState<Record<string,number>>({});
 const rejectNext=useRef(false); // 목록의 [반려]로 상세를 열면 사유 칸을 바로 펼침
 const setMsg=(m:string)=>{onMessage('');setMsgRaw(m);};
 const canNote=canProcess||canRequest,isAdmin=role==='admin';
 const lineById=useMemo(()=>new Map(lines.map(l=>[l.id,l])),[lines]),orderById=useMemo(()=>new Map(orders.map(o=>[o.id,o])),[orders]);
 const linesOf=(d:DispatchRequest):PrintLine[]=>(d.dispatch_request_items||[]).map(i=>{const l=lineById.get(i.line_id),o=l&&orderById.get(l.order_id);return {line_id:i.line_id,qty:Number(i.qty),order_no:o?.order_no||'',customer:o?.customer||'',project:o?.project||'',line_no:l?.line_no||0,item_name:l?.item_name||'품목 정보 없음',spec:l?.spec||'',unit:l?.order_unit||'',order_qty:Number(l?.order_qty||0),note:l?.item_note||''};}).sort((a,b)=>a.order_no.localeCompare(b.order_no)||a.line_no-b.line_no);
 const all=useMemo(()=>dispatches.map(d=>{const ls=linesOf(d);return {d,ls,no:uniq(ls.map(l=>l.order_no)).join(', '),cust:uniq(ls.map(l=>l.customer)).join(' / '),proj:uniq(ls.map(l=>l.project)).join(' / '),go:goDay(d,today),late:lateDays(d,today)};}),[dispatches,lineById,orderById,today]);// eslint-disable-line react-hooks/exhaustive-deps
 type Row=(typeof all)[number];
 const checkN=all.filter(r=>needsInfo(r.d)&&r.d.status==='dispatched').length;
 const byId=(id:string)=>all.find(r=>r.d.id===id);

 const loadPhotos=()=>void db.rpc('count_mes_dispatch_photos').then(({data,error})=>{if(!error)setPhotoN((data||{}) as Record<string,number>);});
 useEffect(()=>{loadPhotos();},[db]);// eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{setRejecting(rejectNext.current);rejectNext.current=false;setReason('');setDetail(null);},[openId]);
 useEffect(()=>{if(!openId)return;let live=true;void db.rpc('get_mes_dispatch_detail',{p_id:openId}).then(({data,error})=>{if(!live)return;setDetailErr(error?dbErr(error.message):'');setDetail(error?null:data as Detail);});return()=>{live=false;};},[db,openId,detailKey]);
 useEffect(()=>{if(!openId)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)setOpenId(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[openId,busy]);
 useBackLayer(!!openId,()=>setOpenId(null));useBackLayer(!!dlg,()=>setDlg(null));useBackLayer(rejecting,()=>{setRejecting(false);setReason('');});
 useEffect(()=>{setPage(0);},[status,day,method,sort,q,from,to,size]);

 const has=(v:unknown[],x:string)=>!x.trim()||v.filter(Boolean).join(' ').toLowerCase().includes(x.trim().toLowerCase());
 const inDay=(r:Row,k:Day)=>k==='all'||(!['rejected','cancelled'].includes(r.d.status)&&(k==='late'?r.late>0:!r.late&&(k==='today'?r.go===today:k==='tomorrow'?r.go===tomorrow:r.go>=today&&r.go<=weekEnd)));
 const pq=usePhoneQuery(),phone=usePhone();
 const searched=all.filter(r=>phoneHit(pq,[r.no,r.cust,r.proj,r.d.car_no,r.d.driver_name,r.d.carrier,r.d.tracking_no,...r.ls.flatMap(l=>[l.item_name,l.spec])])&&has([r.no],q.no)&&has([r.cust,r.proj],q.customer)&&has(r.ls.flatMap(l=>[l.item_name,l.spec]),q.item)&&has([r.d.car_no,r.d.driver_name,r.d.driver_phone,r.d.carrier,r.d.tracking_no],q.car)&&(!from||r.go>=from)&&(!to||r.go<=to)&&(method==='all'||(method==='check'?needsInfo(r.d)&&r.d.status==='dispatched':!needsInfo(r.d)&&r.d.method===method)));
 const base=searched.filter(r=>inDay(r,day));
 const rank=(r:Row)=>r.late?0:r.go>=today&&!['rejected','cancelled'].includes(r.d.status)?1:2;
 const list=base.filter(r=>status==='all'||r.d.status===status).sort((a,b)=>sort==='req'?b.d.created_at.localeCompare(a.d.created_at):rank(a)-rank(b)||(rank(a)===2?b.go.localeCompare(a.go):a.go.localeCompare(b.go))||String(a.d.unload_at||'').localeCompare(String(b.d.unload_at||''))||b.d.created_at.localeCompare(a.d.created_at));
 const pg=Math.min(page,Math.max(0,Math.ceil(list.length/size)-1));const rows=list.slice(pg*size,(pg+1)*size);
 const groupOf=(r:Row)=>sort==='req'?'요청 '+dayName(ymdIso(r.d.created_at)):r.late?'하차일 지남':(r.go===today?'오늘 ':r.go===tomorrow?'내일 ':'')+(r.go.slice(0,4)!==today.slice(0,4)?r.go.slice(0,4)+'-':'')+dayName(r.go);
 const groupN=useMemo(()=>{const m=new Map<string,number>();for(const r of list)m.set(groupOf(r),(m.get(groupOf(r))||0)+1);return m;},[list]);// eslint-disable-line react-hooks/exhaustive-deps
 const picked=list.filter(r=>sel.has(r.d.id));const pReq=picked.filter(r=>r.d.status==='requested'),pIng=picked.filter(r=>r.d.status==='confirmed');
 const open=openId?byId(openId):undefined;
 // 되돌리기: 출하 담당은 출고완료하고 3일 안, 관리자는 언제나(DB도 같은 규칙)
 const canUndo=(d:DispatchRequest)=>d.status==='dispatched'&&canProcess&&(isAdmin||(!!d.dispatched_at&&Date.now()-new Date(d.dispatched_at).getTime()<3*86400000));
 const canEdit=(d:DispatchRequest)=>isOpenDispatch(d)&&(canRequest||d.created_by===userId);

 async function after(m:string){setMsg(m);await refresh();loadPhotos();setDetailKey(k=>k+1);}
 async function process(d:DispatchRequest,action:'confirm'|'dispatched'|'reject'|'undo_reject'){
  if(busy||!canProcess)return;const label={confirm:'출고팀 확인',dispatched:'출고완료',undo_reject:'반려 취소',reject:'반려'}[action];
  if(action==='reject'&&reason.trim().length<2){setMsg('반려 사유를 2자 이상 입력하세요.');return;}
  // 출고팀 확인은 [되돌리기]가 있어 묻지 않는다(구매요청 [주문함 표시]와 같음)
  if(action!=='confirm'&&!window.confirm(`${label} 처리할까요?${action==='dispatched'?'\n※ 실제 출고가 완료된 경우에만 처리하세요.':''}`))return;
  setBusy(d.id);const {error}=await db.rpc('process_dispatch_request',{p_request_id:d.id,p_action:action,p_reason:action==='reject'?reason.trim():null});
  if(error)setMsg('출고 처리 실패: '+error.message);else{setRejecting(false);setReason('');await after(`출고요청 ${label} 처리되었습니다.`);}setBusy(null);
 }
 async function unconfirm(d:DispatchRequest){
  if(busy||!canProcess)return;if(!window.confirm('이 요청을 다시 "출고요청"으로 되돌릴까요?'))return;
  setBusy(d.id);const {error}=await db.rpc('unconfirm_mes_dispatch',{p_id:d.id});if(error)setMsg('되돌리기 실패: '+dbErr(error.message));else await after('출고요청 상태로 되돌렸습니다.');setBusy(null);
 }
 async function bulk(action:'confirm'|'dispatched'){
  const label=action==='confirm'?'출고팀 확인':'출고완료';const base=action==='confirm'?pReq:pIng;const t=base.filter(r=>action==='confirm'||!r.d.edit_unseen);const unseen=base.length-t.length,skip=picked.length-base.length;
  if(busy||!canProcess)return;if(!t.length){setMsg(unseen?'"수정됨"이 붙은 요청은 상세에서 [바뀐 것 확인]을 먼저 누르세요.':`${label}할 수 있는 요청이 없습니다.`);return;}
  if(!window.confirm(`선택한 출고요청 ${t.length}건을 ${label} 처리할까요?${skip?`\n(상태가 달라 ${skip}건은 제외)`:''}${unseen?`\n("수정됨" ${unseen}건은 바뀐 것 확인 전이라 제외)`:''}${action==='dispatched'?'\n※ 실제 출고가 완료된 경우에만 처리하세요.':''}`))return;
  setBusy('bulk');let ok=0;const bad:string[]=[];
  for(const r of t){const {error}=await db.rpc('process_dispatch_request',{p_request_id:r.d.id,p_action:action,p_reason:null});if(error)bad.push(error.message);else ok++;}
  setSel(new Set());await after(`${label} ${ok}건 처리되었습니다.${bad.length?` 실패 ${bad.length}건: ${bad[0]}`:''}`);setBusy(null);
 }
 // 요청을 지우면 사진 기록은 DB에서 같이 지워지므로, 저장소의 사진 파일도 지운다(지우기 전에 경로를 받아 둠)
 const photoPaths=async(ids:string[])=>{const {data}=await db.from('mes_dispatch_photos').select('request_id,storage_path').in('request_id',ids);return (data||[]) as {request_id:string;storage_path:string}[];};
 const dropFiles=async(l:{storage_path:string}[])=>{if(l.length)await db.storage.from(BUCKET).remove(l.map(x=>x.storage_path));};
 async function manage(d:DispatchRequest,action:'cancel'|'delete'){
  if(busy)return;if(!window.confirm(action==='cancel'?'이 출고요청을 취소할까요?\n취소 표시와 이력은 유지되며 요청수량은 다시 사용할 수 있습니다.':'이 출고요청을 영구 삭제할까요?\n목록에서 사라지며 복구할 수 없습니다. 삭제 이력은 별도 보관됩니다.'))return;
  setBusy(d.id);const ph=action==='delete'?await photoPaths([d.id]):[];const {error}=await db.rpc('manage_dispatch_request',{p_request_id:d.id,p_action:action});
  if(error)setMsg('출고요청 처리 실패: '+error.message);else{if(action==='delete'){setOpenId(null);await dropFiles(ph);}await after(action==='cancel'?'출고요청을 취소했습니다. 내역에 취소 표시가 남습니다.':'출고요청을 삭제했습니다.');}setBusy(null);
 }
 // 관리자: 고른 출고요청을 상태와 상관없이 삭제(DB: admin_delete_dispatch_requests). 재고·발주서 출고완료 표시는 바뀌지 않는다.
 async function removePicked(){
  if(!canDelete||busy||!picked.length)return;
  if(!window.confirm(`선택한 출고요청 ${picked.length}건을 삭제합니다.\n\n${picked.map(r=>'- '+(r.no||when(r.d.created_at))+' · '+(S[r.d.status]?.[0]||r.d.status)+' · 품목 '+r.ls.length+'개').join('\n')}\n\n- 진행중·출고완료 상태도 지워지고 되돌릴 수 없습니다(삭제 기록은 따로 남음).\n- 발주서의 출고완료 표시와 재고는 바뀌지 않습니다.\n\n계속할까요?`))return;
  setBusy('bulk');const ph=await photoPaths(picked.map(r=>r.d.id));const {data,error}=await db.rpc('admin_delete_dispatch_requests',{p_ids:picked.map(r=>r.d.id)});
  if(error)setMsg('출고요청 삭제 실패: '+error.message);
  else{const res=data as {done:string[];failed:{order_no:string;reason:string}[]};setSel(new Set());await dropFiles(ph.filter(x=>res.done.includes(x.request_id.slice(0,8))));await after((res.done.length?`출고요청 ${res.done.length}건을 삭제했습니다.`:'')+(res.failed.length?` 삭제하지 못한 출고요청: ${res.failed.map(f=>f.order_no+'('+f.reason+')').join(', ')}`:''));}
  setBusy(null);
 }
 async function ack(d:DispatchRequest){setBusy(d.id);const {error}=await db.rpc('ack_mes_dispatch_edit',{p_id:d.id});if(error)setMsg('처리 실패: '+dbErr(error.message));else await after('바뀐 것을 확인했습니다.');setBusy(null);}
 // 다른 출고요청에 들어간 수량을 뺀, 이 요청에 넣을 수 있는 최대 수량
 const maxOf=(id:string)=>(lineId:string,cur:number)=>Math.max(cur,Number(lineById.get(lineId)?.order_qty||0)-dispatches.filter(d=>d.id!==id&&!['cancelled','rejected'].includes(d.status)).flatMap(d=>d.dispatch_request_items||[]).filter(i=>i.line_id===lineId).reduce((n,i)=>n+Number(i.qty),0));

 const stTag=(s:string)=><span className={'dl-st '+(S[s]?.[1]||'can')}>{S[s]?.[0]||s}</span>;
 // 진행도 칸(구매요청과 같은 모양): 상태 알약 + 나간 품목 막대
 const progCell=(r:Row)=>{const d=r.d,n=r.ls.length,done=d.status==='dispatched',bar=(done||d.status==='confirmed')&&n>0;
  return <span className="mes-order-state-cell" title={[`요청 ${when(d.created_at)}`,d.confirmed_at&&`확인 ${when(d.confirmed_at)}`,d.dispatched_at&&`출고 ${when(d.dispatched_at)}`,d.status==='rejected'&&`반려 ${d.rejection_reason||''}`].filter(Boolean).join(' · ')}><span className={'mes-order-state '+(({requested:'pr-requested',confirmed:'pr-ordered',dispatched:'pr-received',rejected:'dsp-rejected'} as Record<string,string>)[d.status]||'pr-cancelled')}>{S[d.status]?.[0]||d.status}</span>{bar&&<small><span className={'mes-lookup-progress'+(done?' pr-full':'')}><span className="mes-lookup-progress-track" role="progressbar" aria-label="출고한 품목" aria-valuemin={0} aria-valuemax={n} aria-valuenow={done?n:0}><span style={{width:done?'100%':'0%'}}/></span><strong>{done?n:0}/{n}품목</strong></span></small>}{d.edit_unseen&&<span className="dsp-edited" title="출고팀이 확인한 뒤에 요청 내용이 바뀌었습니다">수정됨</span>}</span>;};
 // 처리 칸: 목록에서 바로 상태 바꾸기(구매요청과 같은 방식). 바뀐 요청은 상세에서 확인부터
 const actCell=(d:DispatchRequest)=><span className="sk-acts dsp-acts">
  {d.status==='requested'&&canProcess&&<button type="button" className="sk-btn sm pr-vio" disabled={!!busy} onClick={()=>void process(d,'confirm')}>출고팀 확인</button>}
  {d.status==='requested'&&canRequest&&<button type="button" className="sk-btn sm" disabled={!!busy} onClick={()=>void manage(d,'cancel')}>취소</button>}
  {d.status==='confirmed'&&canProcess&&(d.edit_unseen?<button type="button" className="sk-btn sm org" onClick={()=>setOpenId(d.id)}>바뀐 것 보기</button>:<button type="button" className="sk-btn sm pr-grn" disabled={!!busy} onClick={()=>void process(d,'dispatched')}>출고완료</button>)}
  {d.status==='confirmed'&&canProcess&&<button type="button" className="sk-btn sm ghost" disabled={!!busy} title="출고요청 상태로 되돌리기" onClick={()=>void unconfirm(d)}>되돌리기</button>}
  {isOpenDispatch(d)&&canProcess&&<button type="button" className="sk-btn sm dsp-rejbtn" disabled={!!busy} title="사유를 적고 반려합니다" onClick={()=>{rejectNext.current=true;setOpenId(d.id);}}>반려</button>}
  {canUndo(d)&&<button type="button" className="sk-btn sm ghost" disabled={!!busy} title="출고완료 되돌리기" onClick={()=>setDlg({k:'undo',id:d.id})}>되돌리기</button>}
  {d.status==='rejected'&&canProcess&&<button type="button" className="sk-btn sm" disabled={!!busy} onClick={()=>void process(d,'undo_reject')}>반려 취소</button>}
 </span>;
 // 출고요청 없이 바로 출고완료한 기록은 "확인 필요" → 누르면 출고방식·주소를 넣는 창
 const canFill=(d:DispatchRequest)=>!!d.direct&&d.status==='dispatched'&&canNote;
 const methodTag=(d:DispatchRequest)=>{if(needsInfo(d))return d.status!=='dispatched'?null:canFill(d)?<button type="button" className="dl-method is-check" title="출고요청 없이 바로 출고완료한 건입니다. 눌러서 출고방식·주소를 넣으세요" onClick={e=>{e.stopPropagation();setDlg({k:'fill',id:d.id});}}>확인 필요 ›</button>:<span className="dl-method is-check">확인 필요</span>;
  return <span className={'dl-method '+methodClass(d)}>{methodName(d)}</span>;};
 // 직납·분체사업부 입고는 시간을 안 정했으면 날짜만
 const unloadText=(d:DispatchRequest)=>{const s=when(d.unload_at);return s&&!hasTime(d)?s.slice(0,-6):s;};
 const utTag=(d:DispatchRequest)=>d.unload_type?<span className={'dl-ut '+(d.unload_type==='야상'?'is-night':'')}>{d.unload_type}</span>:null;
 const summary=(r:Row)=>r.ls.length?r.ls[0].item_name+(r.ls.length>1?` 외 ${r.ls.length-1}건`:''):'품목 없음';
 const lateTag=(r:Row)=>r.late?<span className="mes-due-tag is-late">{r.late}일 지남</span>:null;
 const shipCell=(r:Row)=>{const d=r.d;const car=isCarry(d.method);const main=car?d.car_no:d.tracking_no?'송장 '+d.tracking_no:d.carrier;const sub=car?[d.driver_name,d.driver_phone].filter(Boolean).join(' '):d.tracking_no?d.carrier:'';
  if(main||sub)return <><b>{main||'차량번호 없음'}</b>{sub&&<small className="pr-sub">{sub}</small>}</>;
  return canNote&&!needsInfo(d)&&!['cancelled','rejected'].includes(d.status)?<button type="button" className="sk-btn sm" onClick={e=>{e.stopPropagation();setDlg({k:'info',id:d.id});}}>+ {car?'차량':'송장'} 넣기</button>:null;};
 const docsOf=(ids:string[]):PrintDoc[]=>ids.map(id=>byId(id)).filter((r):r is Row=>!!r).map(r=>({d:r.d,lines:r.ls}));

 // 폰 부서 첫 화면에 넘길 줄: 담당자·특이사항·나눠 나간 것 표시
 const deptRows=!home?[]:(()=>{const total=new Map<string,number>();for(const l of lines)if(!isShipCode(l.item_name))total.set(l.order_id,(total.get(l.order_id)||0)+1);
  return all.filter(r=>!['rejected','cancelled'].includes(r.d.status)).map(r=>{const ids=uniq(r.ls.map(l=>lineById.get(l.line_id)?.order_id||'')),os=ids.map(i=>orderById.get(i)),real=r.ls.filter(l=>!isShipCode(l.item_name)),t=ids.reduce((n,i)=>n+(total.get(i)||0),0);
   return {d:r.d,no:r.no,cust:r.cust,proj:r.proj,go:r.go,late:r.late,mgr:uniq(os.map(o=>managerOf(o?.our_contact))),note:uniq(os.map(o=>(o?.special_note||'').trim())).join(' / '),n:real.length,total:t,part:real.length<t||real.some(l=>l.qty<l.order_qty),orderIds:ids};});})();
 const toPhotos=useRef(false);
 useEffect(()=>{if(!detail||!toPhotos.current)return;toPhotos.current=false;document.querySelector('.dl-pop .dsp-photos')?.scrollIntoView({block:'center'});},[detail]);
 const DAYS:[Day,string][]=[['today','오늘'],['tomorrow','내일'],['week','이번 주'],['late','하차일 지남']];
 const reset=()=>{setStatus('all');setDay('all');setMethod('all');setQ({no:'',customer:'',item:'',car:''});setFrom('');setTo('');};
 const filtered=status!=='all'||day!=='all'||method!=='all'||!!from||!!to||Object.values(q).some(x=>x.trim());
 // 날짜 칸 보기: 취소·반려와 지난날 출고완료는 빼고 하차일 지남 / 오늘 / 내일 / 그 뒤
 const dayCols=(()=>{const l=list.filter(r=>!['rejected','cancelled'].includes(r.d.status));return [['하차일 지남',l.filter(r=>r.late),'is-late'],['오늘 '+dayName(today),l.filter(r=>!r.late&&r.go===today),''],['내일 '+dayName(tomorrow),l.filter(r=>!r.late&&r.go===tomorrow),''],['그 뒤',l.filter(r=>!r.late&&r.go>tomorrow),'']] as [string,Row[],string][];})();
 let last='';
 return <section className="order-lookup mes-lookup-section sk pr-lookup dl dsp">
  <div className="row"><h2>{view==='stats'?'출고 현황':'출고관리'}</h2><span className="pr-title-acts"><button type="button" className="secondary" onClick={()=>{void refresh();loadPhotos();setDetailKey(k=>k+1);}}>새로고침</button></span></div>
  <p className="hint">{view==='stats'?'출고완료한 요청을 달마다 거래처별·차량별로 모아 봅니다. 운임은 [차량·송장]에 적은 금액입니다. 이카운트로는 보내지 않습니다.':'발주서 조회에서 올린 출고요청(배차·직납·분체사업부 입고·택배·화물)을 모아 봅니다. "처리" 칸에서 바로 상태를 바꾸고, 줄을 누르면 상세가 열립니다.'}</p>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  {home?<PhoneDept rows={deptRows} photoN={photoN} busy={!!busy} canProcess={canProcess} canNote={canNote} canInvoice={canInvoice} sales={sales} act={{open:d=>setOpenId(d.id),photos:d=>{toPhotos.current=true;setOpenId(d.id);},confirm:d=>void process(d,'confirm'),reject:d=>{rejectNext.current=true;setOpenId(d.id);},info:d=>setDlg({k:'info',id:d.id}),fill:d=>setDlg({k:'fill',id:d.id}),load:d=>setDlg({k:'load',id:d.id}),print:d=>setDlg({k:'print',ids:[d.id]})}}/>:view==='stats'?<DispatchStats rows={all}/>:<>
  <PhoneFilter cls="order-lookup mes-lookup-section sk pr-lookup dl dsp" active={!!(from||to)} reset={reset}><div className="mes-lookup-tools mes-lookup-multifilter dsp-filters">
   <div className="mes-lookup-period-filter">
    <span className="mes-lookup-period-label">기간검색</span>
    <div className="mes-lookup-period-anchor">
     <button type="button" className={'mes-lookup-period-trigger'+(periodOpen?' is-open':'')} aria-label="나가는 날 기간검색 달력 열기" aria-expanded={periodOpen} onClick={()=>setPeriodOpen(v=>!v)}><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg></button>
     {(from||to)&&<span className="mes-lookup-period-value">{from||'전체'} ~ {to||'전체'}</span>}
     {periodOpen&&<div className="mes-lookup-period-popover">
      <div className="mes-lookup-period-popover-title">나가는 날 기간 선택</div>
      <label>시작일<input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label>
      <label>종료일<input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
      <div className="mes-lookup-period-actions"><button type="button" className="secondary" onClick={()=>{setFrom('');setTo('');}}>기간 지우기</button><button type="button" onClick={()=>setPeriodOpen(false)}>확인</button></div>
     </div>}
    </div>
   </div>
   {([['no','발주번호 검색'],['customer','거래처·프로젝트 검색'],['item','품목 검색'],['car','차량·송장번호 검색']] as const).map(([k,ph])=><input key={k} value={q[k]} placeholder={ph} aria-label={ph} onChange={e=>{const v=e.target.value;setQ(p=>({...p,[k]:v}));}}/>)}
   <span>전체 {all.length.toLocaleString()}건</span>
  </div></PhoneFilter>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="상태">{([['all','전체'],...Object.entries(S).map(([k,v])=>[k,v[0]])] as [string,string][]).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(status===k?' active':'')} aria-pressed={status===k} onClick={()=>setStatus(k)}>{t} <span className="shipment-pill-count">{k==='all'?base.length:base.filter(r=>r.d.status===k).length}</span></button>)}</div>
   <PhoneFilter cls="order-lookup mes-lookup-section sk pr-lookup dl dsp"><div className="mes-lookup-group-tools">
    <div className="shipment-subtabs" role="group" aria-label="보기 바꾸기">{([['table','표'],['days','날짜 칸']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(mode===k?' active':'')} aria-pressed={mode===k} onClick={()=>{setMode(k);try{localStorage.setItem(VIEW_KEY,k);}catch{}}}>{t}</button>)}</div>
    {mode==='table'&&<div className="mes-lookup-sort" role="group" aria-label="정렬 방법"><span>정렬</span><div className="shipment-subtabs">{([['go','나가는 날순'],['req','요청일순']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(sort===k?' active':'')} aria-pressed={sort===k} onClick={()=>setSort(k)}>{t}</button>)}</div></div>}
   </div></PhoneFilter>
   <PhoneFilter cls="order-lookup mes-lookup-section sk pr-lookup dl dsp" active={day!=='all'||method!=='all'}><div className="dsp-days"><div className="shipment-subtabs" role="group" aria-label="나가는 날">{DAYS.map(([k,t])=>{const n=searched.filter(r=>inDay(r,k)).length;return <button key={k} type="button" className={'shipment-status-pill'+(day===k?' active':'')+(k==='late'?' pr-late-pill':'')} aria-pressed={day===k} title={k==='late'?'하차일이 지났는데 아직 출고완료가 안 된 요청':'당착은 하차하는 날, 야상은 하차 전날, 직납·분체사업부 입고는 그 날, 택배·화물은 요청한 날 기준'} onClick={()=>setDay(day===k?'all':k)}>{t} <span className="shipment-pill-count">{n}</span></button>;})}</div>
    <div className="shipment-subtabs" role="group" aria-label="출고방식">{([['vehicle','배차'],['deliver','직납'],['powder','분체사업부 입고'],['parcel','택배·화물'],...(checkN||method==='check'?[['check','확인 필요']]:[])] as [DispatchMethod|'check',string][]).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(method===k?' active':'')} aria-pressed={method===k} onClick={()=>setMethod(method===k?'all':k)}>{t}{k==='check'&&<> <span className="shipment-pill-count">{checkN}</span></>}</button>)}</div>
    {filtered&&<button type="button" className="shipment-status-pill dsp-reset" onClick={reset}>조건 지우기</button>}</div></PhoneFilter>
   {mode==='table'&&<div className="shipment-bulk">
    <label><input type="checkbox" checked={list.length>0&&list.every(r=>sel.has(r.d.id))} disabled={!list.length} onChange={e=>setSel(e.target.checked?new Set(list.map(r=>r.d.id)):new Set())}/> 전체 선택 ({picked.length}/{list.length})</label>
    {canProcess&&<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={!!busy||!pReq.length} title={pReq.length?undefined:'출고요청 상태인 줄을 고르세요'} onClick={()=>void bulk('confirm')}>선택 {pReq.length}건 출고팀 확인</button>}
    {canProcess&&<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={!!busy||!pIng.length} title={pIng.length?undefined:'진행중인 줄을 고르세요'} onClick={()=>void bulk('dispatched')}>{busy==='bulk'?'처리 중…':`선택 ${pIng.length}건 출고완료`}</button>}
    <button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={!picked.length} onClick={()=>setDlg({k:'print',ids:picked.map(r=>r.d.id)})}>🖨 선택 {picked.length}건 인쇄</button>
    {canDelete&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-admin-delete" disabled={!!busy||!picked.length} title="관리자: 고른 출고요청을 상태와 상관없이 삭제합니다" onClick={()=>void removePicked()}>선택 {picked.length}건 삭제</button>}
   </div>}
  </div>
  {mode==='days'?<>
   <div className="mes-lookup-result">날짜 칸 <span>· 지난날 출고완료·반려·취소는 [표]에서 봅니다 · 칸을 누르면 상세</span></div>
   <div className="dsp-cols">{dayCols.map(([t,l,c])=><div key={t} className={'dsp-col'+(c&&l.length?' '+c:'')}><h4>{t}<b>{l.length}</b></h4>{l.map(r=><button key={r.d.id} type="button" className="dsp-card" onClick={()=>setOpenId(r.d.id)}><span className="dsp-card-h"><b>{r.cust||'거래처 미등록'}</b>{stTag(r.d.status)}</span><span>{r.no} · {summary(r)}</span><span>{needsInfo(r.d)?'확인 필요':isCarry(r.d.method)?<>{r.d.method!=='vehicle'&&methodName(r.d)+' · '}{utTag(r.d)}{unloadText(r.d)}{r.d.car_no?' · '+r.d.car_no:r.d.method==='vehicle'&&<> · <em>차량 없음</em></>}</>:<>{r.d.parcel_type}{r.d.tracking_no?' · '+r.d.tracking_no:''}</>}</span>{(r.late>0||r.d.edit_unseen||photoN[r.d.id])&&<span className="dsp-card-t">{lateTag(r)}{r.d.edit_unseen&&<span className="dsp-edited">수정됨</span>}{!!photoN[r.d.id]&&<small>📷 {photoN[r.d.id]}</small>}</span>}</button>)}{!l.length&&<p>없음</p>}</div>)}</div>
  </>:<>
  <div className="pr-resline"><div className="mes-lookup-result">조회 결과 <strong>{list.length.toLocaleString()}</strong>건 <span>· {sort==='go'?'나가는 날순':'요청일순'}</span></div>{list.length>0&&<Pager top total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}</div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table dsp-table" aria-label="출고요청 목록"><colgroup>{Array.from({length:10},(_,i)=><col key={i}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>발주번호</th><th>진행도</th><th>거래처명</th><th>품목(요약)</th><th>출고방식</th><th>차량 · 송장</th><th>하차일시</th><th>처리</th><th>인쇄</th></tr></thead>
   <tbody>{!rows.length?<tr><td colSpan={10} className="mes-lookup-empty">{all.length?'조건에 맞는 출고요청이 없습니다.':'등록된 출고요청이 없습니다. 발주서 조회에서 품목을 고르고 [출고요청]을 누르세요.'}</td></tr>:rows.map((r,i)=>{const d=r.d,on=sel.has(d.id),n=pg*size+i+1,g=groupOf(r),head=g!==last;last=g;return <React.Fragment key={d.id}>
    {head&&<tr className={'dsp-day'+(sort==='go'&&r.late?' is-late':'')}><td colSpan={10}>{g}<small>{groupN.get(g)}건</small></td></tr>}
    <tr className={'mes-lookup-row'+(on?' is-selected':'')} onClick={()=>setOpenId(d.id)} title="상세 보기">
     <td className="mes-lookup-select-cell" onClick={e=>e.stopPropagation()}><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${n}번 출고요청 ${on?'선택 해제':'선택'}`} onClick={()=>setSel(p=>{const s=new Set(p);on?s.delete(d.id):s.add(d.id);return s;})}>{n}</button></td>
     <td><b>{r.no}</b><small className="pr-sub">요청 {ymdIso(d.created_at).slice(5)}</small></td>
     <td className="mes-lookup-progress-cell">{progCell(r)}</td>
     <td className="mes-lookup-customer">{r.cust||'거래처 미등록'}{r.proj&&<small className="pr-sub">{r.proj}</small>}</td>
     <td title={r.ls.map(l=>[l.item_name,l.spec].filter(Boolean).join(' ')).join(' / ')}>{summary(r)}{!!photoN[d.id]&&<small className="dsp-cam-n" title="출고 사진"> 📷 {photoN[d.id]}</small>}</td>
     <td>{methodTag(d)}</td><td>{shipCell(r)}</td>
     <td className="mes-lookup-due">{isCarry(d.method)&&!needsInfo(d)?<>{utTag(d)}{unloadText(d)||'미정'}{lateTag(r)}</>:''}</td>
     <td className="dsp-act-cell" title="" onClick={e=>e.stopPropagation()}>{phone&&!needsInfo(d)&&<span className="ph-acts"><CallMap tel={phoneNo(d.recipient_info,d.address,d.driver_phone)} address={d.address}/></span>}{actCell(d)}</td>
     <td className="dsp-act-cell" title="" onClick={e=>e.stopPropagation()}>{!['rejected','cancelled'].includes(d.status)&&r.ls.length>0&&<button type="button" className="sk-btn sm dsp-print" title={canInvoice?'거래명세서·상차표 인쇄':'상차표 인쇄'} onClick={()=>setDlg({k:'print',ids:[d.id]})}>🖨 {canInvoice?'명세서 인쇄':'상차표 인쇄'}</button>}</td>
    </tr></React.Fragment>;})}</tbody></table></div>
  <Pager total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>
  </>}
  </>}
  {open&&(({d,ls,no,cust,proj,late})=>{const k=['requested','confirmed','dispatched'].indexOf(d.status);const gone=['rejected','cancelled'].includes(d.status);const seen=!detail?[]:detail.changes;
   return <div className="dl-overlay" role="presentation" onClick={()=>!busy&&setOpenId(null)}><div className="dl-pop" role="dialog" aria-modal="true" aria-label="출고요청 상세" onClick={e=>e.stopPropagation()}>
    <div className="dl-pop-h"><h3>출고요청 · {no||'발주서 정보 없음'}</h3>{stTag(d.status)}{methodTag(d)}{late>0&&<span className="mes-due-tag is-late">{dayWord(d.method)}일 {late}일 지남</span>}<button type="button" className="secondary dl-x" aria-label="닫기" onClick={()=>setOpenId(null)}>✕</button></div>
    <div className="dl-pop-b">
     {msg&&<p className="sk-msg dsp-full" role="status">{msg}</p>}
     {d.edit_unseen&&<div className="dsp-full dsp-notice"><span><b>수정됨</b> 출고팀이 확인한 뒤에 요청 내용이 바뀌었습니다. 아래 "바뀐 기록"을 보세요.</span>{canProcess&&<button type="button" className="sk-btn sm pri" disabled={!!busy} onClick={()=>void ack(d)}>바뀐 것 확인</button>}</div>}
     <div className="dl-pop-items"><h4>출고 품목 {ls.length}개</h4>
      {ls.some(l=>{const x=lineById.get(l.line_id);return !!x&&!!cancellations[x.order_id];})&&<p className="dl-warn">발주서가 취소되어 있습니다.</p>}
      {uniq(ls.map(l=>l.order_no||' ')).map(o=>{const g=ls.filter(l=>(l.order_no||' ')===o);return <div className="dl-group" key={o}><div className="dl-group-h"><b>{o.trim()||'발주서 정보 없음'}</b><span>{[g[0].customer,g[0].project].filter(Boolean).join(' · ')}</span><small>{g.length}품목</small></div>
       <table><thead><tr><th>#</th><th>품목</th><th className="num">출고 수량</th></tr></thead><tbody>{g.map((l,i)=><tr key={l.line_id}><td>{i+1}</td><td className="wrap">{l.item_name}{l.spec&&<small> [{l.spec}]</small>}</td><td className="num"><b>{fmt(l.qty)}</b> {l.unit}</td></tr>)}</tbody></table></div>;})}
     </div>
     <div className="dl-pop-info"><h4>진행 단계</h4>
      {gone?<div className="dl-steps"><span className="ok">출고요청</span><i>›</i><span className={'now '+(d.status==='rejected'?'rej':'can')}>{S[d.status][0]}</span></div>
       :<div className="dl-steps">{['출고요청','출고팀 확인','출고완료'].map((t,i)=><React.Fragment key={t}>{i>0&&<i>›</i>}<span className={d.status==='dispatched'||i<k?'ok':i===k?'now':''}>{t}</span></React.Fragment>)}</div>}
      <dl className="dl-info">
       <dt>거래처</dt><dd>{cust||'거래처 미등록'}</dd><dt>프로젝트</dt><dd>{proj}</dd>
       {needsInfo(d)?<><dt>출고방식</dt><dd>{gone?'':<>{methodTag(d)} 출고요청 없이 바로 출고완료함</>}</dd></>:isCarry(d.method)?<><dt>{dayWord(d.method)}</dt><dd>{utTag(d)}{unloadText(d)||'미정'}</dd></>:<><dt>발화주</dt><dd>{d.sender_info}</dd><dt>수화주</dt><dd>{d.recipient_info}</dd></>}
       <dt>주소지</dt><dd>{d.address==='-'?'':d.address}</dd>
       <dt>{isCarry(d.method)?'차량':'송장'}</dt><dd>{(isCarry(d.method)?[d.car_no,d.driver_name,d.driver_phone,d.car_type]:[d.carrier,d.tracking_no,d.box_qty!=null?d.box_qty+'박스':'']).filter(Boolean).join(' · ')}</dd>
       <dt>운임</dt><dd>{d.freight_cost!=null?`${fmt(d.freight_cost)}원${d.freight_payer?` (${d.freight_payer} 부담)`:''}`:''}</dd>
       <dt>요청일시</dt><dd>{when(d.created_at)}</dd>
       {!!d.confirmed_at&&!gone&&<><dt>출고팀 확인</dt><dd>{when(d.confirmed_at)}</dd></>}
       {d.status==='dispatched'&&<><dt>출고완료</dt><dd>{when(d.dispatched_at)}{detail?.done_by?' · '+detail.done_by:''}</dd></>}
       {d.status==='rejected'&&<><dt>반려 사유</dt><dd className="dl-red">{d.rejection_reason||'미등록'} · {when(d.rejected_at)}</dd></>}
       {d.status==='cancelled'&&<><dt>취소</dt><dd>{when(d.cancelled_at)||'취소된 출고요청'}</dd></>}
      </dl>
     </div>
     {!gone&&<div className="dsp-full">{detail?<PhotoPanel db={db} id={d.id} photos={detail.photos} canAdd={canNote} isAdmin={isAdmin} onChanged={()=>{setDetailKey(x=>x+1);loadPhotos();}}/>:detailErr?<p className="sk-warn">{detailErr}</p>:null}</div>}
     {seen.length>0&&<div className="dsp-full"><h4>바뀐 기록</h4><div className="dsp-hist">{seen.map(c=><div key={c.id}><time>{when(c.at)}</time><span>{c.kind==='undo'?<b>출고완료 되돌림 — {c.reason}</b>:c.kind==='load'?<b>덜 싣고 출고완료</b>:null}{c.changes.map((x,i)=><p key={i}><b>{x.label}</b> {x.before||(c.kind==='undo'?'':'(없음)')}{x.before||c.kind!=='undo'?' → ':''}{x.after||'(없음)'}</p>)}</span><em>{c.by}</em></div>)}</div></div>}
    </div>
    {rejecting&&<div className="dispatch-reject-panel dl-reject"><label htmlFor="dsp-reject">반려 사유 (필수)</label><textarea id="dsp-reject" autoFocus placeholder="예: 배차 불가, 납품지 정보 확인 필요" value={reason} onChange={e=>setReason(e.target.value)}/><div className="dispatch-reject-actions"><button type="button" className="secondary" onClick={()=>{setRejecting(false);setReason('');}}>닫기</button><button type="button" disabled={!!busy||reason.trim().length<2} onClick={()=>void process(d,'reject')}>반려 확정</button></div></div>}
    <div className="dl-pop-f">
     {canDelete&&['requested','cancelled','rejected'].includes(d.status)&&<button type="button" className="mes-admin-delete" disabled={!!busy} onClick={()=>void manage(d,'delete')}>삭제</button>}
     {!gone&&ls.length>0&&<button type="button" className="secondary" onClick={()=>setDlg({k:'print',ids:[d.id]})}>🖨 인쇄</button>}
     {canFill(d)&&<button type="button" className={needsInfo(d)?'':'secondary'} onClick={()=>setDlg({k:'fill',id:d.id})}>✏️ 출고 정보 {needsInfo(d)?'넣기':'고치기'}</button>}
     {!gone&&canNote&&!needsInfo(d)&&<button type="button" className="secondary" onClick={()=>setDlg({k:'info',id:d.id})}>{isCarry(d.method)?'🚚 차량':'📦 송장'}</button>}
     {canEdit(d)&&<button type="button" className="secondary" onClick={()=>setDlg({k:'edit',id:d.id})}>✏️ 수정</button>}
     <span className="dl-fill"/>
     {canRequest&&d.status==='requested'&&<button type="button" className="secondary" disabled={!!busy} onClick={()=>void manage(d,'cancel')}>요청 취소</button>}
     {canProcess&&isOpenDispatch(d)&&<button type="button" className="secondary dl-red-btn" disabled={!!busy} onClick={()=>{setRejecting(v=>!v);setReason('');}}>반려</button>}
     {canProcess&&d.status==='confirmed'&&<button type="button" className="secondary" disabled={!!busy} title="출고요청 상태로 되돌리기" onClick={()=>void unconfirm(d)}>↩ 확인 되돌리기</button>}
     {canProcess&&d.status==='rejected'&&<button type="button" className="secondary" disabled={!!busy} onClick={()=>void process(d,'undo_reject')}>반려 취소</button>}
     {canUndo(d)&&<button type="button" className="secondary dl-red-btn" disabled={!!busy} onClick={()=>setDlg({k:'undo',id:d.id})}>↩ 출고완료 되돌리기</button>}
     {canProcess&&d.status==='requested'&&<button type="button" disabled={!!busy} onClick={()=>void process(d,'confirm')}>출고팀 확인</button>}
     {canProcess&&d.status==='confirmed'&&<><button type="button" className="secondary" disabled={!!busy||!!d.edit_unseen} title={d.edit_unseen?'위의 [바뀐 것 확인]을 먼저 누르세요':'확인 없이 요청 수량 전부 출고완료'} onClick={()=>void process(d,'dispatched')}>바로 출고완료</button><button type="button" disabled={!!busy||!!d.edit_unseen} title={d.edit_unseen?'위의 [바뀐 것 확인]을 먼저 누르세요':undefined} onClick={()=>setDlg({k:'load',id:d.id})}>상차 확인</button></>}
     {!canProcess&&!canRequest&&<span className="dl-sub">보기 전용</span>}
    </div>
   </div></div>;})(open)}
  {dlg&&(dlg.k==='print'?<PrintDialog db={db} canInvoice={canInvoice} docs={docsOf(dlg.ids)} onClose={()=>setDlg(null)}/>:(()=>{const r=byId(dlg.id);if(!r)return null;const p={db,d:r.d,lines:r.ls,onClose:()=>setDlg(null),onDone:(m:string)=>{setDlg(null);void after(m);}};
   return dlg.k==='fill'?<DirectInfoDialog {...p} all={dispatches}/>:dlg.k==='info'?<ShipInfoDialog {...p} all={dispatches}/>:dlg.k==='edit'?<EditDialog {...p} maxOf={maxOf(r.d.id)}/>:dlg.k==='undo'?<UndoDialog {...p}/>:<LoadDialog {...p} onPhotos={()=>{loadPhotos();setDetailKey(x=>x+1);}}/>;})())}
 </section>;
}
