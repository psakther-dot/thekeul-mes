// 발주서 조회 팝업 위쪽 정보(2026-12-21 사용자 선택 시안 G, docs/mockup/lookup-header.html)
// 위: 거래처 카드(왼쪽 거래처·프로젝트, 오른쪽 담당자 2명) + 일정 카드(발주일자·납기일자)
// 아래: 현장주소(복사·네이버 지도)·운임부담 카드 → 비고 카드 → 특이사항 카드(있으면 노랗게)
// 작업지시된 발주서(main.tsx)와 작업지시 전 발주서(UnissuedDetail.tsx)가 함께 쓴다.
import React,{useEffect,useState} from 'react';
import {CallMap,phoneNo,usePhone} from './phone';
import type {SupabaseClient} from '@supabase/supabase-js';

type V=string|null|undefined;
type Props={db?:SupabaseClient|null;orderId?:string|null;orderDate?:V;customer:V;project:V;customerContact:V;ourContact:V;due:V;address:V;freight:V;remark:V;special:V;
 // 생산관리 계정에서 원본 주문서를 못 읽어 빠진 칸(담당자·운임·특이사항)은 "볼 수 없음"으로
 partial?:boolean;shortDate:(d?:string|null)=>string;daysToDue:(d:string)=>number|null};

// 현장주소 칸에는 "목포시 ○○로 6 홍길동 실장님 010-…"처럼 사람·전화번호가 같이 적혀 있어 지도 검색에는 주소만 보낸다
const TITLE=/(님|실장|부장|과장|대리|팀장|소장|사장|이사|주임|차장|반장|기사|담당|담당자)$/;
const PLACE=/(시|군|구|읍|면|동|리|로|길|가)$/;
export function addressForMap(full:string){
 let s=full.split(/\s*0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/)[0].split(/[(\[]/)[0].trim();
 const t=s.split(/\s+/);let cut=false;
 while(t.length>1&&TITLE.test(t[t.length-1])){t.pop();cut=true;}
 if(cut&&t.length>1&&/^[가-힣]{2,4}$/.test(t[t.length-1])&&!PLACE.test(t[t.length-1]))t.pop();
 s=t.join(' ').replace(/[\s,/·]+$/,'').trim();
 return s||full.trim();
}

export default function OrderInfoCards(p:Props){
 const [orderDate,setOrderDate]=useState<string|null>(p.orderDate??null);
 const phone=usePhone();
 const [copied,setCopied]=useState(false);
 useEffect(()=>{
  if(p.orderDate!==undefined){setOrderDate(p.orderDate||null);return;}
  if(!p.db||!p.orderId){setOrderDate(null);return;}
  let live=true;setOrderDate(null);
  void p.db.rpc('get_mes_order_date',{p_order_id:p.orderId}).then(({data,error})=>{if(live&&!error)setOrderDate(typeof data==='string'&&data?data:null);});
  return()=>{live=false;};
 },[p.db,p.orderId,p.orderDate]);
 const text=(v:V)=>v?<span>{v}</span>:<span className="is-empty">없음</span>;
 const limited=(v:V)=>p.partial?<span className="is-empty">이 계정에서는 볼 수 없음</span>:text(v);
 const days=p.due?p.daysToDue(p.due):null;
 const dueCls=days===null?'':days<0?' is-late':days<=3?' is-soon':'';
 const addr=(p.address||'').trim();
 const copy=()=>{void navigator.clipboard?.writeText(addr).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),1500);});};
 return <div className="mes-oi" role="group" aria-label="발주서 기본 정보">
  <div className="mes-oi-top">
   <section className="mes-oi-card mes-oi-cust">
    <div className="mes-oi-cust-in">
     {/* 거래처와 프로젝트를 따로(2026-12-21 사용자 요청) */}<div className="mes-oi-cust-left"><div><h5><span aria-hidden="true">👤</span>거래처</h5><b className="mes-oi-cust-name">{p.customer||'—'}</b></div><div><h5><span aria-hidden="true">🏗️</span>프로젝트</h5><span className="mes-oi-proj">{p.project||<span className="is-empty">없음</span>}</span></div></div>
     <div className="mes-oi-people"><div><small>거래처 담당자</small>{limited(p.customerContact)}</div><div><small>당사 담당자</small>{limited(p.ourContact)}</div></div>
    </div>
   </section>
   <section className="mes-oi-card mes-oi-when"><h5><span aria-hidden="true">📅</span>일정</h5>
    <div className="mes-oi-row"><span>발주일자</span><b>{orderDate||<span className="is-empty">—</span>}</b></div>
    <div className={'mes-oi-row is-due'+dueCls}><span>납기일자</span><b title={p.due||''}>{p.due?p.shortDate(p.due):'미정'}</b></div>
    {days!==null&&<span className={'mes-oi-dd'+dueCls}>{days<0?`${-days}일 지남`:days===0?'오늘 납기':`${days}일 남음`}</span>}
   </section>
  </div>
  <section className="mes-oi-card mes-oi-site">
   <div><h5><span aria-hidden="true">📍</span>현장주소</h5>{addr?<span className="mes-oi-addr">{addr}
     <button type="button" className="mes-oi-btn" onClick={copy} title="현장주소 복사">{copied?'복사됨':'복사'}</button>
     <a className="mes-oi-btn is-map" href={'https://map.naver.com/p/search/'+encodeURIComponent(addressForMap(addr))} target="_blank" rel="noopener noreferrer" title={'네이버 지도에서 찾기(새 창): '+addressForMap(addr)}>🗺 지도</a></span>:<span className="is-empty">없음</span>}</div>
   <div><h5><span aria-hidden="true">🚚</span>운임부담</h5>{limited(p.freight)}</div>
   {phone&&<div className="ph-acts"><CallMap tel={phoneNo(addr,p.customerContact)} address={addr}/></div>}
  </section>
  <section className="mes-oi-card"><h5><span aria-hidden="true">💬</span>비고</h5>{text(p.remark)}</section>
  <section className={'mes-oi-card mes-oi-note'+(p.special&&!p.partial?' has-note':'')}><h5><span aria-hidden="true">📝</span>특이사항</h5>{limited(p.special)}</section>
 </div>;
}
