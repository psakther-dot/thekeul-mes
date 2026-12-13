import React, {useEffect, useRef, useState} from 'react';
import './productionApproval.css';
import ProductionChangePanel from './ProductionChangePanel';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useProcesses,getProcesses,choosableProcesses} from './processes';

// 공정 목록은 공정 마스터(DB)에서(사용 중이고 하위공정이 아닌 것). 외주(도금·도장)는 '후처리' 묶음 머리로 표시
const units = ['M','EA','SET'];
type Item = {code:string; name:string; spec?:string; qty:string; unit:string; note?:string};
type Approval = {production_order_id:string; approved_by?:string; approved_at?:string; work_note?:string; line_plan?:Plan[]};
type Order = {id:string; order_no:string; revision:number; updated_at:string; header:Record<string,string>; lines:Item[];
 mes_production_approvals:Approval|Approval[]|null;
 mes_order_delete_requests:{order_id:string}|{order_id:string}[]|null;};
type Plan = {productionUnit:string; factor:string; stages:string[]};
type Template = {product_code:string; production_unit:string; factor:number; stages:string[]};

const approvalFor=(item:Order)=>Array.isArray(item.mes_production_approvals)?item.mes_production_approvals[0]:item.mes_production_approvals;
const orderQuery='id,order_no,revision,updated_at,header,lines,mes_production_approvals(production_order_id,approved_by,approved_at,work_note,line_plan),mes_order_delete_requests(order_id)';
const dateTime=(value?:string)=>value?new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'—';
const withStage=(item:Plan,code:string,enabled:boolean)=>getProcesses().map(p=>p.code).filter(stage=>stage===code?enabled:item.stages.includes(stage));

export default function ProductionApproval({db, initialOrder, userId, userName, onApproved}:{
 db:SupabaseClient; initialOrder:string; userId:string; userName:string; onApproved:()=>Promise<void>;
}) {
 const processes=choosableProcesses(useProcesses()).map(p=>[p.code,p.name,p.kind] as [string,string,string]);
 const [orders,setOrders]=useState<Order[]>([]);
 const [selected,setSelected]=useState('');
 const [templates,setTemplates]=useState<Template[]>([]);
 const [plan,setPlan]=useState<Plan[]>([]);
 const [note,setNote]=useState('');
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [loaded,setLoaded]=useState(false);
 const [checked,setChecked]=useState<number[]>([]);
 const [batch,setBatch]=useState<string[]>([]);
 const [view,setView]=useState<'plan'|'changes'>('plan');
 const archive=useRef<HTMLSelectElement>(null);
 const selectAll=useRef<HTMLInputElement>(null);
 const allChecked=plan.length>0&&checked.length===plan.length;
 useEffect(()=>{if(selectAll.current)selectAll.current.indeterminate=checked.length>0&&!allChecked;},[allChecked,checked.length,view]);
 const lock=useRef(false);
 const order=orders.find(item=>item.id===selected);
 const approval=order&&approvalFor(order);
 const isDeleted=(item:Order)=>Array.isArray(item.mes_order_delete_requests)
   ? item.mes_order_delete_requests.length>0 : !!item.mes_order_delete_requests;

 useEffect(()=>{
  let active=true;
  setChecked([]);setBatch([]);setView('plan');setLoaded(false);setMessage('보관함 조회 중…');
  const saved=db.from('mes_sales_orders')
   .select(orderQuery)
   .order('updated_at',{ascending:false}).limit(100);
  const requested=initialOrder ? db.from('mes_sales_orders')
   .select(orderQuery)
   .eq('order_no',initialOrder).maybeSingle() : Promise.resolve({data:null,error:null});
  void Promise.all([saved,db.from('mes_production_templates').select('*'),requested]).then(([list,presets,one])=>{
   if(!active)return;
   const error=list.error??presets.error??one.error;
   if(error){setMessage('보관함 조회 실패: '+error.message);return;}
   const rows=(list.data??[]) as Order[];
   if(one.data&&!rows.some(item=>item.id===one.data?.id))rows.unshift(one.data as Order);
   setOrders(rows);setTemplates(presets.data??[]);
   const chosen=rows.find(item=>item.order_no===initialOrder);
   openOrder(chosen&&!isDeleted(chosen)?chosen:undefined,presets.data??[]);
   setLoaded(true);
  }).catch(()=>{if(active)setMessage('보관함을 불러오지 못했습니다.');});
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
 function draftKey(item:Order){
  return ['mes-production-draft',userId,item.id,item.revision].join(':');
 }
 function openOrder(item:Order|undefined,presets:Template[]){
  const record=item&&approvalFor(item);
  setSelected(item?.id??'');setChecked([]);setBatch([]);setMessage('');
  setPlan(item?(record?(record.line_plan??[]):defaultPlan(item,presets)):[]);
  setNote(record?.work_note??item?.header.special??'');
  if(!item||record)return;
  try {
   const raw=localStorage.getItem(draftKey(item));
   if(!raw)return;
   const saved=JSON.parse(raw);
   if(typeof saved.note!=='string'||!Array.isArray(saved.plan)||saved.plan.length!==item.lines.length||
      !saved.plan.every((row:Plan)=>row&&typeof row.productionUnit==='string'&&typeof row.factor==='string'&&Array.isArray(row.stages)))return;
   setPlan(saved.plan);setNote(saved.note);setMessage('이 브라우저의 임시저장 내용을 불러왔습니다.');
  } catch {setMessage('임시저장 내용을 불러오지 못했습니다.');}
 }
 function saveDraft(){
  if(!order||approval)return;
  try {
   localStorage.setItem(draftKey(order),JSON.stringify({plan,note}));
   setMessage('이 브라우저에 임시저장했습니다.');
  } catch {setMessage('브라우저에 임시저장하지 못했습니다.');}
 }
 function applyBatch(){
  const stages=processes.map(([code])=>code).filter(code=>batch.includes(code));
  setPlan(previous=>previous.map((item,i)=>checked.includes(i)?{...item,stages}:item));
 }
 function change(index:number,updates:Partial<Plan>){
  setPlan(previous=>previous.map((item,i)=>i===index?{...item,...updates}:item));
 }
 async function approve(){
  if(!order||lock.current||!plan.length||approval||isDeleted(order))return;
  if(plan.some(item=>!item.stages.length||!units.includes(item.productionUnit)||!Number.isFinite(Number(item.factor))||Number(item.factor)<=0)){
   setMessage('모든 품목의 공정, 생산 단위, 환산계수를 확인하세요.');return;
  }
  if(!window.confirm(order.order_no+'을 최종 생산 승인할까요? 승인 후 현장에서 작업지시를 볼 수 있습니다.'))return;
  lock.current=true;setBusy(true);setMessage('승인 중…');
  try {
   const {data,error}=await db.rpc('approve_mes_sales_production',{p_order_id:order.id,p_revision:order.revision,p_note:note,p_plan:plan});
   if(error)throw error;
   setOrders(previous=>previous.map(item=>item.id===order.id?{...item,mes_production_approvals:{production_order_id:data,approved_by:userId,line_plan:plan,work_note:note}}:item));
   try {localStorage.removeItem(draftKey(order));} catch { /* Browser storage is optional. */ }
   setChecked([]);setBatch([]);
   const {data:record}=await db.from('mes_production_approvals').select('approved_by,approved_at').eq('production_order_id',data).maybeSingle();
   if(record)setOrders(previous=>previous.map(item=>item.id===order.id?{...item,mes_production_approvals:{production_order_id:data,line_plan:plan,work_note:note,...record}}:item));
   setMessage(order.order_no+' 생산 승인 완료');
   await onApproved();
  } catch(error) {
   setMessage('승인 결과 확인 필요: '+String((error as {message?:string})?.message??error));
  } finally {lock.current=false;setBusy(false);}
 }

 const validCount=plan.filter(item=>item.stages.length&&units.includes(item.productionUnit)&&Number.isFinite(Number(item.factor))&&Number(item.factor)>0).length;
 return <section className="production-approval">
  <div className="pa-heading">
   <div><h2>생산 승인 관리</h2><p>주문서를 선택하고 품목별 공정을 지정하세요. 최종 승인한 주문서가 현장에 표시됩니다.</p></div>
   <button type="button" className="secondary" disabled={!loaded||busy} onClick={()=>{
    setView('plan');
    archive.current?.focus();
    try {archive.current?.showPicker?.();} catch { /* Keyboard focus is the fallback. */ }
   }}>주문서 보관함으로 이동</button>
  </div>
  <div className="pa-summary">
   <div><label htmlFor="pa-archive">주문번호 · 주문서 보관함</label>
    <select id="pa-archive" ref={archive} value={selected} disabled={!loaded||busy} onChange={e=>{
     openOrder(orders.find(item=>item.id===e.target.value),templates);setView('plan');
    }}>
     <option value="">주문서 선택</option>
     {orders.filter(item=>!isDeleted(item)).map(item=><option key={item.id} value={item.id}>
      {item.order_no} · {item.header.customer}{approvalFor(item)?' · 승인 완료':''}
     </option>)}
    </select>
   </div>
   <div><span>거래처</span><strong>{order?.header.customer||'—'}</strong></div>
   <div><span>프로젝트명</span><strong>{order?.header.project||'—'}</strong></div>
   <div><span>납기일</span><strong>{order?.header.due||'—'}</strong></div>
   <div><span>승인 상태</span>{order?<strong className={'pa-badge'+(approval?' pa-approved':'')}>{approval?'승인 완료':'승인 대기'}</strong>:<strong>—</strong>}</div>
  </div>
  <div className="pa-tabs" role="group" aria-label="생산 승인 관리 화면">
   <button type="button" aria-pressed={view==='plan'} onClick={()=>setView('plan')}>품목별 공정 지정</button>
   <button type="button" aria-pressed={view==='changes'} disabled={busy} onClick={()=>setView('changes')}>승인 후 변경 관리</button>
  </div>
  {view==='changes'?<ProductionChangePanel db={db} onApproved={onApproved} orders={orders.flatMap(item=>{
   const record=approvalFor(item);
   return record?[{id:record.production_order_id,number:item.order_no}]:[];
  })}/>:order?<fieldset className="pa-editor" disabled={!loaded||busy}>
   <div className="pa-note">
    <label htmlFor="pa-note">현장 공통 작업지시</label>
    <textarea id="pa-note" rows={2} readOnly={!!approval} maxLength={4000} value={note} onChange={e=>setNote(e.target.value)}
     placeholder="예: 조인트홀 지정 업체 기준 · 닥트 렁 용접 규격 · 도금 및 도장 특이사항"/>
   </div>
   <div className="pa-grid">
    <div className="pa-tools">
     <strong>품목별 공정 <span>총 {order.lines.length}개 · 개정 {order.revision}{!approval&&' · 설정 완료 '+validCount+'개'}</span></strong>
     {!approval&&<div className="pa-bulk">
      <span>선택 {checked.length}개</span>
      {processes.map(([code,label])=><label key={code}><input type="checkbox" checked={batch.includes(code)} onChange={e=>{
       const on=e.target.checked;setBatch(previous=>on?[...previous,code]:previous.filter(stage=>stage!==code));
      }}/>{label}</label>)}
      <button type="button" className="secondary" disabled={!batch.length||!checked.length}
       title="선택 품목의 공정을 체크한 공정으로 교체합니다." onClick={applyBatch}>선택 품목에 적용</button>
     </div>}
    </div>
    <div className="pa-scroll" tabIndex={0} role="region" aria-label="품목별 공정 표">
     <table aria-label="품목별 공정 지정">
      <colgroup><col className="pa-narrow"/><col className="pa-narrow"/><col/><col span={3} className="pa-num"/><col className="pa-qty"/><col span={3} className="pa-stage"/></colgroup>
      <colgroup span={2} className="pa-stage"/>
      <colgroup><col className="pa-stage"/><col className="pa-remark"/></colgroup>
      <thead>
       <tr>
        <th rowSpan={2} scope="col"><input ref={selectAll} type="checkbox" aria-label="품목 전체 선택" disabled={!!approval||!plan.length}
         checked={allChecked} onChange={e=>setChecked(e.target.checked?plan.map((_,i)=>i):[])}/></th>
        <th rowSpan={2} scope="col">No.</th><th rowSpan={2} scope="col" className="pa-item">품목명·규격</th>
        <th rowSpan={2} scope="col">수주수량</th><th rowSpan={2} scope="col">생산단위</th>
        <th rowSpan={2} scope="col" title="수주수량 ÷ 환산계수 = 계획 생산수량">환산계수</th>
        <th rowSpan={2} scope="col">계획 생산수량</th>
        {processes.map(([code,label,kind],i)=>kind!=='outsource'?<th key={code} rowSpan={2} scope="col">{label}</th>
          :processes[i-1]?.[2]!=='outsource'?<th key={code} colSpan={processes.filter(p=>p[2]==='outsource').length} scope="colgroup">후처리</th>:null)}
        <th rowSpan={2} scope="col">비고</th>
       </tr>
       <tr>{processes.filter(p=>p[2]==='outsource').map(([code,label])=><th key={code} scope="col">{label}</th>)}</tr>
      </thead>
      <tbody>{order.lines.map((line,i)=>{
       const item=plan[i];
       const orderUnit=(line.unit??'').trim().toUpperCase();
       const quantity=item?Number(line.qty)/Number(item.factor):NaN;
       return <tr key={i} className={checked.includes(i)?'pa-selected':undefined}>
        <td><input type="checkbox" aria-label={(i+1)+'번 품목 선택'} disabled={!!approval||!item} checked={checked.includes(i)} onChange={e=>{
         const on=e.target.checked;setChecked(previous=>on?[...previous,i]:previous.filter(index=>index!==i));
        }}/></td>
        <td>{i+1}</td>
        <td className="pa-item" title={[line.name,line.spec,line.code].filter(Boolean).join(' · ')}><strong>{line.name||line.code}</strong>{line.spec&&<small> {line.spec}</small>}</td>
        <td>{line.qty} {orderUnit}</td>
        <td>{approval?item?.productionUnit||'—':<select aria-label={(i+1)+'번 생산단위'} value={item?.productionUnit??''} onChange={e=>change(i,{productionUnit:e.target.value,factor:e.target.value===orderUnit?'1':''})}>
         <option value="">선택</option>{units.map(unit=><option key={unit}>{unit}</option>)}
        </select>}</td>
        <td>{approval?item?.factor||'—':<input aria-label={(i+1)+'번 환산계수'} type="number" min="0" step="any" value={item?.factor??''} disabled={item?.productionUnit===orderUnit} onChange={e=>change(i,{factor:e.target.value})}/>}</td>
        <td>{Number.isFinite(quantity)&&Number(item?.factor)>0?quantity.toLocaleString('ko-KR')+' '+item?.productionUnit:'—'}</td>
        {processes.map(([code,label])=><td key={code}><input type="checkbox" aria-label={(i+1)+'번 '+label} disabled={!!approval||!item}
         checked={item?.stages?.includes(code)??false} onChange={e=>{if(item)change(i,{stages:withStage(item,code,e.target.checked)});}}/></td>)}
        <td className="pa-item" title={line.note}>{line.note||'—'}</td>
       </tr>;
      })}</tbody>
     </table>
    </div>
   </div>
   <div className="pa-footer">
    <dl>
     <div><dt>등록자</dt><dd title="주문서 원본에 등록자 기록이 없습니다.">—</dd></div>
     <div><dt>등록일시 <small>(최근 저장)</small></dt><dd>{dateTime(order.updated_at)}</dd></div>
     <div><dt>승인자</dt><dd title={approval?.approved_by}>{approval?.approved_by?(approval.approved_by===userId&&userName?userName:approval.approved_by.slice(0,8)):'—'}</dd></div>
     <div><dt>승인일시</dt><dd>{dateTime(approval?.approved_at)}</dd></div>
    </dl>
    {!approval&&<div className="pa-actions">
     <button type="button" className="secondary" title="이 브라우저에만 저장" onClick={saveDraft}>임시저장</button>
     <button type="button" className="pa-approve" disabled={!plan.length||validCount!==plan.length} onClick={()=>void approve()}>{busy?'승인 중…':'최종 생산 승인'}</button>
    </div>}
   </div>
  </fieldset>:loaded&&<p className="pa-empty">주문서 보관함에서 공정을 지정할 주문서를 선택하세요.</p>}
  <div className="pa-status" role="status">{message}</div>
 </section>;
}
