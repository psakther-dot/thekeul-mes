import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Pager,savedPageSize,matchStock,type StockItem} from './StockBoard';
import type {OrderStockRow} from './orderStock';
import './stockBoard.css';
import './purchase.css';
import {PurchaseOrderDialog,PurchaseOrderList,PurchaseOrderDetail,loadCompany,type Vendor,type Company} from './PurchaseOrder';

// 구매요청·구매 메뉴(2026-12-22 사용자 선택 시안 A, docs/mockup/purchase-request.html)
// 발주서 조회 팝업에서 번호 칸으로 고른 품목을 [구매요청] → 확인 창(수량·필요일·메모) → 구매 메뉴에서 요청됨 → 주문함 → 입고됨.
// 입고 때 재고관리 구매 입고 기록 + 그 발주서 품목에 예약을 고를 수 있다. 재고관리 표에는 "입고 예정"(주문함 중 안 들어온 양).
// DB: supabase/migrations/20261222090000_purchase_request.sql
export type PurchaseRow={id:string;order_id:string|null;line_id:string|null;order_no:string;line_no:number|null;customer:string;project:string;item_code:string|null;item_name:string;spec:string;unit:string;qty:number;received_qty:number;need_date:string|null;memo:string;status:'requested'|'ordered'|'received'|'cancelled';stock_item_id:string|null;requested_at:string;requested_by:string|null;requester:string;ordered_at:string|null;orderer:string;received_at:string|null;receiver:string;cancelled_at:string|null;site_address?:string;unit_price:number|null;po_id:string|null;po_no:string|null;vendor_id:string|null;vendor_name:string|null;last_vendor_id:string|null;extra_qty?:number};
type StockLite={id:string;item_code:string|null;item_name:string;spec:string;unit:string;kind:string;on_hand:number;reserved:number};

export const PR_STATUS:Record<PurchaseRow['status'],string>={requested:'요청됨',ordered:'주문함',received:'입고됨',cancelled:'취소'};
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const p2=(n:number)=>String(n).padStart(2,'0');
const ymd=(t:Date)=>`${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`;
const today=()=>ymd(new Date());
const md=(iso:string|null|undefined)=>{if(!iso)return '';const s=String(iso);if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s.slice(5);const t=new Date(s);return `${p2(t.getMonth()+1)}-${p2(t.getDate())}`;};
const dayDiff=(d:string)=>Math.round((new Date(d+'T00:00:00').getTime()-new Date(today()+'T00:00:00').getTime())/86400000);
const norm=(r:PurchaseRow):PurchaseRow=>({...r,qty:Number(r.qty),received_qty:Number(r.received_qty),unit_price:r.unit_price==null?null:Number(r.unit_price)});
const isOpen=(r:PurchaseRow)=>r.status==='requested'||r.status==='ordered';
const isLate=(r:PurchaseRow)=>isOpen(r)&&!!r.need_date&&dayDiff(r.need_date)<0;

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
 return <span className="mes-purchase-tags">{list.map(r=><span key={r.id} className={'mes-purchase-tag '+r.status} title={`구매 ${PR_STATUS[r.status]} · ${r.requester||''} ${md(r.requested_at)}${r.need_date?` · 필요일 ${md(r.need_date)}`:''}${r.memo?` · ${r.memo}`:''}`}>
  🛒 {r.status==='requested'?'구매 요청됨':r.status==='ordered'?'주문함':'입고'} {fmt(r.status==='received'?r.received_qty:r.qty)}{r.status==='ordered'&&r.received_qty>0?` · 입고 ${fmt(r.received_qty)}`:''}</span>)}</span>;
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

type DlgOrder={id:string;order_no:string;customer:string;project:string;due_date?:string|null};
type DlgLine={id:string;line_no:number;item_name:string;spec:string|null;order_qty:number;order_unit:string|null};
// 발주서 조회 팝업의 구매요청 확인 창
export function PurchaseRequestDialog({db,order,lines,stock,existing,userName,onClose,onDone}:{db:SupabaseClient;order:DlgOrder;lines:DlgLine[];stock:Record<number,OrderStockRow>;existing:Record<string,PurchaseRow[]>;userName:string;onClose:()=>void;onDone:(n:number)=>void}){
 const defNeed=useMemo(()=>{if(!order.due_date)return '';const t=new Date(String(order.due_date).slice(0,10)+'T00:00:00');t.setDate(t.getDate()-3);const d=ymd(t);return d<today()?today():d;},[order.due_date]);
 const[rows,setRows]=useState(()=>Object.fromEntries(lines.map(l=>{const s=stock[l.line_no];const q=Number(l.order_qty)||0;const need=s&&q-s.on_hand>0?q-Math.max(0,s.on_hand):q;return [l.id,{qty:String(Math.max(0,need)||q),need:defNeed}];})) as Record<string,{qty:string;need:string}>);
 const[memo,setMemo]=useState('');const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)onClose();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[busy,onClose]);
 const bad=lines.filter(l=>!(Number(rows[l.id]?.qty)>0));
 async function submit(){
  if(bad.length){setErr(`${bad.map(l=>l.line_no+'번').join(', ')} 품목의 요청 수량을 확인하세요.`);return;}
  setBusy(true);setErr('');
  const {data,error}=await db.rpc('create_mes_purchase_requests',{p_order_id:order.id,p_items:lines.map(l=>({line_id:l.id,qty:Number(rows[l.id].qty),need_date:rows[l.id].need||null})),p_memo:memo.trim()});
  setBusy(false);
  if(error){setErr('구매요청 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  onDone(Number(data)||lines.length);
 }
 return <div className="sk sk-ov" role="presentation" onClick={()=>!busy&&onClose()}><div className="sk-pop is-wide" role="dialog" aria-modal="true" aria-label="구매요청" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>🛒 구매요청</h3><span className="sk-sub">{order.order_no} · {order.customer||'거래처 미등록'}{order.project?` · ${order.project}`:''} — 요청자 {userName||'나'}</span><button type="button" className="sk-x" aria-label="닫기" onClick={onClose} disabled={busy}>✕</button></div>
  <div className="sk-pop-b">
   <div className="sk-table"><table><thead><tr><th>No</th><th>품목명 · 규격</th><th className="num">주문 수량</th><th className="num">요청 수량</th><th>단위</th><th>필요일</th><th>재고관리</th></tr></thead><tbody>
    {lines.map(l=>{const s=stock[l.line_no];const r=rows[l.id];const dup=(existing[l.id]||[]).filter(isOpen).reduce((t,x)=>t+x.qty-x.received_qty,0);
     return <tr key={l.id}><td className="sk-sub">{l.line_no}</td><td><b>{l.item_name}</b> <span className="sk-sub">{l.spec||''}</span>{dup>0&&<span className="pr-dup" title="이미 올린 구매요청(요청됨·주문함) 중 아직 안 들어온 양">이미 요청 {fmt(dup)}</span>}</td>
      <td className="num sk-sub">{fmt(l.order_qty)}</td>
      <td className="num"><input className={'pr-in'+(Number(r.qty)>0?'':' sk-use is-bad')} type="number" min="0" step="any" inputMode="decimal" aria-label={`${l.line_no}번 요청 수량`} value={r.qty} onChange={e=>setRows(p=>({...p,[l.id]:{...p[l.id],qty:e.target.value}}))}/></td>
      <td>{l.order_unit||''}</td>
      <td><input className="pr-date" type="date" aria-label={`${l.line_no}번 필요일`} value={r.need} onChange={e=>setRows(p=>({...p,[l.id]:{...p[l.id],need:e.target.value}}))}/></td>
      <td>{s?<span className="pr-lk" title="입고 때 이 재고 품목에 구매 입고로 기록할 수 있습니다">재고 품목 · 현재고 {fmt(s.on_hand)}</span>:<span className="pr-lk no" title="품목관리에서 재고 사용을 켜면 입고 때 재고로 잡을 수 있습니다">재고 품목 없음</span>}</td></tr>;})}
   </tbody></table></div>
   <label style={{display:'flex',flexDirection:'column',gap:5,fontWeight:700,fontSize:12.5,margin:0}}>메모 <span className="pr-hint" style={{fontWeight:500}}>구매 담당에게 전할 말(업체, 색상, 급한 이유 등)</span><textarea className="pr-memo-in" maxLength={500} value={memo} placeholder="예) 아연도금 제품으로, 금요일 오전까지 필요" onChange={e=>setMemo(e.target.value)}/></label>
   <p className="pr-hint">· 요청 수량 처음 값 = 주문 수량 − 지금 재고(재고가 없으면 주문 수량). 필요일 처음 값 = 납기일자 3일 전. 줄마다 고칠 수 있어요.<br/>· 같은 품목을 이미 요청해 둔 게 있으면 "이미 요청 N"이 보입니다(막지는 않음). 이카운트로는 보내지 않습니다.</p>
   {err&&<p className="sk-warn" role="alert">{err}</p>}
  </div>
  <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>취소</button><button type="button" className="sk-btn pr-org" disabled={busy||!lines.length} onClick={()=>void submit()}>{busy?'저장 중…':`구매요청 ${lines.length}품목`}</button></div>
 </div></div>;
}

type Filter='all'|'requested'|'ordered'|'received'|'cancelled'|'late';
// 구매 메뉴
export default function PurchaseBoard({db,canManage,userId,onOpenOrder}:{db:SupabaseClient;canManage:boolean;userId:string;onOpenOrder?:(orderId:string)=>void}){
 const[rows,setRows]=useState<PurchaseRow[]>([]);
 const[stock,setStock]=useState<Record<string,StockLite>>({});
 const[loading,setLoading]=useState(true);const[msg,setMsg]=useState('');const[busy,setBusy]=useState(false);
 const[filter,setFilter]=useState<Filter>('all');const[q,setQ]=useState('');const[sort,setSort]=useState<'req'|'need'>('req');const[mine,setMine]=useState(false);
 const[page,setPage]=useState(0);const[size,setSize]=useState(savedPageSize);
 const[recv,setRecv]=useState<{r:PurchaseRow;qty:string;toStock:boolean;reserve:boolean;extra:boolean}|null>(null);
 // 구매발주서(2026-12-22 시안 A, docs/mockup/purchase-order.html): 요청됨 요청 체크 → 작성 창 → 보내기. "발주서" 탭에 보낸 기록
 const[view,setView]=useState<'req'|'po'>('req');const[sel,setSel]=useState<Set<string>>(new Set());const[poOpen,setPoOpen]=useState(false);
 const[vendors,setVendors]=useState<Vendor[]>([]);const[company,setCompany]=useState<Company>({});const[poKey,setPoKey]=useState(0);
 // 구매발주서 상세 팝업(2026-12-22 사용자 요청): 구매요청 탭 구매발주번호·구매발주서 탭 번호를 누르면
 const[poDetail,setPoDetail]=useState<string|null>(null);
 // 수정·삭제(2026-12-23 사용자 선택 시안 A, docs/mockup/purchase-edit.html): 모든 줄 체크 → 표 위 선택 바 [구매발주서 만들기][수정][삭제]
 //  요청됨: 다 고침·삭제(관리자·생산관리·요청한 사람) / 주문함: 필요일·메모, 입고 전이면 삭제(관리자·생산관리) / 입고됨: 메모만, 삭제는 입고 되돌리기 먼저 / 취소: 삭제
 type EditVal={item_name:string;spec:string;unit:string;qty:string;need_date:string;memo:string};
 const[edit,setEdit]=useState<Record<string,EditVal>|null>(null);const[delOpen,setDelOpen]=useState(false);
 const mine_=(r:PurchaseRow)=>r.requested_by===userId;
 const canEditRow=(r:PurchaseRow)=>r.status==='requested'?(canManage||mine_(r)):(r.status==='ordered'||r.status==='received')&&canManage;
 const canDelRow=(r:PurchaseRow)=>r.received_qty>0?false:r.status==='requested'||r.status==='cancelled'?(canManage||mine_(r)):r.status==='ordered'&&canManage;
 async function loadVendors(){const {data}=await db.rpc('list_mes_purchase_vendors');const l=(data as Vendor[])||[];setVendors(l);return l;}
 useEffect(()=>{if(!canManage)return;void loadVendors();void loadCompany(db).then(setCompany);},[db,canManage]);// eslint-disable-line react-hooks/exhaustive-deps
 async function load(){
  setLoading(true);
  const [a,b]=await Promise.all([db.rpc('list_mes_purchase_requests',{p_order_id:null}),db.rpc('list_mes_stock')]);
  if(a.error)setMsg('구매요청을 불러오지 못했습니다: '+a.error.message+(/function|relation|does not exist/i.test(a.error.message)?' (구매 DB가 아직 적용되지 않았을 수 있습니다)':''));
  // 주문보다 더 들어와 재고로 넣은 양(2026-12-23 시안 A, docs/mockup/purchase-overreceive.html). 칸이 아직 없는 DB면 그냥 빈 값
  const ex=await db.from('mes_purchase_requests').select('id,extra_qty').gt('extra_qty',0);const exm=new Map(((ex.data as {id:string;extra_qty:number}[]|null)||[]).map(x=>[x.id,Number(x.extra_qty)]));
  const all=((a.data as PurchaseRow[])||[]).map(norm).map(r=>exm.has(r.id)?{...r,extra_qty:exm.get(r.id)}:r);setRows(all);setSel(p=>new Set([...p].filter(id=>all.some(r=>r.id===id))));
  setStock(Object.fromEntries(((b.data as StockLite[])||[]).map(x=>[x.id,{...x,on_hand:Number(x.on_hand),reserved:Number(x.reserved)}])));
  setLoading(false);
 }
 useEffect(()=>{void load();},[db]);
 useEffect(()=>{setPage(0);},[filter,q,sort,mine]);
 useEffect(()=>{if(!recv)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)setRecv(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[recv,busy]);
 const cnt=(s:PurchaseRow['status'])=>rows.filter(r=>r.status===s).length;
 const month=today().slice(0,7);
 const monthIn=rows.filter(r=>r.received_at&&String(r.received_at).slice(0,7)===month&&r.received_qty>0).length;
 const list=useMemo(()=>{const t=q.trim().toLowerCase();
  const f=rows.filter(r=>(filter==='all'?r.status!=='cancelled':filter==='late'?isLate(r):r.status===filter)&&(!mine||r.requested_by===userId)&&(!t||[r.item_name,r.spec,r.order_no,r.customer,r.project,r.memo,r.requester].join(' ').toLowerCase().includes(t)));
  return sort==='need'?[...f].sort((x,y)=>(x.need_date||'9999').localeCompare(y.need_date||'9999')):f;},[rows,filter,q,sort,mine,userId]);
 const pg=Math.min(page,Math.max(0,Math.ceil(list.length/size)-1));
 const pageRows=list.slice(pg*size,(pg+1)*size);
 const picked=rows.filter(r=>sel.has(r.id));const pickedReq=picked.filter(r=>r.status==='requested');
 const pickedEdit=picked.filter(canEditRow);const pickedDel=picked.filter(canDelRow);
 function openEdit(){setEdit(Object.fromEntries(pickedEdit.map(r=>[r.id,{item_name:r.item_name,spec:r.spec||'',unit:r.unit||'',qty:String(r.qty),need_date:r.need_date||'',memo:r.memo||''}])));}
 const editRows=edit?rows.filter(r=>edit[r.id]):[];
 const editBad=editRows.filter(r=>r.status==='requested'&&(!edit![r.id].item_name.trim()||!(Number(edit![r.id].qty)>0)));
 async function saveEdit(){
  if(!edit||editBad.length)return;
  const items=editRows.map(r=>{const v=edit[r.id];return r.status==='requested'?{id:r.id,item_name:v.item_name.trim(),spec:v.spec.trim(),unit:v.unit.trim(),qty:v.qty,need_date:v.need_date,memo:v.memo.trim()}:r.status==='ordered'?{id:r.id,need_date:v.need_date,memo:v.memo.trim()}:{id:r.id,memo:v.memo.trim()};});
  setBusy(true);const {data,error}=await db.rpc('update_mes_purchase_requests',{p_items:items});setBusy(false);
  if(error){setMsg('수정 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 수정 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  setEdit(null);setMsg(`구매요청 ${Number(data)||items.length}개를 고쳤습니다.`);void load();
 }
 async function delPicked(){
  const ids=pickedDel.map(r=>r.id);if(!ids.length)return;
  setBusy(true);const {data,error}=await db.rpc('delete_mes_purchase_requests',{p_ids:ids});setBusy(false);
  if(error){setMsg('삭제 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 수정 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  setDelOpen(false);setSel(p=>new Set([...p].filter(id=>!ids.includes(id))));setMsg(`구매요청 ${Number(data)||ids.length}개를 지웠습니다.`);setPoKey(k=>k+1);void load();
 }
 useEffect(()=>{if(!edit&&!delOpen)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy){setEdit(null);setDelOpen(false);}};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[edit,delOpen,busy]);
 async function act(r:PurchaseRow,action:'order'|'unorder'|'cancel'){
  const ask=action==='cancel'?`${r.item_name} 구매요청을 취소할까요?`:action==='unorder'?`${r.item_name}을(를) 다시 "요청됨"으로 되돌릴까요?`:'';
  if(ask&&!window.confirm(ask))return;
  setBusy(true);const {error}=await db.rpc('set_mes_purchase_status',{p_id:r.id,p_action:action});setBusy(false);
  setMsg(error?'처리 실패: '+error.message:action==='order'?`${r.item_name} → 주문함`:action==='unorder'?`${r.item_name} → 요청됨으로 되돌림`:`${r.item_name} 구매요청을 취소했습니다.`);
  void load();
 }
 // 입고 되돌리기(2026-12-22 사용자 요청): 입고 전체 취소 → 주문함, 재고에 더한 양은 "구매 입고 취소"로 빼고 찜한 양도 풂
 async function unreceive(r:PurchaseRow){
  if(!window.confirm(`${r.item_name} 입고 ${fmt(r.received_qty)} ${r.unit}를 되돌릴까요?\n\n상태가 "주문함"으로 돌아가고, 재고에 더했던 양은 재고관리에서 "구매 입고 취소"로 빠집니다(이 발주서 몫으로 찜한 것도 풀림).`))return;
  setBusy(true);const {data,error}=await db.rpc('unreceive_mes_purchase_request',{p_id:r.id});setBusy(false);
  if(error){setMsg('되돌리기 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (입고 되돌리기 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  const d=(data||{}) as {unstocked?:number;unreserved?:number};
  setMsg(`${r.item_name} 입고를 되돌려 주문함으로 바꿨습니다.${Number(d.unstocked)>0?` 재고에서 ${fmt(Number(d.unstocked))} ${r.unit} 뺌.`:''}${Number(d.unreserved)>0?` 찜 ${fmt(Number(d.unreserved))} 풂.`:''}`);
  void load();
 }
 // 입고할 재고 품목: 요청 때 찾아 둔 것, 없으면 지금 다시 찾기(그사이 품목관리에서 재고 사용을 켰을 수 있음)
 const stockFor=(r:PurchaseRow)=>(r.stock_item_id?stock[r.stock_item_id]:undefined)||(matchStock(Object.values(stock) as unknown as StockItem[],r.item_code,r.item_name,r.spec,r.unit) as unknown as StockLite|undefined);
 function openRecv(r:PurchaseRow){const has=!!stockFor(r);setRecv({r,qty:String(Math.max(0,r.qty-r.received_qty)),toStock:has,reserve:has&&!!r.line_id,extra:true});}
 // 이번 입고 중 주문보다 더 온 양(앞서 이미 넘친 건 빼고)과 주문분
 const overOf=(r:PurchaseRow,n:number)=>Math.max(0,r.received_qty+n-r.qty)-Math.max(0,r.received_qty-r.qty);
 const STOCK_UNITS=['M','EA','SET'];
 async function receive(){
  if(!recv)return;const n=Number(recv.qty);if(!(n>0)){setMsg('입고 수량을 확인하세요.');return;}
  setBusy(true);const {data,error}=await db.rpc('receive_mes_purchase_request',{p_id:recv.r.id,p_qty:n,p_to_stock:!!recvItem&&recv.toStock,p_reserve:!!recvItem&&recv.toStock&&recv.reserve,p_extra_to_stock:overOf(recv.r,n)>0&&recv.extra&&(!!recvItem||STOCK_UNITS.includes((recv.r.unit||'').trim().toUpperCase()))});setBusy(false);
  if(error){setMsg('입고 실패: '+error.message);return;}
  const d=(data||{}) as {status?:string;stock_in?:boolean;reserved?:number;extra?:number};
  setMsg(`${recv.r.item_name} ${fmt(n)} ${recv.r.unit} 입고${d.stock_in?' · 재고관리에 구매 입고로 기록':''}${Number(d.reserved)>0?` · ${recv.r.order_no}에 ${fmt(Number(d.reserved))} 예약`:''}${Number(d.extra)>0?` · 주문보다 더 온 ${fmt(Number(d.extra))} ${recv.r.unit}는 재고로`:''}${d.status==='ordered'?' (덜 들어와 나머지는 주문함으로 남음)':''}`);
  setRecv(null);void load();
 }
 const need=(r:PurchaseRow)=>{if(!r.need_date)return null;if(!isOpen(r))return <span className="sk-sub">{md(r.need_date)}</span>;const d=dayDiff(r.need_date);
  return d<0?<span className="pr-late">{md(r.need_date)} · {-d}일 지남</span>:d<=2?<span className="pr-soon">{md(r.need_date)} · {d?`${d}일 남음`:'오늘'}</span>:<span>{md(r.need_date)}</span>;};
 const KPI:[Filter,string,string,number][]=[['requested','요청됨','주문 기다림',cnt('requested')],['ordered','주문함','입고 기다림',cnt('ordered')],['late','필요일 지남','요청됨·주문함',rows.filter(isLate).length],['received','이번 달 입고','입고 처리한 건',monthIn]];
 const kcls:Record<string,string>={requested:'k-req',ordered:'k-ord',late:'k-late',received:'k-in'};
 const recvItem=recv?stockFor(recv.r):undefined;
 const recvOver=recv?overOf(recv.r,Number(recv.qty)||0):0;const recvMain=recv?Math.max(0,(Number(recv.qty)||0)-recvOver):0;
 const recvUnitOk=!!recv&&STOCK_UNITS.includes((recv.r.unit||'').trim().toUpperCase());
 return <section className="sk pr">
  <div className="sk-head"><div><h2>구매</h2><p className="hint">발주서 조회 팝업에서 올린 구매요청을 모아 봅니다. 구매 담당이 요청을 체크해 [구매발주서 만들기]로 구매처에 팩스·이메일을 보내면 "주문함"이 되고, 물건이 오면 "입고"를 누릅니다(재고관리 구매품에 구매 입고로 기록). 이카운트로는 보내지 않습니다.</p></div>
   <div className="sk-head-r"><button type="button" className="sk-btn ghost" onClick={()=>void load()}>새로고침</button></div></div>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  {canManage&&<div className="sk-seg pr-view" role="tablist" aria-label="보기">{([['req','구매요청'],['po','구매발주서']] as const).map(([k,t])=><button key={k} type="button" role="tab" aria-selected={view===k} className={view===k?'on':''} onClick={()=>setView(k)}>{t}</button>)}</div>}
  {view==='po'&&canManage?<PurchaseOrderList db={db} canManage={canManage} company={company} setCompany={setCompany} refreshKey={poKey} onMsg={setMsg} onOpenPo={setPoDetail}/>:<>
  <div className="sk-kpis pr-kpis">{KPI.map(([k,t,s,n])=><button key={k} type="button" className={kcls[k]+(filter===k?' on':'')} onClick={()=>setFilter(filter===k?'all':k)}><span><b>{t}</b><small>{s}</small></span><strong>{n}</strong></button>)}</div>
  <div className="sk-tools">
   <label className="sk-field"><input value={q} placeholder="품목·발주번호·거래처 검색" aria-label="구매요청 검색" onChange={e=>setQ(e.target.value)}/></label>
   <span className="sk-seg" role="group" aria-label="상태">{([['all','전체',rows.filter(r=>r.status!=='cancelled').length],['requested','요청됨',cnt('requested')],['ordered','주문함',cnt('ordered')],['received','입고됨',cnt('received')],['cancelled','취소',cnt('cancelled')]] as [Filter,string,number][]).map(([k,t,n])=><button key={k} type="button" className={filter===k?'on':''} aria-pressed={filter===k} onClick={()=>setFilter(k)}>{t}<i>{n}</i></button>)}</span>
   <span className="sk-seg" role="group" aria-label="정렬">{([['req','요청일순'],['need','필요일순']] as const).map(([k,t])=><button key={k} type="button" className={sort===k?'on':''} aria-pressed={sort===k} onClick={()=>setSort(k)}>{t}</button>)}</span>
   <label className="pr-mine"><input type="checkbox" checked={mine} onChange={e=>setMine(e.target.checked)}/> 내 요청만</label>
  </div>
  {!loading&&list.length>0&&<Pager top total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}
  {picked.length>0&&<div className="pr-selbar" role="region" aria-label="선택한 구매요청">
   <b>✓ {picked.length}개 선택</b><span className="pr-selbar-t">{(['requested','ordered','received','cancelled'] as const).map(k=>[k,picked.filter(r=>r.status===k).length] as const).filter(([,n])=>n>0).map(([k,n])=>PR_STATUS[k]+' '+n).join(' · ')}</span><span className="sk-fill"/>
   {canManage&&<button type="button" className="sk-btn sm pri" disabled={busy||!pickedReq.length} title={pickedReq.length?'요청됨 줄로 구매발주서를 만듭니다':'요청됨 줄을 고르세요'} onClick={()=>setPoOpen(true)}>📄 구매발주서 만들기{pickedReq.length?` (${pickedReq.length})`:''}</button>}
   <button type="button" className="sk-btn sm" disabled={busy||!pickedEdit.length} title={pickedEdit.length?undefined:'고칠 수 있는 줄이 없습니다'} onClick={openEdit}>✏️ 수정{pickedEdit.length&&pickedEdit.length<picked.length?` (${pickedEdit.length})`:''}</button>
   <button type="button" className="sk-btn sm pr-red" disabled={busy||!pickedDel.length} title={pickedDel.length?undefined:'지울 수 있는 줄이 없습니다(입고된 줄은 입고 되돌리기 먼저)'} onClick={()=>setDelOpen(true)}>🗑 삭제{pickedDel.length&&pickedDel.length<picked.length?` (${pickedDel.length})`:''}</button>
   <button type="button" className="sk-btn sm ghost" onClick={()=>setSel(new Set())}>선택 해제</button>
  </div>}
  <div className="sk-table"><table><thead><tr><th className="pr-ck"><input type="checkbox" aria-label="이 쪽 모두 고르기" checked={pageRows.length>0&&pageRows.every(r=>sel.has(r.id))} onChange={e=>{const ids=pageRows.map(r=>r.id);setSel(p=>{const n=new Set(p);ids.forEach(id=>e.target.checked?n.add(id):n.delete(id));return n;});}}/></th><th>요청일</th><th>발주번호</th><th>구매발주번호</th><th>거래처 · 프로젝트</th><th>품목명</th><th>규격</th><th className="num">수량</th><th>필요일</th><th>요청자</th><th>상태</th><th>처리</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={12} className="sk-empty">불러오는 중…</td></tr>:!pageRows.length?<tr><td colSpan={12} className="sk-empty">{rows.length?'조건에 맞는 구매요청이 없습니다.':'아직 구매요청이 없습니다. 발주서 조회에서 발주서를 열고 품목 번호를 고른 뒤 [구매요청]을 누르세요.'}</td></tr>:pageRows.map(r=><tr key={r.id} className={sel.has(r.id)?'pr-sel':undefined}>
    <td className="pr-ck"><input type="checkbox" aria-label={r.item_name+' 고르기'} checked={sel.has(r.id)} onChange={e=>setSel(p=>{const n=new Set(p);e.target.checked?n.add(r.id):n.delete(r.id);return n;})}/></td>
    <td className="sk-sub">{md(r.requested_at)}</td>
    <td>{r.order_id&&onOpenOrder?<button type="button" className="pr-ono" title="발주서 열기" onClick={()=>onOpenOrder(r.order_id!)}>{r.order_no}</button>:<b>{r.order_no}</b>}{r.line_no?<small className="sk-sub"> {r.line_no}번</small>:null}</td>
    <td>{r.po_id&&r.po_no?<><button type="button" className="pr-po" title="구매발주서 상세 열기" onClick={()=>setPoDetail(r.po_id)}>{r.po_no}</button>{r.vendor_name&&<small className="sk-sub" style={{display:'block'}}>{r.vendor_name}</small>}</>:null}</td>
    <td className="pr-wrap">{r.customer}{r.project&&<small className="sk-sub" style={{display:'block'}}>{r.project}</small>}</td>
    <td className="pr-wrap"><b>{r.item_name}</b>{r.memo&&<small className="sk-sub pr-memo" title={r.memo} style={{display:'block'}}>{r.memo}</small>}</td>
    <td className="sk-sub">{r.spec}</td>
    <td className="num"><b>{fmt(r.qty)}</b> <small>{r.unit}</small>{r.status==='ordered'&&r.received_qty>0&&<small className="sk-sub" style={{display:'block'}}>입고 {fmt(r.received_qty)}</small>}{r.received_qty>r.qty&&<small className="sk-sub" style={{display:'block'}}>입고 {fmt(r.received_qty)}{(r.extra_qty||0)>0&&<span className="pr-extra">+{fmt(r.extra_qty!)} 재고</span>}</small>}</td>
    <td>{need(r)}</td>
    <td className="sk-sub">{r.requester||''}</td>
    <td><span className={'pr-st '+r.status} title={[r.ordered_at&&`주문 ${r.orderer} ${md(r.ordered_at)}`,r.received_at&&`입고 ${r.receiver} ${md(r.received_at)}`,r.cancelled_at&&`취소 ${md(r.cancelled_at)}`].filter(Boolean).join(' · ')||undefined}>{PR_STATUS[r.status]}</span>{!r.po_no&&r.status==='requested'&&r.last_vendor_id&&vendors.find(v=>v.id===r.last_vendor_id)?<small className="sk-sub" style={{display:'block'}} title="이 품목을 마지막으로 산 구매처">최근 {vendors.find(v=>v.id===r.last_vendor_id)!.name}</small>:null}</td>
    <td><span className="sk-acts" style={{justifyContent:'flex-start'}}>
     {r.status==='requested'&&canManage&&<button type="button" className="sk-btn sm pr-vio" disabled={busy} onClick={()=>void act(r,'order')}>주문함 표시</button>}
     {r.status==='requested'&&(canManage||r.requested_by===userId)&&<button type="button" className="sk-btn sm" disabled={busy} onClick={()=>void act(r,'cancel')}>취소</button>}
     {r.status==='ordered'&&canManage&&<button type="button" className="sk-btn sm pr-grn" disabled={busy} onClick={()=>openRecv(r)}>입고</button>}
     {r.status==='ordered'&&canManage&&r.received_qty===0&&<button type="button" className="sk-btn sm ghost" disabled={busy} title="요청됨으로 되돌리기" onClick={()=>void act(r,'unorder')}>되돌리기</button>}
     {r.status==='received'&&<small className="sk-sub">{r.receiver} {md(r.received_at)}</small>}
     {(r.status==='received'||r.status==='ordered')&&r.received_qty>0&&canManage&&<button type="button" className="sk-btn sm ghost" disabled={busy} title="입고를 취소하고 주문함으로 되돌리기" onClick={()=>void unreceive(r)}>입고 되돌리기</button>}
    </span></td></tr>)}</tbody></table></div>
  {!loading&&<Pager total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}
  </>}
  {poDetail&&<PurchaseOrderDetail db={db} poId={poDetail} company={company} canManage={canManage} reqs={rows} onClose={()=>setPoDetail(null)} onOpenOrder={onOpenOrder} onMsg={setMsg} onChanged={()=>setPoKey(k=>k+1)}/>}
  {poOpen&&<PurchaseOrderDialog db={db} picked={pickedReq} vendors={vendors} company={company} onVendorsChanged={loadVendors} onClose={()=>setPoOpen(false)} onDone={m=>{setPoOpen(false);setSel(p=>new Set([...p].filter(id=>!pickedReq.some(r=>r.id===id))));setMsg(m);setPoKey(k=>k+1);void load();void loadVendors();}}/>}
  {edit&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setEdit(null)}><div className="sk-pop is-form pr-edit" role="dialog" aria-modal="true" aria-label="구매요청 수정" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>✏️ 구매요청 {editRows.length}개 수정</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>!busy&&setEdit(null)}>✕</button></div>
   <div className="sk-pop-b">
    <table className="pr-edit-t"><thead><tr><th>발주번호</th><th>품목명</th><th>규격</th><th className="num">수량</th><th>단위</th><th>필요일</th><th>메모</th></tr></thead><tbody>
     {editRows.map(r=>{const v=edit[r.id];const set=(k:keyof EditVal,x:string)=>setEdit(p=>p&&({...p,[r.id]:{...p[r.id],[k]:x}}));const all=r.status==='requested';const nd=r.status!=='received';
      const bad=all&&(!v.item_name.trim()||!(Number(v.qty)>0));
      return <tr key={r.id} className={bad?'is-bad':''}><td className="sk-sub">{r.order_no}{r.line_no?` ${r.line_no}번`:''}<span className={'pr-st '+r.status} style={{marginLeft:6}}>{PR_STATUS[r.status]}</span></td>
       <td>{all?<input className="pr-in" aria-label="품목명" value={v.item_name} onChange={e=>set('item_name',e.target.value)}/>:<b>{r.item_name}</b>}</td>
       <td>{all?<input className="pr-in" aria-label="규격" value={v.spec} onChange={e=>set('spec',e.target.value)}/>:<span className="sk-sub">{r.spec}</span>}</td>
       <td className="num">{all?<input className="pr-in is-num" aria-label="수량" type="number" min="0" step="any" inputMode="decimal" value={v.qty} onChange={e=>set('qty',e.target.value)}/>:fmt(r.qty)}</td>
       <td>{all?<input className="pr-in is-unit" aria-label="단위" value={v.unit} onChange={e=>set('unit',e.target.value)}/>:r.unit}</td>
       <td>{nd?<input className="pr-in" aria-label="필요일" type="date" value={v.need_date} onChange={e=>set('need_date',e.target.value)}/>:<span className="sk-sub">{r.need_date?md(r.need_date):''}</span>}</td>
       <td><input className="pr-in" aria-label="메모" value={v.memo} maxLength={500} onChange={e=>set('memo',e.target.value)}/></td></tr>;})}
    </tbody></table>
    <p className="sk-sub pr-edit-note">주문함은 구매처에 이미 보내서 필요일·메모만, 입고됨은 메모만 고칩니다.{pickedEdit.length<picked.length?` 고른 줄 중 ${picked.length-pickedEdit.length}개는 고칠 수 없어 뺐습니다(취소된 줄이거나 권한 없음).`:''}</p>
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
     <label htmlFor="pr-recv-qty">이번 입고</label><div className="sk-qty"><input id="pr-recv-qty" className="pr-in" type="number" min="0" step="any" inputMode="decimal" value={recv.qty} onChange={e=>setRecv({...recv,qty:e.target.value})}/> {recv.r.unit}{Number(recv.qty)>0&&Number(recv.qty)<recv.r.qty-recv.r.received_qty&&<small className="sk-sub">나머지 {fmt(recv.r.qty-recv.r.received_qty-Number(recv.qty))}는 주문함으로 남음</small>}</div>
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
