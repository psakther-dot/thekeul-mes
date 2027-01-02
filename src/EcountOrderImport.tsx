import React,{useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './orderImport.css';
import {emptyHeader,emptyLine,type ImportHeader,type ImportLine} from './ecountPaste';
import {applyMatch,type Cand} from './ecountMatch';
import {won} from './orderPrices';
import {readEcountPdf,sameEcountOrder} from './ecountPdf';

// 발주서 등록: 이카운트 주문서를 인쇄 → "PDF로 저장"한 파일을 넣으면 읽어서 MES 발주서로 등록한다(2026-12-13부터 PDF만, 붙여넣기·캡처 글자 인식은 뺌).
// PDF 여러 개를 한 번에 고르거나, 주문서 여러 개가 든 PDF 하나를 넣으면 발주서마다 목록에 올리고 하나씩 확인해 등록하거나 한 번에 등록한다.
// 등록 후 흐름은 주문서 입력과 같다(발주서 조회 → 작업대기 → 작업지시).
// 이카운트로는 아무것도 보내지 않는다. 같은 주문NO·발주번호는 한 번만 등록되고, 등록된 발주서는 이카운트 전송이 막힌다.
// DB: supabase/migrations/20261210090000_ecount_order_import.sql (import_ecount_sales_order)

const headFields:[keyof ImportHeader,string,boolean?][]=[
 ['number','이카운트 주문NO',true],['po','발주번호',true],['date','일자'],['slipNo','전표 번호(일자 뒤 숫자)'],['due','납기일자'],
 ['customer','거래처명',true],['customerCode','거래처코드'],['project','프로젝트'],['projectCode','프로젝트코드'],
 ['ourContact','거래처담당자(삼인)'],['customerContact','주문담당자(매출처)'],['purchase','발주서등록'],['warehouse','출하창고'],
 ['freight','운임부담여부'],['remark','비고'],['address','현장주소'],['special','특이사항'],
];
const lineCols:[keyof ImportLine,string][]=[['code','품목코드'],['name','품목명'],['spec','규격'],['thickness','두께'],['weight','중량'],['unit','단위'],['qty','수량'],['price','단가'],['due','납기일자'],['note','적요']];
const units=['EA','M','SET'];

type Fix={fixed:(keyof ImportLine)[];was:Partial<Record<keyof ImportLine,string>>};
// 목록의 발주서 하나
type Ord={
 key:string;src:string;          // 파일 이름(쪽)
 header:ImportHeader;lines:ImportLine[];
 checks:(keyof ImportLine)[][];  // 확인이 필요한 칸(줄마다, 예: 품목 목록에서 하나로 못 정한 품목코드). 고치면 표시가 사라진다.
 fixes:Fix[];                    // 품목 목록과 맞춰 자동으로 고친 칸(파란 칸, was = PDF에서 읽은 값)
 cands:Cand[][];                 // 줄마다 비슷한 품목 후보
 note:string;                    // 읽은 결과 안내
 warn:string;                    // 중복 등 등록을 막는 문제
 done:string;                    // 등록된 MES 발주번호
 fail:string;                    // 등록 실패 사유
 price?:PriceFill;               // 이미 등록된 주문이면 단가만 넣을 수 있는지(2026-12-27)
};
// DB: supabase/migrations/20261227230000_order_price_fill.sql (fill_mes_order_prices)
type PriceFill={order_no:string;total:number;fill:number;change:number;same:number;blank:number;slip:boolean;applied?:boolean;diffs:{side:'pdf'|'mes';no:number;name:string;spec:string;qty:string}[]};
const canFill=(x:Ord)=>!!x.price&&!x.price.applied&&x.price.fill+x.price.change>0;
let seq=0;
const newOrd=(src:string,header:ImportHeader=emptyHeader(),lines:ImportLine[]=[emptyLine()]):Ord=>({key:'o'+(++seq),src,header,lines,checks:lines.map(()=>[]),fixes:lines.map(()=>({fixed:[],was:{}})),cands:lines.map(()=>[]),note:'',warn:'',done:'',fail:''});
const usedLines=(o:Ord)=>o.lines.filter(l=>Object.values(l).some(v=>v.trim()));
// 등록 전에 채워야 할 것(비어 있으면 등록 버튼이 막힌다)
function problemsOf(o:Ord):string[]{
 const used=usedLines(o);
 return [
  ...headFields.filter(([k,,need])=>need&&!o.header[k].trim()).map(([,l])=>l+' 없음'),
  ...(used.length?[]:['품목 없음']),
  ...used.flatMap((l,i)=>[
   ...(!l.name.trim()?[`${i+1}번 품목명`]:[]),
   ...(!units.includes(l.unit.trim().toUpperCase())?[`${i+1}번 단위(EA·M·SET)`]:[]),
   ...(!(Number(l.qty)>0)?[`${i+1}번 수량`]:[]),
  ]),
 ];
}
const nChecks=(o:Ord)=>o.checks.reduce((s,c)=>s+c.length,0);

export default function EcountOrderImport({db,onDone}:{db:SupabaseClient|null;onDone:()=>void}){
 const [orders,setOrders]=useState<Ord[]>([]);
 const [cur,setCur]=useState('');
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 const o=orders.find(x=>x.key===cur)??null;
 const upd=(key:string,f:(o:Ord)=>Ord)=>setOrders(old=>old.map(x=>x.key===key?f(x):x));

 // 거래처·프로젝트: 코드가 이카운트 목록에 있으면 목록의 이름으로, 이름만 있으면 이름이 똑같은 것이 하나뿐일 때 코드를 채운다.
 async function fillNames(h:ImportHeader){
  const named:string[]=[];
  if(!db)return named;
  try{
   const code=h.customerCode.replace(/\s/g,'');
   if(code){const {data}=await db.from('ecount_customers').select('cust_name').eq('cust_cd',code).maybeSingle();if(data?.cust_name){h.customer=data.cust_name;named.push('거래처');}}
   const pc=h.projectCode.replace(/\s/g,'');
   if(pc){const {data}=await db.from('ecount_order_master').select('name').eq('kind','project').eq('code',pc).maybeSingle();if(data?.name){h.project=data.name;named.push('프로젝트');}}
   // 코드 없이 이름만 있으면(주문서 PDF): 이름이 똑같은 것이 하나뿐일 때만 코드를 채운다
   if(!code&&h.customer.trim()){const {data}=await db.from('ecount_customers').select('cust_cd').eq('cust_name',h.customer.trim()).limit(2);if(data?.length===1){h.customerCode=data[0].cust_cd;named.push('거래처코드');}}
   if(!pc&&h.project.trim()){const {data}=await db.from('ecount_order_master').select('code').eq('kind','project').eq('name',h.project.trim()).limit(2);if(data?.length===1){h.projectCode=data[0].code;named.push('프로젝트코드');}}
  }catch{/* 목록 조회 실패 시 읽은 그대로 */}
  return named;
 }

 // 이미 MES에 있는 주문인지(같은 주문NO·같은 발주번호). 등록할 때 DB가 다시 확인한다.
 async function duplicateOf(h:ImportHeader):Promise<string>{
  if(!db||(!h.number&&!h.po))return '';
  try{
   const [a,b]=await Promise.all([
    h.number?db.from('mes_ecount_imports').select('po_no').eq('ecount_no',h.number).maybeSingle():Promise.resolve({data:null}),
    h.po?db.from('orders').select('order_no').eq('order_no',h.po).maybeSingle():Promise.resolve({data:null}),
   ]);
   if(a.data)return `이미 MES에 등록된 이카운트 주문입니다(주문NO ${h.number}, 발주번호 ${(a.data as any).po_no}).`;
   if(b.data)return `같은 발주번호(${h.po})의 작업지시서가 이미 있습니다.`;
  }catch{/* 등록할 때 DB에서 다시 확인한다 */}
  return '';
 }
 // 이미 등록된 주문이면 PDF의 단가를 MES 품목과 맞춰 본다(넣지는 않음)
 async function priceCheck(x:Ord):Promise<PriceFill|undefined>{
  if(!db||!x.warn||!x.header.number||!usedLines(x).length)return undefined;
  const {data,error}=await db.rpc('fill_mes_order_prices',{p_header:x.header,p_lines:usedLines(x),p_apply:false});
  return error?undefined:data as PriceFill;
 }
 async function fillPrices(list:Ord[]){
  if(!db||busy||!list.length)return;
  if(!window.confirm(`이미 등록한 발주서 ${list.length}건에 단가만 넣을까요?\n\n`+list.map(x=>`· ${x.price!.order_no} ${x.header.customer}: 새로 ${x.price!.fill}줄`+(x.price!.change?`, 바꿈 ${x.price!.change}줄`:'')+(x.price!.diffs.length?` (안 맞는 줄은 빼고)`:'')).join('\n')+'\n\n수량·납기·작업지시는 바뀌지 않습니다.'))return;
  setBusy(true);let ok=0;const bad:string[]=[];
  for(const x of list){const {data,error}=await db.rpc('fill_mes_order_prices',{p_header:x.header,p_lines:usedLines(x),p_apply:true});
   if(error)bad.push(`${x.header.po}: ${error.message}`);else{ok++;upd(x.key,y=>({...y,price:{...(data as PriceFill),applied:true}}));}}
  setBusy(false);setNotice((ok?`${ok}건에 단가를 넣었습니다.`:'')+(bad.length?` 실패 ${bad.length}건: ${bad.join(' / ')}`:''));
 }
 async function recheck(key:string,h:ImportHeader){const w=await duplicateOf(h);upd(key,x=>({...x,warn:w}));}

 // 주문서 PDF 읽기(여러 파일, 파일 하나에 주문서 여러 개 가능). 인쇄 양식에 품목코드·주문NO가 없으면 품목코드는 품목명으로 찾고(못 정하면 노란 칸), 주문NO는 직접 입력.
 async function readPdfs(files:File[]){
  if(busy||!files.length)return;
  const pdfs=files.filter(f=>f.type==='application/pdf'||/\.pdf$/i.test(f.name));
  const skipped=files.length-pdfs.length;
  if(!pdfs.length){setNotice('PDF 파일만 넣을 수 있습니다. 이카운트 주문서를 인쇄 → PDF로 저장한 파일을 고르세요.');return;}
  setBusy(true);
  const added:Ord[]=[],msgs:string[]=[];
  // 목록에 이미 있는(등록 안 한) 발주서와 같은 주문NO·발주번호면 새로 읽은 것으로 바꾼다
  const known=[...orders];
  try{
   for(const [fi,file] of pdfs.entries()){
    setNotice(`PDF 읽는 중… (${fi+1}/${pdfs.length}) ${file.name}`);
    let read;
    try{read=await readEcountPdf(file);}catch(e:any){msgs.push(`${file.name}: 읽기 실패(${e?.message||'오류'})`);continue;}
    for(const p of read){
     // 주문서 PDF 품목 표에는 품목별 납기일자가 없다 → 빈 줄은 머리 정보 납기일자로 채운다(사용자 요청 2026-12-13)
     if(p.header.due)for(const l of p.lines)if(!l.due.trim())l.due=p.header.due;
     const named=await fillNames(p.header);
     const src=file.name+(read.length>1?` (${p.pages.length>1?p.pages[0]+'~'+p.pages[p.pages.length-1]:p.pages[0]}쪽)`:'');
     const ord=newOrd(src,p.header,p.lines.length?p.lines:[emptyLine()]);
     const notes=[`머리 정보 ${p.found.length}칸`+(named.length?`(${named.join('·')}은(는) 이카운트 목록에서 채움)`:'')+`, 품목 ${p.lines.length}개를 읽었습니다.`];
     if(!p.header.number)notes.push('이카운트 주문NO는 이 PDF에 없으니 직접 입력하세요(이카운트 주문서 목록의 주문No.).');
     if(!p.lines.length)notes.push('품목 표를 찾지 못했습니다. 아래 표에 직접 입력하세요.');
     // 이카운트 품목 목록과 맞춰 보기: 품목코드가 없으면 품목명으로 찾는다(확실할 때만 채우고, 아니면 노란 칸 + 후보).
     if(db&&p.lines.length){
      setNotice(`이카운트 품목 목록과 맞춰 보는 중… ${src}`);
      const {data,error}=await db.rpc('match_ecount_products',{p_items:p.lines.map(l=>({code:l.code,name:l.name,spec:l.spec}))});
      if(error)notes.push('(품목 목록 대조를 못 했습니다: '+error.message+')');
      else{
       const by=new Map<number,Cand[]>(((data??[]) as {i:number;cands:Cand[]}[]).map(x=>[x.i,x.cands]));
       const m=ord.lines.map((l,i)=>applyMatch(l,[],by.get(i)??[]));
       ord.lines=m.map(x=>x.line);ord.checks=m.map(x=>x.unsure);ord.fixes=m.map(x=>({fixed:x.fixed,was:x.was}));ord.cands=m.map(x=>x.cands);
       const nFix=m.filter(x=>x.fixed.length).length,nNone=m.filter((x,i)=>!by.get(i)?.length&&(ord.lines[i].code||ord.lines[i].name)).length;
       if(nFix)notes.push(`품목 목록과 맞춰 ${nFix}줄을 고쳤습니다(파란 칸, 칸에 마우스를 올리면 처음 읽은 값).`);
       if(nNone)notes.push(`${nNone}줄은 품목 목록에서 비슷한 품목을 못 찾았습니다.`);
      }
     }
     const nc=nChecks(ord);
     if(nc)notes.push(`노란 칸 ${nc}개는 품목코드를 품목 목록에서 하나로 못 정한 칸입니다(칸을 눌러 후보 선택).`);
     ord.note=notes.join(' ');
     ord.warn=await duplicateOf(ord.header);
     ord.price=await priceCheck(ord);
     const same=(x:Ord)=>!x.done&&sameEcountOrder(x.header,ord.header);
     const dupAdded=added.findIndex(same);
     if(dupAdded>=0){added[dupAdded]=ord;msgs.push(`${src}: 같은 주문이 두 번 들어 있어 나중 것만 남겼습니다.`);continue;}
     const dupKnown=known.findIndex(same);
     if(dupKnown>=0){ord.key=known[dupKnown].key;known[dupKnown]=ord;msgs.push(`${src}: 목록에 있던 같은 주문을 새로 읽은 내용으로 바꿨습니다.`);continue;}
     added.push(ord);
    }
   }
   const next=[...known,...added];
   // 발주번호가 같은 다른 주문(주문NO가 다름): MES 발주번호는 하나만 등록되므로 둘 다 막고 알린다(이카운트에서 발주번호 확인)
   for(const x of next){
    if(x.done||!x.header.po)continue;
    const twin=next.find(y=>y!==x&&!y.done&&y.header.po===x.header.po&&!sameEcountOrder(x.header,y.header));
    if(twin&&!x.warn)x.warn=`발주번호 ${x.header.po}가 다른 주문(주문NO ${twin.header.number||'-'}, ${twin.header.customer})에도 있습니다. MES는 발주번호가 같으면 하나만 등록됩니다 — 이카운트에서 발주번호를 확인하고 고쳐 주세요.`;
   }
   setOrders(next);
   const first=added[0]??next.find(x=>x.key===cur)??next[0];
   if(first)setCur(first.key);
   const n=added.length;
   setNotice((n?`발주서 ${n}건을 읽었습니다. 아래 목록에서 하나씩 눌러 확인하세요.`:'새로 추가된 발주서가 없습니다.')+(skipped?` PDF가 아닌 파일 ${skipped}개는 건너뛰었습니다.`:'')+(msgs.length?' '+msgs.join(' '):''));
  }finally{setBusy(false);}
 }

 const setH=(k:keyof ImportHeader,v:string)=>{if(o)upd(o.key,x=>({...x,header:{...x.header,[k]:v}}));};
 const setL=(i:number,k:keyof ImportLine,v:string)=>{
  if(!o)return;
  const pick=k==='code'?o.cands[i]?.find(c=>c.prod_cd===v):undefined;
  const ch:Partial<ImportLine>=pick?{name:pick.prod_des,spec:pick.size_des??'',...(['EA','M','SET'].includes((pick.unit??'').toUpperCase())?{unit:(pick.unit??'').toUpperCase()}:{})}:{};
  const touched=[k,...Object.keys(ch)] as (keyof ImportLine)[];
  upd(o.key,x=>({...x,
   lines:x.lines.map((l,j)=>j===i?{...l,...ch,[k]:k==='unit'?v.toUpperCase():v}:l),
   checks:x.checks.map((c,j)=>j===i?c.filter(f=>!touched.includes(f)):c),
   fixes:x.fixes.map((f,j)=>j===i?{...f,fixed:f.fixed.filter(z=>!touched.includes(z))}:f),
  }));
 };
 const delLine=(i:number)=>{if(o)upd(o.key,x=>({...x,lines:x.lines.filter((_,j)=>j!==i),checks:x.checks.filter((_,j)=>j!==i),fixes:x.fixes.filter((_,j)=>j!==i),cands:x.cands.filter((_,j)=>j!==i)}));};
 const addLine=()=>{if(o)upd(o.key,x=>({...x,lines:[...x.lines,emptyLine()],checks:[...x.checks,[]],fixes:[...x.fixes,{fixed:[],was:{}}],cands:[...x.cands,[]]}));};
 function removeOrd(key:string){
  const rest=orders.filter(x=>x.key!==key);
  setOrders(rest);
  if(cur===key)setCur(rest[0]?.key??'');
 }
 function manual(){
  const ord=newOrd('직접 입력');ord.note='직접 입력하세요.';
  setOrders(old=>[...old,ord]);setCur(ord.key);setNotice('');
 }

 const ready=orders.filter(x=>!x.done&&!x.warn&&!problemsOf(x).length);
 // 등록: 이카운트로는 보내지 않는다. 같은 주문NO·발주번호는 DB에서도 한 번만 등록된다.
 // draft: 스펙(규격·수량 등)이 확정되지 않은 발주서 — 등록 후 바로 임시저장 표시(DB set_mes_orders_draft, 2026-12-15)
 async function save(list:Ord[],draft=false){
  if(!db||busy||!list.length)return;
  const msg=list.length===1
   ?`이카운트 주문NO ${list[0].header.number} / 발주번호 ${list[0].header.po}\n${list[0].header.customer} · 품목 ${usedLines(list[0]).length}개를 MES 발주서로 등록할까요?`
   :`발주서 ${list.length}건을 MES 발주서로 한 번에 등록할까요?\n\n`+list.map(x=>`· ${x.header.po} ${x.header.customer} (품목 ${usedLines(x).length}개)`).join('\n');
  if(!window.confirm(msg+(draft?'\n\n※ 임시저장으로 등록합니다. 스펙이 확정될 때까지 작업지시되지 않습니다(발주서 조회에서 "임시저장 해제").':'')+'\n\n※ 이카운트에는 다시 등록(전송)되지 않습니다.'))return;
  setBusy(true);
  let ok=0;const bad:string[]=[];
  for(const [i,x] of list.entries()){
   setNotice(`등록 중… (${i+1}/${list.length}) ${x.header.po}`);
   try{
    const {data,error}=await db.rpc('import_ecount_sales_order',{p_header:x.header,p_lines:usedLines(x)});
    if(error)throw error;
    const r=data as {id:string;order_no:string};
    let note='';
    if(draft&&r?.id){const d=await db.rpc('set_mes_orders_draft',{p_order_ids:[r.id],p_draft:true});if(d.error)note=` (임시저장 표시 실패: ${d.error.message})`;}
    upd(x.key,y=>({...y,done:r.order_no+note,fail:''}));ok++;
   }catch(e:any){
    const m=e?.message||'연결 오류';
    upd(x.key,y=>({...y,fail:m}));bad.push(`${x.header.po}: ${m}`);
   }
  }
  setBusy(false);
  setNotice((ok?`${ok}건 ${draft?'임시저장으로 ':''}등록 완료. 발주서 조회에서 ${draft?'스펙이 확정되면 "임시저장 해제" 후 ':''}선택해서 "작업지시"하면 됩니다.`:'')+(bad.length?` 등록 실패 ${bad.length}건: ${bad.join(' / ')}`:''));
 }

 const status=(x:Ord)=>x.done?{t:'등록 완료',c:'is-done'}:x.price?.applied?{t:'단가 넣음',c:'is-done'}:canFill(x)?{t:`단가 ${x.price!.fill+x.price!.change}줄 넣기 가능`,c:'is-ok'}:x.warn?{t:'중복',c:'is-bad'}:x.fail?{t:'등록 실패',c:'is-bad'}:problemsOf(x).length?{t:'입력 필요',c:'is-need'}:nChecks(x)?{t:`확인 ${nChecks(x)}칸`,c:'is-need'}:{t:'등록 가능',c:'is-ok'};
 const problems=o?problemsOf(o):[];
 const anyDone=orders.some(x=>x.done);

 // 2026-12-21 사용자 선택 시안 A(docs/mockup/order-import.html): 단계 표시, 끌어다 놓기 PDF 칸, 입력칸을 카드 묶음으로, 아래에 붙는 등록 바
 const allDone=orders.length>0&&orders.every(x=>x.done);
 const stepCls=[orders.length?'is-done':'is-now',!orders.length?'':allDone?'is-done':'is-now',allDone?'is-done':''];
 const [drag,setDrag]=useState(false);
 const fieldOf=(k:keyof ImportHeader)=>headFields.find(([x])=>x===k)!;
 const F=(k:keyof ImportHeader,label?:string)=>{if(!o)return null;const [,l,need]=fieldOf(k);const miss=!!need&&!o.header[k].trim();return <label key={k} className={'oi-field'+(miss?' is-missing':'')}>
   <span>{label||l}{need&&<i>*</i>}</span>
   {k==='special'||k==='remark'?<textarea value={o.header[k]} onChange={e=>setH(k,e.target.value)}/>:
    <input type={k==='date'||k==='due'?'date':'text'} value={o.header[k]} onChange={e=>setH(k,e.target.value)} onBlur={()=>{if(k==='number'||k==='po')void recheck(o.key,o.header);}}/>}
   {miss&&<em>꼭 채워 주세요</em>}
  </label>;};
 const extraFilled=o?(['customerCode','projectCode','purchase','warehouse'] as (keyof ImportHeader)[]).filter(k=>o.header[k].trim()).length:0;
 const footMsg=o&&!o.done&&!o.price?(o.warn?o.warn:problems.length?(o.header.po||'이 발주서')+': '+problems.join(', ')+' 확인 필요':nChecks(o)?`노란 칸 ${nChecks(o)}개 확인 필요`:''):'';

 return <section className="oi" aria-label="발주서 등록">
  <div className="oi-panel">
   <div className="oi-head"><strong>발주서 등록</strong><small>이카운트 주문서 PDF를 MES 발주서로 가져옵니다 · 이카운트로는 보내지 않습니다</small></div>
   <ol className="oi-steps">{['PDF 넣기','내용 확인','등록'].map((t,i)=><li key={t} className={stepCls[i]}><i>{stepCls[i]==='is-done'?'✓':i+1}</i>{t}</li>)}</ol>
  </div>
  <div className="oi-panel">
   <div className={'oi-drop'+(drag?' is-over':'')} onDragOver={e=>{e.preventDefault();if(!busy)setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);void readPdfs([...(e.dataTransfer.files??[])]);}}>
    <div className="oi-drop-ic" aria-hidden="true">📄</div>
    <div><b>이카운트 주문서 PDF를 여기로 끌어다 놓으세요</b><p>여러 개를 한꺼번에 넣어도 됩니다 · 이카운트 주문서 → 인쇄 → PDF로 저장</p></div>
    <div className="oi-drop-act"><label className={'oi-btn oi-file'+(busy?' is-disabled':'')}>PDF 파일 선택<input type="file" multiple accept="application/pdf,.pdf" disabled={busy} onChange={e=>{const fs=[...(e.target.files??[])];e.target.value='';void readPdfs(fs);}}/></label>
     <button type="button" className="oi-btn oi-sub" disabled={busy} onClick={manual}>직접 입력</button></div>
   </div>
   <p className="oi-tip">💡 인쇄 양식에 주문서 NO·품목코드를 넣어 두면 빈칸 없이 채워집니다. 읽은 내용은 꼭 눈으로 확인하세요.</p>
   {notice&&<p className="oi-notice" role="status">{notice}</p>}
  </div>
  {orders.length>0&&<div className="oi-panel">
   <h3 className="oi-step"><b>2</b>읽은 발주서 {orders.length}건 <small>줄을 누르면 아래에서 내용을 확인합니다</small></h3>
   <div className="oi-table-wrap"><table className="oi-table oi-orders"><thead><tr><th>No.</th><th>발주번호</th><th>이카운트 주문NO</th><th>거래처</th><th>납기일자</th><th>품목</th><th>상태</th><th>파일</th><th/></tr></thead>
    <tbody>{orders.map((x,i)=>{const st=status(x);return <tr key={x.key} className={x.key===cur?'is-cur':''} onClick={()=>setCur(x.key)}>
     <td className="oi-no">{i+1}</td><td><b>{x.header.po||'-'}</b></td><td>{x.header.number||'-'}</td><td>{x.header.customer||'-'}</td><td>{x.header.due||'-'}</td><td>{usedLines(x).length}</td>
     <td><span className={'oi-st '+st.c}>{st.t}</span></td><td className="oi-src">{x.src}</td>
     <td>{!x.done&&<button type="button" className="oi-del" aria-label={`${i+1}번 발주서 목록에서 빼기`} disabled={busy} onClick={e=>{e.stopPropagation();removeOrd(x.key);}}>✕</button>}</td>
    </tr>;})}</tbody></table></div>
   <div className="oi-actions oi-list-act">
    {orders.some(canFill)&&<button type="button" className="oi-btn oi-save" disabled={busy} title="이미 등록한 발주서에 PDF의 단가만 넣습니다" onClick={()=>void fillPrices(orders.filter(canFill))}>단가만 모두 넣기 ({orders.filter(canFill).length}건)</button>}
    <button type="button" className="oi-btn oi-draft" disabled={busy||!ready.length} title="스펙(규격·수량 등)이 아직 확정되지 않은 발주서 — 등록하되 작업지시되지 않게 임시저장으로 표시" onClick={()=>void save(ready,true)}>{busy?'처리 중…':`모두 임시저장 (${ready.length}건)`}</button>
   </div>
  </div>}
  {o&&<div className="oi-panel">
   <h3 className="oi-step"><b>3</b>내용 확인 · {o.header.po||'발주번호 없음'} {o.header.customer} <small className="oi-src">{o.src}</small></h3>
   {o.note&&<p className="oi-notice">{o.note}</p>}
   {o.done&&<p className="oi-notice is-ok">MES 발주번호 {o.done}로 등록되었습니다.</p>}
   {o.fail&&<p className="oi-warn" role="alert">등록 실패: {o.fail}</p>}
   {o.warn&&!o.price&&<p className="oi-warn" role="alert">{o.warn}</p>}
   {o.price&&(()=>{const p=o.price,sum=usedLines(o).reduce((t,l)=>t+Math.round(Number(l.price||0)*Number(l.qty||0)),0);return <div className="oi-pricebox">
    <b>{p.applied?'✓ 단가를 넣었습니다':'이미 등록된 발주서입니다 — 단가만 넣을 수 있습니다'} <small>MES 발주번호 {p.order_no}</small></b>
    <p>{p.fill+p.change+p.same===0?'이 PDF에는 단가가 없습니다. 이카운트에 단가를 넣고, 단가 칸이 있는 양식으로 다시 저장하세요.':[`MES 품목 ${p.total}줄`,p.fill&&`새로 채움 ${p.fill}줄`,p.change&&`단가 바꿈 ${p.change}줄`,p.same&&`이미 같음 ${p.same}줄`,p.blank&&`PDF에 단가 없음 ${p.blank}줄`,`PDF 공급가액 ${won(sum)}원`].filter(Boolean).join(' · ')}{p.slip&&!p.applied&&p.fill+p.change>0?' · 주문서 전표 번호도 같이 저장':''}</p>
    {p.diffs.length>0&&<><p className="oi-pricebad">품목·규격·수량이 달라 넣지 않는 줄 {p.diffs.length}개</p><ul>{p.diffs.slice(0,20).map((d,i)=><li key={i}><i>{d.side==='pdf'?'PDF에만':'MES에만'}</i> {d.no}번 {d.name} {d.spec} · {d.qty}</li>)}{p.diffs.length>20&&<li>외 {p.diffs.length-20}줄</li>}</ul></>}
    {!p.applied&&<button type="button" className="oi-btn oi-save" disabled={busy||!canFill(o)} onClick={()=>void fillPrices([o])}>단가만 넣기 ({p.fill+p.change}줄)</button>}
   </div>;})()}
   <fieldset className="oi-fs" disabled={busy||!!o.done||!!o.price}>
   <div className="oi-cards">
    <div className="oi-card"><h4>🏢 거래처 · 프로젝트</h4>{F('customer')}{F('project')}</div>
    <div className="oi-card"><h4>📅 일정</h4><div className="oi-row2">{F('date')}{F('due')}</div>{F('po')}</div>
    <div className="oi-card"><h4>👤 담당자</h4>{F('ourContact','거래처 담당자(삼인)')}{F('customerContact','주문 담당자(매출처)')}</div>
    <div className="oi-card is-two"><h4>📍 현장 · 운임</h4><div className="oi-row2">{F('address')}{F('freight','운임부담')}</div></div>
    <div className="oi-card"><h4>🔢 이카운트 정보</h4>{F('number')}{F('slipNo')}<details className="oi-more"><summary>코드·창고 더 보기 ({extraFilled}/4)</summary>{F('customerCode')}{F('projectCode')}{F('purchase')}{F('warehouse')}</details></div>
    <div className="oi-card is-note"><h4>📝 비고</h4>{F('remark')}</div>
    <div className="oi-card is-two is-special is-note"><h4>⚠️ 특이사항</h4>{F('special')}</div>
   </div>
   <h3 className="oi-step oi-items-title">품목 {usedLines(o).length}개</h3>
   <div className="oi-legend"><span><i className="is-fixed"/>품목 목록과 맞춰 자동으로 고친 칸</span><span><i className="is-check"/>확인이 필요한 칸</span></div>
   <div className="oi-table-wrap"><table className="oi-table"><thead><tr><th>No.</th>{lineCols.map(([,l])=><th key={l}>{l}</th>)}<th/></tr></thead>
    <tbody>{o.lines.map((l,i)=><tr key={i}><td className="oi-no">{i+1}</td>{lineCols.map(([k,lb])=><td key={k} data-l={lb} className={'oi-c-'+k+(o.checks[i]?.includes(k)?' oi-check':o.fixes[i]?.fixed.includes(k)?' oi-fixed':'')} title={o.checks[i]?.includes(k)?'확인이 필요합니다(품목코드는 칸을 눌러 후보 선택).':o.fixes[i]?.fixed.includes(k)?`이카운트 품목 목록과 맞춰 고친 값입니다. PDF에서 읽은 값: ${o.fixes[i].was[k]||'(빈칸)'}`:undefined}>
     {k==='unit'?<select value={units.includes(l.unit)?l.unit:''} onChange={e=>setL(i,k,e.target.value)}><option value="">선택</option>{units.map(u=><option key={u}>{u}</option>)}</select>:
      <input type={k==='due'?'date':'text'} inputMode={k==='qty'||k==='price'?'decimal':undefined} value={l[k]} onChange={e=>setL(i,k,e.target.value)}
       list={k==='code'&&o.cands[i]?.length?`oi-cands-${o.key}-${i}`:undefined}/>}
     {k==='code'&&o.cands[i]?.length>0&&<datalist id={`oi-cands-${o.key}-${i}`}>{o.cands[i].map(c=><option key={c.prod_cd} value={c.prod_cd}>{c.prod_des} {c.size_des??''}</option>)}</datalist>}
    </td>)}<td><button type="button" className="oi-del" aria-label={`${i+1}번 품목 지우기`} onClick={()=>delLine(i)}>✕</button></td></tr>)}</tbody></table></div>
   <div className="oi-actions"><button type="button" className="oi-btn oi-sub" onClick={addLine}>+ 품목 추가</button></div>
   </fieldset>
  </div>}
  {orders.length>0&&<div className="oi-foot">
   <span className={'oi-foot-msg'+(footMsg?'':' is-ok')}>{footMsg?'⚠ '+footMsg:o?.done?'✓ 등록된 발주서입니다':ready.length?`✓ 등록 가능한 발주서 ${ready.length}건`:''}</span>
   <div className="oi-foot-act">
    {o&&!o.done&&!o.price&&<><button type="button" className="oi-btn oi-draft" disabled={busy||problems.length>0||!!o.warn} title="스펙(규격·수량 등)이 아직 확정되지 않은 발주서 — 등록하되 작업지시되지 않게 임시저장으로 표시" onClick={()=>void save([o],true)}>{busy?'처리 중…':'임시저장'}</button>
     <button type="button" className="oi-btn oi-ghost" disabled={busy||problems.length>0||!!o.warn} onClick={()=>void save([o])}>{busy?'처리 중…':'이 발주서만 등록'}</button></>}
    <button type="button" className="oi-btn oi-save" disabled={busy||!ready.length} onClick={()=>void save(ready)}>{busy?'처리 중…':`등록 가능한 발주서 모두 등록 (${ready.length}건)`}</button>
    {anyDone&&<button type="button" className="oi-btn oi-sub" onClick={onDone}>발주서 조회로 이동</button>}
   </div>
  </div>}
 </section>;
}
