import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import type {StockItem} from './StockBoard';
import './stockBoard.css';

// 품목관리(재고관리 하위 메뉴, 2026-12-18 사용자 요청: 재고는 품목코드로 관리).
// 재고 품목 = 이카운트 품목 목록(ecount_products)에서 찾아 등록. 코드가 있으면 품목명·규격은 이카운트 값.
// 작업지시 때 발주서 품목코드 + 단위가 같으면 그 재고를 쓴다(00073 기타품목·코드 없는 품목은 품목명·규격·단위로).
// DB: supabase/migrations/20261218120000_stock_item_code.sql
type Product={prod_cd:string;prod_des:string;size_des:string|null;unit:string|null};
type Form={id:string|null;item_code:string;item_name:string;spec:string;unit:string;kind:'완제품'|'구매품';safety_qty:string;note:string;active:boolean;used:boolean;picking:boolean};
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const UNITS=['M','EA','SET'];

export default function StockItemMaster({db,canEdit,focusId,onFocusDone}:{db:SupabaseClient;canEdit:boolean;focusId?:string|null;onFocusDone?:()=>void}){
 const[items,setItems]=useState<(StockItem&{moves:number})[]>([]);
 const[loading,setLoading]=useState(true);
 const[msg,setMsg]=useState('');
 const[busy,setBusy]=useState(false);
 const[q,setQ]=useState('');
 const[kind,setKind]=useState<'all'|'완제품'|'구매품'>('all');
 const[view,setView]=useState<'all'|'code'|'nocode'|'off'>('all');
 const[form,setForm]=useState<Form|null>(null);
 const[popErr,setPopErr]=useState('');
 const[term,setTerm]=useState('');
 const[found,setFound]=useState<Product[]|null>(null);
 const[searching,setSearching]=useState(false);
 useBackLayer(!!form,()=>setForm(null));
 useEffect(()=>{if(!form)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape')setForm(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[form]);
 useEffect(()=>{setPopErr('');},[!!form]);

 async function load(){
  setLoading(true);
  const r=await db.rpc('list_mes_stock');
  if(r.error)setMsg('품목을 불러오지 못했습니다: '+r.error.message);
  setItems(((r.data as (StockItem&{moves:number})[])||[]).map(x=>({...x,on_hand:Number(x.on_hand),reserved:Number(x.reserved),safety_qty:Number(x.safety_qty),moves:Number(x.moves||0)})));
  setLoading(false);
 }
 useEffect(()=>{void load();},[db]);
 // 재고관리 화면의 "품목 정보 수정"에서 넘어오면 그 품목을 바로 연다
 useEffect(()=>{if(!focusId||loading)return;const x=items.find(i=>i.id===focusId);if(x)edit(x);onFocusDone?.();},[focusId,loading]);

 const byCode=useMemo(()=>new Map(items.filter(x=>x.item_code).map(x=>[String(x.item_code).toUpperCase(),x])),[items]);
 const has=(v:string|null|undefined,s:string)=>String(v||'').toLowerCase().includes(s);
 const s=q.trim().toLowerCase();
 const rows=items.filter(x=>(kind==='all'||x.kind===kind)&&(view==='all'||(view==='code'?!!x.item_code:view==='nocode'?!x.item_code:!x.active))&&(!s||has(x.item_code,s)||has(x.item_name,s)||has(x.spec,s)));
 const cnt={all:items.length,code:items.filter(x=>x.item_code).length,nocode:items.filter(x=>!x.item_code).length,off:items.filter(x=>!x.active).length};

 function edit(x:StockItem&{moves:number}){setFound(null);setTerm('');setForm({id:x.id,item_code:x.item_code||'',item_name:x.item_name,spec:x.spec,unit:x.unit,kind:x.kind,safety_qty:String(x.safety_qty),note:x.note,active:x.active,used:x.moves>0||x.reserved>0,picking:false});}
 function startNew(){setFound(null);setTerm('');setForm({id:null,item_code:'',item_name:'',spec:'',unit:'EA',kind:'완제품',safety_qty:'0',note:'',active:true,used:false,picking:true});}
 async function search(){
  const t=term.trim();if(!t||searching)return;
  setSearching(true);setPopErr('');
  const r=await db.rpc('search_mes_stock_products',{p_term:t});
  setSearching(false);
  if(r.error){setPopErr('검색 실패: '+r.error.message);return;}
  setFound((r.data as Product[])||[]);
 }
 function pick(p:Product){
  if(!form)return;
  const u=String(p.unit||'').toUpperCase();
  setForm({...form,item_code:p.prod_cd,item_name:p.prod_des,spec:p.size_des||'',unit:form.used?form.unit:(UNITS.includes(u)?u:form.unit),picking:false});
  setPopErr(UNITS.includes(u)||!p.unit?'':`이카운트 단위가 "${p.unit}"입니다. 재고 단위(M·EA·SET)를 골라 주세요.`);
 }
 async function save(){
  if(!form||busy)return;
  const safety=Number(form.safety_qty||0);
  if(!form.item_code&&!form.item_name.trim()){setPopErr('품목코드를 연결하거나 품목명을 입력하세요.');return;}
  if(!Number.isFinite(safety)||safety<0){setPopErr('안전재고를 확인하세요.');return;}
  setBusy(true);setMsg('');
  const r=await db.rpc('save_mes_stock_item',{p_id:form.id,p_item_code:form.item_code||null,p_item_name:form.item_name,p_spec:form.spec,p_unit:form.unit,p_kind:form.kind,p_safety_qty:safety,p_note:form.note,p_active:form.active});
  setBusy(false);
  if(r.error){setPopErr(r.error.message);return;}
  setMsg(form.id?'품목 정보를 고쳤습니다.':'재고 품목으로 등록했습니다.');setForm(null);await load();
 }

 return <section className="sk">
  <div className="sk-head"><div><h2>품목관리 <small className="sk-sub">재고관리</small></h2><p className="hint">재고는 <b>이카운트 품목코드</b>로 관리합니다. 이카운트 품목 목록에서 찾아 재고 품목으로 등록하세요. 작업지시 때 발주서 품목코드와 단위가 같으면 이 재고를 씁니다(00073 기타품목·코드 없는 품목은 품목명·규격·단위로 맞춤).</p></div>
   <div className="sk-head-r">{canEdit&&<button type="button" className="sk-btn grn" onClick={startNew}>+ 품목 등록</button>}<button type="button" className="sk-btn ghost" onClick={()=>void load()}>새로고침</button></div></div>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  <div className="sk-kpis">
   {([['all','k1','재고 품목','등록된 전체'],['code','k3','코드 연결','이카운트 품목코드 있음'],['nocode','k2','코드 없음','코드 연결이 필요해요'],['off','k4','사용 안 함','고르기에서 숨김']] as const).map(([v,c,t,sub])=><button key={v} type="button" className={c+(view===v&&v!=='all'?' on':'')} aria-pressed={view===v} onClick={()=>setView(view===v?'all':v)}><span><b>{t}</b><small>{sub}</small></span><strong>{cnt[v]}</strong></button>)}
  </div>
  <div className="sk-tools">
   <label className="sk-field"><input value={q} placeholder="품목코드·품목명·규격 검색" aria-label="품목 검색" onChange={e=>setQ(e.target.value)}/></label>
   <span className="sk-seg" role="group" aria-label="구분">{(['all','완제품','구매품'] as const).map(k=><button key={k} type="button" className={kind===k?'on':''} aria-pressed={kind===k} onClick={()=>setKind(k)}>{k==='all'?'전체':k}<i>{k==='all'?items.length:items.filter(x=>x.kind===k).length}</i></button>)}</span>
   <span className="sk-total">조회 {rows.length}품목 / 전체 {items.length}품목</span>
  </div>
  <div className="sk-table"><table><thead><tr><th>품목코드</th><th>구분</th><th>품목명</th><th>규격</th><th>단위</th><th className="num">안전재고</th><th className="num">현재고</th><th>사용</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={8} className="sk-empty">불러오는 중…</td></tr>:!rows.length?<tr><td colSpan={8} className="sk-empty">{items.length?'조건에 맞는 품목이 없습니다.':canEdit?'등록된 재고 품목이 없습니다. "+ 품목 등록"으로 이카운트 품목을 찾아 등록하세요.':'등록된 재고 품목이 없습니다.'}</td></tr>:rows.map(x=><tr key={x.id} className={'sk-row'+(x.active?'':' is-off')} onClick={()=>canEdit&&edit(x)} title={canEdit?'품목 정보 수정':undefined}>
    <td>{x.item_code?<span className="sk-code">{x.item_code}</span>:<span className="sk-st low">코드 없음</span>}</td><td><span className={'sk-kd '+(x.kind==='구매품'?'buy':'fg')}>{x.kind}</span></td><td><b>{x.item_name}</b></td><td className="sk-sub">{x.spec}</td><td>{x.unit}</td>
    <td className="num sk-sub">{fmt(x.safety_qty)}</td><td className="num"><b>{fmt(x.on_hand)}</b> <small>{x.unit}</small></td><td>{x.active?<small>사용</small>:<small className="sk-sub">사용 안 함</small>}</td></tr>)}</tbody></table></div>

  {form&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setForm(null)}><div className="sk-pop is-form is-wide" role="dialog" aria-modal="true" aria-label="재고 품목" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{form.id?'품목 정보 수정':'재고 품목 등록'}</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setForm(null)}>✕</button></div>
   <div className="sk-pop-b">
    {form.picking?<div className="sk-esearch">
     <div className="sk-esearch-bar"><input autoFocus value={term} placeholder="이카운트 품목코드·품목명·규격" aria-label="이카운트 품목 검색" onChange={e=>setTerm(e.target.value)} onKeyDown={e=>{if(!e.nativeEvent.isComposing&&e.key==='Enter'){e.preventDefault();void search();}}}/><button type="button" className="sk-btn pri" disabled={searching||!term.trim()} onClick={()=>void search()}>{searching?'찾는 중…':'검색'}</button>{(form.id||form.item_code)&&<button type="button" className="sk-btn" onClick={()=>setForm({...form,picking:false})}>돌아가기</button>}</div>
     {found===null?<p className="sk-sub">이카운트 품목 목록(약 41만 개)에서 찾습니다. 코드나 품목명 일부를 넣고 Enter를 누르세요.</p>
      :!found.length?<p className="sk-sub">찾은 품목이 없습니다.</p>
      :<div className="sk-table sk-esearch-list"><table><thead><tr><th>품목코드</th><th>품목명</th><th>규격</th><th>단위</th><th/></tr></thead><tbody>{found.map(p=>{const reg=byCode.get(p.prod_cd.toUpperCase());const mine=reg&&reg.id===form.id;return <tr key={p.prod_cd} className={'sk-row'+(reg&&!mine?' is-off':'')} onClick={()=>{if(!reg||mine)pick(p);}}><td><span className="sk-code">{p.prod_cd}</span></td><td><b>{p.prod_des}</b></td><td className="sk-sub">{p.size_des}</td><td>{p.unit}</td><td>{reg&&!mine?<small className="sk-sub">등록됨</small>:<button type="button" className="sk-btn sm grn" onClick={e=>{e.stopPropagation();pick(p);}}>고르기</button>}</td></tr>;})}</tbody></table>{found.length>=50&&<p className="sk-sub">50개까지만 보여요. 더 자세히 검색하세요.</p>}</div>}
     {!form.id&&<p className="sk-sub">이카운트에 없는 품목이면 <button type="button" className="sk-link" onClick={()=>setForm({...form,item_code:'',picking:false})}>코드 없이 직접 입력</button>(나중에 코드를 연결할 수 있어요).</p>}
    </div>
    :<div className="sk-form">
     <label>품목코드</label><div className="sk-pick">{form.item_code?<span className="sk-code big">{form.item_code}</span>:<span className="sk-st low">코드 없음</span>}<button type="button" className="sk-btn sm" disabled={form.used&&!!items.find(x=>x.id===form.id)?.item_code} title={form.used&&items.find(x=>x.id===form.id)?.item_code?"입출고 기록이 있어 코드를 바꿀 수 없습니다":undefined} onClick={()=>{setFound(null);setTerm(form.item_code||form.item_name);setForm({...form,picking:true});}}>{form.item_code?'코드 바꾸기':'이카운트 코드 연결'}</button></div>
     <label>품목명</label>{form.item_code?<div><b>{form.item_name}</b> <small className="sk-sub">(이카운트 값)</small></div>:<input value={form.item_name} aria-label="품목명" placeholder="발주서 품목명과 똑같이" onChange={e=>setForm({...form,item_name:e.target.value})}/>}
     <label>규격</label>{form.item_code?<div className="sk-sub">{form.spec||'—'}</div>:<input value={form.spec} aria-label="규격" placeholder="발주서 규격과 똑같이" onChange={e=>setForm({...form,spec:e.target.value})}/>}
     <label>단위</label><select value={form.unit} aria-label="단위" disabled={form.used} title={form.used?'입출고 기록이 있어 바꿀 수 없습니다':undefined} onChange={e=>setForm({...form,unit:e.target.value})}>{UNITS.map(u=><option key={u}>{u}</option>)}</select>
     <label>구분</label><span className="sk-seg">{(['완제품','구매품'] as const).map(k=><button key={k} type="button" className={form.kind===k?'on':''} onClick={()=>setForm({...form,kind:k})}>{k}</button>)}</span>
     <label>안전재고</label><input type="number" min="0" step="any" value={form.safety_qty} aria-label="안전재고" onChange={e=>setForm({...form,safety_qty:e.target.value})}/>
     <label>메모</label><input value={form.note} aria-label="품목 메모" onChange={e=>setForm({...form,note:e.target.value})}/>
     {form.id&&<><label>사용</label><label className="sk-check"><input type="checkbox" checked={form.active} onChange={e=>setForm({...form,active:e.target.checked})}/> 사용 중(끄면 입고·출고 고르기에서 숨김)</label></>}
    </div>}
    {!form.picking&&form.used&&<p className="sk-sub">입출고 기록이 있는 품목은 단위와 이미 붙은 품목코드를 바꿀 수 없어요. 코드 없는 품목에 코드를 처음 연결하는 것은 됩니다.</p>}
    {popErr&&<p className="sk-warn" role="alert">{popErr}</p>}
   </div>
   <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setForm(null)}>취소</button>{!form.picking&&<button type="button" className="sk-btn pri" disabled={busy} onClick={()=>void save()}>{busy?'저장 중…':'저장'}</button>}</div>
  </div></div>}
 </section>;
}
