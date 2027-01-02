// 발주서 한 장 인쇄(2027-01-03 시안 order-qr.html 2B): 작업지시서 인쇄와 같은 모양, 검정 선·글자만. 금액은 넣지 않는다.
import {qrSvg} from './qr';
type PrintOrder={id:string;order_no:string;customer:string;project:string;due_date:string|null;customer_contact?:string;our_contact?:string;site_address?:string;freight_terms?:string;order_remark?:string;special_note?:string};
type PrintItem={line_no:number;item_name:string;spec:string;thickness:string;treatment:string;order_qty:number;order_unit:string;item_note?:string};
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
export function orderSheetHtml(o:PrintOrder,items:PrintItem[]){
 const rows=[...items].sort((a,b)=>a.line_no-b.line_no).map(l=>`<tr><td class="c">${l.line_no}</td><td><b>${esc(l.item_name)}</b>${l.treatment?`<br><small>${esc(l.treatment)}</small>`:''}</td><td class="c">${esc(l.thickness)}</td><td>${esc(l.spec)}</td><td class="c">${esc(l.order_unit)}</td><td class="c q">${Number(l.order_qty||0).toLocaleString('ko-KR',{maximumFractionDigits:3})}</td><td>${esc(l.item_note)}</td></tr>`).join('');
 return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>발주서 ${esc(o.order_no)}</title><style>
*{box-sizing:border-box}body{font-family:Pretendard,"Noto Sans KR","Malgun Gothic",Arial,sans-serif;color:#000;margin:0;padding:18px 18px 40px;font-size:13.5px;letter-spacing:-.01em}
.hd{display:grid;grid-template-columns:1fr auto 1fr;align-items:end;padding-bottom:4px;border-bottom:3px double #000;margin-bottom:12px}.co{font-size:14px;font-weight:700}.co i{font-style:normal;font-weight:900;margin-right:4px}h1{font-size:26px;letter-spacing:8px;margin:0;text-align:center}
.no{display:flex;justify-content:flex-end;align-items:center;gap:4px;font-size:16px;font-weight:800}.no small{display:block;font-size:11px;font-weight:400}.qr{width:24mm;height:24mm;flex:none;margin:-2mm 0}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #000;padding:7px 9px;text-align:left;vertical-align:middle}th{font-weight:700;text-align:center;white-space:nowrap}.info{margin-bottom:12px}.info .big{font-size:15px;font-weight:800}.info .note{font-weight:700}
.sum{font-size:13px;font-weight:700;margin:0 0 6px}.items thead th{border-bottom:2px solid #000}.items td b,.q{font-weight:800}.q{white-space:nowrap}small{font-size:11.5px}.c{text-align:center}.foot{position:fixed;left:0;right:0;bottom:0;text-align:center;font-size:13px}
@page{size:A4 portrait;margin:12mm 12mm 16mm;@bottom-center{content:"(주)더클이엔지  ·  " counter(page) " / " counter(pages);font-family:"Malgun Gothic",Arial,sans-serif;font-size:12px;color:#000}}
@media print{body{padding:0}.foot{display:none}tr{break-inside:avoid}thead{display:table-header-group}}
</style></head><body><div class="hd"><span class="co"><i>TK</i>더클이엔지</span><h1>발주서</h1><span class="no">${qrSvg('order',o.id)}<span>${esc(o.order_no)}<small>출력 ${esc(new Date().toLocaleString('ko-KR'))}</small></span></span></div>
<table class="info"><colgroup><col style="width:15%"><col style="width:35%"><col style="width:15%"><col></colgroup><tbody><tr><th>거래처명</th><td class="big">${esc(o.customer)}</td><th>납기일자</th><td class="big">${esc(o.due_date||'미정')}</td></tr><tr><th>프로젝트</th><td colspan="3">${esc(o.project)}</td></tr><tr><th>거래처 담당자</th><td>${esc(o.customer_contact)}</td><th>당사 담당자</th><td>${esc(o.our_contact)}</td></tr><tr><th>현장주소</th><td>${esc(o.site_address)}</td><th>운임부담</th><td>${esc(o.freight_terms)}</td></tr><tr><th>비고</th><td colspan="3">${esc(o.order_remark)}</td></tr><tr><th>특이사항</th><td colspan="3" class="note">${esc(o.special_note).replace(/\n/g,'<br>')}</td></tr></tbody></table>
<p class="sum">품목 ${items.length}개</p><table class="items"><thead><tr>${['No.','품목명','두께','규격','단위','수량','비고'].map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows||'<tr><td colspan="7">품목이 없습니다.</td></tr>'}</tbody></table><div class="foot">(주)더클이엔지</div></body></html>`;
}
/** 인쇄 창을 연다. 창이 막혔으면 false */
export function printOrderSheet(o:PrintOrder,items:PrintItem[]){
 const w=window.open('','_blank');if(!w)return false;
 w.document.open();w.document.write(orderSheetHtml(o,items));w.document.close();w.focus();w.print();return true;
}
