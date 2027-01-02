// 이카운트 품목 찾기 팝업(2026-12-27): 발주서 수정창에서 품목코드를 치고 Enter. 코드·품목명·규격으로 찾는다(? = 아무 글자).
import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import './stockBoard.css';

export type PickedProduct={prod_cd:string;prod_des:string;size_des:string|null;unit:string|null};

// 품목코드에서 두께: 재질 글자 바로 뒤의 소수(CTB2*1*3P2.3 → 2.3). 폭("CDB4.5*1.5G1.6"의 4.5·1.5)은 빼고, 없으면 ''
export const codeThickness=(code:string)=>{const m=[...code.matchAll(/[A-Za-z](\d+\.\d+)(?![\d*])/g)].pop();return m?m[1]+'T':'';};

export default function ProductPicker({db,title,initial,onPick,onClose}:{db:SupabaseClient;title:string;initial:string;onPick:(p:PickedProduct)=>void;onClose:()=>void}){
 const [term,setTerm]=useState(initial),[found,setFound]=useState<PickedProduct[]|null>(null),[doneFor,setDoneFor]=useState(''),[error,setError]=useState(''),[at,setAt]=useState(0);
 const list=useRef<HTMLDivElement>(null),close=useRef(onClose);close.current=onClose;useBackLayer(true,onClose);
 const q=term.trim(),loading=!!q&&doneFor!==q;
 useEffect(()=>{
  setError('');if(!q){setFound(null);setDoneFor('');return;}
  let live=true;const c=new AbortController();
  const t=setTimeout(async()=>{
   const {data,error}=await db.rpc('search_mes_stock_products',{p_term:q}).abortSignal(c.signal);
   if(!live)return;
   setDoneFor(q);setAt(0);
   if(error){setFound([]);setError('검색하지 못했습니다: '+error.message);return;}
   setFound((data as PickedProduct[])||[]);
  },250);
  return()=>{live=false;clearTimeout(t);c.abort();};
 },[db,q]);
 // Esc는 이 팝업만 닫는다(뒤의 발주서 팝업까지 닫히지 않게 먼저 받아서 멈춤)
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopImmediatePropagation();e.preventDefault();close.current();}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[]);
 useEffect(()=>{list.current?.querySelector('.is-at')?.scrollIntoView({block:'nearest'});},[at]);
 const rows=found||[];
 const onKey=(e:React.KeyboardEvent)=>{
  if(e.nativeEvent.isComposing)return;
  if(e.key==='ArrowDown'){e.preventDefault();setAt(i=>Math.min(i+1,rows.length-1));}
  else if(e.key==='ArrowUp'){e.preventDefault();setAt(i=>Math.max(i-1,0));}
  else if(e.key==='Enter'){e.preventDefault();if(!e.repeat&&!loading&&rows[at])onPick(rows[at]);}
 };
 return createPortal(<div className="sk sk-ov oe-pick-ov" role="presentation" onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)onClose();}}><div className="sk-pop oe-pick" role="dialog" aria-modal="true" aria-label="품목 찾기">
  <div className="sk-pop-h"><h3>품목 찾기</h3><small>{title}</small><button type="button" className="sk-x" aria-label="품목 찾기 닫기" onClick={onClose}>✕</button></div>
  <div className="sk-pop-b"><div className="sk-esearch">
   <div className="sk-esearch-bar"><input autoFocus value={term} placeholder="품목코드·품목명·규격 (예: CTB2*1*3, JOINT CONN H100)" aria-label="찾을 품목" onFocus={e=>e.currentTarget.select()} onChange={e=>setTerm(e.target.value)} onKeyDown={onKey}/></div>
   <p className="sk-sub" role="status">{error||(!q?'품목코드나 품목명 일부를 넣어 주세요.':loading?'찾는 중…':!rows.length?'찾은 품목이 없습니다. 코드 앞부분만 넣거나 품목명·규격으로 찾아 보세요.':`${rows.length}개${rows.length>=50?'까지만 표시 — 더 자세히 넣으면 좁혀집니다':''} · ↑↓로 옮기고 Enter 또는 클릭으로 선택`)}</p>
   {rows.length>0&&<div className={'sk-table sk-esearch-list'+(loading?' is-old':'')} ref={list}><table><thead><tr><th>품목코드</th><th>품목명</th><th>규격</th><th>단위</th></tr></thead>
    <tbody>{rows.map((p,i)=><tr key={p.prod_cd} className={'sk-row'+(i===at?' is-at':'')} onClick={()=>{if(!loading)onPick(p);}}><td><span className="sk-code">{p.prod_cd}</span></td><td><b>{p.prod_des}</b></td><td className="sk-sub">{p.size_des||''}</td><td>{p.unit||''}</td></tr>)}</tbody></table></div>}
  </div></div>
 </div></div>,document.body);
}
