import React,{useEffect,useRef,useState} from 'react';
import './fieldWorkOrder.css';

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;special_note?:string;order_remark?:string;customer_contact?:string;our_contact?:string;freight_terms?:string;site_address?:string};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;thickness:string;treatment:string;order_qty:number;order_unit:string;production_unit:string;factor:number;item_note?:string};
type Stage={line_id:string;stage:string};
type Correction={id:string;line_id:string;stage:string;qty:number;reason:string;created_at:string};
const states = {all:'전체', waiting:'작업대기', working:'작업중', complete:'공정완료'};
type WorkState=Exclude<keyof typeof states,'all'>;
type Entry={line:Line;quantity:number};
type Action={kind:'entry'|'batch'|'correction';orderId:string;stage:string;entries:Entry[]};
type Props={
 orders:Order[];lines:Line[];matchingLines:Line[];stages:Stage[];names:Record<string,string>;corrections:Correction[];
 search:string;onSearch:(value:string)=>void;assignedStage?:string|null;worker:boolean;
 done:(id:string,stage:string)=>number;remaining:(line:Line,stage:string)=>number;
 record:(line:Line,stage:string,quantity:number)=>Promise<void>;
 correct:(line:Line,stage:string,quantity:number,reason:string)=>Promise<void>;refresh:()=>Promise<void>;
};
const format=(qty:number)=>qty.toLocaleString('ko-KR',{maximumFractionDigits:3});
const round=(qty:number)=>Math.round(qty*1000)/1000;
const validPlan=(line:Line)=>!!line.production_unit?.trim()&&Number.isFinite(Number(line.factor))&&Number(line.factor)>0;
const workstationKey='mes-workstation-stage';

export default function FieldWorkOrder(props:Props){
 const {orders,lines,matchingLines,stages,names,corrections,search,onSearch,assignedStage,worker,done,remaining,record,correct,refresh}=props;
 const [stage,setStage]=useState(()=>{
  if(worker&&assignedStage)return assignedStage;
  try{const saved=localStorage.getItem(workstationKey);if(saved&&names[saved])return saved;}catch{/* Optional preference. */}
  return 'cut';
 });
 const [orderId,setOrderId]=useState('');
 const [detailFilter,setDetailFilter]=useState('all');
 const [registration,setRegistration]=useState<Line|null>(null);
 const registrationDialog=useRef<HTMLDialogElement>(null);
 const [listState,setListState]=useState<keyof typeof states>('all');
 const [from,setFrom]=useState('');
 const [to,setTo]=useState('');
 const listRef=useRef<HTMLDivElement>(null);
 const listPosition=useRef(0);
 const previousOrder=useRef('');
 const listStage=useRef('');
 const listButton=useRef<HTMLButtonElement>(null);
 const [picked,setPicked]=useState<Set<string>>(new Set());
 const [last,setLast]=useState<Action|null>(null);
 const [action,setAction]=useState<Action|null>(null);
 const [quantity,setQuantity]=useState('');
 const [reason,setReason]=useState('');
 const [status,setStatus]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const scroll=useRef<HTMLDivElement>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 const canWrite=!worker||stage===assignedStage;
 const stageIds=new Set(stages.filter(item=>item.stage===stage).map(item=>item.line_id));
 const stageLines=lines.filter(line=>stageIds.has(line.id));
 const matchingIds=new Set(matchingLines.map(line=>line.id));
 const order=orders.find(item=>item.id===orderId);
 const left=(line:Line)=>round(Math.max(0,remaining(line,stage)));
 const groups=new Map<string,Line[]>();
 for(const line of stageLines){
  const group=groups.get(line.order_id);
  if(group)group.push(line);
  else groups.set(line.order_id,[line]);
 }
 const items=groups.get(orderId)??[];
 const isDone=(line:Line)=>validPlan(line)&&remaining(line,stage)<=1e-9;
 const summarize=(group:Line[])=>{
  const completed=group.filter(isDone).length;
  const pending=group.length-completed;
  const state:WorkState=!pending?'complete':group.some(line=>done(line.id,stage)>0)?'working':'waiting';
  return {completed,pending,state,percent:group.length?Math.floor(completed/group.length*100):0};
 };
 const summary=summarize(items);
 const rows=orders.flatMap(item=>{
  const group=groups.get(item.id);
  if(!group?.some(line=>matchingIds.has(line.id)))return [];
  if((from&&(!item.due_date||item.due_date<from))||(to&&(!item.due_date||item.due_date>to)))return [];
  return [{order:item,count:group.length,...summarize(group)}];
 }).sort((a,b)=>Number(a.state==='complete')-Number(b.state==='complete')||
  (a.order.due_date||'9999-12-31').localeCompare(b.order.due_date||'9999-12-31')||
  a.order.order_no.localeCompare(b.order.order_no));
 const counts={all:rows.length,waiting:0,working:0,complete:0};
 for(const row of rows)counts[row.state]++;
 const shown=items.filter(line=>detailFilter==='all'||(detailFilter==='done'?isDone(line):!isDone(line))).sort((a,b)=>Number(isDone(a))-Number(isDone(b))||a.line_no-b.line_no);
 const selectionKey=(line:Line)=>stage+':'+line.id;
 const targets=items.filter(line=>picked.has(selectionKey(line))&&validPlan(line)&&left(line)>0);
 const lastHere=last&&last.orderId===order?.id&&last.stage===stage?last:null;
 const first=action?.entries[0]?.line;
 const detailAction=(kind:Action['kind'],line:Line,quantity:number):Action=>({kind,orderId,stage,entries:[{line,quantity}]});
 useEffect(()=>{if(registration&&!registrationDialog.current?.open)registrationDialog.current?.showModal();},[registration]);
 function closeRegistration(){registrationDialog.current?.close();setRegistration(null);}

 useEffect(()=>{
  if(!orderId&&listRef.current){
   listButton.current?.focus({preventScroll:true});
   listRef.current.scrollTop=listPosition.current;
  }
 },[orderId]);

 function openOrder(id:string){
  listPosition.current=listRef.current?.scrollTop??0;
  previousOrder.current=id;listStage.current=stage;
  setDetailFilter('all');setOrderId(id);
 }

 useEffect(()=>{
  if(action&&!dialog.current?.open)dialog.current?.showModal();
 },[action]);
 useEffect(()=>{
  if(scroll.current)scroll.current.scrollTop=0;
 },[stage,order?.id]);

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
 async function submit(action:Action|null, qty:number){
  if(!action||lock.current||!canWrite||!order||action.stage!==stage||action.orderId!==order.id)return;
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
    await correct(current!,stage,qty,reason.trim());
    const latest=lastHere?.entries[0];
    if(latest?.line.id===current!.id)setLast(null);
   }else{
    const entries=action.kind==='entry'?[{line:current!,quantity:qty}]:action.entries.flatMap(({line})=>{
     const live=items.find(item=>item.id===line.id);
     return live&&validPlan(live)&&left(live)>0?[{line:live,quantity:left(live)}]:[];
    });
    for(const entry of entries){
     await record(entry.line,stage,entry.quantity);
     saved.push(entry);
     setLast({kind:'correction',orderId:order.id,stage,entries:[entry]});
     if(entry.quantity>=left(entry.line))setPicked(old=>{const next=new Set(old);next.delete(selectionKey(entry.line));return next;});
    }
   }
  }catch(failure){writeError=failure instanceof Error?failure.message:String(failure);}
  try{await refresh();}catch{writeError+=(writeError?' · ':'')+'화면을 새로고침해 실적을 확인하세요.';}
  if(writeError)setStatus(`${saved.length? saved.length+'품목 등록 후 중단 · ':''}${writeError} · 현황을 확인하세요.`);
  else setStatus(action.kind==='correction'?'실적 취소를 기록했습니다.':saved.length+'품목의 생산실적을 등록했습니다.');
  lock.current=false;setBusy(false);close();
 }

 return <section className="field-work" aria-label="현장 작업지시서">
  {!order&&<>
   <div className="fw-list-heading"><strong>작업지시서 조회</strong><span>{names[stage]} 공정 · {counts.all}건</span></div>
   <div className="fw-stages" role="group" aria-label="공정 선택">
    {Object.entries(names).map(([code,label])=><button type="button" key={code} className={stage===code?'':'secondary'} aria-pressed={stage===code} onClick={()=>{listPosition.current=0;listRef.current?.scrollTo(0,0);previousOrder.current='';setStage(code);}}>{label}</button>)}
   </div>
   <div className="fw-tools">
    <input type="search" aria-label="작업지시서 검색" placeholder="번호 / 거래처 / 프로젝트 / 품명·규격" value={search} onChange={e=>onSearch(e.target.value)}/>
    <label>납기 시작 <input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
    <label>납기 종료 <input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
    <button type="button" className="secondary" onClick={()=>void refresh()}>새로고침</button>
    {!worker&&<button type="button" className="secondary" onClick={()=>{
     try{localStorage.setItem(workstationKey,stage);setStatus(names[stage]+'을 이 기기의 기본 공정으로 저장했습니다.');}
     catch{setStatus('기기 기본 공정을 저장하지 못했습니다.');}
    }}>기본 공정으로 사용</button>}
   </div>
   <div className="fw-filters" role="group" aria-label="공정 상태">
    {(Object.keys(states) as (keyof typeof states)[]).map(key=><button key={key} type="button" className={listState===key?'':'secondary'} aria-pressed={listState===key} onClick={()=>setListState(key)}>{states[key]} {counts[key]}</button>)}
   </div>
   <div className="fw-scroll fw-list" ref={listRef}>
    <table className="mes-lookup-table" aria-label="작업지시서 목록">
     <thead><tr>{['작업지시서 번호','거래처 / 프로젝트','납기일','공정 진행률','공정 상태'].map((label,i)=><th key={label} scope="col" className={'fw-list-col-'+i}>{label}</th>)}</tr></thead>
     <tbody>{rows.filter(row=>listState==='all'||row.state===listState).map(row=><tr key={row.order.id} onClick={()=>openOrder(row.order.id)}>
      <td className="fw-order-id"><button type="button" ref={previousOrder.current===row.order.id?listButton:undefined} className="fw-order-link" onClick={e=>{e.stopPropagation();openOrder(row.order.id);}}>{row.order.order_no}</button>
      </td>
      <td className="fw-customer"><strong>{row.order.customer}</strong><small>{row.order.project||'—'}</small></td>
      <td className="fw-due">{row.order.due_date||'미정'}</td>
      <td className="fw-progress"><div><strong>{row.completed}/{row.count} · {row.percent}%</strong><small>잔여 {row.pending}</small></div><progress max={100} value={row.percent} aria-label={names[stage]+' 진행률'} className={row.state}/></td>
      <td className="fw-status-cell"><span className={'fw-state '+row.state}>{states[row.state]}</span><span className="fw-chevron" aria-hidden="true">›</span></td>
     </tr>)}</tbody>
    </table>
    {!counts[listState]&&<p className="fw-empty">해당하는 작업지시서가 없습니다.</p>}
   </div>
  </>}
  {order&&<div className="fw-sheet">
   <div className="fw-sheet-head"><span><b>TK</b> 더클이엔지</span><strong>작업지시서</strong><small>{order.order_no}</small></div>
   <table className="fw-sheet-info" aria-label="작업지시서 기본정보">
    <colgroup><col style={{width:'11%'}}/><col style={{width:'50%'}}/><col style={{width:'11%'}}/><col/></colgroup>
    <tbody>
     <tr><th scope="row">거래처명</th><td><strong>{order.customer}</strong></td><th>납기일자</th><td><strong>{order.due_date||'미정'}</strong></td></tr>
     <tr><th scope="row">프로젝트</th><td colSpan={3}>{order.project||'—'}</td></tr>
     <tr><th scope="row">비고</th><td colSpan={3}>{order.order_remark||'—'}</td></tr>
     {order.special_note?.trim()&&<tr><th scope="row">특이사항</th><td colSpan={3} className="fw-note">{order.special_note.split('\n').map((line,i)=><span key={i} className={/^\s*\*{2,}/.test(line)?'fw-warning':''}>{line}{'\n'}</span>)}</td></tr>}
    </tbody>
   </table>
   <div className="fw-sheet-links"><button type="button" className="secondary" disabled={busy} onClick={()=>{setStage(listStage.current||stage);setOrderId('');}}>← 목록으로</button>
    <details><summary>상세정보 펼치기</summary><dl>
     <div><dt>거래처 담당자</dt><dd>{order.customer_contact||'—'}</dd></div><div><dt>당사 담당자</dt><dd>{order.our_contact||'—'}</dd></div>
     <div><dt>현장주소</dt><dd>{order.site_address||'—'}</dd></div><div><dt>운임부담</dt><dd>{order.freight_terms||'—'}</dd></div>
    </dl></details>
   </div>
   <div className="fw-sheet-stages" role="group" aria-label="상세 공정 선택">
    {Object.entries(names).map(([code,label])=><button key={code} type="button" className="secondary" aria-pressed={stage===code} disabled={busy} onClick={()=>setStage(code)}>{label}</button>)}
   </div>
   <div className="fw-sheet-summary"><strong>{names[stage]} 작업현황</strong><span>대상 {items.length} / <b>완료 {summary.completed}</b> / 잔여 {summary.pending}</span></div>
   {!canWrite&&<p className="fw-sheet-readonly">조회 전용 · 등록 가능 공정 {assignedStage?names[assignedStage]:'미지정'}</p>}
   <div className="fw-sheet-filter">
    <div role="group" aria-label="품목 상태">{[['all','전체'],['pending','미완료'],['done','완료']].map(([value,label])=><button key={value} type="button" className="secondary" aria-pressed={detailFilter===value} onClick={()=>setDetailFilter(value)}>{label}</button>)}</div>
    <button type="button" disabled={!targets.length||busy||!canWrite} onClick={()=>open({kind:'batch',orderId:order.id,stage,entries:targets.map(line=>({line,quantity:left(line)}))})}>선택 완료 ({targets.length})</button>
   </div>
   <div className="fw-scroll fw-sheet-scroll" ref={scroll}>
    <table aria-label="공정별 작업 품목" className="fw-sheet-items">
     <colgroup>{[6,5,18,6,24,6,7,8,5,7,8].map((width,i)=><col key={i} style={{width:width+'%'}}/>)}</colgroup>
     <thead><tr>{['선택','No.','품목명','두께','규격','단위','수량','적요','완료','잔여','실적'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
     <tbody>{shown.map(line=>{
      const ready=validPlan(line), remainingQty=left(line), doneQty=round(done(line.id,stage)), finished=isDone(line);
      const checked=picked.has(selectionKey(line))&&!finished;
      const converts=ready&&(line.order_unit!==line.production_unit||Number(line.factor)!==1);
      const hasHistory=corrections.some(row=>row.line_id===line.id&&row.stage===stage);
      return <tr key={line.id} className={checked?'fw-selected':finished?'fw-finished':''}>
       <td><label className="fw-sheet-check"><input type="checkbox" aria-label={line.line_no+'번 품목 선택'} checked={checked} disabled={busy||!canWrite||!ready||finished} onChange={()=>toggle(line)}/></label></td>
       <td>{line.line_no}</td>
       <td><span>{line.item_name}</span>{line.treatment&&<small>({line.treatment})</small>}</td>
       <td>{line.thickness||'—'}</td><td>{line.spec}</td><td>{line.order_unit}</td>
       <td>{format(Number(line.order_qty))}</td><td>{line.item_note||'—'}</td>
       <td>{format(doneQty)}{converts&&<small>{line.production_unit}</small>}</td>
       <td>{ready?format(remainingQty):'—'}{converts&&<small>{line.production_unit}</small>}</td>
       <td>{(canWrite&&(ready&&!finished||doneQty>0)||hasHistory)?<button type="button" aria-label={line.line_no+'번 실적 등록'} disabled={busy} onClick={()=>setRegistration(line)}>등록</button>:<small>{!ready?'환산 확인':finished?'완료':'—'}</small>}</td>
      </tr>;
     })}{!shown.length&&<tr><td colSpan={11}>표시할 품목이 없습니다.</td></tr>}</tbody>
    </table>
   </div>
   <footer className="fw-sheet-footer">
    <button type="button" className="secondary" disabled={!lastHere||busy||!canWrite} onClick={()=>{if(lastHere)open(lastHere);}}>↶ 마지막 등록 취소</button>
    <small>단위·수량은 수주 기준 · 완료·잔여는 생산 기준</small>
   </footer>
  </div>}
  <dialog ref={registrationDialog} className="fw-dialog" aria-labelledby="fw-register-title" onCancel={e=>{e.preventDefault();closeRegistration();}}>
   {registration&&<>
    <h3 id="fw-register-title">{registration.line_no}번 · {registration.item_name}</h3>
    <p>{registration.spec} · {names[stage]}</p>
    <p>수주 {format(Number(registration.order_qty))} {registration.order_unit}{validPlan(registration)&&<> · 계획 {format(Number(registration.order_qty)/Number(registration.factor))} {registration.production_unit} · 환산계수 {registration.factor}</>}</p>
    {canWrite&&validPlan(registration)&&left(registration)>0&&<div className="fw-tools">
     <button type="button" onClick={()=>{const qty=left(registration);closeRegistration();void submit(detailAction('entry',registration,qty),qty);}}>전체 완료</button>
     <button type="button" className="secondary" onClick={()=>{closeRegistration();open(detailAction('entry',registration,left(registration)));}}>부분 완료</button>
    </div>}
    {canWrite&&done(registration.id,stage)>0&&<button type="button" className="secondary" onClick={()=>{closeRegistration();open(detailAction('correction',registration,round(done(registration.id,stage))));}}>수정·취소</button>}
    {corrections.some(row=>row.line_id===registration.id&&row.stage===stage)&&<details><summary>실적 취소 이력</summary>{corrections.filter(row=>row.line_id===registration.id&&row.stage===stage).map(row=><p key={row.id}>{new Date(row.created_at).toLocaleString('ko-KR')} · {format(Number(row.qty))} {registration.production_unit} · {row.reason}</p>)}</details>}
    <button type="button" className="secondary" onClick={closeRegistration}>닫기</button>
   </>}
  </dialog>
  <p role="status">{status}</p>
  <dialog ref={dialog} className="fw-dialog" aria-labelledby="fw-dialog-title" onCancel={e=>{e.preventDefault();close();}}>
   <form onSubmit={event=>{event.preventDefault();void submit(action,Number(quantity));}} noValidate>
    <h3 id="fw-dialog-title">{action?.kind==='batch'?'선택 품목 완료':action?.kind==='correction'?'생산실적 취소':'생산실적 등록'}</h3>
    {action?.kind==='batch'?<p>{names[stage]} · {action.entries.length}품목 잔여 전량 등록</p>:first&&<>
     <strong>{first.line_no}번 · {first.item_name}</strong><p>{first.spec} · {names[stage]} · 잔여 {format(left(first))} {first.production_unit}</p>
     <label>{action?.kind==='correction'?'취소수량':'이번 생산수량'}<input type="number" min="0.001" step="0.001" inputMode="decimal" disabled={busy} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
     {action?.kind==='correction'?<><label>취소 사유<input value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
      {corrections.some(row=>row.line_id===first.id&&row.stage===stage)&&<details><summary>취소 이력</summary>{corrections.filter(row=>row.line_id===first.id&&row.stage===stage).map(row=><p key={row.id}>{format(Number(row.qty))} {first.production_unit} · {row.reason} · {new Date(row.created_at).toLocaleString('ko-KR')}</p>)}</details>}</>:
      <div className="fw-tools">{[1,5,10].map(n=><button key={n} type="button" className="secondary" disabled={busy} onClick={()=>setQuantity(String(round(Math.min(left(first),(Number(quantity)||0)+n))))}>+{n}</button>)}<button type="button" className="secondary" disabled={busy} onClick={()=>setQuantity(String(left(first)))}>전량</button></div>}
    </>}
    {error&&<p role="alert">{error}</p>}
    <div className="fw-tools"><button type="button" className="secondary" disabled={busy} onClick={close}>닫기</button><button type="submit" disabled={busy}>{busy?'처리 중…':action?.kind==='correction'?'취소 확인':'등록 확인'}</button></div>
   </form>
  </dialog>
 </section>;
}
