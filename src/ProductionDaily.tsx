import React,{useEffect,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Printer,Sheet} from 'lucide-react';
import './productionDaily.css';

// 생산일보: 작업지시서에서 등록한 생산 실적을 날짜별로 모아 보여준다. 읽기 전용, 모든 계정(작업자 포함).
// 참고용이라 실적 취소는 따로 보이지 않고, 등록한 사람의 최종 결과(등록 − 취소)만 보인다. 다 취소된 등록은 빠진다.
// 날짜는 실적을 등록한 시각(한국 시간) 기준. DB: supabase/migrations/20261208090000_production_daily_net.sql (list_production_daily)

type Row={kind:'entry'|'correction';id:string;at:string;stage:string;qty:number;reason:string|null;worker:string;order_id:string;order_no:string;customer:string;project:string;line_no:number;item_name:string;spec:string;unit:string};
type Span='day'|'week'|'month';
type Group='stage'|'order'|'worker';

const pad=(n:number)=>String(n).padStart(2,'0');
const ymd=(d:Date)=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse=(s:string)=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d);};
const dow=(s:string)=>'일월화수목금토'[parse(s).getDay()];
const fmt=(n:number)=>Number.isInteger(n)?String(n):String(Math.round(n*1000)/1000);
function range(date:string,span:Span):[string,string]{
 const d=parse(date);
 if(span==='day')return [date,date];
 if(span==='week'){const s=new Date(d);s.setDate(d.getDate()-((d.getDay()+6)%7));const e=new Date(s);e.setDate(s.getDate()+6);return [ymd(s),ymd(e)];}
 return [ymd(new Date(d.getFullYear(),d.getMonth(),1)),ymd(new Date(d.getFullYear(),d.getMonth()+1,0))];
}
function shift(date:string,span:Span,dir:number){
 const d=parse(date);
 if(span==='day')d.setDate(d.getDate()+dir);else if(span==='week')d.setDate(d.getDate()+7*dir);else{d.setDate(1);d.setMonth(d.getMonth()+dir);}
 return ymd(d);
}
// 단위가 섞여 있을 수 있어 단위별로 합계 (예: 20 EA · 12 M)
function totals(rows:Row[]){
 const m=new Map<string,number>();
 for(const r of rows)m.set(r.unit,(m.get(r.unit)||0)+(r.kind==='entry'?1:-1)*Number(r.qty));
 const parts=[...m].filter(([,v])=>Math.abs(v)>1e-9).map(([u,v])=>`${fmt(v)} ${u}`);
 return parts.length?parts.join(' · '):'0';
}

export default function ProductionDaily({db,names,myStage,isOrderComplete,onOpenOrder}:{db:SupabaseClient;names:Record<string,string>;myStage?:string|null;isOrderComplete:(orderId:string)=>boolean;onOpenOrder:(orderId:string,stage:string)=>void}){
 const today=ymd(new Date());
 const [date,setDate]=useState(today);
 const [span,setSpan]=useState<Span>('day');
 const [group,setGroup]=useState<Group>('stage');
 const [rows,setRows]=useState<Row[]>([]);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState('');
 const req=useRef(0);
 const [from,to]=range(date,span);

 async function load(){
  const id=++req.current;setLoading(true);setError('');
  const {data,error}=await db.rpc('list_production_daily',{p_from:from,p_to:to});
  if(id!==req.current)return;
  setLoading(false);
  if(error){setError('생산일보를 불러오지 못했습니다: '+error.message);setRows([]);return;}
  setRows(((data as Row[])||[]).filter(r=>r.kind==='entry').map(r=>({...r,qty:Number(r.qty)})));
 }
 useEffect(()=>{void load();},[from,to]);

 const stageOrder=Object.keys(names);
 const entries=rows.filter(r=>r.kind==='entry');
 const orderIds=[...new Set(rows.map(r=>r.order_id))];
 const lineCount=new Set(entries.map(r=>r.order_id+'|'+r.line_no)).size;
 const doneOrders=orderIds.filter(id=>isOrderComplete(id)).length;

 const keyOf=(r:Row)=>group==='stage'?r.stage:group==='order'?r.order_id:r.worker;
 const groups=[...new Set(rows.map(keyOf))].sort((a,b)=>{
  if(group==='stage'){const ia=stageOrder.indexOf(a),ib=stageOrder.indexOf(b);return (ia<0?99:ia)-(ib<0?99:ib);}
  if(group==='order'){const oa=rows.find(r=>r.order_id===a)?.order_no||'',ob=rows.find(r=>r.order_id===b)?.order_no||'';return oa.localeCompare(ob);}
  return a.localeCompare(b,'ko');
 });
 if(group==='stage'&&myStage){const i=groups.indexOf(myStage);if(i>0){groups.splice(i,1);groups.unshift(myStage);}}
 const titleOf=(k:string)=>{
  if(group==='stage')return names[k]||k;
  if(group==='order'){const r=rows.find(x=>x.order_id===k);return r?`${r.order_no} · ${r.customer}`:k;}
  return k;
 };
 // 발주서별·작업자별 묶음은 공정이 섞이므로 합치지 않고 공정별로 나눠 표시(절단 27 M + 절곡 27 M을 54 M으로 보이지 않게)
 const groupTotals=(list:Row[])=>{
  if(group==='stage')return totals(list);
  const st=[...new Set(list.map(r=>r.stage))].sort((x,y)=>{const i=stageOrder.indexOf(x),j=stageOrder.indexOf(y);return (i<0?99:i)-(j<0?99:j);});
  return st.length<2?totals(list):st.map(x=>(names[x]||x)+' '+totals(list.filter(r=>r.stage===x))).join(' · ');
 };
 const multiDay=span!=='day';
 const timeOf=(at:string)=>{const d=new Date(at);return (multiDay?`${pad(d.getMonth()+1)}-${pad(d.getDate())} `:'')+`${pad(d.getHours())}:${pad(d.getMinutes())}`;};
 const label=span==='day'?`${date} (${dow(date)})`:`${from} ~ ${to}`;
 const [notice,setNotice]=useState('');

 // 엑셀 받기: 지금 보는 기간의 실적을 한 줄씩(엑셀에서 바로 열리는 CSV, 한글 깨짐 방지 BOM 포함)
 function downloadExcel(){
  if(!rows.length){setNotice('저장할 실적이 없습니다.');return;}
  const text=(v:unknown)=>{const s=String(v??'');const safe=/^[\s]*[=+@-]/.test(s)?"'"+s:s;return '"'+safe.replace(/"/g,'""')+'"';};
  const head=['일자','시간','공정','발주번호','거래처','프로젝트','품번','품목명','규격','수량','단위','작업자'];
  const body=rows.map(r=>{const d=new Date(r.at);return [text(ymd(d)),text(`${pad(d.getHours())}:${pad(d.getMinutes())}`),text(names[r.stage]||r.stage),text(r.order_no),text(r.customer),text(r.project),String(r.line_no),text(r.item_name),text(r.spec),String(r.qty),text(r.unit),text(r.worker)].join(',');});
  const blob=new Blob(['﻿',[head.map(text).join(','),...body].join('\r\n')],{type:'text/csv;charset=utf-8;'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`THEKEUL_생산일보_${from===to?from:from+'_'+to}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  setNotice('');
 }

 // 인쇄: 새 창에 A4 생산일보 양식(제목·날짜 가운데, 오른쪽 위 결재칸 담당/부서장, 맨 아래 회사명)을 만들어 인쇄
 function printReport(){
  const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
  const sections=groups.map(k=>{const list=rows.filter(r=>keyOf(r)===k);
   const head=['시간','발주번호',...(group!=='order'?['거래처']:[]),'품목명 / 규격','수량',...(group!=='worker'?['작업자']:[])];
   const trs=list.map(r=>'<tr'+(r.kind==='correction'?' class="cancel"':'')+'><td class="nw">'+esc(timeOf(r.at))+'</td><td class="nw">'+esc(r.order_no)+'</td>'+(group!=='order'?'<td>'+esc(r.customer)+'</td>':'')+'<td>'+esc(r.line_no+'. '+r.item_name)+(r.spec?'<br><small>'+esc(r.spec)+'</small>':'')+(r.kind==='correction'?'<br><small>취소: '+esc(r.reason||'사유 없음')+'</small>':'')+'</td>'+'<td class="r nw">'+(r.kind==='correction'?'−':'')+esc(fmt(r.qty)+' '+r.unit)+'</td>'+(group!=='worker'?'<td class="nw">'+esc(r.worker)+'</td>':'')+'</tr>').join('');
   return '<h3>'+esc(titleOf(k))+' <span>'+esc(groupTotals(list))+'</span></h3><table><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+trs+'<tr class="sub"><td colspan="'+(head.length-(group!=='worker'?2:1))+'">소계</td><td class="r nw">'+esc(groupTotals(list))+'</td>'+(group!=='worker'?'<td></td>':'')+'</tr></tbody></table>';}).join('');
  const stageLine=stageOrder.filter(s=>rows.some(r=>r.stage===s)).map(s=>esc(names[s])+' '+esc(totals(rows.filter(r=>r.stage===s)))).join(' · ')||'없음';
  const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>더클이엔지 생산일보 '+esc(label)+'</title><style>'
   +'body{font-family:"Malgun Gothic",Arial,sans-serif;color:#111;padding:18px 18px 40px;font-size:12px}'
   +'.top{display:flex;align-items:center;gap:12px;margin-bottom:14px}'
   +'.title{flex:1;text-align:center}h1{font-size:28px;letter-spacing:12px;margin:0 0 10px;padding-left:12px}.date{font-size:13px;font-weight:700}'
   +'.sign{border-collapse:collapse;width:auto!important;flex:none}.sign th,.sign td{border:1px solid #111;text-align:center;font-weight:700}'
   +'.sign .k{width:30px;font-size:16px;line-height:1.7;padding:0}.sign th{width:96px;height:30px;font-size:16px;background:#fff;letter-spacing:4px}.sign td.b{height:62px}'
   +'.sum{border:1px solid #333;padding:7px 9px;margin:0 0 10px;font-size:13px;line-height:1.6}'
   +'.co{position:fixed;left:0;right:0;bottom:0;text-align:center;font-size:13px}'
   +'h3{font-size:14px;margin:12px 0 0;padding:4px 6px;background:#eceff3;border:1px solid #333;border-bottom:0}h3 span{float:right;font-weight:700}'
   +'table{border-collapse:collapse;width:100%}th,td{border:1px solid #555;padding:4px 5px;text-align:left;vertical-align:middle}th{background:#f4f4f4;font-size:11px}'
   +'small{color:#444}.r{text-align:right}.nw{white-space:nowrap}.cancel td{color:#b00020}.sub td{font-weight:700;background:#fafafa}'
   +'.foot{margin-top:14px;border:1px solid #333;min-height:60px;padding:6px 8px}.foot b{display:block;margin-bottom:4px}'
   +'@media print{body{padding:0 0 10mm}@page{size:A4 portrait;margin:12mm 12mm 16mm}h3{break-after:avoid}tr{break-inside:avoid}}'
   +'</style></head><body>'
   +'<div class="top"><div class="title"><h1>생산일보</h1><div class="date">'+esc(label)+'</div></div>'
   +'<table class="sign"><tr><td class="k" rowspan="2">결<br>재</td><th>담당</th><th>부서장</th></tr><tr><td class="b"></td><td class="b"></td></tr></table></div>'
   +'<div class="sum">처리 발주서 <b>'+orderIds.length+'건</b> · 처리 품목 <b>'+lineCount+'개</b><br>공정별 합계: '+stageLine+'</div>'
   +(rows.length?sections:'<p>이 기간에 등록된 생산 실적이 없습니다.</p>')
   +'<div class="foot"><b>특이사항</b></div>'
   +'<div class="co">(주)더클이엔지</div>'
   +'</body></html>';
  const popup=window.open('','_blank');
  if(!popup){setNotice('인쇄 창이 차단되었습니다. 브라우저 팝업을 허용해 주세요.');return;}
  popup.document.open();popup.document.write(html);popup.document.close();popup.focus();popup.print();
  setNotice('');
 }

 return <section className="pd" aria-label="생산일보">
  <div className="pd-head"><strong>생산일보</strong><small>작업지시서에서 등록한 생산 실적을 등록한 날짜 기준으로 모았습니다.</small>
   <span className="pd-head-actions"><button type="button" className="pd-btn" disabled={loading} onClick={printReport}><Printer size={18} strokeWidth={2} aria-hidden="true"/>인쇄</button><button type="button" className="pd-btn" disabled={loading} onClick={downloadExcel}><Sheet size={18} strokeWidth={2} aria-hidden="true"/>엑셀 받기</button></span></div>
  {notice&&<p className="pd-error" role="status">{notice}</p>}
  <div className="pd-date">
   <button type="button" className="pd-nav" aria-label="이전" onClick={()=>setDate(shift(date,span,-1))}>‹</button>
   <label className="pd-date-box"><span>{span==='day'?'일자':'기간'}</span>
    {span==='day'?<input type="date" value={date} max={today} onChange={e=>e.target.value&&setDate(e.target.value)} aria-label="일자"/>:<b>{label}</b>}
    {span==='day'&&<em>({dow(date)})</em>}
   </label>
   <button type="button" className="pd-nav" aria-label="다음" disabled={to>=today} onClick={()=>setDate(shift(date,span,1))}>›</button>
   <button type="button" className="pd-btn" disabled={date===today} onClick={()=>setDate(today)}>오늘</button>
   <button type="button" className="pd-btn" onClick={()=>void load()}>새로고침</button>
   <span className="pd-spacer"/>
   <div className="pd-pills" role="group" aria-label="기간">
    {([['day','하루'],['week','주간'],['month','월간']] as [Span,string][]).map(([k,l])=><button key={k} type="button" aria-pressed={span===k} onClick={()=>setSpan(k)}>{l}</button>)}
   </div>
  </div>
  <div className="pd-pills pd-group" role="group" aria-label="묶음"><span>묶음</span>
   {([['stage','공정별'],['order','발주서별'],['worker','작업자별']] as [Group,string][]).map(([k,l])=><button key={k} type="button" aria-pressed={group===k} onClick={()=>setGroup(k)}>{l}</button>)}
  </div>

  <div className="pd-cards">
   <div><small>처리 발주서</small><b>{orderIds.length}건</b></div>
   <div><small>처리 품목</small><b>{lineCount}개</b></div>
   <div><small>공정 다 끝난 발주서</small><b className="is-ok">{doneOrders}건</b></div>
  </div>
  <div className="pd-stage-totals">{stageOrder.filter(s=>rows.some(r=>r.stage===s)).map(s=><span key={s}><b>{names[s]}</b> {totals(rows.filter(r=>r.stage===s))}</span>)}</div>

  {error&&<p className="pd-error" role="alert">{error}</p>}
  {loading&&!rows.length&&<p className="pd-empty">불러오는 중…</p>}
  {!loading&&!error&&!rows.length&&<p className="pd-empty">{label}에 등록된 생산 실적이 없습니다.</p>}

  {groups.map(k=>{const list=rows.filter(r=>keyOf(r)===k);const lines=new Set(list.filter(r=>r.kind==='entry').map(r=>r.order_id+'|'+r.line_no)).size;
   return <div key={k} className="pd-section">
    <div className="pd-sec-head"><span>{titleOf(k)}{group==='stage'&&k===myStage&&<em className="pd-mine">내 공정</em>}</span><small>품목 {lines} · {groupTotals(list)}</small></div>
    <div className="pd-scroll"><table className="pd-table">
     <colgroup><col style={{width:multiDay?'96px':'64px'}}/><col style={{width:'17%'}}/>{group!=='order'&&<col className="pd-col-cust" style={{width:'19%'}}/>}<col/>{group!=='stage'&&<col style={{width:'70px'}}/>}<col style={{width:'92px'}}/>{group!=='worker'&&<col style={{width:'112px'}}/>}</colgroup>
     <thead><tr><th>시간</th><th>발주번호</th>{group!=='order'&&<th className="pd-col-cust">거래처</th>}<th>품목명 / 규격</th>{group!=='stage'&&<th>공정</th>}<th className="pd-r">수량</th>{group!=='worker'&&<th>작업자</th>}</tr></thead>
     <tbody>{list.map(r=><tr key={r.kind+r.id} className={r.kind==='correction'?'pd-cancel':undefined}>
      <td className="pd-time">{timeOf(r.at)}</td>
      <td><button type="button" className="pd-order" title="작업지시서 열기" onClick={()=>onOpenOrder(r.order_id,r.stage)}>{r.order_no}</button>{group!=='order'&&<small className="pd-cust-inline">{r.customer}</small>}</td>
      {group!=='order'&&<td className="pd-col-cust">{r.customer}</td>}
      <td><span className="pd-item">{r.line_no}. {r.item_name}</span>{r.spec&&<small>{r.spec}</small>}{r.kind==='correction'&&<small className="pd-reason">취소: {r.reason||'사유 없음'}</small>}</td>
      {group!=='stage'&&<td>{names[r.stage]||r.stage}</td>}
      <td className="pd-r pd-qty">{r.kind==='correction'?'−':''}{fmt(r.qty)} {r.unit}</td>
      {group!=='worker'&&<td>{r.worker}</td>}
     </tr>)}
     <tr className="pd-sub"><td colSpan={(group==='order'?2:3)+1+(group!=='stage'?1:0)} className="pd-sub-label">{titleOf(k)} 소계</td><td className="pd-r">{groupTotals(list)}</td>{group!=='worker'&&<td/>}</tr>
     </tbody>
    </table></div>
   </div>;})}
 </section>;
}
