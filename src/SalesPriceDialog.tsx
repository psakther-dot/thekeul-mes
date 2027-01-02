import React,{useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import {isShipCode} from './shipCode';
import {vatOf,won} from './orderPrices';
import {supplyOf,type Sale} from './salesSheet';

// 판매대기 [단가 입력하기](2026-12-29 사용자 요청): 여기서 넣은 단가는 발주서 단가로 저장되어 발주서 금액 보기·거래명세서에도 그대로 나온다.
// DB: supabase/migrations/20261229150000_sales_price_input.sql. 이카운트로는 보내지 않는다.
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:4});
const plain=(v:string)=>v.replace(/[,\s원₩]/g,'');
const good=(v:string)=>v===''||/^\d{1,12}(\.\d{1,4})?$/.test(v);

export default function SalesPriceDialog({db,sale,onClose,onSaved}:{db:SupabaseClient;sale:Sale;onClose:()=>void;onSaved:(n:number)=>void}){
 const[v,setV]=useState<string[]>(()=>sale.lines.map(l=>l.unit_price?fmt(l.unit_price):''));
 const[busy,setBusy]=useState(false);const[err,setErr]=useState('');const box=useRef<HTMLTableSectionElement>(null);
 const first=Math.max(0,sale.lines.findIndex(l=>supplyOf(l)==null&&!isShipCode(l.item_name)));
 const val=v.map(plain);const sup=sale.lines.map((l,i)=>good(val[i])&&Number(val[i])>0?Math.round(Number(val[i])*l.qty):null);
 const changed=sale.lines.map((l,i)=>Number(val[i]||0)!==Number(l.unit_price||0));const n=changed.filter(Boolean).length;
 const left=sale.lines.filter((l,i)=>sup[i]==null&&!isShipCode(l.item_name)).length;
 const sum=sup.reduce<number>((t,a)=>t+(a||0),0),vat=sup.reduce<number>((t,a)=>t+(a?vatOf(a):0),0);
 const close=()=>{if(busy||(n&&!window.confirm('넣은 단가를 저장하지 않고 닫을까요?')))return;onClose();};useBackLayer(true,close);
 const go=(i:number)=>{const e=box.current?.querySelectorAll('input')[i];e?.focus();e?.select();};
 async function save(){
  const bad=val.findIndex(x=>!good(x));if(bad>=0){setErr(`${sale.lines[bad].item_name}: 단가는 숫자로 넣으세요.`);go(bad);return;}
  if(!n||busy)return;setBusy(true);setErr('');
  const {data,error}=await db.rpc('save_mes_order_line_prices',{p_order:sale.order_id,p_prices:Object.fromEntries(sale.lines.flatMap((l,i)=>changed[i]?[[l.line_id,val[i]||'0']]:[]))});
  setBusy(false);if(error){setErr('저장 실패: '+error.message+(/could not find|schema cache/i.test(error.message)?' (단가 입력 DB가 아직 적용되지 않았습니다)':''));return;}onSaved(Number(data)||0);
 }
 // 엑셀에서 여러 줄을 복사해 붙이면 아래 줄까지 차례로 채움
 const paste=(i:number,e:React.ClipboardEvent)=>{const l=e.clipboardData.getData('text').replace(/\r/g,'').replace(/\n+$/,'').split('\n');if(l.length<2)return;e.preventDefault();setV(p=>p.map((x,k)=>k>=i&&k<i+l.length?l[k-i].split('\t')[0].trim():x));};
 return <div className="sk-ov" role="presentation" onClick={close}><div className="sk-pop is-wide sh-pop" role="dialog" aria-modal="true" aria-label="단가 입력" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}}>
  <div className="sk-pop-h"><h3>₩ 단가 입력</h3><span className="sk-sub">{[sale.order_no,sale.customer,sale.project].filter(Boolean).join(' · ')}</span><button type="button" className="sk-x" aria-label="닫기" disabled={busy} onClick={close}>✕</button></div>
  <div className="sk-pop-b">
   <p className="sk-sub">여기서 넣은 단가는 발주서에도 저장됩니다(발주서 조회 [₩ 금액 보기], 거래명세서). Enter를 누르면 다음 줄로 갑니다. 엑셀에서 단가 여러 줄을 복사해 붙여도 됩니다.</p>
   <div className="sk-table"><table><thead><tr><th>No</th><th>품목명 · 규격</th><th className="num">수량</th><th className="num">단가</th><th className="num">공급가액</th></tr></thead><tbody ref={box}>
    {sale.lines.map((l,i)=><tr key={l.line_id}><td className="sk-sub">{l.line_no}</td><td><b>{l.item_name}</b> <span className="sk-sub">{l.spec}</span></td><td className="num"><b>{fmt(l.qty)}</b> {l.unit}{l.qty<l.order_qty&&<small className="sk-sub"> / {fmt(l.order_qty)}</small>}</td>
     <td className="num"><input className={'pr-in sh-price'+(good(val[i])?'':' is-bad')} inputMode="decimal" autoFocus={i===first} aria-label={`${l.line_no}번 ${l.item_name} 단가`} value={v[i]} maxLength={20} onPaste={e=>paste(i,e)} onChange={e=>{const x=e.target.value;setErr('');setV(p=>p.map((y,k)=>k===i?x:y));}} onBlur={()=>setV(p=>p.map((y,k)=>k===i&&plain(y)&&good(plain(y))?fmt(Number(plain(y))):y))} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();if(i+1<sale.lines.length)go(i+1);else(e.currentTarget.closest('.sk-pop')?.querySelector('.sh-price-save') as HTMLButtonElement|null)?.focus();}}}/></td>
     <td className="num">{sup[i]==null?'':won(sup[i]!)}</td></tr>)}
    <tr className="sh-sum"><td colSpan={3}><b>합계 {won(sum+vat)}원</b> <span className="sk-sub">부가세 {won(vat)} 포함</span></td><td/><td className="num"><b>{won(sum)}</b></td></tr></tbody></table></div>
   {sale.status==='done'&&<div className="sh-note">이미 넘긴 판매입니다. 단가를 바꾸면 "확인 필요"로 바뀌니 이카운트 판매도 같이 고치세요.</div>}
   {err&&<div className="sh-note is-bad" role="alert">{err}</div>}
  </div>
  <div className="sk-pop-f"><span className="sk-sub">{left?`단가 없는 품목 ${left}개`:'단가가 모두 있습니다'}</span><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={close}>취소</button><button type="button" className="sk-btn pri sh-price-save" disabled={busy||!n} onClick={()=>void save()}>{busy?'저장 중…':n?`${n}개 저장`:'저장'}</button></div>
 </div></div>;
}
