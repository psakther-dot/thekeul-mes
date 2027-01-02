import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import {loadCompany,loadSeal,openPrintWindow} from './PurchaseOrder';
import {HALF_ROWS,byCustomer,drawDispatchPreview,fetchPrices,invoiceHtml,invoiceSize,loadSheetHtml,noteKey,writeDispatchPrint,type InvoiceSize,type PrintDoc,type PrintLine} from './dispatchPrint';
import {CARRY_METHODS,PARCEL_TYPES,POWDER_PLACE,dayWord,hasTime,isCarry,methodName,needsInfo,ymdIso,type DispatchMethod,type DispatchRequest} from './dispatchTypes';

// 출고관리 창 모음(2026-12-23 사용자 선택, docs/mockup/dispatch-more.html 1·2·3·5·6·7번). 창 모양은 재고·구매와 같은 sk-pop
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const p2=(n:number)=>String(n).padStart(2,'0');
export const dbErr=(m:string)=>/could not find|does not exist|schema cache/i.test(m)?'출고관리 추가 기능 DB가 아직 적용되지 않았습니다. ('+m+')':m;
type Base={db:SupabaseClient;d:DispatchRequest;lines:PrintLine[];onClose:()=>void;onDone:(msg:string)=>void};
const titleOf=(lines:PrintLine[])=>[[...new Set(lines.map(l=>l.order_no))].filter(Boolean).join(', '),[...new Set(lines.map(l=>l.customer))].filter(Boolean).join(' / ')].filter(Boolean).join(' ');

export function Pop({title,sub,onClose,busy,wide,foot,children,className}:{title:React.ReactNode;sub?:React.ReactNode;onClose:()=>void;busy?:boolean;wide?:boolean;foot:React.ReactNode;children:React.ReactNode;className?:string}){
 const f=useRef(onClose);f.current=onClose;useBackLayer(true,()=>{if(!busy)onClose();});
 useEffect(()=>{if(busy)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopImmediatePropagation();f.current();}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[busy]);
 return <div className="sk-ov" role="presentation" onClick={()=>!busy&&onClose()}><div className={'sk-pop is-form dsp-pop'+(wide?' is-wide':'')+(className?' '+className:'')} role="dialog" aria-modal="true" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>{title}</h3>{sub&&<span className="sk-sub">{sub}</span>}<button type="button" className="sk-x" onClick={onClose} disabled={busy} aria-label="닫기">✕</button></div>
  <div className="sk-pop-b">{children}</div><div className="sk-pop-f">{foot}</div></div></div>;
}

// 2. 차량·송장
const CAR_TYPES=['1톤','2.5톤','3.5톤','5톤','11톤','25톤'];
export function ShipInfoDialog({db,d,lines,all,onClose,onDone}:Base&{all:DispatchRequest[]}){
 const car=isCarry(d.method);
 const[v,setV]=useState({car_no:d.car_no||'',driver_name:d.driver_name||'',driver_phone:d.driver_phone||'',car_type:d.car_type||'',carrier:d.carrier||'',tracking_no:d.tracking_no||'',box_qty:d.box_qty!=null?String(d.box_qty):'',freight_cost:d.freight_cost!=null?String(d.freight_cost):'',freight_payer:d.freight_payer||(car?'우리 회사':/착불/.test(d.parcel_type||'')?'거래처':'우리 회사')});
 const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 const set=(k:keyof typeof v,x:string)=>setV(p=>({...p,[k]:x}));
 const recent=useMemo(()=>{const seen=new Set<string>(),out:DispatchRequest[]=[];
  for(const x of [...all].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))){const k=car?x.car_no:x.carrier;if(x.id===d.id||!k||seen.has(k))continue;seen.add(k);out.push(x);if(out.length>=6)break;}return out;},[all,car,d.id]);
 async function save(){
  const cost=v.freight_cost.replace(/[,\s원]/g,'');if(cost&&!(Number(cost)>=0)){setErr('운임은 숫자로 넣으세요.');return;}
  if(v.box_qty.trim()&&!/^\d+$/.test(v.box_qty.trim())){setErr('박스 수는 숫자로 넣으세요.');return;}
  setBusy(true);setErr('');const {error}=await db.rpc('save_mes_dispatch_info',{p_id:d.id,p:{...v,freight_cost:cost,box_qty:v.box_qty.trim()}});setBusy(false);
  if(error){setErr(dbErr(error.message));return;}onDone(car?'차량 정보를 저장했습니다.':'송장 정보를 저장했습니다.');
 }
 const f=(k:keyof typeof v,label:string,ph='',extra:React.InputHTMLAttributes<HTMLInputElement>={})=><label className="dsp-f"><span>{label}</span><input value={v[k]} placeholder={ph} maxLength={60} onChange={e=>set(k,e.target.value)} {...extra}/></label>;
 return <Pop title={car?'🚚 차량 정보':'📦 송장 정보'} sub={titleOf(lines)} onClose={onClose} busy={busy} foot={<><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>취소</button><button type="button" className="sk-btn pri" onClick={()=>void save()} disabled={busy}>{busy?'저장 중…':'저장'}</button></>}>
  {recent.length>0&&<div><h4>{car?'최근 쓴 차량':'최근 쓴 곳'} (누르면 바로 채워짐)</h4><div className="dsp-chips">{recent.map(x=>{const on=car?v.car_no===x.car_no:v.carrier===x.carrier;return <button key={x.id} type="button" className={'shipment-status-pill'+(on?' active':'')} aria-pressed={on} onClick={()=>setV(p=>car?{...p,car_no:x.car_no||'',driver_name:x.driver_name||'',driver_phone:x.driver_phone||'',car_type:x.car_type||''}:{...p,carrier:x.carrier||''})}>{car?[x.car_no,x.driver_name].filter(Boolean).join(' '):x.carrier}</button>;})}</div></div>}
  <div className="dsp-form">
   {car?<>{f('car_no','차량번호','12가 3456',{autoFocus:true})}{f('driver_name','기사 이름')}{f('driver_phone','연락처','010-0000-0000',{inputMode:'tel'})}{f('car_type','차 종류','5톤',{list:'dsp-cartypes'})}<datalist id="dsp-cartypes">{CAR_TYPES.map(t=><option key={t} value={t}/>)}</datalist></>
   :<>{f('carrier','택배사·화물','',{autoFocus:true})}{f('tracking_no','송장번호')}{f('box_qty','박스 수','',{inputMode:'numeric'})}</>}
   {f('freight_cost','운임(원)','',{inputMode:'numeric'})}
   <label className="dsp-f"><span>운임 부담</span><select value={v.freight_payer} onChange={e=>set('freight_payer',e.target.value)}><option value="">안 정함</option><option>우리 회사</option><option>거래처</option></select></label>
  </div>
  <p className="sk-sub">출고완료한 뒤에도 고칠 수 있습니다. 운임은 "우리 회사" 부담만 출고 현황에 더합니다.</p>
  {err&&<p className="sk-warn" role="alert">{err}</p>}
 </Pop>;
}

// 출고요청 없이 바로 출고완료한 기록에 출고방식·주소·차량을 나중에 넣기(2026-12-29 사용자 요청). 수량·재고는 안 바뀜
export function DirectInfoDialog({db,d,lines,all,onClose,onDone}:Base&{all:DispatchRequest[]}){
 const first=needsInfo(d),t=!first&&d.unload_at?new Date(d.unload_at):null;
 const[kind,setKind]=useState(first?'':isCarry(d.method)?d.method:d.parcel_type||'현불택배');const car=isCarry(kind),truck=kind==='vehicle';
 const[v,setV]=useState({address:d.address==='-'?'':d.address,date:t?ymdIso(d.unload_at):ymdIso(d.dispatched_at),time:t&&hasTime(d)?`${p2(t.getHours())}:${p2(t.getMinutes())}`:'',unload_type:d.unload_type||'',sender_info:d.sender_info||'',recipient_info:d.recipient_info||'',
  car_no:d.car_no||'',driver_name:d.driver_name||'',driver_phone:d.driver_phone||'',car_type:d.car_type||'',carrier:d.carrier||'',tracking_no:d.tracking_no||'',box_qty:d.box_qty!=null?String(d.box_qty):'',freight_cost:d.freight_cost!=null?String(d.freight_cost):'',freight_payer:d.freight_payer||''});
 const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 const set=(k:keyof typeof v,x:string)=>setV(p=>({...p,[k]:x}));
 const recent=useMemo(()=>{const seen=new Set<string>(),out:DispatchRequest[]=[];
  for(const x of [...all].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))){if(x.id===d.id||!x.car_no||seen.has(x.car_no))continue;seen.add(x.car_no);out.push(x);if(out.length>=6)break;}return out;},[all,d.id]);
 // 운임 부담은 고른 출고방식에 맞춰 먼저 채움(착불=거래처)
 const pick=(k:string)=>{setKind(k);setV(p=>k==='powder'?{...p,address:POWDER_PLACE}:p.address===POWDER_PLACE?{...p,address:['-',POWDER_PLACE].includes(d.address)?'':d.address}:p);set('freight_payer',/착불/.test(k)?'거래처':'우리 회사');};
 async function save(){
  const cost=v.freight_cost.replace(/[,\s원]/g,'');
  if(!kind){setErr('출고방식을 고르세요.');return;}
  if(!v.address.trim()){setErr('주소를 넣으세요.');return;}
  if(truck&&(!v.date||!v.time)){setErr('하차 날짜와 시간을 넣으세요.');return;}
  if(car&&!v.date){setErr(dayWord(kind)+' 날짜를 넣으세요.');return;}
  if(truck&&!v.unload_type){setErr('도착 구분(당착/야상)을 고르세요.');return;}
  if(!car&&(!v.sender_info.trim()||!v.recipient_info.trim())){setErr('발화주·수화주를 넣으세요.');return;}
  if(cost&&!(Number(cost)>=0)){setErr('운임은 숫자로 넣으세요.');return;}
  if(!car&&v.box_qty.trim()&&!/^\d+$/.test(v.box_qty.trim())){setErr('박스 수는 숫자로 넣으세요.');return;}
  const {date,time,...rest}=v;setBusy(true);setErr('');
  const {error}=await db.rpc('fill_mes_direct_dispatch',{p_id:d.id,p:{...rest,method:car?kind:'parcel',parcel_type:car?null:kind,unload_at:car?new Date(`${date}T${time||'00:00'}`).toISOString():null,unload_type:truck?v.unload_type:null,freight_cost:cost,box_qty:car?'':v.box_qty.trim()}});
  setBusy(false);if(error){setErr(dbErr(error.message));return;}onDone('출고 정보를 저장했습니다.');
 }
 const f=(k:keyof typeof v,label:string,ph='',extra:React.InputHTMLAttributes<HTMLInputElement>={})=><label className="dsp-f"><span>{label}</span><input value={v[k]} placeholder={ph} maxLength={60} onChange={e=>set(k,e.target.value)} {...extra}/></label>;
 const area=(k:keyof typeof v,label:string,ph='')=><label className="dsp-f full"><span>{label}</span><textarea value={v[k]} maxLength={1000} placeholder={ph} onChange={e=>set(k,e.target.value)}/></label>;
 return <Pop wide title={first?'✏️ 출고 정보 넣기':'✏️ 출고 정보 고치기'} sub={titleOf(lines)} onClose={onClose} busy={busy} foot={<><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>취소</button><button type="button" className="sk-btn pri" onClick={()=>void save()} disabled={busy}>{busy?'저장 중…':'저장'}</button></>}>
  <p className="sk-sub">출고요청 없이 바로 출고완료한 건입니다. 실제로 나간 방법을 넣으세요. 수량과 재고는 바뀌지 않습니다.</p>
  <div><h4>출고방식</h4><div className="dsp-chips" role="group" aria-label="출고방식">{[...CARRY_METHODS,...PARCEL_TYPES.map(x=>[x,x])].map(([k,n])=><button key={k} type="button" className={'shipment-status-pill'+(kind===k?' active':'')} aria-pressed={kind===k} onClick={()=>pick(k)}>{n}</button>)}</div></div>
  {!!kind&&<>
  <div className="dsp-form">
   {area('address',kind==='powder'?'입고 장소':'주소','받는 곳 주소')}
   {car?<>{truck&&<><label className="dsp-f"><span>도착 구분</span><select value={v.unload_type} onChange={e=>set('unload_type',e.target.value)}><option value="">고르세요</option><option value="당착">당착 (당일 도착)</option><option value="야상">야상 (야간 상차)</option></select></label><span/></>}
    {f('date',dayWord(kind)+' 날짜','',{type:'date'})}{f('time',dayWord(kind)+' 시간'+(truck?'':' (안 정해도 됨)'),'',{type:'time'})}</>
   :<>{area('sender_info','발화주 정보','업체명 / 담당자 / 연락처')}{area('recipient_info','수화주 정보','업체명 / 담당자 / 연락처')}</>}
  </div>
  {car&&recent.length>0&&<div><h4>최근 쓴 차량 (누르면 바로 채워짐)</h4><div className="dsp-chips">{recent.map(x=><button key={x.id} type="button" className={'shipment-status-pill'+(v.car_no===x.car_no?' active':'')} aria-pressed={v.car_no===x.car_no} onClick={()=>setV(p=>({...p,car_no:x.car_no||'',driver_name:x.driver_name||'',driver_phone:x.driver_phone||'',car_type:x.car_type||''}))}>{[x.car_no,x.driver_name].filter(Boolean).join(' ')}</button>)}</div></div>}
  <h4>{car?'차량':'송장'} · 운임 (모르면 비워 두세요)</h4>
  <div className="dsp-form">
   {car?<>{f('car_no','차량번호','12가 3456')}{f('driver_name','기사 이름')}{f('driver_phone','연락처','010-0000-0000',{inputMode:'tel'})}{f('car_type','차 종류','5톤',{list:'dsp-cartypes'})}<datalist id="dsp-cartypes">{CAR_TYPES.map(x=><option key={x} value={x}/>)}</datalist></>
   :<>{f('carrier','택배사·화물')}{f('tracking_no','송장번호')}{f('box_qty','박스 수','',{inputMode:'numeric'})}</>}
   {f('freight_cost','운임(원)','',{inputMode:'numeric'})}
   <label className="dsp-f"><span>운임 부담</span><select value={v.freight_payer} onChange={e=>set('freight_payer',e.target.value)}><option value="">안 정함</option><option>우리 회사</option><option>거래처</option></select></label>
  </div></>}
  {err&&<p className="sk-warn" role="alert">{err}</p>}
 </Pop>;
}

// 7. 요청 수정
export function EditDialog({db,d,lines,onClose,onDone,maxOf}:Base&{maxOf:(lineId:string,cur:number)=>number}){
 const t=d.unload_at?new Date(d.unload_at):null;
 const[method,setMethod]=useState(d.method);const[ptype,setPtype]=useState(d.parcel_type||'현불택배');const[addr,setAddr]=useState(d.address);
 const[date,setDate]=useState(ymdIso(d.unload_at));const[time,setTime]=useState(t&&hasTime(d)?`${p2(t.getHours())}:${p2(t.getMinutes())}`:'');const[utype,setUtype]=useState(d.unload_type||'');
 const[send,setSend]=useState(d.sender_info||'');const[recv,setRecv]=useState(d.recipient_info||'');
 const[items,setItems]=useState(lines.map(l=>({...l,q:String(l.qty)})));
 const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 async function save(){
  if(!addr.trim()){setErr('주소를 넣으세요.');return;}
  if(method==='vehicle'&&(!date||!time)){setErr('하차 날짜와 시간을 넣으세요.');return;}
  if(isCarry(method)&&!date){setErr(dayWord(method)+' 날짜를 넣으세요.');return;}
  if(method==='vehicle'&&!utype){setErr('도착 구분(당착/야상)을 고르세요.');return;}
  if(method==='parcel'&&(!send.trim()||!recv.trim())){setErr('발화주·수화주를 넣으세요.');return;}
  const bad=items.find(i=>!(Number(i.q)>0)||Number(i.q)>maxOf(i.line_id,i.qty));if(bad){setErr(`${bad.item_name}: 수량은 0보다 크고 ${fmt(maxOf(bad.line_id,bad.qty))} ${bad.unit}까지입니다.`);return;}
  setBusy(true);setErr('');
  const {data,error}=await db.rpc('edit_mes_dispatch_request',{p_id:d.id,p:{method,parcel_type:method==='parcel'?ptype:null,address:addr.trim(),unload_at:isCarry(method)?new Date(`${date}T${time||'00:00'}`).toISOString():null,unload_type:method==='vehicle'?utype:null,sender_info:send.trim(),recipient_info:recv.trim(),items:items.map(i=>({line_id:i.line_id,qty:Number(i.q)}))}});
  setBusy(false);if(error){setErr(dbErr(error.message));return;}
  const n=((data||[]) as unknown[]).length;onDone(n?`출고요청을 고쳤습니다(${n}가지).${d.status==='confirmed'?' 출고팀 목록에 "수정됨"이 붙습니다.':''}`:'바뀐 것이 없습니다.');
 }
 return <Pop wide title="✏️ 출고요청 수정" sub={titleOf(lines)} onClose={onClose} busy={busy} foot={<><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>취소</button><button type="button" className="sk-btn pri" onClick={()=>void save()} disabled={busy}>{busy?'저장 중…':'저장'}</button></>}>
  <div className="dsp-form">
   <label className="dsp-f"><span>출고방식</span><select value={isCarry(method)?method:ptype} onChange={e=>{const v=e.target.value;setAddr(a=>v==='powder'?POWDER_PLACE:a===POWDER_PLACE?(d.address===POWDER_PLACE?'':d.address):a);if(isCarry(v))setMethod(v as DispatchMethod);else{setMethod('parcel');setPtype(v);}}}>{CARRY_METHODS.map(([k,n])=><option key={k} value={k}>{n}</option>)}{PARCEL_TYPES.map(x=><option key={x}>{x}</option>)}</select></label>
   {isCarry(method)?<>{method==='vehicle'&&<label className="dsp-f"><span>도착 구분</span><select value={utype} onChange={e=>setUtype(e.target.value)}><option value="">고르세요</option><option value="당착">당착 (당일 도착)</option><option value="야상">야상 (야간 상차)</option></select></label>}
    <label className="dsp-f"><span>{dayWord(method)} 날짜</span><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label className="dsp-f"><span>{dayWord(method)} 시간{method!=='vehicle'&&' (안 정해도 됨)'}</span><input type="time" value={time} onChange={e=>setTime(e.target.value)}/></label></>
   :<><label className="dsp-f full"><span>발화주 정보</span><textarea value={send} onChange={e=>setSend(e.target.value)}/></label><label className="dsp-f full"><span>수화주 정보</span><textarea value={recv} onChange={e=>setRecv(e.target.value)}/></label></>}
   <label className="dsp-f full"><span>{method==='powder'?'입고 장소':'주소'}</span><textarea value={addr} maxLength={1000} onChange={e=>setAddr(e.target.value)}/></label>
  </div>
  <table className="dsp-tb"><colgroup><col/><col style={{width:110}}/><col style={{width:130}}/><col style={{width:60}}/></colgroup><thead><tr><th>품목</th><th className="num">넣을 수 있는</th><th className="num">수량</th><th>빼기</th></tr></thead><tbody>{items.map((i,x)=><tr key={i.line_id}><td><b>{i.item_name}</b> {i.spec}<small>{i.order_no} {i.customer}</small></td><td className="num">{fmt(maxOf(i.line_id,i.qty))} {i.unit}</td><td className="num"><input className="dsp-q" inputMode="decimal" aria-label={i.item_name+' 수량'} value={i.q} onChange={e=>setItems(p=>p.map((y,z)=>z===x?{...y,q:e.target.value}:y))}/></td><td className="c"><button type="button" className="sk-btn sm" disabled={items.length<2} aria-label={i.item_name+' 빼기'} onClick={()=>setItems(p=>p.filter((_,z)=>z!==x))}>✕</button></td></tr>)}</tbody></table>
  <p className="sk-sub">품목을 더 넣으려면 발주서 조회에서 품목을 고르고 [출고요청] → [기존 요청에 추가]를 쓰세요(출고팀 확인 전만).</p>
  {err&&<p className="sk-warn" role="alert">{err}</p>}
 </Pop>;
}

// 3. 출고완료 되돌리기
export function UndoDialog({db,d,lines,onClose,onDone}:Base){
 const[reason,setReason]=useState('');const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 const[pre,setPre]=useState<{stock:{n:string;q:number;u:string}[];auto:number;who:string}|null>(null);
 useEffect(()=>{let live=true;void(async()=>{
  const[a,b,c]=await Promise.all([db.from('mes_stock_moves').select('item_id,qty,mes_stock_items(item_name,spec,unit)').eq('dispatch_request_id',d.id),db.from('mes_line_ready').select('line_id,ready_at').in('line_id',lines.map(l=>l.line_id)),db.rpc('get_mes_dispatch_detail',{p_id:d.id})]);
  if(!live)return;const m=new Map<string,{n:string;q:number;u:string}>();
  for(const x of (a.data||[]) as unknown as {item_id:string;qty:number;mes_stock_items:{item_name:string;spec:string;unit:string}|null}[]){const g=m.get(x.item_id)||{n:[x.mes_stock_items?.item_name,x.mes_stock_items?.spec].filter(Boolean).join(' '),q:0,u:x.mes_stock_items?.unit||''};g.q-=Number(x.qty);m.set(x.item_id,g);}
  setPre({stock:[...m.values()].filter(x=>x.q>0),auto:((b.data||[]) as {ready_at:string}[]).filter(x=>x.ready_at===d.dispatched_at).length,who:(c.data as {done_by?:string}|null)?.done_by||''});
 })();return()=>{live=false;};},[db,d.id]);// eslint-disable-line react-hooks/exhaustive-deps
 async function go(){
  setBusy(true);setErr('');const {data,error}=await db.rpc(d.direct?'undo_mes_direct_dispatch':'undo_mes_dispatch',{p_id:d.id,p_reason:reason.trim()});setBusy(false);
  if(error){setErr(dbErr(error.message));return;}
  onDone(d.direct?'바로 출고한 기록을 취소하고 발주서를 진행중으로 되돌렸습니다.':'출고완료를 되돌려 진행중으로 바꿨습니다.'+((data as {order_shipped?:boolean})?.order_shipped?' 발주서는 아직 "완료"로 표시돼 있습니다. 필요하면 발주서 조회에서 진행중으로 바꾸세요.':''));
 }
 const t=d.dispatched_at?new Date(d.dispatched_at):null;
 return <Pop title="↩ 출고완료를 되돌릴까요?" onClose={onClose} busy={busy} foot={<><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose} disabled={busy}>닫기</button><button type="button" className="sk-btn dsp-red" onClick={()=>void go()} disabled={busy||reason.trim().length<2}>{busy?'되돌리는 중…':'되돌리기'}</button></>}>
  <p><b>{titleOf(lines)}</b>{t&&` · ${p2(t.getMonth()+1)}-${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())} ${pre?.who?pre.who+' ':''}출고완료`}</p>
  <div className="dsp-hist"><div><span>출고요청</span><b>{d.direct?'출고완료 → 취소 · 발주서는 진행중으로':'출고완료 → 진행중'}</b></div>
   {!pre?<div><span>불러오는 중…</span></div>:<>{pre.stock.map((s,i)=><div key={i}><span>재고 {s.n}</span><b className="dsp-up">+{fmt(s.q)} {s.u} 돌아옴 · 예약 다시 잡음</b></div>)}
    {!pre.stock.length&&<div><span>재고</span><b>바뀌는 것 없음</b></div>}
    <div><span>품목 완료 표시</span><b>{pre.auto?`출고 때 자동으로 된 ${pre.auto}품목만 풀림`:'바뀌는 것 없음'}</b></div></>}
   {!!d.load_before?.length&&<div><span>덜 실은 수량</span><b>처음 요청한 수량으로 돌아감</b></div>}</div>
  <label className="dsp-f full"><span>되돌리는 이유 (필수)</span><input autoFocus value={reason} maxLength={500} placeholder="예: 다른 발주서를 잘못 누름" onChange={e=>setReason(e.target.value)}/></label>
  {err&&<p className="sk-warn" role="alert">{err}</p>}
 </Pop>;
}

// 5. 상차 확인
export function LoadDialog({db,d,lines,onClose,onDone,onPhotos}:Base&{onPhotos:()=>void}){
 const[rows,setRows]=useState(lines.map(l=>({...l,ok:false,q:String(l.qty)})));
 const[busy,setBusy]=useState(false);const[err,setErr]=useState('');const[cam,setCam]=useState('');const[camBusy,setCamBusy]=useState(false);
 const up=(i:number,p:Partial<(typeof rows)[number]>)=>setRows(r=>r.map((x,j)=>j===i?{...x,...p}:x));
 const step=(i:number,n:number)=>{const r=rows[i];const q=Math.min(r.qty,Math.max(0,(Number(r.q)||0)+n));up(i,{q:String(q),ok:q>0});};
 const t=d.unload_at?new Date(d.unload_at):null;const done=rows.filter(r=>r.ok).length;
 async function go(){
  const bad=rows.find(r=>r.ok&&(!(Number(r.q)>=0)||r.q.trim()===''||Number(r.q)>r.qty));if(bad){setErr(`${bad.item_name}: 실은 수량은 0부터 ${fmt(bad.qty)}까지입니다.`);return;}
  const send=rows.map(r=>({line_id:r.line_id,qty:r.ok?Number(r.q):0}));
  if(!send.some(s=>s.qty>0)){setErr('실은 품목이 없습니다. 실은 품목을 눌러 체크하세요.');return;}
  const left=rows.filter((r,i)=>send[i].qty===0),part=rows.filter((r,i)=>send[i].qty>0&&send[i].qty<r.qty);
  const ask=(left.length?`안 싣고 출고하는 품목 ${left.length}개:\n${left.map(r=>'- '+r.item_name+' '+r.spec).join('\n')}\n\n`:'')+(part.length?`덜 실은 품목 ${part.length}개:\n${part.map(r=>`- ${r.item_name} ${r.spec}: ${fmt(Number(r.q))} / ${fmt(r.qty)} ${r.unit}`).join('\n')}\n\n`:'');
  if(!window.confirm((ask?ask+'못 실은 수량은 출고 안 된 것으로 남아 다시 요청할 수 있습니다.\n\n':'')+'실은 수량대로 출고완료할까요?'))return;
  setBusy(true);setErr('');const {error}=await db.rpc('ship_mes_dispatch',{p_id:d.id,p_items:send});setBusy(false);
  if(error){setErr(dbErr(error.message));return;}onDone('실은 수량대로 출고완료했습니다.'+(ask?' 못 실은 수량은 다시 출고요청할 수 있습니다.':''));
 }
 async function shoot(files:FileList|null){if(!files?.length)return;setCamBusy(true);const r=await uploadPhotos(db,d.id,'상차',files);setCamBusy(false);setCam(r.err||`상차 사진 ${r.ok}장을 올렸습니다.`);if(r.ok)onPhotos();}
 return <Pop wide className="dsp-load" title="상차 확인" sub={<>{isCarry(d.method)?[d.method==='vehicle'?d.car_no||'차량 미정':[methodName(d),d.car_no].filter(Boolean).join(' '),d.unload_type,t&&`${p2(t.getMonth()+1)}-${p2(t.getDate())}`+(hasTime(d)?` ${p2(t.getHours())}:${p2(t.getMinutes())}`:'')].filter(Boolean).join(' · '):[d.parcel_type,d.carrier].filter(Boolean).join(' · ')} <b className="dsp-cnt">{done} / {rows.length} 실음</b></>} onClose={onClose} busy={busy||camBusy}
  foot={<><label className={'sk-btn dsp-cam'+(camBusy?' is-off':'')}>📷 {camBusy?'올리는 중…':'사진 찍기'}<input type="file" accept="image/*" capture="environment" disabled={camBusy||busy} onChange={e=>{void shoot(e.target.files).then(()=>{});e.target.value='';}}/></label><button type="button" className="sk-btn" disabled={busy} onClick={()=>setRows(r=>r.map(x=>({...x,ok:true,q:Number(x.q)>0?x.q:String(x.qty)})))}>전부 실음</button><span className="sk-fill"/><button type="button" className="sk-btn grn" disabled={busy} onClick={()=>void go()}>{busy?'처리 중…':'실은 수량대로 출고완료'}</button></>}>
  <table className="dsp-tb dsp-touch"><colgroup><col style={{width:72}}/><col/><col style={{width:100}}/><col style={{width:250}}/></colgroup><thead><tr><th>실음</th><th>품목</th><th className="num">요청</th><th>실은 수량</th></tr></thead><tbody>{rows.map((r,i)=>{const n=Number(r.q)||0;return <tr key={r.line_id} className={r.ok?(n<r.qty?'is-part':'is-ok'):''}>
   <td className="c"><button type="button" className={'dsp-ck'+(r.ok?' on':'')} aria-pressed={r.ok} aria-label={r.item_name+' 실음'} onClick={()=>up(i,{ok:!r.ok,q:!r.ok&&!(n>0)?String(r.qty):r.q})}>{r.ok?'✓':''}</button></td>
   <td><b>{r.item_name}</b> {r.spec}<small>{r.order_no} {r.customer}</small></td><td className="num">{fmt(r.qty)} {r.unit}</td>
   <td><span className="dsp-step"><button type="button" aria-label="하나 줄이기" onClick={()=>step(i,-1)}>−</button><input inputMode="decimal" aria-label={r.item_name+' 실은 수량'} value={r.q} onChange={e=>up(i,{q:e.target.value,ok:Number(e.target.value)>0})}/><button type="button" aria-label="하나 늘리기" onClick={()=>step(i,1)}>＋</button></span>{r.ok&&n<r.qty&&<span className="mes-due-tag is-late">{fmt(r.qty-n)} 남음</span>}</td></tr>;})}</tbody></table>
  {cam&&<p className="sk-sub" role="status">{cam}</p>}{err&&<p className="sk-warn" role="alert">{err}</p>}
 </Pop>;
}

// 6. 사진: 긴 쪽 1600px JPEG로 줄여 비공개 저장소에
export const BUCKET='mes-dispatch-photos';
const newId=()=>{if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));return [...b].map(x=>x.toString(16).padStart(2,'0')).join('');};
async function shrink(file:File):Promise<Blob>{
 const src=URL.createObjectURL(file);
 try{const img=await new Promise<HTMLImageElement>((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error('사진을 읽지 못했습니다(JPG·PNG로 올려 주세요).'));i.src=src;});
  const k=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k));
  const g=c.getContext('2d')!;g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);
  return await new Promise<Blob>((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error('사진을 줄이지 못했습니다.')),'image/jpeg',.82));
 }finally{URL.revokeObjectURL(src);}
}
export async function uploadPhotos(db:SupabaseClient,id:string,kind:'상차'|'인수증',files:FileList|File[]){
 let ok=0,err='';
 for(const f of Array.from(files)){const path=`${id}/${newId()}.jpg`;
  try{const {error}=await db.storage.from(BUCKET).upload(path,await shrink(f),{contentType:'image/jpeg',upsert:false});if(error)throw error;
   const r=await db.rpc('add_mes_dispatch_photo',{p_request_id:id,p_kind:kind,p_path:path});if(r.error){await db.storage.from(BUCKET).remove([path]);throw r.error;}ok++;
  }catch(e){err='사진 올리기 실패: '+dbErr((e as Error).message);break;}}
 return {ok,err};
}
export type Photo={id:string;kind:'상차'|'인수증';path:string;at:string;by:string;mine:boolean};
export function PhotoPanel({db,id,photos,canAdd,isAdmin,onChanged}:{db:SupabaseClient;id:string;photos:Photo[];canAdd:boolean;isAdmin:boolean;onChanged:()=>void}){
 const[urls,setUrls]=useState<Record<string,string>>({});const[tab,setTab]=useState<'all'|'상차'|'인수증'>('all');const[busy,setBusy]=useState(false);const[msg,setMsg]=useState('');const[big,setBig]=useState<Photo|null>(null);
 const key=photos.map(p=>p.path).join('|');
 useEffect(()=>{if(!photos.length){setUrls({});return;}let live=true;void db.storage.from(BUCKET).createSignedUrls(photos.map(p=>p.path),3600).then(({data,error})=>{if(!live)return;if(error){setMsg('사진 불러오기 실패: '+error.message);return;}setUrls(Object.fromEntries((data||[]).filter(x=>x.signedUrl&&x.path).map(x=>[x.path!,x.signedUrl||''])));});return()=>{live=false;};},[db,key]);// eslint-disable-line react-hooks/exhaustive-deps
 useBackLayer(!!big,()=>setBig(null));
 useEffect(()=>{if(!big)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopImmediatePropagation();setBig(null);}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[big]);
 async function add(kind:'상차'|'인수증',files:FileList|null){if(!files?.length)return;const list=Array.from(files);setBusy(true);setMsg('');const r=await uploadPhotos(db,id,kind,list);setBusy(false);setMsg(r.err||`${kind} 사진 ${r.ok}장을 올렸습니다.`);if(r.ok)onChanged();}
 async function del(p:Photo){if(!window.confirm(`이 ${p.kind} 사진을 지울까요? 되돌릴 수 없습니다.`))return;setBusy(true);const {data,error}=await db.rpc('delete_mes_dispatch_photo',{p_id:p.id});if(!error&&data)await db.storage.from(BUCKET).remove([String(data)]);setBusy(false);setMsg(error?'지우기 실패: '+dbErr(error.message):'사진을 지웠습니다.');setBig(null);onChanged();}
 const when=(s:string)=>{const t=new Date(s);return `${p2(t.getMonth()+1)}-${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())}`;};
 const list=photos.filter(p=>tab==='all'||p.kind===tab);
 return <div className="dsp-photos"><div className="dsp-ph-h"><h4>출고 사진 · 인수증 {photos.length}장</h4>
   {photos.length>0&&<span className="dsp-chips">{(['all','상차','인수증'] as const).map(k=><button key={k} type="button" className={'shipment-status-pill'+(tab===k?' active':'')} aria-pressed={tab===k} onClick={()=>setTab(k)}>{k==='all'?'전체':k} <span className="shipment-pill-count">{k==='all'?photos.length:photos.filter(p=>p.kind===k).length}</span></button>)}</span>}
   <span className="sk-fill"/>{canAdd&&(['상차','인수증'] as const).map(k=><label key={k} className={'sk-btn sm dsp-cam'+(busy?' is-off':'')}>📷 {k} 올리기<input type="file" accept="image/*" multiple disabled={busy} onChange={e=>{void add(k,e.target.files);e.target.value='';}}/></label>)}</div>
  {busy&&<p className="sk-sub">처리 중…</p>}{msg&&<p className={/실패/.test(msg)?'sk-warn':'sk-sub'} role="status">{msg}</p>}
  {list.length>0&&<div className="dsp-ph-grid">{list.map(p=><button key={p.id} type="button" onClick={()=>setBig(p)} title="크게 보기">{urls[p.path]?<img src={urls[p.path]} alt={p.kind+' 사진'} loading="lazy"/>:<i/>}<b>{p.kind}</b><small>{when(p.at)} {p.by}</small></button>)}</div>}
  {big&&<div className="sk-ov dsp-big" role="presentation" onClick={()=>setBig(null)}><div onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-label="사진 크게 보기">{urls[big.path]&&<img src={urls[big.path]} alt={big.kind+' 사진'}/>}<p><b>{big.kind}</b> {when(big.at)} {big.by}<span className="sk-fill"/>{(big.mine||isAdmin)&&<button type="button" className="sk-btn sm dsp-redt" disabled={busy} onClick={()=>void del(big)}>지우기</button>}<button type="button" className="sk-btn sm" onClick={()=>setBig(null)}>닫기</button></p></div></div>}
 </div>;
}

// 1. 인쇄
export function PrintDialog({db,docs,canInvoice,onClose}:{db:SupabaseClient;canInvoice:boolean;docs:PrintDoc[];onClose:()=>void}){
 const[kind,setKind]=useState<'inv'|'load'>(canInvoice?'inv':'load');const[money,setMoney]=useState(false);const[size,setSize]=useState<InvoiceSize>('auto');const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 // 적요는 사내 메모가 섞여 있어 처음에는 모두 빼 둠. 미리보기에는 줄을 그어 보이고, 눌러서 한 줄씩 넣음
 const noteAll=useMemo(()=>docs.flatMap(x=>x.lines.filter(l=>l.note?.trim()).map(l=>noteKey(x,l))),[docs]);const[notes,setNotes]=useState<ReadonlySet<string>>(()=>new Set());
 const[data,setData]=useState<{company:Awaited<ReturnType<typeof loadCompany>>;prices:Awaited<ReturnType<typeof fetchPrices>>;seal:string}|null>(null);
 useEffect(()=>{let live=true;void Promise.all([loadCompany(db),fetchPrices(db,[...new Set(docs.flatMap(x=>x.lines.map(l=>l.line_id)))]),canInvoice?loadSeal(db):'']).then(([company,prices,seal])=>{if(live)setData({company,prices,seal});});return()=>{live=false;};},[db]);// eslint-disable-line react-hooks/exhaustive-deps
 const kinds=docs.flatMap(x=>byCustomer(x.lines).map(g=>invoiceSize(g.ls.length,size))),nHalf=kinds.filter(k=>k==='half').length,nFull=kinds.length-nHalf,tooMany=size==='half'&&docs.some(x=>byCustomer(x.lines).some(g=>g.ls.length>HALF_ROWS));
 const has=!!data&&Object.values(data.prices).some(p=>p.unit_price||p.amount);
 const html=(preview:boolean)=>!data?'':docs.map(x=>kind==='inv'?invoiceHtml(x,data.company,money&&has?data.prices:null,size,data.seal,notes,preview):loadSheetHtml(x)).join('');
 const frame=useRef<HTMLIFrameElement>(null);const[ready,setReady]=useState(false);const close=useRef(onClose);close.current=onClose;
 const body=html(true);
 useEffect(()=>{const f=frame.current;if(!f||!body||!ready)return;const draw=()=>{if(f.contentDocument)drawDispatchPreview(f.contentDocument,body,kind,f.clientWidth-16);};draw();const o=new ResizeObserver(draw);o.observe(f);return()=>o.disconnect();},[body,kind,ready]);
 useEffect(()=>{const d=frame.current?.contentDocument;if(!d)return;
  const click=(e:MouseEvent)=>{const t=e.target as Element|null,one=t?.closest?.('[data-note]')?.getAttribute('data-note');
   if(one)setNotes(p=>{const n=new Set(p);if(!n.delete(one))n.add(one);return n;});else if(t?.closest?.('[data-note-all]'))setNotes(p=>new Set(p.size?[]:noteAll));};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close.current();};
  d.addEventListener('click',click);d.addEventListener('keydown',key);return()=>{d.removeEventListener('click',click);d.removeEventListener('keydown',key);};},[noteAll,ready]);
 function print(){if(!data)return;setBusy(true);const w=openPrintWindow();
  if(!writeDispatchPrint(w,(kind==='inv'?'거래명세서 ':'상차표 ')+titleOf(docs[0].lines),html(false),kind)){setErr('인쇄 창이 막혔습니다. 브라우저에서 팝업을 허용해 주세요.');setBusy(false);return;}onClose();}
 const pill=(t:string,on:boolean,go:()=>void,off=false)=><button key={t} type="button" className={'shipment-status-pill'+(on?' active':'')} aria-pressed={on} disabled={off} onClick={go}>{t}</button>;
 return <Pop className="dsp-prt" title="🖨 인쇄" sub={docs.length>1?`출고요청 ${docs.length}건`:titleOf(docs[0].lines)} onClose={onClose} busy={busy} foot={<><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onClose}>취소</button><button type="button" className="sk-btn pri" disabled={!data||busy} onClick={print}>{data?'인쇄':'불러오는 중…'}</button></>}>
  <div className="dsp-prt-opt">
   <div className="dsp-pick" role="group" aria-label="무엇을 인쇄할까요">{([['inv','거래명세서','거래처용'],['load','상차표','싣는 사람용']] as const).filter(x=>canInvoice||x[0]!=='inv').map(([k,t,s])=><button key={k} type="button" className={kind===k?'on':''} aria-pressed={kind===k} onClick={()=>setKind(k)}><b>{t}</b><small>{s}</small></button>)}</div>
   {kind==='inv'&&<>
    <div className="dsp-prt-g" role="group" aria-label="양식"><h4>양식</h4><div className="dsp-chips">{([['auto','자동'],['half','두 장짜리'],['full','한 장짜리']] as const).map(([k,t])=>pill(t,size===k,()=>setSize(k)))}</div>
     <small className="sk-sub">{size==='auto'?`${HALF_ROWS}품목까지 두 장짜리, 넘으면 한 장짜리 → ${kinds.length===1?(nHalf?'두 장짜리로 인쇄':'한 장짜리로 인쇄'):[nHalf&&`두 장짜리 ${nHalf}건`,nFull&&`한 장짜리 ${nFull}건`].filter(Boolean).join(', ')}`:size==='half'?'A4 한 장에 똑같은 것 2개, 가운데를 잘라서 씀'+(tooMany?` · ${HALF_ROWS}품목이 넘으면 다음 종이로 이어짐`:''):'A4 한 장에 1개'}</small></div>
    <div className="dsp-prt-g" role="group" aria-label="금액"><h4>금액</h4><div className="dsp-chips">{pill('금액 넣기',money&&has,()=>setMoney(true),!has)}{pill('금액 빼기',!money||!has,()=>setMoney(false))}</div>{data&&!has&&<small className="sk-sub">등록된 단가가 없거나 단가를 볼 권한이 없습니다.</small>}</div>
    <div className="dsp-prt-g" role="group" aria-label="적요"><h4>적요</h4>{noteAll.length?<><div className="dsp-chips">{pill('모두 넣기',notes.size===noteAll.length,()=>setNotes(new Set(noteAll)))}{pill('모두 빼기',!notes.size,()=>setNotes(new Set()))}</div>
     <small className="sk-sub">적요 {noteAll.length}개 중 <b>{notes.size}개 인쇄</b>. 종이의 적요 칸을 누르면 그 줄만 넣거나 뺍니다. 줄 그은 적요는 인쇄되지 않습니다.</small></>:<small className="sk-sub">이 건에는 적요가 없습니다.</small>}</div></>}
   {kind==='inv'&&data&&!data.company.name&&<p className="sk-warn">우리 회사 정보가 비어 있습니다. 구매 → 구매발주서의 [회사 정보]에서 한 번 넣으세요.</p>}
   {err&&<p className="sk-warn" role="alert">{err}</p>}
  </div>
  <div className="dsp-prt-view">{!data&&<p className="sk-sub">미리보기를 불러오는 중…</p>}{/* srcDoc에 doctype이 있어야 인쇄 창과 글자 크기가 같음 */}<iframe ref={frame} title="인쇄 미리보기" srcDoc="<!DOCTYPE html><html lang='ko'><head></head><body></body></html>" onLoad={()=>setReady(true)}/></div>
 </Pop>;
}
