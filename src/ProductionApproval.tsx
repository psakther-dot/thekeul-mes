import React, {useEffect, useRef, useState} from 'react';
import ProductionChangePanel from './ProductionChangePanel';
import type {SupabaseClient} from '@supabase/supabase-js';

const processes = [['cut','절단'],['bend','절곡'],['weld','용접'],['plate','도금'],['paint','도장'],['form','포밍']];
const units = ['M','EA','SET'];
type Item = {code:string; name:string; spec?:string; qty:string; unit:string};
type Order = {id:string; order_no:string; revision:number; header:Record<string,string>; lines:Item[];
 mes_production_approvals:{production_order_id:string}|{production_order_id:string}[]|null;
 mes_order_delete_requests:{order_id:string}|{order_id:string}[]|null;};
type Plan = {productionUnit:string; factor:string; stages:string[]};
type Template = {product_code:string; production_unit:string; factor:number; stages:string[]};

export default function ProductionApproval({db, initialOrder, onApproved}:{
 db:SupabaseClient; initialOrder:string; onApproved:()=>Promise<void>;
}) {
 const [orders,setOrders]=useState<Order[]>([]);
 const [selected,setSelected]=useState('');
 const [templates,setTemplates]=useState<Template[]>([]);
 const [plan,setPlan]=useState<Plan[]>([]);
 const [note,setNote]=useState('');
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [loaded,setLoaded]=useState(false);
 const lock=useRef(false);
 const order=orders.find(item=>item.id===selected);
 const isApproved=(item:Order)=>Array.isArray(item.mes_production_approvals)
   ? item.mes_production_approvals.length>0 : !!item.mes_production_approvals;
 const isDeleted=(item:Order)=>Array.isArray(item.mes_order_delete_requests)
   ? item.mes_order_delete_requests.length>0 : !!item.mes_order_delete_requests;

 useEffect(()=>{
  let active=true;
  setLoaded(false);setMessage('보관함 조회 중…');
  const saved=db.from('mes_sales_orders')
   .select('id,order_no,revision,header,lines,mes_production_approvals(production_order_id),mes_order_delete_requests(order_id)')
   .order('updated_at',{ascending:false}).limit(100);
  const requested=initialOrder ? db.from('mes_sales_orders')
   .select('id,order_no,revision,header,lines,mes_production_approvals(production_order_id),mes_order_delete_requests(order_id)')
   .eq('order_no',initialOrder).maybeSingle() : Promise.resolve({data:null,error:null});
  void Promise.all([saved,db.from('mes_production_templates').select('*'),requested]).then(([list,presets,one])=>{
   if(!active)return;
   const error=list.error??presets.error??one.error;
   if(error){setMessage('보관함 조회 실패: '+error.message);return;}
   const rows=(list.data??[]) as Order[];
   if(one.data&&!rows.some(item=>item.id===one.data?.id))rows.unshift(one.data as Order);
   setOrders(rows);setTemplates(presets.data??[]);
   const chosen=rows.find(item=>item.order_no===initialOrder);
   const available=chosen&&!isApproved(chosen)&&!isDeleted(chosen)?chosen:undefined;
   setSelected(available?.id??'');
   setPlan(available?defaultPlan(available,presets.data??[]):[]);
   setNote(available?.header.special??'');
   setLoaded(true);setMessage('');
  });
  return()=>{active=false;};
 },[db,initialOrder]);

 function defaultPlan(item:Order,presets:Template[]):Plan[]{
  return item.lines.map(line=>{
   const template=presets.find(preset=>preset.product_code===line.code);
   const unit=(line.unit??'').trim().toUpperCase();
   const productionUnit=template?.production_unit??(units.includes(unit)?unit:'');
   return {productionUnit,factor:productionUnit===unit?'1':template?String(template.factor):'',stages:[...(template?.stages??[])]};
  });
 }
 function choose(id:string){
  const item=orders.find(row=>row.id===id);
  setSelected(id);setNote(item?.header.special??'');setPlan(item?defaultPlan(item,templates):[]);setMessage('');
 }
 function change(index:number,updates:Partial<Plan>){
  setPlan(previous=>previous.map((item,i)=>i===index?{...item,...updates}:item));
 }
 async function approve(){
  if(!order||lock.current||!plan.length||isApproved(order)||isDeleted(order))return;
  if(plan.some(item=>!item.stages.length||!units.includes(item.productionUnit)||!Number.isFinite(Number(item.factor))||Number(item.factor)<=0)){
   setMessage('모든 품목의 공정, 생산 단위, 환산계수를 확인하세요.');return;
  }
  if(!window.confirm(order.order_no+'을 최종 생산 승인할까요? 승인 후 현장에서 작업지시를 볼 수 있습니다.'))return;
  lock.current=true;setBusy(true);setMessage('승인 중…');
  try {
   const {data,error}=await db.rpc('approve_mes_sales_production',{p_order_id:order.id,p_revision:order.revision,p_note:note,p_plan:plan});
   if(error)throw error;
   setOrders(previous=>previous.map(item=>item.id===order.id?{...item,mes_production_approvals:{production_order_id:data}}:item));
   setSelected('');setPlan([]);setNote('');
   setMessage(order.order_no+' 생산 승인 완료');
   await onApproved();
  } catch(error) {
   setMessage('승인 결과 확인 필요: '+String((error as {message?:string})?.message??error));
  } finally {lock.current=false;setBusy(false);}
 }

 return <section className="sales-order">
  <h2>생산 승인 관리</h2>
  <p>주문서 보관함에서 저장된 주문을 불러오세요. 최종 승인하기 전에는 현장에 표시되지 않습니다.</p>
  <fieldset disabled={!loaded||busy}>
   <label>미승인 주문서 <select value={selected} onChange={e=>choose(e.target.value)}>
    <option value="">주문서 선택</option>
    {orders.filter(item=>!isApproved(item)&&!isDeleted(item)).map(item=>
     <option key={item.id} value={item.id}>{item.order_no} · {item.header.customer}</option>)}
   </select></label>
   {order&&<>
    <p>{order.order_no} · 개정 {order.revision} · {order.lines.length}개 품목</p>
    <label>현장 공통 작업 지시 <textarea maxLength={4000} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="so-scroll"><table><thead><tr><th>품목 / 규격</th><th>수주수량</th><th>생산 단위</th><th>환산계수 (수주 ÷ 생산)</th><th>계획 생산수량</th><th>필요 공정</th></tr></thead><tbody>
    {order.lines.map((line,i)=>{
     const item=plan[i];
     if(!item)return null;
     const orderUnit=(line.unit??'').trim().toUpperCase();
     const quantity=Number(line.qty)/Number(item.factor);
     return <tr key={i}><td>{line.name} {line.spec}</td><td>{line.qty} {orderUnit}</td>
      <td><select aria-label={(i+1)+'행 생산 단위'} value={item.productionUnit} onChange={e=>change(i,{productionUnit:e.target.value,factor:e.target.value===orderUnit?'1':''})}>
       <option value="">선택</option>{units.map(unit=><option key={unit}>{unit}</option>)}</select></td>
      <td><input aria-label={(i+1)+'행 환산계수'} type="number" min="0" step="any" value={item.factor} disabled={item.productionUnit===orderUnit} onChange={e=>change(i,{factor:e.target.value})}/></td>
      <td>{item.factor&&Number.isFinite(quantity)?quantity.toLocaleString('ko-KR')+' '+item.productionUnit:'입력 필요'}</td>
      <td>{processes.map(([code,label])=><label key={code}><input type="checkbox" checked={item.stages.includes(code)}
       onChange={e=>change(i,{stages:processes.map(([stage])=>stage).filter(stage=>stage===code?e.target.checked:item.stages.includes(stage))})}/>{label} </label>)}</td>
     </tr>;
    })}
    </tbody></table></div>
    <button type="button" onClick={()=>void approve()}>최종 생산 승인</button>
   </>}
  </fieldset>
  <p role="status">{message}</p>
  <ProductionChangePanel db={db} onApproved={onApproved} orders={orders.flatMap(item=>{
   const approval=Array.isArray(item.mes_production_approvals)?item.mes_production_approvals[0]:item.mes_production_approvals;
   return approval?[{id:approval.production_order_id,number:item.order_no}]:[];
  })}/>
 </section>;
}
