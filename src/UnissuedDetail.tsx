// 발주서 조회: 작업지시 전 발주서(주문서)의 상세 창. 보기 전용 — 작업지시된 발주서 상세와 같은 모양(orderLookup.css)
// 주문서 원본은 관리자·영업만 직접 읽을 수 있다(DB 권한). 생산관리는 get_mes_work_order로 읽어서 담당자·운임·특이사항이 빠진다.
import React,{useEffect,useState} from 'react';
import {Clock,Pencil} from 'lucide-react';
import {useOrderStock,StockCell,shareStock} from './orderStock';
import OrderInfoCards from './OrderInfoCards';
import OrderEditor from './OrderEditor';
import {unitWon,useLinePrices,vatOf,won} from './orderPrices';
import type {SupabaseClient} from '@supabase/supabase-js';

type Item={name?:string|null;spec?:string|null;thickness?:string|null;weight?:string|null;unit?:string|null;qty?:string|number|null;due?:string|null;note?:string|null};
type Doc={header:Record<string,string|null>;lines:Item[];partial:boolean};
type Props={db:SupabaseClient;id:string;orderNo:string;customer:string;project:string;due:string;state:string;stateText:string;shortDate:(d?:string|null)=>string;daysToDue:(d:string)=>number|null;onClose:()=>void;
 // 작업지시된 뒤 취소한 발주서: 주문서 대신 작업지시서 내용(수정된 값)을 그대로 보여준다
 issued?:any;issuedLines?:any[];canSeePrice?:boolean;
 // 수정(2026-12-27): 작업지시 전 발주서만. 저장하면 다시 불러오고 목록도 새로
 canEdit?:boolean;onDirtyChange?:(dirty:boolean)=>void;onChanged?:()=>void};

export default function UnissuedDetail({db,id,orderNo,customer,project,due,state,stateText,shortDate,daysToDue,onClose,issued,issuedLines,canSeePrice,canEdit,onDirtyChange,onChanged}:Props){
 const [loaded,setDoc]=useState<Doc|null>(null);
 const doc:Doc|null=issued?{partial:false,header:{customer:issued.customer,project:issued.project,due:issued.due_date,freight:issued.freight_terms,customerContact:issued.customer_contact,ourContact:issued.our_contact,address:issued.site_address,remark:issued.order_remark,special:issued.special_note},
  lines:(issuedLines||[]).map(l=>({name:l.item_name,spec:l.spec,thickness:l.thickness,weight:l.item_weight,unit:l.order_unit,qty:l.order_qty,due:issued.due_date,note:l.item_note}))}:loaded;
 const [error,setError]=useState('');
 const [edit,setEdit]=useState<{revision:number;header:Record<string,string|null>;lines:(Item&{no:number;code?:string|null})[]}|null>(null),[editBusy,setEditBusy]=useState(false),[notice,setNotice]=useState(''),[again,setAgain]=useState(0);
 const openEdit=async()=>{setEditBusy(true);setNotice('');const {data,error}=await db.rpc('get_mes_unissued_for_edit',{p_order_id:id});setEditBusy(false);if(error||!data){setNotice('수정창을 열지 못했습니다'+(error?': '+error.message:'.'));return;}setEdit(data as NonNullable<typeof edit>);};
 useEffect(()=>{
  if(issued)return;
  let live=true;setDoc(null);setError('');
  void (async()=>{
   const full=await db.from('mes_sales_orders').select('header,lines').eq('id',id).maybeSingle();
   if(!live)return;
   if(full.data){setDoc({header:full.data.header||{},lines:Array.isArray(full.data.lines)?full.data.lines:[],partial:false});return;}
   const res=await db.rpc('get_mes_work_order',{p_order_id:id});
   if(!live)return;
   if(res.error||!res.data){setError('발주서를 불러오지 못했습니다'+(res.error?': '+res.error.message:'.'));return;}
   const d=res.data as {header:Doc['header'];lines:Item[]};
   setDoc({header:d.header||{},lines:d.lines||[],partial:true});
  })();
  return()=>{live=false;};
 },[db,id,!!issued,again]);
 const h=doc?.header||{};const items=doc?.lines||[];
 const days=due?daysToDue(due):null;
 const text=(v?:string|null)=>v?<span>{v}</span>:<span className="is-empty">없음</span>;
 // 생산관리 계정에서 읽을 수 없는 칸은 '없음'과 구분한다
 const limited=(v?:string|null)=>doc?.partial?<span className="is-empty">이 계정에서는 볼 수 없음</span>:text(v);
 const num=(v:Item['qty'])=>{const n=Number(String(v??'').replace(/,/g,''));return Number.isFinite(n)?n:0;};
 const sameUnit=items.length>0&&items.every(l=>l.unit===items[0].unit);
 // 재고 칸(2026-12-21 시안 B): 작업지시 전 발주서는 쓸 수 있는 재고. 작업지시 후 취소된 발주서는 표시 안 함
 const stockRows=useOrderStock(db,issued?null:id,again);
 const stockShare=shareStock(stockRows,Object.fromEntries(items.map((l,i)=>[i+1,num(l.qty)]))); // 같은 품목 여러 줄이면 위 줄부터 나눠 쓰기(2026-12-22 시안 A)
 // "₩ 금액 보기"(2026-12-27): 작업지시된 발주서 팝업과 같은 단추. 금액 보기 권한이 없으면 DB가 값을 안 줘서 단추도 안 나온다
 const [money,setMoney]=useState(false),[prices,setPrices]=useState<Record<string,string>|null>(null);
 useEffect(()=>{setMoney(false);setPrices(null);if(issued)return;let live=true;void db.rpc('get_mes_unissued_prices',{p_order_id:id}).then(({data,error})=>{if(live&&!error&&data)setPrices(data as Record<string,string>);});return()=>{live=false;};},[db,id,!!issued,again]);
 const issuedPrices=useLinePrices(db,issued?(issuedLines||[]).map(l=>l.id):[]);
 const canMoney=issued?canSeePrice:!!prices;
 const costs=items.map((l,i)=>{if(issued){const p=issuedPrices[issuedLines?.[i]?.id];return {unit:p?.unit_price||0,amount:p?.amount||0};}const unit=num(prices?.[i+1]);return {unit,amount:Math.round(unit*num(l.qty))};});
 const hasMoney=costs.some(c=>c.unit>0||c.amount>0),sup=costs.reduce((t,c)=>t+c.amount,0),vat=costs.reduce((t,c)=>t+vatOf(c.amount),0);
 const showMoney=canMoney&&money; // 단가가 없어도 칸은 펼치고 비워 둔다(2026-12-27 사용자 요청)
 return <div className="mes-lookup-detail" role="dialog" aria-label={orderNo+' 발주서 상세'}>
  <button type="button" className="mes-lookup-modal-close" aria-label="발주서 상세 닫기" title="닫기 (Esc)" onClick={onClose}>✕</button>
  <div className="mes-lookup-detail-head"><div className="mes-lookup-detail-title"><span className="mes-lookup-detail-no">{orderNo}</span><strong>{customer||'거래처 미등록'}<span className="mes-lookup-detail-project"> · {project||'프로젝트 미등록'}</span></strong>
   {due&&<span className={'mes-lookup-detail-due'+(days!==null&&days<0?' is-late':days!==null&&days<=3?' is-soon':'')}><Clock size={13} strokeWidth={2.2} aria-hidden="true"/>납기 {shortDate(due)}{days!==null?(days<0?` · D+${-days}`:days===0?' · 오늘':` · D-${days}`):''}</span>}
   <span className={'mes-order-state is-'+state}>{stateText}</span>{canEdit&&!issued&&doc&&!edit&&<button type="button" className="mes-lookup-edit-btn" title="발주서 정보·품목 수정 (PC)" disabled={editBusy} onClick={()=>void openEdit()}><Pencil size={14} strokeWidth={2} aria-hidden="true"/>{editBusy?'여는 중…':'수정'}</button>}</div></div>
  {notice&&<p className="hint" role="status">{notice}</p>}
  {edit?<OrderEditor db={db} order={{id,order_no:orderNo,...edit.header} as any} stages={[]} names={{}} done={()=>0} ready={{}} stageMode={false} unissued={{revision:edit.revision}} priced={!!canSeePrice} onDirtyChange={onDirtyChange}
    lines={edit.lines.map(l=>({id:String(l.no),line_no:l.no,code:l.code||'',item_name:l.name||'',spec:l.spec||'',thickness:l.thickness||'',treatment:'',item_weight:l.weight||'',item_note:l.note||'',order_qty:num(l.qty),order_unit:String(l.unit||'EA').toUpperCase(),production_unit:'',factor:1}))}
    onCancel={()=>setEdit(null)} onSaved={notes=>{setEdit(null);setNotice(['저장했습니다.',...(notes||[])].join(' '));setAgain(n=>n+1);onChanged?.();}}/>
  :error?<p className="hint" role="alert">{error}</p>:!doc?<p className="hint">불러오는 중…</p>:<>
  {/* 위쪽 정보: 2026-12-21 사용자 선택 시안 G(OrderInfoCards) */}<OrderInfoCards db={db} orderId={issued?issued.id:null} orderDate={issued?undefined:(h.date??null)} customer={h.customer} project={h.project} customerContact={h.customerContact} ourContact={h.ourContact} due={h.due} address={h.address} freight={h.freight} remark={h.remark} special={h.special} partial={doc?.partial} shortDate={shortDate} daysToDue={daysToDue}/>
  <div className="mes-lookup-items-head"><h4>품목<em>{items.length}</em></h4><span>{sameUnit?`· 합계 수량 ${items.reduce((t,l)=>t+num(l.qty),0).toLocaleString()} ${items[0].unit||''}`:''}</span>{canMoney&&items.length>0&&<button type="button" className={'mes-lookup-money-btn'+(money?' is-on':'')} aria-pressed={money} title="단가·공급가액·부가세 보기" onClick={()=>setMoney(v=>!v)}>₩ 금액 {money?'숨기기':'보기'}</button>}</div>
  <div className={'mes-lookup-detail-table mes-ecount-details mes-unissued-details'+(showMoney?' show-money':'')}>
   <div className="mes-lookup-line mes-lookup-line-heading"><span>번호</span><span>품목명</span><span>규격</span><span>두께</span><span>중량</span><span>단위</span><span>수량</span><span>재고</span><span>납기일자</span><span>적요</span>{showMoney&&<><span>단가</span><span>공급가액</span><span>부가세</span></>}</div>
   {items.map((l,i)=><div className="mes-lookup-line" key={i}><span>{i+1}</span><span className="mes-lookup-line-name"><strong>{l.name||''}</strong></span><span>{l.spec||''}</span><span>{l.thickness||''}</span><span>{l.weight||''}</span><span>{l.unit||''}</span><span className="mes-number">{num(l.qty).toLocaleString()}</span><StockCell row={issued?undefined:stockRows[i+1]} qty={num(l.qty)} share={stockShare[i+1]}/><span title={l.due||h.due||''}>{shortDate(l.due||h.due)||''}</span><span>{l.note||''}</span>{showMoney&&[costs[i].unit,costs[i].amount,vatOf(costs[i].amount)].map((v,k)=><span key={k} className="mes-money">{v?(k?won:unitWon)(v):''}</span>)}</div>)}
   {showMoney&&<div className="mes-lookup-line mes-lookup-money-total"><span/><span>합계</span><span/><span/><span/><span/><span/><span/><span className="mes-money-sum">{hasMoney?`총 ₩${won(sup+vat)}`:''}</span><span/><span/><span className="mes-money">{hasMoney?won(sup):''}</span><span className="mes-money">{hasMoney?won(vat):''}</span></div>}
   {!items.length&&<p className="hint">등록된 품목이 없습니다.</p>}
  </div></>}
 </div>;
}
