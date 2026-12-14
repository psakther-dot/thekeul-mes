import React,{useEffect,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './unissuedOrders.css';

// 발주서 조회 위쪽: 작업지시 전 발주서(주문서 입력으로 등록된 것). 선택해서 '작업대기로' 보내면 작업대기 메뉴에서 공정 지정·작업지시.
// DB: supabase/migrations/20261206170000_work_queue_send.sql (list_mes_unissued_orders / send_mes_orders_to_queue). 단가 없음.

type Row={id:string;order_no:string;customer:string;project:string;po:string;order_date:string;due:string;line_count:number;items:{name:string|null;spec:string|null}[];queued_at:string|null};
type Filter={no:string;customer:string;project:string;item:string;from:string;to:string};

const shortDate=(date?:string|null)=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(date||'');if(!m)return date||'미정';return `${m[2]}-${m[3]}(${'일월화수목금토'[new Date(Number(m[1]),Number(m[2])-1,Number(m[3])).getDay()]})`;};
const has=(v:string|null|undefined,q:string)=>String(v||'').toLowerCase().includes(q.trim().toLowerCase());

// isAdmin: 관리자는 작업대기 중인 발주서도 골라서 삭제할 수 있다(admin_delete_mes_orders)
export default function UnissuedOrders({db,filter,reloadKey,onOpenQueue,isAdmin=false}:{db:SupabaseClient;filter:Filter;reloadKey:number;onOpenQueue:()=>void;isAdmin?:boolean}){
 const [rows,setRows]=useState<Row[]>([]);
 const [chosen,setChosen]=useState<Record<string,boolean>>({});
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [sent,setSent]=useState(false);
 const lock=useRef(false);

 async function load(){
  const {data,error}=await db.rpc('list_mes_unissued_orders');
  if(error){setMessage('작업지시 전 발주서를 불러오지 못했습니다: '+error.message);return;}
  const list=(data as Row[])||[];
  setRows(list);
  setChosen(old=>Object.fromEntries(list.filter(r=>old[r.id]&&(isAdmin||!r.queued_at)).map(r=>[r.id,true])));
 }
 useEffect(()=>{void load();},[reloadKey]);

 const visible=rows.filter(r=>has(r.order_no,filter.no)&&has(r.customer,filter.customer)&&has(r.project,filter.project)
  &&(!filter.from||!!r.due&&r.due>=filter.from)&&(!filter.to||!!r.due&&r.due<=filter.to)
  &&(!filter.item.trim()||r.items.some(i=>has((i.name||'')+' '+(i.spec||''),filter.item))));
 const choosable=visible.filter(r=>isAdmin||!r.queued_at);
 const pickedAll=choosable.filter(r=>chosen[r.id]);
 const picked=pickedAll.filter(r=>!r.queued_at);  // 작업대기로 보낼 것(이미 작업대기 중인 것 제외)

 async function send(){
  if(lock.current||!picked.length)return;
  if(!window.confirm(`선택한 발주서 ${picked.length}건을 작업대기로 보냅니다.\n\n${picked.map(r=>'- '+r.order_no+' '+r.customer).join('\n')}\n\n작업대기 메뉴에서 품목별 공정을 지정한 뒤 작업지시하면 작업지시서로 넘어갑니다. 계속할까요?`))return;
  lock.current=true;setBusy(true);setMessage('');setSent(false);
  try{
   const {data,error}=await db.rpc('send_mes_orders_to_queue',{p_order_ids:picked.map(r=>r.id)});
   if(error)throw new Error(error.message);
   const res=data as {done:string[];failed:{order_no:string;reason:string}[]};
   setMessage((res.done.length?`작업대기로 보냄 ${res.done.length}건: ${res.done.join(', ')}.`:'')+(res.failed.length?` 보내지 못한 발주서: ${res.failed.map(f=>f.order_no+'('+f.reason+')').join(', ')}`:''));
   setSent(res.done.length>0);
   setChosen({});
   await load();
  }catch(e:any){setMessage('작업대기로 보내기 실패: '+(e?.message||e));}
  finally{lock.current=false;setBusy(false);}
 }
 // 관리자: 고른 발주서(주문서 원본)를 통째로 삭제
 async function remove(){
  if(lock.current||!isAdmin||!pickedAll.length)return;
  if(!window.confirm(`선택한 발주서 ${pickedAll.length}건을 삭제합니다.\n\n${pickedAll.map(r=>'- '+r.order_no+' '+r.customer).join('\n')}\n\n- 주문서 원본·작업대기·공정 지정 기록까지 모두 지워지고 되돌릴 수 없습니다.\n- 이카운트에 들어간 주문은 이카운트에서 따로 지워야 합니다.\n\n계속할까요?`))return;
  lock.current=true;setBusy(true);setMessage('');setSent(false);
  try{
   const {data,error}=await db.rpc('admin_delete_mes_orders',{p_sales_ids:pickedAll.map(r=>r.id),p_order_ids:[]});
   if(error)throw new Error(error.message);
   const res=data as {done:string[];failed:{order_no:string;reason:string}[]};
   setMessage((res.done.length?`삭제 ${res.done.length}건: ${res.done.join(', ')}.`:'')+(res.failed.length?` 삭제하지 못한 발주서: ${res.failed.map(f=>f.order_no+'('+f.reason+')').join(', ')}`:''));
   setSent(res.done.length>0);
   setChosen({});
   await load();
  }catch(e:any){setMessage('삭제 실패: '+(e?.message||e));}
  finally{lock.current=false;setBusy(false);}
 }

 if(!rows.length&&!message)return null;
 return <div className="mes-unissued" aria-label="작업지시 전 발주서">
  <div className="mes-unissued-head">
   <strong>작업지시 전 발주서 <span>{visible.length}건</span></strong>
   <small>선택해서 작업대기로 보내면 작업대기 메뉴에서 수량·규격을 확인하고 작업지시합니다.</small>
  </div>
  <div className="shipment-bulk mes-unissued-bulk">
   <label><input type="checkbox" checked={choosable.length>0&&pickedAll.length===choosable.length} disabled={busy||!choosable.length} onChange={e=>setChosen(old=>({...old,...Object.fromEntries(choosable.map(r=>[r.id,e.target.checked]))}))}/> 전체 선택 ({pickedAll.length}/{choosable.length})</label>
   <button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!picked.length} onClick={()=>void send()}>{busy?'처리 중…':`선택 ${picked.length}건 작업대기로`}</button>
   {isAdmin&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-admin-delete" disabled={busy||!pickedAll.length} title="관리자: 고른 발주서를 통째로 삭제합니다" onClick={()=>void remove()}>선택 {pickedAll.length}건 삭제</button>}
   <button type="button" className="secondary mes-unissued-open" onClick={onOpenQueue}>작업대기 보기</button>
  </div>
  {message&&<p role="status" className={'mes-unissued-msg'+(sent?' is-ok':'')}>{message}</p>}
  {visible.length>0&&<div className="mes-lookup-scroll"><table className="mes-lookup-table">
   <colgroup><col style={{width:'62px'}}/><col style={{width:'108px'}}/><col style={{width:'96px'}}/><col style={{width:'180px'}}/><col style={{width:'35%'}}/><col style={{width:'80px'}}/><col/></colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>발주번호</th><th>상태</th><th>거래처명</th><th>프로젝트명</th><th>납기일자</th><th>품목명(요약)</th></tr></thead>
   <tbody>{visible.map((r,index)=>{const can=isAdmin||!r.queued_at;const on=can&&!!chosen[r.id];const first=r.items[0];return <tr key={r.id} className={'mes-lookup-row'+(on?' is-selected':'')}>
    <td><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${index+1}번 ${r.order_no} 발주서 ${on?'선택 해제':'선택'}`} title={can?`${index+1}번 발주서 선택`:'이미 작업대기에 있습니다'} disabled={busy||!can} onClick={()=>setChosen(old=>({...old,[r.id]:!old[r.id]}))}>{index+1}</button></td>
    <td><strong className="mes-unissued-no">{r.order_no}</strong>{r.po&&<small className="mes-unissued-po">{r.po}</small>}</td>
    <td><span className={'mes-unissued-state'+(r.queued_at?' is-queued':'')}>{r.queued_at?'작업대기 중':'작업지시 전'}</span></td>
    <td className="mes-lookup-customer">{r.customer||'거래처 미등록'}</td><td>{r.project||'—'}</td>
    <td className="mes-lookup-nowrap mes-lookup-due" title={r.due||''}>{shortDate(r.due)}</td>
    <td className="mes-lookup-summary" title={r.items.map(i=>(i.name||'')+' '+(i.spec||'')).join(' / ')}>{first?`${first.name||''}${first.spec?' ['+first.spec+']':''}${r.line_count>1?' 외 '+(r.line_count-1)+'건':''}`:'등록 품목 없음'}</td>
   </tr>;})}</tbody>
  </table></div>}
 </div>;
}
