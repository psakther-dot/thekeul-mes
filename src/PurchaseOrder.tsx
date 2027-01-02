import {PhoneFilter,phoneHit,usePhoneQuery} from './phone';
import React,{useEffect,useMemo,useState} from 'react';
import {useBackLayer} from './backNav';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {PurchaseRow} from './Purchase';

// 구매발주서(구매처에 보내기, 2026-12-22 사용자 선택 시안 A: docs/mockup/purchase-order.html)
// 구매 메뉴에서 요청됨 요청을 체크 → 한 창에서 왼쪽 입력(대부분 자동)·오른쪽 문서 미리보기 → 보내기.
// 보내기(사용자 선택 전 기본, 추천안 "지금 바로 되는 방법"): 인쇄·PDF 창을 열어 복합기 팩스로 보내거나 PDF 저장,
// 이메일은 PC 메일 프로그램을 받는 사람·제목·내용이 채워진 채로 연다(PDF는 직접 붙임). MES는 보낸 방법·시각만 기록.
// DB: supabase/migrations/20261222120000_purchase_order.sql
export type Vendor={id:string;cust_cd:string|null;name:string;contact:string;phone:string;fax:string;email:string;memo:string;last_at:string|null;active?:boolean;po_count?:number};
export type Company={ceo?:string;name?:string;biz_no?:string;address?:string;phone?:string;fax?:string;email?:string;person?:string};
export type PoItem={id:string;order_no:string;item_name:string;spec:string;unit:string;qty:number;unit_price:number|null;received_qty:number;status:string};
export type PurchaseOrder={id:string;po_no:string;vendor_id:string|null;vendor_name:string;vendor_contact:string;vendor_fax:string;vendor_email:string;deliver_date:string|null;deliver_place:string;note:string;send_method:'fax'|'email'|'print';send_count:number;sent_at:string;sender:string;created_at:string;items:PoItem[]};
type Method='fax'|'email'|'print';
// 납품 지연(2026-12-23 시안 purchase-more 5번): 납품 요청일이 지났는데 아직 다 안 들어온 구매발주서. 며칠 지났는지 돌려줌(지연 아니면 0)
const todayStr=()=>{const t=new Date();return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;};
export function poLateDays(o:{deliver_date:string|null;items:{status:string}[]}){
 if(!o.deliver_date||!o.items.some(i=>i.status==='ordered'))return 0;
 const d=Math.round((new Date(todayStr()+'T00:00:00').getTime()-new Date(o.deliver_date.slice(0,10)+'T00:00:00').getTime())/86400000);return d>0?d:0;
}
export const METHOD:Record<Method,string>={fax:'📠 팩스',email:'✉ 이메일',print:'🖨 인쇄·PDF'};

const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const won=(n:number)=>Math.round(Number(n||0)).toLocaleString('ko-KR');
const p2=(n:number)=>String(n).padStart(2,'0');
const ymd=(t:Date)=>`${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`;
const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

export async function loadCompany(db:SupabaseClient):Promise<Company>{
 const {data}=await db.from('mes_ui_settings').select('value').eq('key','purchase_company').maybeSingle();
 return (data?.value as Company)||{};
}

type DocLine={item_name:string;spec:string;unit:string;qty:number;unit_price:number|null};
type DocData={po_no:string;date:string;vendor_name:string;vendor_contact:string;vendor_fax:string;vendor_email:string;deliver_date:string;deliver_place:string;note:string;lines:DocLine[]};
// 구매발주서 문서(미리보기·인쇄 같이 씀). 단가를 하나도 안 적으면 금액 칸 없이 수량만
export function poBodyHtml(d:DocData,c:Company){
 const priced=d.lines.some(l=>l.unit_price!=null&&l.unit_price>0);
 const total=d.lines.reduce((t,l)=>t+(l.unit_price||0)*l.qty,0);
 const rows=d.lines.map((l,i)=>`<tr><td class="c">${i+1}</td><td>${esc(l.item_name)}</td><td>${esc(l.spec)}</td><td class="r">${fmt(l.qty)}</td><td class="c">${esc(l.unit)}</td>${priced?`<td class="r">${l.unit_price!=null?won(l.unit_price):''}</td><td class="r">${l.unit_price!=null?won(l.unit_price*l.qty):''}</td>`:''}<td></td></tr>`).join('');
 const blank=Array.from({length:Math.max(0,5-d.lines.length)},()=>`<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td>${priced?'<td></td><td></td>':''}<td></td></tr>`).join('');
 const sameUnit=d.lines.length>0&&d.lines.every(l=>l.unit===d.lines[0].unit);
 return `<div class="po"><h1>구 매 발 주 서</h1>
<div class="meta"><table class="box"><tr><th>수 신</th><td><b>${esc(d.vendor_name)}</b> 귀하</td></tr><tr><th>담 당</th><td>${esc(d.vendor_contact)}</td></tr><tr><th>팩 스</th><td>${esc(d.vendor_fax)}</td></tr><tr><th>이메일</th><td>${esc(d.vendor_email)}</td></tr></table>
<table class="box"><tr><th>발주번호</th><td>${esc(d.po_no)}</td></tr><tr><th>발주일자</th><td>${esc(d.date)}</td></tr><tr><th>납품요청</th><td>${esc(d.deliver_date)}</td></tr><tr><th>납품장소</th><td>${esc(d.deliver_place)}</td></tr></table></div>
<p class="lead">아래와 같이 발주하오니 납기 내 납품 부탁드립니다.</p>
<table class="items"><thead><tr><th>No</th><th>품목명</th><th>규격</th><th>수량</th><th>단위</th>${priced?'<th>단가</th><th>금액</th>':''}<th>비고</th></tr></thead><tbody>${rows}${blank}
<tr class="tot"><td colspan="3" class="c">합 계</td><td class="r">${sameUnit?fmt(d.lines.reduce((t,l)=>t+l.qty,0)):''}</td><td class="c">${sameUnit?esc(d.lines[0].unit):''}</td>${priced?`<td></td><td class="r">${won(total)}</td>`:''}<td></td></tr></tbody></table>
${d.note?`<div class="note"><b>전달 사항</b><br>${esc(d.note).replace(/\n/g,'<br>')}</div>`:''}
<div class="from"><b>${esc(c.name||'(회사 정보를 입력하세요)')}</b>${c.address?`<br>${esc(c.address)}`:''}<br>${[c.person&&`담당 ${esc(c.person)}`,c.phone&&`☎ ${esc(c.phone)}`,c.fax&&`팩스 ${esc(c.fax)}`,c.email&&esc(c.email)].filter(Boolean).join(' · ')}</div></div>`;
}
export const PO_CSS=`.po{font-family:"Malgun Gothic","Noto Sans KR",sans-serif;color:#111;font-size:12px;letter-spacing:0}
.po h1{text-align:center;font-size:24px;letter-spacing:14px;margin:0 0 16px}
.po .meta{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}
.po table{border-collapse:collapse;width:100%}
.po .box th,.po .box td{border:1px solid #888;padding:4px 6px;text-align:left;font-size:11.5px}
.po .box th{width:70px;background:#f2f2f2;white-space:nowrap}
.po .lead{margin:6px 0 8px;font-size:11.5px}
.po .items th,.po .items td{border:1px solid #888;padding:4px 6px;font-size:11.5px}
.po .items th{background:#f2f2f2;text-align:center}
.po .c{text-align:center}.po .r{text-align:right}
.po .tot td{font-weight:700;background:#fafafa}
.po .note{margin-top:10px;border:1px solid #bbb;padding:6px 8px;font-size:11.5px;line-height:1.6}
.po .from{margin-top:18px;text-align:right;line-height:1.7;font-size:11.5px}`;

// 인쇄 창: 누르는 순간 창을 먼저 열어 두고(팝업 차단 피함) 문서를 넣은 뒤 인쇄 대화상자
export function openPrintWindow(){return window.open('','_blank','width=860,height=1000');}
export function writePrint(w:Window|null,title:string,body:string){
 if(!w)return false;
 w.document.open();
 w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4;margin:16mm}body{margin:0;padding:24px}@media print{body{padding:0}.noprint{display:none}}${PO_CSS}.noprint{margin-bottom:14px;padding:10px 12px;background:#eef4ff;border-radius:8px;font:13px "Malgun Gothic",sans-serif}</style></head><body><div class="noprint"><b>팩스로 보내기(PC 팩스, 종이 없이)</b>: 인쇄 창의 프린터(대상)에서 이름에 <b>Fax</b>가 들어간 회사 복합기 팩스를 고르기 → [인쇄] → 뜨는 팩스 창에 받는 팩스 번호 입력 → [보내기]. 팩스 프린터가 목록에 없으면 인쇄해서 복합기에서 팩스로 보내세요.<br>이메일에 붙일 PDF는 프린터에서 <b>"PDF로 저장"</b>을 고르세요.</div>${body}<script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
 w.document.close();
 return true;
}
export function mailtoLink(to:string,subject:string,body:string){return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;}
export function mailBody(d:DocData,c:Company){
 return `${d.vendor_name} ${d.vendor_contact?d.vendor_contact+'님':'담당자님'} 안녕하세요.\n${c.name||''} 구매발주서(${d.po_no})를 보내드립니다.\n\n`+d.lines.map((l,i)=>`${i+1}. ${l.item_name} ${l.spec} - ${fmt(l.qty)} ${l.unit}`).join('\n')+`\n\n납품 요청일: ${d.deliver_date||'-'}\n납품 장소: ${d.deliver_place||'-'}\n${d.note?`\n${d.note}\n`:''}\n※ 구매발주서 PDF를 첨부합니다.\n\n${[c.name,c.person,c.phone].filter(Boolean).join(' / ')}`;
}

// 구매처 입력 칸(새로 만들기·고치기). 이름은 이카운트 거래처 목록에서 골라 넣을 수 있음
function VendorForm({db,initial,onSaved,onCancel}:{db:SupabaseClient;initial?:Vendor|null;onSaved:(id:string)=>void;onCancel:()=>void}){
 const[v,setV]=useState({cust_cd:initial?.cust_cd||'',name:initial?.name||'',contact:initial?.contact||'',phone:initial?.phone||'',fax:initial?.fax||'',email:initial?.email||'',memo:initial?.memo||''});
 const[opts,setOpts]=useState<{cust_cd:string;cust_name:string}[]>([]);const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 useEffect(()=>{const t=v.name.trim();if(t.length<1){setOpts([]);return;}let live=true;const h=setTimeout(()=>{void db.from('ecount_customers').select('cust_cd,cust_name').eq('is_active',true).ilike('cust_name','%'+t.replace(/[%_]/g,'')+'%').limit(20).then(({data})=>{if(live)setOpts((data as {cust_cd:string;cust_name:string}[])||[]);});},200);return()=>{live=false;clearTimeout(h);};},[db,v.name]);
 async function save(){if(!v.name.trim()){setErr('구매처 이름을 입력하세요.');return;}setBusy(true);setErr('');
  const {data,error}=await db.rpc('save_mes_purchase_vendor',{p:{...v,id:initial?.id||null}});setBusy(false);
  if(error){setErr(error.message);return;}onSaved(String(data));}
 const set=(k:keyof typeof v)=>(e:React.ChangeEvent<HTMLInputElement>)=>{const val=e.target.value;setV(p=>{const n={...p,[k]:val};if(k==='name'){const hit=opts.find(o=>o.cust_name===val);n.cust_cd=hit?hit.cust_cd:p.cust_cd&&opts.some(o=>o.cust_cd===p.cust_cd&&o.cust_name===val)?p.cust_cd:'';}return n;});};
 return <div className="po-vform">
  <div className="po-f"><label>구매처 이름 <small>이카운트 거래처에서 고르면 코드도 같이 저장</small></label><input list="po-ecount-cust" value={v.name} onChange={set('name')} placeholder="예) 가나볼트상사" autoFocus/>
   <datalist id="po-ecount-cust">{opts.map(o=><option key={o.cust_cd} value={o.cust_name}>{o.cust_cd}</option>)}</datalist>{v.cust_cd&&<small className="sk-sub">이카운트 거래처 {v.cust_cd}</small>}</div>
  <div className="po-row"><div className="po-f"><label>담당자</label><input value={v.contact} onChange={set('contact')}/></div><div className="po-f"><label>전화</label><input value={v.phone} onChange={set('phone')}/></div></div>
  <div className="po-row"><div className="po-f"><label>팩스</label><input value={v.fax} onChange={set('fax')} placeholder="02-000-0000"/></div><div className="po-f"><label>이메일</label><input type="email" value={v.email} onChange={set('email')} placeholder="order@example.com"/></div></div>
  <div className="po-f"><label>메모</label><input value={v.memo} onChange={set('memo')} placeholder="예) 볼트·너트 주로, 오전 배송"/></div>
  {err&&<p className="sk-warn">{err}</p>}
  <div className="po-row" style={{justifyContent:'flex-end'}}><button type="button" className="sk-btn sm" onClick={onCancel} disabled={busy}>취소</button><button type="button" className="sk-btn sm pri" onClick={()=>void save()} disabled={busy}>{busy?'저장 중…':'구매처 저장'}</button></div>
 </div>;
}

// 구매발주서 작성 창(시안 A: 왼쪽 입력, 오른쪽 문서 미리보기)
// 지난번 단가(2026-12-23 시안 purchase-more 4번): 같은 품목(코드, 없으면 품목명·규격·단위)을 구매발주서로 산 가장 최근 단가
export const priceKey=(r:{item_code:string|null;item_name:string;spec:string;unit:string})=>{const c=String(r.item_code||'').trim().toUpperCase();return c&&c!=='00073'?'c:'+c+'|'+String(r.unit||'').trim().toUpperCase():'n:'+[r.item_name,r.spec,r.unit].map(v=>String(v||'').trim().replace(/\s+/g,' ').toLowerCase()).join('|');};
export function lastPriceOf(all:PurchaseRow[],r:PurchaseRow){
 const k=priceKey(r);return all.filter(x=>x.id!==r.id&&x.po_id&&x.unit_price!=null&&x.status!=='cancelled'&&priceKey(x)===k).sort((a,b)=>String(b.ordered_at||'').localeCompare(String(a.ordered_at||'')))[0];
}
const sameName=(a:string,b:string)=>a.replace(/\s/g,'').toLowerCase()===b.replace(/\s/g,'').toLowerCase();
const vlistHas=(l:Vendor[],n:string)=>l.some(x=>sameName(x.name,n));
export function PurchaseOrderDialog({db,picked,vendors,company,onVendorsChanged,onClose,onDone,all=[]}:{db:SupabaseClient;picked:PurchaseRow[];vendors:Vendor[];company:Company;onVendorsChanged:()=>Promise<Vendor[]>;onClose:()=>void;onDone:(msg:string)=>void;all?:PurchaseRow[]}){
 // 제작외주는 요청 때 적은 맡길 업체를 구매처로 먼저 고른다
 const makers=[...new Set(picked.map(r=>r.make_vendor).filter(Boolean))];const missMaker=makers.filter(n=>!vlistHas(vendors,n));
 const guess=useMemo(()=>{const mv=vendors.find(x=>x.active!==false&&picked.some(r=>r.make_vendor&&sameName(r.make_vendor,x.name)));if(mv)return mv.id;if(picked.some(r=>r.make_vendor))return '';/* 맡길 업체가 구매처에 없으면 다른 곳을 미리 고르지 않음 */const c=new Map<string,number>();for(const r of picked)if(r.last_vendor_id)c.set(r.last_vendor_id,(c.get(r.last_vendor_id)||0)+1);return [...c.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||'';},[picked,vendors]);
 const[vendorId,setVendorId]=useState(guess&&vendors.some(v=>v.id===guess)?guess:'');
 const[vlist,setVlist]=useState(vendors);
 const[edit,setEdit]=useState<null|'new'|'edit'>(vendors.length?null:'new');
 const needs=picked.map(r=>r.need_date).filter(Boolean).sort() as string[];
 const[deliver,setDeliver]=useState(needs[0]||'');
 const sites=[...new Set(picked.map(r=>r.site_address).filter(Boolean))] as string[];
 const[placeKind,setPlaceKind]=useState<'factory'|'site'|'etc'>('factory');const[placeEtc,setPlaceEtc]=useState('');
 const place=placeKind==='factory'?'당사 공장'+(company.address?` (${company.address})`:''):placeKind==='site'?`현장 직송 · ${sites[0]||''}`:placeEtc;
 const[lines,setLines]=useState(()=>Object.fromEntries(picked.map(r=>[r.id,{qty:String(r.qty),price:r.unit_price!=null?String(r.unit_price):''}])) as Record<string,{qty:string;price:string}>);
 const[note,setNote]=useState(()=>[...new Set(picked.map(r=>r.memo).filter(Boolean))].join('\n'));
 const v=vlist.find(x=>x.id===vendorId);
 const[method,setMethod]=useState<Method>('fax');
 useEffect(()=>{if(!v)return;setMethod(m=>m==='fax'&&!v.fax&&v.email?'email':m==='email'&&!v.email&&v.fax?'fax':m);},[vendorId]);// eslint-disable-line react-hooks/exhaustive-deps
 const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 useBackLayer(true,()=>{if(busy)return;if(edit&&vlist.length)setEdit(null);else onClose();});
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy&&!edit)onClose();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[busy,edit,onClose]);
 const doc=(po_no:string):DocData=>({po_no,date:ymd(new Date()),vendor_name:v?.name||'(구매처를 고르세요)',vendor_contact:v?.contact||'',vendor_fax:v?.fax||'',vendor_email:v?.email||'',deliver_date:deliver,deliver_place:place,note:note.trim(),
  lines:picked.map(r=>({item_name:r.item_name,spec:r.spec,unit:r.unit,qty:Number(lines[r.id].qty)||0,unit_price:lines[r.id].price.trim()===''?null:Number(lines[r.id].price)}))});
 const bad=picked.filter(r=>!(Number(lines[r.id].qty)>0)||(lines[r.id].price.trim()!==''&&!(Number(lines[r.id].price)>=0)));
 async function send(){
  if(!v){setErr('구매처를 고르세요.');return;}
  if(bad.length){setErr(`${bad.map(r=>r.item_name).join(', ')}: 수량·단가를 확인하세요.`);return;}
  if(method==='fax'&&!v.fax&&!window.confirm('이 구매처에 팩스 번호가 없습니다. 그래도 인쇄 창을 열까요?'))return;
  if(method==='email'&&!v.email){setErr('이 구매처에 이메일이 없습니다. 구매처 "고치기"에서 이메일을 넣거나 다른 방법을 고르세요.');return;}
  const w=openPrintWindow();// 누르는 순간 열어야 팝업이 막히지 않음
  setBusy(true);setErr('');
  const {data,error}=await db.rpc('create_mes_purchase_order',{p_vendor_id:v.id,p_lines:picked.map(r=>({id:r.id,qty:Number(lines[r.id].qty),unit_price:lines[r.id].price.trim()===''?null:Number(lines[r.id].price)})),p_deliver_date:deliver||null,p_deliver_place:place,p_note:note.trim(),p_method:method});
  setBusy(false);
  if(error){w?.close();setErr('구매발주서 저장 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매발주서 DB가 아직 적용되지 않았을 수 있습니다)':''));return;}
  const po_no=String((data as {po_no?:string})?.po_no||'');const d=doc(po_no);
  const opened=writePrint(w,`구매발주서 ${po_no} ${v.name}`,poBodyHtml(d,company));
  if(method==='email')window.location.href=mailtoLink(v.email,`[구매발주서] ${po_no} ${company.name||''}`.trim(),mailBody(d,company));
  onDone(`구매발주서 ${po_no}(${v.name}, ${picked.length}품목)를 만들고 "주문함"으로 바꿨습니다.`+(method==='email'?' 메일 프로그램에 인쇄 창에서 저장한 PDF를 붙여 보내세요.':method==='fax'?' 인쇄 창에서 팩스로 보내세요.':'')+(opened?'':' (팝업이 막혀 인쇄 창이 안 열렸습니다. 발주서 탭에서 [인쇄·PDF]를 누르세요.)'));
 }
 return <div className="sk-ov" role="presentation" onClick={()=>!busy&&!edit&&onClose()}><div className="sk-pop po-pop" role="dialog" aria-modal="true" aria-label="구매발주서 작성" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>📄 구매발주서</h3><span className="sk-sub">요청 {picked.length}건 · 번호는 보낼 때 정해집니다</span><button type="button" className="sk-x" aria-label="닫기" onClick={onClose} disabled={busy}>✕</button></div>
  <div className="po-split">
   <div className="po-left">
    <div className="po-f"><label>구매처</label>
     {edit?<VendorForm db={db} initial={edit==='edit'?v:null} onCancel={()=>setEdit(null)} onSaved={async id=>{const l=await onVendorsChanged();setVlist(l);setVendorId(id);setEdit(null);}}/>
     :<><select value={vendorId} onChange={e=>{if(e.target.value==='__new'){setEdit('new');return;}setVendorId(e.target.value);}}>
       <option value="">구매처 고르기…</option>{vlist.filter(x=>x.active!==false||x.id===vendorId).map(x=><option key={x.id} value={x.id}>{x.name}{makers.some(n=>sameName(n,x.name))?' (맡길 업체)':x.id===guess?' (최근에 산 곳)':''}</option>)}<option value="__new">+ 새 구매처 등록</option></select>
      {v&&<div className="po-vcard"><button type="button" className="po-link" onClick={()=>setEdit('edit')}>고치기</button><b>{v.name}</b>{v.cust_cd&&<small className="sk-sub"> (이카운트 {v.cust_cd})</small>}<br/>{[v.contact&&`담당 ${v.contact}`,v.phone&&`☎ ${v.phone}`].filter(Boolean).join(' · ')||<small className="sk-sub">담당자·전화 없음</small>}<br/>{v.fax?`📠 ${v.fax}`:<small className="sk-sub">팩스 없음</small>} · {v.email?`✉ ${v.email}`:<small className="sk-sub">이메일 없음</small>}</div>}</>}
    </div>
    {missMaker.length>0&&<small className="sk-sub">요청에 적힌 맡길 업체 "{missMaker.join(', ')}"은(는) 구매처에 없습니다. "+ 새 구매처 등록"으로 넣을 수 있어요.</small>}
    <div className="po-row"><div className="po-f"><label>납품 요청일</label><input type="date" value={deliver} onChange={e=>setDeliver(e.target.value)}/></div>
     <div className="po-f"><label>납품 장소</label><select value={placeKind} onChange={e=>setPlaceKind(e.target.value as 'factory'|'site'|'etc')}><option value="factory">당사 공장</option>{sites.length>0&&<option value="site">현장 직송</option>}<option value="etc">직접 입력</option></select></div></div>
    {placeKind==='site'&&<small className="sk-sub">{sites[0]}{sites.length>1?` 외 ${sites.length-1}곳(여러 현장이면 직접 입력 추천)`:''}</small>}
    {placeKind==='etc'&&<div className="po-f"><input value={placeEtc} onChange={e=>setPlaceEtc(e.target.value)} placeholder="납품 장소"/></div>}
    <div className="po-f"><label>품목 <small>요청에서 자동 · 수량·단가 고칠 수 있음(단가는 비워도 됨)</small></label>
     <div className="sk-table"><table><thead><tr><th>품목</th><th className="num">수량</th><th className="num">단가</th></tr></thead><tbody>{picked.map(r=><tr key={r.id}>
      <td><b>{r.item_name}</b> <small className="sk-sub">{r.spec}</small><small className="sk-sub" style={{display:'block'}}>{r.order_no||'재고 보충'}{r.need_date?` · 필요 ${r.need_date.slice(5)}`:''}</small></td>
      <td className="num"><input className="pr-in po-in" type="number" min="0" step="any" value={lines[r.id].qty} onChange={e=>setLines(p=>({...p,[r.id]:{...p[r.id],qty:e.target.value}}))}/> <small>{r.unit}</small></td>
      <td className="num"><input className="pr-in po-in" type="number" min="0" step="any" placeholder="선택" value={lines[r.id].price} onChange={e=>setLines(p=>({...p,[r.id]:{...p[r.id],price:e.target.value}}))}/>{(()=>{const lp=lastPriceOf(all,r);if(!lp)return null;const cur=lines[r.id].price.trim()===''?null:Number(lines[r.id].price);const pct=cur!=null&&lp.unit_price?Math.round((cur-lp.unit_price)/lp.unit_price*100):0;
       return <small className={'po-lastp'+(pct>0?' is-up':pct<0?' is-down':'')} title={`${lp.po_no||''} ${lp.vendor_name||''} ${(lp.ordered_at||'').slice(0,10)}`}>지난번 {won(lp.unit_price!)}원{lp.vendor_name?` (${lp.vendor_name})`:''}{pct?` · ${pct>0?'▲':'▼'}${Math.abs(pct)}%`:''}{cur==null&&<button type="button" className="po-link" onClick={()=>setLines(p=>({...p,[r.id]:{...p[r.id],price:String(lp.unit_price)}}))}>넣기</button>}</small>;})()}</td></tr>)}</tbody></table></div></div>
    <div className="po-f"><label>전달 사항</label><textarea className="pr-memo-in" maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} placeholder="예) 아연도금 제품으로, 도착 전 연락 바랍니다."/></div>
    <div className="po-f"><label>보내는 방법</label><div className="po-send">{(['fax','email','print'] as Method[]).map(m=><label key={m} className={method===m?'on':''}><input type="radio" name="po-method" checked={method===m} onChange={()=>setMethod(m)}/><span><b>{METHOD[m]}</b><small>{m==='fax'?(v?.fax||'팩스 번호 없음'):m==='email'?(v?.email||'이메일 없음'):'직접 보내기'}</small></span></label>)}</div>
     <small className="sk-sub">{method==='fax'?`인쇄 창이 열리면 프린터에서 이름에 Fax가 들어간 복합기 팩스를 고르고 [인쇄] → 팩스 번호 ${v?.fax||''} 입력 → 보내기(종이 없이 PC 팩스). 없으면 인쇄해서 복합기로 팩스.`:method==='email'?'인쇄 창에서 "PDF로 저장" → 함께 열리는 메일 프로그램에 PDF를 붙여 보내세요.':'인쇄하거나 PDF로 저장합니다.'}</small></div>
    {!company.name&&<p className="sk-warn" style={{fontWeight:500}}>문서 아래 우리 회사 정보가 비어 있습니다. 구매 메뉴 "발주서" 탭의 [회사 정보]에서 한 번 입력하세요.</p>}
    {err&&<p className="sk-warn" role="alert">{err}</p>}
   </div>
   <div className="po-right"><style>{PO_CSS}</style><div className="po-paper" dangerouslySetInnerHTML={{__html:poBodyHtml(doc('PO-(보낼 때 정해짐)'),company)}}/></div>
  </div>
  <div className="sk-pop-f"><small className="sk-sub">보내면 고른 요청 {picked.length}건이 "주문함"으로 바뀌고, 보낸 방법·시각·문서가 발주서 탭에 남습니다.</small><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>취소</button><button type="button" className="sk-btn pr-org" disabled={busy||!v||!!edit} onClick={()=>void send()}>{busy?'저장 중…':method==='fax'?'📠 팩스로 보내기':method==='email'?'✉ 이메일로 보내기':'🖨 인쇄·PDF로 보내기'}</button></div>
 </div></div>;
}

// 회사 정보(문서 아래)
function CompanyForm({db,initial,onSaved,onCancel}:{db:SupabaseClient;initial:Company;onSaved:(c:Company)=>void;onCancel:()=>void}){
 const[c,setC]=useState<Company>(initial);const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 useBackLayer(true,()=>{if(!busy)onCancel();});
 const[seal,setSeal]=useState<string|null>(null);const[sealNew,setSealNew]=useState(false);/* null = 아직 불러오는 중 */
 useEffect(()=>{let live=true;void loadSeal(db).then(s=>{if(live)setSeal(p=>p??s);});return()=>{live=false;};},[db]);
 const f=(k:keyof Company,label:string,ph?:string)=><div className="po-f"><label>{label}</label><input value={c[k]||''} placeholder={ph} onChange={e=>setC(p=>({...p,[k]:e.target.value}))}/></div>;
 async function save(){setBusy(true);setErr('');const {error}=await db.rpc('save_mes_purchase_company',{p:c});let bad=error?.message||'';if(!bad&&sealNew){const r=await db.rpc('save_mes_company_seal',{p_image:seal||null});if(r.error)bad='도장 저장 실패: '+r.error.message;}setBusy(false);if(bad){setErr(bad);return;}onSaved(c);}
 return <div className="sk-ov" role="presentation" onClick={()=>!busy&&onCancel()}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="회사 정보" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>회사 정보</h3><span className="sk-sub">구매발주서·거래명세서에 찍히는 우리 회사 정보</span><button type="button" className="sk-x" onClick={onCancel} aria-label="닫기">✕</button></div>
  <div className="sk-pop-b"><div className="po-row">{f('name','상호')}{f('biz_no','사업자번호')}</div>{f('ceo','대표자 성명')}{f('address','주소')}<div className="po-row">{f('phone','전화')}{f('fax','팩스')}</div><div className="po-row">{f('person','구매 담당')}{f('email','이메일')}</div><div className="po-f"><label>도장 (거래명세서에 찍힘)</label><div className="po-seal">{seal?<img src={seal} alt="도장"/>:<small className="sk-sub">{seal==null?'불러오는 중…':'없음'}</small>}<label className="sk-btn sm">그림 고르기<input type="file" accept="image/*" hidden disabled={busy} onChange={e=>{const x=e.target.files?.[0];e.target.value='';if(x)void shrinkImage(x).then(s=>{setSeal(s);setSealNew(true);setErr('');},er=>setErr((er as Error).message));}}/></label>{seal&&<button type="button" className="sk-btn sm" disabled={busy} onClick={()=>{setSeal('');setSealNew(true);}}>지우기</button>}</div></div>{err&&<p className="sk-warn">{err}</p>}</div>
  <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onCancel} disabled={busy}>취소</button><button type="button" className="sk-btn pri" onClick={()=>void save()} disabled={busy}>{busy?'저장 중…':'저장'}</button></div>
 </div></div>;
}

// 도장 그림(2027-01-02 사용자 요청, 20270102090000_company_seal): 거래명세서 공급자 칸에 찍힘. 작은 PNG로 줄여 저장
export async function loadSeal(db:SupabaseClient):Promise<string>{const {data}=await db.rpc('get_mes_company_seal');return typeof data==='string'?data:'';}
async function shrinkImage(f:File){
 const url=URL.createObjectURL(f);
 try{const im=new Image();await new Promise<void>((ok,no)=>{im.onload=()=>ok();im.onerror=()=>no(new Error('그림 파일을 열 수 없습니다.'));im.src=url;});
  const r=Math.min(1,320/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(im.width*r));c.height=Math.max(1,Math.round(im.height*r));c.getContext('2d')!.drawImage(im,0,0,c.width,c.height);return c.toDataURL('image/png');
 }finally{URL.revokeObjectURL(url);}
}
// 발주서 탭: 보낸 구매발주서 기록, 다시 보내기, 회사 정보
// 구매발주서 목록 불러오기(목록 탭·상세 팝업 같이 씀)
export async function fetchPurchaseOrders(db:SupabaseClient):Promise<{list:PurchaseOrder[];error?:string}>{
 const {data,error}=await db.rpc('list_mes_purchase_orders');
 return {list:((data as PurchaseOrder[])||[]).map(o=>({...o,items:(o.items||[]).map(i=>({...i,qty:Number(i.qty),received_qty:Number(i.received_qty),unit_price:i.unit_price==null?null:Number(i.unit_price)}))})),error:error?.message};
}
const poDoc=(o:PurchaseOrder):DocData=>({po_no:o.po_no,date:ymd(new Date(o.created_at)),vendor_name:o.vendor_name,vendor_contact:o.vendor_contact,vendor_fax:o.vendor_fax,vendor_email:o.vendor_email,deliver_date:o.deliver_date||'',deliver_place:o.deliver_place,note:o.note,lines:o.items.map(i=>({item_name:i.item_name,spec:i.spec,unit:i.unit,qty:i.qty,unit_price:i.unit_price}))});
// 다시 보내기: 인쇄 창(팩스·PDF) / 메일 프로그램 + 보낸 기록(관리자·생산관리만). 결과 안내 글을 돌려준다
async function resendPo(db:SupabaseClient,o:PurchaseOrder,m:Method,company:Company,canManage:boolean):Promise<string>{
 if(m==='email'&&!o.vendor_email)return '이 발주서의 구매처에 이메일이 없습니다.';
 const w=openPrintWindow();writePrint(w,`구매발주서 ${o.po_no} ${o.vendor_name}`,poBodyHtml(poDoc(o),company));
 if(m==='email')window.location.href=mailtoLink(o.vendor_email,`[구매발주서] ${o.po_no} ${company.name||''}`.trim(),mailBody(poDoc(o),company));
 if(!canManage)return '';const {error}=await db.rpc('resend_mes_purchase_order',{p_id:o.id,p_method:m});
 return error?'기록 실패: '+error.message:`${o.po_no} ${METHOD[m]}로 다시 보냄을 기록했습니다.`;
}
const poState=(o:PurchaseOrder)=>{const n=o.items.length,inn=o.items.filter(i=>i.status==='received').length,part=o.items.some(i=>i.received_qty>0);
 return !n?<span className="pr-st cancelled">요청 없음</span>:inn===n?<span className="pr-st received">입고 끝</span>:part||inn?<span className="pr-st ordered">일부 입고 {inn}/{n}</span>:<span className="pr-st ordered">입고 기다림</span>;};
const when=(t:string)=>new Date(t).toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});

export function PurchaseOrderList({db,canManage,company,setCompany,refreshKey,onMsg,onOpenPo,start}:{db:SupabaseClient;canManage:boolean;company:Company;setCompany:(c:Company)=>void;refreshKey:unknown;onMsg:(m:string)=>void;onOpenPo?:(id:string)=>void;start?:string}){
 // 2026-12-23 사용자 선택 시안 A(docs/mockup/purchase-unify.html): 발주서 조회 틀 — 기간검색(보낸 날)+검색칸, 상태 알약, 조회 결과 N건, 같은 표 모양
 const[list,setList]=useState<PurchaseOrder[]>([]);const[loading,setLoading]=useState(true);const[busy,setBusy]=useState(false);const[editCo,setEditCo]=useState(false);
 const[qNo,setQNo]=useState('');const[qVendor,setQVendor]=useState('');const[qItem,setQItem]=useState('');const[from,setFrom]=useState('');const[to,setTo]=useState('');const[periodOpen,setPeriodOpen]=useState(false);
 type Tab='all'|'wait'|'late'|'part'|'done'|'none';const[tab,setTab]=useState<Tab>(start==='late'?'late':'all');
 async function load(){setLoading(true);const r=await fetchPurchaseOrders(db);if(r.error)onMsg('발주서 목록을 불러오지 못했습니다: '+r.error);setList(r.list);setLoading(false);}
 useEffect(()=>{void load();},[db,refreshKey]);// eslint-disable-line react-hooks/exhaustive-deps
 const has=(v:unknown[],q:string)=>!q.trim()||v.join(' ').toLowerCase().includes(q.trim().toLowerCase());
 const kind=(o:PurchaseOrder):Tab=>{const n=o.items.length,inn=o.items.filter(i=>i.status==='received').length;return !n?'none':inn===n?'done':inn||o.items.some(i=>i.received_qty>0)?'part':'wait';};
 const pq=usePhoneQuery();
 const searched=list.filter(o=>phoneHit(pq,[o.po_no,o.vendor_name,o.vendor_contact,...o.items.map(i=>i.item_name+' '+i.spec+' '+i.order_no)])&&has([o.po_no],qNo)&&has([o.vendor_name,o.vendor_contact],qVendor)&&has(o.items.map(i=>i.item_name+' '+i.spec+' '+i.order_no),qItem)&&(!from||String(o.sent_at).slice(0,10)>=from)&&(!to||String(o.sent_at).slice(0,10)<=to));
 const inTab=(o:PurchaseOrder,k:Tab)=>k==='all'||(k==='late'?poLateDays(o)>0:kind(o)===k);
 const rows=searched.filter(o=>inTab(o,tab));
 const TABS:[Tab,string][]=[['all','전체'],['wait','입고 기다림'],['late','납품 지연'],['part','일부 입고'],['done','입고 끝'],['none','요청 없음']];
 async function resend(o:PurchaseOrder,m:Method){setBusy(true);const msg=await resendPo(db,o,m,company,canManage);setBusy(false);if(msg)onMsg(msg);void load();}
 const state=poState;
 return <>
  <PhoneFilter cls="order-lookup mes-lookup-section sk pr pr-lookup" active={!!(from||to)} reset={()=>{setFrom('');setTo('');}}><div className="mes-lookup-tools mes-lookup-multifilter pr-po-filters">
   <div className="mes-lookup-period-filter">
    <span className="mes-lookup-period-label">기간검색</span>
    <div className="mes-lookup-period-anchor">
     <button type="button" className={'mes-lookup-period-trigger'+(periodOpen?' is-open':'')} aria-label="보낸 날 기간검색 달력 열기" aria-expanded={periodOpen} onClick={()=>setPeriodOpen(v=>!v)}><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg></button>
     {(from||to)&&<span className="mes-lookup-period-value">{from||'전체'} ~ {to||'전체'}</span>}
     {periodOpen&&<div className="mes-lookup-period-popover">
      <div className="mes-lookup-period-popover-title">보낸 날 기간 선택</div>
      <label>시작일<input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label>
      <label>종료일<input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
      <div className="mes-lookup-period-actions"><button type="button" className="secondary" onClick={()=>{setFrom('');setTo('');}}>기간 지우기</button><button type="button" onClick={()=>setPeriodOpen(false)}>확인</button></div>
     </div>}
    </div>
   </div>
   <input aria-label="발주서 번호 검색" placeholder="발주서 번호 검색" value={qNo} onChange={e=>setQNo(e.target.value)}/>
   <input aria-label="구매처 검색" placeholder="구매처 검색" value={qVendor} onChange={e=>setQVendor(e.target.value)}/>
   <input aria-label="품목 검색" placeholder="품목·발주번호 검색" value={qItem} onChange={e=>setQItem(e.target.value)}/>
   <span>전체 {list.length.toLocaleString()}건</span>
  </div></PhoneFilter>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="입고 상태">{TABS.map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(tab===k?' active':'')+(k==='late'?' pr-late-pill':'')} aria-pressed={tab===k} onClick={()=>setTab(k)}>{t} <span className="shipment-pill-count">{searched.filter(o=>inTab(o,k)).length}</span></button>)}</div>
   {canManage&&<div className="shipment-bulk"><button type="button" className="shipment-status-pill shipment-bulk-pill pr-co-pill" onClick={()=>setEditCo(true)}>회사 정보{company.name?'':' (비어 있음)'}</button></div>}
  </div>
  <div className="mes-lookup-result">조회 결과 <strong>{rows.length.toLocaleString()}</strong>건 <span>· 보낸 날 최신순</span></div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table pr-po-table" aria-label="구매발주서 목록"><colgroup>{['48px','11%','11%','14%','','7%','7%','9%','9%','156px'].map((w,i)=><col key={i} style={w?{width:w}:undefined}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">No</th><th>발주서 번호</th><th>보낸 날</th><th>구매처</th><th>품목</th><th className="mes-lookup-num">금액</th><th>납품 요청</th><th>보낸 방법</th><th>상태</th><th>다시 보내기</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={10} className="mes-lookup-empty">불러오는 중…</td></tr>:!rows.length?<tr><td colSpan={10} className="mes-lookup-empty">{list.length?'조건에 맞는 발주서가 없습니다.':'아직 보낸 구매발주서가 없습니다. "구매요청" 탭에서 요청됨 요청을 고르고 [구매발주서 만들기]를 누르세요.'}</td></tr>:rows.map((o,n)=>{const amt=o.items.reduce((t,i)=>t+(i.unit_price||0)*i.qty,0);return <tr key={o.id} className="mes-lookup-row">
    <td className="pr-no">{n+1}</td>
    <td>{onOpenPo?<button type="button" className="pr-po" title="구매발주서 상세 열기" onClick={()=>onOpenPo(o.id)}>{o.po_no}</button>:<b>{o.po_no}</b>}</td><td>{when(o.sent_at)}{o.sender&&<small className="pr-sub">{o.sender}</small>}</td>
    <td className="mes-lookup-customer">{o.vendor_name}<small className="pr-sub">{o.vendor_fax&&`📠 ${o.vendor_fax}`} {o.vendor_email&&`✉ ${o.vendor_email}`}</small></td>
    <td title={o.items.map(i=>`${i.item_name} ${i.spec} ${fmt(i.qty)} ${i.unit} (${i.order_no})`).join('\n')}><b>{o.items[0]?.item_name||''}</b>{o.items.length>1?<small className="pr-sub-i"> 외 {o.items.length-1}건</small>:null}{o.items[0]&&<small className="pr-sub">{[...new Set(o.items.map(i=>i.order_no||'재고 보충'))].join(', ')}</small>}</td>
    <td className="mes-lookup-num">{amt>0?won(amt):''}</td><td className="mes-lookup-due">{o.deliver_date?o.deliver_date.slice(5):''}{poLateDays(o)>0&&<span className="mes-due-tag is-late">{poLateDays(o)}일 지남</span>}</td>
    <td>{METHOD[o.send_method]}{o.send_count>1&&<small className="pr-sub-i"> ({o.send_count}번)</small>}</td><td>{state(o)}</td>
    <td><span className="sk-acts" style={{justifyContent:'flex-start'}}><button type="button" className="sk-btn sm" disabled={busy} title="팩스로 다시 보내기" onClick={()=>void resend(o,'fax')}>📠</button><button type="button" className="sk-btn sm" disabled={busy} title="이메일로 다시 보내기" onClick={()=>void resend(o,'email')}>✉</button><button type="button" className="sk-btn sm" disabled={busy} title="인쇄·PDF" onClick={()=>void resend(o,'print')}>🖨 PDF</button></span></td></tr>;})}</tbody></table></div>
  {editCo&&<CompanyForm db={db} initial={company} onCancel={()=>setEditCo(false)} onSaved={c=>{setCompany(c);setEditCo(false);onMsg('회사 정보를 저장했습니다.');}}/>}
 </>;
}

// 구매발주서 상세 팝업(2026-12-22 사용자 요청, 시안 docs/mockup/purchase-po-link.html): 구매요청 탭의 구매발주번호·구매발주서 탭의 번호를 누르면 열림.
// 위: 번호·상태·구매처·보낸 날·방법 / 왼쪽: 품목(발주서 몇 번, 입고)·구매처·납품·보낸 기록 / 오른쪽: 보낸 문서 그대로 + 다시 보내기. 빈 값은 빈칸.
export function PurchaseOrderDetail({db,poId,company,canManage,reqs,onClose,onOpenOrder,onMsg,onChanged}:{db:SupabaseClient;poId:string;company:Company;canManage:boolean;reqs:PurchaseRow[];onClose:()=>void;onOpenOrder?:(orderId:string)=>void;onMsg:(m:string)=>void;onChanged?:()=>void}){
 const[o,setO]=useState<PurchaseOrder|null>(null);const[err,setErr]=useState('');const[busy,setBusy]=useState(false);const[k,setK]=useState(0);
 useEffect(()=>{let live=true;void fetchPurchaseOrders(db).then(r=>{if(!live)return;const x=r.list.find(p=>p.id===poId)||null;setO(x);setErr(r.error||(x?'':'구매발주서를 찾지 못했습니다.'));});return()=>{live=false;};},[db,poId,k]);
 useBackLayer(true,onClose);
 useEffect(()=>{const h=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',h);return()=>window.removeEventListener('keydown',h);},[onClose]);
 async function resend(m:Method){if(!o)return;setBusy(true);const msg=await resendPo(db,o,m,company,canManage);setBusy(false);if(msg)onMsg(msg);setK(n=>n+1);onChanged?.();}
 const req=(id:string)=>reqs.find(r=>r.id===id);
 const priced=!!o&&o.items.some(i=>i.unit_price!=null&&i.unit_price>0);
 return <div className="sk-ov" role="presentation" onClick={onClose}><div className="sk-pop po-pop pr-pod" role="dialog" aria-modal="true" aria-label={(o?.po_no||'구매발주서')+' 상세'} onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><div><h3>{o?.po_no||'구매발주서'} {o&&poState(o)}</h3>
   {o&&<div className="pr-chips"><span>구매처 {o.vendor_name}</span><span>보낸 날 {when(o.sent_at)}{o.sender?` · ${o.sender}`:''}</span><span>{METHOD[o.send_method]}{o.send_count>1?` (${o.send_count}번)`:''}</span>{o.deliver_date&&<span>납품 요청 {o.deliver_date.slice(5)}</span>}</div>}</div>
   <button type="button" className="sk-x" aria-label="닫기" onClick={onClose}>✕</button></div>
  {!o?<p className="sk-empty" style={{padding:24}}>{err||'불러오는 중…'}</p>:<div className="po-split pr-pod-split">
   <div className="po-left">
    <div className="pr-card"><h4>품목 ({o.items.length})</h4>
     <div className="sk-table"><table><thead><tr><th>No</th><th>발주번호</th><th>품목명</th><th>규격</th><th className="num">수량</th>{priced&&<><th className="num">단가</th><th className="num">금액</th></>}<th>입고</th><th>상태</th></tr></thead>
      <tbody>{o.items.map((i,n)=>{const r=req(i.id);const pct=i.qty>0?Math.min(100,Math.round(i.received_qty/i.qty*100)):0;return <tr key={i.id}>
       <td>{n+1}</td>
       <td>{r?.order_id&&onOpenOrder?<button type="button" className="pr-ono" title="발주서 열기" onClick={()=>{onClose();onOpenOrder(r.order_id!);}}>{i.order_no}</button>:<b>{i.order_no||"재고 보충"}</b>}{r?.line_no?<small className="sk-sub"> {r.line_no}번</small>:null}</td>
       <td><b>{i.item_name}</b></td><td className="sk-sub">{i.spec}</td><td className="num">{fmt(i.qty)} <small>{i.unit}</small></td>
       {priced&&<><td className="num">{i.unit_price!=null?won(i.unit_price):''}</td><td className="num">{i.unit_price!=null?won(i.unit_price*i.qty):''}</td></>}
       <td className="pr-recv"><span className="pr-recv-bar"><i style={{width:pct+'%'}}/></span>{fmt(i.received_qty)}/{fmt(i.qty)}{(r?.extra_qty||0)>0&&<span className="pr-extra">+{fmt(r!.extra_qty!)} 재고</span>}</td>
       <td><span className={'pr-st '+i.status}>{({requested:'요청됨',ordered:'주문함',received:'입고됨',cancelled:'취소'} as Record<string,string>)[i.status]||i.status}</span></td></tr>;})}
       {!o.items.length&&<tr><td colSpan={priced?9:7} className="sk-empty">연결된 구매요청이 없습니다(요청이 되돌려졌거나 지워짐).</td></tr>}</tbody></table></div></div>
    <div className="pr-card"><h4>구매처 · 납품</h4>
     <dl className="pr-kv"><dt>구매처</dt><dd>{o.vendor_name}{o.vendor_contact?` · 담당 ${o.vendor_contact}`:''}</dd><dt>팩스</dt><dd>{o.vendor_fax}</dd><dt>이메일</dt><dd>{o.vendor_email}</dd><dt>납품 요청일</dt><dd>{o.deliver_date||''}</dd><dt>납품 장소</dt><dd>{o.deliver_place}</dd><dt>전달 사항</dt><dd style={{whiteSpace:'pre-wrap'}}>{o.note}</dd></dl></div>
    <div className="pr-card"><h4>보낸 기록</h4>
     <ul className="pr-hist"><li>{when(o.created_at)} · 처음 만들어 보냄</li>{o.send_count>1&&<li>{when(o.sent_at)} · 마지막으로 다시 보냄 · {METHOD[o.send_method]}{o.sender?` · ${o.sender}`:''} (모두 {o.send_count}번)</li>}{o.send_count<=1&&<li>{METHOD[o.send_method]}{o.sender?` · ${o.sender}`:''}</li>}</ul></div>
   </div>
   <div className="po-right pr-pod-right"><style>{PO_CSS}</style><div className="po-paper" dangerouslySetInnerHTML={{__html:poBodyHtml(poDoc(o),company)}}/>
    <div className="pr-pod-acts"><button type="button" className="sk-btn" disabled={busy} onClick={()=>void resend('fax')}>📠 팩스 다시 보내기</button><button type="button" className="sk-btn" disabled={busy} onClick={()=>void resend('email')}>✉ 이메일</button><button type="button" className="sk-btn pr-org" disabled={busy} onClick={()=>void resend('print')}>🖨 인쇄·PDF</button></div></div>
  </div>}
 </div></div>;
}

// 구매처 관리(2026-12-23 사용자 선택 시안 A, docs/mockup/purchase-more.html 3번): 발주서 조회 틀. 추가·수정·숨기기, 거래 기록 없으면 지우기
export function VendorBoard({db,canManage,onMsg}:{db:SupabaseClient;canManage:boolean;onMsg:(m:string)=>void}){
 const[list,setList]=useState<Vendor[]>([]);const[loading,setLoading]=useState(true);const[busy,setBusy]=useState(false);
 const[q,setQ]=useState('');const[tab,setTab]=useState<'on'|'off'>('on');const[edit,setEdit]=useState<Vendor|'new'|null>(null);
 async function load(){setLoading(true);const {data,error}=await db.rpc('list_mes_purchase_vendors');if(error)onMsg('구매처를 불러오지 못했습니다: '+error.message);setList(((data as Vendor[])||[]).map(v=>({...v,po_count:Number(v.po_count||0)})));setLoading(false);}
 useEffect(()=>{void load();},[db]);// eslint-disable-line react-hooks/exhaustive-deps
 useBackLayer(!!edit,()=>setEdit(null));
 useEffect(()=>{if(!edit)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape')setEdit(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[edit]);
 const has=(v:unknown[])=>!q.trim()||v.join(' ').toLowerCase().includes(q.trim().toLowerCase());
 const pq=usePhoneQuery();
 const searched=list.filter(v=>phoneHit(pq,[v.name,v.contact,v.phone,v.fax,v.email,v.memo])&&has([v.name,v.contact,v.phone,v.fax,v.email,v.memo,v.cust_cd]));
 const rows=searched.filter(v=>tab==='on'?v.active!==false:v.active===false);
 async function setActive(v:Vendor,on:boolean){setBusy(true);const {error}=await db.rpc('set_mes_purchase_vendor_active',{p_id:v.id,p_active:on});setBusy(false);
  onMsg(error?'처리 실패: '+error.message+(/function|does not exist/i.test(error.message)?' (구매 추가 기능 DB가 아직 적용되지 않았을 수 있습니다)':''):on?`${v.name}을(를) 다시 씁니다.`:`${v.name}을(를) 숨겼습니다. 구매발주서 작성 때 목록에 안 나옵니다(지난 발주서는 그대로).`);void load();}
 async function del(v:Vendor){if(!window.confirm(`${v.name} 구매처를 지울까요? 되돌릴 수 없습니다.`))return;setBusy(true);const {error}=await db.rpc('delete_mes_purchase_vendor',{p_id:v.id});setBusy(false);onMsg(error?'삭제 실패: '+error.message:`${v.name}을(를) 지웠습니다.`);void load();}
 return <>
  <PhoneFilter cls="order-lookup mes-lookup-section sk pr pr-lookup"><div className="mes-lookup-tools mes-lookup-multifilter pr-v-filters">
   <input aria-label="구매처 검색" placeholder="구매처·담당·팩스·이메일 검색" value={q} onChange={e=>setQ(e.target.value)}/>
   <span>전체 {list.length.toLocaleString()}곳</span>
  </div></PhoneFilter>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="사용 여부">{([['on','사용 중'],['off','숨김']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(tab===k?' active':'')} aria-pressed={tab===k} onClick={()=>setTab(k)}>{t} <span className="shipment-pill-count">{searched.filter(v=>k==='on'?v.active!==false:v.active===false).length}</span></button>)}</div>
   {canManage&&<div className="shipment-bulk"><button type="button" className="shipment-status-pill shipment-bulk-pill pr-co-pill" onClick={()=>setEdit('new')}>+ 구매처 추가</button></div>}
  </div>
  <div className="mes-lookup-result">조회 결과 <strong>{rows.length.toLocaleString()}</strong>곳 <span>· 최근 거래순</span></div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table pr-v-table" aria-label="구매처 목록"><colgroup>{['48px','17%','9%','12%','','9%','8%','190px'].map((w,i)=><col key={i} style={w?{width:w}:undefined}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">No</th><th>구매처</th><th>담당</th><th>팩스</th><th>이메일 · 메모</th><th>최근 거래</th><th className="mes-lookup-num">발주서</th><th>처리</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={8} className="mes-lookup-empty">불러오는 중…</td></tr>:!rows.length?<tr><td colSpan={8} className="mes-lookup-empty">{tab==='off'?'숨긴 구매처가 없습니다.':list.length?'조건에 맞는 구매처가 없습니다.':'아직 구매처가 없습니다. [+ 구매처 추가]를 누르거나 구매발주서를 만들 때 등록하세요.'}</td></tr>:rows.map((v,n)=><tr key={v.id} className="mes-lookup-row">
    <td className="pr-no">{n+1}</td>
    <td className="mes-lookup-customer"><b>{v.name}</b><small className="pr-sub">{[v.phone&&'☎ '+v.phone,v.cust_cd&&'이카운트 '+v.cust_cd].filter(Boolean).join(' · ')}</small></td>
    <td>{v.contact}</td><td>{v.fax}</td>
    <td>{v.email}{v.memo&&<small className="pr-sub" title={v.memo}>{v.memo}</small>}</td>
    <td>{v.last_at?String(v.last_at).slice(5,10):''}</td><td className="mes-lookup-num">{v.po_count||''}</td>
    <td>{canManage&&<span className="sk-acts" style={{justifyContent:'flex-start'}}><button type="button" className="sk-btn sm" disabled={busy} onClick={()=>setEdit(v)}>수정</button>
     {v.active!==false?<button type="button" className="sk-btn sm" disabled={busy} onClick={()=>void setActive(v,false)}>숨기기</button>:<button type="button" className="sk-btn sm pr-grn" disabled={busy} onClick={()=>void setActive(v,true)}>다시 쓰기</button>}
     {!v.po_count&&<button type="button" className="sk-btn sm ghost" disabled={busy} title="구매발주서를 보낸 적이 없는 구매처만 지울 수 있습니다" onClick={()=>void del(v)}>지우기</button>}</span>}</td></tr>)}</tbody></table></div>
  {edit&&<div className="sk-ov" role="presentation" onClick={()=>setEdit(null)}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="구매처" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{edit==='new'?'+ 구매처 추가':'구매처 수정'}</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setEdit(null)}>✕</button></div>
   <div className="sk-pop-b"><VendorForm db={db} initial={edit==='new'?null:edit} onCancel={()=>setEdit(null)} onSaved={()=>{onMsg(edit==='new'?'구매처를 추가했습니다.':'구매처를 고쳤습니다.');setEdit(null);void load();}}/></div>
  </div></div>}
 </>;
}
