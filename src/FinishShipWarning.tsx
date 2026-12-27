import React,{useEffect} from 'react';
import {useBackLayer} from './backNav';
import {finishDue,finishName,type FinishData} from './finish';
import './finishBoard.css';

// 출고요청 때 후처리가 안 끝난 품목 알림(2026-12-27 시안 finish-gaps): 막지 않고, 빼고 요청하거나 그대로 요청할 수 있다
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;treatment:string;order_qty:number;order_unit:string};
export type FinishShipIssue<L>={l:L;away:{vendor:string;kind:string;qty:number;days:number}[];unsent:{kind:string;qty:number}[]};
const num=(n:number)=>(Math.round(n*1000)/1000).toLocaleString('ko-KR',{maximumFractionDigits:3});

// wanted = 이미 출고요청한 수량 + 이번에 요청할 수량. 후처리가 끝난 수량 안에서 내보내면 알리지 않는다
export function finishShipIssues<L extends Line>(raw:unknown,lines:L[],wanted:(l:L)=>number):FinishShipIssue<L>[]{
 const d=raw as FinishData|null;if(!d||typeof d!=='object'||!Array.isArray(d.shipments)||!Array.isArray(d.sent))return [];
 const due=finishDue({kinds:d.kinds||{},sent:d.sent},lines),today=new Date();today.setHours(0,0,0,0);
 return lines.flatMap(l=>{
  const away=d.shipments.filter(s=>s.line_id===l.id&&Number(s.qty)-Number(s.got)>0.0005).map(s=>({vendor:s.vendor,kind:s.kind,qty:Number(s.qty)-Number(s.got),days:Math.max(0,Math.round((today.getTime()-new Date(s.sent_on+'T00:00:00').getTime())/86400000))}));
  const unsent=due.filter(x=>x.l.id===l.id).map(x=>({kind:x.kind,qty:x.left}));
  const waiting=[...away,...unsent].reduce((n,x)=>n+x.qty,0);
  return waiting>0&&wanted(l)>Number(l.order_qty)-waiting+0.0005?[{l,away,unsent}]:[];
 });
}

export default function FinishShipWarning<L extends Line>({issues,total,orderNo,onClose,onAll,onRest}:{issues:FinishShipIssue<L>[];total:number;orderNo:(l:L)=>string;onClose:()=>void;onAll:()=>void;onRest:()=>void}){
 useBackLayer(true,onClose);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);});
 const rest=total-issues.length,away=issues.filter(x=>x.away.length),unsent=issues.filter(x=>x.unsent.length);
 const name=(l:L)=><>{orderNo(l)} <b>{l.item_name}</b>{l.spec&&<small> {l.spec}</small>}</>;
 return <div className="fb fb-warnwrap"><div className="fb-overlay" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="fb-dialog" role="dialog" aria-modal="true" aria-label="후처리 확인">
  <h3>아직 후처리가 안 끝난 품목이 있습니다</h3>
  {away.length>0&&<div className="fb-warn"><strong>업체에 나가 있음</strong><ul>{away.map(x=><li key={x.l.id}>{name(x.l)} — {x.away.map(a=>`${a.vendor}에 ${num(a.qty)} ${x.l.order_unit} (${a.days?a.days+'일째':'오늘 보냄'})`).join(', ')}</li>)}</ul></div>}
  {unsent.length>0&&<div className="fb-warn"><strong>아직 안 보냄</strong><ul>{unsent.map(x=><li key={x.l.id}>{name(x.l)} — {x.unsent.map(u=>`${finishName[u.kind as 'plate'|'paint']} ${num(u.qty)} ${x.l.order_unit}`).join(', ')}</li>)}</ul></div>}
  <p className="hint">안 보내도 되는 품목이면 후처리 관리에서 "안 보내도 됨"으로 빼면 다시 묻지 않습니다.</p>
  <div className="fb-foot"><button type="button" className="secondary" onClick={onClose}>취소</button><button type="button" className="secondary" onClick={onAll}>그래도 모두 요청</button>{rest>0&&<button type="button" className="fb-main" onClick={onRest}>이 {issues.length}개 빼고 {rest}개만 요청</button>}</div>
 </div></div></div>;
}
