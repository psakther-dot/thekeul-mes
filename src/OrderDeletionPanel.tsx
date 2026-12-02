import React, {useEffect, useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

export type Deletion = {order_id:string; slip_no:string; confirmed_at:string|null};

export default function OrderDeletionPanel({db, role, orderId, revision, slip, state, onChange, disabled}: {
 db: SupabaseClient; role:string; orderId:string; revision:number; slip?:string;
 state:Deletion|null; onChange:(state:Deletion|null)=>void; disabled:boolean;
}) {
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 const [checked,setChecked]=useState(false);
 const [confirmedSlip,setConfirmedSlip]=useState('');
 useEffect(()=>{
  let active=true;
  void db.from('mes_order_delete_requests').select('order_id,slip_no,confirmed_at')
   .eq('order_id',orderId).maybeSingle().then(({data,error})=>{
    if(!active)return;
    if(error){setNotice('삭제 상태 조회 실패: '+error.message);return;}
    onChange(data);
   });
  return()=>{active=false;};
 },[db,orderId,onChange]);

 async function change(confirmDeletion:boolean) {
  if(busy||disabled)return;
  if(confirmDeletion&&(role!=='admin'||!checked||confirmedSlip.trim()!==state?.slip_no))return;
  setBusy(true);setNotice('');
  try {
   const {data,error}=await (confirmDeletion
    ? db.rpc('confirm_mes_order_deletion',{p_order_id:orderId,p_revision:revision,p_slip_no:confirmedSlip.trim()})
    : db.rpc('request_mes_order_deletion',{p_order_id:orderId,p_revision:revision}));
   if(error)throw error;
   onChange(Array.isArray(data)?data[0]:data);
  } catch(error) {
   setNotice('삭제 처리 결과 확인 필요: '+(error instanceof Error?error.message:String((error as {message?:string})?.message??error)));
  } finally {setBusy(false);}
 }

 return <div className="so-tx">
  {state?.confirmed_at ? <strong>삭제 완료 · 전표 {state.slip_no}</strong> : state ? <>
   <strong>이카운트 삭제 대기 · 전표 {state.slip_no}</strong>
   {role==='admin'&&<>
    <label>삭제 이력에서 확인한 전표번호 <input value={confirmedSlip} onChange={e=>setConfirmedSlip(e.target.value)}/></label>
    <label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> 이카운트 삭제 이력에서 이 전표의 삭제를 확인했습니다.</label>
    <button type="button" disabled={disabled||busy||!checked||confirmedSlip.trim()!==state.slip_no}
     onClick={()=>void change(true)}>삭제 확인</button>
   </>}
  </> : (slip||role==='sales')&&<button type="button" disabled={disabled||busy}
    onClick={()=>void change(false)}>{slip?'삭제 요청 · '+slip:'이카운트 삭제 요청'}</button>}
  {notice&&<span role="status">{notice}</span>}
 </div>;
}
