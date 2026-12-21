import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import {Pager,savedPageSize,type StockItem} from './StockBoard';
import './stockBoard.css';

// 품목관리(재고관리 하위 메뉴, 2026-12-18 사용자 요청: 재고는 품목코드로 관리).
// 재고 품목 = 이카운트 품목 목록(ecount_products)에서 찾아 등록. 코드가 있으면 품목명·규격은 이카운트 값.
// 작업지시 때 발주서 품목코드 + 단위가 같으면 그 재고를 쓴다(00073 기타품목·코드 없는 품목은 품목명·규격·단위로).
// 이카운트 품목 전체를 쪽 나눔으로 보여 주고 품목마다 "재고 사용" 알약 버튼으로 켜고 끔(2026-12-18 사용자 요청). 필터: 전체 / 재고 사용 / 재고 안 씀 / 코드 없는 재고 품목.
// DB: supabase/migrations/20261218120000_stock_item_code.sql, 20261218150000_stock_product_toggle.sql
type Product={prod_cd:string;prod_des:string;size_des:string|null;unit:string|null};
type PRow={prod_cd:string;prod_des:string;size_des:string|null;unit:string|null;stock_id:string|null;active:boolean;kind:'완제품'|'구매품'|null;stock_unit:string|null;safety_qty:number|null;note:string|null;on_hand:number|null;part?:string|null;mat?:string|null};
// 대분류·세부·재질(2026-12-22 사용자 요청, 시안 docs/mockup/item-category.html 1번 + 재질). 이카운트 분류가 비어 있어 품목명으로 나눔.
// DB: supabase/migrations/20261222100000_stock_product_category.sql (세부 = 품목명 앞글자, 재질 = 품목명 끝 괄호)
type Cat='all'|'tray'|'duct'|'etc';
const CATS:{k:Cat;t:string;sub:string;parts?:[string,string][]}[]=[
 {k:'all',t:'전체',sub:'모든 품목'},
 {k:'tray',t:'트레이',sub:'C/T · M/T · CABLE TRAY',parts:[['C/T','C/T'],['M/T','M/T'],['CABLE TRAY','CABLE TRAY']]},
 {k:'duct',t:'덕트',sub:'C/D · P/D · CABLE DUCT',parts:[['C/D','C/D'],['P/D','P/D'],['CABLE DUCT','CABLE DUCT'],['PERFORATED','PERFORATED DUCT']]},
 {k:'etc',t:'기타',sub:'브라켓 · 형강 · 소모품 등'},
];
const MATS=['GI','GI+분체','HR','HR+분체','H.D.G','P/M','기타'];
type Group={p:string|null;m:string;n:number};
const catOf=(part:string|null|undefined):Cat=>!part?'etc':CATS.find(c=>c.parts?.some(([k])=>k===part))?.k||'etc';
// 여러 품목 한 번에 켜기/끄기(2026-12-21 사용자 요청). DB: 20261221090000_stock_product_bulk.sql
type Bulk={on:boolean;rows:PRow[];unit:string;loading:boolean;all:boolean};
const MAX_BULK=2000;
const needUnit=(p:PRow)=>!p.stock_id&&!UNITS.includes(String(p.unit||'').toUpperCase());
type Form={id:string|null;item_code:string;item_name:string;spec:string;unit:string;kind:'완제품'|'구매품';safety_qty:string;note:string;active:boolean;used:boolean;picking:boolean};
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const UNITS=['M','EA','SET'];

export default function StockItemMaster({db,canEdit,focusId,onFocusDone}:{db:SupabaseClient;canEdit:boolean;focusId?:string|null;onFocusDone?:()=>void}){
 const[items,setItems]=useState<(StockItem&{moves:number})[]>([]);
 const[loading,setLoading]=useState(true);
 const[msg,setMsg]=useState('');
 const[busy,setBusy]=useState(false);
 const[q,setQ]=useState('');
 const[view,setView]=useState<'all'|'used'|'unused'|'nocode'>('all');
 const[page,setPage]=useState(0);
 const[size,setSize]=useState(savedPageSize); // 한 페이지 개수(20·50·100)
 const[cat,setCat]=useState<Cat>('all');
 const[part,setPart]=useState('');
 const[mat,setMat]=useState('');
 const[groups,setGroups]=useState<Group[]|null>(null); // 세부·재질별 품목 수(검색어·재고 사용 필터 반영). null = 아직 없음
 const[catOk,setCatOk]=useState(true); // 테스트 DB에 대분류 함수가 아직 없으면 false(대분류 칸 숨김)
 const countsKey=useRef('');
 const[prows,setProws]=useState<PRow[]>([]);
 const[ptotal,setPtotal]=useState(0);
 const[allTotal,setAllTotal]=useState<number|null>(null);
 const[ploading,setPloading]=useState(true);
 const[unitAsk,setUnitAsk]=useState<PRow|null>(null);
 const[reloadKey,setReloadKey]=useState(0);
 const[sel,setSel]=useState<Map<string,PRow>>(new Map());
 const[bulk,setBulk]=useState<Bulk|null>(null);
 const[bulkErr,setBulkErr]=useState('');
 const[form,setForm]=useState<Form|null>(null);
 const[popErr,setPopErr]=useState('');
 const[term,setTerm]=useState('');
 const[found,setFound]=useState<Product[]|null>(null);
 const[searching,setSearching]=useState(false);
 useBackLayer(!!form,()=>setForm(null));
 useBackLayer(!!unitAsk,()=>setUnitAsk(null));
 useBackLayer(!!bulk,()=>{if(!busy)setBulk(null);});
 useEffect(()=>{if(!form&&!unitAsk&&!bulk)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){setForm(null);setUnitAsk(null);if(!busy)setBulk(null);}};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[form,unitAsk,bulk,busy]);
 useEffect(()=>{setPopErr('');},[!!form]);

 async function load(){
  setLoading(true);
  const r=await db.rpc('list_mes_stock');
  if(r.error)setMsg('품목을 불러오지 못했습니다: '+r.error.message);
  setItems(((r.data as (StockItem&{moves:number})[])||[]).map(x=>({...x,on_hand:Number(x.on_hand),reserved:Number(x.reserved),safety_qty:Number(x.safety_qty),moves:Number(x.moves||0)})));
  setLoading(false);
 }
 useEffect(()=>{void load();},[db]);
 // 이카운트 품목 목록(검색어는 잠깐 멈춘 뒤 찾음)
 useEffect(()=>{if(view==='nocode')return;let live=true;const t=setTimeout(async()=>{
  setPloading(true);
  // 탭·칩 숫자(groups)는 검색어·필터가 바뀔 때만 다시 셈(쪽 넘기기·대분류 바꾸기는 안 셈)
  const key=JSON.stringify([q,view,reloadKey]);const counts=catOk&&countsKey.current!==key;
  let r=catOk?await db.rpc('list_mes_stock_products',{p_term:q,p_filter:view,p_offset:page*size,p_limit:size,p_cat:cat,p_part:part,p_mat:mat,p_counts:counts})
   :await db.rpc('list_mes_stock_products',{p_term:q,p_filter:view,p_offset:page*size,p_limit:size});
  if(!live)return;
  // 대분류 DB 변경 전이면(새 값을 모르는 함수) 예전 방식으로 다시
  if(r.error&&catOk&&/p_cat|function|schema cache/i.test(r.error.message)){setCatOk(false);setPloading(false);return;}
  if(r.error){setMsg('품목 목록을 불러오지 못했습니다: '+r.error.message);setProws([]);setPtotal(0);}
  else{const d=r.data as {total:number;rows:PRow[];groups?:Group[]|null};if(counts&&d.groups){countsKey.current=key;setGroups(d.groups.map(g=>({...g,n:Number(g.n)})));}setProws((d.rows||[]).map(x=>({...x,on_hand:x.on_hand==null?null:Number(x.on_hand),safety_qty:x.safety_qty==null?null:Number(x.safety_qty)})));setPtotal(Number(d.total||0));if(view==='all'&&!q.trim()&&cat==='all'&&!part&&!mat)setAllTotal(Number(d.total||0));}
  setPloading(false);
 },q.trim()?350:0);return()=>{live=false;clearTimeout(t);};},[db,q,view,page,size,reloadKey,cat,part,mat,catOk]);
 useEffect(()=>{setPage(0);setSel(new Map());},[q,view,cat,part,mat]);
 useEffect(()=>{setPage(0);},[size]);

 // 고른 품목(쪽을 넘겨도 유지) 또는 검색 결과 전체를 한 번에 켜기/끄기
 const pickRow=(p:PRow)=>setSel(m=>{const n=new Map(m);if(n.has(p.prod_cd))n.delete(p.prod_cd);else n.set(p.prod_cd,p);return n;});
 const pageAll=prows.length>0&&prows.every(p=>sel.has(p.prod_cd));
 const pickPage=()=>setSel(m=>{const n=new Map(m);for(const p of prows){if(pageAll)n.delete(p.prod_cd);else n.set(p.prod_cd,p);}return n;});
 async function openBulk(on:boolean,all:boolean){
  if(!canEdit||busy)return;setBulkErr('');setMsg('');
  if(!all){setBulk({on,rows:[...sel.values()].filter(p=>p.active!==on),unit:'',loading:false,all});return;}
  setBulk({on,rows:[],unit:'',loading:true,all});
  const got:PRow[]=[];
  for(let off=0;off<Math.min(ptotal,MAX_BULK);off+=200){
   const r=await db.rpc('list_mes_stock_products',catOk?{p_term:q,p_filter:view,p_offset:off,p_limit:200,p_cat:cat,p_part:part,p_mat:mat,p_counts:false}:{p_term:q,p_filter:view,p_offset:off,p_limit:200});
   if(r.error){setBulkErr('검색 결과를 불러오지 못했습니다: '+r.error.message);break;}
   const d=r.data as {rows:PRow[]};got.push(...(d.rows||[]));if((d.rows||[]).length<200)break;
  }
  setBulk(b=>b&&{...b,rows:got.filter(p=>p.active!==on).map(x=>({...x,on_hand:x.on_hand==null?null:Number(x.on_hand)})),loading:false});
 }
 async function runBulk(){
  if(!bulk||busy||bulk.loading||!bulk.rows.length)return;
  const need=bulk.on?bulk.rows.filter(needUnit):[];
  if(need.length&&!bulk.unit){setBulkErr('단위가 M·EA·SET가 아닌 품목의 재고 단위를 고르거나 "이 품목은 빼기"를 고르세요.');return;}
  const codes=bulk.rows.filter(p=>!(bulk.unit==='skip'&&needUnit(p))).map(p=>p.prod_cd);
  if(!codes.length){setBulkErr('처리할 품목이 없습니다.');return;}
  setBusy(true);setBulkErr('');
  const r=await db.rpc('set_mes_stock_products',{p_codes:codes,p_on:bulk.on,p_unit:bulk.unit&&bulk.unit!=='skip'?bulk.unit:null});
  setBusy(false);
  if(r.error){setBulkErr('바꾸지 못했습니다: '+r.error.message);return;}
  const d=r.data as {done:number;skipped:{code:string;reason:string}[]};
  const left=bulk.rows.length-codes.length+(d.skipped||[]).length;
  setMsg(`${fmt(d.done)}개 품목의 재고 사용을 ${bulk.on?'켰습니다':'껐습니다'}.`+(left?` 처리 안 된 품목 ${left}개${d.skipped?.length?' (예: '+d.skipped.slice(0,3).map(x=>x.code+' '+x.reason).join(', ')+')':''}.`:''));
  setBulk(null);setSel(new Map());setReloadKey(k=>k+1);void load();
 }
 async function toggle(p:PRow,unit?:string){
  if(!canEdit||busy)return;
  const on=!p.active;
  if(on&&!p.stock_id&&!unit&&!UNITS.includes(String(p.unit||'').toUpperCase())){setUnitAsk(p);return;}
  if(!on&&Number(p.on_hand||0)!==0&&!window.confirm(`${p.prod_des} 재고가 ${fmt(Number(p.on_hand))} 남아 있어요.\n재고 사용을 끌까요? (기록은 남고, 다시 켜면 그대로 돌아와요)`))return;
  setBusy(true);setMsg('');
  const r=await db.rpc('set_mes_stock_product',{p_code:p.prod_cd,p_on:on,p_unit:unit||null});
  setBusy(false);setUnitAsk(null);
  if(r.error){setMsg('바꾸지 못했습니다: '+r.error.message);return;}
  setProws(rs=>rs.map(x=>x.prod_cd===p.prod_cd?{...x,active:on,stock_id:(r.data as string)||x.stock_id,kind:x.kind||'완제품',stock_unit:x.stock_unit||unit||String(p.unit||'').toUpperCase(),safety_qty:x.safety_qty??0,on_hand:x.on_hand??0}:x));
  void load();
 }
 async function setKindOf(p:PRow,k:'완제품'|'구매품'){
  const x=items.find(i=>i.id===p.stock_id);if(!x||busy||!canEdit||x.kind===k)return;
  setBusy(true);
  const r=await db.rpc('save_mes_stock_item',{p_id:x.id,p_item_code:x.item_code,p_item_name:x.item_name,p_spec:x.spec,p_unit:x.unit,p_kind:k,p_safety_qty:x.safety_qty,p_note:x.note,p_active:x.active});
  setBusy(false);
  if(r.error){setMsg('바꾸지 못했습니다: '+r.error.message);return;}
  setProws(rs=>rs.map(y=>y.prod_cd===p.prod_cd?{...y,kind:k}:y));void load();
 }
 // 재고관리 화면의 "품목 정보 수정"에서 넘어오면 그 품목을 바로 연다
 useEffect(()=>{if(!focusId||loading)return;const x=items.find(i=>i.id===focusId);if(x)edit(x);onFocusDone?.();},[focusId,loading]);

 const byCode=useMemo(()=>new Map(items.filter(x=>x.item_code).map(x=>[String(x.item_code).toUpperCase(),x])),[items]);
 const has=(v:string|null|undefined,s:string)=>String(v||'').toLowerCase().includes(s);
 const s=q.trim().toLowerCase();
 const rows=items.filter(x=>!x.item_code&&(!s||has(x.item_name,s)||has(x.spec,s)));
 const cnt={all:allTotal,used:items.filter(x=>x.item_code&&x.active).length,unused:allTotal==null?null:allTotal-items.filter(x=>x.item_code&&x.active).length,nocode:items.filter(x=>!x.item_code).length};

 // 탭·칩 숫자: 고른 대분류·세부·재질 조건으로 groups를 더함
 const gCount=(c:Cat,p:string,m:string)=>groups?groups.filter(g=>(p?g.p===p:c==='all'||catOf(g.p)===c)&&(!m||g.m===m)).reduce((a,g)=>a+g.n,0):null;
 const nf=(n:number|null)=>n==null?'…':fmt(n);
 const curCat=CATS.find(c=>c.k===cat)!;
 const filtered=!!q.trim()||cat!=='all'||!!mat;

 function edit(x:StockItem&{moves:number}){setFound(null);setTerm('');setForm({id:x.id,item_code:x.item_code||'',item_name:x.item_name,spec:x.spec,unit:x.unit,kind:x.kind,safety_qty:String(x.safety_qty),note:x.note,active:x.active,used:x.moves>0||x.reserved>0,picking:false});}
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
  setMsg(form.id?'품목 정보를 고쳤습니다.':'재고 품목으로 등록했습니다.');setForm(null);await load();setReloadKey(k=>k+1);
 }

 return <section className="sk">
  <div className="sk-head"><div><h2>품목관리 <small className="sk-sub">재고관리</small></h2><p className="hint">이카운트 품목이 모두 나옵니다. 재고로 관리할 품목은 <b>재고 사용</b> 알약을 켜세요(처음 켜면 구분 완제품·안전재고 0으로 만들어지고, 줄을 누르면 고칠 수 있어요). 작업지시 때 발주서 품목코드와 단위가 같으면 이 재고를 씁니다.</p></div>
   <div className="sk-head-r"><button type="button" className="sk-btn ghost" onClick={()=>{void load();setReloadKey(k=>k+1);}}>새로고침</button></div></div>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  <div className="sk-kpis">
   {([['all','k1','이카운트 품목','전체'],['used','k3','재고 사용','알약 켠 품목'],['unused','k4','재고 안 씀','알약 끈 품목'],...(cnt.nocode?[['nocode','k2','코드 없는 재고','코드 연결이 필요해요']]:[])] as [typeof view,string,string,string][]).map(([v,c,t,sub])=><button key={v} type="button" className={c+(view===v?' on':'')} aria-pressed={view===v} onClick={()=>setView(v)}><span><b>{t}</b><small>{sub}</small></span><strong>{cnt[v]==null?'…':fmt(cnt[v]!)}</strong></button>)}
  </div>
  {catOk&&view!=='nocode'&&<>
   <div className="sk-cats" role="group" aria-label="대분류">{CATS.map(c=><button key={c.k} type="button" className={cat===c.k?'on':''} aria-pressed={cat===c.k} onClick={()=>{setCat(c.k);setPart('');}}><span><b>{c.t}</b><small>{c.sub}</small></span><strong>{nf(gCount(c.k,'',mat))}</strong></button>)}</div>
   {curCat.parts&&<div className="sk-chips" role="group" aria-label="세부 분류"><span>세부</span><button type="button" className={!part?'on':''} aria-pressed={!part} onClick={()=>setPart('')}>{curCat.t} 전체</button>{curCat.parts.map(([k,t])=><button key={k} type="button" className={part===k?'on':''} aria-pressed={part===k} onClick={()=>setPart(k)}>{t} <i>{nf(gCount(cat,k,mat))}</i></button>)}</div>}
   <div className="sk-chips is-mat" role="group" aria-label="재질"><span>재질</span><button type="button" className={!mat?'on':''} aria-pressed={!mat} onClick={()=>setMat('')}>전체</button>{MATS.map(m=><button key={m} type="button" className={mat===m?'on':''} aria-pressed={mat===m} onClick={()=>setMat(m)}>{m} <i>{nf(gCount(cat,part,m))}</i></button>)}</div>
  </>}
  <div className="sk-tools">
   <label className="sk-field is-wide"><input value={q} placeholder="품목코드·품목명·규격 (? = 아무 글자, 예: 2HSB40*40*?H2.0)" aria-label="품목 검색" onChange={e=>setQ(e.target.value)}/></label>
   <span className="sk-seg" role="group" aria-label="재고 사용 필터">{([['all','전체'],['used','재고 사용'],['unused','재고 안 씀']] as const).map(([k,t])=><button key={k} type="button" className={view===k?'on':''} aria-pressed={view===k} onClick={()=>setView(k)}>{t}</button>)}</span>
   {view==='nocode'?<span className="sk-total">코드 없는 재고 품목 {rows.length}개</span>
    :null}
  </div>
  {canEdit&&view!=='nocode'&&<div className="sk-bulk">
   <span className="sk-total">{sel.size?<><b>{fmt(sel.size)}개</b> 선택</>:'체크 칸으로 여러 품목을 고를 수 있어요'}</span>
   <button type="button" className="sk-btn sm grn" disabled={!sel.size||busy} onClick={()=>void openBulk(true,false)}>선택 품목 재고 사용 켜기</button>
   <button type="button" className="sk-btn sm" disabled={!sel.size||busy} onClick={()=>void openBulk(false,false)}>선택 품목 끄기</button>
   {sel.size>0&&<button type="button" className="sk-btn sm ghost" onClick={()=>setSel(new Map())}>선택 해제</button>}
   {filtered&&ptotal>0&&view!=='used'&&<button type="button" className="sk-btn sm pri" disabled={busy||ptotal>MAX_BULK} title={ptotal>MAX_BULK?`${q.trim()?'검색 결과':'고른 분류'}가 ${fmt(MAX_BULK)}개를 넘어요. 검색어나 분류를 더 좁혀 주세요.`:undefined} onClick={()=>void openBulk(true,true)}>{q.trim()?'검색 결과':'고른 분류'} {fmt(ptotal)}개 모두 켜기</button>}
   {filtered&&ptotal>0&&view==='used'&&<button type="button" className="sk-btn sm" disabled={busy||ptotal>MAX_BULK} onClick={()=>void openBulk(false,true)}>{q.trim()?'검색 결과':'고른 분류'} {fmt(ptotal)}개 모두 끄기</button>}
  </div>}
  {view==='nocode'?<div className="sk-table"><p className="sk-sub" style={{margin:'8px 12px'}}>예전에 품목명으로 만든 재고 품목입니다. 줄을 눌러 <b>이카운트 코드 연결</b>을 해 주세요.</p><table><thead><tr><th>품목코드</th><th>구분</th><th>품목명</th><th>규격</th><th>단위</th><th className="num">안전재고</th><th className="num">현재고</th><th>사용</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={8} className="sk-empty">불러오는 중…</td></tr>:!rows.length?<tr><td colSpan={8} className="sk-empty">코드 없는 재고 품목이 없습니다.</td></tr>:rows.map(x=><tr key={x.id} className={'sk-row'+(x.active?'':' is-off')} onClick={()=>canEdit&&edit(x)} title={canEdit?'품목 정보 수정':undefined}>
    <td><span className="sk-st low">코드 없음</span></td><td><span className={'sk-kd '+(x.kind==='구매품'?'buy':'fg')}>{x.kind}</span></td><td><b>{x.item_name}</b></td><td className="sk-sub">{x.spec}</td><td>{x.unit}</td>
    <td className="num sk-sub">{fmt(x.safety_qty)}</td><td className="num"><b>{fmt(x.on_hand)}</b> <small>{x.unit}</small></td><td>{x.active?<small>사용</small>:<small className="sk-sub">사용 안 함</small>}</td></tr>)}</tbody></table></div>
  :<>{prows.length>0&&<Pager top total={ptotal} page={page} size={size} onPage={setPage} onSize={setSize} busy={ploading}/>}<div className="sk-table"><table className={ploading?'is-loading':''}><thead><tr>{canEdit&&<th className="sk-ck"><input type="checkbox" aria-label="이 쪽 품목 모두 선택" checked={pageAll} disabled={!prows.length} onChange={pickPage}/></th>}<th>재고 사용</th><th>품목코드</th>{catOk&&<th>대분류</th>}<th>품목명</th>{catOk&&<th>재질</th>}<th>규격</th><th>단위</th><th>구분</th><th className="num">안전재고</th><th className="num">현재고</th></tr></thead>
   <tbody>{ploading&&!prows.length?<tr><td colSpan={(canEdit?9:8)+(catOk?2:0)} className="sk-empty">불러오는 중…</td></tr>:!prows.length?<tr><td colSpan={(canEdit?9:8)+(catOk?2:0)} className="sk-empty">{view==='used'?'재고 사용을 켠 품목이 없습니다. "전체"에서 알약을 켜세요.':'조건에 맞는 품목이 없습니다.'}</td></tr>:prows.map(p=>{const x=p.stock_id?items.find(i=>i.id===p.stock_id):undefined;const u=p.stock_unit||String(p.unit||'').toUpperCase();
    return <tr key={p.prod_cd} className={(p.active?'is-on':'')+(sel.has(p.prod_cd)?' is-picked':'')+(p.active&&x&&canEdit?' sk-row':'')} onClick={()=>{if(p.active&&x&&canEdit)edit(x);}} title={p.active&&x&&canEdit?'품목 정보 수정(안전재고·메모 등)':undefined}>
     {canEdit&&<td className="sk-ck" onClick={e=>{e.stopPropagation();pickRow(p);}}><input type="checkbox" aria-label={`${p.prod_cd} 선택`} checked={sel.has(p.prod_cd)} onClick={e=>e.stopPropagation()} onChange={()=>pickRow(p)}/></td>}
     <td onClick={e=>e.stopPropagation()}><button type="button" role="switch" aria-checked={p.active} aria-label={`${p.prod_cd} 재고 사용`} className={'sk-pill'+(p.active?' on':'')} disabled={!canEdit||busy} onClick={()=>void toggle(p)}><i/>{p.active?'사용':'안 씀'}</button></td>
     <td><span className="sk-code">{p.prod_cd}</span></td>{catOk&&<td>{(()=>{const c=catOf(p.part);return <span className={'sk-cat '+c}>{CATS.find(x=>x.k===c)!.t}</span>;})()}</td>}<td><b>{p.prod_des}</b></td>{catOk&&<td>{p.mat&&p.mat!=='기타'?<span className="sk-mat">{p.mat}</span>:<small className="sk-sub">—</small>}</td>}<td className="sk-sub">{p.size_des}</td><td>{p.active?u:p.unit}</td>
     <td onClick={e=>e.stopPropagation()}>{p.active?<span className="sk-seg sm">{(['완제품','구매품'] as const).map(k=><button key={k} type="button" className={p.kind===k?'on':''} disabled={!canEdit||busy} onClick={()=>void setKindOf(p,k)}>{k}</button>)}</span>:<small className="sk-sub">—</small>}</td>
     <td className="num sk-sub">{p.active?fmt(Number(p.safety_qty||0)):'—'}</td><td className="num">{p.active?<><b>{fmt(Number(p.on_hand||0))}</b> <small>{u}</small></>:<small className="sk-sub">{p.stock_id&&Number(p.on_hand||0)!==0?fmt(Number(p.on_hand))+' '+u:'—'}</small>}</td></tr>;})}</tbody></table></div>
  <Pager total={ptotal} page={page} size={size} onPage={setPage} onSize={setSize} busy={ploading}/></>}

  {unitAsk&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setUnitAsk(null)}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="재고 단위 고르기" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>재고 단위 고르기</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setUnitAsk(null)}>✕</button></div>
   <div className="sk-pop-b"><p><b>{unitAsk.prod_des}</b> <span className="sk-sub">{unitAsk.size_des}</span></p><p className="sk-sub">이카운트 단위가 "{unitAsk.unit||'없음'}"입니다. 발주서에서 쓰는 재고 단위를 골라 주세요.</p>
    <div className="sk-unit-pick">{UNITS.map(u=><button key={u} type="button" className="sk-btn pri" disabled={busy} onClick={()=>void toggle(unitAsk,u)}>{u}</button>)}</div></div>
  </div></div>}

  {bulk&&(()=>{const need=bulk.on?bulk.rows.filter(needUnit):[];const stocked=bulk.on?[]:bulk.rows.filter(p=>Number(p.on_hand||0)!==0);const n=bulk.rows.length-(bulk.unit==='skip'?need.length:0);
   return <div className="sk-ov" role="presentation" onClick={()=>!busy&&setBulk(null)}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="재고 사용 한 번에 바꾸기" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>재고 사용 {bulk.on?'켜기':'끄기'}</h3><button type="button" className="sk-x" aria-label="닫기" disabled={busy} onClick={()=>setBulk(null)}>✕</button></div>
   <div className="sk-pop-b">
    {bulk.loading?<p className="sk-sub">검색 결과를 모으는 중…</p>:!bulk.rows.length?<p>{bulk.on?'고른 품목이 모두 이미 재고 사용 중입니다.':'고른 품목이 모두 이미 꺼져 있습니다.'}</p>:<>
     <p><b>{fmt(bulk.rows.length)}개</b> 품목의 재고 사용을 {bulk.on?'켭니다. 처음 켜는 품목은 구분 완제품·안전재고 0으로 만들어집니다':'끕니다. 기록은 남고 다시 켜면 그대로 돌아옵니다'}.{bulk.all&&<span className="sk-sub"> (검색 "{q.trim()}" 결과)</span>}</p>
     <ul className="sk-bulk-list">{bulk.rows.slice(0,6).map(p=><li key={p.prod_cd}><span className="sk-code">{p.prod_cd}</span> {p.prod_des} <span className="sk-sub">{p.size_des}</span></li>)}{bulk.rows.length>6&&<li className="sk-sub">… 외 {fmt(bulk.rows.length-6)}개</li>}</ul>
     {need.length>0&&<div className="sk-bulk-unit"><p><b>{fmt(need.length)}개</b>는 이카운트 단위가 M·EA·SET가 아닙니다({[...new Set(need.map(p=>p.unit||'없음'))].slice(0,4).join(', ')}). 재고 단위를 골라 주세요.</p>
      <div className="sk-unit-pick">{UNITS.map(u=><button key={u} type="button" className={'sk-btn'+(bulk.unit===u?' pri':'')} aria-pressed={bulk.unit===u} onClick={()=>{setBulkErr('');setBulk({...bulk,unit:u});}}>{u}</button>)}<button type="button" className={'sk-btn'+(bulk.unit==='skip'?' pri':'')} aria-pressed={bulk.unit==='skip'} onClick={()=>{setBulkErr('');setBulk({...bulk,unit:'skip'});}}>이 품목은 빼기</button></div></div>}
     {stocked.length>0&&<p className="sk-warn">이 중 {fmt(stocked.length)}개는 재고가 남아 있습니다. 꺼도 재고 기록은 그대로 남습니다.</p>}
    </>}
    {bulkErr&&<p className="sk-warn" role="alert">{bulkErr}</p>}
   </div>
   <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setBulk(null)}>취소</button>{!bulk.loading&&bulk.rows.length>0&&<button type="button" className={'sk-btn '+(bulk.on?'grn':'pri')} disabled={busy} onClick={()=>void runBulk()}>{busy?'저장 중…':`${fmt(n)}개 ${bulk.on?'켜기':'끄기'}`}</button>}</div>
  </div></div>;})()}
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
