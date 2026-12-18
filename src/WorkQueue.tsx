import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './workQueue.css';
import {useBackLayer} from './backNav';
import {useProcesses,getProcesses,choosableProcesses,childProcesses,groupCodes,processNames,insertStage,type Process} from './processes';

// 작업대기: 발주서(주문서) 등록 → 품목별 작업공정 지정·중간 저장 → 작업지시(작업지시서 생성)
// DB: supabase/migrations/20261206120000_work_queue.sql (list_mes_work_queue / get_mes_work_order / save_mes_work_plan / instruct_mes_work_order)
// 단가는 받지도 보여주지도 않는다(기존 단가 조회 권한 정책 유지).

const units=['M','EA','SET'];

type QueueRow={id:string;order_no:string;revision:number;updated_at:string;customer:string;project:string;order_date:string;due:string;line_count:number;set_count:number;saved_at:string|null;plan_stale:boolean;removed_at?:string|null};
type Template={production_unit:string;factor:number;stages:string[]};
type Item={code:string|null;name:string;spec:string|null;thickness:string|null;weight:string|null;unit:string|null;qty:string|null;due:string|null;note:string|null;template:Template|null};
type Plan={stages:string[];none:boolean;noneReason:string;productionUnit:string;factor:string;note:string;stageNotes:Record<string,string>};
type Detail={id:string;order_no:string;revision:number;header:Record<string,string|null>;lines:Item[];
 plan:{lines:Plan[];revision:number;saved_at:string;saved_by:string|null}|null;
 instructed:{production_order_id:string;approved_at:string;approved_by:string|null}|null};
type Status='none'|'partial'|'done';

const statusOf=(row:QueueRow):Status=>row.set_count<=0?'none':row.set_count>=row.line_count?'done':'partial';
const statusLabel:Record<Status,string>={none:'공정 미지정',partial:'공정 지정 중',done:'공정 지정 완료'};
// 하위공정이 있는 공정(절단)만 지정 = 하위공정 미지정 → 'unset'(DB mes_work_plan_line_state와 같은 규칙)
const lineState=(p:Plan)=>{if(p.none)return 'none';const g=groupCodes(getProcesses());return p.stages.length&&!p.stages.some(s=>g.has(s))?'set':'unset';};
const needsSub=(p:Plan)=>!p.none&&p.stages.some(s=>groupCodes(getProcesses()).has(s));
const shortDate=(date?:string|null)=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(date||'');if(!m)return date||'—';return `${m[2]}-${m[3]}(${'일월화수목금토'[new Date(Number(m[1]),Number(m[2])-1,Number(m[3])).getDay()]})`;};
const dateTime=(v?:string|null)=>v?new Date(v).toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
// 공정 순서: 품목별로 바꿀 수 있으므로 저장된 순서를 그대로 쓴다(2단계). 새 공정은 insertStage로 표시 순서상 알맞은 자리에 들어간다.
// 품목 구분(구매품·재고·외주·사급): 공정 없음 품목뿐 아니라 공정이 있는 품목도 고를 수 있다(예: 재고 + 도장).
// 작업대기 계획 JSON의 noneReason에 저장(예전 이름 그대로), 작업지시서·발주서 조회는 DB list_mes_none_reasons로 읽는다.
const noneReasons=['구매품','재고','외주','사급'];
// 2026-12-14 개발 방향 변경: 공정 등록 폐지. 작업대기에서는 발주서 내용(수량·규격)만 확인하고 공정 지정 없이 작업지시한다.
// 모든 품목은 '공정 없음'으로 작업지시되고(구분·특이사항은 그대로 저장), 완료는 작업지시서에서 출하팀이 체크한다.
// 공정 지정 화면을 다시 쓰려면 STAGE_MODE를 true로 바꾸면 된다(코드·DB 함수는 그대로 둠).
const STAGE_MODE=false;
const simplePlan=(p:Plan,item:Item):Plan=>{const unit=(item.unit||'').trim().toUpperCase();return {...p,none:true,stages:[],stageNotes:{},...(units.includes(unit)?{productionUnit:unit,factor:'1'}:{})};};
const uniq=(list:string[])=>list.filter((c,i)=>typeof c==='string'&&list.indexOf(c)===i);

function emptyPlan(item:Item):Plan{
 const unit=(item.unit||'').trim().toUpperCase();
 const t=item.template;
 const productionUnit=t?.production_unit||(units.includes(unit)?unit:'');
 return {stages:uniq(t?.stages||[]),none:false,noneReason:'',productionUnit,factor:productionUnit===unit?'1':t?String(t.factor):'',note:'',stageNotes:{}};
}
function normalize(raw:any,item:Item):Plan{
 const base=emptyPlan(item);
 if(!raw||typeof raw!=='object')return {...base,stages:[]};
 return {stages:uniq(Array.isArray(raw.stages)?raw.stages:[]),none:!!raw.none,noneReason:noneReasons.includes(raw.noneReason)?raw.noneReason:'',productionUnit:String(raw.productionUnit??base.productionUnit),
  factor:String(raw.factor??base.factor),note:String(raw.note??''),stageNotes:raw.stageNotes&&typeof raw.stageNotes==='object'?{...raw.stageNotes}:{}};
}
// DB로 보낼 형태(빈 코멘트 제거). 작업지시 중복 클릭 시 같은 값이 가도록 항상 같은 순서로 만든다.
const toPayload=(plans:Plan[])=>plans.map(p=>({stages:p.none?[]:p.stages,none:p.none,...(p.noneReason?{noneReason:p.noneReason}:{}),productionUnit:p.productionUnit,factor:p.factor,note:p.note.trim(),
 stageNotes:Object.fromEntries(p.stages.filter(k=>k in p.stageNotes).filter(k=>!p.none&&p.stages.includes(k)&&p.stageNotes[k]?.trim()).map(k=>[k,p.stageNotes[k].trim()]))}));

// 공정 버튼 묶음(품목 줄·일괄 지정 공용). 하위공정이 있는 공정(절단)은 누르면 하위공정(샤링·레이저·NCT) 버튼이 열리고, 여러 개 고를 수 있다.
function StagePicker({all,value,onChange,open,onOpen,disabled,cls}:{all:Process[];value:string[];onChange:(next:string[])=>void;open:Set<string>;onOpen:(code:string,on:boolean)=>void;disabled?:boolean;cls:string}){
 return <>{choosableProcesses(all).map(p=>{
  const kids=childProcesses(all,p.code);
  if(!kids.length){const on=value.includes(p.code);
   return <button type="button" key={p.code} className={cls+(on?' is-on':'')} aria-pressed={on} disabled={disabled} onClick={()=>onChange(on?value.filter(s=>s!==p.code):insertStage(all,value,p.code))}>{p.name}</button>;}
  const kidOn=kids.some(k=>value.includes(k.code));const shown=open.has(p.code)||kidOn||value.includes(p.code);
  return <span key={p.code} className={'wq-group'+(shown?' is-open':'')}>
   <button type="button" className={cls+(shown?' is-on':'')+(value.includes(p.code)&&!kidOn?' is-warn':'')} aria-pressed={shown} aria-expanded={shown} disabled={disabled}
    title={shown?p.name+' 빼기':p.name+' 하위공정 고르기'} onClick={()=>{if(shown){onChange(value.filter(s=>s!==p.code&&!kids.some(k=>k.code===s)));onOpen(p.code,false);}else onOpen(p.code,true);}}>{p.name}{shown?' ▾':' ▸'}</button>
   {shown&&kids.map(k=>{const on=value.includes(k.code);
    return <button type="button" key={k.code} className={cls+' wq-sub'+(on?' is-on':'')} aria-pressed={on} disabled={disabled}
     onClick={()=>onChange(on?value.filter(s=>s!==k.code):insertStage(all,value.filter(s=>s!==p.code),k.code))}>{k.name}</button>;})}
  </span>;})}</>;
}

// isAdmin: 관리자는 고른 발주서를 완전 삭제(되살리기 불가, admin_delete_mes_orders)할 수 있다. '삭제'(작업대기에서 빼기)는 되살릴 수 있다.
// 발주서 조회에서 바로 작업지시(2026-12-15, 작업대기 메뉴 없앰): 작업대기의 '선택 작업지시'와 같은 방식(모든 품목 공정 없음, 저장된 구분·특이사항은 그대로).
// stockUse(2026-12-18 재고관리): 발주서 id → 품목 순서대로 재고에서 쓸 수량. 작업지시 계획에 stockUse로 넣으면 DB 트리거가 재고를 예약
export async function instructSalesOrders(db:SupabaseClient,targets:{id:string;order_no:string}[],stockUse?:Record<string,number[]>):Promise<{ok:string[];fail:string[]}>{
 const ok:string[]=[],fail:string[]=[];
 for(const r of targets){
  const {data,error}=await db.rpc('get_mes_work_order',{p_order_id:r.id});
  const d=data as Detail|null;
  if(error||!d){fail.push(`${r.order_no}(불러오기 실패)`);continue;}
  const saved=d.plan&&d.plan.revision===d.revision&&Array.isArray(d.plan.lines)&&d.plan.lines.length===d.lines.length?d.plan.lines:null;
  const use=stockUse?.[r.id];
  const linesToSend=toPayload(d.lines.map((item,i)=>simplePlan(saved?normalize(saved[i],item):emptyPlan(item),item))).map((p,i)=>use&&use[i]>0?{...p,stockUse:use[i]}:p);
  const res=await db.rpc('instruct_mes_work_order',{p_order_id:r.id,p_revision:d.revision,p_lines:linesToSend});
  if(res.error)fail.push(`${r.order_no}(${res.error.message})`);else ok.push(r.order_no);
 }
 return {ok,fail};
}

export default function WorkQueue({db,onInstructed,onOpenWork,isAdmin=false}:{db:SupabaseClient;onInstructed:()=>Promise<void>;onOpenWork:(productionOrderId:string)=>void;isAdmin?:boolean}){
 // 공정 목록은 공정 마스터(DB)에서: 고르는 버튼은 사용 중인 공정만, 이름은 전체
 const allProcesses=useProcesses();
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
 const [noneMenu,setNoneMenu]=useState(false);
 const [reasonMenu,setReasonMenu]=useState(false); // 일괄 '구분'(공정은 그대로) 고르기 열림 // 일괄 '공정 없음' 구분 고르기 열림
 const [openNotes,setOpenNotes]=useState<Set<number>>(new Set());
 const [openGroups,setOpenGroups]=useState<Set<string>>(new Set()); // 하위공정 버튼을 연 품목·공정('품목번호:cut', 일괄은 'batch:cut')
 const groupOpen=(key:string)=>new Set([...openGroups].filter(k=>k.startsWith(key+':')).map(k=>k.slice(key.length+1)));
 const setGroupOpen=(key:string)=>(code:string,on:boolean)=>setOpenGroups(old=>{const n=new Set(old);if(on)n.add(key+':'+code);else n.delete(key+':'+code);return n;});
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
  setPicked(new Set());setOpenNotes(new Set());setOpenGroups(new Set());setBatch([]);setDirty(false);
  if(d.plan&&!saved)setMessage('발주서 내용이 바뀌어 이전에 저장한 공정을 불러오지 않았습니다. 다시 지정해 주세요.');
  else if(!saved&&d.lines.some(item=>item.template))setMessage('품목별 기본 공정(템플릿)을 불러왔습니다. 확인 후 저장하세요.');
 }
 function closeDetail(){
  if(dirty&&!window.confirm('저장하지 않은 변경이 있습니다. 닫을까요?'))return;
  setDetail(null);setPlans([]);setMessage('');setMissing([]);void loadList();
 }
 function update(i:number,next:Partial<Plan>){setPlans(old=>old.map((p,k)=>k===i?{...p,...next}:p));setDirty(true);setMissing(m=>m.filter(n=>n!==i));}
 // 품목 공정 순서 바꾸기(세부 설정): dir -1 앞으로, +1 뒤로
 function moveStage(i:number,k:number,dir:number){const p=plans[i];const j=k+dir;if(j<0||j>=p.stages.length)return;const next=[...p.stages];[next[k],next[j]]=[next[j],next[k]];update(i,{stages:next});}
 function applyBatch(kind:'stages'|'none'|'template'|'clear'|'reason',reason=''){
  setNoneMenu(false);setReasonMenu(false);
  if(!picked.size){setMessage('먼저 품목을 선택하세요.');return;}
  if(kind==='stages'&&!batch.length){setMessage('일괄 적용할 공정을 고르세요.');return;}
  if(kind==='stages'&&batch.some(s=>groupCodes(allProcesses).has(s))){setMessage('절단은 하위공정(샤링·레이저·NCT)을 골라야 합니다.');return;}
  setPlans(old=>old.map((p,i)=>{if(!picked.has(i)||!detail)return p;
   if(kind==='stages')return {...p,none:false,stages:[...batch]};
   if(kind==='reason')return {...p,noneReason:reason};
   if(kind==='none')return {...p,none:true,noneReason:reason||p.noneReason,stages:[]};
   if(kind==='clear')return {...p,none:false,noneReason:'',stages:[]};
   const t=emptyPlan(detail.lines[i]);return {...p,none:false,stages:t.stages,productionUnit:t.productionUnit,factor:t.factor};}));
  setDirty(true);setMissing([]);setPicked(new Set()); // 적용한 품목은 선택 해제
  setMessage(`${picked.size}개 품목에 ${kind==='reason'?(reason?'구분 '+reason+'을':'구분 해제를'):kind==='stages'?batch.map(s=>stageName[s]).join('·')+' 공정을':kind==='none'?'공정 없음'+(reason?'('+reason+')':'')+'을':kind==='clear'?'미지정을':'기본 공정을'} 적용했습니다. 저장해야 반영됩니다.`);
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
  if(!STAGE_MODE){
   if(dirty&&!window.confirm('저장하지 않은 변경(구분·특이사항)이 있습니다. 그대로 작업지시에 반영됩니다. 계속할까요?'))return;
   if(!window.confirm(`${detail.order_no} 작업지시를 실행합니다.\n\n- 품목 ${plans.length}개\n- 작업지시 후에는 작업대기에서 빠지고 작업지시서에 추가됩니다.\n- 수량·규격 수정은 작업지시 전에 발주서 조회 > 수정에서 하세요.\n\n계속할까요?`))return;
   const payload=toPayload(plans.map((p,i)=>simplePlan(p,detail.lines[i])));
   lock.current=true;setBusy(true);setMessage('');
   try{
    const {data,error}=await db.rpc('instruct_mes_work_order',{p_order_id:detail.id,p_revision:detail.revision,p_lines:payload});
    if(error)throw new Error(error.message);
    setDirty(false);await onInstructed();setDone({orderNo:detail.order_no,id:String(data)});setDetail(null);setPlans([]);await loadList();
   }catch(e:any){setMessage('작업지시 실패: '+(e?.message||e)+' (작업대기 상태는 그대로입니다)');}
   finally{lock.current=false;setBusy(false);}
   return;
  }
  const unset=plans.map((p,i)=>lineState(p)==='unset'?i:-1).filter(i=>i>=0);
  if(unset.length){setMissing(unset);const sub=unset.filter(i=>needsSub(plans[i]));setMessage((sub.length?`절단 하위공정(샤링·레이저·NCT)을 고르지 않은 품목: ${sub.map(i=>i+1).join(', ')}번. `:'')+`공정이 지정되지 않은 품목이 ${unset.length}개 있습니다(${unset.map(i=>i+1).join(', ')}번). 공정을 고르거나 '공정 없음'으로 지정해야 작업지시할 수 있습니다.`);return;}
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
  const targets=STAGE_MODE?picked.filter(r=>statusOf(r)==='done'&&!r.plan_stale):picked.filter(r=>!r.removed_at);
  if(!targets.length){setMessage('선택한 발주서 중 공정 지정이 끝난 발주서가 없습니다. 공정 지정 완료된 발주서만 작업지시할 수 있습니다.');return;}
  if(!window.confirm((picked.length>targets.length?`※ 공정 지정이 덜 끝난 ${picked.length-targets.length}건은 빼고 진행합니다.

`:'')+`선택한 발주서 ${targets.length}건을 ${STAGE_MODE?'저장된 공정대로 ':''}작업지시합니다.\n\n${targets.map(r=>'- '+r.order_no+' '+(r.customer||'')).join('\n')}\n\n작업지시 후에는 작업대기에서 빠지고 작업지시서에 추가됩니다. 계속할까요?`))return;
  lock.current=true;setBusy(true);setMessage('');setDone(null);
  const ok:string[]=[],fail:string[]=[];let lastId='';
  try{
   for(const r of targets){
    const {data,error}=await db.rpc('get_mes_work_order',{p_order_id:r.id});
    const d=data as Detail|null;
    if(error||!d){fail.push(`${r.order_no}(불러오기 실패)`);continue;}
    const saved=d.plan&&d.plan.revision===d.revision&&Array.isArray(d.plan.lines)&&d.plan.lines.length===d.lines.length?d.plan.lines:null;
    if(STAGE_MODE&&(!saved||saved.some((x,i)=>lineState(normalize(x,d.lines[i]))==='unset'))){fail.push(`${r.order_no}(공정 미지정 품목 있음)`);continue;}
    const linesToSend=STAGE_MODE?saved:toPayload(d.lines.map((item,i)=>simplePlan(saved?normalize(saved[i],item):emptyPlan(item),item)));
    const res=await db.rpc('instruct_mes_work_order',{p_order_id:r.id,p_revision:d.revision,p_lines:linesToSend});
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
 const readyCount=STAGE_MODE?listRows.filter(r=>chosen[r.id]&&statusOf(r)==='done'&&!r.plan_stale).length:listRows.filter(r=>chosen[r.id]&&!r.removed_at).length;
 const setCount=plans.filter(p=>lineState(p)!=='unset').length;
 const allPicked=plans.length>0&&picked.size===plans.length;

 if(detail)return <section className="wq wq-detail" aria-label={STAGE_MODE?'작업공정 지정':'작업지시 전 품목 확인'}>
  <div className="wq-detail-head">
   <button type="button" className="secondary" disabled={busy} onClick={closeDetail}>← 작업대기 목록</button>
   <div><h2>{detail.order_no}</h2><p>{detail.header.customer||'—'} · {detail.header.project||'현장명 없음'}</p></div>
   <dl><div><dt>발주일</dt><dd>{shortDate(detail.header.date)}</dd></div><div><dt>납기일</dt><dd>{shortDate(detail.header.due)}</dd></div><div><dt>품목</dt><dd>{detail.lines.length}개</dd></div>{STAGE_MODE&&<div><dt>공정 지정</dt><dd className={setCount===plans.length?'is-done':''}>{setCount}/{plans.length}</dd></div>}</dl>
  </div>
  {!STAGE_MODE&&<p className="hint wq-simple-hint">품목·수량·규격을 확인하고 작업지시하세요. 수량·규격을 고쳐야 하면 작업지시 전에 <b>발주서 조회 → 발주번호 → 수정</b>에서 고칩니다. 구분(구매품·재고·외주·사급)과 특이사항은 필요할 때만 적습니다.</p>}
  {detail.plan&&<p className="wq-saved">마지막 저장 {dateTime(detail.plan.saved_at)}{detail.plan.saved_by?` · ${detail.plan.saved_by}`:''}{dirty&&<b> · 저장 안 된 변경 있음</b>}</p>}
  <div className="wq-batch" role="group" aria-label="선택 품목 일괄 지정">
   <button type="button" className="secondary wq-pick-all" disabled={busy} aria-pressed={allPicked} onClick={()=>setPicked(allPicked?new Set():new Set(plans.map((_,i)=>i)))}><span className="wq-box" aria-hidden="true">{allPicked?'✓':''}</span>{allPicked?'전체 해제':'전체 선택'}</button>
   <span className="wq-batch-label">선택 {picked.size}개에</span>
   {STAGE_MODE&&<><div className="wq-chips"><StagePicker all={allProcesses} value={batch} onChange={setBatch} open={groupOpen('batch')} onOpen={setGroupOpen('batch')} cls="wq-chip"/></div>
   <button type="button" disabled={busy||!picked.size||!batch.length} onClick={()=>applyBatch('stages')}>공정 일괄 적용</button>
   <span className="wq-none-batch"><button type="button" className="secondary" disabled={busy||!picked.size} aria-expanded={noneMenu} onClick={()=>setNoneMenu(v=>!v)}>공정 없음 ▾</button>
    {noneMenu&&picked.size>0&&<span className="wq-none-menu" role="group" aria-label="일괄 공정 없음 구분">{noneReasons.map(r=><button type="button" key={r} className="secondary" disabled={busy} onClick={()=>applyBatch('none',r)}>{r}</button>)}<button type="button" className="secondary" disabled={busy} onClick={()=>applyBatch('none')}>구분 그대로</button></span>}</span></>}
   <span className="wq-none-batch"><button type="button" className="secondary" disabled={busy||!picked.size} aria-expanded={reasonMenu} onClick={()=>setReasonMenu(v=>!v)}>구분 ▾</button>
    {reasonMenu&&picked.size>0&&<span className="wq-none-menu" role="group" aria-label="일괄 구분(공정은 그대로)">{noneReasons.map(r=><button type="button" key={r} className="secondary" disabled={busy} onClick={()=>applyBatch('reason',r)}>{r}</button>)}<button type="button" className="secondary" disabled={busy} onClick={()=>applyBatch('reason','')}>구분 해제</button></span>}</span>
   {STAGE_MODE&&<><button type="button" className="secondary" disabled={busy||!picked.size} onClick={()=>applyBatch('template')}>기본 공정</button>
   <button type="button" className="secondary" disabled={busy||!picked.size} onClick={()=>applyBatch('clear')}>지정 해제</button></>}
  </div>
  <div className="wq-table-wrap"><table className="wq-lines">
   <colgroup><col style={{width:'50px'}}/><col style={{width:'22%'}}/><col style={{width:'9%'}}/><col/><col style={{width:'132px'}}/></colgroup>
   <thead><tr><th>선택</th><th>품목 / 규격</th><th>수량</th><th>{STAGE_MODE?'작업공정':'구분'}</th><th>{STAGE_MODE?'생산단위 · 특이사항':'특이사항'}</th></tr></thead>
   <tbody>{detail.lines.map((item,i)=>{const p=plans[i];if(!p)return null;const st=lineState(p);const unit=(item.unit||'').toUpperCase();const on=picked.has(i);
    return <React.Fragment key={i}><tr className={(on?'is-selected ':'')+(missing.includes(i)?'is-missing ':'')+'wq-state-'+st}>
     <td className="wq-center"><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${i+1}번 품목 선택`} disabled={busy} onClick={()=>setPicked(old=>{const n=new Set(old);if(n.has(i))n.delete(i);else n.add(i);return n;})}>{i+1}</button></td>
     <td><strong>{item.name}</strong><small>{[item.spec,item.thickness&&(/t$/i.test(item.thickness.trim())?item.thickness.trim():`${item.thickness.trim()}T`)].filter(Boolean).join(' · ')||'—'}</small>{item.code&&<small className="wq-code">{item.code}{item.template?' · 기본공정 있음':''}</small>}</td>
     <td>{item.qty} {item.unit}{item.due&&<small>납기 {shortDate(item.due)}</small>}</td>
     <td>{STAGE_MODE&&<div className="wq-stage-row"><StagePicker all={allProcesses} value={p.stages} onChange={next=>update(i,{none:false,stages:next})} open={groupOpen(String(i))} onOpen={setGroupOpen(String(i))} disabled={busy} cls="wq-stage"/>
      <button type="button" className={'wq-stage wq-none'+(p.none?' is-on':'')} aria-pressed={p.none} disabled={busy} onClick={()=>update(i,{none:!p.none,stages:[]})}>공정 없음</button></div>}
      {!STAGE_MODE&&<select className="wq-reason-select" aria-label={`${i+1}번 품목 구분`} value={p.noneReason} disabled={busy} onChange={e=>update(i,{noneReason:e.target.value})}><option value="">구분 없음</option>{noneReasons.map(r=><option key={r}>{r}</option>)}</select>}
      {STAGE_MODE&&<div className="wq-none-reason" role="group" aria-label={`${i+1}번 품목 구분`}><span className="wq-reason-label">구분</span>{noneReasons.map(r=><button type="button" key={r} className={'wq-stage'+(p.noneReason===r?' is-on':'')} aria-pressed={p.noneReason===r} disabled={busy} onClick={()=>update(i,{noneReason:p.noneReason===r?'':r})}>{r}</button>)}</div>}
      {STAGE_MODE&&<span className={'wq-line-state wq-ls-'+st}>{st==='unset'?(p.noneReason?p.noneReason+' · ':'')+(needsSub(p)?'절단 하위공정(샤링·레이저·NCT)을 고르세요':'미지정'):st==='none'?(p.noneReason?'공정 없음 · '+p.noneReason:'공정 없음(구분을 고를 수 있음)')+' — 작업지시서 아래 공정 없음 품목에 표시':(p.noneReason?p.noneReason+' · ':'')+p.stages.map(s=>stageName[s]).join(' → ')}</span>}</td>
     <td>{STAGE_MODE&&<div className="wq-unit"><select aria-label={`${i+1}번 생산단위`} value={p.productionUnit} disabled={busy} onChange={e=>update(i,{productionUnit:e.target.value,factor:e.target.value===unit?'1':p.factor})}><option value="">단위</option>{units.map(u=><option key={u}>{u}</option>)}</select>
      {p.productionUnit&&p.productionUnit!==unit&&<input aria-label={`${i+1}번 환산값`} inputMode="decimal" placeholder="환산" value={p.factor} disabled={busy} onChange={e=>update(i,{factor:e.target.value})}/>}</div>}
      <button type="button" className={'secondary wq-note-btn'+(p.note||Object.values(p.stageNotes).some(Boolean)?' has-note':'')} disabled={busy} aria-expanded={openNotes.has(i)} onClick={()=>setOpenNotes(old=>{const n=new Set(old);if(n.has(i))n.delete(i);else n.add(i);return n;})}>{STAGE_MODE?(openNotes.has(i)?'세부 설정 닫기':p.note||Object.values(p.stageNotes).some(Boolean)?'세부 설정 ✎':'세부 설정 +'):(openNotes.has(i)?'특이사항 닫기':p.note?'특이사항 ✎':'특이사항 +')}</button></td>
    </tr>
    {openNotes.has(i)&&<tr className="wq-note-row"><td/><td colSpan={4}>
     {STAGE_MODE&&!p.none&&p.stages.length>1&&<div className="wq-order" role="group" aria-label={`${i+1}번 공정 순서`}><span>공정 순서</span><ol>{p.stages.map((s,k)=><li key={s}><b>{k+1}</b>{stageName[s]||s}
      <button type="button" className="secondary" aria-label={`${stageName[s]} 앞으로`} disabled={busy||k===0} onClick={()=>moveStage(i,k,-1)}>◀</button>
      <button type="button" className="secondary" aria-label={`${stageName[s]} 뒤로`} disabled={busy||k===p.stages.length-1} onClick={()=>moveStage(i,k,1)}>▶</button></li>)}</ol></div>}
     <label>세부작업 내용 · 특이사항<textarea rows={2} maxLength={1000} value={p.note} disabled={busy} onChange={e=>update(i,{note:e.target.value})} placeholder="예: 도면 2번 기준, 모서리 R가공"/></label>
     {STAGE_MODE&&!p.none&&p.stages.length>0&&<div className="wq-stage-notes">{p.stages.map(s=><label key={s}>{stageName[s]} 작업 특이사항<input maxLength={500} value={p.stageNotes[s]||''} disabled={busy} onChange={e=>update(i,{stageNotes:{...p.stageNotes,[s]:e.target.value}})}/></label>)}</div>}
    </td></tr>}</React.Fragment>;})}</tbody>
  </table></div>
  <p role="status" className="wq-message">{message}</p>
  <div className="wq-actions">
   <button type="button" className="secondary wq-save" disabled={busy} onClick={()=>void save()}>저장</button>
   <button type="button" className="wq-instruct" disabled={busy} onClick={()=>void instruct()}>작업지시 <span>{STAGE_MODE?`${setCount}/${plans.length}`:`${plans.length}품목`}</span></button>
  </div>
 </section>;

 return <section className="wq order-lookup mes-lookup-section" aria-label="작업대기">
  <div className="row"><h2>작업대기</h2><button type="button" className="secondary" disabled={loading||busy} onClick={()=>void loadList()}>새로고침</button></div>
  <p className="hint">발주서 조회에서 작업대기로 보낸 발주서입니다. {STAGE_MODE?'발주번호를 누르면 품목별 작업공정을 지정·저장할 수 있고, 공정 지정이 끝난 발주서는 선택해서 바로 작업지시할 수 있습니다.':'발주번호를 누르면 품목·수량·규격을 확인할 수 있습니다. 확인이 끝난 발주서는 번호를 골라 바로 작업지시합니다(공정 지정 없음).'}</p>
  {done&&<div className="wq-done" role="status"><span><b>{done.orderNo}</b> 작업지시 완료 — 작업지시서에 추가되었습니다.</span><button type="button" onClick={()=>onOpenWork(done.id)}>작업지시서 보기</button></div>}
  <div className="mes-lookup-tools">
   <input aria-label="발주번호 검색" placeholder="발주번호 검색" value={qNo} onChange={e=>setQNo(e.target.value)}/>
   <input aria-label="거래처 검색" placeholder="거래처 검색" value={qCustomer} onChange={e=>setQCustomer(e.target.value)}/>
   <input aria-label="프로젝트 검색" placeholder="프로젝트 검색" value={qProject} onChange={e=>setQProject(e.target.value)}/>
   <span>전체 {counts.all.toLocaleString()}건</span>
  </div>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="공정 지정 상태">{(STAGE_MODE?['all','none','partial','done','removed'] as const:['all','removed'] as const).map(k=><button type="button" key={k} className={'shipment-status-pill'+(filter===k?' active':'')} aria-pressed={filter===k} onClick={()=>{setFilter(k);setChosen({});}}>{k==='all'?'전체':k==='removed'?'삭제됨':statusLabel[k].replace('공정 ','')} <span className="shipment-pill-count">{counts[k]}</span></button>)}</div>
   <div className="shipment-bulk">
    <label><input type="checkbox" checked={listRows.length>0&&chosenCount===listRows.length} disabled={busy||!listRows.length} onChange={e=>setChosen(old=>({...old,...Object.fromEntries(listRows.map(r=>[r.id,e.target.checked]))}))}/> 전체 선택 ({chosenCount}/{listRows.length})</label>
    {filter==='removed'
     ?<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!chosenCount} onClick={()=>void removeOrRestore('restore')}>{`선택 ${chosenCount}건 되살리기`}</button>
     :<><button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!readyCount} title={STAGE_MODE?'공정 지정이 끝난 발주서만 작업지시됩니다':'고른 발주서를 작업지시합니다'} onClick={()=>void instructChosen()}>{`선택 ${readyCount}건 작업지시`}</button>
      <button type="button" className="shipment-status-pill shipment-bulk-pill wq-remove-pill" disabled={busy||!chosenCount} onClick={()=>void removeOrRestore('remove')}>{`선택 ${chosenCount}건 삭제`}</button></>}
    {isAdmin&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-admin-delete" disabled={busy||!chosenCount} title="관리자: 되살릴 수 없게 완전히 지웁니다" onClick={()=>void purge()}>{`선택 ${chosenCount}건 완전 삭제`}</button>}
   </div>
  </div>
  <p role="status" className="wq-message">{!detail&&message}</p>
  <div className="mes-lookup-result">조회 결과 <strong>{listRows.length.toLocaleString()}</strong>건 <span>· 발주번호 최신순</span></div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table wq-queue-table">
   <colgroup><col style={{width:'62px'}}/><col style={{width:'108px'}}/><col style={{width:'130px'}}/><col style={{width:'180px'}}/><col/><col style={{width:'80px'}}/></colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>발주번호</th><th>{STAGE_MODE?'공정 지정':'상태'}</th><th>거래처명</th><th>프로젝트명</th><th>납기일자</th></tr></thead>
   <tbody>{listRows.map((r,index)=>{const st=statusOf(r);const on=!!chosen[r.id];return <tr key={r.id} className={'mes-lookup-row'+(on?' is-selected':'')}>
    <td><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${index+1}번 ${r.order_no} 발주서 ${on?'선택 해제':'선택'}`} title={`${index+1}번 발주서 선택`} disabled={busy} onClick={()=>setChosen(old=>({...old,[r.id]:!old[r.id]}))}>{index+1}</button></td>
    <td><button type="button" className="mes-lookup-link" title={STAGE_MODE?'작업공정 지정 열기':'품목 확인 열기'} disabled={busy||!!r.removed_at} onClick={()=>void openDetail(r.id)}>{r.order_no}</button></td>
    <td>{STAGE_MODE?<span className={'wq-badge wq-badge-'+st}>{statusLabel[st].replace('공정 ','')}{st==='partial'?` ${r.set_count}/${r.line_count}`:''}</span>:<span className="wq-badge wq-badge-none">작업지시 대기 · {r.line_count}품목</span>}{STAGE_MODE&&r.plan_stale&&<small className="wq-warn">발주서 변경됨 · 재지정 필요</small>}{r.removed_at&&<small className="wq-warn">삭제됨 {dateTime(r.removed_at)}</small>}</td>
    <td className="mes-lookup-customer">{r.customer||'거래처 미등록'}</td><td>{r.project||'—'}</td><td className="mes-lookup-nowrap mes-lookup-due" title={r.due||''}>{shortDate(r.due)}</td>
   </tr>;})}</tbody>
  </table>
  {!loading&&!listRows.length&&<div className="mes-lookup-empty">{filter==='removed'?'삭제한 발주서가 없습니다.':counts.all?'조건에 맞는 발주서가 없습니다.':'작업대기 중인 발주서가 없습니다.'}</div>}
  {loading&&<div className="mes-lookup-empty">불러오는 중…</div>}</div>
 </section>;
}
