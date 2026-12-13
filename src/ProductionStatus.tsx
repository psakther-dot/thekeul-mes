import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './productionStatus.css';
import {useProcesses} from './processes';

// 생산현황 (생산공정 개선 6단계): 주문별·품목별·공정별·작업장별·작업자별·납기별
// - 수량은 생산단위 기준. 단위가 다른 품목은 더하지 않고 단위별로 따로 보여 준다.
// - 상위 공정(절단)은 하위 공정(샤링·레이저·NCT, 예전 '절단' 지정 포함)을 품목당 한 번만 센다:
//   계획은 품목 1번, 완료는 그 품목의 절단 계열 공정 중 가장 적게 끝난 수량(모두 거친 수량) → 이중 합산 없음.
// - 작업장·작업자별은 기간 안에 등록된 실적(− 취소)으로 본다(4단계 이후 작업장·처리자가 기록된 실적).

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;shipment_status?:string};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;thickness:string;order_qty:number;production_unit:string;factor:number};
type Stage={line_id:string;stage:string;sort_order:number};
type Rec={line_id:string;stage:string;qty:number;created_at:string;workstation_id:string|null;worker_id:string|null};
type Props={db:SupabaseClient;orders:Order[];lines:Line[];stages:Stage[];done:(lineId:string,stage:string)=>number;onOpenWork?:(orderId:string)=>void};
type View='order'|'item'|'process'|'ws'|'worker'|'due';
const views:[View,string][]=[['order','주문별'],['item','품목별'],['process','공정별'],['ws','작업장별'],['worker','작업자별'],['due','납기별']];
const round=(n:number)=>Math.round(n*1000)/1000;
const fmt=(n:number)=>round(n).toLocaleString('ko-KR',{maximumFractionDigits:3});
const pct=(n:number)=>Math.floor(n*100)+'%';
const day=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
// 단위별 합계: {EA:10, M:3.5} → "10 EA · 3.5 M"
const addUnit=(m:Record<string,number>,unit:string,q:number)=>{const u=unit||'?';m[u]=round((m[u]??0)+q);return m;};
const units=(m:Record<string,number>)=>Object.entries(m).filter(([,q])=>Math.abs(q)>1e-9).map(([u,q])=>fmt(q)+' '+u).join(' · ')||'0';
const viewKey='mes-status-view';

export default function ProductionStatus({db,orders,lines,stages,done,onOpenWork}:Props){
 const processes=useProcesses();
 const names=useMemo(()=>Object.fromEntries(processes.map(p=>[p.code,p.name])),[processes]);
 const [view,setViewState]=useState<View>(()=>{try{const v=localStorage.getItem(viewKey);if(views.some(([k])=>k===v))return v as View;}catch{/* 선택 사항 */}return 'order';});
 const setView=(v:View)=>{setViewState(v);try{localStorage.setItem(viewKey,v);}catch{/* 선택 사항 */}};
 const [search,setSearch]=useState('');
 const [withShipped,setWithShipped]=useState(false);
 const today=day(new Date());
 const [from,setFrom]=useState(today);
 const [to,setTo]=useState(today);
 const [recs,setRecs]=useState<{entries:Rec[];corrections:Rec[]}>({entries:[],corrections:[]});
 const [wsNames,setWsNames]=useState<{id:string;name:string;processes:string[]}[]>([]);
 const [workerNames,setWorkerNames]=useState<Record<string,string>>({});
 const [msg,setMsg]=useState('');

 // 작업장·작업자별: 기간 실적·취소를 따로 읽는다
 useEffect(()=>{
  if(view!=='ws'&&view!=='worker')return;
  let live=true;
  const start=new Date(from+'T00:00:00').toISOString(),end=new Date(new Date(to+'T00:00:00').getTime()+86400000).toISOString();
  const cols='line_id,stage,qty,created_at,workstation_id,worker_id';
  void Promise.all([
   db.from('production_entries').select(cols).gte('created_at',start).lt('created_at',end),
   db.from('production_corrections').select(cols).gte('created_at',start).lt('created_at',end),
   db.from('mes_workstations').select('id,name,sort_order').order('sort_order').order('name'),
   db.from('mes_workstation_processes').select('workstation_id,process_code'),
   db.from('mes_workers').select('id,name')]).then(([e,c,w,wp,k])=>{
   if(!live)return;
   const err=e.error||c.error||w.error||wp.error||k.error;
   setMsg(err?'실적을 읽지 못했습니다: '+err.message:'');
   setRecs({entries:(e.data??[]) as Rec[],corrections:(c.data??[]) as Rec[]});
   setWsNames((w.data??[]).map(x=>({id:x.id,name:x.name,processes:(wp.data??[]).filter(y=>y.workstation_id===x.id).map(y=>y.process_code)})));
   setWorkerNames(Object.fromEntries((k.data??[]).map(x=>[x.id,x.name])));
  });
  return()=>{live=false;};
 },[view,from,to]);

 // 품목별 공정 흐름과 진행
 const flow=new Map<string,string[]>();
 {const tmp=new Map<string,Stage[]>();for(const s of stages){const l=tmp.get(s.line_id)??[];l.push(s);tmp.set(s.line_id,l);}
  for(const [id,l] of tmp)flow.set(id,l.sort((a,b)=>a.sort_order-b.sort_order).map(s=>s.stage));}
 const orderOf=new Map(orders.map(o=>[o.id,o]));
 const lineOf=new Map(lines.map(l=>[l.id,l]));
 const q=search.trim().toLowerCase();
 const items=lines.flatMap(line=>{
  const list=flow.get(line.id);const order=orderOf.get(line.order_id);
  if(!list?.length||!order)return [];
  if(!withShipped&&order.shipment_status==='shipped')return [];
  const ready=Number(line.factor)>0&&!!line.production_unit?.trim();
  const plan=ready?round(Number(line.order_qty)/Number(line.factor)):0;
  const per=list.map(code=>{const d=round(Math.min(plan,done(line.id,code)));return {code,done:d,ok:ready&&d>=plan-1e-9};});
  const progress=ready&&plan>0?per.reduce((n,s)=>n+s.done/plan,0)/per.length:0;
  const current=per.find(s=>!s.ok);
  const state=!ready?'unset':!current?'complete':per.some(s=>s.done>0)?'working':'waiting';
  return [{line,order,ready,plan,per,progress,current:current?.code??null,state}];
 });
 type Item=typeof items[number];
 const match=(i:Item)=>!q||(i.order.order_no+' '+i.order.customer+' '+i.order.project+' '+i.line.item_name+' '+i.line.spec).toLowerCase().includes(q);
 const stateName:Record<string,string>={waiting:'대기',working:'작업중',complete:'완료',unset:'환산 확인'};

 // 주문별
 const byOrder=new Map<string,Item[]>();
 for(const i of items){const l=byOrder.get(i.order.id)??[];l.push(i);byOrder.set(i.order.id,l);}
 const orderRows=[...byOrder.values()].map(list=>{
  const o=list[0].order;
  const progress=list.reduce((n,i)=>n+i.progress,0)/list.length;
  const complete=list.filter(i=>i.state==='complete').length;
  const state=complete===list.length?'complete':list.some(i=>i.state==='working'||i.state==='complete')?'working':'waiting';
  // 지금 가장 많이 걸려 있는 공정
  const cur:Record<string,number>={};for(const i of list)if(i.current)cur[i.current]=(cur[i.current]??0)+1;
  return {o,list,progress,complete,state,cur};
 }).filter(r=>!q||r.list.some(match)).sort((a,b)=>(a.o.due_date||'9999').localeCompare(b.o.due_date||'9999')||a.o.order_no.localeCompare(b.o.order_no));

 // 공정별: 상위 공정은 품목당 한 번(하위·예전 지정 중 최소 완료)
 const kids=(code:string)=>processes.filter(p=>p.parent_code===code).map(p=>p.code);
 const procRows=processes.filter(p=>!p.parent_code).flatMap(p=>{
  const family=[p.code,...kids(p.code)];
  const isGroup=family.length>1;
  const calc=(codes:string[])=>{
   const plan={},doneU={},left={};let count=0,complete=0,working=0;
   for(const i of items){
    const mine=i.per.filter(s=>codes.includes(s.code));
    if(!mine.length||!i.ready)continue;
    const d=Math.min(...mine.map(s=>s.done));
    count++;if(d>=i.plan-1e-9)complete++;else if(mine.some(s=>s.done>0))working++;
    addUnit(plan,i.line.production_unit,i.plan);addUnit(doneU,i.line.production_unit,d);addUnit(left,i.line.production_unit,i.plan-d);
   }
   return {count,complete,working,waiting:count-complete-working,plan,done:doneU,left};
  };
  const head={code:p.code,name:p.name+(isGroup?' (전체)':''),kind:p.kind,level:0,...calc(family)};
  if(!isGroup)return head.count||p.active?[head]:[];
  const subs=family.map(code=>({code,name:code===p.code?p.name+'(하위 미지정)':names[code]||code,kind:p.kind,level:1,...calc([code])})).filter(r=>r.count>0||(r.code!==p.code&&processes.find(x=>x.code===r.code)?.active));
  return [head,...subs];
 });

 // 작업장·작업자별(기간 실적 − 취소)
 const groupRecs=(keyOf:(r:Rec)=>string)=>{
  const out=new Map<string,{by:Record<string,Record<string,number>>;n:number;lines:Set<string>}>();
  const put=(r:Rec,sign:number)=>{
   const line=lineOf.get(r.line_id);if(!line)return;
   const k=keyOf(r);const g=out.get(k)??{by:{},n:0,lines:new Set<string>()};
   g.by[r.stage]=addUnit(g.by[r.stage]??{},line.production_unit,sign*Number(r.qty));
   if(sign>0){g.n++;g.lines.add(r.line_id);}
   out.set(k,g);
  };
  for(const r of recs.entries)put(r,1);for(const r of recs.corrections)put(r,-1);
  return out;
 };
 // 작업장의 지금 처리할 수 있는 품목(앞 공정 완료분이 있는 잔여)
 const backlog=(codes:string[])=>{const m:Record<string,number>={};let n=0;
  for(const i of items){if(!i.ready)continue;for(const s of i.per){if(!codes.includes(s.code)||s.ok)continue;
   const idx=i.per.indexOf(s);const prev=idx>0?i.per[idx-1].done:i.plan;const avail=Math.max(0,Math.min(i.plan,prev)-s.done);
   if(avail>1e-9){n++;addUnit(m,i.line.production_unit,avail);}}}
  return {n,m};};

 // 납기별
 const addDays=(n:number)=>{const d=new Date();d.setDate(d.getDate()+n);return day(d);};
 const dueGroups:[string,(d:string|null,c:boolean)=>boolean][]=[
  ['납기 지남(미완료)',(d,c)=>!!d&&d<today&&!c],['오늘',d=>d===today],['내일~7일',d=>!!d&&d>today&&d<=addDays(7)],['8일 이후',d=>!!d&&d>addDays(7)],['납기 없음',d=>!d],['납기 지남(완료)',(d,c)=>!!d&&d<today&&c]];

 const bar=(p:number)=><span className="ps-bar" aria-label={'진행률 '+pct(p)}><i style={{width:Math.min(100,p*100)+'%'}}/><b>{pct(p)}</b></span>;
 const orderTable=(rows:typeof orderRows)=><table className="pst-table"><thead><tr><th>발주번호 · 거래처</th><th>납기</th><th>품목</th><th>진행률</th><th>지금 공정</th><th>상태</th></tr></thead>
  <tbody>{rows.map(r=><tr key={r.o.id} className={'is-'+r.state}>
   <td>{onOpenWork?<button type="button" className="pst-link" onClick={()=>onOpenWork(r.o.id)}>{r.o.order_no}</button>:<b>{r.o.order_no}</b>}<small>{r.o.customer}{r.o.project?' · '+r.o.project:''}</small></td>
   <td className={r.o.due_date&&r.o.due_date<today&&r.state!=='complete'?'pst-late':''}>{r.o.due_date?.slice(5)||'—'}</td>
   <td>{r.complete}/{r.list.length}</td><td>{bar(r.progress)}</td>
   <td>{Object.entries(r.cur).map(([c,n])=>(names[c]||c)+' '+n).join(', ')||'—'}</td><td>{stateName[r.state]}</td></tr>)}
   {!rows.length&&<tr><td colSpan={6}>작업지시된 주문이 없습니다.</td></tr>}</tbody></table>;

 return <section className="pst" aria-label="생산현황">
  <div className="row"><h2>생산현황</h2></div>
  <div className="pst-views" role="tablist" aria-label="보기">{views.map(([k,l])=><button type="button" role="tab" key={k} aria-selected={view===k} className={view===k?'':'secondary'} onClick={()=>setView(k)}>{l}</button>)}</div>
  <div className="pst-tools">
   {(view==='ws'||view==='worker')?<>
    <label>기간<input type="date" value={from} onChange={e=>setFrom(e.target.value||today)}/></label>~<input type="date" aria-label="기간 끝" value={to} onChange={e=>setTo(e.target.value||today)}/>
    <button type="button" className="secondary" onClick={()=>{setFrom(today);setTo(today);}}>오늘</button>
    <button type="button" className="secondary" onClick={()=>{setFrom(addDays(-6));setTo(today);}}>최근 7일</button>
    <button type="button" className="secondary" onClick={()=>{setFrom(today.slice(0,8)+'01');setTo(today);}}>이번 달</button>
   </>:<>
    {(view==='order'||view==='item')&&<input type="search" aria-label="검색" placeholder="발주번호 / 거래처 / 품명·규격" value={search} onChange={e=>setSearch(e.target.value)}/>}
    <label className="pst-check"><input type="checkbox" checked={withShipped} onChange={e=>setWithShipped(e.target.checked)}/>출고완료 주문 포함</label>
   </>}
  </div>
  {msg&&<p role="alert">{msg}</p>}
  <div className="pst-scroll">
  {view==='order'&&orderTable(orderRows)}
  {view==='item'&&<table className="pst-table"><thead><tr><th>발주번호</th><th>품목</th><th>수량</th><th>공정 진행(완료/계획)</th><th>진행률</th></tr></thead>
   <tbody>{items.filter(match).sort((a,b)=>(a.order.due_date||'9999').localeCompare(b.order.due_date||'9999')||a.order.order_no.localeCompare(b.order.order_no)||a.line.line_no-b.line.line_no).map(i=><tr key={i.line.id} className={'is-'+i.state}>
    <td><b>{i.order.order_no}</b><small>{i.order.customer}{i.order.due_date?' · 납기 '+i.order.due_date.slice(5):''}</small></td>
    <td><b>{i.line.line_no}. {i.line.item_name}</b><small>{[i.line.thickness,i.line.spec].filter(Boolean).join(' · ')}</small></td>
    <td>{i.ready?fmt(i.plan)+' '+i.line.production_unit:'환산 확인'}</td>
    <td><span className="pst-steps">{i.per.map((s,n)=><span key={s.code} className={s.ok?'is-done':s.done>0?'is-part':s.code===i.current?'is-now':''}>{n>0&&<em>›</em>}{names[s.code]||s.code} {fmt(s.done)}</span>)}</span></td>
    <td>{bar(i.progress)}</td></tr>)}
    {!items.some(match)&&<tr><td colSpan={5}>작업지시된 품목이 없습니다.</td></tr>}</tbody></table>}
  {view==='process'&&<table className="pst-table"><thead><tr><th>공정</th><th>품목 수</th><th>완료</th><th>작업중</th><th>대기</th><th>계획</th><th>완료 수량</th><th>잔여</th></tr></thead>
   <tbody>{procRows.map(r=><tr key={r.code+r.level} className={r.level?'pst-sub':'pst-head'}>
    <td>{r.level?'└ ':''}<b>{r.name}</b>{r.kind==='outsource'&&<small>외주</small>}</td><td>{r.count}</td><td>{r.complete}</td><td>{r.working}</td><td>{r.waiting}</td>
    <td>{units(r.plan)}</td><td>{units(r.done)}</td><td>{units(r.left)}</td></tr>)}</tbody></table>}
  {view==='ws'&&(()=>{const g=groupRecs(r=>r.workstation_id??'');const rows=[...wsNames.map(w=>({id:w.id,name:w.name,codes:w.processes})),{id:'',name:'작업장 없이 등록',codes:[] as string[]}];
   return <table className="pst-table"><thead><tr><th>작업장</th><th>담당공정</th><th>기간 실적(공정별)</th><th>등록 건수</th><th>지금 처리 가능</th></tr></thead>
    <tbody>{rows.map(w=>{const x=g.get(w.id);const b=backlog(w.codes);if(!w.id&&!x)return null;return <tr key={w.id||'none'}>
     <td><b>{w.name}</b></td><td>{w.codes.map(c=>names[c]||c).join(', ')||'—'}</td>
     <td>{x?Object.entries(x.by).map(([c,m])=><div key={c}>{names[c]||c}: {units(m)}</div>):'—'}</td><td>{x?x.n+'건 · '+x.lines.size+'품목':'0'}</td>
     <td>{w.codes.length?b.n+'품목 · '+units(b.m):'—'}</td></tr>;})}</tbody></table>;})()}
  {view==='worker'&&(()=>{const g=groupRecs(r=>r.worker_id??'');const keys=[...g.keys()].sort((a,b)=>(!a?1:!b?-1:(workerNames[a]||'').localeCompare(workerNames[b]||'','ko')));
   return <table className="pst-table"><thead><tr><th>작업자</th><th>기간 실적(공정별)</th><th>등록 건수</th></tr></thead>
    <tbody>{keys.map(k=>{const x=g.get(k)!;return <tr key={k||'none'}><td><b>{k?workerNames[k]||'(삭제된 작업자)':'처리자 없이 등록'}</b></td>
     <td>{Object.entries(x.by).map(([c,m])=><div key={c}>{names[c]||c}: {units(m)}</div>)}</td><td>{x.n}건 · {x.lines.size}품목</td></tr>;})}
     {!keys.length&&<tr><td colSpan={3}>이 기간에 등록된 실적이 없습니다.</td></tr>}</tbody></table>;})()}
  {view==='due'&&dueGroups.map(([label,test])=>{const rows=orderRows.filter(r=>test(r.o.due_date,r.state==='complete'));if(!rows.length)return null;
   return <div key={label} className="pst-due"><h3>{label} <small>{rows.length}건</small></h3>{orderTable(rows)}</div>;})}
  {view==='due'&&!orderRows.length&&<p>작업지시된 주문이 없습니다.</p>}
  </div>
  <p className="pst-note">수량은 생산단위 기준이며 단위가 다르면 따로 표시합니다. 상위 공정(전체)은 품목당 한 번만 셉니다.</p>
 </section>;
}
