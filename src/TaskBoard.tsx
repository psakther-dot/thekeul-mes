import {PhoneFilter,phoneHit,usePhoneQuery} from './phone';
import React,{useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Pager,savedPageSize} from './StockBoard';
import {ago,alarmChanged,dueText,isLate,onAlarm,openTaskDialog,setTask,type Task} from './alarm';
import './alarm.css';

// 업무요청 메뉴(2027-01-02 시안 mes-alarm C): 받은 것·보낸 것. 발주서 조회와 같은 틀
type St='new'|'seen'|'done'|'cancel';
const NAME:Record<St,string>={new:'아직 안 봄',seen:'확인함',done:'완료',cancel:'취소'};
const stOf=(t:Task):St=>t.cancelled_at?'cancel':t.done_at?'done':t.seen_at?'seen':'new';
export default function TaskBoard({db,onOpenOrder}:{db:SupabaseClient;onOpenOrder?:(id:string)=>void}){
 const[data,setData]=useState<{in:Task[];out:Task[]}|null>(null);const[err,setErr]=useState('');const[msg,setMsg]=useState('');const[key,setKey]=useState(0);const[busy,setBusy]=useState(false);
 const[box,setBox]=useState<'in'|'out'>('in');const[st,setSt]=useState<'all'|St>('all');const[sort,setSort]=useState<'new'|'due'>('new');const[q,setQ]=useState({body:'',order:'',who:''});
 const[sel,setSel]=useState<Set<string>>(new Set());const[page,setPage]=useState(0);const[size,setSize]=useState(savedPageSize);
 useEffect(()=>{let live=true;void db.rpc('list_mes_tasks').then(({data,error})=>{if(!live)return;if(error){setErr('업무요청을 불러오지 못했습니다: '+error.message);return;}setErr('');const d=data as {in?:Task[];out?:Task[]}|null;setData({in:d?.in||[],out:d?.out||[]});});return()=>{live=false;};},[db,key]);
 useEffect(()=>{const f=()=>setKey(k=>k+1),off=onAlarm('changed',f),t=setInterval(f,30000);return()=>{off();clearInterval(t);};},[]);
 useEffect(()=>{setPage(0);setSel(new Set());},[box,st,sort,q,size]);
 const has=(v:string,x:string)=>!x.trim()||v.toLowerCase().includes(x.trim().toLowerCase());
 const pq=usePhoneQuery();
 const all=data?.[box]||[],found=all.filter(t=>phoneHit(pq,[t.body,t.order_no,t.customer,t.by,t.to])&&has(t.body,q.body)&&has(t.order_no+' '+t.customer,q.order)&&has(box==='in'?t.by:t.to,q.who));
 const list=found.filter(t=>st==='all'||stOf(t)===st).sort((a,b)=>sort==='due'?(a.due||'9999').localeCompare(b.due||'9999')||b.at.localeCompare(a.at):b.at.localeCompare(a.at));
 const pg=Math.min(page,Math.max(0,Math.ceil(list.length/size)-1)),rows=list.slice(pg*size,pg*size+size);
 const run=async(l:Task[],a:'seen'|'done'|'undo'|'cancel')=>{if(!l.length)return;if(a==='cancel'&&!window.confirm(`보낸 업무요청 ${l.length}건을 취소할까요? 받은 사람 화면에서 사라집니다.`))return;
  setBusy(true);const bad:string[]=[];for(const t of l){const e=await setTask(db,t.id,a);if(e)bad.push(e);}setBusy(false);setSel(new Set());setMsg(bad.length?`${bad.length}건을 처리하지 못했습니다: ${bad[0]}`:'');alarmChanged();};
 const picked=list.filter(t=>sel.has(t.id)),pNew=picked.filter(t=>stOf(t)==='new'),pOpen=picked.filter(t=>['new','seen'].includes(stOf(t)));
 const pill=(on:boolean,t:React.ReactNode,f:()=>void,k:string)=><button type="button" key={k} className={'shipment-status-pill'+(on?' active':'')} aria-pressed={on} onClick={f}>{t}</button>;
 return <section className="order-lookup mes-lookup-section sk pr-lookup al-board">
  <div className="row"><h2>업무요청</h2><button type="button" className="secondary" onClick={()=>setKey(k=>k+1)}>새로고침</button></div>
  <p className="hint">직원끼리 주고받은 업무요청을 모아 봅니다. 부서 전체로 온 것은 부서에서 한 명이 완료하면 끝납니다.{onOpenOrder?' 발주서가 붙은 줄을 누르면 발주서가 열립니다.':''}</p>
  {(err||msg)&&<p className="sk-msg" role="status">{err||msg}</p>}
  <PhoneFilter cls="order-lookup mes-lookup-section sk pr-lookup al-board"><div className="mes-lookup-tools mes-lookup-multifilter">{([['body','할 일 검색'],['order','발주번호·거래처 검색'],['who',box==='in'?'보낸 사람 검색':'받는 사람 검색']] as const).map(([k,ph])=><input key={k} value={q[k]} placeholder={ph} aria-label={ph} onChange={e=>{const v=e.target.value;setQ(p=>({...p,[k]:v}));}}/>)}<span>전체 {all.length.toLocaleString()}건</span></div></PhoneFilter>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="받은 것·보낸 것">{([['in','받은 것'],['out','보낸 것']] as const).map(([k,t])=>pill(box===k,<>{t} <span className="shipment-pill-count">{data?.[k].length||0}</span></>,()=>{setBox(k);setSt('all');},k))}</div>
   <div className="al-row2"><div className="shipment-subtabs" role="group" aria-label="상태">{(['all','new','seen','done',...(box==='out'?['cancel']:[])] as ('all'|St)[]).map(k=>pill(st===k,<>{k==='all'?'전체':NAME[k]} <span className="shipment-pill-count">{k==='all'?found.length:found.filter(t=>stOf(t)===k).length}</span></>,()=>setSt(k),k))}</div>
    <PhoneFilter cls="order-lookup mes-lookup-section sk pr-lookup al-board"><div className="mes-lookup-sort" role="group" aria-label="정렬 방법"><span>정렬</span><div className="shipment-subtabs">{pill(sort==='new',<>새것순</>,()=>setSort('new'),'n')}{pill(sort==='due',<>기한순</>,()=>setSort('due'),'d')}</div></div></PhoneFilter></div>
   <div className="shipment-bulk"><label><input type="checkbox" checked={list.length>0&&list.every(t=>sel.has(t.id))} disabled={!list.length} onChange={e=>setSel(e.target.checked?new Set(list.map(t=>t.id)):new Set())}/> 전체 선택 ({picked.length}/{list.length})</label>
    {box==='in'?<><button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!pNew.length} onClick={()=>void run(pNew,'seen')}>선택 {pNew.length}건 확인</button><button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!pOpen.length} onClick={()=>void run(pOpen,'done')}>선택 {pOpen.length}건 완료</button></>
     :<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!pOpen.length} onClick={()=>void run(pOpen,'cancel')}>선택 {pOpen.length}건 요청 취소</button>}
    <button type="button" className="shipment-status-pill shipment-bulk-pill al-new" onClick={()=>openTaskDialog()}>+ 업무요청 보내기</button></div>
  </div>
  <div className="pr-resline"><div className="mes-lookup-result">조회 결과 <strong>{list.length.toLocaleString()}</strong>건 <span>· {sort==='new'?'새것순':'기한순'}</span></div>{list.length>0&&<Pager top total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}</div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table al-table" aria-label="업무요청 목록"><colgroup>{[62,110,0,210,130,130,150,170].map((w,i)=><col key={i} style={w?{width:w}:undefined}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>진행도</th><th>할 일</th><th>발주서</th><th>{box==='in'?'보낸 사람':'받는 사람'}</th><th>기한</th><th>확인 · 완료</th><th>처리</th></tr></thead>
   <tbody>{!rows.length?<tr><td colSpan={8} className="mes-lookup-empty">{!data?(err?'':'불러오는 중…'):all.length?'조건에 맞는 업무요청이 없습니다.':box==='in'?'받은 업무요청이 없습니다.':'보낸 업무요청이 없습니다.'}</td></tr>:rows.map((t,i)=>{const on=sel.has(t.id),n=pg*size+i+1,s=stOf(t),link=!!t.order_id&&!!onOpenOrder;return <tr key={t.id} className={'mes-lookup-row'+(on?' is-selected':'')} style={link?undefined:{cursor:'default'}} title={link?'발주서 보기':undefined} onClick={()=>{if(link)onOpenOrder!(t.order_id!);}}>
    <td className="mes-lookup-select-cell" onClick={e=>e.stopPropagation()}><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${n}번 업무요청 ${on?'선택 해제':'선택'}`} onClick={()=>setSel(p=>{const c=new Set(p);on?c.delete(t.id):c.add(t.id);return c;})}>{n}</button></td>
    <td><span className={'al-st is-'+s}>{NAME[s]}</span></td><td className="al-body"><b>{t.urgent&&<em className="al-urg">긴급</em>}{t.body}</b><small className="pr-sub">{ago(t.at)}</small></td><td>{t.order_no&&<><b>{t.order_no}</b><small className="pr-sub">{t.customer}</small></>}</td>
    <td>{box==='in'?t.by:t.to}{t.dept&&<small className="pr-sub">{box==='in'?`${t.to} 전체로`:'부서 전체'}</small>}</td><td><span className={isLate(t)?'al-late':''}>{dueText(t.due)}</span></td>
    <td>{t.done_at?<>{t.done_by}<small className="pr-sub">{ago(t.done_at)} 완료</small></>:t.seen_at?<>{t.seen_by}<small className="pr-sub">{ago(t.seen_at)} 확인</small></>:null}</td>
    <td onClick={e=>e.stopPropagation()}><span className="al-do">{box==='in'?<>{s==='new'&&<button type="button" className="al-btn" disabled={busy} onClick={()=>void run([t],'seen')}>확인</button>}{(s==='new'||s==='seen')&&<button type="button" className="al-btn is-done" disabled={busy} onClick={()=>void run([t],'done')}>완료</button>}{s==='done'&&<button type="button" className="al-btn" disabled={busy} title="잘못 눌렀을 때 되돌립니다" onClick={()=>void run([t],'undo')}>완료 취소</button>}</>:(s==='new'||s==='seen')&&<button type="button" className="al-btn" disabled={busy} onClick={()=>void run([t],'cancel')}>요청 취소</button>}</span></td></tr>;})}</tbody></table></div>
 </section>;
}
