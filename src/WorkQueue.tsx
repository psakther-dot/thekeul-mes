import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './workQueue.css';
import {useBackLayer} from './backNav';
import {useProcesses,getProcesses,choosableProcesses,processNames,sortByProcess} from './processes';

// 작업대기: 발주서(주문서) 등록 → 품목별 작업공정 지정·중간 저장 → 작업지시(작업지시서 생성)
// DB: supabase/migrations/20261206120000_work_queue.sql (list_mes_work_queue / get_mes_work_order / save_mes_work_plan / instruct_mes_work_order)
// 단가는 받지도 보여주지도 않는다(기존 단가 조회 권한 정책 유지).

const units=['M','EA','SET'];

type QueueRow={id:string;order_no:string;revision:number;updated_at:string;customer:string;project:string;order_date:string;due:string;line_count:number;set_count:number;saved_at:string|null;plan_stale:boolean;removed_at?:string|null};
type Template={production_unit:string;factor:number;stages:string[]};
type Item={code:string|null;name:string;spec:string|null;thickness:string|null;weight:string|null;unit:string|null;qty:string|null;due:string|null;note:string|null;template:Template|null};
type Plan={stages:string[];none:boolean;productionUnit:string;factor:string;note:string;stageNotes:Record<string,string>};
type Detail={id:string;order_no:string;revision:number;header:Record<string,string|null>;lines:Item[];
 plan:{lines:Plan[];revision:number;saved_at:string;saved_by:string|null}|null;
 instructed:{production_order_id:string;approved_at:string;approved_by:string|null}|null};
type Status='none'|'partial'|'done';

const statusOf=(row:QueueRow):Status=>row.set_count<=0?'none':row.set_count>=row.line_count?'done':'partial';
const statusLabel:Record<Status,string>={none:'공정 미지정',partial:'공정 지정 중',done:'공정 지정 완료'};
const lineState=(p:Plan)=>p.none?'none':p.stages.length?'set':'unset';
const shortDate=(date?:string|null)=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(date||'');if(!m)return date||'—';return `${m[2]}-${m[3]}(${'일월화수목금토'[new Date(Number(m[1]),Number(m[2])-1,Number(m[3])).getDay()]})`;};
const dateTime=(v?:string|null)=>v?new Date(v).toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
const sortStages=(list:string[])=>sortByProcess(getProcesses(),list); // 공정 마스터 표시 순서

function emptyPlan(item:Item):Plan{
 const unit=(item.unit||'').trim().toUpperCase();
 const t=item.template;
 const productionUnit=t?.production_unit||(units.includes(unit)?unit:'');
 return {stages:sortStages(t?.stages||[]),none:false,productionUnit,factor:productionUnit===unit?'1':t?String(t.factor):'',note:'',stageNotes:{}};
}
function normalize(raw:any,item:Item):Plan{
 const base=emptyPlan(item);
 if(!raw||typeof raw!=='object')return {...base,stages:[]};
 return {stages:sortStages(Array.isArray(raw.stages)?raw.stages:[]),none:!!raw.none,productionUnit:String(raw.productionUnit??base.productionUnit),
  factor:String(raw.factor??base.factor),note:String(raw.note??''),stageNotes:raw.stageNotes&&typeof raw.stageNotes==='object'?{...raw.stageNotes}:{}};
}
// DB로 보낼 형태(빈 코멘트 제거). 작업지시 중복 클릭 시 같은 값이 가도록 항상 같은 순서로 만든다.
const toPayload=(plans:Plan[])=>plans.map(p=>({stages:p.none?[]:sortStages(p.stages),none:p.none,productionUnit:p.productionUnit,factor:p.factor,note:p.note.trim(),
 stageNotes:Object.fromEntries(sortStages(Object.keys(p.stageNotes)).filter(k=>!p.none&&p.stages.includes(k)&&p.stageNotes[k]?.trim()).map(k=>[k,p.stageNotes[k].trim()]))}));

// isAdmin: 관리자는 고른 발주서를 완전 삭제(되살리기 불가, admin_delete_mes_orders)할 수 있다. '삭제'(작업대기에서 빼기)는 되살릴 수 있다.
export default function WorkQueue({db,onInstructed,onOpenWork,isAdmin=false}:{db:SupabaseClient;onInstructed:()=>Promise<void>;onOpenWork:(productionOrderId:string)=>void;isAdmin?:boolean}){
 // 공정 목록은 공정 마스터(DB)에서: 고르는 버튼은 사용 중인 공정만, 이름은 전체
 const allProcesses=useProcesses();
 const processes=useMemo(()=>choosableProcesses(allProcesses).map(p=>[p.code,p.name] as [string,string]),[allProcesses]);
 const stageName=useMemo(()=>processNames(allProcesses),[allProcesses]);
 const [rows,setRows]=useState<QueueRow[]>([]);
 const [loading,setLoading]=useState(true);
 const [qNo,setQNo]=useState('');
 const [qCustomer,setQCustomer]=useState('');
 const [qProject,setQProject]=useState('');
 const [chosen,setChosen]=useState<Record<string,boolean>>({});
 const [filter,setFilter]=useState<'all'|Status|'removed'>('all');
 const [detail,setDetail]=useState<Detail|null>(null);
 const [plans,setPlans]=useState<Plan[]>([]);
 const [picked,setPicked]=useState<Set<number>>(new Set());
 const [batch,setBatch]=useState<string[]>([]);
 const [openNotes,setOpenNotes]=useState<Set<number>>(new Set());
 const [dirty,setDirty]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [missing,setMissing]=useState<number[]>([]);
 const [done,setDone]=useState<{orderNo:string;id:string}|null>(null);
 const lock=useRef(false);
 useBackLayer(!!detail,()=>{if(!busy)closeDetail();});

 async function loadList(){
  setLoading(true);
  const {data,error}=await db.rpc('list_mes_work_queue');
  setLoading(false);
  if(error){setMessage('작업대기 목록을 불러오지 못했습니다: '+error.message);return;}
  const list=(data as QueueRow[])||[];
  setRows(list);
  setChosen(old=>Object.fromEntries(list.filter(r=>old[r.id]).map(r=>[r.id,true])));
 }
 useEffect(()=>{void loadList();},[]);

 async function openDetail(id:string){
  setBusy(true);setMessage('');setMissing([]);setDone(null);
  const {data,error}=await db.rpc('get_mes_work_order',{p_order_id:id});
  setBusy(false);
  if(error){setMessage('발주서를 불러오지 못했습니다: '+error.message);return;}
  const d=data as Detail;
  const saved=d.plan&&d.plan.revision===d.revision&&Array.isArray(d.plan.lines)&&d.plan.lines.length===d.lines.length?d.plan.lines:null;
  setDetail(d);
  setPlans(d.lines.map((item,i)=>saved?normalize(saved[i],item):emptyPlan(item)));
  setPicked(new Set());setOpenNotes(new Set());setBatch([]);setDirty(false);
  if(d.plan&&!saved)setMessage('발주서 내용이 바뀌어 이전에 저장한 공정을 불러오지 않았습니다. 다시 지정해 주세요.');
  else if(!saved&&d.lines.some(item=>item.template))setMessage('품목별 기본 공정(템플릿)을 불러왔습니다. 확인 후 저장하세요.');
 }
 function closeDetail(){
  if(dirty&&!window.confirm('저장하지 않은 변경이 있습니다. 닫을까요?'))return;
  setDetail(null);setPlans([]);setMessage('');setMissing([]);void loadList();
 }
 function update(i:number,next:Partial<Plan>){setPlans(old=>old.map((p,k)=>k===i?{...p,...next}:p));setDirty(true);setMissing(m=>m.filter(n=>n!==i));}
 function toggleStage(i:number,code:string){const p=plans[i];const on=!p.stages.includes(code);update(i,{none:false,stages:sortStages(on?[...p.stages,code]:p.stages.filter(s=>s!==code))});}
 function applyBatch(kind:'stages'|'none'|'template'|'clear'){
  if(!picked.size){setMessage('먼저 품목을 선택하세요.');return;}
  if(kind==='stages'&&!batch.length){setMessage('일괄 적용할 공정을 고르세요.');return;}
  setPlans(old=>old.map((p,i)=>{if(!picked.has(i)||!detail)return p;
   if(kind==='stages')return {...p,none:false,stages:sortStages(batch)};
   if(kind==='none')return {...p,none:true,stages:[]};
   if(kind==='clear')return {...p,none:false,stages:[]};
   const t=emptyPlan(detail.lines[i]);return {...p,none:false,stages:t.stages,productionUnit:t.productionUnit,factor:t.factor};}));
  setDirty(true);setMissing([]);
  setMessage(`${picked.size}개 품목에 ${kind==='stages'?batch.map(s=>stageName[s]).join('·')+' 공정을':kind==='none'?'공정 없음을':kind==='clear'?'미지정을':'기본 공정을'} 적용했습니다. 저장해야 반영됩니다.`);
 }

 async function save(){
  if(!detail||lock.current)return;
  lock.current=true;setBusy(true);setMessage('');
  try{
   const {error}=await db.rpc('save_mes_work_plan',{p_order_id:detail.id,p_revision:detail.revision,p_lines:toPayload(plans)});
   if(error)throw new Error(error.message);
   setDirty(false);
   const set=plans.filter(p=>lineState(p)!=='unset').length;
   setMessage(`저장했습니다. (공정 지정 ${set}/${plans.length}품목) 작업대기 목록에 그대로 남아 있습니다.`);
  }catch(e:any){setMessage('저장 실패: '+(e?.message||e));}
  finally{lock.current=false;setBusy(false);}
 }
 async function instruct(){
  if(!detail||lock.current)return;
  const unset=plans.map((p,i)=>lineState(p)==='unset'?i:-1).filter(i=>i>=0);
  if(unset.length){setMissing(unset);setMessage(`공정이 지정되지 않은 품목이 ${unset.length}개 있습니다(${unset.map(i=>i+1).join(', ')}번). 공정을 고르거나 '공정 없음'으로 지정해야 작업지시할 수 있습니다.`);return;}
  const noneCount=plans.filter(p=>p.none).length;
  if(!window.confirm(`${detail.order_no} 작업지시를 실행합니다.\n\n- 품목 ${plans.length}개 (공정 없음 ${noneCount}개)\n- 작업지시 후에는 작업대기에서 빠지고 작업지시서에 추가됩니다.\n- 작업지시 후 공정 변경은 관리자 '생산 승인 관리 > 변경 관리'로만 할 수 있습니다.\n\n계속할까요?`))return;
  lock.current=true;setBusy(true);setMessage('');
  try{
   const {data,error}=await db.rpc('instruct_mes_work_order',{p_order_id:detail.id,p_revision:detail.revision,p_lines:toPayload(plans)});
   if(error)throw new Error(error.message);
   setDirty(false);
   await onInstructed();
   setDone({orderNo:detail.order_no,id:String(data)});
   setDetail(null);setPlans([]);
   await loadList();
  }catch(e:any){setMessage('작업지시 실패: '+(e?.message||e)+' (작업대기 상태는 그대로입니다)');}
  finally{lock.current=false;setBusy(false);}
 }

 // 목록에서 '공정 지정 완료' 발주서를 골라 저장된 공정 그대로 한 번에 작업지시
 async function instructChosen(){
  if(lock.current)return;
  const picked=listRows.filter(r=>chosen[r.id]);
  const targets=picked.filter(r=>statusOf(r)==='done'&&!r.plan_stale);
  if(!targets.length){setMessage('선택한 발주서 중 공정 지정이 끝난 발주서가 없습니다. 공정 지정 완료된 발주서만 작업지시할 수 있습니다.');return;}
  if(!window.confirm((picked.length>targets.length?`※ 공정 지정이 덜 끝난 ${picked.length-targets.length}건은 빼고 진행합니다.

`:'')+`선택한 발주서 ${targets.length}건을 저장된 공정대로 작업지시합니다.\n\n${targets.map(r=>'- '+r.order_no+' '+(r.customer||'')).join('\n')}\n\n작업지시 후에는 작업대기에서 빠지고 작업지시서에 추가됩니다. 계속할까요?`))return;
  lock.current=true;setBusy(true);setMessage('');setDone(null);
  const ok:string[]=[],fail:string[]=[];let lastId='';
  try{
   for(const r of targets){
    const {data,error}=await db.rpc('get_mes_work_order',{p_order_id:r.id});
    const d=data as Detail|null;
    if(error||!d){fail.push(`${r.order_no}(불러오기 실패)`);continue;}
    const saved=d.plan&&d.plan.revision===d.revision&&Array.isArray(d.plan.lines)&&d.plan.lines.length===d.lines.length?d.plan.lines:null;
    if(!saved||saved.some((x,i)=>lineState(normalize(x,d.lines[i]))==='unset')){fail.push(`${r.order_no}(공정 미지정 품목 있음)`);continue;}
    const res=await db.rpc('instruct_mes_work_order',{p_order_id:r.id,p_revision:d.revision,p_lines:saved});
    if(res.error)fail.push(`${r.order_no}(${res.error.message})`);else{ok.push(r.order_no);lastId=String(res.data);}
   }
   if(ok.length)await onInstructed();
   if(ok.length===1&&!fail.length)setDone({orderNo:ok[0],id:lastId});
   setMessage((ok.length?`작업지시 완료 ${ok.length}건: ${ok.join(', ')}. 작업지시서에 추가되었습니다.`:'')+(fail.length?` 작업지시 못 한 발주서: ${fail.join(', ')}`:''));
   await loadList();
  }finally{lock.current=false;setBusy(false);}
 }

 // 작업대기에서 삭제(숨김) / 삭제됨에서 되살리기. 발주서 자체는 지우지 않는다.
 async function removeOrRestore(kind:'remove'|'restore'){
  if(lock.current)return;
  const targets=listRows.filter(r=>chosen[r.id]);
  if(!targets.length){setMessage(kind==='remove'?'삭제할 발주서를 선택하세요.':'되살릴 발주서를 선택하세요.');return;}
  const list=targets.map(r=>'- '+r.order_no+' '+(r.customer||'')).join('\n');
  if(!window.confirm(kind==='remove'
   ?`선택한 발주서 ${targets.length}건을 작업대기에서 삭제합니다.

${list}

삭제한 발주서는 '삭제됨'에서 다시 되살릴 수 있습니다. 계속할까요?`
   :`선택한 발주서 ${targets.length}건을 작업대기로 되살립니다.

${list}

계속할까요?`))return;
  lock.current=true;setBusy(true);setMessage('');setDone(null);
  try{
   const {data,error}=await db.rpc(kind==='remove'?'remove_mes_work_queue':'restore_mes_work_queue',{p_order_ids:targets.map(r=>r.id)});
   if(error)throw new Error(error.message);
   const res=data as {done:string[];failed:{order_no:string;reason:string}[]};
   setMessage((res.done.length?`${kind==='remove'?'삭제':'되살리기'} 완료 ${res.done.length}건: ${res.done.join(', ')}.`:'')+(res.failed.length?` 처리 못 한 발주서: ${res.failed.map(f=>f.order_no+'('+f.reason+')').join(', ')}`:''));
   setChosen({});
   await loadList();
  }catch(e:any){setMessage((kind==='remove'?'삭제':'되살리기')+' 실패: '+(e?.message||e));}
  finally{lock.current=false;setBusy(false);}
 }

 async function purge(){
  if(lock.current||!isAdmin)return;
  const targets=listRows.filter(r=>chosen[r.id]);
  if(!targets.length)return;
  if(!window.confirm(`선택한 발주서 ${targets.length}건을 완전히 삭제합니다.\n\n${targets.map(r=>'- '+r.order_no+' '+(r.customer||'')).join('\n')}\n\n- 주문서 원본·작업대기·공정 지정 기록까지 모두 지워지고 되살릴 수 없습니다.\n- 이카운트에 들어간 주문은 이카운트에서 따로 지워야 합니다.\n\n계속할까요?`))return;
  lock.current=true;setBusy(true);setMessage('');setDone(null);
  try{
   const {data,error}=await db.rpc('admin_delete_mes_orders',{p_sales_ids:targets.map(r=>r.id),p_order_ids:[]});
   if(error)throw new Error(error.message);
   const res=data as {done:string[];failed:{order_no:string;reason:string}[]};
   setMessage((res.done.length?`완전 삭제 ${res.done.length}건: ${res.done.join(', ')}.`:'')+(res.failed.length?` 삭제하지 못한 발주서: ${res.failed.map(f=>f.order_no+'('+f.reason+')').join(', ')}`:''));
   setChosen({});
   await loadList();
  }catch(e:any){setMessage('완전 삭제 실패: '+(e?.message||e));}
  finally{lock.current=false;setBusy(false);}
 }

 const counts=useMemo(()=>{const live=rows.filter(r=>!r.removed_at);return {all:live.length,none:live.filter(r=>statusOf(r)==='none').length,partial:live.filter(r=>statusOf(r)==='partial').length,done:live.filter(r=>statusOf(r)==='done').length,removed:rows.length-live.length};},[rows]);
 const has=(v:string|null|undefined,q:string)=>String(v||'').toLowerCase().includes(q.trim().toLowerCase());
 const listRows=rows.filter(r=>(filter==='removed'?!!r.removed_at:!r.removed_at&&(filter==='all'||statusOf(r)===filter))&&has(r.order_no,qNo)&&has(r.customer,qCustomer)&&has(r.project,qProject)).sort((a,b)=>b.order_no.localeCompare(a.order_no));
 const chosenCount=listRows.filter(r=>chosen[r.id]).length;
 const readyCount=listRows.filter(r=>chosen[r.id]&&statusOf(r)==='done'&&!r.plan_stale).length;
 const setCount=plans.filter(p=>lineState(p)!=='unset').length;
 const allPicked=plans.length>0&&picked.size===plans.length;

 if(detail)return <section className="wq wq-detail" aria-label="작업공정 지정">
  <div className="wq-detail-head">
   <button type="button" className="secondary" disabled={busy} onClick={closeDetail}>← 작업대기 목록</button>
   <div><h2>{detail.order_no}</h2><p>{detail.header.customer||'—'} · {detail.header.project||'현장명 없음'}</p></div>
   <dl><div><dt>발주일</dt><dd>{shortDate(detail.header.date)}</dd></div><div><dt>납기일</dt><dd>{shortDate(detail.header.due)}</dd></div><div><dt>품목</dt><dd>{detail.lines.length}개</dd></div><div><dt>공정 지정</dt><dd className={setCount===plans.length?'is-done':''}>{setCount}/{plans.length}</dd></div></dl>
  </div>
  {detail.plan&&<p className="wq-saved">마지막 저장 {dateTime(detail.plan.saved_at)}{detail.plan.saved_by?` · ${detail.plan.saved_by}`:''}{dirty&&<b> · 저장 안 된 변경 있음</b>}</p>}
  <div className="wq-batch" role="group" aria-label="선택 품목 일괄 지정">
   <button type="button" className="secondary wq-pick-all" disabled={busy} aria-pressed={allPicked} onClick={()=>setPicked(allPicked?new Set():new Set(plans.map((_,i)=>i)))}><span className="wq-box" aria-hidden="true">{allPicked?'✓':''}</span>{allPicked?'전체 해제':'전체 선택'}</button>
   <span className="wq-batch-label">선택 {picked.size}개에</span>
   <div className="wq-chips">{processes.map(([c,l])=><button type="button" key={c} className={'wq-chip'+(batch.includes(c)?' is-on':'')} aria-pressed={batch.includes(c)} onClick={()=>setBatch(b=>b.includes(c)?b.filter(x=>x!==c):sortStages([...b,c]))}>{l}</button>)}</div>
   <button type="button" disabled={busy||!picked.size||!batch.length} onClick={()=>applyBatch('stages')}>공정 일괄 적용</button>
   <button type="button" className="secondary" disabled={busy||!picked.size} onClick={()=>applyBatch('none')}>공정 없음</button>
   <button type="button" className="secondary" disabled={busy||!picked.size} onClick={()=>applyBatch('template')}>기본 공정</button>
   <button type="button" className="secondary" disabled={busy||!picked.size} onClick={()=>applyBatch('clear')}>지정 해제</button>
  </div>
  <div className="wq-table-wrap"><table className="wq-lines">
   <colgroup><col style={{width:'50px'}}/><col style={{width:'22%'}}/><col style={{width:'9%'}}/><col/><col style={{width:'132px'}}/></colgroup>
   <thead><tr><th>선택</th><th>품목 / 규격</th><th>수량</th><th>작업공정</th><th>생산단위 · 특이사항</th></tr></thead>
   <tbody>{detail.lines.map((item,i)=>{const p=plans[i];if(!p)return null;const st=lineState(p);const unit=(item.unit||'').toUpperCase();const on=picked.has(i);
    return <React.Fragment key={i}><tr className={(on?'is-selected ':'')+(missing.includes(i)?'is-missing ':'')+'wq-state-'+st}>
     <td className="wq-center"><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${i+1}번 품목 선택`} disabled={busy} onClick={()=>setPicked(old=>{const n=new Set(old);if(n.has(i))n.delete(i);else n.add(i);return n;})}>{i+1}</button></td>
     <td><strong>{item.name}</strong><small>{[item.spec,item.thickness&&`${item.thickness}T`].filter(Boolean).join(' · ')||'—'}</small>{item.code&&<small className="wq-code">{item.code}{item.template?' · 기본공정 있음':''}</small>}</td>
     <td>{item.qty} {item.unit}{item.due&&<small>납기 {shortDate(item.due)}</small>}</td>
     <td><div className="wq-stage-row">{processes.map(([c,l])=><button type="button" key={c} className={'wq-stage'+(p.stages.includes(c)?' is-on':'')} aria-pressed={p.stages.includes(c)} disabled={busy} onClick={()=>toggleStage(i,c)}>{l}</button>)}
      <button type="button" className={'wq-stage wq-none'+(p.none?' is-on':'')} aria-pressed={p.none} disabled={busy} onClick={()=>update(i,{none:!p.none,stages:[]})}>공정 없음</button></div>
      <span className={'wq-line-state wq-ls-'+st}>{st==='unset'?'미지정':st==='none'?'공정 없음(작업지시서에 표시 안 됨)':p.stages.map(s=>stageName[s]).join(' → ')}</span></td>
     <td><div className="wq-unit"><select aria-label={`${i+1}번 생산단위`} value={p.productionUnit} disabled={busy} onChange={e=>update(i,{productionUnit:e.target.value,factor:e.target.value===unit?'1':p.factor})}><option value="">단위</option>{units.map(u=><option key={u}>{u}</option>)}</select>
      {p.productionUnit&&p.productionUnit!==unit&&<input aria-label={`${i+1}번 환산값`} inputMode="decimal" placeholder="환산" value={p.factor} disabled={busy} onChange={e=>update(i,{factor:e.target.value})}/>}</div>
      <button type="button" className={'secondary wq-note-btn'+(p.note||Object.values(p.stageNotes).some(Boolean)?' has-note':'')} disabled={busy} aria-expanded={openNotes.has(i)} onClick={()=>setOpenNotes(old=>{const n=new Set(old);if(n.has(i))n.delete(i);else n.add(i);return n;})}>{openNotes.has(i)?'특이사항 닫기':p.note||Object.values(p.stageNotes).some(Boolean)?'특이사항 ✎':'특이사항 +'}</button></td>
    </tr>
    {openNotes.has(i)&&<tr className="wq-note-row"><td/><td colSpan={4}>
     <label>품목 작업 특이사항<textarea rows={2} maxLength={1000} value={p.note} disabled={busy} onChange={e=>update(i,{note:e.target.value})} placeholder="예: 도면 2번 기준, 모서리 R가공"/></label>
     {!p.none&&p.stages.length>0&&<div className="wq-stage-notes">{p.stages.map(s=><label key={s}>{stageName[s]} 코멘트<input maxLength={500} value={p.stageNotes[s]||''} disabled={busy} onChange={e=>update(i,{stageNotes:{...p.stageNotes,[s]:e.target.value}})}/></label>)}</div>}
    </td></tr>}</React.Fragment>;})}</tbody>
  </table></div>
  <p role="status" className="wq-message">{message}</p>
  <div className="wq-actions">
   <button type="button" className="secondary wq-save" disabled={busy} onClick={()=>void save()}>저장</button>
   <button type="button" className="wq-instruct" disabled={busy} onClick={()=>void instruct()}>작업지시 <span>{setCount}/{plans.length}</span></button>
  </div>
 </section>;

 return <section className="wq order-lookup mes-lookup-section" aria-label="작업대기">
  <div className="row"><h2>작업대기</h2><button type="button" className="secondary" disabled={loading||busy} onClick={()=>void loadList()}>새로고침</button></div>
  <p className="hint">발주서 조회에서 작업대기로 보낸 발주서입니다. 발주번호를 누르면 품목별 작업공정을 지정·저장할 수 있고, 공정 지정이 끝난 발주서는 선택해서 바로 작업지시할 수 있습니다.</p>
  {done&&<div className="wq-done" role="status"><span><b>{done.orderNo}</b> 작업지시 완료 — 작업지시서에 추가되었습니다.</span><button type="button" onClick={()=>onOpenWork(done.id)}>작업지시서 보기</button></div>}
  <div className="mes-lookup-tools">
   <input aria-label="발주번호 검색" placeholder="발주번호 검색" value={qNo} onChange={e=>setQNo(e.target.value)}/>
   <input aria-label="거래처 검색" placeholder="거래처 검색" value={qCustomer} onChange={e=>setQCustomer(e.target.value)}/>
   <input aria-label="프로젝트 검색" placeholder="프로젝트 검색" value={qProject} onChange={e=>setQProject(e.target.value)}/>
   <span>전체 {counts.all.toLocaleString()}건</span>
  </div>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="공정 지정 상태">{(['all','none','partial','done','removed'] as const).map(k=><button type="button" key={k} className={'shipment-status-pill'+(filter===k?' active':'')} aria-pressed={filter===k} onClick={()=>{setFilter(k);setChosen({});}}>{k==='all'?'전체':k==='removed'?'삭제됨':statusLabel[k].replace('공정 ','')} <span className="shipment-pill-count">{counts[k]}</span></button>)}</div>
   <div className="shipment-bulk">
    <label><input type="checkbox" checked={listRows.length>0&&chosenCount===listRows.length} disabled={busy||!listRows.length} onChange={e=>setChosen(old=>({...old,...Object.fromEntries(listRows.map(r=>[r.id,e.target.checked]))}))}/> 전체 선택 ({chosenCount}/{listRows.length})</label>
    {filter==='removed'
     ?<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!chosenCount} onClick={()=>void removeOrRestore('restore')}>{`선택 ${chosenCount}건 되살리기`}</button>
     :<><button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!readyCount} title="공정 지정이 끝난 발주서만 작업지시됩니다" onClick={()=>void instructChosen()}>{`선택 ${readyCount}건 작업지시`}</button>
      <button type="button" className="shipment-status-pill shipment-bulk-pill wq-remove-pill" disabled={busy||!chosenCount} onClick={()=>void removeOrRestore('remove')}>{`선택 ${chosenCount}건 삭제`}</button></>}
    {isAdmin&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-admin-delete" disabled={busy||!chosenCount} title="관리자: 되살릴 수 없게 완전히 지웁니다" onClick={()=>void purge()}>{`선택 ${chosenCount}건 완전 삭제`}</button>}
   </div>
  </div>
  <p role="status" className="wq-message">{!detail&&message}</p>
  <div className="mes-lookup-result">조회 결과 <strong>{listRows.length.toLocaleString()}</strong>건 <span>· 발주번호 최신순</span></div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table wq-queue-table">
   <colgroup><col style={{width:'62px'}}/><col style={{width:'108px'}}/><col style={{width:'130px'}}/><col style={{width:'180px'}}/><col/><col style={{width:'80px'}}/></colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>발주번호</th><th>공정 지정</th><th>거래처명</th><th>프로젝트명</th><th>납기일자</th></tr></thead>
   <tbody>{listRows.map((r,index)=>{const st=statusOf(r);const on=!!chosen[r.id];return <tr key={r.id} className={'mes-lookup-row'+(on?' is-selected':'')}>
    <td><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${index+1}번 ${r.order_no} 발주서 ${on?'선택 해제':'선택'}`} title={`${index+1}번 발주서 선택`} disabled={busy} onClick={()=>setChosen(old=>({...old,[r.id]:!old[r.id]}))}>{index+1}</button></td>
    <td><button type="button" className="mes-lookup-link" title="작업공정 지정 열기" disabled={busy||!!r.removed_at} onClick={()=>void openDetail(r.id)}>{r.order_no}</button></td>
    <td><span className={'wq-badge wq-badge-'+st}>{statusLabel[st].replace('공정 ','')}{st==='partial'?` ${r.set_count}/${r.line_count}`:''}</span>{r.plan_stale&&<small className="wq-warn">발주서 변경됨 · 재지정 필요</small>}{r.removed_at&&<small className="wq-warn">삭제됨 {dateTime(r.removed_at)}</small>}</td>
    <td className="mes-lookup-customer">{r.customer||'거래처 미등록'}</td><td>{r.project||'—'}</td><td className="mes-lookup-nowrap mes-lookup-due" title={r.due||''}>{shortDate(r.due)}</td>
   </tr>;})}</tbody>
  </table>
  {!loading&&!listRows.length&&<div className="mes-lookup-empty">{filter==='removed'?'삭제한 발주서가 없습니다.':counts.all?'조건에 맞는 발주서가 없습니다.':'작업대기 중인 발주서가 없습니다.'}</div>}
  {loading&&<div className="mes-lookup-empty">불러오는 중…</div>}</div>
 </section>;
}
