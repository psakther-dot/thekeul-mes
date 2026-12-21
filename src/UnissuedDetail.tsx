// 발주서 조회: 작업지시 전 발주서(주문서)의 상세 창. 보기 전용 — 작업지시된 발주서 상세와 같은 모양(orderLookup.css)
// 주문서 원본은 관리자·영업만 직접 읽을 수 있다(DB 권한). 생산관리는 get_mes_work_order로 읽어서 담당자·운임·특이사항이 빠진다.
import React,{useEffect,useState} from 'react';
import {Clock} from 'lucide-react';
import {useOrderStock,StockCell} from './orderStock';
import type {SupabaseClient} from '@supabase/supabase-js';

type Item={name?:string|null;spec?:string|null;thickness?:string|null;weight?:string|null;unit?:string|null;qty?:string|number|null;due?:string|null;note?:string|null};
type Doc={header:Record<string,string|null>;lines:Item[];partial:boolean};
type Props={db:SupabaseClient;id:string;orderNo:string;customer:string;project:string;due:string;state:string;stateText:string;shortDate:(d?:string|null)=>string;daysToDue:(d:string)=>number|null;onClose:()=>void;
 // 작업지시된 뒤 취소한 발주서: 주문서 대신 작업지시서 내용(수정된 값)을 그대로 보여준다
 issued?:any;issuedLines?:any[]};

export default function UnissuedDetail({db,id,orderNo,customer,project,due,state,stateText,shortDate,daysToDue,onClose,issued,issuedLines}:Props){
 const [loaded,setDoc]=useState<Doc|null>(null);
 const doc:Doc|null=issued?{partial:false,header:{customer:issued.customer,project:issued.project,due:issued.due_date,freight:issued.freight_terms,customerContact:issued.customer_contact,ourContact:issued.our_contact,address:issued.site_address,remark:issued.order_remark,special:issued.special_note},
  lines:(issuedLines||[]).map(l=>({name:l.item_name,spec:l.spec,thickness:l.thickness,weight:l.item_weight,unit:l.order_unit,qty:l.order_qty,due:issued.due_date,note:l.item_note}))}:loaded;
 const [error,setError]=useState('');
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
 },[db,id,!!issued]);
 const h=doc?.header||{};const items=doc?.lines||[];
 const days=due?daysToDue(due):null;
 const text=(v?:string|null)=>v?<span>{v}</span>:<span className="is-empty">없음</span>;
 // 생산관리 계정에서 읽을 수 없는 칸은 '없음'과 구분한다
 const limited=(v?:string|null)=>doc?.partial?<span className="is-empty">이 계정에서는 볼 수 없음</span>:text(v);
 const num=(v:Item['qty'])=>{const n=Number(String(v??'').replace(/,/g,''));return Number.isFinite(n)?n:0;};
 const sameUnit=items.length>0&&items.every(l=>l.unit===items[0].unit);
 // 재고 칸(2026-12-21 시안 B): 작업지시 전 발주서는 쓸 수 있는 재고. 작업지시 후 취소된 발주서는 표시 안 함
 const stockRows=useOrderStock(db,issued?null:id);
 return <div className="mes-lookup-detail" role="dialog" aria-label={orderNo+' 발주서 상세'}>
  <button type="button" className="mes-lookup-modal-close" aria-label="발주서 상세 닫기" title="닫기 (Esc)" onClick={onClose}>✕</button>
  <div className="mes-lookup-detail-head"><div className="mes-lookup-detail-title"><span className="mes-lookup-detail-no">{orderNo}</span><strong>{customer||'거래처 미등록'}<span className="mes-lookup-detail-project"> · {project||'프로젝트 미등록'}</span></strong>
   {due&&<span className={'mes-lookup-detail-due'+(days!==null&&days<0?' is-late':days!==null&&days<=3?' is-soon':'')}><Clock size={13} strokeWidth={2.2} aria-hidden="true"/>납기 {shortDate(due)}{days!==null?(days<0?` · D+${-days}`:days===0?' · 오늘':` · D-${days}`):''}</span>}
   <span className={'mes-order-state is-'+state}>{stateText}</span></div></div>
  {error?<p className="hint" role="alert">{error}</p>:!doc?<p className="hint">불러오는 중…</p>:<>
  <div className="mes-lookup-order-info-grid" role="group" aria-label="발주서 기본 정보">
   <div className="w2"><small>거래처명</small><b>{h.customer||'—'}</b></div><div><small>납기일자</small><b>{h.due||'미정'}</b></div><div><small>운임부담</small>{limited(h.freight)}</div>
   <div className="w2"><small>프로젝트</small>{text(h.project)}</div><div><small>거래처 담당자</small>{limited(h.customerContact)}</div><div><small>당사 담당자</small>{limited(h.ourContact)}</div>
   <div className="w2"><small>현장주소</small>{text(h.address)}</div><div className="w2"><small>비고</small>{text(h.remark)}</div>
   <div className="w4 is-note"><small>특이사항</small>{limited(h.special)}</div>
  </div>
  <div className="mes-lookup-items-head"><h4>품목<em>{items.length}</em></h4><span>{sameUnit?`· 합계 수량 ${items.reduce((t,l)=>t+num(l.qty),0).toLocaleString()} ${items[0].unit||''}`:''}</span></div>
  <div className="mes-lookup-detail-table mes-ecount-details mes-unissued-details">
   <div className="mes-lookup-line mes-lookup-line-heading"><span>번호</span><span>품목명</span><span>규격</span><span>두께</span><span>중량</span><span>단위</span><span>수량</span><span>재고</span><span>납기일자</span><span>적요</span></div>
   {items.map((l,i)=><div className="mes-lookup-line" key={i}><span>{i+1}</span><span className="mes-lookup-line-name"><strong>{l.name||''}</strong></span><span>{l.spec||''}</span><span>{l.thickness||''}</span><span>{l.weight||''}</span><span>{l.unit||''}</span><span className="mes-number">{num(l.qty).toLocaleString()}</span><StockCell row={issued?undefined:stockRows[i+1]} qty={num(l.qty)}/><span title={l.due||h.due||''}>{shortDate(l.due||h.due)||''}</span><span>{l.note||''}</span></div>)}
   {!items.length&&<p className="hint">등록된 품목이 없습니다.</p>}
  </div></>}
 </div>;
}
