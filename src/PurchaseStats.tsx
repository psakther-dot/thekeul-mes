import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {PurchaseRow} from './Purchase';
import {fetchPurchaseOrders,priceKey,type PurchaseOrder} from './PurchaseOrder';
import {Pager,savedPageSize} from './StockBoard';

// 구매 현황(2026-12-23 사용자 선택 시안 A, docs/mockup/purchase-more.html 4·6번)
//  품목별 이력: 같은 품목(코드, 없으면 품목명·규격·단위)을 언제 어디서 얼마에 샀는지, 지난번보다 오르면 빨강
//  월별 금액: 구매발주서 단가 × 수량 합계(보낸 날 기준), 구매처별, 엑셀(CSV)로 내보내기. 이카운트로는 보내지 않음
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const won=(n:number)=>Math.round(Number(n||0)).toLocaleString('ko-KR');
const md=(s:string|null|undefined)=>s?String(s).slice(5,10):'';
type Hist={r:PurchaseRow;change:number|null};

export default function PurchaseStats({db,rows,refreshKey}:{db:SupabaseClient;rows:PurchaseRow[];refreshKey?:unknown}){
 const[tab,setTab]=useState<'item'|'month'>('item');
 const[pos,setPos]=useState<PurchaseOrder[]>([]);const[err,setErr]=useState('');
 useEffect(()=>{let live=true;void fetchPurchaseOrders(db).then(r=>{if(!live)return;setPos(r.list);setErr(r.error||'');});return()=>{live=false;};},[db,refreshKey]);
 return <>
  {err&&<p className="sk-msg" role="status">구매발주서를 불러오지 못했습니다: {err}</p>}
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="보기">{([['item','품목별 이력'],['month','월별 금액']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(tab===k?' active':'')} aria-pressed={tab===k} onClick={()=>setTab(k)}>{t}</button>)}</div>
  </div>
  {tab==='item'?<ItemHistory rows={rows}/>:<MonthTotals pos={pos}/>}
 </>;
}

function ItemHistory({rows}:{rows:PurchaseRow[]}){
 const[q,setQ]=useState('');const[qVendor,setQVendor]=useState('');const[open,setOpen]=useState<string|null>(null);const[upOnly,setUpOnly]=useState(false);
 const[page,setPage]=useState(0);const[size,setSize]=useState(savedPageSize);
 // 구매발주서로 산 것만(단가 없는 것도 이력엔 보임)
 const groups=useMemo(()=>{const m=new Map<string,PurchaseRow[]>();
  for(const r of rows)if(r.po_id&&r.status!=='cancelled')(m.get(priceKey(r))||m.set(priceKey(r),[]).get(priceKey(r))!).push(r);
  return [...m.entries()].map(([k,l])=>{const s=[...l].sort((a,b)=>String(b.ordered_at||'').localeCompare(String(a.ordered_at||'')));
   const priced=s.filter(x=>x.unit_price!=null);
   const hist:Hist[]=s.map(r=>{if(r.unit_price==null)return {r,change:null};const prev=priced.find(x=>String(x.ordered_at||'')<String(r.ordered_at||''));return {r,change:prev&&prev.unit_price?Math.round((r.unit_price-prev.unit_price!)/prev.unit_price!*100):null};});
   const avg=priced.length?priced.slice(0,3).reduce((t,x)=>t+x.unit_price!,0)/Math.min(3,priced.length):null;
   const cheap=priced.length?[...priced].sort((a,b)=>a.unit_price!-b.unit_price!)[0]:null;
   return {k,first:s[0],hist,avg,cheap,last:hist.find(h=>h.r.unit_price!=null)||null,qty:s.reduce((t,x)=>t+x.qty,0)};})
   .sort((a,b)=>String(b.first.ordered_at||'').localeCompare(String(a.first.ordered_at||'')));},[rows]);
 const has=(v:unknown[],x:string)=>!x.trim()||v.join(' ').toLowerCase().includes(x.trim().toLowerCase());
 const list=groups.filter(g=>has([g.first.item_name,g.first.spec,g.first.item_code],q)&&has(g.hist.map(h=>h.r.vendor_name),qVendor)&&(!upOnly||(g.last?.change||0)>0));
 useEffect(()=>{setPage(0);},[q,qVendor,upOnly,size]);
 const pg=Math.min(page,Math.max(0,Math.ceil(list.length/size)-1));
 const tag=(c:number|null)=>c==null||c===0?null:<span className={c>0?'pr-up':'pr-down'}>{c>0?'▲':'▼'} {Math.abs(c)}%</span>;
 return <>
  <div className="mes-lookup-tools mes-lookup-multifilter pr-st-filters">
   <input aria-label="품목 검색" placeholder="품목명·규격·코드 검색" value={q} onChange={e=>setQ(e.target.value)}/>
   <input aria-label="구매처 검색" placeholder="구매처 검색" value={qVendor} onChange={e=>setQVendor(e.target.value)}/>
   <label className="mes-lookup-group-toggle"><input type="checkbox" checked={upOnly} onChange={e=>setUpOnly(e.target.checked)}/> 지난번보다 오른 것만</label>
   <span>전체 {groups.length.toLocaleString()}품목</span>
  </div>
  <div className="pr-resline"><div className="mes-lookup-result">조회 결과 <strong>{list.length.toLocaleString()}</strong>품목 <span>· 최근 산 순 · 줄을 누르면 이력</span></div>{list.length>0&&<Pager top total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}</div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table pr-ih-table" aria-label="품목별 구매 이력"><colgroup>{['48px','','8%','11%','12%','9%','12%','14%'].map((w,i)=><col key={i} style={w?{width:w}:undefined}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">No</th><th>품목명 · 규격</th><th className="mes-lookup-num">산 횟수</th><th className="mes-lookup-num">최근 단가</th><th>최근 구매처</th><th className="mes-lookup-num">지난번보다</th><th className="mes-lookup-num">최근 3번 평균</th><th>가장 싼 곳</th></tr></thead>
   <tbody>{!list.length?<tr><td colSpan={8} className="mes-lookup-empty">{groups.length?'조건에 맞는 품목이 없습니다.':'아직 구매발주서로 산 품목이 없습니다.'}</td></tr>:list.slice(pg*size,(pg+1)*size).map((g,i)=>{const on=open===g.k;return <React.Fragment key={g.k}>
    <tr className={'mes-lookup-row pr-click'+(on?' is-selected':'')} onClick={()=>setOpen(on?null:g.k)} title="이력 보기">
     <td className="pr-no">{pg*size+i+1}</td>
     <td><b>{g.first.item_name}</b>{g.first.spec&&<small className="pr-sub-i"> {g.first.spec}</small>}<small className="pr-sub">{g.first.item_code&&g.first.item_code!=='00073'?g.first.item_code+' · ':''}모두 {fmt(g.qty)} {g.first.unit}</small></td>
     <td className="mes-lookup-num">{g.hist.length}번</td>
     <td className="mes-lookup-num">{g.last?won(g.last.r.unit_price!)+'원':''}</td>
     <td>{g.first.vendor_name}<small className="pr-sub">{md(g.first.ordered_at)}</small></td>
     <td className="mes-lookup-num">{tag(g.last?.change??null)}</td>
     <td className="mes-lookup-num">{g.avg!=null?won(g.avg)+'원':''}</td>
     <td>{g.cheap?<>{g.cheap.vendor_name}<small className="pr-sub">{won(g.cheap.unit_price!)}원</small></>:''}</td></tr>
    {on&&<tr className="pr-ih-detail"><td/><td colSpan={7}><table className="pr-ih-sub"><thead><tr><th>주문한 날</th><th>구매처 · 구매발주서</th><th>발주번호</th><th className="num">수량</th><th className="num">단가</th><th className="num">금액</th><th className="num">지난번보다</th></tr></thead>
     <tbody>{g.hist.map(h=><tr key={h.r.id}><td>{String(h.r.ordered_at||'').slice(0,10)}</td><td><b>{h.r.vendor_name}</b> <small className="sk-sub">{h.r.po_no}</small></td><td>{h.r.order_no||'재고 보충'}</td><td className="num">{fmt(h.r.qty)} {h.r.unit}</td><td className="num">{h.r.unit_price!=null?won(h.r.unit_price)+'원':<small className="sk-sub">단가 없음</small>}</td><td className="num">{h.r.unit_price!=null?won(h.r.unit_price*h.r.qty)+'원':''}</td><td className="num">{tag(h.change)}</td></tr>)}</tbody></table></td></tr>}
   </React.Fragment>;})}</tbody></table></div>
  {list.length>0&&<Pager total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}
 </>;
}

function MonthTotals({pos}:{pos:PurchaseOrder[]}){
 const years=useMemo(()=>{const s=new Set(pos.map(o=>String(o.sent_at).slice(0,4)));s.add(String(new Date().getFullYear()));return [...s].sort().reverse();},[pos]);
 const[year,setYear]=useState(String(new Date().getFullYear()));
 const[month,setMonth]=useState<number>(new Date().getMonth()+1);
 const ofYear=pos.filter(o=>String(o.sent_at).slice(0,4)===year);
 const amt=(o:PurchaseOrder)=>o.items.reduce((t,i)=>t+(i.unit_price!=null?i.unit_price*i.qty:0),0);
 const byMonth=Array.from({length:12},(_,i)=>ofYear.filter(o=>Number(String(o.sent_at).slice(5,7))===i+1));
 const totals=byMonth.map(l=>l.reduce((t,o)=>t+amt(o),0));const max=Math.max(1,...totals);
 const cur=byMonth[month-1]||[];
 const vend=useMemo(()=>{const m=new Map<string,{n:number;amt:number;noPrice:number}>();for(const o of cur){const v=m.get(o.vendor_name)||{n:0,amt:0,noPrice:0};v.n++;v.amt+=amt(o);v.noPrice+=o.items.filter(i=>i.unit_price==null).length;m.set(o.vendor_name,v);}return [...m.entries()].sort((a,b)=>b[1].amt-a[1].amt);},[cur]);// eslint-disable-line react-hooks/exhaustive-deps
 const total=totals[month-1]||0;const noPrice=cur.reduce((t,o)=>t+o.items.filter(i=>i.unit_price==null).length,0);
 // 엑셀(CSV, 엑셀에서 바로 열림): 발주서 줄마다
 function exportCsv(all:boolean){
  const list=all?ofYear:cur;const cell=(v:unknown)=>{const s=String(v??'');return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
  const head=['발주일','구매발주서 번호','구매처','품목','규격','수량','단위','단가','금액','입고 수량','상태','관련 발주번호'];
  const st:Record<string,string>={requested:'요청됨',ordered:'주문함',received:'입고됨',cancelled:'취소'};
  const lines=list.flatMap(o=>o.items.map(i=>[String(o.sent_at).slice(0,10),o.po_no,o.vendor_name,i.item_name,i.spec,i.qty,i.unit,i.unit_price??'',i.unit_price!=null?Math.round(i.unit_price*i.qty):'',i.received_qty,st[i.status]||i.status,i.order_no||'재고 보충'].map(cell).join(',')));
  const blob=new Blob(['\ufeff'+[head.join(','),...lines].join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`구매금액_${year}${all?'':'-'+String(month).padStart(2,'0')}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }
 return <>
  <div className="mes-lookup-tools mes-lookup-multifilter pr-st-filters">
   <select aria-label="연도" value={year} onChange={e=>setYear(e.target.value)}>{years.map(y=><option key={y} value={y}>{y}년</option>)}</select>
   <span>{year}년 합계 <b>{won(totals.reduce((t,x)=>t+x,0))}원</b> · 구매발주서 {ofYear.length}건</span>
  </div>
  <div className="shipment-toolbar">
   <div className="mes-lookup-result">막대를 누르면 그 달 구매처별 금액 <span>· 구매발주서 단가 × 수량, 보낸 날 기준</span></div>
   <div className="shipment-bulk"><button type="button" className="shipment-status-pill shipment-bulk-pill pr-co-pill" disabled={!cur.length} onClick={()=>exportCsv(false)}>⬇ {month}월 엑셀</button><button type="button" className="shipment-status-pill shipment-bulk-pill pr-co-pill" disabled={!ofYear.length} onClick={()=>exportCsv(true)}>⬇ {year}년 전체 엑셀</button></div>
  </div>
  <div className="pr-mt">
   <div className="pr-bars" role="group" aria-label="월별 구매 금액">{totals.map((t,i)=><button key={i} type="button" className={'pr-bar'+(month===i+1?' on':'')} aria-pressed={month===i+1} title={`${i+1}월 ${won(t)}원 · ${byMonth[i].length}건`} onClick={()=>setMonth(i+1)}>
    <span className="pr-bar-v">{t?(t>=1e6?(t/1e6).toFixed(1)+'백만':t>=1e4?Math.round(t/1e4)+'만':won(t)):''}</span><span className="pr-bar-t"><i style={{height:Math.round(t/max*100)+'%'}}/></span><span className="pr-bar-m">{i+1}월</span></button>)}</div>
   <div className="mes-lookup-scroll"><table className="mes-lookup-table pr-mt-table" aria-label={`${month}월 구매처별 금액`}><colgroup>{['','16%','26%','14%'].map((w,i)=><col key={i} style={w?{width:w}:undefined}/>)}</colgroup>
    <thead><tr><th>구매처 ({month}월)</th><th className="mes-lookup-num">발주서</th><th className="mes-lookup-num">금액</th><th className="mes-lookup-num">비율</th></tr></thead>
    <tbody>{!vend.length?<tr><td colSpan={4} className="mes-lookup-empty">{month}월에 보낸 구매발주서가 없습니다.</td></tr>:<>{vend.map(([n,v])=><tr key={n} className="mes-lookup-row"><td><b>{n}</b>{v.noPrice>0&&<small className="pr-sub">단가 없는 품목 {v.noPrice}개</small>}</td><td className="mes-lookup-num">{v.n}</td><td className="mes-lookup-num">{won(v.amt)}원</td><td className="mes-lookup-num">{total?Math.round(v.amt/total*100)+'%':''}</td></tr>)}
     <tr className="pr-mt-sum"><td><b>합계</b>{noPrice>0&&<small className="pr-sub">단가 없음 {noPrice}개는 금액에서 빠짐</small>}</td><td className="mes-lookup-num">{cur.length}</td><td className="mes-lookup-num"><b>{won(total)}원</b></td><td/></tr></>}</tbody></table></div>
  </div>
 </>;
}
