import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import './stockBoard.css';

// 재고관리(2026-12-18 사용자 선택 시안 C, docs/mockup/inventory.html). DB: supabase/migrations/20261218090000_stock.sql
// 완제품·구매품만. 같은 품목 = 품목명 + 규격 + 단위. 재고 = 입출고 기록 합계, 예약 = 작업지시 때 재고에서 쓰기로 한 수량(남은 것), 가용 = 재고 − 예약.
// 작업지시 때 재고 나누기(StockInstructDialog)는 발주서 조회의 작업지시 버튼에서 쓴다. 임시저장 발주서는 작업지시가 안 되므로 연동 없음.
type Order={id:string;order_no:string;customer:string;project:string};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;order_qty:number;order_unit:string};
export type StockItem={id:string;item_name:string;spec:string;unit:string;kind:'완제품'|'구매품';safety_qty:number;note:string;active:boolean;on_hand:number;reserved:number;last_at:string|null;last_type:string|null;last_qty:number|null;last_reason:string|null};
type Move={id:number;item_id:string;qty:number;move_type:'in'|'out'|'adj';reason:string;ref:string;memo:string;line_id:string|null;created_at:string};
type Alloc={line_id:string;item_id:string;qty:number;used_qty:number;released_at:string|null};
type Candidate={line_id:string;line_no:number;order_no:string;customer:string;project:string;item_name:string;spec:string;unit:string;qty:number;item_id:string|null;cancelled_at:string};

export const stockKey=(name:string|null|undefined,spec:string|null|undefined,unit:string|null|undefined)=>[name,spec].map(v=>String(v??'').trim().replace(/\s+/g,' ').toLowerCase()).join('|')+'|'+String(unit??'').trim().toUpperCase();
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const avail=(x:StockItem)=>Number(x.on_hand)-Number(x.reserved);
// 없음 = 재고 0, 부족 = 가용(예약 빼고 남은 것)이 0 이하이거나 안전재고 밑
const level=(x:StockItem)=>Number(x.on_hand)<=0?'out':(avail(x)<=0||avail(x)<Number(x.safety_qty))?'low':'ok';
const LV:Record<string,[string,string]>={ok:['충분','ok'],low:['부족','low'],out:['없음','out']};
const IO:Record<string,[string,string]>={in:['입고','in'],out:['출고','out'],adj:['조정','adj']};
const REASONS:Record<'in'|'out'|'adj',string[]>={in:['생산 입고','구매 입고','반품 입고','기타 입고'],out:['직접 출고','샘플·견본','불량 폐기','기타 출고'],adj:['실사 조정','파손','분실']};
const p2=(n:number)=>String(n).padStart(2,'0'),WD='일월화수목금토';
const dayOf=(iso:string)=>{const t=new Date(iso);return `${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())} (${WD[t.getDay()]})`;};
const hm=(iso:string)=>{const t=new Date(iso);return `${p2(t.getHours())}:${p2(t.getMinutes())}`;};
const md=(iso:string|null)=>{if(!iso)return '';const t=new Date(iso);return `${p2(t.getMonth()+1)}-${p2(t.getDate())}`;};
const signed=(m:{qty:number})=>(Number(m.qty)>0?'+':'−')+fmt(Math.abs(Number(m.qty)));

type FormState={type:'in'|'out'|'adj';itemId:string;qty:string;reason:string;ref:string;memo:string;lineId?:string;newItem?:{item_name:string;spec:string;unit:string;kind:'완제품'|'구매품'}};
type ItemForm={id:string|null;item_name:string;spec:string;unit:string;kind:'완제품'|'구매품';safety_qty:string;note:string;active:boolean};

export default function StockBoard({db,canEdit,orders,lines,cancelled,onChanged}:{db:SupabaseClient;canEdit:boolean;orders:Order[];lines:Line[];cancelled:Record<string,unknown>;onChanged?:()=>void}){
 const[items,setItems]=useState<StockItem[]>([]);
 const[moves,setMoves]=useState<Move[]>([]);
 const[allocs,setAllocs]=useState<Alloc[]>([]);
 const[cands,setCands]=useState<Candidate[]>([]);
 const[loading,setLoading]=useState(true);
 const[msg,setMsg]=useState('');
 const[busy,setBusy]=useState(false);
 const[tab,setTab]=useState<'stock'|'moves'>('stock');
 const[kind,setKind]=useState<'all'|'완제품'|'구매품'>('all');
 const[lvl,setLvl]=useState<'all'|'low'|'ok'>('all');
 const[qName,setQName]=useState('');const[qSpec,setQSpec]=useState('');
 const[openItem,setOpenItem]=useState<string|null>(null);
 const[form,setForm]=useState<FormState|null>(null);
 const[itemForm,setItemForm]=useState<ItemForm|null>(null);
 const[showAlloc,setShowAlloc]=useState(true);
 const[popErr,setPopErr]=useState(''); // 입고·출고·품목 창 안에 보이는 오류
 useEffect(()=>{setPopErr('');},[form?.type,form?.itemId,!!form,!!itemForm]);
 useBackLayer(!!openItem&&!form&&!itemForm,()=>setOpenItem(null));
 useBackLayer(!!form,()=>setForm(null));
 useBackLayer(!!itemForm,()=>setItemForm(null));
 useEffect(()=>{if(!openItem&&!form&&!itemForm)return;const k=(e:KeyboardEvent)=>{if(e.key!=='Escape')return;if(form)setForm(null);else if(itemForm)setItemForm(null);else setOpenItem(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[openItem,form,itemForm]);

 async function load(){
  setLoading(true);
  const [a,b,c,d]=await Promise.all([
   db.rpc('list_mes_stock'),
   db.from('mes_stock_moves').select('id,item_id,qty,move_type,reason,ref,memo,line_id,created_at').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(500),
   db.from('mes_stock_allocations').select('line_id,item_id,qty,used_qty,released_at'),
   db.rpc('list_mes_stock_cancel_candidates')]);
  const err=a.error||b.error||c.error||d.error;
  if(err)setMsg('재고 정보를 불러오지 못했습니다: '+err.message+(/function|relation|does not exist/i.test(err.message)?' (재고 DB가 아직 적용되지 않았을 수 있습니다)':''));
  setItems(((a.data as StockItem[])||[]).map(x=>({...x,on_hand:Number(x.on_hand),reserved:Number(x.reserved),safety_qty:Number(x.safety_qty)})));
  setMoves(((b.data as Move[])||[]).map(x=>({...x,qty:Number(x.qty)})));
  setAllocs(((c.data as Alloc[])||[]).map(x=>({...x,qty:Number(x.qty),used_qty:Number(x.used_qty)})));
  setCands(((d.data as Candidate[])||[]).map(x=>({...x,qty:Number(x.qty)})));
  setLoading(false);
 }
 useEffect(()=>{void load();},[db]);

 const itemById=useMemo(()=>new Map(items.map(x=>[x.id,x])),[items]);
 const lineById=useMemo(()=>new Map(lines.map(l=>[l.id,l])),[lines]);
 const orderById=useMemo(()=>new Map(orders.map(o=>[o.id,o])),[orders]);
 const has=(v:string,q:string)=>!q.trim()||v.toLowerCase().includes(q.trim().toLowerCase());
 const rows=items.filter(x=>(kind==='all'||x.kind===kind)&&(lvl==='all'||(lvl==='low'?level(x)!=='ok':level(x)==='ok'))&&has(x.item_name,qName)&&has(x.spec,qSpec));
 const moveRows=moves.filter(m=>{const x=itemById.get(m.item_id);return !!x&&(kind==='all'||x.kind===kind)&&has(x.item_name,qName)&&has(x.spec,qSpec);});
 const weekAgo=Date.now()-7*86400000;
 const weekIn=moves.filter(m=>m.move_type==='in'&&new Date(m.created_at).getTime()>=weekAgo).length;
 const weekOut=moves.filter(m=>m.move_type==='out'&&new Date(m.created_at).getTime()>=weekAgo).length;
 const activeAllocs=allocs.filter(a=>!a.released_at&&a.qty>a.used_qty).map(a=>{const l=lineById.get(a.line_id);const o=l&&orderById.get(l.order_id);return {a,l,o,item:itemById.get(a.item_id)};}).filter(x=>x.l&&x.o&&!cancelled[x.o.id]);

 async function submitForm(){
  if(!form||busy)return;
  const qty=Number(form.qty);
  if(!Number.isFinite(qty)||qty<0||(form.type!=='adj'&&qty<=0)){setPopErr('수량을 확인하세요.');return;}
  setBusy(true);setMsg('');
  try{
   let itemId=form.itemId;
   if(!itemId&&form.newItem){
    if(!form.newItem.item_name.trim()){setPopErr('품목명을 입력하세요.');return;}
    const r=await db.rpc('save_mes_stock_item',{p_id:null,p_item_name:form.newItem.item_name,p_spec:form.newItem.spec,p_unit:form.newItem.unit,p_kind:form.newItem.kind,p_safety_qty:0,p_note:'',p_active:true});
    if(r.error)throw new Error(r.error.message);
    itemId=r.data as string;
   }
   if(!itemId){setPopErr('품목을 고르세요.');return;}
   const r=await db.rpc('record_mes_stock_move',{p_item_id:itemId,p_type:form.type,p_qty:qty,p_reason:form.reason,p_ref:form.ref,p_memo:form.memo,p_line_id:form.lineId||null});
   if(r.error)throw new Error(r.error.message);
   setMsg(`${IO[form.type][0]} 기록했습니다.`);setForm(null);await load();onChanged?.();
  }catch(e){setPopErr((e as Error).message);}finally{setBusy(false);}
 }
 async function submitItem(){
  if(!itemForm||busy)return;
  const safety=Number(itemForm.safety_qty||0);
  if(!itemForm.item_name.trim()){setPopErr('품목명을 입력하세요.');return;}
  if(!Number.isFinite(safety)||safety<0){setPopErr('안전재고를 확인하세요.');return;}
  setBusy(true);setMsg('');
  try{
   const r=await db.rpc('save_mes_stock_item',{p_id:itemForm.id,p_item_name:itemForm.item_name,p_spec:itemForm.spec,p_unit:itemForm.unit,p_kind:itemForm.kind,p_safety_qty:safety,p_note:itemForm.note,p_active:itemForm.active});
   if(r.error)throw new Error(r.error.message);
   setMsg(itemForm.id?'품목 정보를 고쳤습니다.':'재고 품목을 추가했습니다.');setItemForm(null);await load();
  }catch(e){setPopErr((e as Error).message);}finally{setBusy(false);}
 }
 async function skipCandidate(c:Candidate){
  if(busy||!window.confirm(`${c.order_no} ${c.line_no}번 ${c.item_name}을(를) 재고로 넣지 않을까요?\n입고 대기 목록에서 빠집니다.`))return;
  setBusy(true);
  const r=await db.rpc('skip_mes_stock_cancel_candidate',{p_line_id:c.line_id});
  setBusy(false);
  if(r.error)setMsg('처리 실패: '+r.error.message);else{setMsg('입고 대기에서 뺐습니다.');await load();}
 }
 const openForm=(type:'in'|'out'|'adj',itemId='')=>setForm({type,itemId,qty:type==='adj'&&itemId?String(itemById.get(itemId)?.on_hand??''):'',reason:REASONS[type][0],ref:'',memo:''});
 const intake=(c:Candidate)=>setForm({type:'in',itemId:c.item_id||'',qty:String(c.qty),reason:'취소 발주 잔량',ref:`${c.order_no} ${c.customer}`.trim(),memo:'',lineId:c.line_id,newItem:c.item_id?undefined:{item_name:c.item_name,spec:c.spec,unit:c.unit,kind:'완제품'}});

 const lv=(x:StockItem)=><span className={'sk-st '+LV[level(x)][1]}>{LV[level(x)][0]}</span>;
 const gauge=(x:StockItem)=>{const base=Math.max(Number(x.safety_qty)*2,Number(x.on_hand),1);const p=Math.max(0,Math.min(100,Number(x.on_hand)/base*100));return <span className={'sk-gauge is-'+level(x)}><i style={{width:p+'%'}}/></span>;};
 const opened=openItem?itemById.get(openItem):undefined;
 let lastDay='';
 return <section className="sk">
  <div className="sk-head"><div><h2>재고관리</h2><p className="hint">완제품·구매품 재고. 작업지시 때 재고에서 쓰기로 한 수량은 "예약"으로 빠지고(가용 = 재고 − 예약), 출고완료하면 자동으로 차감됩니다. 임시저장 발주서는 연동하지 않습니다.</p></div>
   <div className="sk-head-r">{canEdit&&<><button type="button" className="sk-btn grn" onClick={()=>openForm('in')}>+ 입고</button><button type="button" className="sk-btn" onClick={()=>openForm('out')}>− 출고</button><button type="button" className="sk-btn org" onClick={()=>openForm('adj')}>재고 조정</button><button type="button" className="sk-btn" onClick={()=>setItemForm({id:null,item_name:'',spec:'',unit:'EA',kind:'완제품',safety_qty:'0',note:'',active:true})}>품목 추가</button></>}<button type="button" className="sk-btn ghost" onClick={()=>void load()}>새로고침</button></div></div>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  <div className="sk-kpis">
   <button type="button" className="k1" onClick={()=>{setTab('stock');setLvl('all');}}><span><b>재고 품목</b><small>관리 중인 품목 수</small></span><strong>{items.filter(x=>x.active).length}</strong></button>
   <button type="button" className={'k2'+(lvl==='low'&&tab==='stock'?' on':'')} onClick={()=>{setTab('stock');setLvl(lvl==='low'?'all':'low');}}><span><b>부족·없음</b><small>안전재고 밑</small></span><strong>{items.filter(x=>x.active&&level(x)!=='ok').length}</strong></button>
   <button type="button" className="k3" onClick={()=>setTab('moves')}><span><b>최근 7일 입고</b><small>생산·구매·반입</small></span><strong>{weekIn}건</strong></button>
   <button type="button" className="k4" onClick={()=>setTab('moves')}><span><b>최근 7일 출고</b><small>출고완료·직접 출고</small></span><strong>{weekOut}건</strong></button>
  </div>
  {cands.length>0&&<div className="sk-panel is-cand"><h4>📥 입고 대기 <small>취소된 발주서에서 완료 체크된 품목(출고 안 된 만큼, 재고에서 쓴 몫 제외). 확인하고 넣어 주세요.</small></h4>
   <table><thead><tr><th>발주번호</th><th>거래처</th><th>품목</th><th className="num">수량</th><th>취소일</th><th/></tr></thead><tbody>{cands.map(c=><tr key={c.line_id}><td><b>{c.order_no}</b> <small>{c.line_no}번</small></td><td>{c.customer}</td><td>{c.item_name} <small>{c.spec}</small>{!c.item_id&&<span className="sk-new">새 품목</span>}</td><td className="num"><b>{fmt(c.qty)}</b> {c.unit}</td><td><small>{md(c.cancelled_at)}</small></td><td className="sk-acts">{canEdit&&<><button type="button" className="sk-btn grn sm" disabled={busy} onClick={()=>intake(c)}>입고</button><button type="button" className="sk-btn sm" disabled={busy} onClick={()=>void skipCandidate(c)}>넣지 않음</button></>}</td></tr>)}</tbody></table></div>}
  <div className="sk-panel is-alloc"><h4><button type="button" className="sk-fold" aria-expanded={showAlloc} onClick={()=>setShowAlloc(v=>!v)}>{showAlloc?'▾':'▸'}</button>📦 작업지시 때 재고에서 쓰기로 한 수량 <small>(= 아래 표의 "예약". 작업지시된 진행중 발주서만, 출고완료하면 빠짐)</small><span className="sk-count">{activeAllocs.length}건</span></h4>
   {showAlloc&&(activeAllocs.length?<table><thead><tr><th>발주번호</th><th>거래처</th><th>품목</th><th className="num">발주 수량</th><th className="num">재고 사용(남은 예약)</th><th className="num">생산 지시</th></tr></thead><tbody>{activeAllocs.map(({a,l,o})=><tr key={a.line_id}><td><b>{o!.order_no}</b> <small>{l!.line_no}번</small></td><td>{o!.customer}</td><td>{l!.item_name} <small>{l!.spec}</small></td><td className="num">{fmt(l!.order_qty)} {l!.order_unit}</td><td className="num"><b>{fmt(a.qty-a.used_qty)}</b>{a.used_qty>0&&<small> / {fmt(a.qty)}</small>} {l!.order_unit}</td><td className="num">{Number(l!.order_qty)-a.qty>0?<b className="sk-blue">{fmt(Number(l!.order_qty)-a.qty)}</b>:<small>0</small>} {l!.order_unit}</td></tr>)}</tbody></table>:<p className="sk-empty-s">지금 예약된 재고가 없습니다. 발주서 조회에서 작업지시할 때 재고가 있는 품목은 자동으로 재고 사용이 잡힙니다.</p>)}
  </div>
  <div className="sk-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab==='stock'} className={tab==='stock'?'on':''} onClick={()=>setTab('stock')}>재고 현황</button><button type="button" role="tab" aria-selected={tab==='moves'} className={tab==='moves'?'on':''} onClick={()=>setTab('moves')}>입출고 내역</button></div>
  <div className="sk-tools">
   <label className="sk-field"><input value={qName} placeholder="품목명 검색" aria-label="품목명 검색" onChange={e=>setQName(e.target.value)}/></label>
   <label className="sk-field"><input value={qSpec} placeholder="규격 검색" aria-label="규격 검색" onChange={e=>setQSpec(e.target.value)}/></label>
   <span className="sk-seg" role="group" aria-label="구분">{(['all','완제품','구매품'] as const).map(k=><button key={k} type="button" className={kind===k?'on':''} aria-pressed={kind===k} onClick={()=>setKind(k)}>{k==='all'?'전체':k}<i>{k==='all'?items.length:items.filter(x=>x.kind===k).length}</i></button>)}</span>
   {tab==='stock'&&<span className="sk-seg" role="group" aria-label="상태">{([['all','전체 상태'],['low','부족·없음'],['ok','충분']] as const).map(([k,t])=><button key={k} type="button" className={lvl===k?'on':''} aria-pressed={lvl===k} onClick={()=>setLvl(k)}>{t}</button>)}</span>}
   <span className="sk-total">{tab==='stock'?`조회 ${rows.length}품목 / 전체 ${items.length}품목`:`조회 ${moveRows.length}건${moves.length>=500?' (최근 500건)':''}`}</span>
  </div>
  <div className="sk-table">{tab==='stock'?<table><thead><tr><th>구분</th><th>품목명</th><th>규격</th><th className="num">현재고</th><th className="num">예약<br/><small>작업지시분</small></th><th className="num">가용</th><th className="num">안전재고</th><th>상태</th><th>최근 움직임</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={9} className="sk-empty">불러오는 중…</td></tr>:!rows.length?<tr><td colSpan={9} className="sk-empty">{items.length?'조건에 맞는 품목이 없습니다.':canEdit?'등록된 재고 품목이 없습니다. "품목 추가"나 "+ 입고"로 시작하세요.':'등록된 재고 품목이 없습니다.'}</td></tr>:rows.map(x=><tr key={x.id} className={'sk-row'+(x.active?'':' is-off')} onClick={()=>setOpenItem(x.id)} title="상세 보기">
    <td><span className={'sk-kd '+(x.kind==='구매품'?'buy':'fg')}>{x.kind}</span></td><td><b>{x.item_name}</b>{!x.active&&<small> (사용 안 함)</small>}</td><td className="sk-sub">{x.spec}</td>
    <td className="num"><span className="sk-big">{fmt(x.on_hand)}</span> <small>{x.unit}</small>{gauge(x)}</td><td className="num">{x.reserved?fmt(x.reserved):<small>—</small>}</td><td className="num"><b className={avail(x)<0?'sk-red':''}>{fmt(avail(x))}</b></td><td className="num sk-sub">{fmt(x.safety_qty)}</td><td>{lv(x)}</td>
    <td className="sk-sub">{x.last_at?`${md(x.last_at)} ${x.last_reason} ${signed({qty:Number(x.last_qty)})}`:'기록 없음'}</td></tr>)}</tbody></table>
  :<table><thead><tr><th>시각</th><th>구분</th><th>품목명</th><th>규격</th><th className="num">수량</th><th>사유</th><th>연결</th><th>메모</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={8} className="sk-empty">불러오는 중…</td></tr>:!moveRows.length?<tr><td colSpan={8} className="sk-empty">입출고 기록이 없습니다.</td></tr>:moveRows.map(m=>{const x=itemById.get(m.item_id)!;const d=dayOf(m.created_at);const head=d!==lastDay;lastDay=d;return <React.Fragment key={m.id}>{head&&<tr className="sk-day"><td colSpan={8}>{d}</td></tr>}<tr className="sk-row" onClick={()=>setOpenItem(x.id)}><td className="sk-sub">{hm(m.created_at)}</td><td><span className={'sk-io '+IO[m.move_type][1]}>{IO[m.move_type][0]}</span></td><td><b>{x.item_name}</b></td><td className="sk-sub">{x.spec}</td><td className="num"><b className={'sk-q-'+m.move_type}>{signed(m)}</b> <small>{x.unit}</small></td><td>{m.reason}</td><td className="sk-sub">{m.ref}</td><td className="sk-sub">{m.memo}</td></tr></React.Fragment>;})}</tbody></table>}
  </div>

  {opened&&!form&&!itemForm&&<div className="sk-ov" role="presentation" onClick={()=>setOpenItem(null)}><div className="sk-pop" role="dialog" aria-modal="true" aria-label="재고 품목 상세" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{opened.item_name}</h3><span className="sk-sub">{opened.spec}</span><span className={'sk-kd '+(opened.kind==='구매품'?'buy':'fg')}>{opened.kind}</span>{lv(opened)}<button type="button" className="sk-x" aria-label="닫기" onClick={()=>setOpenItem(null)}>✕</button></div>
   <div className="sk-pop-b">
    <div className="sk-nums"><div><small>현재고</small><b>{fmt(opened.on_hand)} {opened.unit}</b></div><div><small>예약(작업지시분)</small><b>{fmt(opened.reserved)} {opened.unit}</b></div><div><small>가용</small><b className={avail(opened)<0?'sk-red':''}>{fmt(avail(opened))} {opened.unit}</b></div><div><small>안전재고</small><b>{fmt(opened.safety_qty)} {opened.unit}</b></div></div>
    {opened.note&&<p className="sk-sub">메모: {opened.note}</p>}
    {(()=>{const al=allocs.filter(a=>a.item_id===opened.id&&!a.released_at&&a.qty>a.used_qty);return al.length?<div><h4>예약 내역</h4><div className="sk-table"><table><thead><tr><th>발주번호</th><th>거래처</th><th className="num">남은 예약</th></tr></thead><tbody>{al.map(a=>{const l=lineById.get(a.line_id);const o=l&&orderById.get(l.order_id);return <tr key={a.line_id}><td><b>{o?.order_no||'—'}</b> <small>{l?l.line_no+'번':''}</small></td><td>{o?.customer||''}</td><td className="num"><b>{fmt(a.qty-a.used_qty)}</b> {opened.unit}</td></tr>;})}</tbody></table></div></div>:null;})()}
    <div><h4>입출고 기록 <small>(최근)</small></h4><div className="sk-table"><table><thead><tr><th>일시</th><th>구분</th><th className="num">수량</th><th>사유</th><th>연결</th></tr></thead><tbody>{(()=>{const ms=moves.filter(m=>m.item_id===opened.id);return ms.length?ms.slice(0,50).map(m=><tr key={m.id}><td className="sk-sub">{md(m.created_at)} {hm(m.created_at)}</td><td><span className={'sk-io '+IO[m.move_type][1]}>{IO[m.move_type][0]}</span></td><td className="num"><b className={'sk-q-'+m.move_type}>{signed(m)}</b></td><td>{m.reason}</td><td className="sk-sub">{m.ref}{m.memo?' · '+m.memo:''}</td></tr>):<tr><td colSpan={5} className="sk-empty">기록 없음</td></tr>;})()}</tbody></table></div></div>
   </div>
   {canEdit&&<div className="sk-pop-f"><button type="button" className="sk-btn" onClick={()=>setItemForm({id:opened.id,item_name:opened.item_name,spec:opened.spec,unit:opened.unit,kind:opened.kind,safety_qty:String(opened.safety_qty),note:opened.note,active:opened.active})}>품목 정보 수정</button><button type="button" className="sk-btn org" onClick={()=>openForm('adj',opened.id)}>재고 조정</button><span className="sk-fill"/><button type="button" className="sk-btn" onClick={()=>openForm('out',opened.id)}>− 출고</button><button type="button" className="sk-btn grn" onClick={()=>openForm('in',opened.id)}>+ 입고</button></div>}
  </div></div>}

  {form&&(()=>{const x=form.itemId?itemById.get(form.itemId):undefined;const title=form.type==='in'?(form.lineId?'입고 (취소 발주 잔량)':'입고 등록'):form.type==='out'?'출고 등록':'재고 조정';
   return <div className="sk-ov" role="presentation" onClick={()=>!busy&&setForm(null)}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{title}</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setForm(null)}>✕</button></div>
   <div className="sk-pop-b"><div className="sk-form">
    <label>품목</label>{form.lineId&&!form.newItem?<div><b>{x?.item_name}</b> <small className="sk-sub">{x?.spec} · 현재고 {fmt(x?.on_hand||0)} {x?.unit}</small></div>
     :form.newItem?<div className="sk-newitem"><input value={form.newItem.item_name} placeholder="품목명" aria-label="새 품목명" onChange={e=>setForm({...form,newItem:{...form.newItem!,item_name:e.target.value}})}/><input value={form.newItem.spec} placeholder="규격" aria-label="새 품목 규격" onChange={e=>setForm({...form,newItem:{...form.newItem!,spec:e.target.value}})}/><select value={form.newItem.unit} aria-label="단위" onChange={e=>setForm({...form,newItem:{...form.newItem!,unit:e.target.value}})}>{['M','EA','SET'].map(u=><option key={u}>{u}</option>)}</select><select value={form.newItem.kind} aria-label="구분" onChange={e=>setForm({...form,newItem:{...form.newItem!,kind:e.target.value as '완제품'|'구매품'}})}><option>완제품</option><option>구매품</option></select>{!form.lineId&&<button type="button" className="sk-btn sm" onClick={()=>setForm({...form,newItem:undefined})}>있는 품목 고르기</button>}<small className="sk-sub">{form.lineId?'재고 품목에 없어서 새로 만들어 넣습니다.':'새 재고 품목을 만들고 바로 입고합니다.'}</small></div>
     :<div className="sk-pick"><select value={form.itemId} aria-label="품목 선택" onChange={e=>setForm({...form,itemId:e.target.value,qty:form.type==='adj'?String(itemById.get(e.target.value)?.on_hand??''):form.qty})}><option value="">품목을 고르세요</option>{items.filter(i=>i.active||i.id===form.itemId).map(i=><option key={i.id} value={i.id}>{i.item_name}{i.spec?' · '+i.spec:''} ({i.unit}, 재고 {fmt(i.on_hand)}{i.reserved?` · 예약 ${fmt(i.reserved)}`:''})</option>)}</select>{form.type==='in'&&<button type="button" className="sk-btn sm" onClick={()=>setForm({...form,itemId:'',newItem:{item_name:'',spec:'',unit:'EA',kind:'완제품'}})}>새 품목</button>}</div>}
    <label>{form.type==='adj'?'실제 수량':'수량'}</label><div className="sk-qty"><input type="number" min="0" step="any" value={form.qty} placeholder={form.type==='adj'?'세어 본 실제 수량':'수량'} aria-label="수량" onChange={e=>setForm({...form,qty:e.target.value})}/><span>{x?.unit||form.newItem?.unit||''}</span>{x&&form.type==='adj'&&form.qty!==''&&Number.isFinite(Number(form.qty))&&<small className="sk-sub">지금 {fmt(x.on_hand)} → 차이 {signed({qty:Number(form.qty)-x.on_hand||0})}</small>}{x&&form.type==='out'&&<small className="sk-sub">가용 {fmt(avail(x))}까지</small>}</div>
    <label>사유</label>{form.lineId?<div>취소 발주 잔량</div>:<select value={form.reason} aria-label="사유" onChange={e=>setForm({...form,reason:e.target.value})}>{REASONS[form.type].map(r=><option key={r}>{r}</option>)}</select>}
    <label>연결 (선택)</label><input value={form.ref} placeholder="발주번호·업체명 등" aria-label="연결" onChange={e=>setForm({...form,ref:e.target.value})}/>
    <label>메모</label><input value={form.memo} placeholder="메모" aria-label="메모" onChange={e=>setForm({...form,memo:e.target.value})}/>
   </div>{popErr&&<p className="sk-warn" role="alert">{popErr}</p>}</div>
   <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setForm(null)}>취소</button><button type="button" className={'sk-btn '+(form.type==='in'?'grn':form.type==='out'?'pri':'org')} disabled={busy} onClick={()=>void submitForm()}>{busy?'기록 중…':title.replace(' 등록','')+' 기록'}</button></div>
  </div></div>;})()}

  {itemForm&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setItemForm(null)}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="재고 품목" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{itemForm.id?'품목 정보 수정':'재고 품목 추가'}</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setItemForm(null)}>✕</button></div>
   <div className="sk-pop-b"><div className="sk-form">
    <label>품목명</label><input value={itemForm.item_name} aria-label="품목명" placeholder="발주서 품목명과 똑같이" onChange={e=>setItemForm({...itemForm,item_name:e.target.value})}/>
    <label>규격</label><input value={itemForm.spec} aria-label="규격" placeholder="발주서 규격과 똑같이" onChange={e=>setItemForm({...itemForm,spec:e.target.value})}/>
    <label>단위</label><select value={itemForm.unit} aria-label="단위" onChange={e=>setItemForm({...itemForm,unit:e.target.value})}>{['M','EA','SET'].map(u=><option key={u}>{u}</option>)}</select>
    <label>구분</label><span className="sk-seg">{(['완제품','구매품'] as const).map(k=><button key={k} type="button" className={itemForm.kind===k?'on':''} onClick={()=>setItemForm({...itemForm,kind:k})}>{k}</button>)}</span>
    <label>안전재고</label><input type="number" min="0" step="any" value={itemForm.safety_qty} aria-label="안전재고" onChange={e=>setItemForm({...itemForm,safety_qty:e.target.value})}/>
    <label>메모</label><input value={itemForm.note} aria-label="품목 메모" onChange={e=>setItemForm({...itemForm,note:e.target.value})}/>
    {itemForm.id&&<><label>사용</label><label className="sk-check"><input type="checkbox" checked={itemForm.active} onChange={e=>setItemForm({...itemForm,active:e.target.checked})}/> 사용 중(끄면 입고·출고 고르기에서 숨김)</label></>}
   </div><p className="sk-sub">작업지시 때 발주서 품목의 <b>품목명·규격·단위가 같으면</b> 이 재고를 씁니다(띄어쓰기·대소문자는 무시).</p>{popErr&&<p className="sk-warn" role="alert">{popErr}</p>}</div>
   <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setItemForm(null)}>취소</button><button type="button" className="sk-btn pri" disabled={busy} onClick={()=>void submitItem()}>{busy?'저장 중…':'저장'}</button></div>
  </div></div>}
 </section>;
}

// 작업지시 확인 창: 발주서 품목마다 가용 재고를 보고 "재고 사용 / 생산 지시"를 자동으로 나눠 보여 줌(숫자 고칠 수 있음).
// 여러 발주서를 함께 작업지시하면 앞 발주서가 쓴 만큼 뒤 발주서의 가용이 줄어든다.
type DItem={name:string;spec:string|null;unit:string|null;qty:string|null};
type DOrder={id:string;order_no:string;customer:string;lines:DItem[]};
export function StockInstructDialog({db,targets,skipped,onCancel,onConfirm}:{db:SupabaseClient;targets:{id:string;order_no:string;customer?:string}[];skipped:number;onCancel:()=>void;onConfirm:(stockUse:Record<string,number[]>)=>void}){
 const[data,setData]=useState<DOrder[]|null>(null);
 const[stock,setStock]=useState<StockItem[]>([]);
 const[use,setUse]=useState<Record<string,string[]>>({});
 const[err,setErr]=useState('');
 useBackLayer(true,onCancel);
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape')onCancel();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[onCancel]);
 useEffect(()=>{let live=true;(async()=>{
  const st=await db.rpc('list_mes_stock');
  const list=st.error?[]:((st.data as StockItem[])||[]).filter(x=>x.active).map(x=>({...x,on_hand:Number(x.on_hand),reserved:Number(x.reserved)}));
  const ds:DOrder[]=[];
  for(const t of targets){const r=await db.rpc('get_mes_work_order',{p_order_id:t.id});const d=r.data as {lines:DItem[];header?:Record<string,string|null>}|null;if(r.error||!d){if(live)setErr(`${t.order_no} 발주서를 불러오지 못했습니다.`);continue;}ds.push({id:t.id,order_no:t.order_no,customer:t.customer||d.header?.customer||'',lines:d.lines||[]});}
  // 기본값: 앞 발주서부터 가용 재고를 차례로 씀
  const left=new Map(list.map(x=>[x.id,Math.max(0,x.on_hand-x.reserved)]));const byKey=new Map(list.map(x=>[stockKey(x.item_name,x.spec,x.unit),x]));
  const init:Record<string,string[]>={};
  for(const d of ds)init[d.id]=d.lines.map(l=>{const x=byKey.get(stockKey(l.name,l.spec,l.unit));const q=Number(l.qty);if(!x||!(q>0))return '0';const n=Math.min(q,left.get(x.id)||0);left.set(x.id,(left.get(x.id)||0)-n);return String(n);});
  if(live){setStock(list);setData(ds);setUse(init);if(st.error)setErr('재고 정보를 불러오지 못해 재고 사용 없이 작업지시합니다.');}
 })();return()=>{live=false;};},[db,targets]);
 const byKey=useMemo(()=>new Map(stock.map(x=>[stockKey(x.item_name,x.spec,x.unit),x])),[stock]);
 // 가용 넘침 검사(같은 재고 품목을 여러 줄에서 쓰는 경우 합계로)
 const over=useMemo(()=>{const sum=new Map<string,number>();for(const d of data||[])d.lines.forEach((l,i)=>{const x=byKey.get(stockKey(l.name,l.spec,l.unit));const n=Number(use[d.id]?.[i]||0);if(x&&n>0)sum.set(x.id,(sum.get(x.id)||0)+n);});return stock.filter(x=>(sum.get(x.id)||0)>x.on_hand-x.reserved+1e-9).map(x=>x.item_name+(x.spec?' '+x.spec:''));},[data,use,byKey,stock]);
 const bad=(data||[]).some(d=>d.lines.some((l,i)=>{const n=Number(use[d.id]?.[i]||0);return !Number.isFinite(n)||n<0||n>Number(l.qty);}));
 const stockLines=(data||[]).reduce((n,d)=>n+d.lines.filter((l,i)=>Number(use[d.id]?.[i]||0)>0).length,0);
 return <div className="sk sk-ov" role="presentation" onClick={onCancel}><div className="sk-pop is-wide" role="dialog" aria-modal="true" aria-label="작업지시 확인" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>작업지시 {targets.length}건</h3><span className="sk-sub">재고가 있으면 먼저 쓰고 나머지만 생산 지시합니다. 숫자는 고칠 수 있습니다.</span><button type="button" className="sk-x" aria-label="닫기" onClick={onCancel}>✕</button></div>
  <div className="sk-pop-b">
   {skipped>0&&<p className="sk-warn">임시저장 {skipped}건은 빼고 진행합니다(임시저장 발주서는 재고와 연동하지 않음).</p>}
   {err&&<p className="sk-warn">{err}</p>}
   {!data?<p className="sk-empty">발주서와 재고를 불러오는 중…</p>:data.map(d=><div key={d.id} className="sk-inst"><div className="sk-inst-h"><b>{d.order_no}</b><span>{d.customer}</span><small>{d.lines.length}품목</small></div>
    <div className="sk-table"><table><thead><tr><th>#</th><th>품목</th><th>규격</th><th className="num">발주 수량</th><th className="num">가용 재고</th><th className="num">재고 사용</th><th className="num">생산 지시</th></tr></thead><tbody>{d.lines.map((l,i)=>{const x=byKey.get(stockKey(l.name,l.spec,l.unit));const q=Number(l.qty)||0;const v=use[d.id]?.[i]??'0';const n=Number(v)||0;const u=String(l.unit||'').toUpperCase();
     return <tr key={i} className={n>0?'is-stock':''}><td>{i+1}</td><td><b>{l.name}</b></td><td className="sk-sub">{l.spec}</td><td className="num">{fmt(q)} {u}</td><td className="num">{x?<>{fmt(Math.max(0,x.on_hand-x.reserved))} {u}</>:<small className="sk-sub">재고 품목 아님</small>}</td>
      <td className="num">{x?<input className={'sk-use'+(n>q||n<0?' is-bad':'')} type="number" min="0" max={q} step="any" value={v} aria-label={`${i+1}번 재고 사용 수량`} onChange={e=>setUse(p=>({...p,[d.id]:(p[d.id]||[]).map((y,j)=>j===i?e.target.value:y)}))}/>:<small className="sk-sub">—</small>} {x?u:''}</td>
      <td className="num"><b className={q-n>0?'sk-blue':'sk-sub'}>{fmt(Math.max(0,q-n))}</b> {u}</td></tr>;})}</tbody></table></div></div>)}
   {over.length>0&&<p className="sk-warn">가용 재고보다 많이 쓰는 품목이 있습니다: {over.join(', ')}</p>}
   <p className="sk-sub">재고 사용분은 "예약"으로 잡히고, 출고완료하면 재고에서 빠집니다. 발주 수량을 전부 재고로 채운 품목은 작업지시서에서 바로 완료로 표시됩니다.</p>
  </div>
  <div className="sk-pop-f"><span className="sk-sub">{data?`재고 사용 ${stockLines}품목`:''}</span><span className="sk-fill"/><button type="button" className="sk-btn" onClick={onCancel}>취소</button><button type="button" className="sk-btn pri" disabled={!data||bad||over.length>0} onClick={()=>onConfirm(Object.fromEntries(Object.entries(use).map(([k,a])=>[k,a.map(v=>Number(v)||0)])))}>작업지시</button></div>
 </div></div>;
}
