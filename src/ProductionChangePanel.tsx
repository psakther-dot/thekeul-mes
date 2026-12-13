import React,{useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useProcesses,getProcesses,choosableProcesses} from './processes';

// 공정 목록은 공정 마스터(DB)에서
const nameOf=(code:string)=>getProcesses().find(p=>p.code===code)?.name??code;
type Line={id:string;line_no:number;item_name:string;order_qty:number;order_unit:string;spec:string;line_stages:{stage:string;sort_order:number}[]};
type Plan={quantity:number;spec:string;stages:string[]};
type Change={id:string;line_id:string;before_plan:Plan;after_plan:Plan;reason:string;approved_at:string|null;cancelled_at:string|null};
type WorkOrder={id:string;number:string};

const describe=(plan:Plan)=>[plan.quantity,plan.spec||'규격 미입력',plan.stages.map(nameOf).join(' · ')].join(' / ');

export default function ProductionChangePanel({db,orders,onApproved}:{
 db:SupabaseClient;orders:WorkOrder[];onApproved:()=>Promise<void>;
}){
 const allProcesses=useProcesses();
 const [order,setOrder]=useState('');
 const [lines,setLines]=useState<Line[]>([]);
 const [changes,setChanges]=useState<Change[]>([]);
 const [lineId,setLineId]=useState('');
 const [quantity,setQuantity]=useState('');
 const [spec,setSpec]=useState('');
 const [stages,setStages]=useState<string[]>([]);
 const [reason,setReason]=useState('');
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 const [version,refresh]=useState(0);
 const current=lines.find(line=>line.id===lineId);

 useEffect(()=>{
  if(!order)return;
  let active=true;
  async function read(){
   const items=await db.from('order_lines').select('id,line_no,item_name,order_qty,order_unit,spec,line_stages(stage,sort_order)').eq('order_id',order).order('line_no');
   if(!active)return;
   if(items.error){setNotice(items.error.message);return;}
   const rows=(items.data??[]) as Line[];
   setLines(rows);
   if(!rows.length)return;
   const audit=await db.from('mes_production_changes').select('id,line_id,before_plan,after_plan,reason,approved_at,cancelled_at')
    .in('line_id',rows.map(row=>row.id)).order('requested_at',{ascending:false});
   if(!active)return;
   if(audit.error){setNotice(audit.error.message);return;}
   setChanges((audit.data??[]) as Change[]);
  }
  void read();
  return()=>{active=false;};
 },[db,order,version]);

 function chooseLine(id:string){
  const line=lines.find(item=>item.id===id);
  setLineId(id);setQuantity(line?String(line.order_qty):'');setSpec(line?.spec??'');
  setStages(line?[...line.line_stages].sort((a,b)=>a.sort_order-b.sort_order).map(item=>item.stage):[]);
  setReason('');setNotice('');
 }

 async function submit(request?:Change, cancel=false){
  if(busy)return;
  if(!request&&(!current||!reason.trim()||!stages.length||!Number.isFinite(Number(quantity))||Number(quantity)<=0))return;
  if(request&&!window.confirm(cancel?'이 변경 요청을 취소할까요?':'이 변경을 승인해 현장 작업지시에 적용할까요?'))return;
  setBusy(true);setNotice('');
  try{
   const result=request
    ? await db.rpc(cancel?'cancel_mes_production_change':'approve_mes_production_change',{p_request_id:request.id})
    : await db.rpc('request_mes_production_change',{p_line_id:lineId,p_quantity:quantity,p_spec:spec,p_stages:stages,p_reason:reason});
   if(result.error)throw result.error;
   if(cancel&&result.data!==true)throw Error('요청 상태를 다시 확인하세요.');
   chooseLine('');refresh(value=>value+1);
   setNotice(cancel?'변경 요청 취소 완료':request?'변경 승인 완료':'변경 요청 저장 완료');
   if(request&&!cancel)await onApproved();
  }catch(error){
   setNotice('처리 실패: '+String((error as {message?:string})?.message??error));
  }finally{setBusy(false);}
 }

 return <section className="sales-order">
  <h3>승인 후 변경 관리</h3>
  <fieldset disabled={busy}>
   <label>승인된 주문서 <select value={order} onChange={e=>{setLines([]);setChanges([]);chooseLine('');setOrder(e.target.value);}}>
    <option value="">주문서 선택</option>{orders.map(item=><option key={item.id} value={item.id}>{item.number}</option>)}
   </select></label>
   {order&&<label>품목 <select value={lineId} onChange={e=>chooseLine(e.target.value)}>
    <option value="">품목 선택</option>{lines.map(line=><option key={line.id} value={line.id}>{line.line_no}. {line.item_name}</option>)}
   </select></label>}
   {current&&<>
    <label>수주수량 ({current.order_unit}) <input type="number" min="0" step="any" value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
    <label>규격 <input maxLength={500} value={spec} onChange={e=>setSpec(e.target.value)}/></label>
    <div>{choosableProcesses(allProcesses).map(({code,name:label})=><label key={code}><input type="checkbox" checked={stages.includes(code)}
     onChange={e=>setStages(previous=>e.target.checked?[...previous,code]:previous.filter(stage=>stage!==code))}/>{label} </label>)}</div>
    <label>변경 사유 <textarea maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <button type="button" disabled={!reason.trim()||!stages.length||!Number.isFinite(Number(quantity))||Number(quantity)<=0}
     onClick={()=>void submit()}>변경 요청 저장</button>
   </>}
   {changes.map(change=><article key={change.id}>
    <strong>{lines.find(line=>line.id===change.line_id)?.item_name} · {change.cancelled_at?'변경 요청 취소':change.approved_at?'변경 승인 완료':'변경 승인 대기'}</strong>
    <p>{describe(change.before_plan)} → {describe(change.after_plan)}</p><p>{change.reason}</p>
    {!change.approved_at&&!change.cancelled_at&&<><button type="button" onClick={()=>void submit(change)}>변경 승인</button><button type="button" onClick={()=>void submit(change,true)}>요청 취소</button></>}
   </article>)}
  </fieldset>
  <p role="status">{notice}</p>
 </section>;
}
