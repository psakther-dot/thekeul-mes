import type {SupabaseClient} from '@supabase/supabase-js';
import type {Company} from './PurchaseOrder';
import {hasTime,isCarry,methodName,needsInfo,type DispatchRequest} from './dispatchTypes';
import {vatOf,won,type LinePrice} from './orderPrices';

// 거래명세서·상차표 인쇄(2026-12-23 사용자 선택 시안 A, docs/mockup/dispatch-more.html 1번)
// 토너 절약: 색칠 없이 가는 선만. 이카운트로는 보내지 않음(우리 화면에서 종이만 뽑음)
export type PrintLine={line_id:string;order_no:string;customer:string;project:string;line_no:number;item_name:string;spec:string;unit:string;qty:number;order_qty:number;note?:string};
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

export const noteKey=(doc:PrintDoc,l:PrintLine)=>doc.d.id+':'+l.line_id;
// 거래명세서(2027-01-02 사용자 요청: 이카운트 양식 그대로). 거래처마다 따로.
// 두 장짜리 = A4 한 장에 같은 것 2개(가운데 자르는 선), 한 장짜리 = A4 한 장에 1개. 자동은 12품목까지 두 장짜리, 넘으면 한 장짜리
export const HALF_ROWS=12,FULL_ROWS=40;
export type InvoiceSize='auto'|'half'|'full';
export const invoiceSize=(n:number,size:InvoiceSize):'half'|'full'=>size!=='auto'?size:n<=HALF_ROWS?'half':'full';
export const byCustomer=(ls:PrintLine[])=>[...new Set(ls.map(l=>l.customer||' '))].map(cu=>({cu:cu.trim(),ls:ls.filter(l=>(l.customer||' ')===cu)}));
export function invoiceHtml(doc:PrintDoc,c:Company,prices:Record<string,LinePrice>|null,size:InvoiceSize='auto',seal='',noteKeys:ReadonlySet<string>=new Set(),preview=false){
 const {d}=doc;const day=ymd(d.dispatched_at?new Date(d.dispatched_at):new Date()).replace(/-/g,'/');
 // 적요는 고른 줄만. 미리보기에서는 뺀 적요도 줄을 그어 보여 주고 눌러서 바꿈
 const note=(l:PrintLine)=>{const t=l.note?.trim()||'',k=noteKey(doc,l),on=noteKeys.has(k);return t&&preview?`<td class="nt${on?'':' off'}" data-note="${esc(k)}" title="${on?'누르면 빠짐':'누르면 들어감'}: ${esc(t)}">${ft(t)}</td>`:`<td>${ft(on?t:'')}</td>`;};
 const ft=(v:unknown,cls='')=>`<div class="ft ${cls}">${esc(v)}</div>`;
 return byCustomer(doc.lines).map(({cu,ls})=>{
  const kind=invoiceSize(ls.length,size),per=kind==='half'?HALF_ROWS:FULL_ROWS,pages=Math.max(1,Math.ceil(ls.length/per));
  let sup=0,vat=0,blank=0;const amt=ls.map(l=>{const a=prices?lineAmount(l,prices[l.line_id]):null;if(a!=null){sup+=a;vat+=vatOf(a);}else blank++;return a;});
  const qty=num(ls.reduce((t,l)=>t+Number(l.qty||0),0));
  return Array.from({length:pages},(_,pg)=>{
   const last=pg===pages-1,empty=`<tr>${'<td></td>'.repeat(prices?7:5)}</tr>`;
   const rows=Array.from({length:per},(_,k)=>{const i=pg*per+k,l=ls[i];if(!l)return empty;const u=prices?.[l.line_id]?.unit_price;
    return `<tr><td>${i+1}</td><td>${ft(l.item_name)}</td><td>${ft(l.spec)}</td><td class="r">${ft(num(l.qty)+l.unit)}</td>${prices?`<td class="r">${ft(u?num(u):'')}</td><td class="r">${ft(amt[i]!=null?won(amt[i]!):'')}</td>`:''}${note(l)}</tr>`;}).join('');
   const sum=!last?'<tr><th>다음 장에 계속</th></tr>':prices?`<tr><th>수량</th><td class="r">${qty}</td><th>공급가</th><td class="r">${won(sup)}</td><th>부가세</th><td class="r">${won(vat)}</td><th>합계</th><td class="r"><b>${won(sup+vat)}</b></td><th>인수</th><td class="r">인</td></tr>`
    :`<tr><th>수량</th><td class="r">${qty}</td><th>인수</th><td class="r">인</td></tr>`;
   const one=`<div class="iv"><div class="iv-h"><div class="iv-l"><h1>거래명세서</h1><div class="iv-cu">${ft(cu)}</div></div>
<div class="iv-co"><table class="bk"><colgroup><col style="width:5.5mm"><col style="width:25mm"><col><col style="width:14mm"><col style="width:27mm"></colgroup>
<tr><th rowspan="4" class="iv-v">공<br>급<br>자</th><th>발주번호</th><td>${ft(uniq(ls.map(l=>l.order_no)).join(', '))}</td><th>TEL</th><td>${ft(c.phone||'')}</td></tr>
<tr><th>사업자등록번호</th><td>${ft(c.biz_no||'')}</td><th>성명</th><td>${ft(c.ceo||'')}</td></tr><tr><th>상호</th><td colspan="3">${ft(c.name||'')}</td></tr><tr class="iv-ad"><th>주소</th><td colspan="3"><div class="fh">${esc(c.address||'')}</div></td></tr></table>${seal?`<img class="iv-seal" src="${esc(seal)}" alt="">`:''}</div></div>
<table class="bk iv-p"><colgroup><col style="width:22mm"><col><col style="width:20mm"><col style="width:${pages>1?'50mm':'60mm'}">${pages>1?'<col style="width:14mm">':''}</colgroup><tr><th>프로젝트명</th><td>${ft(uniq(ls.map(l=>l.project)).join(' / '))}</td><th>출하일</th><td>${day}</td>${pages>1?`<td class="c">${pg+1}/${pages}</td>`:''}</tr>
<tr class="iv-to"><th>납품지주소</th><td colspan="${pages>1?4:3}"><div class="fh"><b>${esc(d.address==='-'?'':d.address)}</b></div></td></tr></table>
<table class="iv-t"><colgroup><col style="width:9mm"><col><col style="width:${prices?'42mm':'62mm'}"><col style="width:${prices?'20mm':'24mm'}">${prices?'<col style="width:18mm"><col style="width:22mm">':''}<col style="width:${prices?'20mm':'25mm'}"></colgroup><thead><tr><th>순번</th><th>품목명</th><th>규격</th><th>${prices?'수량':'수량(단위포함)'}</th>${prices?'<th>단가</th><th>금액</th>':''}<th${preview&&ls.some(l=>l.note?.trim())?' class="nh" data-note-all="1" title="적요 모두 넣기·빼기"':''}>적요</th></tr></thead><tbody>${rows}</tbody></table>
<table class="bk iv-s">${sum}</table>${last&&prices&&blank?`<p class="iv-n">금액 없는 품목 ${blank}개는 합계에서 빠짐</p>`:''}</div>`;
   return `<section class="a4 ${kind}">${kind==='half'?one+one:one}</section>`;}).join('');}).join('');
}
// 칸보다 긴 글은 글자를 줄여 한 줄에 맞추고, 그래도 길면 두 줄로
// (인쇄 창에는 이 함수의 글자를 그대로 넣으므로 바깥 것을 쓰지 말 것)
function fitText(doc:Document){
 const size=(e:Element)=>parseFloat(doc.defaultView!.getComputedStyle(e).fontSize);
 doc.querySelectorAll<HTMLElement>('.ft').forEach(e=>{let s=size(e);while(e.scrollWidth>e.clientWidth&&s>8){s-=.5;e.style.fontSize=s+'px';}if(e.scrollWidth>e.clientWidth){e.style.whiteSpace='normal';e.style.lineHeight='1.05';}});
 doc.querySelectorAll<HTMLElement>('.fh').forEach(e=>{let s=size(e);while(e.scrollHeight>e.clientHeight+1&&s>7){s-=.5;e.style.fontSize=s+'px';}});
}
const INVOICE_CSS=`body{padding:0;background:#fff;font-size:12px}@page{size:A4;margin:0}
.a4{width:210mm;height:296.5mm;margin:0 auto;padding:0 9mm;overflow:hidden;break-after:page}.a4:last-of-type{break-after:auto}
.half .iv{height:148mm;padding-top:12mm}.half .iv:first-child{border-bottom:1px dashed #999}.full .iv{padding-top:10mm}
.iv table{border-collapse:collapse;width:100%;table-layout:fixed}.iv th,.iv td{padding:0 1mm;border:.5pt solid #888;height:4.9mm;line-height:1.25;text-align:left;vertical-align:middle;word-break:break-word}.iv th{text-align:center;font-weight:700}
.iv .bk{border:1.2pt solid #111}.iv .bk th,.iv .bk td{border:1pt solid #111;height:6mm}.iv td.r{text-align:right}.iv td.c{text-align:center}
.iv-h{display:grid;grid-template-columns:88mm 1fr;gap:3mm;align-items:stretch;margin-bottom:3mm}.iv-l{display:flex;flex-direction:column;justify-content:space-between}
.iv h1{font-size:28px;letter-spacing:0;margin:5mm 0 0;text-decoration:underline;text-underline-offset:4px}.iv-cu{border:1.2pt solid #111;height:10mm;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 2mm;font-size:14px}.iv-cu .ft{width:100%}
.iv-co{position:relative}.iv .iv-v{line-height:2.1}.iv .bk .iv-ad>*{height:10.5mm}.iv-ad .fh{max-height:10mm;overflow:hidden}.iv-seal{position:absolute;right:2.5mm;top:5mm;width:17mm;height:17mm;object-fit:contain;mix-blend-mode:multiply}
.iv-p{margin-bottom:3mm}.full .iv-to .fh{max-height:9mm}.half .iv-to .fh{max-height:8mm}.iv-to .fh{overflow:hidden}.iv-s{margin-top:1.5mm}.iv-n{margin:1mm 0 0;font-size:10px;text-align:right}
.ft{white-space:nowrap;overflow:hidden}@media print{body{padding:0}}`;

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
table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:.5pt solid #777;padding:5px 7px;word-break:break-word;text-align:left}th{text-align:center;font-weight:700}thead{display:table-header-group}tr{break-inside:avoid}
.c{text-align:center}.r{text-align:right}
.load .car{border:1.5pt solid #111;text-align:center;font-size:24px;font-weight:700;padding:12px;margin-bottom:8px}.load .sub{font-size:14px;margin-bottom:10px}.load th,.load td{font-size:14px;padding:8px}.load .ck{font-size:20px;line-height:1}
.memo{border:.5pt solid #777;height:90px;margin-top:12px;padding:6px 8px;break-inside:avoid}
@page{size:A4;margin:14mm}@media print{body{padding:0}.pg{margin:0;max-width:none}}`;

export function writeDispatchPrint(w:Window|null,title:string,body:string,kind:'inv'|'load'='load'){
 if(!w)return false;
 w.document.open();
 w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${DISPATCH_PRINT_CSS}${kind==='inv'?INVOICE_CSS:''}</style></head><body>${body}<script>${kind==='inv'?`(${fitText.toString()})(document);`:''}setTimeout(function(){window.print()},300)<\/script></body></html>`);
 w.document.close();
 return true;
}

// 인쇄 팝업 안 미리보기(2027-01-02 사용자 선택 시안 A+C, docs/mockup/invoice-preview.html): 인쇄와 똑같은 내용을 회색 바탕에 종이처럼. zoom은 칸 너비에 맞춤
const PREVIEW_CSS=`html{background:#dfe4ec}body{padding:14px 0!important;background:none!important}.a4,.pg{background:#fff;margin:0 auto 14px!important;box-shadow:0 2px 10px rgba(15,23,42,.2)}.pg{width:210mm;max-width:none;padding:14mm;min-height:200mm}
.iv .nt{cursor:pointer;background:#eaf1ff}.iv .nt:hover{background:#d3e2ff}.iv .nt.off{color:#a3adbb;text-decoration:line-through;background:#f8fafc}.iv .nt.off:hover{background:#eaf1ff}.iv .nh{cursor:pointer;background:#dbe7ff;color:#1d4ed8}`;
export function drawDispatchPreview(doc:Document,body:string,kind:'inv'|'load',width:number){
 const root=doc.documentElement,top=root.scrollTop;
 doc.head.innerHTML=`<style>${DISPATCH_PRINT_CSS}${kind==='inv'?INVOICE_CSS:''}${PREVIEW_CSS}</style>`;
 doc.body.style.setProperty('zoom',String(Math.min(1,Math.max(.4,width/826))));
 doc.body.innerHTML=body;if(kind==='inv')fitText(doc);
 root.scrollTop=top;
}
