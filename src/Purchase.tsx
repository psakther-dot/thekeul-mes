import {PhoneFilter,phoneHit,usePhone,usePhoneQuery} from './phone';
import React,{useEffect,useMemo,useState} from 'react';
import {useBackLayer} from './backNav';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Pager,savedPageSize,matchStock,type StockItem} from './StockBoard';
import type {OrderStockRow} from './orderStock';
import './stockBoard.css';
import './purchase.css';
import {PurchaseOrderDialog,PurchaseOrderList,PurchaseOrderDetail,VendorBoard,loadCompany,fetchPurchaseOrders,poLateDays,type Vendor,type Company} from './PurchaseOrder';
import PurchaseStats from './PurchaseStats';

// 구매요청·구매 메뉴(2026-12-22 사용자 선택 시안 A, docs/mockup/purchase-request.html)
// 발주서 조회 팝업에서 번호 칸으로 고른 품목을 [구매요청] → 확인 창(수량·필요일·메모) → 구매 메뉴에서 요청됨 → 주문함 → 입고됨.
// 입고 때 재고관리 구매 입고 기록 + 그 발주서 품목에 예약을 고를 수 있다. 재고관리 표에는 "입고 예정"(주문함 중 안 들어온 양).
// DB: supabase/migrations/20261222090000_purchase_request.sql
export type PurchaseRow={id:string;order_id:string|null;line_id:string|null;order_no:string;line_no:number|null;customer:string;project:string;item_code:string|null;item_name:string;spec:string;unit:string;qty:number;received_qty:number;need_date:string|null;memo:string;status:'requested'|'ordered'|'received'|'cancelled';stock_item_id:string|null;requested_at:string;requested_by:string|null;requester:string;ordered_at:string|null;orderer:string;received_at:string|null;receiver:string;cancelled_at:string|null;site_address?:string;unit_price:number|null;po_id:string|null;po_no:string|null;vendor_id:string|null;vendor_name:string|null;last_vendor_id:string|null;extra_qty?:number;kind:'buy'|'make';make_vendor:string};
type StockLite={id:string;item_code:string|null;item_name:string;spec:string;unit:string;kind:string;on_hand:number;reserved:number};

export const PR_STATUS:Record<PurchaseRow['status'],string>={requested:'요청됨',ordered:'주문함',received:'입고됨',cancelled:'취소'};
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const p2=(n:number)=>String(n).padStart(2,'0');
const ymd=(t:Date)=>`${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`;
const today=()=>ymd(new Date());
const md=(iso:string|null|undefined)=>{if(!iso)return '';const s=String(iso);if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s.slice(5);const t=new Date(s);return `${p2(t.getMonth()+1)}-${p2(t.getDate())}`;};
const dayDiff=(d:string)=>Math.round((new Date(d+'T00:00:00').getTime()-new Date(today()+'T00:00:00').getTime())/86400000);
// 구분(2026-12-27 사용자 선택 시안 A, docs/mockup/outsource.html): make = 제작외주. 구분 칸이 없는 옛 DB면 모두 구매
const norm=(r:PurchaseRow):PurchaseRow=>({...r,kind:r.kind==='make'?'make':'buy',make_vendor:r.make_vendor||'',qty:Number(r.qty),received_qty:Number(r.received_qty),unit_price:r.unit_price==null?null:Number(r.unit_price)});
const isOpen=(r:PurchaseRow)=>r.status==='requested'||r.status==='ordered';
const isLate=(r:PurchaseRow)=>isOpen(r)&&!!r.need_date&&dayDiff(r.need_date)<0;
export const isMake=(r:PurchaseRow)=>r.kind==='make';
const makerOf=(r:PurchaseRow)=>r.vendor_name||r.make_vendor;
const stLabel=(r:PurchaseRow)=>isMake(r)&&r.status==='ordered'?'제작중':PR_STATUS[r.status];
// 완료 체크 때 물어볼 외주품: 아직 다 안 들어온 제작외주(요청됨·제작중)
export const makeNotIn=(list?:PurchaseRow[])=>(list||[]).filter(r=>isMake(r)&&isOpen(r));
export type MakeWarn={line_no:number;item_name:string;list:PurchaseRow[]};
export function MakeNotInDialog({rows,onAnswer}:{rows:MakeWarn[];onAnswer:(ok:boolean)=>void}){
 useBackLayer(true,()=>onAnswer(false));
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();onAnswer(false);}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[onAnswer]);
 return <div className="sk sk-ov" role="presentation" onClick={e=>{e.stopPropagation();onAnswer(false);}}><div className="sk-pop is-form pr-mk-ask" role="alertdialog" aria-modal="true" aria-label="외주품 미입고 확인" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>외주품이 아직 다 안 들어왔습니다</h3></div>
  <div className="sk-pop-b"><ul className="pr-mk-l">{rows.map((w,i)=><li key={i}><b>{w.line_no}번 {w.item_name}</b> — {w.list.map(r=>`${makerOf(r)?makerOf(r)+', ':''}${fmt(r.qty)}${r.unit} 중 ${fmt(r.received_qty)} 입고`).join(' / ')}</li>)}</ul><p className="pr-mk-q">그래도 완료로 체크할까요?</p></div>
  <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" autoFocus onClick={()=>onAnswer(false)}>아니요</button><button type="button" className="sk-btn pri" onClick={()=>onAnswer(true)}>완료 체크</button></div>
 </div></div>;
}

// 발주서 조회 팝업 꼬리표용: 발주서 한 건의 구매요청(취소 제외), 품목(line_id)별
export function usePurchaseTags(db:SupabaseClient|null|undefined,orderId:string|null|undefined,refreshKey?:unknown){
 const[map,setMap]=useState<Record<string,PurchaseRow[]>>({});
 useEffect(()=>{setMap({});if(!db||!orderId)return;let live=true;
  void db.rpc('list_mes_purchase_requests',{p_order_id:orderId}).then(({data,error})=>{if(!live||error)return;const m:Record<string,PurchaseRow[]>={};
   for(const r of ((data as PurchaseRow[])||[]).map(norm))if(r.line_id&&r.status!=='cancelled')(m[r.line_id]||=[]).push(r);setMap(m);});
  return()=>{live=false;};},[db,orderId,refreshKey]);
 return map;
}
export function PurchaseTags({list}:{list?:PurchaseRow[]}){
 if(!list?.length)return null;
 return <span className="mes-purchase-tags">{list.map(r=>isMake(r)?<MakeTag key={r.id} r={r}/>:<span key={r.id} className={'mes-purchase-tag '+r.status} title={`구매 ${PR_STATUS[r.status]} · ${r.requester||''} ${md(r.requested_at)}${r.need_date?` · 필요일 ${md(r.need_date)}`:''}${r.memo?` · ${r.memo}`:''}`}>
  🛒 {r.status==='requested'?'구매 요청됨':r.status==='ordered'?'주문함':'입고'} {fmt(r.status==='received'?r.received_qty:r.qty)}{r.status==='ordered'&&r.received_qty>0?` · 입고 ${fmt(r.received_qty)}`:''}</span>)}</span>;
}

// 제작외주 알약: 🏭 외주 제작중 100 · 업체 · 12-30 입고예정(지나면 빨간 "N일 지연") + 덜 들어왔으면 초록 "60 입고"
function MakeTag({r}:{r:PurchaseRow}){
 const late=isLate(r);const got=r.status==='received';
 const t=[`${got?'외주 입고':r.status==='ordered'?'외주 제작중':'외주 요청됨'} ${fmt(got?r.received_qty:r.qty)}`,makerOf(r),!got&&r.need_date?(late?`${-dayDiff(r.need_date)}일 지연`:`${md(r.need_date)} 입고예정`):''].filter(Boolean).join(' · ');
 return <><span className={'mes-purchase-tag is-make '+r.status+(late?' is-late':'')} title={`제작외주 ${stLabel(r)} · ${r.requester||''} ${md(r.requested_at)}${r.need_date?` · 필요일 ${md(r.need_date)}`:''}${r.memo?` · ${r.memo}`:''}`}>🏭 {t}</span>
  {r.status==='ordered'&&r.received_qty>0&&<span className="mes-purchase-tag received">{fmt(r.received_qty)} 입고</span>}</>;
}

// 재고관리 "입고 예정": 주문함 상태에서 아직 안 들어온 양(재고 품목별)
export function usePurchaseIncoming(db:SupabaseClient|null|undefined,refreshKey?:unknown){
 const[map,setMap]=useState<Record<string,number>>({});
 useEffect(()=>{if(!db)return;let live=true;
  void db.from('mes_purchase_requests').select('stock_item_id,qty,received_qty').eq('status','ordered').not('stock_item_id','is',null).then(({data,error})=>{if(!live||error)return;const m:Record<string,number>={};
   for(const r of (data as {stock_item_id:string;qty:number;received_qty:number}[])||[])m[r.stock_item_id]=(m[r.stock_item_id]||0)+Math.max(0,Number(r.qty)-Number(r.received_qty));setMap(m);});
  return()=>{live=false;};},[db,refreshKey]);
 return map;
}

// 왼쪽 메뉴 할 일 숫자·대시보드 납품 지연 카드(2026-12-23 시안 purchase-more 0·5번): 요청됨 수, 납품 지연 구매발주서 수·가장 오래 지난 날 수
export type PurchaseCounts={req:number;late:number;oldest:number};
export function usePurchaseNavCounts(db:SupabaseClient|null|undefined,enabled:boolean,refreshKey?:unknown):PurchaseCounts{
 const[c,setC]=useState<PurchaseCounts>({req:0,late:0,oldest:0});
 useEffect(()=>{if(!db||!enabled){setC({req:0,late:0,oldest:0});return;}let live=true;
  void Promise.all([db.from('mes_purchase_requests').select('id',{count:'exact',head:true}).eq('status','requested'),fetchPurchaseOrders(db)]).then(([a,b])=>{if(!live)return;
   const days=b.list.map(poLateDays).filter(d=>d>0);setC({req:a.error?0:a.count||0,late:days.length,oldest:days.length?Math.max(...days):0});});
  return()=>{live=false;};},[db,enabled,refreshKey]);
 return c;
}
// 발주서별 구매 상태(2026-12-23 시안 purchase-more 7번): 발주서 조회 목록 품목명 칸 끝 🛒 꼬리표, 작업지시서 상세 품목 줄
export type OrderPurchaseInfo={req:number;ord:number;done:number;received:number;qty:number;mReq:number;mOrd:number;mDone:number;mLate:number};
export function useOrderPurchases(db:SupabaseClient|null|undefined,enabled:boolean,refreshKey?:unknown,makeOnly=false){
 const[v,setV]=useState<{byOrder:Record<string,OrderPurchaseInfo>;byLine:Record<string,PurchaseRow[]>}>({byOrder:{},byLine:{}});
 useEffect(()=>{if(!db||!enabled)return;let live=true;/* 1분마다 다시: 다른 PC에서 입고한 것도 켜 둔 화면에 보이게 */
  const read=()=>void db.rpc('list_mes_purchase_requests',{p_order_id:null}).then(({data,error})=>{if(!live||error)return;const byOrder:Record<string,OrderPurchaseInfo>={},byLine:Record<string,PurchaseRow[]>={};
   for(const r of ((data as PurchaseRow[])||[]).map(norm)){if(r.status==='cancelled'||!r.order_id||(makeOnly&&!isMake(r)))continue;const o=byOrder[r.order_id]||={req:0,ord:0,done:0,received:0,qty:0,mReq:0,mOrd:0,mDone:0,mLate:0};
    if(r.line_id)(byLine[r.line_id]||=[]).push(r);
    if(isMake(r)){if(isLate(r))o.mLate++;if(r.status==='requested')o.mReq++;else if(r.status==='ordered')o.mOrd++;else o.mDone++;continue;}
    if(r.status==='requested')o.req++;else if(r.status==='ordered')o.ord++;else o.done++;o.received+=Math.min(r.received_qty,r.qty);o.qty+=r.qty;}
   setV({byOrder,byLine});});
  read();const timer=setInterval(read,60000);
  return()=>{live=false;clearInterval(timer);};},[db,enabled,refreshKey,makeOnly]);
 return v;
}
export function OrderPurchaseChip({info}:{info?:OrderPurchaseInfo}){
 if(!info)return null;const n=info.req+info.ord+info.done;const m=info.mReq+info.mOrd+info.mDone;
 const [mc,mt]=info.mLate?['ordered is-late',`외주 지연 ${info.mLate}`]:info.mReq?['requested',`외주 요청됨 ${info.mReq}`]:info.mOrd?['ordered',`외주 제작중 ${info.mOrd}`]:['received','외주 입고 끝'];
 const [cls,t]=info.req?['requested',`요청됨 ${info.req}`]:info.ord?['ordered',`주문함 ${info.ord}`]:['received','입고 끝'];
 return <>{m>0&&<span className={'mes-purchase-tag mes-purchase-chip is-make '+mc} title={`제작외주 ${m}건: 요청됨 ${info.mReq} · 제작중 ${info.mOrd} · 입고됨 ${info.mDone}${info.mLate?` · 지연 ${info.mLate}`:''}`}>🏭 {mt}</span>}
  {n>0&&<span className={'mes-purchase-tag mes-purchase-chip '+cls} title={`구매품 ${n}건: 요청됨 ${info.req} · 주문함 ${info.ord} · 입고됨 ${info.done}`}>🛒 {t}</span>}</>;
}

// 재고 보충 구매요청(2026-12-23 시안 purchase-more 1번): 발주서 없이 재고 품목으로. 처음엔 부족한 품목(안전재고 − 가용 − 입고 예정 > 0)을 골라 둠
type StockRow={id:string;item_code:string|null;item_name:string;spec:string;unit:string;kind:string;safety_qty:number;on_hand:number;reserved:number;active:boolean};
export function StockPurchaseDialog({db,onClose,onDone}:{db:SupabaseClient;onClose:()=>void;onDone:(msg:string)=>void}){
 const[items,setItems]=useState<StockRow[]|null>(null);const[inc,setInc]=useState<Record<string,number>>({});const[err,setErr]=useState('');
 const[pick,setPick]=useState<Record<string,string>>({});const[need,setNeed]=useState('');const[memo,setMemo]=useState('');const[busy,setBusy]=useState(false);
 const[q,setQ]=useState('');const[all,setAll]=useState(false);
 useEffect(()=>{let live=true;void Promise.all([db.rpc('list_mes_stock'),db.from('mes_purchase_requests').select('stock_item_id,qty,received_qty,status').in('status',['requested','ordered']).not('stock_item_id','is',null)]).then(([a,b])=>{if(!live)return;
  if(a.error){setErr('재고 품목을 불러오지 못했습니다: '+a.error.message);setItems([]);return;}
  const m:Record<string,number>={};for(const r of (b.data as {stock_item_id:string;qty:number;received_qty:number}[])||[])m[r.stock_item_id]=(m[r.stock_item_id]||0)+Math.max(0,Number(r.qty)-Number(r.received_qty));
  const l=((a.data as StockRow[])||[]).filter(x=>x.active).map(x=>({...x,safety_qty:Number(x.safety_qty),on_hand:Number(x.on_hand),reserved:Number(x.reserved)}));
  setInc(m);setItems(l);const p:Record<string,string>={};for(const x of l){const s=x.safety_qty-(x.on_hand-x.reserved)-(m[x.id]||0);if(x.safety_qty>0&&s>0)p[x.id]=String(Math.ceil(s));}setPick(p);});
  return()=>{live=false;};},[db]);
 useBackLayer(true,()=>{if(!busy)onClose();});
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)onClose();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[busy,onClose]);
 const short=(x:StockRow)=>x.safety_qty-(x.on_hand-x.reserved)-(inc[x.id]||0);
 const low=(x:StockRow)=>x.safety_qty>0&&(x.on_hand-x.reserved)<x.safety_qty;
 const shown=(items||[]).filter(x=>(all||low(x)||pick[x.id]!=null)&&(!q.trim()||[x.item_name,x.spec,x.item_code].join(' ').toLowerCase().includes(q.trim().toLowerCase())));
 const chosen=Object.entries(pick);const bad=chosen.filter(([,v])=>!(Number(v)>0));
 async function submit(){if(!chosen.length||bad.length){setErr('요청 수량(0보다 크게)을 확인하세요.');return;}setBusy(true);setErr('');
  const {data,error}=await db.rpc('create_mes_stock_purchase_requests',{p_items:chosen.map(([id,v])=>({stock_item_id:id,qty:Number(v),need_date:need||null})),p_memo:memo.trim()});setBusy(false);
  if(error){setErr('구매요청 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 추가 기능 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  onDone(`재고 보충 구매요청 ${Number(data)||chosen.length}건을 올렸습니다.`);}
 return <div className="sk sk-ov" role="presentation" onClick={()=>!busy&&onClose()}><div className="sk-pop is-wide" role="dialog" aria-modal="true" aria-label="재고 보충 구매요청" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>🛒 재고 보충 구매요청</h3><span className="sk-sub">발주서 없이 재고 품목을 삽니다 · 안전재고보다 적은 품목을 먼저 보여줍니다</span><button type="button" className="sk-x" aria-label="닫기" onClick={onClose} disabled={busy}>✕</button></div>
  <div className="sk-pop-b">
   <div className="pr-sp-tools"><input className="pr-in" aria-label="품목 검색" placeholder="품목 검색" value={q} onChange={e=>setQ(e.target.value)}/><label className="pr-sp-all"><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> 부족하지 않은 품목도 보기</label></div>
   <div className="sk-table pr-sp-table"><table><thead><tr><th>선택</th><th>품목명 · 규격</th><th className="num">재고</th><th className="num">가용</th><th className="num">안전재고</th><th className="num">입고 예정</th><th className="num">부족</th><th className="num">요청 수량</th></tr></thead><tbody>
    {items===null?<tr><td colSpan={8} className="sk-empty">불러오는 중…</td></tr>:!shown.length?<tr><td colSpan={8} className="sk-empty">{all||q?'맞는 재고 품목이 없습니다.':'안전재고보다 적은 품목이 없습니다. "부족하지 않은 품목도 보기"를 켜면 다른 품목도 고를 수 있어요.'}</td></tr>:shown.map(x=>{const on=pick[x.id]!=null;const s=short(x);return <tr key={x.id} className={on?'is-pick':''}>
     <td><input type="checkbox" aria-label={x.item_name+' 선택'} checked={on} onChange={e=>setPick(p=>{const n={...p};if(e.target.checked)n[x.id]=String(Math.max(1,Math.ceil(s>0?s:x.safety_qty||1)));else delete n[x.id];return n;})}/></td>
     <td><b>{x.item_name}</b> <span className="sk-sub">{x.spec}</span>{x.item_code&&<small className="sk-sub" style={{display:'block'}}>{x.item_code}</small>}</td>
     <td className="num">{fmt(x.on_hand)} <small>{x.unit}</small></td><td className="num">{fmt(x.on_hand-x.reserved)}</td><td className="num sk-sub">{fmt(x.safety_qty)}</td><td className="num">{inc[x.id]?<b style={{color:'#6d28d9'}}>+{fmt(inc[x.id])}</b>:''}</td>
     <td className="num">{s>0&&x.safety_qty>0?<span className="mes-due-tag is-late">{fmt(Math.ceil(s))} 부족</span>:low(x)?<span className="mes-due-tag is-soon">입고 오면 충분</span>:''}</td>
     <td className="num">{on&&<input className={'pr-in'+(Number(pick[x.id])>0?'':' sk-use is-bad')} type="number" min="0" step="any" inputMode="decimal" aria-label={x.item_name+' 요청 수량'} value={pick[x.id]} onChange={e=>setPick(p=>({...p,[x.id]:e.target.value}))}/>}</td></tr>;})}
   </tbody></table></div>
   <div className="po-row" style={{gap:12}}><label className="pr-sp-f">필요일<input className="pr-date" type="date" value={need} onChange={e=>setNeed(e.target.value)}/></label><label className="pr-sp-f" style={{flex:1}}>메모<input className="pr-in" maxLength={500} value={memo} placeholder="예) 다라상사 단가로, 이번 주 안에" onChange={e=>setMemo(e.target.value)}/></label></div>
   <p className="pr-hint">· 요청 수량 처음 값 = 안전재고 − 가용 − 입고 예정(고칠 수 있음). 구매요청 목록 발주번호 칸에 "재고 보충"으로 나옵니다.<br/>· 입고하면 재고관리에 구매 입고로 기록됩니다(발주서 몫 찜은 없음). 이카운트로는 보내지 않습니다.</p>
   {err&&<p className="sk-warn" role="alert">{err}</p>}
  </div>
  <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>취소</button><button type="button" className="sk-btn pr-org" disabled={busy||!chosen.length} onClick={()=>void submit()}>{busy?'저장 중…':`${chosen.length}건 구매요청`}</button></div>
 </div></div>;
}

type DlgOrder={id:string;order_no:string;customer:string;project:string;due_date?:string|null};
type DlgLine={id:string;line_no:number;item_name:string;spec:string|null;order_qty:number;order_unit:string|null};
// 발주서 조회 팝업의 구매요청 확인 창
export function PurchaseRequestDialog({db,order,lines,stock,existing,userName,onClose,onDone}:{db:SupabaseClient;order:DlgOrder;lines:DlgLine[];stock:Record<number,OrderStockRow>;existing:Record<string,PurchaseRow[]>;userName:string;onClose:()=>void;onDone:(n:number)=>void}){
 const defNeed=useMemo(()=>{if(!order.due_date)return '';const t=new Date(String(order.due_date).slice(0,10)+'T00:00:00');t.setDate(t.getDate()-3);const d=ymd(t);return d<today()?today():d;},[order.due_date]);
 const[rows,setRows]=useState(()=>Object.fromEntries(lines.map(l=>{const s=stock[l.line_no];const q=Number(l.order_qty)||0;const need=s&&q-s.on_hand>0?q-Math.max(0,s.on_hand):q;return [l.id,{qty:String(Math.max(0,need)||q),need:defNeed}];})) as Record<string,{qty:string;need:string}>);
 const[memo,setMemo]=useState('');const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 // [구매 / 제작외주](2026-12-27 시안 outsource ①): 제작외주면 맡길 업체를 적고 재고로 잡지 않음
 const[kind,setKind]=useState<'buy'|'make'>('buy');const[maker,setMaker]=useState('');const[vnames,setVnames]=useState<string[]>([]);const make=kind==='make';const word=make?'제작외주 요청':'구매요청';
 useEffect(()=>{if(!make)return;let live=true;void db.rpc('list_mes_purchase_vendors').then(({data})=>{if(live)setVnames(((data as Vendor[])||[]).filter(v=>v.active!==false).map(v=>v.name));});return()=>{live=false;};},[db,make]);
 useBackLayer(true,()=>{if(!busy)onClose();});
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)onClose();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[busy,onClose]);
 const bad=lines.filter(l=>!(Number(rows[l.id]?.qty)>0));
 async function submit(){
  if(bad.length){setErr(`${bad.map(l=>l.line_no+'번').join(', ')} 품목의 요청 수량을 확인하세요.`);return;}
  setBusy(true);setErr('');
  const {data,error}=await db.rpc('create_mes_purchase_requests',{p_order_id:order.id,p_items:lines.map(l=>({line_id:l.id,qty:Number(rows[l.id].qty),need_date:rows[l.id].need||null,...(make?{kind,make_vendor:maker.trim()}:{})})),p_memo:memo.trim()});
  setBusy(false);
  if(error){setErr(word+' 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  onDone(Number(data)||lines.length);
 }
 return <div className="sk sk-ov" role="presentation" onClick={()=>!busy&&onClose()}><div className="sk-pop is-wide" role="dialog" aria-modal="true" aria-label={word} onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>{make?'🏭':'🛒'} {word}</h3><span className="sk-sub">{order.order_no} · {order.customer||'거래처 미등록'}{order.project?` · ${order.project}`:''} — 요청자 {userName||'나'}</span><button type="button" className="sk-x" aria-label="닫기" onClick={onClose} disabled={busy}>✕</button></div>
  <div className="sk-pop-b">
   <div className="pr-kind"><div className="sk-seg" role="group" aria-label="구분"><button type="button" className={make?'':'on'} aria-pressed={!make} onClick={()=>setKind('buy')}>🛒 구매</button><button type="button" className={make?'on':''} aria-pressed={make} onClick={()=>setKind('make')}>🏭 제작외주</button></div>
    <span className="pr-hint">{make?'업체에 제작을 맡깁니다. 재고로 잡지 않고 발주서·작업지시서에 "외주"로 표시됩니다.':'완제품·자재를 삽니다.'}</span></div>
   <div className="sk-table"><table><thead><tr><th>No</th><th>품목명 · 규격</th><th className="num">주문 수량</th><th className="num">요청 수량</th><th>단위</th><th>{make?'입고 예정일':'필요일'}</th>{!make&&<th>재고관리</th>}</tr></thead><tbody>
    {lines.map(l=>{const s=stock[l.line_no];const r=rows[l.id];const dup=(existing[l.id]||[]).filter(isOpen).reduce((t,x)=>t+x.qty-x.received_qty,0);
     return <tr key={l.id}><td className="sk-sub">{l.line_no}</td><td><b>{l.item_name}</b> <span className="sk-sub">{l.spec||''}</span>{dup>0&&<span className="pr-dup" title="이미 올린 구매요청(요청됨·주문함) 중 아직 안 들어온 양">이미 요청 {fmt(dup)}</span>}</td>
      <td className="num sk-sub">{fmt(l.order_qty)}</td>
      <td className="num"><input className={'pr-in'+(Number(r.qty)>0?'':' sk-use is-bad')} type="number" min="0" step="any" inputMode="decimal" aria-label={`${l.line_no}번 요청 수량`} value={r.qty} onChange={e=>setRows(p=>({...p,[l.id]:{...p[l.id],qty:e.target.value}}))}/></td>
      <td>{l.order_unit||''}</td>
      <td><input className="pr-date" type="date" aria-label={`${l.line_no}번 필요일`} value={r.need} onChange={e=>setRows(p=>({...p,[l.id]:{...p[l.id],need:e.target.value}}))}/></td>
      {!make&&<td>{s?<span className="pr-lk" title="입고 때 이 재고 품목에 구매 입고로 기록할 수 있습니다">재고 품목 · 현재고 {fmt(s.on_hand)}</span>:<span className="pr-lk no" title="품목관리에서 재고 사용을 켜면 입고 때 재고로 잡을 수 있습니다">재고 품목 없음</span>}</td>}</tr>;})}
   </tbody></table></div>
   {make&&<label className="pr-maker">맡길 업체 <span className="pr-hint" style={{fontWeight:500}}>몰라도 됩니다(구매발주서를 보낼 때 정해져요)</span><input className="pr-in" list="pr-maker-list" maxLength={100} value={maker} placeholder="업체 이름을 고르거나 적으세요" onChange={e=>setMaker(e.target.value)}/><datalist id="pr-maker-list">{vnames.map(n=><option key={n} value={n}/>)}</datalist></label>}
   <label style={{display:'flex',flexDirection:'column',gap:5,fontWeight:700,fontSize:12.5,margin:0}}>메모 <span className="pr-hint" style={{fontWeight:500}}>구매 담당에게 전할 말(업체, 색상, 급한 이유 등)</span><textarea className="pr-memo-in" maxLength={500} value={memo} placeholder={make?'예) 도면 보낸 대로, 모서리 용접':'예) 아연도금 제품으로, 금요일 오전까지 필요'} onChange={e=>setMemo(e.target.value)}/></label>
   <p className="pr-hint">· 요청 수량 처음 값 = 주문 수량 − 지금 재고(재고가 없으면 주문 수량). {make?'입고 예정일':'필요일'} 처음 값 = 납기일자 3일 전. 줄마다 고칠 수 있어요.<br/>· 같은 품목을 이미 요청해 둔 게 있으면 "이미 요청 N"이 보입니다(막지는 않음). 이카운트로는 보내지 않습니다.</p>
   {err&&<p className="sk-warn" role="alert">{err}</p>}
  </div>
  <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>취소</button><button type="button" className={'sk-btn '+(make?'pr-teal':'pr-org')} disabled={busy||!lines.length} onClick={()=>void submit()}>{busy?'저장 중…':`${word} ${lines.length}품목`}</button></div>
 </div></div>;
}

type Filter='all'|'requested'|'ordered'|'received'|'cancelled'|'late';
// 구매 메뉴
type Receipt={id:number;qty:number;over_qty:number;extra_qty:number;stocked_qty:number;reserved_qty:number;received_at:string;receiver:string};
export type PurchaseView='req'|'po'|'vendor'|'stats';
export default function PurchaseBoard({db,canManage,canVendor=canManage,canAsk=true,userId,onOpenOrder,view:view0='req',start,onGo,onChanged}:{db:SupabaseClient;canManage:boolean;canVendor?:boolean;canAsk?:boolean;userId:string;onOpenOrder?:(orderId:string)=>void;view?:PurchaseView;start?:string;onGo?:(tab:string,view?:string)=>void;onChanged?:()=>void}){
 const view:PurchaseView=view0;/* 볼 수 있는 화면은 메뉴 권한에서 거름(main.tsx) */
 // 입고 기록(2026-12-23 시안 purchase-more 2번): 요청별 입고 횟수, 기록 창, 마지막 입고만 되돌리기
 const[rcCount,setRcCount]=useState<Record<string,number>>({});const[rcOpen,setRcOpen]=useState<PurchaseRow|null>(null);const[rcList,setRcList]=useState<Receipt[]|null>(null);
 const[stockReq,setStockReq]=useState(false);
 const[rows,setRows]=useState<PurchaseRow[]>([]);
 const[stock,setStock]=useState<Record<string,StockLite>>({});
 const[loading,setLoading]=useState(true);const[msg,setMsg]=useState('');const[busy,setBusy]=useState(false);
 const[filter,setFilter]=useState<Filter>('all');const[kindF,setKindF]=useState<'all'|'buy'|'make'>('all');
 // 검색줄(2026-12-23 사용자 선택 시안 A, docs/mockup/purchase-unify.html): 발주서 조회처럼 기간검색(요청일) + 발주번호·거래처·품목·구매처 칸
 const[qNo,setQNo]=useState('');const[qCust,setQCust]=useState('');const[qItem,setQItem]=useState('');const[qVendor,setQVendor]=useState('');
 const[from,setFrom]=useState('');const[to,setTo]=useState('');const[periodOpen,setPeriodOpen]=useState(false);const[sort,setSort]=useState<'req'|'need'>('req');const[mine,setMine]=useState(false);
 const[page,setPage]=useState(0);const[size,setSize]=useState(savedPageSize);
 const[recv,setRecv]=useState<{r:PurchaseRow;qty:string;toStock:boolean;reserve:boolean;extra:boolean}|null>(null);
 // 구매발주서(2026-12-22 시안 A, docs/mockup/purchase-order.html): 요청됨 요청 체크 → 작성 창 → 보내기. "발주서" 탭에 보낸 기록
 const[sel,setSel]=useState<Set<string>>(new Set());const[poOpen,setPoOpen]=useState(false);
 const[vendors,setVendors]=useState<Vendor[]>([]);const[company,setCompany]=useState<Company>({});const[poKey,setPoKey]=useState(0);
 // 구매발주서 상세 팝업(2026-12-22 사용자 요청): 구매요청 탭 구매발주번호·구매발주서 탭 번호를 누르면
 const[poDetail,setPoDetail]=useState<string|null>(null);
 // 수정·삭제(2026-12-23 사용자 선택 시안 A, docs/mockup/purchase-edit.html): 모든 줄 체크 → 표 위 선택 바 [구매발주서 만들기][수정][삭제]
 //  요청됨: 다 고침·삭제(관리자·생산관리·요청한 사람) / 주문함: 필요일·메모, 입고 전이면 삭제(관리자·생산관리) / 입고됨: 메모만, 삭제는 입고 되돌리기 먼저 / 취소: 삭제
 type EditVal={item_name:string;spec:string;unit:string;qty:string;need_date:string;memo:string;kind:'buy'|'make';make_vendor:string};
 const[edit,setEdit]=useState<Record<string,EditVal>|null>(null);const[delOpen,setDelOpen]=useState(false);
 useBackLayer(!!rcOpen,()=>{if(!busy)setRcOpen(null);});useBackLayer(!!recv,()=>{if(!busy)setRecv(null);});useBackLayer(!!edit,()=>{if(!busy)setEdit(null);});useBackLayer(delOpen,()=>{if(!busy)setDelOpen(false);});
 const mine_=(r:PurchaseRow)=>r.requested_by===userId;
 const canEditRow=(r:PurchaseRow)=>r.status==='requested'?(canManage||mine_(r)):(r.status==='ordered'||r.status==='received')&&canManage;
 const canDelRow=(r:PurchaseRow)=>r.received_qty>0?false:r.status==='requested'||r.status==='cancelled'?(canManage||mine_(r)):r.status==='ordered'&&canManage;
 async function loadVendors(){const {data}=await db.rpc('list_mes_purchase_vendors');const l=(data as Vendor[])||[];setVendors(l);return l;}
 useEffect(()=>{if(!canManage&&view==='req')return;void loadVendors();void loadCompany(db).then(setCompany);},[db,canManage,view]);// eslint-disable-line react-hooks/exhaustive-deps
 async function load(){
  setLoading(true);
  const [a,b]=await Promise.all([db.rpc('list_mes_purchase_requests',{p_order_id:null}),db.rpc('list_mes_stock')]);
  if(a.error)setMsg('구매요청을 불러오지 못했습니다: '+a.error.message+(/function|relation|does not exist/i.test(a.error.message)?' (구매 DB가 아직 적용되지 않았을 수 있습니다)':''));
  // 주문보다 더 들어와 재고로 넣은 양(2026-12-23 시안 A, docs/mockup/purchase-overreceive.html). 칸이 아직 없는 DB면 그냥 빈 값
  const ex=await db.from('mes_purchase_requests').select('id,extra_qty').gt('extra_qty',0);const exm=new Map(((ex.data as {id:string;extra_qty:number}[]|null)||[]).map(x=>[x.id,Number(x.extra_qty)]));
  const all=((a.data as PurchaseRow[])||[]).map(norm).map(r=>exm.has(r.id)?{...r,extra_qty:exm.get(r.id)}:r);setRows(all);setSel(p=>new Set([...p].filter(id=>all.some(r=>r.id===id))));
  const rc=await db.from('mes_purchase_receipts').select('request_id');const rcm:Record<string,number>={};for(const x of (rc.data as {request_id:string}[]|null)||[])rcm[x.request_id]=(rcm[x.request_id]||0)+1;setRcCount(rcm);
  setStock(Object.fromEntries(((b.data as StockLite[])||[]).map(x=>[x.id,{...x,on_hand:Number(x.on_hand),reserved:Number(x.reserved)}])));
  setLoading(false);
 }
 useEffect(()=>{void load();},[db]);
 const changed=()=>{onChanged?.();};
 async function openReceipts(r:PurchaseRow){setRcOpen(r);setRcList(null);const {data,error}=await db.rpc('list_mes_purchase_receipts',{p_request_id:r.id});
  if(error){setMsg('입고 기록을 불러오지 못했습니다: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 추가 기능 DB가 아직 적용되지 않았을 수 있습니다)':''));setRcOpen(null);return;}
  setRcList(((data as Receipt[])||[]).map(x=>({...x,qty:Number(x.qty),extra_qty:Number(x.extra_qty),stocked_qty:Number(x.stocked_qty),reserved_qty:Number(x.reserved_qty)})));}
 useEffect(()=>{if(!rcOpen)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)setRcOpen(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[rcOpen,busy]);
 useEffect(()=>{setPage(0);},[filter,kindF,qNo,qCust,qItem,qVendor,from,to,sort,mine]);
 useEffect(()=>{if(!recv)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)setRecv(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[recv,busy]);
 const cnt=(s:PurchaseRow['status'])=>rows.filter(r=>r.status===s).length;
 const has=(v:unknown[],q:string)=>!q.trim()||v.join(' ').toLowerCase().includes(q.trim().toLowerCase());
 const pq=usePhoneQuery(),phone=usePhone();
 const found=useMemo(()=>rows.filter(r=>(!mine||r.requested_by===userId)&&phoneHit(pq,[r.order_no,r.customer,r.project,r.item_name,r.spec,r.memo,r.vendor_name,r.make_vendor,r.po_no])&&has([r.order_no],qNo)&&has([r.customer,r.project],qCust)&&has([r.item_name,r.spec,r.memo],qItem)&&has([r.vendor_name,r.make_vendor,r.po_no],qVendor)
  &&(!from||String(r.requested_at).slice(0,10)>=from)&&(!to||String(r.requested_at).slice(0,10)<=to)),[pq,rows,mine,userId,qNo,qCust,qItem,qVendor,from,to]);// eslint-disable-line react-hooks/exhaustive-deps
 const searched=useMemo(()=>kindF==='all'?found:found.filter(r=>r.kind===kindF),[found,kindF]);
 const inTab=(r:PurchaseRow,k:Filter)=>k==='all'?r.status!=='cancelled':k==='late'?isLate(r):r.status===k;
 const list=useMemo(()=>{const f=searched.filter(r=>inTab(r,filter));
  return sort==='need'?[...f].sort((x,y)=>(x.need_date||'9999').localeCompare(y.need_date||'9999')):f;},[searched,filter,sort]);// eslint-disable-line react-hooks/exhaustive-deps
 const pg=Math.min(page,Math.max(0,Math.ceil(list.length/size)-1));
 const pageRows=list.slice(pg*size,(pg+1)*size);
 const picked=rows.filter(r=>sel.has(r.id));const pickedReq=picked.filter(r=>r.status==='requested');
 const pickedEdit=picked.filter(canEditRow);const pickedDel=picked.filter(canDelRow);
 function openEdit(){setEdit(Object.fromEntries(pickedEdit.map(r=>[r.id,{item_name:r.item_name,spec:r.spec||'',unit:r.unit||'',qty:String(r.qty),need_date:r.need_date||'',memo:r.memo||'',kind:r.kind,make_vendor:r.make_vendor}])));}
 const editRows=edit?rows.filter(r=>edit[r.id]):[];
 const editBad=editRows.filter(r=>r.status==='requested'&&(!edit![r.id].item_name.trim()||!(Number(edit![r.id].qty)>0)));
 async function saveEdit(){
  if(!edit||editBad.length)return;
  const items=editRows.map(r=>{const v=edit[r.id];const k={kind:v.kind,make_vendor:v.make_vendor.trim()};return r.status==='requested'?{...k,id:r.id,item_name:v.item_name.trim(),spec:v.spec.trim(),unit:v.unit.trim(),qty:v.qty,need_date:v.need_date,memo:v.memo.trim()}:r.status==='ordered'?{...k,id:r.id,need_date:v.need_date,memo:v.memo.trim()}:{id:r.id,memo:v.memo.trim()};});
  setBusy(true);const {data,error}=await db.rpc('update_mes_purchase_requests',{p_items:items});setBusy(false);
  if(error){setMsg('수정 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 수정 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  setEdit(null);setMsg(`구매요청 ${Number(data)||items.length}개를 고쳤습니다.`);void load();changed();
 }
 async function delPicked(){
  const ids=pickedDel.map(r=>r.id);if(!ids.length)return;
  setBusy(true);const {data,error}=await db.rpc('delete_mes_purchase_requests',{p_ids:ids});setBusy(false);
  if(error){setMsg('삭제 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 수정 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  setDelOpen(false);setSel(p=>new Set([...p].filter(id=>!ids.includes(id))));setMsg(`구매요청 ${Number(data)||ids.length}개를 지웠습니다.`);setPoKey(k=>k+1);void load();changed();
 }
 useEffect(()=>{if(!edit&&!delOpen)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy){setEdit(null);setDelOpen(false);}};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[edit,delOpen,busy]);
 async function act(r:PurchaseRow,action:'order'|'unorder'|'cancel'){
  const ask=action==='cancel'?`${r.item_name} 구매요청을 취소할까요?`:action==='unorder'?`${r.item_name}을(를) 다시 "요청됨"으로 되돌릴까요?`:'';
  if(ask&&!window.confirm(ask))return;
  setBusy(true);const {error}=await db.rpc('set_mes_purchase_status',{p_id:r.id,p_action:action});setBusy(false);
  setMsg(error?'처리 실패: '+error.message:action==='order'?`${r.item_name} → 주문함`:action==='unorder'?`${r.item_name} → 요청됨으로 되돌림`:`${r.item_name} 구매요청을 취소했습니다.`);
  void load();changed();
 }
 // 입고 되돌리기(2026-12-22 사용자 요청): 입고 전체 취소 → 주문함, 재고에 더한 양은 "구매 입고 취소"로 빼고 찜한 양도 풂
 async function unreceive(r:PurchaseRow){
  const last=rcList&&rcOpen?.id===r.id?rcList[rcList.length-1]:null;
  if(!window.confirm(`${r.item_name} 마지막 입고${last?` ${fmt(last.qty)} ${r.unit}(${md(last.received_at)} ${last.receiver})`:''}를 되돌릴까요?\n\n상태가 "주문함"으로 돌아가고, 그 입고로 재고에 더했던 양은 재고관리에서 "구매 입고 취소"로 빠집니다(그 입고 몫으로 찜한 것도 풀림). 앞선 입고는 그대로 남습니다.`))return;
  setBusy(true);const {data,error}=await db.rpc('unreceive_mes_purchase_request',{p_id:r.id});setBusy(false);
  if(error){setMsg('되돌리기 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (입고 되돌리기 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  const d=(data||{}) as {qty?:number;unstocked?:number;unreserved?:number;left?:number};
  setMsg(`${r.item_name} 마지막 입고${d.qty?` ${fmt(Number(d.qty))} ${r.unit}`:''}를 되돌려 주문함으로 바꿨습니다.${Number(d.left)>0?` 남은 입고 ${d.left}번.`:''}${Number(d.unstocked)>0?` 재고에서 ${fmt(Number(d.unstocked))} ${r.unit} 뺌.`:''}${Number(d.unreserved)>0?` 찜 ${fmt(Number(d.unreserved))} 풂.`:''}`);
  if(rcOpen?.id===r.id){if(Number(d.left)>0)void openReceipts({...r,received_qty:r.received_qty-Number(d.qty||0)});else setRcOpen(null);}
  void load();changed();
 }
 // 입고할 재고 품목: 요청 때 찾아 둔 것, 없으면 지금 다시 찾기(그사이 품목관리에서 재고 사용을 켰을 수 있음)
 const stockFor=(r:PurchaseRow)=>(r.stock_item_id?stock[r.stock_item_id]:undefined)||(matchStock(Object.values(stock) as unknown as StockItem[],r.item_code,r.item_name,r.spec,r.unit) as unknown as StockLite|undefined);
 function openRecv(r:PurchaseRow){const has=!!stockFor(r);const st=has&&!isMake(r);/* 외주품은 그 발주서로 바로 나가므로 재고 기록은 꺼 둔 채로 */setRecv({r,qty:String(Math.max(0,r.qty-r.received_qty)),toStock:st,reserve:st&&!!r.line_id,extra:true});}
 // 이번 입고 중 주문보다 더 온 양(앞서 이미 넘친 건 빼고)과 주문분
 const overOf=(r:PurchaseRow,n:number)=>Math.max(0,r.received_qty+n-r.qty)-Math.max(0,r.received_qty-r.qty);
 const STOCK_UNITS=['M','EA','SET'];
 async function receive(){
  if(!recv)return;const n=Number(recv.qty);if(!(n>0)){setMsg('입고 수량을 확인하세요.');return;}
  setBusy(true);const {data,error}=await db.rpc('receive_mes_purchase_request',{p_id:recv.r.id,p_qty:n,p_to_stock:!!recvItem&&recv.toStock,p_reserve:!!recvItem&&recv.toStock&&recv.reserve,p_extra_to_stock:overOf(recv.r,n)>0&&recv.extra&&(!!recvItem||STOCK_UNITS.includes((recv.r.unit||'').trim().toUpperCase()))});setBusy(false);
  if(error){setMsg('입고 실패: '+error.message);return;}
  const d=(data||{}) as {status?:string;stock_in?:boolean;reserved?:number;extra?:number};
  setMsg(`${recv.r.item_name} ${fmt(n)} ${recv.r.unit} 입고${d.stock_in?' · 재고관리에 구매 입고로 기록':''}${Number(d.reserved)>0?` · ${recv.r.order_no}에 ${fmt(Number(d.reserved))} 예약`:''}${Number(d.extra)>0?` · 주문보다 더 온 ${fmt(Number(d.extra))} ${recv.r.unit}는 재고로`:''}${d.status==='ordered'?' (덜 들어와 나머지는 주문함으로 남음)':''}`);
  setRecv(null);void load();changed();
 }
 // 필요일: 발주서 조회 납기일자처럼 날짜 + 지나면 빨간 "N일 지남", 3일 안이면 노란 "N일 남음"
 const need=(r:PurchaseRow)=>{if(!r.need_date)return null;const d=dayDiff(r.need_date);
  return <>{md(r.need_date)}{isOpen(r)&&(d<0?<span className="mes-due-tag is-late">{-d}일 지남</span>:d<=3?<span className="mes-due-tag is-soon">{d?`${d}일 남음`:'오늘'}</span>:null)}</>;};
 const TABS:[Filter,string][]=[['all','전체'],['requested','요청됨'],['ordered','주문함'],['received','입고됨'],['late','필요일 지남'],['cancelled','취소']];
 const recvItem=recv?stockFor(recv.r):undefined;
 const recvOver=recv?overOf(recv.r,Number(recv.qty)||0):0;const recvMain=recv?Math.max(0,(Number(recv.qty)||0)-recvOver):0;
 const recvUnitOk=!!recv&&STOCK_UNITS.includes((recv.r.unit||'').trim().toUpperCase());
 // 화면 틀(2026-12-23 사용자 선택 시안 A, docs/mockup/purchase-unify.html): 발주서 조회·작업지시서 조회와 같은 클래스(order-lookup·mes-lookup-*·shipment-*)를 그대로 쓴다.
 //  sk는 입고·수정·삭제·구매발주서 창(sk-pop) 모양 때문에 같이 둔다. 맨 끝 "처리" 칸(입고·주문함 표시·취소)은 그대로.
 return <section className="order-lookup mes-lookup-section sk pr pr-lookup">
  <div className="row"><h2>{({req:'구매요청',po:'구매발주서',vendor:'구매처',stats:'구매 현황'} as const)[view]}</h2><span className="pr-title-acts">{view==='req'&&canAsk&&<button type="button" className="secondary pr-stock-btn" onClick={()=>setStockReq(true)}>🛒 재고 보충 요청</button>}<button type="button" className="secondary" onClick={()=>{void load();setPoKey(k=>k+1);void loadVendors();}}>새로고침</button></span></div>
  <p className="hint">{({req:'발주서 조회에서 올린 구매요청과 재고 보충 요청을 모아 봅니다. 요청을 골라 [구매발주서 만들기]로 구매처에 보내면 "주문함", 물건이 오면 [입고]를 누릅니다(재고관리에 구매 입고로 기록). 이카운트로는 보내지 않습니다.',
   po:'구매처에 보낸 구매발주서입니다. 납품 요청일이 지났는데 다 안 들어온 것은 "납품 지연"에 모입니다. 번호를 누르면 상세·다시 보내기.',
   vendor:'구매발주서를 보내는 구매처의 담당·팩스·이메일. 구매발주서를 보낸 적이 있는 곳은 지우지 않고 숨깁니다(지난 발주서는 그대로).',
   stats:'구매발주서 기준으로 품목별로 어디서 얼마에 샀는지, 달마다 얼마를 샀는지 봅니다. 엑셀(CSV)로 내보낼 수 있습니다. 이카운트로는 보내지 않습니다.'} as const)[view]}</p>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  {view==='po'?<PurchaseOrderList db={db} canManage={canManage} company={company} setCompany={setCompany} refreshKey={poKey} onMsg={setMsg} onOpenPo={setPoDetail} start={start}/>
  :view==='vendor'?<VendorBoard db={db} canManage={canVendor} onMsg={m=>{setMsg(m);void loadVendors();}}/>
  :view==='stats'?<PurchaseStats db={db} rows={rows} refreshKey={poKey}/>:<>
  <PhoneFilter cls="order-lookup mes-lookup-section sk pr pr-lookup" active={!!(from||to)} reset={()=>{setFrom('');setTo('');setMine(false);setKindF('all');}}><div className="mes-lookup-tools mes-lookup-multifilter">
   <div className="mes-lookup-period-filter">
    <span className="mes-lookup-period-label">기간검색</span>
    <div className="mes-lookup-period-anchor">
     <button type="button" className={'mes-lookup-period-trigger'+(periodOpen?' is-open':'')} aria-label="요청일 기간검색 달력 열기" aria-expanded={periodOpen} onClick={()=>setPeriodOpen(v=>!v)}><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg></button>
     {(from||to)&&<span className="mes-lookup-period-value">{from||'전체'} ~ {to||'전체'}</span>}
     {periodOpen&&<div className="mes-lookup-period-popover">
      <div className="mes-lookup-period-popover-title">요청일 기간 선택</div>
      <label>시작일<input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label>
      <label>종료일<input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
      <div className="mes-lookup-period-actions"><button type="button" className="secondary" onClick={()=>{setFrom('');setTo('');}}>기간 지우기</button><button type="button" onClick={()=>setPeriodOpen(false)}>확인</button></div>
     </div>}
    </div>
   </div>
   <input aria-label="발주번호 검색" placeholder="발주번호 검색" value={qNo} onChange={e=>setQNo(e.target.value)}/>
   <input aria-label="거래처 검색" placeholder="거래처 검색" value={qCust} onChange={e=>setQCust(e.target.value)}/>
   <input aria-label="품목 검색" placeholder="품목 검색" value={qItem} onChange={e=>setQItem(e.target.value)}/>
   <input aria-label="구매처 검색" placeholder="구매처 검색" value={qVendor} onChange={e=>setQVendor(e.target.value)}/>
   <span>전체 {rows.length.toLocaleString()}건</span>
  </div></PhoneFilter>
  <div className="shipment-toolbar">
   <PhoneFilter cls="order-lookup mes-lookup-section sk pr pr-lookup" active={kindF!=='all'}><div className="shipment-subtabs" role="group" aria-label="구분">{([['all','전체'],['buy','🛒 구매'],['make','🏭 제작외주']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(kindF===k?' active':'')} aria-pressed={kindF===k} onClick={()=>setKindF(k)}>{t} <span className="shipment-pill-count">{found.filter(r=>r.status!=='cancelled'&&(k==='all'||r.kind===k)).length}</span></button>)}</div></PhoneFilter>
   <div className="shipment-subtabs" role="group" aria-label="상태">{TABS.map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(filter===k?' active':'')+(k==='late'?' pr-late-pill':'')} aria-pressed={filter===k} onClick={()=>setFilter(k)}>{t} <span className="shipment-pill-count">{searched.filter(r=>inTab(r,k)).length}</span></button>)}</div>
   <PhoneFilter cls="order-lookup mes-lookup-section sk pr pr-lookup" active={mine}><div className="mes-lookup-group-tools">
    <div className="mes-lookup-sort" role="group" aria-label="정렬 방법"><span>정렬</span><div className="shipment-subtabs">{([['req','요청일순'],['need','필요일순']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(sort===k?' active':'')} aria-pressed={sort===k} onClick={()=>setSort(k)}>{t}</button>)}</div></div>
    <label className="mes-lookup-group-toggle"><input type="checkbox" checked={mine} onChange={e=>setMine(e.target.checked)}/> 내 요청만</label>
   </div></PhoneFilter>
   <div className="shipment-bulk">
    <label><input type="checkbox" checked={list.length>0&&list.every(r=>sel.has(r.id))} disabled={!list.length} onChange={e=>setSel(e.target.checked?new Set([...sel,...list.map(r=>r.id)]):new Set())}/> 전체 선택 ({picked.length}/{list.length})</label>
    {canManage&&<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!pickedReq.length} title={pickedReq.length?'요청됨 줄로 구매발주서를 만듭니다':'요청됨 줄을 고르세요'} onClick={()=>setPoOpen(true)}>선택 {pickedReq.length}건 구매발주서 만들기</button>}
    {(canManage||canAsk)&&<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!pickedEdit.length} title={pickedEdit.length?undefined:'고칠 수 있는 줄을 고르세요'} onClick={openEdit}>선택 {pickedEdit.length}건 수정</button>}
    {(canManage||canAsk)&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-admin-delete" disabled={busy||!pickedDel.length} title={pickedDel.length?undefined:'지울 수 있는 줄을 고르세요(입고된 줄은 입고 되돌리기 먼저)'} onClick={()=>setDelOpen(true)}>선택 {pickedDel.length}건 삭제</button>}
   </div>
  </div>
  <div className="pr-resline"><div className="mes-lookup-result">조회 결과 <strong>{list.length.toLocaleString()}</strong>건 <span>· {sort==='need'?'필요일순':'요청일순'}</span></div>{!loading&&list.length>0&&<Pager top total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}</div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table pr-table" aria-label="구매요청 목록"><colgroup>{['48px','10%','12%','11%','','8%','13%','8%','11%'].map((w,i)=><col key={i} style={w?{width:w}:undefined}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>발주번호</th><th>진행도</th><th>거래처명</th><th>품목명 · 규격</th><th className="mes-lookup-num">수량</th><th>구매발주번호</th><th>필요일</th><th>처리</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={9} className="mes-lookup-empty">불러오는 중…</td></tr>:!pageRows.length?<tr><td colSpan={9} className="mes-lookup-empty">{rows.length?'조건에 맞는 구매요청이 없습니다.':'아직 구매요청이 없습니다. 발주서 조회에서 발주서를 열고 품목 번호를 고른 뒤 [구매요청]을 누르세요.'}</td></tr>:pageRows.map((r,i)=>{const on=sel.has(r.id);const n0=pg*size+i+1;const pct=r.qty>0?Math.min(100,Math.round(r.received_qty/r.qty*100)):0;return <tr key={r.id} className={'mes-lookup-row'+(on?' is-selected':'')}>
    <td className="mes-lookup-select-cell"><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${n0}번 ${r.item_name} ${on?'선택 해제':'선택'}`} title={`${n0}번 구매요청 선택`} onClick={()=>setSel(p=>{const n=new Set(p);on?n.delete(r.id):n.add(r.id);return n;})}>{n0}</button></td>
    <td>{!r.order_id&&!r.order_no?<span className="pr-stocktag" title="발주서 없이 재고를 채우려고 올린 요청">재고 보충</span>:r.order_id&&onOpenOrder?<button type="button" className="mes-lookup-link" title="발주서 열기" onClick={()=>onOpenOrder(r.order_id!)}>{r.order_no}</button>:<b>{r.order_no}</b>}{r.line_no?<small className="pr-sub-i"> {r.line_no}번</small>:null}</td>
    <td className="mes-lookup-progress-cell"><span className="mes-order-state-cell" title={[r.ordered_at&&`주문 ${r.orderer} ${md(r.ordered_at)}`,r.received_at&&`입고 ${r.receiver} ${md(r.received_at)}`,r.cancelled_at&&`취소 ${md(r.cancelled_at)}`].filter(Boolean).join(' · ')||undefined}><span className={'mes-order-state pr-'+r.status+(isMake(r)?' is-make':'')}>{isMake(r)?'🏭 ':''}{stLabel(r)}</span>{(r.status==='ordered'||r.status==='received')&&<small><span className={'mes-lookup-progress'+(r.received_qty>=r.qty?' pr-full':'')}><span className="mes-lookup-progress-track" role="progressbar" aria-label={`${r.item_name} 입고`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{width:pct+'%'}}/></span><strong>{fmt(r.received_qty)}/{fmt(r.qty)}</strong></span>{(rcCount[r.id]||0)>1&&<span className="pr-rc-n">{rcCount[r.id]}번 입고</span>}</small>}</span></td>
    <td className="mes-lookup-customer">{r.customer}{r.project&&<small className="pr-sub">{r.project}</small>}</td>
    <td><b>{r.item_name}</b>{r.spec&&<small className="pr-sub-i"> {r.spec}</small>}<small className="pr-sub pr-memo" title={r.memo||undefined}>{[md(r.requested_at),r.requester,r.memo].filter(Boolean).join(' · ')}</small></td>
    <td className="mes-lookup-num"><b>{fmt(r.qty)}</b> <small>{r.unit}</small>{(r.extra_qty||0)>0&&<small className="pr-sub"><span className="pr-extra">+{fmt(r.extra_qty!)} 재고</span></small>}</td>
    <td>{r.po_id&&r.po_no?<><button type="button" className="pr-po" title="구매발주서 상세 열기" onClick={()=>setPoDetail(r.po_id)}>{r.po_no}</button>{r.vendor_name&&<small className="pr-sub">{r.vendor_name}</small>}</>:isMake(r)&&r.make_vendor?<small className="pr-sub" title="요청할 때 적은 맡길 업체">맡길 업체 {r.make_vendor}</small>:r.status==='requested'&&r.last_vendor_id&&vendors.find(v=>v.id===r.last_vendor_id)?<small className="pr-sub" title="이 품목을 마지막으로 산 구매처">최근 {vendors.find(v=>v.id===r.last_vendor_id)!.name}</small>:null}</td>
    <td className="mes-lookup-due">{need(r)}</td>
    <td><span className="sk-acts" style={{justifyContent:'flex-start',flexWrap:'wrap'}}>
     {r.status==='requested'&&canManage&&<button type="button" className="sk-btn sm pr-vio" disabled={busy} onClick={()=>void act(r,'order')}>주문함 표시</button>}
     {r.status==='requested'&&(canManage||r.requested_by===userId)&&<button type="button" className="sk-btn sm" disabled={busy} onClick={()=>void act(r,'cancel')}>취소</button>}
     {r.status==='ordered'&&canManage&&<button type="button" className="sk-btn sm pr-grn" disabled={busy} onClick={()=>openRecv(r)}>입고</button>}
     {r.status==='ordered'&&canManage&&r.received_qty===0&&<button type="button" className="sk-btn sm ghost" disabled={busy} title="요청됨으로 되돌리기" onClick={()=>void act(r,'unorder')}>되돌리기</button>}
     {(r.status==='received'||r.status==='ordered')&&r.received_qty>0&&<button type="button" className="sk-btn sm ghost" disabled={busy} title="입고할 때마다 남은 기록 보기 · 마지막 입고 되돌리기" onClick={()=>void openReceipts(r)}>입고 기록</button>}
    </span></td></tr>;})}</tbody></table></div>
  {!loading&&<Pager total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}
  </>}
  {poDetail&&<PurchaseOrderDetail db={db} poId={poDetail} company={company} canManage={canManage} reqs={rows} onClose={()=>setPoDetail(null)} onOpenOrder={onOpenOrder} onMsg={setMsg} onChanged={()=>setPoKey(k=>k+1)}/>}
  {stockReq&&<StockPurchaseDialog db={db} onClose={()=>setStockReq(false)} onDone={m=>{setStockReq(false);setMsg(m);setFilter('all');void load();changed();}}/>}
  {rcOpen&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setRcOpen(null)}><div className="sk-pop is-form pr-rc" role="dialog" aria-modal="true" aria-label="입고 기록" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>입고 기록</h3><span className="sk-sub">{rcOpen.item_name} {rcOpen.spec} · 주문 {fmt(rcOpen.qty)} {rcOpen.unit}</span><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setRcOpen(null)} disabled={busy}>✕</button></div>
   <div className="sk-pop-b">{rcList===null?<p className="sk-empty">불러오는 중…</p>:!rcList.length?<p className="sk-empty">입고 기록이 없습니다.</p>:<ul className="pr-rc-l">{rcList.map((x,i)=>{const last=i===rcList.length-1;return <li key={x.id} className={last?'is-last':''}>
    <span className="t">{new Date(x.received_at).toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}</span><b className="q">{fmt(x.qty)} {rcOpen.unit}</b>
    <span className="w">{[x.receiver,x.stocked_qty>0?`재고에 ${fmt(x.stocked_qty)} 더함`:'재고 안 바뀜',x.reserved_qty>0?`찜 ${fmt(x.reserved_qty)}`:'',x.extra_qty>0?`남는 ${fmt(x.extra_qty)} 재고로`:''].filter(Boolean).join(' · ')}</span>
    {last&&canManage&&<button type="button" className="sk-btn sm" disabled={busy} onClick={()=>void unreceive(rcOpen)}>이 입고 되돌리기</button>}</li>;})}</ul>}
    <p className="sk-sub">되돌리기는 가장 최근 입고만 됩니다. 그 전 입고를 되돌리려면 아래에서부터 차례로 되돌리세요. 그 입고로 들어온 재고가 이미 나갔으면 막고 안내합니다.</p></div>
   <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" onClick={()=>setRcOpen(null)} disabled={busy}>닫기</button></div>
  </div></div>}
  {poOpen&&<PurchaseOrderDialog all={rows} db={db} picked={pickedReq} vendors={vendors} company={company} onVendorsChanged={loadVendors} onClose={()=>setPoOpen(false)} onDone={m=>{setPoOpen(false);setSel(p=>new Set([...p].filter(id=>!pickedReq.some(r=>r.id===id))));setMsg(m);setPoKey(k=>k+1);void load();void loadVendors();changed();}}/>}
  {edit&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setEdit(null)}><div className="sk-pop is-form pr-edit" role="dialog" aria-modal="true" aria-label="구매요청 수정" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>✏️ 구매요청 {editRows.length}개 수정</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>!busy&&setEdit(null)}>✕</button></div>
   <div className="sk-pop-b">
    <table className="pr-edit-t"><thead><tr><th>발주번호</th><th>품목명</th><th>규격</th><th className="num">수량</th><th>단위</th><th>필요일</th><th>구분</th><th>메모</th></tr></thead><tbody>
     {editRows.map(r=>{const v=edit[r.id];const set=(k:keyof EditVal,x:string)=>setEdit(p=>p&&({...p,[r.id]:{...p[r.id],[k]:x}}));const all=r.status==='requested';const nd=r.status!=='received';
      const bad=all&&(!v.item_name.trim()||!(Number(v.qty)>0));
      return <tr key={r.id} className={bad?'is-bad':''}><td className="sk-sub">{r.order_no}{r.line_no?` ${r.line_no}번`:''}<span className={'pr-st '+r.status} style={{marginLeft:6}}>{PR_STATUS[r.status]}</span></td>
       <td>{all?<input className="pr-in" aria-label="품목명" value={v.item_name} onChange={e=>set('item_name',e.target.value)}/>:<b>{r.item_name}</b>}</td>
       <td>{all?<input className="pr-in" aria-label="규격" value={v.spec} onChange={e=>set('spec',e.target.value)}/>:<span className="sk-sub">{r.spec}</span>}</td>
       <td className="num">{all?<input className="pr-in is-num" aria-label="수량" type="number" min="0" step="any" inputMode="decimal" value={v.qty} onChange={e=>set('qty',e.target.value)}/>:fmt(r.qty)}</td>
       <td>{all?<input className="pr-in is-unit" aria-label="단위" value={v.unit} onChange={e=>set('unit',e.target.value)}/>:r.unit}</td>
       <td>{nd?<input className="pr-in" aria-label="필요일" type="date" value={v.need_date} onChange={e=>set('need_date',e.target.value)}/>:<span className="sk-sub">{r.need_date?md(r.need_date):''}</span>}</td>
       <td>{nd&&r.order_id?<><select className="pr-in" aria-label="구분" value={v.kind} onChange={e=>set('kind',e.target.value)}><option value="buy">구매</option><option value="make">제작외주</option></select>{v.kind==='make'&&<input className="pr-in pr-mk-in" aria-label="맡길 업체" placeholder="맡길 업체" maxLength={100} value={v.make_vendor} onChange={e=>set('make_vendor',e.target.value)}/>}</>:<span className="sk-sub">{isMake(r)?'제작외주':'구매'}</span>}</td>
       <td><input className="pr-in" aria-label="메모" value={v.memo} maxLength={500} onChange={e=>set('memo',e.target.value)}/></td></tr>;})}
    </tbody></table>
    <p className="sk-sub pr-edit-note">주문함은 구매처에 이미 보내서 필요일·구분·메모만, 입고됨은 메모만 고칩니다.{pickedEdit.length<picked.length?` 고른 줄 중 ${picked.length-pickedEdit.length}개는 고칠 수 없어 뺐습니다(취소된 줄이거나 권한 없음).`:''}</p>
   </div>
   <div className="sk-pop-f">{editBad.length>0&&<span className="pr-edit-warn">품목명과 수량(0보다 크게)을 확인하세요</span>}<span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setEdit(null)}>닫기</button><button type="button" className="sk-btn pri" disabled={busy||editBad.length>0} onClick={()=>void saveEdit()}>{busy?'저장 중…':'저장'}</button></div>
  </div></div>}
  {delOpen&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setDelOpen(false)}><div className="sk-pop is-form pr-del" role="dialog" aria-modal="true" aria-label="구매요청 삭제" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>🗑 구매요청 {pickedDel.length}개를 삭제할까요?</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>!busy&&setDelOpen(false)}>✕</button></div>
   <div className="sk-pop-b"><ul className="pr-del-l">{pickedDel.map(r=><li key={r.id}><b>{r.item_name}</b> {fmt(r.qty)} {r.unit} <span className="sk-sub">({PR_STATUS[r.status]}{r.po_no?` · ${r.po_no}에서 빠짐`:''})</span></li>)}</ul>
    <p className="sk-sub">삭제하면 되돌릴 수 없습니다.{pickedDel.length<picked.length?` 고른 줄 중 ${picked.length-pickedDel.length}개는 지울 수 없어 남깁니다(입고된 줄은 [입고 되돌리기] 먼저, 또는 권한 없음).`:''}</p></div>
   <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setDelOpen(false)}>닫기</button><button type="button" className="sk-btn pr-red-f" disabled={busy} onClick={()=>void delPicked()}>{busy?'지우는 중…':`${pickedDel.length}개 삭제`}</button></div>
  </div></div>}
  {recv&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setRecv(null)}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="입고 처리" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>입고 처리</h3><span className="sk-sub">{recv.r.order_no} · {recv.r.customer}</span><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setRecv(null)} disabled={busy}>✕</button></div>
   <div className="sk-pop-b">
    <div className="sk-form">
     <label>품목</label><div><b>{recv.r.item_name}</b> <span className="sk-sub">{recv.r.spec}</span></div>
     <label>주문 수량</label><div>{fmt(recv.r.qty)} {recv.r.unit} <span className="sk-sub">(이전 입고 {fmt(recv.r.received_qty)})</span></div>
     <label htmlFor="pr-recv-qty">이번 입고</label><div className="sk-qty"><input id="pr-recv-qty" className="pr-in" type="number" min="0" step="any" inputMode="decimal" value={recv.qty} onChange={e=>setRecv({...recv,qty:e.target.value})}/> {recv.r.unit}{phone&&(()=>{const left=Math.max(0,recv.r.qty-recv.r.received_qty),q=Number(recv.qty)||0,to=(n:number)=>setRecv({...recv,qty:String(Math.round(Math.max(0,n)*1000)/1000)});return <span className="ph-qty"><button type="button" aria-label="하나 빼기" onClick={()=>to(q-1)}>−</button><button type="button" onClick={()=>to(left)}>남은 수량 전부 {fmt(left)}</button><button type="button" aria-label="하나 더하기" onClick={()=>to(q+1)}>+</button></span>;})()}{Number(recv.qty)>0&&Number(recv.qty)<recv.r.qty-recv.r.received_qty&&<small className="sk-sub">나머지 {fmt(recv.r.qty-recv.r.received_qty-Number(recv.qty))}는 주문함으로 남음</small>}</div>
    </div>
    {recvOver>0&&<div className="pr-split"><div><span>주문분</span><b>{fmt(recvMain)}</b><small>{recv.r.order_no} 몫</small></div><div className="is-ex"><span>남는 것</span><b>+{fmt(recvOver)}</b><small>주문보다 더 옴</small></div></div>}
    {recvItem?<>
     <label className="pr-chk"><input type="checkbox" checked={recv.toStock} onChange={e=>setRecv({...recv,toStock:e.target.checked,reserve:e.target.checked&&recv.reserve})}/><span><b>{recvOver>0?`주문분 ${fmt(recvMain)} → `:''}재고에 더하기</b>
      <small>재고관리 "{recvItem.item_name}{recvItem.spec?` ${recvItem.spec}`:''}" 재고가 {fmt(recvItem.on_hand)} → <b>{fmt(recvItem.on_hand+(recv.toStock?recvMain:0)+(recvOver>0&&recv.extra?recvOver:0))} {recvItem.unit}</b>로 늘어납니다.</small></span></label>
     {recv.r.line_id&&<label className="pr-chk is-grey"><input type="checkbox" checked={recv.toStock&&recv.reserve} disabled={!recv.toStock} onChange={e=>setRecv({...recv,reserve:e.target.checked})}/><span><b>{recv.r.order_no} 발주서 몫으로 찜해 두기</b>
      <small>들어온 물건을 이 발주서({recv.r.line_no}번 품목)가 쓰도록 잡아 둡니다. 다른 발주서가 가져다 쓰지 못하고, 이 발주서가 출고될 때 재고에서 빠집니다.</small></span></label>}
    </>:<p className="pr-chk is-grey" style={{cursor:'default'}}><span><b>{recvOver>0?'주문분은 ':''}재고 수량은 바뀌지 않습니다</b>
     <small>"{recv.r.item_name}{recv.r.spec?` ${recv.r.spec}`:''}"은(는) 재고관리에서 관리하는 품목이 아니라서, 입고를 눌러도 구매 상태만 "입고됨"으로 바뀝니다. 재고로도 관리하려면 먼저 왼쪽 메뉴 "품목관리"에서 이 품목을 찾아 "재고 사용"을 켠 뒤 입고하세요.</small></span></p>}
    {recvOver>0&&(recvItem||recvUnitOk?<label className="pr-chk is-ex"><input type="checkbox" checked={recv.extra} onChange={e=>setRecv({...recv,extra:e.target.checked})}/><span><b>남는 {fmt(recvOver)} {recv.r.unit} → 재고로 넣기</b>{!recvItem&&<i className="pr-newtag">새 재고 품목</i>}
      <small>{recvItem?`재고관리 "${recvItem.item_name}${recvItem.spec?` ${recvItem.spec}`:''}"에 넣습니다. 발주서 몫으로 찜하지 않아 누구나 쓸 수 있는 재고가 됩니다.`:`"${recv.r.item_name}${recv.r.spec?` ${recv.r.spec}`:''}"은(는) 아직 재고 품목이 아니라 품목관리에 재고 품목(구매품)으로 등록하고 넣습니다. 재고 0 → ${fmt(recvOver)} ${recv.r.unit}`} 끄면 {fmt(Number(recv.qty)||0)} 입고로만 기록합니다.</small></span></label>
     :<p className="pr-chk is-grey" style={{cursor:'default'}}><span><b>남는 {fmt(recvOver)} {recv.r.unit}는 재고로 넣을 수 없습니다</b><small>단위가 "{recv.r.unit}"라 재고 품목으로 만들 수 없습니다(M·EA·SET만). 입고 수량으로만 기록합니다.</small></span></p>)}
   </div>
   <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" onClick={()=>setRecv(null)} disabled={busy}>취소</button><button type="button" className="sk-btn grn" disabled={busy||!(Number(recv.qty)>0)} onClick={()=>void receive()}>{busy?'저장 중…':Number(recv.qty)>0?`${fmt(Number(recv.qty))} 입고`:'입고'}</button></div>
  </div></div>}
 </section>;
}
