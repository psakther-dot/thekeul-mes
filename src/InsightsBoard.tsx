import React,{useEffect,useMemo,useState} from 'react';
import {isShipCode} from './shipCode';
import type {SupabaseClient} from '@supabase/supabase-js';
import {AlertTriangle,CheckCircle2,ClipboardList,Clock,Factory,ListChecks,RefreshCw,Truck} from 'lucide-react';
import './insightsBoard.css';

// 운영 대시보드(2026-12-15 디자인 시안 적용, 공정 등록 폐지 후 흐름 기준)
// 작업지시 전(임시저장 포함) → 작업지시(미완료) → 완료 체크(출하팀) → 출고요청 → 출고완료
// - 품목 완료 = 작업지시서에서 출하팀·관리자가 완료 체크한 품목(list_mes_line_ready)
// - 작업지시 전 건수는 list_mes_unissued_orders(작업지시 권한 계정만, 권한이 없으면 0, 오류면 "—"). 2026-12-15 작업대기 메뉴 없앰
// - 읽기 전용 화면. 데이터를 바꾸지 않는다.

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;shipment_status?:string;created_at?:string};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string};
type Dispatch={id:string;status:string;created_at:string;dispatched_at?:string|null;dispatch_request_items:{line_id:string;qty:number}[]};
type Props={db:SupabaseClient;orders:Order[];lines:Line[];dispatches:Dispatch[];ready:Record<string,{at:string;name:string}>;kinds:Record<string,string>;
  onOpenWork:(orderId:string)=>void;onGo:(tab:string)=>void;onRefresh:()=>void};
type St='shipped'|'done'|'partial'|'open';

const ymd=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const localYmd=(iso?:string|null)=>{if(!iso)return '';const d=new Date(iso);return Number.isFinite(d.getTime())?ymd(d):''};
const md=(s?:string|null)=>s&&/^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(5,10):'—';
const pct=(a:number,b:number)=>b?Math.round(a/b*100):0;
const ACTIVE=['requested','confirmed'];
const KIND_ORDER=['생산','재고','구매품','외주','사급'];

export default function InsightsBoard({db,orders,lines,dispatches,ready,kinds,onOpenWork,onGo,onRefresh}:Props){
 const [queue,setQueue]=useState<number|null>(null);
 useEffect(()=>{let live=true;void db.rpc('list_mes_unissued_orders').then(({data,error})=>{if(!live)return;setQueue(error||!Array.isArray(data)?null:(data as unknown[]).length);});return ()=>{live=false};},[db,orders]);
 const today=ymd(new Date());
 const days=(d:string|null)=>{if(!d)return null;const a=new Date(today+'T00:00:00').getTime(),b=new Date(d.slice(0,10)+'T00:00:00').getTime();return Number.isFinite(b)?Math.round((b-a)/86400000):null};

 const m=useMemo(()=>{
  // 택배·화물 표시용 코드는 완료 계산에서 뺀다
  const codes=new Set(lines.filter(l=>isShipCode(l.item_name)).map(l=>l.id));
  const byOrder=new Map<string,Line[]>();for(const l of lines){if(codes.has(l.id))continue;const a=byOrder.get(l.order_id);if(a)a.push(l);else byOrder.set(l.order_id,[l]);}
  const info=orders.map(o=>{const ls=byOrder.get(o.id)||[];const done=ls.filter(l=>ready[l.id]).length;
   const st:St=o.shipment_status==='shipped'?'shipped':ls.length&&done===ls.length?'done':done>0?'partial':'open';
   const d=days(o.due_date);return {o,ls,done,st,d,late:st!=='shipped'&&st!=='done'&&d!==null&&d<0,soon:st!=='shipped'&&st!=='done'&&d!==null&&d>=0&&d<=3};});
  const live=info.filter(x=>x.st!=='shipped');
  const working=live.filter(x=>x.st!=='done');
  const doneOrders=live.filter(x=>x.st==='done');
  const activeDisp=dispatches.filter(d=>ACTIVE.includes(d.status));
  const weekAgo=ymd(new Date(Date.now()-6*86400000));
  const shippedWeek=dispatches.filter(d=>d.status==='dispatched'&&localYmd(d.dispatched_at)>=weekAgo).length;
  const notReadyDisp=activeDisp.filter(d=>d.dispatch_request_items.some(i=>!ready[i.line_id]&&!codes.has(i.line_id)));
  const wLines=working.flatMap(x=>x.ls),wDone=wLines.filter(l=>ready[l.id]).length;
  // 구분별 미완료 품목
  const kindRows=new Map<string,{items:number;orders:Set<string>;soon:number}>();
  for(const x of working)for(const l of x.ls){if(ready[l.id])continue;const k=kinds[l.id]||'생산';const r=kindRows.get(k)||{items:0,orders:new Set<string>(),soon:0};r.items++;r.orders.add(x.o.id);if(x.late||x.soon)r.soon++;kindRows.set(k,r);}
  const kindList=[...kindRows.entries()].sort((a,b)=>KIND_ORDER.indexOf(a[0])-KIND_ORDER.indexOf(b[0]));
  // 거래처별 완료율(출고 전 발주서)
  const cust=new Map<string,{done:number;total:number}>();
  for(const x of live){const k=x.o.customer||'(거래처 없음)';const r=cust.get(k)||{done:0,total:0};r.done+=x.done;r.total+=x.ls.length;cust.set(k,r);}
  const custList=[...cust.entries()].filter(([,r])=>r.total>0).sort((a,b)=>b[1].total-a[1].total).slice(0,6);
  // 최근 10일 추이
  const trend=Array.from({length:10},(_,i)=>{const day=ymd(new Date(Date.now()-(9-i)*86400000));
   return {day,orders:orders.filter(o=>localYmd(o.created_at)===day).length,done:Object.entries(ready).filter(([id,r])=>!codes.has(id)&&localYmd(r.at)===day).length,
    shipped:dispatches.filter(d=>d.status==='dispatched'&&localYmd(d.dispatched_at)===day).length};});
  const urgent=[...working].sort((a,b)=>(a.d??9999)-(b.d??9999)||a.o.order_no.localeCompare(b.o.order_no));
  return {info,live,working,doneOrders,activeDisp,shippedWeek,notReadyDisp,wLines,wDone,kindList,custList,trend,urgent,
   late:working.filter(x=>x.late),soon:working.filter(x=>x.soon)};
 },[orders,lines,dispatches,ready,kinds,today]);

 const donut=[
  {label:'출고완료',color:'#94a3b8',n:m.info.filter(x=>x.st==='shipped').length},
  {label:'완료',color:'#22a06b',n:m.doneOrders.length},
  {label:'일부 완료',color:'#2f6bff',n:m.working.filter(x=>x.st==='partial'&&!x.late).length},
  {label:'미완료',color:'#9db8ff',n:m.working.filter(x=>x.st==='open'&&!x.late).length},
  {label:'납기 지연',color:'#ef4444',n:m.late.length},
 ];
 const total=donut.reduce((s,x)=>s+x.n,0);
 let acc=0;
 const tag=(x:{st:St;late:boolean})=>x.late?<span className="ib-tag late">납기 지연</span>:x.st==='done'?<span className="ib-tag done">완료</span>:x.st==='partial'?<span className="ib-tag part">일부 완료</span>:<span className="ib-tag wait">미완료</span>;
 const dueText=(d:number|null)=>d===null?'':d<0?`D+${-d}`:d===0?'오늘':`D-${d}`;
 const tMax=Math.max(4,...m.trend.map(t=>Math.max(t.orders,t.done,t.shipped)));
 const step=Math.ceil(tMax/4);const yMax=step*4;
 const W=620,H=200,L=36,B=172,T=14,y=(v:number)=>B-(v/yMax)*(B-T),cx=(i:number)=>L+28+i*((W-L-40)/9);

 const kpis=[
  {icon:<ClipboardList/>,t:'진행 발주서',v:m.live.length,go:'lookup'},
  {icon:<ListChecks/>,t:'작업지시 전',v:queue,go:'lookup'},
  {icon:<Clock/>,t:'납기임박',em:'(3일 이내·지연)',v:m.soon.length+m.late.length,cls:'red',go:'work'},
  {icon:<Factory/>,t:'작업지시 미완료',v:m.working.length,go:'work'},
  {icon:<CheckCircle2/>,t:'완료 (출고 가능)',v:m.doneOrders.length,cls:'green',go:'lookup'},
  {icon:<Truck/>,t:'출고요청',v:m.activeDisp.length,go:'dispatch'},
 ];
 const flow=[
  {icon:<ListChecks/>,n:'작업지시 전',c:queue,sub:'임시저장 포함',go:'lookup'},
  {icon:<Factory/>,n:'작업지시',c:m.working.length,sub:`품목 ${pct(m.wDone,m.wLines.length)}% 완료`,bar:pct(m.wDone,m.wLines.length),go:'work'},
  {icon:<CheckCircle2/>,n:'완료 체크',c:m.doneOrders.length,sub:'출고 가능',go:'lookup'},
  {icon:<Truck/>,n:'출고요청',c:m.activeDisp.length,sub:'처리 중',go:'dispatch'},
  {icon:<Truck/>,n:'출고완료',c:m.shippedWeek,sub:'최근 7일',go:'dispatch'},
 ];

 return <div className="ib">
  <div className="ib-head"><span>{today.replace(/-/g,'.')} 기준 · 작업지시서 완료 체크를 바탕으로 계산한 참고 지표</span><button type="button" className="secondary" onClick={onRefresh}><RefreshCw size={14}/> 새로고침</button></div>
  <div className="ib-kpis">{kpis.map(k=><button type="button" key={k.t} className={'ib-card ib-kpi '+(k.cls||'')} onClick={()=>onGo(k.go)}>{k.icon}<div><div className="t">{k.t}{k.em&&<em> {k.em}</em>}</div><div className="v">{k.v??'—'}<small>건</small></div></div></button>)}</div>

  <div className="ib-row r1">
   <div className="ib-card"><div className="ib-h"><h3>업무 진행 흐름</h3></div>
    <div className="ib-flow">{flow.map((f,i)=><React.Fragment key={f.n}>{i>0&&<span className="ib-arrow">›</span>}
     <button type="button" className={'ib-step'+(i===1?' on':'')} onClick={()=>onGo(f.go)}>{f.icon}<b>{f.n}</b><span className="c">{f.c??'—'} <small>건</small></span>
      {f.bar!==undefined?<span className="p"><span className="ib-bar"><i style={{width:f.bar+'%'}}/></span>{f.bar}%</span>:<span className="p">{f.sub}</span>}</button></React.Fragment>)}</div>
   </div>
   <div className="ib-card"><div className="ib-h"><h3>주요 알림</h3></div>
    <ul className="ib-alerts">
     {m.late.length>0&&<li className="red" onClick={()=>onOpenWork(m.late[0].o.id)}><AlertTriangle/>납기 지연 : {m.late[0].o.order_no}{m.late.length>1&&` 외 ${m.late.length-1}건`}</li>}
     {m.soon.length>0&&<li onClick={()=>onOpenWork(m.soon[0].o.id)}><Clock/>납기임박 : {m.soon[0].o.order_no}{m.soon.length>1&&` 외 ${m.soon.length-1}건`} <b className="red">({dueText(m.soon[0].d)})</b></li>}
     {queue!==null&&queue>0&&<li onClick={()=>onGo('lookup')}><ListChecks/>작업지시 전 발주서 : {queue}건</li>}
     {m.notReadyDisp.length>0&&<li onClick={()=>onGo('dispatch')}><Truck/>미완료 품목 있는 출고요청 : {m.notReadyDisp.length}건</li>}
     <li className="green" onClick={()=>onGo('lookup')}><CheckCircle2/>출고 준비완료 발주서 : {m.doneOrders.length}건</li>
    </ul>
   </div>
   <div className="ib-card"><div className="ib-h"><h3>발주서별 진행현황</h3></div>
    <div className="ib-donut">
     <svg viewBox="0 0 42 42" width="128" height="128">
      <circle cx="21" cy="21" r="15.9" fill="none" stroke="#e8ecf3" strokeWidth="6"/>
      {total>0&&donut.map(s=>{const len=s.n/total*100;const el=len>0?<circle key={s.label} cx="21" cy="21" r="15.9" fill="none" stroke={s.color} strokeWidth="6" strokeDasharray={`${len} ${100-len}`} strokeDashoffset={25-acc}/>:null;acc+=len;return el;})}
      <text x="21" y="19.5" textAnchor="middle" fontSize="3.4" fill="#5d667a">전체</text>
      <text x="21" y="25.5" textAnchor="middle" fontSize="6" fontWeight="800" fill="#1d2433">{total}건</text>
     </svg>
     <div className="ib-legend">{donut.map(s=><div key={s.label}><i style={{background:s.color}}/>{s.label}<span>{s.n}건 ({pct(s.n,total)}%)</span></div>)}</div>
    </div>
   </div>
  </div>

  <div className="ib-row r2">
   <div className="ib-card"><div className="ib-h"><h3>납기순 작업지시 <small>(미완료)</small></h3><button type="button" className="ib-link" onClick={()=>onGo('work')}>전체보기 ›</button></div>
    <div className="ib-table"><table><thead><tr><th>발주번호</th><th>거래처 / 현장</th><th>품목</th><th className="num">완료</th><th>납기</th><th>상태</th></tr></thead>
     <tbody>{m.urgent.slice(0,6).map(x=>{const first=[...x.ls].sort((a,b)=>a.line_no-b.line_no)[0];const k=first&&kinds[first.id];
      return <tr key={x.o.id} onClick={()=>onOpenWork(x.o.id)} title="작업지시서 열기"><td>{x.o.order_no}</td><td className="wrap">{x.o.customer}{x.o.project?` / ${x.o.project}`:''}</td>
       <td className="wrap">{first?`${first.item_name} ${first.spec||''}`:'—'}{k&&<span className="ib-kind">{k}</span>}{x.ls.length>1&&<small> 외 {x.ls.length-1}건</small>}</td>
       <td className="num">{x.done}/{x.ls.length}</td><td>{md(x.o.due_date)}{x.d!==null&&x.d<=3&&<small className="red"> {dueText(x.d)}</small>}</td><td>{tag(x)}</td></tr>;})}</tbody></table>
     {!m.urgent.length&&<p className="ib-empty">미완료 작업지시가 없습니다.</p>}</div>
   </div>
   <div className="ib-card"><div className="ib-h"><h3>품목 구분별 현황 <small>(미완료 품목)</small></h3></div>
    <div className="ib-table"><table><thead><tr><th>구분</th><th className="num">품목 수</th><th className="num">발주서</th><th className="num">납기임박·지연</th></tr></thead>
     <tbody>{m.kindList.map(([k,r])=><tr key={k} className="static"><td>{k==='생산'?'생산 (구분 없음)':k}</td><td className="num">{r.items}</td><td className="num">{r.orders.size}</td><td className="num">{r.soon?<span className="ib-tag late">{r.soon}</span>:'-'}</td></tr>)}</tbody></table>
     {!m.kindList.length&&<p className="ib-empty">미완료 품목이 없습니다.</p>}</div>
   </div>
  </div>

  <div className="ib-row r3">
   <div className="ib-card"><div className="ib-h"><h3>최근 10일 추이</h3>
     <div className="ib-chartlegend"><span><i style={{background:'#2f6bff'}}/>작업지시 발주서</span><span><i style={{background:'#9db8ff'}}/>완료 품목</span><span><i style={{background:'#22a06b'}}/>출고</span></div></div>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="ib-chart">
     {[0,1,2,3,4].map(i=><g key={i}><line x1={L} x2={W-6} y1={y(step*i)} y2={y(step*i)} stroke={i?'#eef0f5':'#d5dae4'}/><text x={L-6} y={y(step*i)+4} textAnchor="end">{step*i}</text></g>)}
     {m.trend.map((t,i)=><g key={t.day}><rect x={cx(i)-17} y={y(t.orders)} width="16" height={B-y(t.orders)} rx="3" fill="#2f6bff"/><rect x={cx(i)+1} y={y(t.done)} width="16" height={B-y(t.done)} rx="3" fill="#9db8ff"/>
      <text x={cx(i)} y={H-8} textAnchor="middle">{t.day.slice(5)}</text></g>)}
     <polyline fill="none" stroke="#22a06b" strokeWidth="2.5" points={m.trend.map((t,i)=>`${cx(i)},${y(t.shipped)}`).join(' ')}/>
     {m.trend.map((t,i)=><circle key={t.day} cx={cx(i)} cy={y(t.shipped)} r="4" fill="#22a06b"/>)}
    </svg>
   </div>
   <div className="ib-card"><div className="ib-h"><h3>거래처별 완료율 <small>(출고 전 발주서, 품목 기준)</small></h3></div>
    <div className="ib-rows">{m.custList.map(([k,r])=><div key={k}><b title={k}>{k}</b><span className="ib-bar"><i style={{width:pct(r.done,r.total)+'%'}}/></span><span className="n">{r.done} / {r.total} 품목</span><em>{pct(r.done,r.total)}%</em></div>)}
     {!m.custList.length&&<p className="ib-empty">출고 전 발주서가 없습니다.</p>}</div>
   </div>
  </div>
 </div>;
}
