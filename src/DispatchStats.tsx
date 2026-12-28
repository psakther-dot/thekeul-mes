import React,{useMemo,useState} from 'react';
import {isCarry,methodName,needsInfo,ymdIso,type DispatchRequest} from './dispatchTypes';
import type {PrintLine} from './dispatchPrint';

// 출고 현황(2026-12-23 사용자 선택, docs/mockup/dispatch-more.html 8번): 구매 현황(PurchaseStats)과 같은 모양. 출고완료한 날 기준, 운임은 "우리 회사" 부담만 더함
type Row={d:DispatchRequest;ls:PrintLine[];no:string;cust:string;proj:string};
const won=(n:number)=>Math.round(Number(n||0)).toLocaleString('ko-KR');
const p2=(n:number)=>String(n).padStart(2,'0');
const ours=(d:DispatchRequest)=>d.freight_payer==='우리 회사'&&d.freight_cost!=null?Number(d.freight_cost):0;
// 운임을 안 적은 건(거래처 부담·착불, 직납·분체사업부 입고는 빼고)
const noCost=(d:DispatchRequest)=>d.freight_cost==null&&d.method!=='deliver'&&d.method!=='powder'&&d.freight_payer!=='거래처'&&!/착불/.test(d.parcel_type||'');

export default function DispatchStats({rows}:{rows:Row[]}){
 const done=useMemo(()=>rows.filter(r=>r.d.status==='dispatched'&&r.d.dispatched_at).map(r=>({...r,day:ymdIso(r.d.dispatched_at)})).sort((a,b)=>a.day.localeCompare(b.day)),[rows]);
 const now=new Date();const years=[...new Set([...done.map(r=>r.day.slice(0,4)),String(now.getFullYear())])].sort().reverse();
 const[year,setYear]=useState(String(now.getFullYear()));const[month,setMonth]=useState(now.getMonth()+1);const[by,setBy]=useState<'cust'|'car'>('cust');
 const ofYear=done.filter(r=>r.day.startsWith(year+'-'));const byMonth=Array.from({length:12},(_,i)=>ofYear.filter(r=>r.day.slice(5,7)===p2(i+1)));
 const max=Math.max(1,...byMonth.map(l=>l.length));const cur=byMonth[month-1];
 const key=(r:Row)=>by==='cust'?r.cust||'거래처 미등록':isCarry(r.d.method)?[r.d.car_no,r.d.driver_name].filter(Boolean).join(' ')||(r.d.method==='vehicle'?'차량 안 적음':methodName(r.d)):r.d.carrier||'택배사 안 적음';
 const sum=(l:Row[])=>({n:l.length,car:l.filter(r=>r.d.method==='vehicle'&&!needsInfo(r.d)).length,own:l.filter(r=>r.d.method==='deliver').length,pow:l.filter(r=>r.d.method==='powder').length,par:l.filter(r=>r.d.method==='parcel').length,cost:l.reduce((t,r)=>t+ours(r.d),0),no:l.filter(r=>noCost(r.d)).length});
 const m=new Map<string,Row[]>();for(const r of cur){const k=key(r);const g=m.get(k);if(g)g.push(r);else m.set(k,[r]);}
 const table=[...m.entries()].map(([k,l])=>({k,...sum(l)})).sort((a,b)=>b.n-a.n||b.cost-a.cost);const tot=sum(cur),totY=sum(ofYear);
 function exportCsv(all:boolean){
  const cell=(v:unknown)=>{const s=String(v??'');return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
  const head=['출고완료일','발주번호','거래처','프로젝트','출고방식','도착 구분','하차일','차량번호','기사','택배사','송장번호','박스 수','운임','운임 부담','품목 수','품목','주소'];
  const body=(all?ofYear:cur).map(r=>[r.day,r.no,r.cust,r.proj,needsInfo(r.d)?'확인 필요':methodName(r.d),r.d.unload_type,needsInfo(r.d)?'':ymdIso(r.d.unload_at),r.d.car_no,r.d.driver_name,r.d.carrier,r.d.tracking_no,r.d.box_qty,r.d.freight_cost,r.d.freight_payer,r.ls.length,r.ls.map(l=>`${l.item_name} ${l.spec} ${l.qty}${l.unit}`.replace(/\s+/g,' ')).join(' / '),r.d.address].map(cell).join(','));
  const blob=new Blob(['\ufeff'+[head.join(','),...body].join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`출고현황_${year}${all?'':'-'+p2(month)}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }
 return <>
  <div className="mes-lookup-tools mes-lookup-multifilter pr-st-filters">
   <select aria-label="연도" value={year} onChange={e=>setYear(e.target.value)}>{years.map(y=><option key={y} value={y}>{y}년</option>)}</select>
   <span>{year}년 출고 <b>{totY.n.toLocaleString()}건</b> · 운임 <b>{won(totY.cost)}원</b></span>
  </div>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="묶는 방법">{([['cust','거래처별'],['car','차량·택배사별']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(by===k?' active':'')} aria-pressed={by===k} onClick={()=>setBy(k)}>{t}</button>)}</div>
   <div className="shipment-bulk"><button type="button" className="shipment-status-pill shipment-bulk-pill pr-co-pill" disabled={!cur.length} onClick={()=>exportCsv(false)}>⬇ {month}월 엑셀</button><button type="button" className="shipment-status-pill shipment-bulk-pill pr-co-pill" disabled={!ofYear.length} onClick={()=>exportCsv(true)}>⬇ {year}년 전체 엑셀</button></div>
  </div>
  <div className="mes-lookup-result">막대를 누르면 그 달 내용 <span>· 출고완료한 날 기준 · 운임은 우리 회사 부담만 더함</span></div>
  <div className="pr-mt">
   <div className="pr-bars" role="group" aria-label="월별 출고 건수">{byMonth.map((l,i)=><button key={i} type="button" className={'pr-bar'+(month===i+1?' on':'')} aria-pressed={month===i+1} title={`${i+1}월 ${l.length}건`} onClick={()=>setMonth(i+1)}><span className="pr-bar-v">{l.length?l.length+'건':''}</span><span className="pr-bar-t"><i style={{height:Math.round(l.length/max*100)+'%'}}/></span><span className="pr-bar-m">{i+1}월</span></button>)}</div>
   <div className="mes-lookup-scroll"><table className="mes-lookup-table pr-mt-table dsp-mt" aria-label={`${month}월 출고 현황`}><colgroup>{Array.from({length:7},(_,i)=><col key={i}/>)}</colgroup>
    <thead><tr><th>{by==='cust'?'거래처':'차량·택배사'} ({month}월)</th><th className="mes-lookup-num">출고</th><th className="mes-lookup-num">배차</th><th className="mes-lookup-num">직납</th><th className="mes-lookup-num">분체 입고</th><th className="mes-lookup-num">택배·화물</th><th className="mes-lookup-num">운임</th></tr></thead>
    <tbody>{!table.length?<tr><td colSpan={7} className="mes-lookup-empty">{month}월에 출고완료한 요청이 없습니다.</td></tr>:<>{table.map(v=><tr key={v.k} className="mes-lookup-row"><td><b>{v.k}</b>{v.no>0&&<small className="pr-sub">운임 없음 {v.no}건</small>}</td><td className="mes-lookup-num">{v.n}</td><td className="mes-lookup-num">{v.car||''}</td><td className="mes-lookup-num">{v.own||''}</td><td className="mes-lookup-num">{v.pow||''}</td><td className="mes-lookup-num">{v.par||''}</td><td className="mes-lookup-num">{v.cost?won(v.cost)+'원':''}</td></tr>)}
     <tr className="pr-mt-sum"><td><b>합계</b>{tot.no>0&&<small className="pr-sub">운임 없음 {tot.no}건은 빠짐</small>}</td><td className="mes-lookup-num">{tot.n}</td><td className="mes-lookup-num">{tot.car}</td><td className="mes-lookup-num">{tot.own}</td><td className="mes-lookup-num">{tot.pow}</td><td className="mes-lookup-num">{tot.par}</td><td className="mes-lookup-num"><b>{won(tot.cost)}원</b></td></tr></>}</tbody></table></div>
  </div>
 </>;
}
