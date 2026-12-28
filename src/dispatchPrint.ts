import type {SupabaseClient} from '@supabase/supabase-js';
import type {Company} from './PurchaseOrder';
import {hasTime,isCarry,methodName,needsInfo,type DispatchRequest} from './dispatchTypes';
import {vatOf,won,type LinePrice} from './orderPrices';

// 거래명세서·상차표 인쇄(2026-12-23 사용자 선택 시안 A, docs/mockup/dispatch-more.html 1번)
// 토너 절약: 색칠 없이 가는 선만. 이카운트로는 보내지 않음(우리 화면에서 종이만 뽑음)
export type PrintLine={line_id:string;order_no:string;customer:string;project:string;line_no:number;item_name:string;spec:string;unit:string;qty:number;order_qty:number};
export type PrintDoc={d:DispatchRequest;lines:PrintLine[]};

const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const num=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const p2=(n:number)=>String(n).padStart(2,'0');
const ymd=(t:Date)=>`${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`;
const uniq=(l:string[])=>[...new Set(l.filter(Boolean))];

// 나눠 나가면 그만큼만: 발주 금액 × (이번 수량 / 발주 수량). 금액이 없으면 단가 × 수량, 단가도 없으면 빈칸(null)
export function lineAmount(l:Pick<PrintLine,'qty'|'order_qty'>,p?:LinePrice){
 if(!p||(!p.unit_price&&!p.amount))return null;
 // 단가가 먼저: 등록한 뒤 발주 수량을 고치면 저장된 금액(amount)은 옛 수량 그대로라서
 if(p.unit_price)return Math.round(p.unit_price*l.qty);
 return l.order_qty>0?Math.round(p.amount*l.qty/l.order_qty):null;
}

export async function fetchPrices(db:SupabaseClient,ids:string[]){
 if(!ids.length)return {};
 const {data}=await db.from('line_prices').select('line_id,unit_price,amount').in('line_id',ids);
 return Object.fromEntries(((data as {line_id:string;unit_price:number|null;amount:number|null}[])||[]).map(r=>[r.line_id,{unit_price:Number(r.unit_price||0),amount:Number(r.amount||0)}])) as Record<string,LinePrice>;
}

const carLine=(d:DispatchRequest)=>isCarry(d.method)?[d.method!=='vehicle'&&methodName(d),d.car_no,d.driver_name,d.driver_phone].filter(Boolean).join(' · '):[d.parcel_type,d.carrier,d.tracking_no&&'송장 '+d.tracking_no].filter(Boolean).join(' · ');

// 거래명세서: 거래처마다 한 장
export function invoiceHtml(doc:PrintDoc,c:Company,prices:Record<string,LinePrice>|null){
 const {d}=doc;const day=ymd(d.dispatched_at?new Date(d.dispatched_at):new Date());
 return uniq(doc.lines.map(l=>l.customer||' ')).map(cu=>{
  const ls=doc.lines.filter(l=>(l.customer||' ')===cu);let sup=0,vat=0,blank=0;
  const rows=ls.map((l,i)=>{const a=prices?lineAmount(l,prices[l.line_id]):null;if(a!=null){sup+=a;vat+=vatOf(a);}else blank++;
   return `<tr><td class="c">${i+1}</td><td>${esc(l.item_name)}${l.spec?' '+esc(l.spec):''}</td><td class="r">${num(l.qty)} ${esc(l.unit)}</td>${prices?`<td class="r">${prices[l.line_id]?.unit_price?num(prices[l.line_id].unit_price):''}</td><td class="r">${a!=null?won(a):''}</td>`:''}</tr>`;});
  for(let i=rows.length;i<12;i++)rows.push(`<tr><td>&nbsp;</td><td></td><td></td>${prices?'<td></td><td></td>':''}</tr>`);
  return `<section class="pg inv"><h1>거 래 명 세 서</h1>
<div class="meta"><div><p class="big">${esc(cu.trim())} 귀하</p><p>현장: ${esc(uniq(ls.map(l=>l.project)).join(' / '))}</p><p>주소: ${esc(d.address==='-'?'':d.address)}</p><p>발주번호: ${esc(uniq(ls.map(l=>l.order_no)).join(', '))}</p><p>출고일: ${day}</p></div>
<div><p class="big">${esc(c.name||'')}</p>${c.biz_no?`<p>사업자번호 ${esc(c.biz_no)}</p>`:''}${c.address?`<p>${esc(c.address)}</p>`:''}<p>${[c.phone&&'전화 '+c.phone,c.fax&&'팩스 '+c.fax].filter(Boolean).map(esc).join(' · ')}</p><p>${esc(carLine(d))}</p></div></div>
<table><colgroup><col style="width:34px"><col><col style="width:90px">${prices?'<col style="width:86px"><col style="width:104px">':''}</colgroup><thead><tr><th>No</th><th>품목 · 규격</th><th>수량</th>${prices?'<th>단가</th><th>금액</th>':''}</tr></thead><tbody>${rows.join('')}</tbody></table>
${prices?`<div class="sum"><span>공급가 ${won(sup)} · 부가세 ${won(vat)}${blank?` · 금액 없는 품목 ${blank}개는 빠짐`:''}</span><b>합계 ${won(sup+vat)}원</b></div>`:''}
<div class="sign"><span>인도자</span><span>인수자 (서명)</span></div></section>`;}).join('');
}

// 상차표: 출고요청 하나에 한 장
export function loadSheetHtml({d,lines}:PrintDoc){
 const t=d.unload_at&&!needsInfo(d)?new Date(d.unload_at):null;
 const head=isCarry(d.method)?[d.method==='vehicle'?d.car_no||'차량 미정':[methodName(d),d.car_no].filter(Boolean).join(' '),[d.unload_type,t&&`${p2(t.getMonth()+1)}-${p2(t.getDate())}`+(hasTime(d)?` ${p2(t.getHours())}:${p2(t.getMinutes())}`:'')].filter(Boolean).join(' ')].filter(Boolean).join(' · '):[d.parcel_type,d.carrier].filter(Boolean).join(' · ');
 const sub=isCarry(d.method)?[[d.driver_name,d.driver_phone].filter(Boolean).join(' '),d.car_type,d.address==='-'?'':d.address]:[d.tracking_no&&'송장 '+d.tracking_no,d.recipient_info&&'받는 곳 '+d.recipient_info,d.address];
 let n=0;const body=uniq(lines.map(l=>l.order_no||' ')).map(no=>{const ls=lines.filter(l=>(l.order_no||' ')===no);
  return `<tr class="ord"><td colspan="4"><b>${esc(no.trim())} ${esc(ls[0].customer)}</b>${ls[0].project?' · '+esc(ls[0].project):''}</td></tr>`+ls.map(l=>`<tr><td class="c">${++n}</td><td>${esc(l.item_name)}${l.spec?' '+esc(l.spec):''}</td><td class="r"><b>${num(l.qty)} ${esc(l.unit)}</b></td><td class="c ck">☐</td></tr>`).join('');}).join('');
 return `<section class="pg load"><h1>상 차 표</h1><div class="car">${esc(head)}</div><p class="sub">${sub.filter(Boolean).map(esc).join(' · ')}</p>
<table><colgroup><col style="width:38px"><col><col style="width:110px"><col style="width:56px"></colgroup><thead><tr><th>No</th><th>품목 · 규격</th><th>수량</th><th>실음</th></tr></thead><tbody>${body}</tbody></table><div class="memo">메모</div></section>`;
}

export const DISPATCH_PRINT_CSS=`*{box-sizing:border-box}body{margin:0;padding:24px;font-family:"Malgun Gothic","Noto Sans KR",sans-serif;color:#111;font-size:12px}
.pg{break-after:page;margin:0 auto 40px;max-width:190mm}.pg:last-of-type{break-after:auto}p{margin:0 0 3px;line-height:1.55}
h1{text-align:center;font-size:23px;letter-spacing:8px;margin:0 0 16px}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-bottom:10px}.meta .big{font-size:15px;font-weight:700}
table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:.5pt solid #777;padding:5px 7px;word-break:break-word;text-align:left}th{text-align:center;font-weight:700}thead{display:table-header-group}tr{break-inside:avoid}
.c{text-align:center}.r{text-align:right}.sum{display:flex;justify-content:space-between;align-items:baseline;margin-top:10px}.sum b{font-size:15px}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:22px;break-inside:avoid}.sign span{border:.5pt solid #777;height:58px;padding:6px 8px}
.load .car{border:1.5pt solid #111;text-align:center;font-size:24px;font-weight:700;padding:12px;margin-bottom:8px}.load .sub{font-size:14px;margin-bottom:10px}.load th,.load td{font-size:14px;padding:8px}.load .ck{font-size:20px;line-height:1}
.memo{border:.5pt solid #777;height:90px;margin-top:12px;padding:6px 8px;break-inside:avoid}
@page{size:A4;margin:14mm}@media print{body{padding:0}.pg{margin:0;max-width:none}}`;

export function writeDispatchPrint(w:Window|null,title:string,body:string){
 if(!w)return false;
 w.document.open();
 w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${DISPATCH_PRINT_CSS}</style></head><body>${body}<script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
 w.document.close();
 return true;
}
