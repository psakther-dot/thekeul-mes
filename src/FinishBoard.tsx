import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import {isShipCode} from './shipCode';
import {autoFinish,finishName,finishVendors,type FinishKind} from './finish';
import './finishBoard.css';

// 후처리 관리(2026-12-16 사용자 선택 시안 A 목록형): 보낼 품목 → 진행중(2026-12-17 '나가 있음'에서 이름 변경) → 입고 완료
// DB: supabase/migrations/20261216120000_finish_moves.sql. 완료 체크·출고는 건드리지 않는다.
type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;treatment:string;order_qty:number;order_unit:string};
type Receipt={id:string;qty:number;received_on:string;note:string;by:string};
type Shipment={id:string;line_id:string;kind:'plate'|'paint';vendor:string;qty:number;got:number;sent_on:string;last_on:string|null;note:string;by:string;receipts:Receipt[]};
type Data={can_manage:boolean;kinds:Record<string,FinishKind>;sent:{line_id:string;kind:string;qty:number}[];shipments:Shipment[]};
type Props={db:SupabaseClient;orders:Order[];lines:Line[];cancelled:Record<string,string>;ready:Record<string,unknown>;isShipped:(o:Order,l:Line)=>boolean;
 shortDate:(d?:string|null)=>string;dueTag:(d?:string|null)=>React.ReactNode;onOpenOrder?:(orderId:string)=>void;startTab?:'send'|'away'|'back';startKind?:'plate'|'paint'};
type Tab='send'|'away'|'back';
type Form={mode:'send'|'receive';date:string;note:string;qty:Record<string,string>;plate:string;other:string};

const num=(n:number)=>(Math.round(n*1000)/1000).toLocaleString('ko-KR',{maximumFractionDigits:3});
const ymd=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const daysFrom=(d:string,to=ymd(new Date()))=>Math.round((new Date(to+'T00:00:00').getTime()-new Date(d+'T00:00:00').getTime())/86400000);

export default function FinishBoard({db,orders,lines,cancelled,ready,isShipped,shortDate,dueTag,onOpenOrder,startTab,startKind}:Props){
 const [data,setData]=useState<Data|null>(null);const [error,setError]=useState('');const [notice,setNotice]=useState('');
 const [tab,setTab]=useState<Tab>(startTab||'send');const [kindView,setKindView]=useState<'all'|FinishKind>(startKind||'all');const [vendor,setVendor]=useState('');const [search,setSearch]=useState('');
 const [picked,setPicked]=useState<Record<string,boolean>>({});const [open,setOpen]=useState<Record<string,boolean>>({});const [form,setForm]=useState<Form|null>(null);const [formError,setFormError]=useState('');const [busy,setBusy]=useState(false);
 const load=async()=>{const {data:d,error:e}=await db.rpc('list_mes_finish');if(e)setError('후처리 목록을 불러오지 못했습니다: '+e.message);else{setError('');setData(d as Data);}};
 useEffect(()=>{void load();},[db,orders]);
 const close=()=>{if(!busy){setForm(null);setFormError('');}};
 useBackLayer(!!form,close);
 useEffect(()=>{if(!form)return;const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[!!form,busy]);

 const orderById=useMemo(()=>new Map(orders.map(o=>[o.id,o])),[orders]);
 const lineById=useMemo(()=>new Map(lines.map(l=>[l.id,l])),[lines]);
 const kindOf=(l:Line)=>{const auto=autoFinish(l.item_name,l.treatment);const set=data?.kinds[l.id];return {kind:set||auto.kind,color:(set||auto.kind)==='paint'?auto.color:''};};
 const match=(o:Order|undefined,l:Line|undefined,extra='')=>{const q=search.trim().toLowerCase();return !q||[o?.order_no,o?.customer,o?.project,l?.item_name,l?.spec,extra].join(' ').toLowerCase().includes(q);};

 // 보낼 품목: 출고완료·취소·완료 체크된 것은 빼고, 그 후처리로 아직 안 보낸 수량이 남은 것
 const sendRows=useMemo(()=>{
  if(!data)return [];
  const sent=new Map(data.sent.map(x=>[x.line_id+':'+x.kind,Number(x.qty)]));
  return lines.flatMap(l=>{const o=orderById.get(l.order_id);if(!o||cancelled[o.id]||ready[l.id]||isShipCode(l.item_name)||isShipped(o,l))return [];
   const k=kindOf(l);const left=Math.round((Number(l.order_qty)-(sent.get(l.id+':'+k.kind)||0))*1000)/1000;
   return left>0?[{l,o,...k,left}]:[];})
   .sort((a,b)=>(a.o.due_date||'9999').localeCompare(b.o.due_date||'9999')||a.o.order_no.localeCompare(b.o.order_no)||a.l.line_no-b.l.line_no);
 },[data,lines,orders,cancelled,ready]);
 const moves=(data?.shipments||[]).map(s=>{const l=lineById.get(s.line_id);return {s,l,o:l?orderById.get(l.order_id):undefined,left:Math.round((Number(s.qty)-Number(s.got))*1000)/1000};});
 const away=moves.filter(x=>x.left>0);
 const back=moves.filter(x=>x.left<=0).sort((a,b)=>(b.s.last_on||'').localeCompare(a.s.last_on||''));
 const shownSend=sendRows.filter(r=>(kindView==='all'?r.kind!=='none':r.kind===kindView)&&match(r.o,r.l));
 const moveOk=(x:typeof moves[number])=>(kindView==='all'||x.s.kind===kindView)&&(!vendor||x.s.vendor===vendor)&&match(x.o,x.l,x.s.vendor);
 const shownAway=away.filter(moveOk),shownBack=back.filter(moveOk);
 const vendors=[...new Set((tab==='away'?away:back).map(x=>x.s.vendor))].sort((a,b)=>a.localeCompare(b,'ko'));
 const can=!!data?.can_manage;
 // 고른 것 중 지금 탭에 보이는 것만 처리한다(검색·필터로 가려진 것은 빠짐)
 const pickedSend=shownSend.filter(r=>picked[r.l.id]&&r.kind!=='none'),pickedAway=shownAway.filter(x=>picked[x.s.id]);
 const ids=tab==='send'?shownSend.filter(r=>r.kind!=='none').map(r=>r.l.id):tab==='away'?shownAway.map(x=>x.s.id):[];
 const pickedCount=ids.filter(id=>picked[id]).length;
 const go=(t:Tab)=>{setTab(t);setError('');setPicked({});setOpen({});setVendor('');setNotice('');if(t!=='send'&&kindView==='none')setKindView('all');};

 async function run(job:()=>PromiseLike<{error:{message:string}|null}>,ok:string,fail:(m:string)=>void=setError){
  if(busy)return false;setBusy(true);setNotice('');setError('');
  try{const {error:e}=await job();if(e){fail(e.message);return false;}setNotice(ok);setError('');setPicked({});await load();return true;}
  catch(e){fail(e instanceof Error?e.message:String(e));return false;}
  finally{setBusy(false);}
 }
 const setKind=(l:Line,k:string)=>void run(()=>db.rpc('set_mes_finish_kind',{p_line_ids:[l.id],p_kind:k==='auto'?null:k}),`${l.item_name} 구분을 바꿨습니다.`);
 const openForm=(mode:Form['mode'])=>{setFormError('');setNotice('');setError('');setForm({mode,date:ymd(new Date()),note:'',plate:'',other:'',
  qty:Object.fromEntries(mode==='send'?pickedSend.map(r=>[r.l.id,String(r.left)]):pickedAway.map(x=>[x.s.id,String(x.left)]))});};
 async function submit(){
  if(!form)return;
  const bad=(v:string,max:number)=>!(Number(v)>0)||Number(v)>max;
  if(!form.date)return setFormError('날짜를 고르세요.');
  if(form.mode==='send'){
   if(pickedSend.some(r=>r.kind==='plate')&&!form.plate)return setFormError('도금 업체를 고르세요.');
   const wrong=pickedSend.find(r=>bad(form.qty[r.l.id],r.left));if(wrong)return setFormError(`${wrong.l.item_name}: 수량은 ${num(wrong.left)}까지 적을 수 있습니다.`);
   const plate=form.plate==='기타'&&form.other.trim()?`기타(${form.other.trim()})`:form.plate;
   const items=pickedSend.map(r=>({line_id:r.l.id,kind:r.kind,vendor:r.kind==='plate'?plate:finishVendors.paint[0],qty:Number(form.qty[r.l.id])}));
   if(await run(()=>db.rpc('send_mes_finish',{p_items:items,p_sent_on:form.date,p_note:form.note}),`${items.length}품목을 보냈습니다. "진행중" 탭에서 볼 수 있습니다.`,setFormError))setForm(null);
  }else{
   const wrong=pickedAway.find(x=>bad(form.qty[x.s.id],x.left));if(wrong)return setFormError(`${wrong.l?.item_name||'품목'}: 수량은 ${num(wrong.left)}까지 적을 수 있습니다.`);
   const items=pickedAway.map(x=>({shipment_id:x.s.id,qty:Number(form.qty[x.s.id])}));
   if(await run(()=>db.rpc('receive_mes_finish',{p_items:items,p_received_on:form.date,p_note:form.note}),`${items.length}품목을 입고했습니다.`,setFormError))setForm(null);
  }
 }
 const cancelSend=()=>{const n=pickedAway.length;if(n&&window.confirm(`선택한 ${n}품목의 보내기 기록을 취소합니다.\n\n잘못 눌렀을 때만 쓰세요. "보낼 품목"으로 돌아갑니다.\n\n계속할까요?`))void run(()=>db.rpc('cancel_mes_finish',{p_shipment_ids:pickedAway.map(x=>x.s.id)}),`${n}품목의 보내기를 취소했습니다.`);};
 const cancelReceipt=(s:Shipment,name:string)=>{if(window.confirm(`${name}\n\n이 품목의 입고 기록을 모두 취소합니다. "진행중"으로 돌아갑니다.\n\n계속할까요?`))void run(()=>db.rpc('cancel_mes_finish_receipts',{p_receipt_ids:s.receipts.map(r=>r.id)}),'입고를 취소했습니다.');};

 const pick=(id:string,i:number,name:string,disabled=false)=><button type="button" className={'fb-pick'+(picked[id]?' on':'')} aria-pressed={!!picked[id]} aria-label={`${i+1}번 ${name} 선택`} disabled={!can||disabled} onClick={()=>setPicked(p=>({...p,[id]:!p[id]}))}>{i+1}</button>;
 const orderNo=(o?:Order)=>!o?'—':onOpenOrder?<button type="button" className="fb-no" title="발주서 상세 보기" onClick={()=>onOpenOrder(o.id)}>{o.order_no}</button>:<b>{o.order_no}</b>;
 const itemCell=(l?:Line)=><><b>{l?.item_name||'삭제된 품목'}</b>{l?.spec&&<small> {l.spec}</small>}</>;
 const kindTag=(k:FinishKind,c='')=><span className={'fb-tag k-'+k}>{finishName[k]}{c&&` · ${c}`}</span>;
 const all=ids.length>0&&pickedCount===ids.length;
 // 발주번호별 묶음(2026-12-17 사용자 요청): 한 발주서의 도금·도장을 한 줄로 묶고, 누르면 품목이 펼쳐진다
 const groupBy=<T,>(list:T[],order:(x:T)=>Order|undefined)=>{const m=new Map<string,{key:string;o?:Order;list:T[]}>();for(const x of list){const o=order(x),key=o?.id||'';const g=m.get(key)||{key,o,list:[]};g.list.push(x);m.set(key,g);}return [...m.values()];};
 const groupKeys=[...new Set((tab==='send'?shownSend.map(r=>r.o.id):(tab==='away'?shownAway:shownBack).map(x=>x.o?.id||'')))];
 const allOpen=groupKeys.length>0&&groupKeys.every(k=>open[k]);
 const groupHead=(key:string,o:Order|undefined,n:number,cols:number,pickIds:string[],tags:React.ReactNode,right:React.ReactNode)=>{
  const on=pickIds.filter(id=>picked[id]).length,full=on>0&&on===pickIds.length,toggle=()=>setOpen(p=>({...p,[key]:!p[key]}));
  return <tr className={'fb-group'+(open[key]?' is-open':'')+(on?' is-picked':'')} onClick={e=>{if(!(e.target as HTMLElement).closest('button,input,label'))toggle();}}><td colSpan={cols}><div>
   {can&&pickIds.length>0&&<label className="fb-gpick"><input type="checkbox" aria-label={`${o?.order_no||''} 묶음 전체 선택`} checked={full} ref={el=>{if(el)el.indeterminate=on>0&&!full;}} onChange={()=>setPicked(p=>({...p,...Object.fromEntries(pickIds.map(id=>[id,!full]))}))}/></label>}
   <button type="button" className="fb-toggle" aria-expanded={!!open[key]} aria-label={`${o?.order_no||''} 품목 ${open[key]?'접기':'펼치기'}`} onClick={toggle}>{open[key]?'▾':'▸'}</button>
   {orderNo(o)}{o&&cancelled[o.id]&&<span className="fb-tag is-late">발주 취소됨</span>}<span className="fb-gname"><b>{o?.customer||'—'}</b>{o?.project&&<small> {o.project}</small>}</span>
   <span className="fb-gtags">{tags}</span><span className="fb-gcount">{on>0&&<b>{on} / </b>}{n}품목</span><span className="fb-gright">{right}</span>
  </div></td></tr>;};
 const countTags=(list:{k:FinishKind;v?:string}[])=>[...new Map(list.map(x=>[(x.v||'')+x.k,x])).values()].sort((a,b)=>['plate','paint','none'].indexOf(a.k)-['plate','paint','none'].indexOf(b.k)).map(x=><span key={(x.v||'')+x.k} className={'fb-tag k-'+x.k}>{x.v&&x.v+' · '}{finishName[x.k]} {list.filter(y=>y.k===x.k&&y.v===x.v).length}</span>);
 const dayTag=(d:number)=><span className={'fb-tag '+(d>=5?'is-late':d>=2?'is-soon':'is-new')}>{d<=0?'오늘':`${d}일째`}</span>;
 const tabs:[Tab,string,number][]=[['send','보낼 품목',sendRows.filter(r=>r.kind!=='none').length],['away','진행중',away.length],['back','입고 완료',back.length]];
 const kinds:['all'|FinishKind,string][]=[['all','전체'],['plate','도금'],['paint','도장'],...(tab==='send'?[['none','후처리 없음'] as [FinishKind,string]]:[])];

 return <section className="fb">
  <div className="fb-head"><h2>후처리 관리</h2><button type="button" className="secondary" onClick={()=>void load()}>새로고침</button></div>
  <p className="hint">도금·도장 보낼 품목을 고르고, 나가 있는 품목과 돌아온 품목을 봅니다. 품목명 표기(H.D.G, 색상)로 자동으로 나누며, 틀린 것은 "후처리" 칸에서 바꿀 수 있습니다.</p>
  <div className="fb-bar">
   <div className="fb-tabs" role="group" aria-label="단계">{tabs.map(([t,n,c])=><button type="button" key={t} className={tab===t?'on':''} aria-pressed={tab===t} onClick={()=>go(t)}>{n}<i>{c}</i></button>)}</div>
   <div className="fb-tabs" role="group" aria-label="후처리 종류">{kinds.map(([k,n])=><button type="button" key={k} className={kindView===k?'on':''} aria-pressed={kindView===k} onClick={()=>{setKindView(k);setPicked({});}}>{n}</button>)}</div>
   {tab!=='send'&&<select aria-label="업체" value={vendor} onChange={e=>{setVendor(e.target.value);setPicked({});}}><option value="">전체 업체</option>{vendors.map(v=><option key={v}>{v}</option>)}</select>}
   {groupKeys.length>0&&<button type="button" className="secondary fb-undo" onClick={()=>setOpen(allOpen?{}:Object.fromEntries(groupKeys.map(k=>[k,true])))}>{allOpen?'모두 접기':'모두 펼치기'}</button>}
   <input aria-label="후처리 검색" placeholder="발주번호·거래처·품목 검색" value={search} onChange={e=>setSearch(e.target.value)}/>
  </div>
  {can&&tab!=='back'&&<div className="fb-bar">
   <label className="fb-all"><input type="checkbox" checked={all} disabled={!ids.length} onChange={()=>setPicked(all?{}:Object.fromEntries(ids.map(id=>[id,true])))}/> 전체 선택 ({pickedCount}/{ids.length})</label>
   {tab==='send'?<button type="button" className="fb-main" disabled={!pickedSend.length||busy} onClick={()=>openForm('send')}>선택 {pickedSend.length}품목 후처리 보내기</button>
   :<><button type="button" className="fb-main is-in" disabled={!pickedAway.length||busy} onClick={()=>openForm('receive')}>선택 {pickedAway.length}품목 입고</button><button type="button" className="secondary fb-undo" disabled={!pickedAway.length||busy} onClick={cancelSend}>보내기 취소</button></>}
  </div>}
  {error&&<p className="fb-error" role="alert">{error}</p>}{notice&&<p className="fb-notice" role="status">{notice}</p>}
  {data&&!can&&<p className="hint">조회 전용 · 보내기와 입고는 관리자, 생산관리, 출하 담당자가 할 수 있습니다.</p>}
  {!data?!error&&<p className="fb-empty">불러오는 중…</p>:<div className="fb-table">
   {tab==='send'&&(!shownSend.length?<p className="fb-empty">{search?'검색 결과가 없습니다.':'보낼 품목이 없습니다.'}</p>:<table><thead><tr><th>선택</th><th>품목</th><th className="n">보낼 수량</th><th>후처리</th></tr></thead>
    {groupBy(shownSend,r=>r.o).map(g=><tbody key={g.key}>{groupHead(g.key,g.o,g.list.length,4,g.list.filter(r=>r.kind!=='none').map(r=>r.l.id),countTags(g.list.map(r=>({k:r.kind}))),<>납기 {shortDate(g.o?.due_date)||'미정'}{dueTag(g.o?.due_date)}</>)}
     {open[g.key]&&g.list.map((r,i)=><tr key={r.l.id} className={picked[r.l.id]?'is-picked':''}><td>{pick(r.l.id,i,r.l.item_name,r.kind==='none')}</td><td className="fb-item">{itemCell(r.l)}</td>
     <td className="n">{num(r.left)} {r.l.order_unit}{r.left<Number(r.l.order_qty)&&<small> / {num(Number(r.l.order_qty))}</small>}</td>
     <td><span className="fb-kind">{can?<select aria-label={`${r.l.item_name} 후처리 구분`} className={'k-'+r.kind} value={r.kind} disabled={busy} onChange={e=>setKind(r.l,e.target.value)}><option value="plate">도금</option><option value="paint">도장</option><option value="none">없음</option></select>:kindTag(r.kind)}{r.color&&<small>{r.color}</small>}</span></td></tr>)}</tbody>)}</table>)}
   {tab==='away'&&(!shownAway.length?<p className="fb-empty">{search||vendor||kindView!=='all'?'조건에 맞는 품목이 없습니다.':'나가 있는 품목이 없습니다.'}</p>:<table><thead><tr><th>선택</th><th>품목</th><th>업체</th><th className="n">보낸 수량</th><th className="n">남은 수량</th><th>보낸 날</th><th>나간 지</th></tr></thead>
    {groupBy(shownAway,x=>x.o).map(g=><tbody key={g.key}>{groupHead(g.key,g.o,g.list.length,7,g.list.map(x=>x.s.id),countTags(g.list.map(x=>({k:x.s.kind,v:x.s.vendor}))),dayTag(Math.max(...g.list.map(x=>daysFrom(x.s.sent_on)))))}
     {open[g.key]&&g.list.map(({s,l,left},i)=><tr key={s.id} className={picked[s.id]?'is-picked':''}><td>{pick(s.id,i,l?.item_name||'')}</td><td className="fb-item">{itemCell(l)}{s.note&&<small className="fb-memo">{s.note}</small>}</td><td><b>{s.vendor}</b> {kindTag(s.kind)}</td>
     <td className="n">{num(Number(s.qty))} {l?.order_unit}</td><td className="n"><b>{num(left)}</b>{Number(s.got)>0&&<><small> ({num(Number(s.got))} 입고)</small>{can&&<button type="button" className="secondary fb-undo fb-undo-small" disabled={busy} onClick={()=>cancelReceipt(s,l?.item_name||'')}>입고 취소</button>}</>}</td><td title={s.by&&`${s.by} 처리`}>{shortDate(s.sent_on)}</td>
     <td>{dayTag(daysFrom(s.sent_on))}</td></tr>)}</tbody>)}</table>)}
   {tab==='back'&&(!shownBack.length?<p className="fb-empty">{search||vendor||kindView!=='all'?'조건에 맞는 품목이 없습니다.':'최근 90일 동안 입고 완료된 품목이 없습니다.'}</p>:<table><thead><tr><th>받은 날</th><th>품목</th><th>업체</th><th className="n">수량</th><th>걸린 날</th>{can&&<th/>}</tr></thead>
    {groupBy(shownBack,x=>x.o).map(g=><tbody key={g.key}>{groupHead(g.key,g.o,g.list.length,can?6:5,[],countTags(g.list.map(x=>({k:x.s.kind,v:x.s.vendor}))),<>마지막 입고 {shortDate(g.list[0].s.last_on)}</>)}
     {open[g.key]&&g.list.map(({s,l})=><tr key={s.id}><td title={s.receipts.map(r=>`${r.received_on} ${num(Number(r.qty))} ${r.by}`).join('\n')}>{shortDate(s.last_on)}{s.receipts.length>1&&<small> ({s.receipts.length}번에 나눠)</small>}</td>
     <td className="fb-item">{itemCell(l)}{[s.note,...s.receipts.map(r=>r.note)].filter(Boolean).length>0&&<small className="fb-memo">{[s.note,...s.receipts.map(r=>r.note)].filter(Boolean).join(' / ')}</small>}</td><td><b>{s.vendor}</b> {kindTag(s.kind)}</td><td className="n">{num(Number(s.qty))} {l?.order_unit}</td><td>{Math.max(0,daysFrom(s.sent_on,s.last_on||s.sent_on))||'당'}일</td>
     {can&&<td><button type="button" className="secondary fb-undo" disabled={busy} onClick={()=>cancelReceipt(s,l?.item_name||'')}>입고 취소</button></td>}</tr>)}</tbody>)}</table>)}
  </div>}

  {form&&<div className="fb-overlay" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)close();}}><form className="fb-dialog" role="dialog" aria-modal="true" aria-label={form.mode==='send'?'후처리 보내기':'후처리 입고'} noValidate onSubmit={e=>{e.preventDefault();void submit();}}>
   <h3>{form.mode==='send'?'후처리 보내기':'입고'}</h3>
   <div className="fb-field"><span>{form.mode==='send'?'품목과 수량 (일부만 보내도 됩니다)':'받은 수량 (나눠서 받아도 됩니다)'}</span><div className="fb-lines">
    {form.mode==='send'?pickedSend.map(r=><label key={r.l.id}><span>{itemCell(r.l)}<small className="fb-memo">{r.o.order_no} · {r.o.customer} · {finishName[r.kind]}{r.color&&` ${r.color}`}</small></span><input type="number" step="any" min="0" inputMode="decimal" aria-label={`${r.l.item_name} 보낼 수량`} value={form.qty[r.l.id]??''} onChange={e=>setForm({...form,qty:{...form.qty,[r.l.id]:e.target.value}})}/><em>{r.l.order_unit}</em></label>)
    :pickedAway.map(x=><label key={x.s.id}><span>{itemCell(x.l)}<small className="fb-memo">{x.s.vendor} · {shortDate(x.s.sent_on)} 보냄 · 남은 {num(x.left)}</small></span><input type="number" step="any" min="0" inputMode="decimal" aria-label={`${x.l?.item_name} 받은 수량`} value={form.qty[x.s.id]??''} onChange={e=>setForm({...form,qty:{...form.qty,[x.s.id]:e.target.value}})}/><em>{x.l?.order_unit}</em></label>)}
   </div></div>
   {form.mode==='send'&&pickedSend.some(r=>r.kind==='plate')&&<div className="fb-field"><span>도금 업체</span><div className="fb-vendors">{finishVendors.plate.map(v=><button type="button" key={v} className={form.plate===v?'on':''} aria-pressed={form.plate===v} onClick={()=>setForm({...form,plate:v})}>{v}</button>)}</div>
    {form.plate==='기타'&&<input aria-label="기타 업체명" placeholder="업체명 (안 적어도 됩니다)" maxLength={40} value={form.other} onChange={e=>setForm({...form,other:e.target.value})}/>}</div>}
   {form.mode==='send'&&pickedSend.some(r=>r.kind==='paint')&&<div className="fb-field"><span>도장</span><div className="fb-vendors"><b>{finishVendors.paint[0]}</b></div></div>}
   <label className="fb-field"><span>{form.mode==='send'?'보낸 날':'받은 날'}</span><input type="date" value={form.date} max={ymd(new Date())} onChange={e=>setForm({...form,date:e.target.value})}/></label>
   <label className="fb-field"><span>메모</span><input placeholder={form.mode==='send'?'예: 급함, 금요일까지':'예: 2개 불량'} maxLength={300} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></label>
   {formError&&<p className="fb-error" role="alert">{formError}</p>}
   <div className="fb-foot"><button type="button" className="secondary" disabled={busy} onClick={close}>취소</button><button type="submit" className={'fb-main'+(form.mode==='receive'?' is-in':'')} disabled={busy}>{busy?'저장 중…':form.mode==='send'?'보내기':'입고'}</button></div>
  </form></div>}
 </section>;
}
