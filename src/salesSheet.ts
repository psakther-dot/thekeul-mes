import {vatOf} from './orderPrices';
import {isShipCode} from './shipCode';

// 판매 넘기기 자료(2026-12-27 사용자 선택 시안 A, docs/mockup/sales-handoff.html)
// 이카운트 판매입력 → [웹자료올리기] 표의 칸 순서 그대로(사용자 캡처 기준 27칸). 네트워크로 보내지 않는다.
export type SaleLine={line_id:string;line_no:number;code:string;item_name:string;spec:string;unit:string;order_qty:number;qty:number;note:string;unit_price:number|null;amount:number|null};
export type Sale={request_id:string;order_id:string;dispatched_at:string|null;method:string;parcel_type:string|null;part:number;parts:number;order_no:string;customer:string;project:string;our_contact:string|null;order_remark:string|null;freight_terms:string|null;site_address:string|null;customer_code:string;project_code:string;ecount_no:string;slip_date:string;slip_no:string;status:null|'exported'|'done';export_count:number;exported_at:string|null;exporter:string;done_at:string|null;doner:string;changed:boolean;snapshot:Record<string,number>|null;lines:SaleLine[]};
// seller = 판매담당자 칸(구매부 담당, 모든 판매에 같은 값). 담당자 칸은 발주서 당사 담당자(2026-12-27 사용자 지정)
export type SalesConfig={start:string;io_type:string;warehouse:string;seller:string};
export const SALES_COLS=['일자','순번','판매No.','주문서No.','프로젝트','거래처코드','거래처명','판매담당자','담당자','출하창고','거래유형','비고','대외비','운임부담여부','통화','환율','현장주소','품목코드','품목명','규격','수량','단가','외화공급가액','공급가액','부가세','적요','생산전표생성'];
const NUM_COLS=new Set([20,21,23,24]);

const p2=(n:number)=>String(n).padStart(2,'0');
export const dayOf=(iso:string|null)=>{if(!iso)return '';const t=new Date(iso);return `${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`;};
// 단가 × 이번 수량. 거래명세서(dispatchPrint lineAmount)와 같은 계산
export function supplyOf(l:SaleLine){
 const amount=Number(l.amount||0),price=Number(l.unit_price||0);if(!amount&&!price)return null;
 return price?Math.round(price*l.qty):l.order_qty>0?Math.round(amount*l.qty/l.order_qty):null;
}
export function saleTotal(s:Sale){let sup=0,vat=0;for(const l of s.lines){const a=supplyOf(l);if(a!=null){sup+=a;vat+=vatOf(a);}}return {sup,vat,sum:sup+vat};}
// block = 이카운트 필수 칸이 비어 못 넘김, warn = 넘길 수는 있지만 확인
export function saleIssues(s:Sale){
 const block:string[]=[],warn:string[]=[];
 const noCode=s.lines.filter(l=>!l.code).length;if(noCode)block.push(`품목코드 없음 ${noCode}`);
 if(!s.customer_code)block.push('거래처코드 없음');
 const noPrice=s.lines.filter(l=>supplyOf(l)==null&&!isShipCode(l.item_name)).length;if(noPrice)warn.push(`단가 없음 ${noPrice}`);
 if(!s.ecount_no)warn.push('주문서No. 없음');
 return {block,warn};
}
const clean=(v:unknown)=>String(v??'').replace(/[\t\r\n]+/g,' ').trim();
// 당사 담당자 칸에 붙어 있는 전화번호는 뺀다
const person=(v:string|null)=>clean(v).replace(/\s*0\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}.*$/,'');
const dec=(n:number)=>String(Math.round(Number(n)*1000)/1000);
// 같은 판매의 품목은 일자·순번이 같다(순번 = 이번에 넘기는 판매의 차례)
export function saleRows(list:Sale[],cfg:SalesConfig):string[][]{
 return list.flatMap((s,i)=>s.lines.map(l=>{const a=supplyOf(l);return [
  dayOf(s.dispatched_at).replace(/-/g,''),String(i+1),'',clean(s.ecount_no),clean(s.project_code),clean(s.customer_code),clean(s.customer),clean(cfg.seller),person(s.our_contact),clean(cfg.warehouse),clean(cfg.io_type),
  clean(s.order_remark),'',clean(s.freight_terms),'','',clean(s.site_address),clean(l.code),clean(l.item_name),clean(l.spec),dec(l.qty),
  l.unit_price?dec(l.unit_price):a==null?'':'0','',a==null?'':String(a),a==null?'':String(vatOf(a)),clean(l.note),''];}));
}
export const toTsv=(rows:string[][])=>rows.map(r=>r.join('\t')).join('\r\n');

// 엑셀(xlsx) 파일: 코드 앞의 0(예: 00332)이 사라지지 않게 글자 칸으로 넣는다. 라이브러리 없이 압축 안 한 zip으로 만든다
const x=(s:string)=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const colName=(i:number)=>(i>=26?String.fromCharCode(64+Math.floor(i/26)):'')+String.fromCharCode(65+i%26);
let table:Uint32Array|null=null;
function crc32(b:Uint8Array){if(!table){table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}}
 let c=0xffffffff;for(const v of b)c=table[(c^v)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(files:[string,string][]){
 const enc=new TextEncoder(),parts:Uint8Array[]=[],dir:Uint8Array[]=[];let at=0,dirSize=0;
 for(const [name,text] of files){const n=enc.encode(name),d=enc.encode(text),crc=crc32(d);
  const head=(central:boolean)=>{const h=new Uint8Array((central?46:30)+n.length),v=new DataView(h.buffer);v.setUint32(0,central?0x02014b50:0x04034b50,true);let o=4;if(central){v.setUint16(o,20,true);o+=2;}
   v.setUint16(o,20,true);v.setUint16(o+2,0x0800,true);v.setUint16(o+4,0,true);v.setUint16(o+6,0,true);v.setUint16(o+8,0x5c21,true);v.setUint32(o+10,crc,true);v.setUint32(o+14,d.length,true);v.setUint32(o+18,d.length,true);v.setUint16(o+22,n.length,true);
   if(central)v.setUint32(42,at,true);h.set(n,central?46:30);return h;};
  const c=head(true),l=head(false);dir.push(c);dirSize+=c.length;parts.push(l,d);at+=l.length+d.length;}
 const e=new Uint8Array(22),v=new DataView(e.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,dirSize,true);v.setUint32(16,at,true);
 return new Blob([...parts,...dir,e] as BlobPart[],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
export function toXlsx(rows:string[][]){
 const cell=(v:string,r:number,c:number)=>!v?'':r>0&&NUM_COLS.has(c)?`<c r="${colName(c)}${r+1}"><v>${v}</v></c>`:`<c r="${colName(c)}${r+1}" s="1" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
 const sheet=[SALES_COLS,...rows].map((r,i)=>`<row r="${i+1}">${r.map((v,c)=>cell(v,i,c)).join('')}</row>`).join('');
 const X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',M='http://schemas.openxmlformats.org/spreadsheetml/2006/main',R='http://schemas.openxmlformats.org/officeDocument/2006/relationships',P='http://schemas.openxmlformats.org/package/2006/';
 return zip([
  ['[Content_Types].xml',`${X}<Types xmlns="${P}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
  ['_rels/.rels',`${X}<Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
  ['xl/workbook.xml',`${X}<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="판매" sheetId="1" r:id="rId1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels',`${X}<Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
  ['xl/styles.xml',`${X}<styleSheet xmlns="${M}"><fonts count="1"><font><sz val="10"/><name val="맑은 고딕"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
  ['xl/worksheets/sheet1.xml',`${X}<worksheet xmlns="${M}"><sheetData>${sheet}</sheetData></worksheet>`]]);
}

// 이카운트 판매 API(SaveSale)로 보낼 내용을 만들기만 한다(모의, 2026-12-27). 네트워크 요청 없음.
// 칸 이름은 이카운트 공식 설명서 기준. 아직 모르는 칸은 짐작해서 채우지 않고 unknown으로 알린다.
export const SALE_API_LABEL:Record<string,string>={UPLOAD_SER_NO:'순번',IO_DATE:'판매일자',CUST:'거래처코드',CUST_DES:'거래처명',EMP_CD:'담당자코드',WH_CD:'출하창고',IO_TYPE:'거래유형',PJT_CD:'프로젝트코드',PROD_CD:'품목코드',PROD_DES:'품목명',SIZE_DES:'규격',QTY:'수량',PRICE:'단가',SUPPLY_AMT:'공급가액',VAT_AMT:'부가세',REMARKS:'적요',REL_DATE:'주문서 일자',REL_NO:'주문서 전표 번호'};
const LIMIT:Record<string,number>={CUST:30,CUST_DES:50,EMP_CD:30,WH_CD:5,IO_TYPE:2,PJT_CD:14,PROD_CD:20,PROD_DES:100,SIZE_DES:100,REMARKS:200};
export function buildSalePayload(s:Sale,cfg:SalesConfig,empCodes:Record<string,string>){
 const errors=[...saleIssues(s).block],unknown:string[]=[];
 const who=person(s.our_contact),emp=empCodes[who]||'';
 if(!s.dispatched_at||!s.lines.length)errors.push('출고완료 상태가 아님');
 if(!clean(cfg.warehouse))errors.push('출하창고 코드 없음(설정)');
 const linked=/^\d{4}-\d{2}-\d{2}$/.test(s.slip_date||'')&&/^[1-9]\d{0,4}$/.test(s.slip_no||'');if(!linked)errors.push('주문서 전표 번호 없음(원래 주문서와 연결 못 함)');
 if(!emp)errors.push(who?`담당자 "${who}"의 이카운트 코드 없음`:'당사 담당자 없음');
 if(s.lines.some(l=>!(l.qty>0)))errors.push('수량이 올바르지 않음');
 if(s.lines.some(l=>supplyOf(l)==null&&!isShipCode(l.item_name)))errors.push('단가 없는 품목이 있음');
 unknown.push(`판매담당자: ${clean(cfg.seller)||'설정 없음'}`);
 for(const [k,v] of [['운임부담여부',s.freight_terms],['현장주소',s.site_address],['비고',s.order_remark]] as const)if(clean(v))unknown.push(`${k}: ${clean(v)}`);
 const rows=s.lines.map(l=>{const a=supplyOf(l);const r:Record<string,string>={
  UPLOAD_SER_NO:'1',IO_DATE:dayOf(s.dispatched_at).replace(/-/g,''),CUST:clean(s.customer_code),CUST_DES:clean(s.customer),EMP_CD:emp,WH_CD:clean(cfg.warehouse),IO_TYPE:clean(cfg.io_type),PJT_CD:clean(s.project_code),
  PROD_CD:clean(l.code),PROD_DES:clean(l.item_name),SIZE_DES:clean(l.spec),QTY:dec(l.qty),PRICE:l.unit_price?dec(l.unit_price):'',SUPPLY_AMT:a==null?'':String(a),VAT_AMT:a==null?'':String(vatOf(a)),REMARKS:clean(l.note),
  // 원래 주문서의 전표 일자·번호(이카운트 답변 2026-12-27: 연결하면 미판매 수량이 줄고 판매 처리됨)
  REL_DATE:linked?s.slip_date.replace(/-/g,''):'',REL_NO:linked?s.slip_no:''};
  for(const k in LIMIT)if(r[k].length>LIMIT[k])errors.push(`${l.item_name}: ${SALE_API_LABEL[k]} ${LIMIT[k]}자 넘음`);
  return r;});
 return {errors:[...new Set(errors)],unknown,payload:{SaleList:rows.map(r=>({BulkDatas:Object.fromEntries(Object.entries(r).filter(([,v])=>v!==''))}))}};
}
