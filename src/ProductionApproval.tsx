import React, {useEffect, useRef, useState} from 'react';
import './productionApproval.css';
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
 const [tab,setTab]=useState<'plan'|'change'>('plan');
 const [checked,setChecked]=useState<number[]>([]);
 const [batch,setBatch]=useState<string[]>([]);
 const lock=useRef(false);
 const order=orders.find(item=>item.id===selected);
 const isApproved=(item:Order)=>Array.isArray(item.mes_production_approvals)
   ? item.mes_production_approvals.length>0 : !!item.mes_production_approvals;
 const isDeleted=(item:Order)=>Array.isArray(item.mes_order_delete_requests)
   ? item.mes_order_delete_requests.length>0 : !!item.mes_order_delete_requests;

 useEffect(()=>{
  let active=true;
  setChecked([]);setBatch([]);setTab('plan');setLoaded(false);setMessage('보관함 조회 중…');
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
  setChecked([]);setBatch([]);setSelected(id);setNote(item?.header.special??'');setPlan(item?defaultPlan(item,templates):[]);setMessage('');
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
   setSelected('');setPlan([]);setNote('');setChecked([]);setBatch([]);
   setMessage(order.order_no+' 생산 승인 완료');
   await onApproved();
  } catch(error) {
   setMessage('승인 결과 확인 필요: '+String((error as {message?:string})?.message??error));
  } finally {lock.current=false;setBusy(false);}
 }

 const pending=orders.filter(item=>!isApproved(item)&&!isDeleted(item));
 const validCount=plan.filter(item=>item.stages.length&&units.includes(item.productionUnit)&&Number.isFinite(Number(item.factor))&&Number(item.factor)>0).length;
 return <div className="pa-page">
  <div className="pa-tabs" role="group" aria-label="생산 승인 메뉴">
   <button type="button" aria-pressed={tab==='plan'} onClick={()=>setTab('plan')}>품목별 공정 지정</button>
   <button type="button" disabled={busy} aria-pressed={tab==='change'} onClick={()=>setTab('change')}>승인 후 변경 관리</button>
  </div>
  {tab==='plan'&&<fieldset className="pa-fieldset" disabled={!loaded||busy}>
   <div className="pa-card pa-order">
    <label>미승인 주문서 ({pending.length}건)<select value={selected} onChange={e=>choose(e.target.value)}>
     <option value="">주문서 선택</option>{pending.map(item=><option key={item.id} value={item.id}>{item.order_no} · {item.header.customer}</option>)}
    </select></label>
    {order&&<div className="pa-meta">
     {[['주문번호',order.order_no],['거래처',order.header.customer],['프로젝트',order.header.project],['납기일',order.header.due],['개정',String(order.revision)],['상태','승인 대기']].map(([label,value])=><div key={label}><small>{label}</small><strong>{value||'—'}</strong></div>)}
    </div>}
   </div>
   {order?<><div className="pa-card pa-note"><label>현장 공통 작업지시<textarea rows={3} maxLength={4000} value={note} onChange={e=>setNote(e.target.value)} placeholder="조인트홀 기준, 용접 규격, 후처리 특이사항 등"/></label></div>
    <div className="pa-card pa-items">
     <div className="pa-toolbar"><strong>품목별 공정 지정 <small>총 {order.lines.length}건</small></strong><span>선택 {checked.length}건</span></div>
     <div className="pa-batch"><span>일괄 공정 설정</span>{processes.map(([code,label])=><label key={code}><input type="checkbox" checked={batch.includes(code)} onChange={e=>setBatch(old=>e.target.checked?[...old,code]:old.filter(v=>v!==code))}/>{label}</label>)}<button type="button" className="secondary" disabled={!checked.length||!batch.length} onClick={()=>setPlan(old=>old.map((item,i)=>checked.includes(i)?{...item,stages:processes.map(([code])=>code).filter(code=>batch.includes(code))}:item))}>선택 품목에 적용</button></div>
     <div className="pa-scroll"><table><thead><tr><th><input aria-label="전체 품목 선택" type="checkbox" checked={!!plan.length&&checked.length===plan.length} onChange={e=>setChecked(e.target.checked?plan.map((_,i)=>i):[])}/></th><th>No.</th><th>품목 / 규격</th><th>수주수량</th><th>생산 단위</th><th>환산계수</th><th>계획 생산수량</th>{processes.map(([code,label])=><th key={code}>{label}</th>)}</tr></thead><tbody>
     {order.lines.map((line,i)=>{
      const item=plan[i];if(!item)return null;
      const orderUnit=(line.unit??'').trim().toUpperCase();
      const quantity=Number(line.qty)/Number(item.factor);
      return <tr key={i} className={checked.includes(i)?'pa-selected':''}>
       <td><input aria-label={`${i+1}행 선택`} type="checkbox" checked={checked.includes(i)} onChange={e=>setChecked(old=>e.target.checked?[...old,i]:old.filter(v=>v!==i))}/></td><td>{i+1}</td>
       <td className="pa-product"><strong>{line.name}</strong><small>{line.spec||line.code}</small></td><td>{line.qty} {orderUnit}</td>
       <td><select aria-label={(i+1)+'행 생산 단위'} value={item.productionUnit} onChange={e=>change(i,{productionUnit:e.target.value,factor:e.target.value===orderUnit?'1':''})}><option value="">선택</option>{units.map(unit=><option key={unit}>{unit}</option>)}</select></td>
       <td><input aria-label={(i+1)+'행 환산계수'} type="number" min="0" step="any" value={item.factor} disabled={item.productionUnit===orderUnit} onChange={e=>change(i,{factor:e.target.value})}/></td>
       <td>{item.factor&&Number(item.factor)>0&&Number.isFinite(quantity)?quantity.toLocaleString('ko-KR')+' '+item.productionUnit:'입력 필요'}</td>
       {processes.map(([code,label])=><td key={code}><input aria-label={`${i+1}행 ${label}`} type="checkbox" checked={item.stages.includes(code)} onChange={e=>change(i,{stages:processes.map(([stage])=>stage).filter(stage=>stage===code?e.target.checked:item.stages.includes(stage))})}/></td>)}
      </tr>;
     })}
     </tbody></table></div>
     <div className="pa-summary">공정 및 단위 설정 완료 {validCount} / {plan.length} 품목 · 환산계수 = 수주수량 ÷ 생산수량</div>
    </div>
    <div className="pa-actions"><span>최종 승인 전에는 현장에 표시되지 않습니다.</span><button type="button" disabled={!plan.length||validCount!==plan.length} onClick={()=>void approve()}>{busy?'승인 중…':'최종 생산 승인'}</button></div>
   </>:<div className="pa-empty">미승인 주문서를 선택하면 품목별 공정을 지정할 수 있습니다.</div>}
  </fieldset>}
  {message&&<p className="pa-message" role="status">{message}</p>}
  {tab==='change'&&<ProductionChangePanel db={db} onApproved={onApproved} orders={orders.flatMap(item=>{
   const approval=Array.isArray(item.mes_production_approvals)?item.mes_production_approvals[0]:item.mes_production_approvals;
   return approval?[{id:approval.production_order_id,number:item.order_no}]:[];
  })}/>}
 </div>;
}
