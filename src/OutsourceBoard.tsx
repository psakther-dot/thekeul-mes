import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './outsourceBoard.css';
import type {FieldActors} from './FieldWorkOrder';
import {useProcesses} from './processes';

// 외주 공정(도금·도장 등) 반출·입고 (생산공정 개선 5단계)
// DB: supabase/migrations/20261213180000_outsource_moves.sql
//  반출대기 = 앞 공정 완료수량 − 반출수량, 처리중 = 반출 − 입고, 입고 = 그 공정 생산실적(입고하면 실적 자동 등록)
// 입고 취소는 작업지시서 화면의 실적 취소(수정)로 한다 → 다시 처리중이 된다.

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;shipment_status?:string};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;thickness:string;order_qty:number;production_unit:string;factor:number};
type Stage={line_id:string;stage:string;sort_order:number};
type Move={id:string;line_id:string;stage:string;kind:'out'|'out_cancel';qty:number;vendor:string|null;note:string|null;worker_id:string|null;created_at:string};
type Props={db:SupabaseClient;orders:Order[];lines:Line[];stages:Stage[];done:(lineId:string,stage:string)=>number;
 actors:FieldActors;canWriteStage:(code:string)=>boolean;refresh:()=>Promise<void>;onOpenDispatch?:()=>void};
type Tab='out'|'proc'|'in';
const round=(n:number)=>Math.round(n*1000)/1000;
const fmt=(n:number)=>round(n).toLocaleString('ko-KR',{maximumFractionDigits:3});
const workerKey='mes-field-worker'; // 현장 화면과 같은 처리자 기억
const stageKey='mes-outsource-stage';

export default function OutsourceBoard({db,orders,lines,stages,done,actors,canWriteStage,refresh,onOpenDispatch}:Props){
 const processes=useProcesses();
 const names=useMemo(()=>Object.fromEntries(processes.map(p=>[p.code,p.name])),[processes]);
 const outs=processes.filter(p=>p.kind==='outsource'&&p.active);
 const [stage,setStageState]=useState(()=>{try{return localStorage.getItem(stageKey)||'';}catch{return '';}});
 const cur=outs.find(p=>p.code===stage)?.code??outs[0]?.code??'';
 const setStage=(c:string)=>{setStageState(c);setPicked(new Set());setQty({});try{localStorage.setItem(stageKey,c);}catch{/* 선택 사항 */}};
 const [tab,setTab]=useState<Tab>('out');
 const [moves,setMoves]=useState<Move[]>([]);
 const [search,setSearch]=useState('');
 const [picked,setPicked]=useState<Set<string>>(new Set());
 const [qty,setQty]=useState<Record<string,string>>({});
 const [vendor,setVendor]=useState('');
 const [reason,setReason]=useState('');
 const [workerId,setWorkerIdState]=useState(()=>{try{return localStorage.getItem(workerKey)||'';}catch{return '';}});
 const setWorkerId=(id:string)=>{setWorkerIdState(id);try{localStorage.setItem(workerKey,id);}catch{/* 선택 사항 */}};
 const [msg,setMsg]=useState('');
 const [busy,setBusy]=useState(false);

 async function loadMoves(){
  const {data,error}=await db.from('mes_outsource_moves').select('id,line_id,stage,kind,qty,vendor,note,worker_id,created_at').order('created_at',{ascending:false});
  if(error){setMsg('반출 기록을 읽지 못했습니다: '+error.message);return;}
  setMoves((data??[]) as Move[]);
 }
 useEffect(()=>{void loadMoves();},[]);
 useEffect(()=>{try{setVendor(localStorage.getItem('mes-outsource-vendor:'+cur)||'');}catch{setVendor('');}},[cur]);

 const canWrite=!!cur&&canWriteStage(cur);
 const ws=actors.workstations.find(w=>w.processes.includes(cur));
 const activeWorker=actors.workers.find(w=>w.id===workerId);
 const needWorker=!!ws&&actors.workers.length>0;

 // 품목별 수량
 const flow=new Map<string,Stage[]>();
 for(const s of stages){const l=flow.get(s.line_id)??[];l.push(s);flow.set(s.line_id,l);}
 for(const l of flow.values())l.sort((a,b)=>a.sort_order-b.sort_order);
 const orderOf=new Map(orders.map(o=>[o.id,o]));
 const shippedOf=(lineId:string)=>round(moves.filter(m=>m.line_id===lineId&&m.stage===cur).reduce((n,m)=>n+(m.kind==='out'?1:-1)*Number(m.qty),0));
 const q=search.trim().toLowerCase();
 const rows=lines.flatMap(line=>{
  const list=flow.get(line.id)??[];
  const i=list.findIndex(s=>s.stage===cur);
  const order=orderOf.get(line.order_id);
  if(i<0||!order)return [];
  const ready=Number(line.factor)>0&&!!line.production_unit?.trim();
  const plan=ready?round(Number(line.order_qty)/Number(line.factor)):0;
  const prev=i>0?list[i-1].stage:null,next=list[i+1]?.stage??null;
  const prevDone=prev?round(done(line.id,prev)):plan;
  const shipped=shippedOf(line.id),received=round(done(line.id,cur));
  const waitOut=ready?round(Math.max(0,Math.min(plan,prevDone)-Math.max(shipped,received))):0;
  const inProc=round(Math.max(0,shipped-received));
  if(q&&!(order.order_no+' '+order.customer+' '+order.project+' '+line.item_name+' '+line.spec).toLowerCase().includes(q))return [];
  return [{line,order,ready,plan,prev,next,prevDone,shipped,received,waitOut,inProc}];
 });
 type Row=typeof rows[number];
 const lists:Record<Tab,Row[]>={
  out:rows.filter(r=>r.waitOut>0),
  proc:rows.filter(r=>r.inProc>0),
  in:rows.filter(r=>r.received>0&&r.order.shipment_status!=='shipped'),
 };
 const due=(r:Row)=>r.order.due_date||'9999-12-31';
 const shown=lists[tab].slice().sort((a,b)=>due(a).localeCompare(due(b))||a.order.order_no.localeCompare(b.order.order_no)||a.line.line_no-b.line.line_no);
 const maxOf=(r:Row)=>tab==='out'?r.waitOut:tab==='proc'?r.inProc:0;
 const qtyOf=(r:Row)=>{const v=qty[tab+':'+r.line.id];return v===undefined?maxOf(r):Number(v);};
 const key=(r:Row)=>tab+':'+r.line.id;
 const pickedRows=shown.filter(r=>picked.has(key(r)));
 const allPicked=shown.length>0&&pickedRows.length===shown.length;
 const toggle=(r:Row)=>setPicked(old=>{const n=new Set(old);if(n.has(key(r)))n.delete(key(r));else n.add(key(r));return n;});

 async function run(kind:'ship'|'receive'|'cancel'){
  if(busy||!pickedRows.length)return;
  if(needWorker&&!activeWorker){setMsg('처리자(작업자)를 먼저 고르세요.');return;}
  if(kind==='cancel'&&reason.trim().length<2){setMsg('반출 취소 사유를 두 글자 이상 입력하세요.');return;}
  for(const r of pickedRows){const n=qtyOf(r);if(!Number.isFinite(n)||n<=0||n!==round(n)||n>maxOf(r)+1e-9){setMsg(`${r.order.order_no} ${r.line.line_no}번: 수량은 0보다 크고 ${fmt(maxOf(r))} 이하로 입력하세요.`);return;}}
  setBusy(true);setMsg('');
  const actor={p_workstation_id:ws?.id??null,p_worker_id:activeWorker?.id??null};
  let ok=0,err='';
  for(const r of pickedRows){
   const base={p_line_id:r.line.id,p_stage:cur,p_qty:qtyOf(r),...actor};
   const {error}=kind==='ship'?await db.rpc('ship_outsource',{...base,p_vendor:vendor||null,p_note:null})
    :kind==='receive'?await db.rpc('receive_outsource',base)
    :await db.rpc('cancel_outsource_ship',{...base,p_reason:reason.trim()});
   if(error){err=`${r.order.order_no} ${r.line.line_no}번: ${error.message}`;break;}
   ok++;
  }
  if(kind==='ship'&&vendor)try{localStorage.setItem('mes-outsource-vendor:'+cur,vendor);}catch{/* 선택 사항 */}
  await loadMoves();
  try{await refresh();}catch{err+=(err?' · ':'')+'화면을 새로고침해 확인하세요.';}
  const label={ship:'반출',receive:'입고(실적 자동 등록)',cancel:'반출 취소'}[kind];
  setMsg((ok?`${ok}품목 ${label}했습니다.`:'')+(err?(ok?' 이후 중단 · ':'')+err:''));
  setPicked(new Set());setQty({});if(kind==='cancel')setReason('');
  setBusy(false);
 }

 const workerName=(id:string|null)=>actors.workers.find(w=>w.id===id)?.name;
 const lineOf=new Map(lines.map(l=>[l.id,l]));
 const history=moves.filter(m=>m.stage===cur).slice(0,40);

 if(!outs.length)return <section className="os"><h2>외주 반출·입고</h2><p>외주 공정이 없습니다. 관리자 메뉴 "공정·작업장 설정"에서 공정 구분을 "외주"로 지정하세요.</p></section>;
 return <section className="os" aria-label="외주 반출·입고">
  <div className="row"><h2>외주 반출·입고</h2><button type="button" className="secondary" disabled={busy} onClick={()=>{void loadMoves();void refresh();}}>새로고침</button></div>
  <div className="os-stages" role="group" aria-label="외주 공정">{outs.map(p=><button type="button" key={p.code} className={cur===p.code?'':'secondary'} aria-pressed={cur===p.code} onClick={()=>setStage(p.code)}>{p.name}</button>)}</div>
  {canWrite&&(ws||actors.workers.length>0)&&<div className="os-worker" role="group" aria-label="처리자">
   <span>처리자</span>
   <select value={activeWorker?.id??''} disabled={busy} onChange={e=>setWorkerId(e.target.value)}>
    <option value="">{needWorker?'이름을 고르세요':'(선택 안 함)'}</option>{actors.workers.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select>
   {ws&&<small>{ws.name}</small>}
  </div>}
  <div className="os-tabs" role="tablist" aria-label="상태">
   {([['out','반출대기'],['proc','처리중'],['in','입고완료']] as [Tab,string][]).map(([t,l])=><button type="button" role="tab" key={t} aria-selected={tab===t} className={tab===t?'':'secondary'} onClick={()=>{setTab(t);setPicked(new Set());}}>{l}<b>{lists[t].length}</b></button>)}
  </div>
  <div className="os-tools">
   <input type="search" aria-label="검색" placeholder="발주번호 / 거래처 / 품명·규격" value={search} onChange={e=>setSearch(e.target.value)}/>
   {canWrite&&tab==='out'&&<label className="os-vendor">업체<input value={vendor} placeholder="외주 업체(선택)" onChange={e=>setVendor(e.target.value)}/></label>}
   {canWrite&&tab==='proc'&&<label className="os-vendor">취소 사유<input value={reason} placeholder="반출 취소 때만" onChange={e=>setReason(e.target.value)}/></label>}
  </div>
  {!canWrite&&<p className="os-readonly">조회 전용 · {names[cur]} 처리 권한이 없습니다(관리자: 작업장 처리 계정 연결)</p>}
  <div className="os-scroll"><table className="os-table">
   <thead><tr>{canWrite&&tab!=='in'&&<th className="os-check"><input type="checkbox" aria-label="전체 선택" checked={allPicked} disabled={busy||!shown.length} onChange={()=>setPicked(allPicked?new Set():new Set(shown.map(key)))}/></th>}
    <th>발주번호 · 거래처</th><th>품목</th><th>수량</th><th>앞 공정</th><th>반출대기</th><th>처리중</th><th>입고</th>{tab==='in'?<th>다음</th>:canWrite&&<th>{tab==='out'?'반출 수량':'입고·취소 수량'}</th>}</tr></thead>
   <tbody>{shown.map(r=><tr key={r.line.id} className={picked.has(key(r))?'is-picked':''}>
    {canWrite&&tab!=='in'&&<td className="os-check"><input type="checkbox" aria-label={r.order.order_no+' '+r.line.line_no+'번 선택'} checked={picked.has(key(r))} disabled={busy} onChange={()=>toggle(r)}/></td>}
    <td><b>{r.order.order_no}</b><small>{r.order.customer}{r.order.due_date?' · 납기 '+r.order.due_date.slice(5):''}</small></td>
    <td><b>{r.line.line_no}. {r.line.item_name}</b><small>{[r.line.thickness,r.line.spec].filter(Boolean).join(' · ')}</small></td>
    <td>{r.ready?fmt(r.plan):'환산 확인'}<small>{r.line.production_unit}</small></td>
    <td>{r.prev?<>{names[r.prev]||r.prev}<small>완료 {fmt(r.prevDone)}</small></>:<small>첫 공정</small>}</td>
    <td className="os-num">{fmt(r.waitOut)}</td><td className="os-num">{fmt(r.inProc)}</td><td className="os-num">{fmt(r.received)}</td>
    {tab==='in'?<td>{r.received<r.plan-1e-9?<small>남은 {fmt(r.plan-r.received)}</small>:r.next?<small>{names[r.next]||r.next} {outs.some(p=>p.code===r.next)?'반출대기':'작업 대기'}</small>:<small className="os-ready">출고대기</small>}</td>
     :canWrite&&<td><input className="os-qty" inputMode="decimal" aria-label="수량" value={qty[key(r)]??String(maxOf(r))} disabled={busy} onChange={e=>{setQty(o=>({...o,[key(r)]:e.target.value.replace(/[^0-9.]/g,'')}));if(!picked.has(key(r)))toggle(r);}}/></td>}
   </tr>)}{!shown.length&&<tr><td colSpan={10}>{tab==='out'?'반출할 품목이 없습니다(앞 공정 완료분이 생기면 여기 나옵니다).':tab==='proc'?'외주 처리중인 품목이 없습니다.':'입고된 품목이 없습니다.'}</td></tr>}</tbody>
  </table></div>
  {canWrite&&tab!=='in'&&<div className="os-actions">
   {tab==='out'&&<button type="button" disabled={busy||!pickedRows.length} onClick={()=>void run('ship')}>{busy?'처리 중…':`선택 반출 ${pickedRows.length}`}</button>}
   {tab==='proc'&&<><button type="button" disabled={busy||!pickedRows.length} onClick={()=>void run('receive')}>{busy?'처리 중…':`선택 입고 ${pickedRows.length}`}</button>
    <button type="button" className="secondary" disabled={busy||!pickedRows.length} onClick={()=>void run('cancel')}>선택 반출 취소</button></>}
  </div>}
  {tab==='in'&&onOpenDispatch&&<div className="os-actions"><button type="button" className="secondary" onClick={onOpenDispatch}>출고요청 화면으로</button><small>입고 취소는 작업지시서에서 {names[cur]} 실적 "수정"으로 합니다.</small></div>}
  <p className="os-msg" role="status">{msg}</p>
  <details className="os-history"><summary>{names[cur]} 반출 기록 (최근 {history.length}건)</summary>
   <ul>{history.map(m=>{const l=lineOf.get(m.line_id);const o=l&&orderOf.get(l.order_id);return <li key={m.id}>
    {new Date(m.created_at).toLocaleString('ko-KR')} · <b>{m.kind==='out'?'반출':'반출 취소'}</b> {fmt(Number(m.qty))} · {o?.order_no} {l?.line_no}번 {l?.item_name}{m.vendor?' · '+m.vendor:''}{m.note?' · '+m.note:''}{workerName(m.worker_id)?' · '+workerName(m.worker_id):''}</li>;})}</ul>
  </details>
 </section>;
}
