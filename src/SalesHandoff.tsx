import {PhoneFilter,phoneHit,usePhoneQuery} from './phone';
import React,{useEffect,useMemo,useState} from 'react';
import {useBackLayer} from './backNav';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Pager,savedPageSize} from './StockBoard';
import {isShipCode} from './shipCode';
import {vatOf,won} from './orderPrices';
import {SALE_API_LABEL,buildSalePayload,dayOf,saleIssues,saleRows,saleTotal,supplyOf,toTsv,toXlsx,type Sale,type SalesConfig} from './salesSheet';
import SalesPriceDialog from './SalesPriceDialog';
import './stockBoard.css';
import './purchase.css';
import './salesHandoff.css';

// 판매대기(2026-12-27 사용자 선택 시안 A, docs/mockup/sales-handoff.html)
// 출고완료된 것이 자동으로 쌓이고, 골라서 이카운트 판매입력 [웹자료올리기]에 붙여 넣을 자료를 만든다. 이카운트로 보내는 기능은 없다.
// DB: supabase/migrations/20261227210000_sales_handoff.sql
type Tab='todo'|'check'|'done'|'all';
const keyOf=(s:Sale)=>s.request_id+':'+s.order_id;
const num=(s:Sale)=>({...s,lines:s.lines.map(l=>({...l,qty:Number(l.qty),order_qty:Number(l.order_qty),unit_price:l.unit_price==null?null:Number(l.unit_price),amount:l.amount==null?null:Number(l.amount)}))});
// 넘긴 뒤 바뀐 것이 수량인지, 단가인지
const qtyChanged=(s:Sale)=>!s.snapshot||s.lines.some(l=>s.snapshot![l.line_id]!=null?Number(s.snapshot![l.line_id])!==l.qty:!isShipCode(l.item_name))||Object.keys(s.snapshot).some(k=>!s.lines.some(l=>l.line_id===k));
export const saleKind=(s:Sale):Exclude<Tab,'all'>=>{if(s.changed)return 'check';if(s.status==='done')return 'done';const i=saleIssues(s);return i.block.length||i.warn.length?'check':'todo';};
const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const md=(d:string)=>{if(!d)return '';const t=new Date(d+'T00:00:00');return `${d.slice(5)}(${'일월화수목금토'[t.getDay()]})`;};
const at=(iso:string|null)=>{if(!iso)return '';const t=new Date(iso);return `${dayOf(iso).slice(5)} ${String(t.getHours()).padStart(2,'0')}:${String(t.getMinutes()).padStart(2,'0')}`;};
const NEEDDB=/function|relation|does not exist|schema cache/i;

// 왼쪽 메뉴 숫자: 아직 안 넘긴 것(확인 필요 포함)
export function useSalesTodo(db:SupabaseClient|null|undefined,enabled:boolean,refreshKey?:unknown){
 const[n,setN]=useState(0);
 useEffect(()=>{if(!db||!enabled){setN(0);return;}let live=true;void db.rpc('list_mes_sales_handoffs').then(({data,error})=>{if(live)setN(error?0:((data as Sale[])||[]).filter(s=>s.changed||s.status!=='done').length);});return()=>{live=false;};},[db,enabled,refreshKey]);
 return n;
}

async function copyText(t:string){
 try{await navigator.clipboard.writeText(t);return true;}catch{/* 주소가 https가 아니면 아래 방법 */}
 const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.appendChild(a);a.select();let ok=false;try{ok=document.execCommand('copy');}catch{ok=false;}a.remove();return ok;
}

type Ask={how:'copy'|'xlsx';list:Sale[]};
export default function SalesHandoff({db,onOpenOrder,onPrice,priceSaved=0,onChanged}:{db:SupabaseClient;/* 발주서 수정창으로 단가 입력. false면 작은 입력창 */onPrice?:(orderId:string)=>boolean;priceSaved?:number;onOpenOrder?:(orderId:string)=>void;onChanged?:()=>void}){
 const[rows,setRows]=useState<Sale[]>([]);const[loading,setLoading]=useState(true);const[msg,setMsg]=useState('');const[busy,setBusy]=useState(false);
 const[cfg,setCfg]=useState<SalesConfig>({start:'',io_type:'',warehouse:'1000',seller:''});const[cfgOpen,setCfgOpen]=useState<SalesConfig|null>(null);
 const[tab,setTab]=useState<Tab>('all');const[sort,setSort]=useState<'day'|'cust'>('day');
 const[qNo,setQNo]=useState('');const[qCust,setQCust]=useState('');const[qItem,setQItem]=useState('');const[from,setFrom]=useState('');const[to,setTo]=useState('');const[periodOpen,setPeriodOpen]=useState(false);
 const[page,setPage]=useState(0);const[size,setSize]=useState(savedPageSize);const[sel,setSel]=useState<Set<string>>(new Set());
 const[detail,setDetail]=useState<string|null>(null);const[price,setPrice]=useState<string|null>(null);const[ask,setAsk]=useState<Ask|null>(null);const[after,setAfter]=useState<{how:'copy'|'xlsx';list:Sale[]}|null>(null);
 useBackLayer(!!detail,()=>{if(!busy)setDetail(null);});useBackLayer(!!cfgOpen,()=>{if(!busy)setCfgOpen(null);});useBackLayer(!!ask,()=>setAsk(null));useBackLayer(!!after,()=>{/* 넣었는지 답해야 닫힌다 */});
 const[emps,setEmps]=useState<Record<string,string>>({});
 useEffect(()=>{void db.from('ecount_order_master').select('code,name').eq('kind','employee').then(({data})=>setEmps(Object.fromEntries(((data as {code:string;name:string}[])||[]).map(e=>[e.name.trim(),e.code]))));},[db]);
 async function load():Promise<Sale[]|null>{
  const [a,b]=await Promise.all([db.rpc('list_mes_sales_handoffs'),db.from('mes_ui_settings').select('value').eq('key','sales_handoff').maybeSingle()]);setLoading(false);
  if(b.data?.value)setCfg({start:'',io_type:'',warehouse:'',seller:'',...(b.data.value as Partial<SalesConfig>)});
  if(a.error){setMsg('판매대기 목록을 불러오지 못했습니다: '+a.error.message+(NEEDDB.test(a.error.message)?' (판매대기 DB가 아직 적용되지 않았을 수 있습니다)':''));return null;}
  const l=((a.data as Sale[])||[]).map(num);setRows(l);const ok=new Set(l.filter(s=>!s.changed&&s.status!=='done').map(keyOf));setSel(p=>new Set([...p].filter(k=>ok.has(k))));return l;
 }
 useEffect(()=>{void load();},[db]);// eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{if(!priceSaved)return;setMsg('저장했습니다. 발주서에도 반영됐습니다.');void load();},[priceSaved]);// eslint-disable-line react-hooks/exhaustive-deps
 const openPrice=(s:Sale)=>{setMsg('');setDetail(null);if(!onPrice?.(s.order_id))setPrice(keyOf(s));};
 useEffect(()=>{setPage(0);},[tab,sort,qNo,qCust,qItem,from,to]);
 const modal=!!(detail||ask||after||cfgOpen);
 useEffect(()=>{if(!modal)return;const k=(e:KeyboardEvent)=>{if(e.key!=='Escape'||busy||price)return;if(ask)setAsk(null);else if(cfgOpen)setCfgOpen(null);else if(after)setAfter(null);else setDetail(null);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[modal,ask,after,cfgOpen,busy,price]);
 const has=(v:unknown[],q:string)=>!q.trim()||v.join(' ').toLowerCase().includes(q.trim().toLowerCase());
 const pq=usePhoneQuery();
 const found=useMemo(()=>rows.filter(s=>{const d=dayOf(s.dispatched_at);return phoneHit(pq,[s.order_no,s.ecount_no,s.customer,s.project,...s.lines.flatMap(l=>[l.code,l.item_name,l.spec])])&&has([s.order_no,s.ecount_no],qNo)&&has([s.customer,s.project],qCust)&&has(s.lines.map(l=>[l.code,l.item_name,l.spec].join(' ')),qItem)&&(!from||!d||d>=from)&&(!to||!d||d<=to);}),[rows,qNo,qCust,qItem,from,to,pq]);
 const list=useMemo(()=>{const l=found.filter(s=>tab==='all'||saleKind(s)===tab);return sort==='cust'?[...l].sort((a,b)=>a.customer.localeCompare(b.customer,'ko')||String(b.dispatched_at).localeCompare(String(a.dispatched_at))):l;},[found,tab,sort]);
 const pg=Math.min(page,Math.max(0,Math.ceil(list.length/size)-1));const shown=list.slice(pg*size,(pg+1)*size);
 const can=(s:Sale)=>!s.changed&&s.status!=='done';
 const picked=rows.filter(s=>sel.has(keyOf(s)));const sendable=picked.filter(s=>!saleIssues(s).block.length);const selectable=list.filter(can);
 const keys=(l:Sale[])=>l.map(s=>({request_id:s.request_id,order_id:s.order_id}));
 async function mark(action:'export'|'done'|'undo'|'accept',l:Sale[]){
  setBusy(true);const {error}=await db.rpc('mark_mes_sales_handoffs',{p_action:action,p_keys:keys(l)});setBusy(false);
  if(error){setMsg('처리 실패: '+error.message);void load();return false;}onChanged?.();return true;
 }
 function start(how:'copy'|'xlsx'){
  if(!sendable.length)return;
  if(!cfg.io_type){setMsg('이카운트 거래유형 코드를 먼저 넣어 주세요(필수 칸입니다).');setCfgOpen({...cfg});return;}
  if(sendable.length<picked.length||sendable.some(s=>s.export_count>0||saleIssues(s).warn.length)){setAsk({how,list:sendable});return;}
  void send(how,sendable);
 }
 // 기록을 먼저 남기고, 방금 다시 읽은 최신 수량으로 자료를 만든다(다른 사람이 그사이 바꾼 수량이 섞이지 않게)
 async function send(how:'copy'|'xlsx',l:Sale[]){
  setAsk(null);if(!await mark('export',l))return;
  const fresh=await load();if(!fresh)return;
  const now=l.map(s=>fresh.find(x=>keyOf(x)===keyOf(s))).filter((s):s is Sale=>!!s&&s.lines.length>0&&!s.changed&&!saleIssues(s).block.length);
  if(now.length!==l.length){setMsg('그사이 출고 내용이 바뀐 것이 있어 멈췄습니다. 목록을 확인하고 다시 해 주세요.');return;}
  const data=saleRows(now,cfg);
  if(how==='copy'){if(!await copyText(toTsv(data))){setMsg('복사가 막혔습니다. [엑셀 받기]를 써 주세요.');return;}}
  else{const a=document.createElement('a');a.href=URL.createObjectURL(toXlsx(data));a.download=`이카운트판매_${dayOf(new Date().toISOString()).replace(/-/g,'')}_${now.length}건.xlsx`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
  setMsg('');setAfter({how,list:now});
 }
 async function done(l:Sale[]){if(await mark('done',l)){setAfter(null);setSel(new Set());setMsg(`판매 ${l.length}건을 "넘김"으로 표시했습니다.`);void load();}}
 async function undo(s:Sale){if(!window.confirm(`${s.order_no} ${s.customer}\n\n"넘김"을 취소할까요? 이카운트에 이미 넣은 판매는 지워지지 않습니다.`))return;if(await mark('undo',[s])){setMsg('"넘김"을 취소했습니다.');void load();}}
 async function accept(s:Sale){if(!window.confirm(`${s.order_no} ${s.customer}\n\n${s.lines.length?'이카운트 판매도 지금 MES 수량·단가로 고치셨나요?':'이카운트에 넣은 판매도 지우셨나요?'}`))return;if(await mark('accept',[s])){setDetail(null);setMsg('확인했습니다.');void load();}}
 async function saveSlip(s:Sale,v:string){const n=Number(v);if(!s.slip_date||!Number.isInteger(n)||n<1){setMsg('전표 번호는 1 이상의 숫자입니다.');return;}setBusy(true);const {error}=await db.rpc('save_mes_sales_slip',{p_order:s.order_id,p_date:s.slip_date,p_no:n});setBusy(false);if(error){setMsg('전표 번호 저장 실패: '+error.message);return;}setMsg('전표 번호를 저장했습니다.');void load();}
 async function saveCfg(){if(!cfgOpen)return;setBusy(true);const {error}=await db.rpc('save_mes_sales_config',{p:cfgOpen});setBusy(false);if(error){setMsg('설정 저장 실패: '+error.message);return;}setCfg(cfgOpen);setCfgOpen(null);setMsg('설정을 저장했습니다.');onChanged?.();void load();}
 const sumOf=(l:Sale[])=>l.reduce((t,s)=>t+saleTotal(s).sum,0);
 const TABS:[Tab,string][]=[['all','전체'],['todo','안 넘김'],['check','확인 필요'],['done','넘김']];
 const kindTag=(s:Sale)=>{const k=saleKind(s);return <><span className={'mes-order-state sh-'+k}>{k==='todo'?'안 넘김':k==='check'?'확인 필요':'넘김'}</span>{s.status==='done'?<small className="pr-sub">{at(s.done_at)} {s.doner}</small>:s.export_count>0?<small className="pr-sub">자료 받음 {at(s.exported_at)}</small>:null}</>;};
 // 단가가 없어 못 넘기는 건: 진행도 옆에서 바로 단가 넣기(발주서에도 저장됨)
 const noPrice=(s:Sale)=>s.lines.some(l=>supplyOf(l)==null&&!isShipCode(l.item_name));
 const ps=price?rows.find(s=>keyOf(s)===price):undefined;
 const issueText=(s:Sale)=>s.changed?(s.lines.length?(qtyChanged(s)?'넘긴 뒤 출고 수량이 바뀜':'넘긴 뒤 단가가 바뀜'):'넘긴 뒤 출고완료를 되돌림'):s.status==='done'?'':[...saleIssues(s).block,...saleIssues(s).warn].join(' · ');
 const summary=(s:Sale)=>s.lines.length?`${s.lines[0].item_name}${s.lines[0].spec?' ['+s.lines[0].spec+']':''}${s.lines.length>1?` 외 ${s.lines.length-1}건`:''}`:'';
 const d=detail?rows.find(s=>keyOf(s)===detail):undefined;
 return <section className="order-lookup mes-lookup-section sk pr pr-lookup sh">
  <div className="row"><h2>판매대기</h2><span className="pr-title-acts"><button type="button" className="secondary" onClick={()=>setCfgOpen({...cfg})}>설정</button><button type="button" className="secondary" onClick={()=>void load()}>새로고침</button></span></div>
  <p className="hint">출고완료된 것이 자동으로 쌓입니다. 골라서 자료를 복사해 이카운트 판매입력 [웹자료올리기]에 붙여 넣고 "넘김"으로 표시합니다. MES가 이카운트로 직접 보내지는 않습니다.</p>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  {!loading&&!cfg.start&&rows.length>0&&<p className="sk-msg">시작일을 정하지 않아 지난 출고가 모두 나옵니다. <button type="button" className="po-link" onClick={()=>setCfgOpen({...cfg})}>설정에서 시작일 정하기</button></p>}
  <PhoneFilter cls="order-lookup mes-lookup-section sk pr pr-lookup sh" active={!!(from||to)} reset={()=>{setFrom('');setTo('');}}><div className="mes-lookup-tools mes-lookup-multifilter">
   <div className="mes-lookup-period-filter"><span className="mes-lookup-period-label">기간검색</span><div className="mes-lookup-period-anchor">
    <button type="button" className={'mes-lookup-period-trigger'+(periodOpen?' is-open':'')} aria-label="출고일 기간검색 달력 열기" aria-expanded={periodOpen} onClick={()=>setPeriodOpen(v=>!v)}><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg></button>
    {(from||to)&&<span className="mes-lookup-period-value">{from||'전체'} ~ {to||'전체'}</span>}
    {periodOpen&&<div className="mes-lookup-period-popover"><div className="mes-lookup-period-popover-title">출고일 기간 선택</div>
     <label>시작일<input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label><label>종료일<input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
     <div className="mes-lookup-period-actions"><button type="button" className="secondary" onClick={()=>{setFrom('');setTo('');}}>기간 지우기</button><button type="button" onClick={()=>setPeriodOpen(false)}>확인</button></div></div>}
   </div></div>
   <input aria-label="발주번호 검색" placeholder="발주번호·주문서No. 검색" value={qNo} onChange={e=>setQNo(e.target.value)}/>
   <input aria-label="거래처 검색" placeholder="거래처 검색" value={qCust} onChange={e=>setQCust(e.target.value)}/>
   <input aria-label="품목 검색" placeholder="품목 검색" value={qItem} onChange={e=>setQItem(e.target.value)}/>
   <span>전체 {rows.length.toLocaleString()}건</span>
  </div></PhoneFilter>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="상태">{TABS.map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(tab===k?' active':'')+(k==='check'?' pr-late-pill':'')} aria-pressed={tab===k} onClick={()=>setTab(k)}>{t} <span className="shipment-pill-count">{found.filter(s=>k==='all'||saleKind(s)===k).length}</span></button>)}</div>
   <PhoneFilter cls="order-lookup mes-lookup-section sk pr pr-lookup sh"><div className="mes-lookup-group-tools"><div className="mes-lookup-sort" role="group" aria-label="정렬 방법"><span>정렬</span><div className="shipment-subtabs">{([['day','출고일순'],['cust','거래처순']] as const).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(sort===k?' active':'')} aria-pressed={sort===k} onClick={()=>setSort(k)}>{t}</button>)}</div></div></div></PhoneFilter>
   <div className="shipment-bulk">
    <label><input type="checkbox" checked={selectable.length>0&&selectable.every(s=>sel.has(keyOf(s)))} disabled={!selectable.length} onChange={e=>setSel(e.target.checked?new Set([...sel,...selectable.map(keyOf)]):new Set())}/> 전체 선택 ({picked.length}/{selectable.length})</label>
    <button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!sendable.length} title="이카운트 웹자료올리기 표에 그대로 붙여 넣을 수 있게 복사합니다" onClick={()=>start('copy')}>선택 {sendable.length}건 이카운트용 복사</button>
    <button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!sendable.length} onClick={()=>start('xlsx')}>엑셀 받기</button>
    <button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy||!picked.length} title="이카운트에 이미 넣은 것을 표시만 합니다" onClick={()=>{if(window.confirm(`고른 ${picked.length}건을 "넘김"으로 표시할까요?\n이카운트에 판매를 넣은 것만 표시하세요.`))void done(picked);}}>선택 {picked.length}건 넘김 표시</button>
   </div>
  </div>
  <div className="pr-resline"><div className="mes-lookup-result">조회 결과 <strong>{list.length.toLocaleString()}</strong>건 <span>· {sort==='cust'?'거래처순':'출고일순'}{picked.length?` · 선택 합계 ${won(sumOf(picked))}원(부가세 포함)`:''}</span></div>{!loading&&list.length>0&&<Pager top total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}</div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table sh-table" aria-label="판매대기 목록"><colgroup>{Array.from({length:8},(_,i)=><col key={i}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>출고일</th><th>발주번호</th><th>진행도</th><th>거래처명</th><th>품목명(요약)</th><th className="mes-lookup-num">공급가액</th><th className="mes-lookup-num">합계(부가세)</th></tr></thead>
   <tbody>{loading?<tr><td colSpan={8} className="mes-lookup-empty">불러오는 중…</td></tr>:!shown.length?<tr><td colSpan={8} className="mes-lookup-empty">{rows.length?'조건에 맞는 출고가 없습니다.':'아직 출고완료된 것이 없습니다. 출고관리에서 출고완료를 누르면 여기에 쌓입니다.'}</td></tr>:shown.map((s,i)=>{const k=keyOf(s),on=sel.has(k),n=pg*size+i+1,t=saleTotal(s),bad=issueText(s);return <tr key={k} className={'mes-lookup-row'+(on?' is-selected':'')} onClick={()=>setDetail(k)}>
    <td className="mes-lookup-select-cell" onClick={e=>e.stopPropagation()}><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} disabled={!can(s)} aria-label={`${n}번 ${s.order_no} ${on?'선택 해제':'선택'}`} onClick={()=>setSel(p=>{const x=new Set(p);on?x.delete(k):x.add(k);return x;})}>{n}</button></td>
    <td>{md(dayOf(s.dispatched_at))}</td>
    <td><button type="button" className="mes-lookup-link" onClick={e=>{e.stopPropagation();setDetail(k);}}>{s.order_no}</button>{s.ecount_no&&<small className="pr-sub">주문서 {s.ecount_no}</small>}</td>
    <td><span className="sh-state">{kindTag(s)}{s.status!=='done'&&noPrice(s)&&<button type="button" className="sk-btn sm sh-price-btn" onClick={e=>{e.stopPropagation();openPrice(s);}}>단가 입력하기</button>}</span></td>
    <td className="mes-lookup-customer">{s.customer}{s.project&&<small className="pr-sub">{s.project}</small>}</td>
    <td>{summary(s)}{s.parts>1&&<span className="sh-part">나눠 출고 {s.part}차</span>}{bad&&<small className="pr-sub"><span className="sh-bad">{bad}</span></small>}</td>
    <td className="mes-lookup-num">{t.sup?won(t.sup):''}</td><td className="mes-lookup-num"><b>{t.sum?won(t.sum):''}</b></td></tr>;})}</tbody></table></div>
  {!loading&&<Pager total={list.length} page={pg} size={size} onPage={setPage} onSize={n=>{setSize(n);setPage(0);}}/>}

  {d&&(()=>{const t=saleTotal(d),is=saleIssues(d);return <div className="sk-ov" role="presentation" onClick={()=>!busy&&setDetail(null)}><div className="sk-pop is-wide sh-pop" role="dialog" aria-modal="true" aria-label="판매 자료 상세" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{d.order_no} · {d.customer}</h3><span className="sk-sub">{[d.dispatched_at&&md(dayOf(d.dispatched_at))+' 출고',d.ecount_no&&'주문서 '+d.ecount_no,d.project].filter(Boolean).join(' · ')}</span><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setDetail(null)}>✕</button></div>
   <div className="sk-pop-b">
    {d.changed&&<div className="sh-note is-bad"><b>{d.lines.length?(qtyChanged(d)?'넘긴 뒤 출고 수량이 바뀌었습니다.':'넘긴 뒤 단가가 바뀌었습니다.'):'넘긴 뒤 출고완료를 되돌렸습니다.'}</b> 이카운트 판매도 {d.lines.length?'아래 내용으로 고친':'지운'} 다음 [이카운트에서도 고쳤음]을 누르세요.</div>}
    {!d.changed&&d.status!=='done'&&is.block.length>0&&<div className="sh-note is-bad"><b>{is.block.join(' · ')}</b> — 이카운트에 넣을 수 없어 복사에서 빠집니다. 발주서에서 채우거나, 이카운트에 직접 넣고 [넘김 표시]를 하세요.</div>}
    {!d.changed&&d.status!=='done'&&is.warn.length>0&&<div className="sh-note"><b>{is.warn.join(' · ')}</b> — 비운 채로 넘어갑니다. 이카운트에서 확인하세요.</div>}
    {d.lines.length>0&&<div className="sk-table"><table><thead><tr><th>No</th><th>품목코드</th><th>품목명 · 규격</th><th className="num">수량</th><th className="num">단가</th><th className="num">공급가액</th><th className="num">부가세</th></tr></thead><tbody>
     {d.lines.map(l=>{const a=supplyOf(l),old=d.changed&&d.snapshot?Number(d.snapshot[l.line_id]||0):null;return <tr key={l.line_id}><td className="sk-sub">{l.line_no}</td><td>{l.code||<span className="sh-bad">없음</span>}</td><td><b>{l.item_name}</b> <span className="sk-sub">{l.spec}</span></td><td className="num">{old!=null&&old!==l.qty&&<s className="sh-old">{fmt(old)}</s>} <b>{fmt(l.qty)}</b> {l.unit}{l.qty<l.order_qty&&<small className="sk-sub"> / {fmt(l.order_qty)}</small>}</td><td className="num">{l.unit_price?fmt(l.unit_price):''}</td><td className="num">{a==null?'':won(a)}</td><td className="num">{a==null?'':won(vatOf(a))}</td></tr>;})}
     <tr className="sh-sum"><td colSpan={5}><b>합계 {won(t.sum)}원</b></td><td className="num"><b>{won(t.sup)}</b></td><td className="num"><b>{won(t.vat)}</b></td></tr></tbody></table></div>}
    {d.lines.length>0&&!d.changed&&(()=>{const x=buildSalePayload(d,cfg,emps),first=x.payload.SaleList[0].BulkDatas;return <details className="sh-api"><summary>이카운트로 보낼 내용 미리보기 <small>(모의 — 보내지 않습니다)</small></summary>
     {x.errors.length>0&&<div className="sh-note is-bad"><b>이대로는 보낼 수 없음</b><ul>{x.errors.map(e=><li key={e}>{e}</li>)}</ul></div>}
     <dl>{['IO_DATE','CUST','CUST_DES','EMP_CD','WH_CD','IO_TYPE','PJT_CD','REL_DATE'].map(k=><React.Fragment key={k}><dt>{SALE_API_LABEL[k]}</dt><dd>{first[k]||(k==='IO_TYPE'?'비움(이카운트 기본값)':'')}</dd></React.Fragment>)}<dt>주문서 전표 번호</dt><dd><form key={d.order_id+d.slip_no} className="sh-slip" onSubmit={e=>{e.preventDefault();void saveSlip(d,new FormData(e.currentTarget).get('no') as string);}}>{d.slip_date} - <input className="pr-in" name="no" inputMode="numeric" maxLength={5} defaultValue={d.slip_no} aria-label="주문서 전표 번호"/><button type="submit" className="sk-btn" disabled={busy}>저장</button><small>이카운트 주문서 일자 뒤의 숫자</small></form></dd><dt>품목</dt><dd>위 표 {x.payload.SaleList.length}줄 그대로</dd></dl>
     <div className="sh-note"><b>어느 칸으로 보낼지 아직 모르는 것</b><ul>{x.unknown.map(u=><li key={u}>{u}</li>)}</ul></div></details>;})()}
   </div>
   <div className="sk-pop-f">{onOpenOrder&&<button type="button" className="sk-btn" onClick={()=>{setDetail(null);onOpenOrder(d.order_id);}}>발주서 열기</button>}{d.lines.length>0&&<button type="button" className="sk-btn" onClick={()=>openPrice(d)}>₩ 단가 {noPrice(d)?'입력하기':'고치기'}</button>}<span className="sk-fill"/><button type="button" className="sk-btn" onClick={()=>setDetail(null)}>닫기</button>
    {d.changed?<button type="button" className="sk-btn pri" disabled={busy} onClick={()=>void accept(d)}>이카운트에서도 고쳤음</button>:d.status==='done'?<button type="button" className="sk-btn" disabled={busy} onClick={()=>void undo(d)}>넘김 취소</button>:null}</div>
  </div></div>;})()}

  {ps&&<SalesPriceDialog key={price} db={db} sale={ps} onClose={()=>setPrice(null)} onSaved={n=>{setPrice(null);setMsg(`${ps.order_no} 단가 ${n}개를 저장했습니다. 발주서에도 반영됐습니다.`);onChanged?.();void load();}}/>}

  {ask&&(()=>{const again=ask.list.filter(s=>s.export_count>0),warn=ask.list.filter(s=>saleIssues(s).warn.length),skip=picked.length-ask.list.length;return <div className="sk-ov" role="presentation" onClick={()=>setAsk(null)}><div className="sk-pop is-form" role="alertdialog" aria-modal="true" aria-label="넘기기 전 확인" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{again.length?'이미 자료를 받은 건이 있습니다':'넘기기 전에 확인하세요'}</h3></div><div className="sk-pop-b">
    {again.length>0&&<div className="sh-note is-bad">또 올리면 이카운트에 판매가 <b>두 번</b> 잡힐 수 있습니다.<ul>{again.slice(0,8).map(s=><li key={keyOf(s)}><b>{s.order_no} {s.customer}</b> — {at(s.exported_at)} {s.exporter}</li>)}{again.length>8&&<li>외 {again.length-8}건</li>}</ul></div>}
    {warn.length>0&&<div className="sh-note">빈 칸이 있는 채로 넘어갑니다.<ul>{warn.slice(0,8).map(s=><li key={keyOf(s)}><b>{s.order_no} {s.customer}</b> — {saleIssues(s).warn.join(' · ')}</li>)}{warn.length>8&&<li>외 {warn.length-8}건</li>}</ul></div>}
    {skip>0&&<div className="sh-note">품목코드나 거래처코드가 없는 {skip}건은 빼고 만듭니다.</div>}
   </div><div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" autoFocus onClick={()=>setAsk(null)}>그만두기</button><button type="button" className="sk-btn pri" disabled={busy} onClick={()=>void send(ask.how,ask.list)}>{ask.list.length}건 그대로 {ask.how==='copy'?'복사':'받기'}</button></div>
  </div></div>;})()}

  {after&&<div className="sk-ov" role="presentation"><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="이카운트에 넣기" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{after.how==='copy'?'복사했습니다':'엑셀을 받았습니다'} — 판매 {after.list.length}건</h3></div><div className="sk-pop-b">
    <ol className="sh-steps"><li>이카운트 <b>판매입력</b> → 아래 <b>[웹자료올리기]</b></li>{after.how==='xlsx'&&<li>받은 엑셀에서 제목 줄을 빼고 <b>2번째 줄부터</b> 복사</li>}<li>표의 <b>첫 줄 "일자" 칸</b>을 누르고 <b>Ctrl + V</b></li><li>합계가 <b>{won(sumOf(after.list))}원</b>(부가세 포함)인지 보고 저장</li></ol>
    <p className="sk-sub">이카운트에 들어간 것을 확인한 뒤 [넘김으로 표시]를 누르세요.</p>
   </div><div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setAfter(null)}>아직이요</button><button type="button" className="sk-btn pri" disabled={busy} onClick={()=>void done(after.list)}>넘김으로 표시</button></div>
  </div></div>}

  {cfgOpen&&<div className="sk-ov" role="presentation" onClick={()=>!busy&&setCfgOpen(null)}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="판매대기 설정" onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>판매대기 설정</h3><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setCfgOpen(null)}>✕</button></div><div className="sk-pop-b sh-cfg">
    <label>시작일<input className="pr-date" type="date" value={cfgOpen.start} onChange={e=>setCfgOpen({...cfgOpen,start:e.target.value})}/><small>이 날부터 출고완료한 것만 나옵니다. 그 전 것은 이카운트에 이미 넣으셨을 테니 빼는 용도입니다.</small></label>
    <label>거래유형 코드 (필수)<input className="pr-in" maxLength={10} value={cfgOpen.io_type} onChange={e=>setCfgOpen({...cfgOpen,io_type:e.target.value.trim()})}/><small>"부가세율 적용"에 해당하는 코드. 이카운트 [웹자료올리기]에서 "거래유형" 옆 ?를 누르면 나옵니다.</small></label>
    <label>출하창고 코드<input className="pr-in" maxLength={20} value={cfgOpen.warehouse} onChange={e=>setCfgOpen({...cfgOpen,warehouse:e.target.value.trim()})}/><small>이카운트 판매입력 출하창고 코드(화성본사 = 1000)</small></label>
    <label>판매담당자<input className="pr-in" maxLength={30} value={cfgOpen.seller} onChange={e=>setCfgOpen({...cfgOpen,seller:e.target.value})}/><small>구매부 담당자 이름. 모든 판매에 똑같이 들어갑니다. "담당자" 칸에는 발주서의 당사 담당자가 들어갑니다.</small></label>
   </div><div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={()=>setCfgOpen(null)}>닫기</button><button type="button" className="sk-btn pri" disabled={busy} onClick={()=>void saveCfg()}>저장</button></div>
  </div></div>}
 </section>;
}
