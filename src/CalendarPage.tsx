import React,{useMemo,useState} from 'react';
import './calendar.css';

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;shipment_status?:'in_progress'|'shipped'};
type Line={id:string;order_id:string;item_name:string;spec:string;order_qty:number;order_unit:string};
type Props={orders:Order[];lines:Line[];onRefresh:()=>void|Promise<void>;onOpenOrder:(order:Order)=>void};
type Filter='all'|'upcoming'|'urgent'|'overdue'|'completed';
const pad=(n:number)=>String(n).padStart(2,'0');
const dateKey=(d:Date)=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parseDate=(s:string|null)=>{if(!s)return null;const m=/^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);if(!m)return null;const d=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]));return dateKey(d)===`${m[1]}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`?d:null};
const diffDays=(a:Date,b:Date)=>Math.round((Date.UTC(a.getFullYear(),a.getMonth(),a.getDate())-Date.UTC(b.getFullYear(),b.getMonth(),b.getDate()))/86400000);
export default function CalendarPage({orders,lines,onRefresh,onOpenOrder}:Props){
 const today=new Date();const todayKey=dateKey(today);
 const[month,setMonth]=useState(()=>new Date(today.getFullYear(),today.getMonth(),1));
 const[selected,setSelected]=useState(todayKey);
 const[filter,setFilter]=useState<Filter>('all');
 const[search,setSearch]=useState('');
 const[view,setView]=useState<'month'|'week'|'day'>('month');
 const[busy,setBusy]=useState(false);
 const linesByOrder=useMemo(()=>{const m=new Map<string,Line[]>();for(const l of lines){const a=m.get(l.order_id)||[];a.push(l);m.set(l.order_id,a)}return m},[lines]);
 const status=(o:Order):Filter=>{if(o.shipment_status==='shipped')return 'completed';const d=parseDate(o.due_date);if(!d)return 'upcoming';const days=diffDays(d,today);return days<0?'overdue':days<=3?'urgent':'upcoming'};
 const matches=(o:Order)=>{const q=search.trim().toLocaleLowerCase();return (!q||[o.order_no,o.customer,o.project,...(linesByOrder.get(o.id)||[]).map(l=>l.item_name+' '+l.spec)].join(' ').toLocaleLowerCase().includes(q))&&(filter==='all'||status(o)===filter)};
 const dated=useMemo(()=>orders.filter(o=>parseDate(o.due_date)&&matches(o)),[orders,linesByOrder,filter,search,todayKey]);
 const byDay=useMemo(()=>{const m=new Map<string,Order[]>();for(const o of dated){const key=dateKey(parseDate(o.due_date)!);m.set(key,[...(m.get(key)||[]),o])}return m},[dated]);
 const first=new Date(month.getFullYear(),month.getMonth(),1);
 const firstCell=new Date(first);firstCell.setDate(1-first.getDay());
 const cells=Array.from({length:42},(_,i)=>{const d=new Date(firstCell);d.setDate(firstCell.getDate()+i);return d});
 const selectedDate=parseDate(selected)||today;
 const weekStart=new Date(selectedDate);weekStart.setDate(selectedDate.getDate()-selectedDate.getDay());
 const days=view==='month'?cells:view==='week'?Array.from({length:7},(_,i)=>{const d=new Date(weekStart);d.setDate(weekStart.getDate()+i);return d}):[selectedDate];
 const selectedOrders=byDay.get(selected)||[];
 const changeMonth=(delta:number)=>{const d=new Date(month.getFullYear(),month.getMonth()+delta,1);setMonth(d);setSelected(dateKey(d))};
 const selectDate=(d:Date)=>{setSelected(dateKey(d));setMonth(new Date(d.getFullYear(),d.getMonth(),1))};
 const goToday=()=>{const d=new Date();setMonth(new Date(d.getFullYear(),d.getMonth(),1));setSelected(dateKey(d))};
 return <section className="tk-calendar-page">
 <div className="tk-cal-heading"><div><h2>📅 캘린더</h2><p>발주서 납기일을 기준으로 일정이 자동 표시됩니다. 납기 변경 시 새로고침하면 반영됩니다.</p></div><div className="tk-cal-legend">{([['all','전체'],['upcoming','납기예정'],['urgent','임박(3일 이내)'],['overdue','지연'],['completed','출고완료']] as [Filter,string][]).map(([k,label])=><button type="button" key={k} className={filter===k?'is-active '+k:k} onClick={()=>setFilter(k)}><i className={k}/>{label}</button>)}</div></div>
 <div className="tk-cal-toolbar"><div className="tk-cal-month-controls"><button onClick={()=>changeMonth(-1)} aria-label="이전 달">‹</button><strong>{month.getFullYear()}년 {month.getMonth()+1}월</strong><button onClick={()=>changeMonth(1)} aria-label="다음 달">›</button><button className="tk-cal-today" onClick={goToday}>오늘</button></div><div className="tk-cal-toolbar-right"><div className="tk-cal-views">{([['month','월간'],['week','주간'],['day','일간']] as const).map(([k,label])=><button className={view===k?'is-active':''} key={k} onClick={()=>setView(k)}>{label}</button>)}</div><input aria-label="거래처 프로젝트 발주번호 검색" placeholder="거래처 / 프로젝트 / 발주번호 검색" value={search} onChange={e=>setSearch(e.target.value)}/><button className="tk-cal-refresh" disabled={busy} onClick={async()=>{setBusy(true);try{await onRefresh()}finally{setBusy(false)}}}>새로고침</button></div></div>
 <div className="tk-cal-layout"><div className="tk-cal-grid-wrap"><div className="tk-cal-weekdays">{['일','월','화','수','목','금','토'].map((d,i)=><span key={d} className={i===0?'sun':i===6?'sat':''}>{d}</span>)}</div><div className={'tk-cal-grid '+view}>{days.map(d=>{const key=dateKey(d),items=byDay.get(key)||[];return <button type="button" key={key} onClick={()=>selectDate(d)} className={'tk-cal-cell '+(d.getMonth()!==month.getMonth()?'outside ':'')+(key===selected?'selected ':'')+(key===todayKey?'today ':'')}><span className="tk-cal-daynum">{d.getDate()}</span><div className="tk-cal-events">{items.slice(0,3).map(o=><span key={o.id} className={'tk-cal-event '+status(o)} title={`${o.order_no} · ${o.customer} · ${o.project}`}>{o.customer||o.order_no}</span>)}{items.length>3&&<span className="tk-cal-more">+{items.length-3}건 더보기</span>}</div></button>})}</div></div>
 <aside className="tk-cal-detail"><div className="tk-cal-detail-title"><h3>{selectedDate.getFullYear()}년 {selectedDate.getMonth()+1}월 {selectedDate.getDate()}일 ({['일','월','화','수','목','금','토'][selectedDate.getDay()]})</h3><b>{selectedOrders.length}건</b></div>{selectedOrders.length?selectedOrders.map(o=>{const ls=linesByOrder.get(o.id)||[];return <article className="tk-cal-order" key={o.id}><div className="tk-cal-order-head"><strong>{o.order_no}</strong><span className={'tk-cal-status '+status(o)}>{({upcoming:'납기예정',urgent:'임박',overdue:'지연',completed:'출고완료',all:'전체'} as Record<Filter,string>)[status(o)]}</span></div><dl><dt>거래처</dt><dd>{o.customer||'—'}</dd><dt>프로젝트</dt><dd>{o.project||'—'}</dd><dt>품목</dt><dd>{ls.length?ls.slice(0,2).map(l=>l.item_name+(l.spec?' ['+l.spec+']':'')).join(' / ')+(ls.length>2?` 외 ${ls.length-2}건`:''):'—'}</dd><dt>수량</dt><dd>{ls.length?ls.map(l=>`${Number(l.order_qty).toLocaleString()} ${l.order_unit}`).join(', '):'—'}</dd></dl><button className="tk-cal-open" onClick={()=>onOpenOrder(o)}>발주서 상세 보기 ›</button></article>}):<div className="tk-cal-empty">선택한 날짜에 표시할 발주서가 없습니다.</div>}</aside></div>
 <p className="tk-cal-footnote">※ 출고완료 상태는 발주서 전체 출고상태 기준입니다. 출고요청 접수만으로 완료 처리되지 않습니다. 납기일이 없는 발주서는 달력에 표시되지 않습니다.</p>
 </section>
}
