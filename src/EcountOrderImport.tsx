import React,{useEffect,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './orderImport.css';
import {parseEcountPaste,emptyHeader,emptyLine,type ImportHeader,type ImportLine} from './ecountPaste';

// 발주서 등록: 이카운트에 이미 등록된 주문(주문수정 화면)을 복사해 붙여넣으면 MES 발주서로 등록한다.
// 등록 후 흐름은 주문서 입력과 같다(발주서 조회 → 작업대기 → 작업지시).
// 이카운트로는 아무것도 보내지 않는다. 같은 주문NO·발주번호는 한 번만 등록되고, 등록된 발주서는 이카운트 전송이 막힌다.
// DB: supabase/migrations/20261210090000_ecount_order_import.sql (import_ecount_sales_order)

const headFields:[keyof ImportHeader,string,boolean?][]=[
 ['number','이카운트 주문NO',true],['po','발주번호',true],['date','일자'],['due','납기일자'],
 ['customer','거래처명',true],['customerCode','거래처코드'],['project','프로젝트'],['projectCode','프로젝트코드'],
 ['ourContact','거래처담당자(삼인)'],['customerContact','주문담당자(매출처)'],['purchase','발주서등록'],['warehouse','출하창고'],
 ['freight','운임부담여부'],['remark','비고'],['address','현장주소'],['special','특이사항'],
];
const lineCols:[keyof ImportLine,string][]=[['code','품목코드'],['name','품목명'],['spec','규격'],['thickness','두께'],['weight','중량'],['unit','단위'],['qty','수량'],['price','단가'],['due','납기일자'],['note','적요']];
const units=['EA','M','SET'];

export default function EcountOrderImport({db,onDone}:{db:SupabaseClient|null;onDone:()=>void}){
 const [paste,setPaste]=useState('');
 const [header,setHeader]=useState<ImportHeader>(emptyHeader);
 const [lines,setLines]=useState<ImportLine[]>([]);
 // 캡처로 읽은 칸 중 확인이 필요한 칸(줄마다 칸 이름 목록). 고치면 표시가 사라진다.
 const [checks,setChecks]=useState<(keyof ImportLine)[][]>([]);
 const [notice,setNotice]=useState('');
 const [warn,setWarn]=useState('');
 const [busy,setBusy]=useState(false);
 const [done,setDone]=useState<{order_no:string}|null>(null);

 // 품목 표 캡처(이미지) 읽기: 이카운트 주문수정 화면 품목 칸은 복사가 안 되어 글자 인식(OCR)으로 읽는다. 머리 정보는 그대로 둔다.
 async function readImage(file:Blob){
  if(busy)return;
  setBusy(true);setDone(null);setNotice('캡처 읽는 중…');
  try{
   const {readEcountItemsFromImage}=await import('./ecountOcr');
   const r=await readEcountItemsFromImage(file,msg=>setNotice(msg));
   if(!r.lines.length){setNotice('캡처에서 품목을 찾지 못했습니다. 품목 표(칸 이름 줄 포함)가 보이게 캡처하거나 직접 입력하세요.');return;}
   setLines(r.lines);setChecks(r.checks);
   const nCheck=r.checks.reduce((s,c)=>s+c.length,0);
   setNotice(`캡처에서 품목 ${r.lines.length}개를 읽었습니다.`+(nCheck?` 노란 칸 ${nCheck}개는 잘못 읽었을 수 있으니 이카운트 화면과 비교해 고치세요.`:'')+' 글자 인식이라 다른 칸도 틀릴 수 있으니 품목코드·수량은 꼭 확인하세요.'+(header.number?'':' 머리 정보는 주문수정 화면을 Ctrl+A → Ctrl+C 해서 붙여넣으세요.'));
  }catch(e:any){setNotice('캡처 읽기 실패: '+(e?.message||'오류'));}
  finally{setBusy(false);}
 }

 // 클립보드 내용(캡처 이미지 또는 복사한 글)을 처리한다. 입력 칸 밖에서 Ctrl+V 해도, '클립보드 붙여넣기' 버튼을 눌러도 같다.
 function takeClipboard(img:Blob|null,text:string){
  if(busy)return false;
  if(img){void readImage(img);return true;}
  if(text.trim()){setPaste(text);read(text);return true;}
  return false;
 }
 async function pasteClipboard(){
  if(busy)return;
  // 브라우저는 https 또는 localhost 주소에서만 버튼으로 클립보드를 읽게 해 준다(http://IP 주소로 접속하면 막힘).
  if(!navigator.clipboard?.read){setNotice('이 주소에서는 브라우저가 버튼으로 클립보드를 읽지 못하게 막습니다. 이 화면 아무 곳이나 누르고 Ctrl+V 하세요(같은 기능입니다).');return;}
  try{
   const items=await navigator.clipboard.read();
   let img:Blob|null=null,text='';
   for(const it of items){
    const t=it.types.find(x=>x.startsWith('image/'));
    if(t&&!img)img=await it.getType(t);
    else if(!text&&it.types.includes('text/plain'))text=await (await it.getType('text/plain')).text();
   }
   if(!takeClipboard(img,text))setNotice('클립보드가 비어 있습니다. 이카운트 화면을 복사(Ctrl+C)하거나 캡처(Win+Shift+S)한 뒤 다시 누르세요.');
  }catch{
   setNotice('브라우저가 클립보드 읽기를 막았습니다. 주소창 왼쪽 자물쇠 → 클립보드 "허용" 후 다시 누르거나, 화면 아무 곳이나 누르고 Ctrl+V 하세요.');
  }
 }
 const takeRef=useRef(takeClipboard);takeRef.current=takeClipboard;
 useEffect(()=>{
  // 입력 칸이 아닌 곳에서 Ctrl+V: 붙여넣기 칸을 누르지 않아도 바로 읽는다(입력 칸 안의 Ctrl+V는 그 칸에 그대로 들어간다).
  const onPaste=(e:ClipboardEvent)=>{
   const el=e.target as HTMLElement|null;
   if(el?.closest?.('input,textarea,select,[contenteditable="true"]'))return;
   const d=e.clipboardData;if(!d)return;
   const img=[...d.files].find(f=>f.type.startsWith('image/'))||null;
   if(takeRef.current(img,d.getData('text')))e.preventDefault();
  };
  window.addEventListener('paste',onPaste);
  return()=>window.removeEventListener('paste',onPaste);
 },[]);

 async function checkDuplicate(h:ImportHeader){
  setWarn('');
  if(!db||(!h.number&&!h.po))return;
  try{
   const [a,b]=await Promise.all([
    h.number?db.from('mes_ecount_imports').select('po_no').eq('ecount_no',h.number).maybeSingle():Promise.resolve({data:null}),
    h.po?db.from('orders').select('order_no').eq('order_no',h.po).maybeSingle():Promise.resolve({data:null}),
   ]);
   if(a.data)setWarn(`이미 MES에 등록된 이카운트 주문입니다(주문NO ${h.number}, 발주번호 ${(a.data as any).po_no}).`);
   else if(b.data)setWarn(`같은 발주번호(${h.po})의 작업지시서가 이미 있습니다.`);
  }catch{/* 등록할 때 DB에서 다시 확인한다 */}
 }
 function read(text:string){
  // 두 번 나눠 붙여넣기 가능: 주문수정 화면(머리 정보) + 품목 표(이카운트 주문수정 품목 칸은 복사되지 않음).
  // 다른 주문NO가 들어오면 새 주문으로 보고 전부 바꾸고, 같은 주문이면 읽은 칸만 채운다. 품목을 못 읽었으면 기존 품목 유지.
  const r=parseEcountPaste(text);
  setDone(null);
  const other=!!r.header.number&&r.header.number!==header.number;
  const next:ImportHeader=other?r.header:Object.fromEntries((Object.keys(header) as (keyof ImportHeader)[]).map(k=>[k,r.header[k]||header[k]])) as ImportHeader;
  const kept=lines.filter(l=>Object.values(l).some(v=>v.trim()));
  const nextLines=r.lines.length?r.lines:other||!kept.length?[emptyLine()]:kept;
  setHeader(next);
  setLines(nextLines);if(r.lines.length||other)setChecks([]);
  const miss=headFields.filter(([k,,need])=>need&&!next[k]).map(([,l])=>l);
  const itemHint=r.lines.length?'':nextLines.some(l=>l.name.trim())?' 품목은 앞에서 읽은 것을 그대로 둡니다.':
   ' 품목은 이카운트 주문수정 화면에서 복사되지 않습니다. 품목 표를 캡처(Win+Shift+S)해서 붙여넣거나 아래 표에 직접 입력하세요.';
  setNotice(`머리 정보 ${r.found.length}칸, 품목 ${r.lines.length}개를 읽었습니다.`+(miss.length?` 빈 칸(${miss.join(', ')})은 직접 입력하세요.`:'')+itemHint);
  void checkDuplicate(next);
 }
 const setH=(k:keyof ImportHeader,v:string)=>setHeader(old=>({...old,[k]:v}));
 const setL=(i:number,k:keyof ImportLine,v:string)=>{setLines(old=>old.map((l,j)=>j===i?{...l,[k]:k==='unit'?v.toUpperCase():v}:l));setChecks(old=>old.map((c,j)=>j===i?c.filter(f=>f!==k):c));};
 const used=lines.filter(l=>Object.values(l).some(v=>v.trim()));
 const problems=[
  ...headFields.filter(([k,,need])=>need&&!header[k].trim()).map(([,l])=>l+' 없음'),
  ...(used.length?[]:['품목 없음']),
  ...used.flatMap((l,i)=>[
   ...(!l.name.trim()?[`${i+1}번 품목명`]:[]),
   ...(!units.includes(l.unit.trim().toUpperCase())?[`${i+1}번 단위(EA·M·SET)`]:[]),
   ...(!(Number(l.qty)>0)?[`${i+1}번 수량`]:[]),
  ]),
 ];
 async function save(){
  if(!db||busy||problems.length||warn)return;
  if(!window.confirm(`이카운트 주문NO ${header.number} / 발주번호 ${header.po}\n${header.customer} · 품목 ${used.length}개를 MES 발주서로 등록할까요?\n\n※ 이카운트에는 다시 등록(전송)되지 않습니다.`))return;
  setBusy(true);setNotice('등록 중…');
  try{
   const {data,error}=await db.rpc('import_ecount_sales_order',{p_header:header,p_lines:used});
   if(error)throw error;
   const r=data as {id:string;order_no:string};
   setDone({order_no:r.order_no});
   setNotice(`발주번호 ${r.order_no} 등록 완료. 발주서 조회의 "작업지시 전 발주서"에서 작업대기로 보내면 됩니다.`);
   setPaste('');setHeader(emptyHeader());setLines([]);setChecks([]);setWarn('');
  }catch(e:any){setNotice('등록 실패: '+(e?.message||'연결 오류'));}
  finally{setBusy(false);}
 }

 return <section className="oi" aria-label="발주서 등록">
  <div className="oi-head"><strong>발주서 등록</strong><small>이카운트에 등록된 주문을 MES 발주서로 가져옵니다 · 이카운트로는 보내지 않습니다</small></div>
  <div className="oi-paste">
   <label htmlFor="oi-paste-box"><b>1.</b> 이카운트 <b>주문수정</b> 화면에서 <kbd>Ctrl</kbd>+<kbd>A</kbd> → <kbd>Ctrl</kbd>+<kbd>C</kbd> 후, <b>클립보드 붙여넣기</b> 버튼(또는 이 화면에서 <kbd>Ctrl</kbd>+<kbd>V</kbd>)<br/><b>2.</b> 품목은 복사가 안 되니 품목 표를 <b>캡처</b>(<kbd>Win</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>)한 뒤 똑같이 <b>클립보드 붙여넣기</b><small>칸 이름 줄(품목코드·품목명…)까지 보이게 캡처하세요. 화면 확대는 100%가 가장 잘 읽힙니다. 읽은 품목은 꼭 눈으로 확인하세요.</small></label>
   <textarea id="oi-paste-box" value={paste} placeholder="여기에 붙여넣기" disabled={busy}
    onChange={e=>setPaste(e.target.value)} onPaste={e=>{const img=[...e.clipboardData.files].find(f=>f.type.startsWith('image/'))||null;if(takeClipboard(img,e.clipboardData.getData('text')))e.preventDefault();}}/>
   <div className="oi-actions"><button type="button" className="oi-btn" disabled={busy} onClick={()=>void pasteClipboard()}>클립보드 붙여넣기</button>
    <button type="button" className="oi-btn oi-sub" disabled={busy||!paste.trim()} onClick={()=>read(paste)}>내용 읽기</button>
    <button type="button" className="oi-btn oi-sub" disabled={busy} onClick={()=>{setPaste('');setHeader(emptyHeader());setLines([emptyLine()]);setChecks([]);setNotice('직접 입력하세요.');setWarn('');setDone(null);}}>직접 입력</button>
    <label className={'oi-btn oi-sub oi-file'+(busy?' is-disabled':'')}>캡처 파일 선택<input type="file" accept="image/*" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void readImage(f);}}/></label></div>
  </div>
  {notice&&<p className={'oi-notice'+(done?' is-ok':'')} role="status">{notice}</p>}
  {done&&<div className="oi-actions"><button type="button" className="oi-btn" onClick={onDone}>발주서 조회로 이동</button></div>}
  {warn&&<p className="oi-warn" role="alert">{warn}</p>}
  {(lines.length>0)&&<>
   <h3 className="oi-step"><b>2.</b> 내용 확인 (틀린 칸은 고쳐서 등록)</h3>
   <div className="oi-grid">{headFields.map(([k,label,need])=><label key={k} className={'oi-field'+(k==='special'||k==='address'||k==='remark'?' is-wide':'')+(need&&!header[k].trim()?' is-missing':'')}>
    <span>{label}{need&&<i>*</i>}</span>
    {k==='special'?<textarea value={header[k]} disabled={busy} onChange={e=>setH(k,e.target.value)}/>:
     <input type={k==='date'||k==='due'?'date':'text'} value={header[k]} disabled={busy} onChange={e=>setH(k,e.target.value)} onBlur={()=>{if(k==='number'||k==='po')void checkDuplicate(header);}}/>}
   </label>)}</div>
   <div className="oi-table-wrap"><table className="oi-table"><thead><tr><th>No.</th>{lineCols.map(([,l])=><th key={l}>{l}</th>)}<th/></tr></thead>
    <tbody>{lines.map((l,i)=><tr key={i}><td className="oi-no">{i+1}</td>{lineCols.map(([k])=><td key={k} className={'oi-c-'+k+(checks[i]?.includes(k)?' oi-check':'')} title={checks[i]?.includes(k)?'잘못 읽었을 수 있습니다. 확인하세요.':undefined}>
     {k==='unit'?<select value={units.includes(l.unit)?l.unit:''} disabled={busy} onChange={e=>setL(i,k,e.target.value)}><option value="">선택</option>{units.map(u=><option key={u}>{u}</option>)}</select>:
      <input type={k==='due'?'date':'text'} inputMode={k==='qty'||k==='price'?'decimal':undefined} value={l[k]} disabled={busy} onChange={e=>setL(i,k,e.target.value)}/>}
    </td>)}<td><button type="button" className="oi-del" aria-label={`${i+1}번 품목 지우기`} disabled={busy} onClick={()=>{setLines(old=>old.filter((_,j)=>j!==i));setChecks(old=>old.filter((_,j)=>j!==i));}}>✕</button></td></tr>)}</tbody></table></div>
   <div className="oi-actions"><button type="button" className="oi-btn oi-sub" disabled={busy} onClick={()=>setLines(old=>[...old,emptyLine()])}>+ 품목 추가</button></div>
   <h3 className="oi-step"><b>3.</b> 등록</h3>
   {problems.length>0&&<p className="oi-warn">확인 필요: {problems.join(', ')}</p>}
   <div className="oi-actions"><button type="button" className="oi-btn oi-save" disabled={busy||problems.length>0||!!warn} onClick={()=>void save()}>{busy?'등록 중…':'MES 발주서로 등록'}</button></div>
  </>}
 </section>;
}
