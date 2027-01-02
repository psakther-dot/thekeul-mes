import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {PhoneFilter,phoneHit,usePhone,usePhoneQuery} from './phone';
import {useBackLayer} from './backNav';
import {isShipCode} from './shipCode';
import {finishDue,finishKindOf,finishName,finishVendors,type FinishData as Data,type FinishDue,type FinishKind,type FinishShipment as Shipment} from './finish';
import './finishBoard.css';

// 후처리 관리(2026-12-16 사용자 선택 시안 A 목록형): 보낼 품목 → 진행중(2026-12-17 '나가 있음'에서 이름 변경) → 입고 완료
// DB: supabase/migrations/20261216120000_finish_moves.sql, 20261227090000_finish_defects.sql. 완료 체크·출고는 건드리지 않는다.
// 2026-12-27(시안 finish-gaps B): 불량·분실은 "보낼 품목"으로 다시 나옴, 도금 + 도장, 안 보내도 됨, 완료 체크해도 안 보냈으면 남음
// 2026-12-27 사용자 요청(통일성): 발주서 조회·작업지시서와 같은 7칸 표. 한 줄 = 발주서 하나, 누르면 품목 팝업(품목별 선택·구분 바꾸기·되돌리기)
type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null};
type Line={id:string;order_id:string;line_no:number;item_name:string;spec:string;treatment:string;order_qty:number;order_unit:string};
type Props={db:SupabaseClient;orders:Order[];lines:Line[];cancelled:Record<string,string>;ready:Record<string,unknown>;isShipped:(o:Order,l:Line)=>boolean;
 shortDate:(d?:string|null)=>string;dueTag:(d?:string|null)=>React.ReactNode;onOpenOrder?:(orderId:string)=>void;startTab?:'send'|'away'|'back';startKind?:'plate'|'paint'};
type Tab='send'|'away'|'back';
type Pill='all'|'plate'|'paint'|'again'|'done'|'late'|'loss'|'skip'|'none';
type Why='wait'|'bad'|'lost';
// 입고: qty = 정상 수량. 모자라면 why로 이유를 고르고, 불량·분실이면 short에 그 수량(기본은 모자란 만큼 전부)
type Form={mode:'send'|'receive'|'skip';date:string;note:string;qty:Record<string,string>;plate:string;other:string;why:Record<string,Why>;short:Record<string,string>};
const formName={send:'후처리 보내기',receive:'입고',skip:'안 보내도 됨'};
const whyName:Record<Why,string>={wait:'아직 업체에 있음',bad:'불량, 다시 보냄',lost:'분실·폐기'};

const r3=(n:number)=>Math.round(n*1000)/1000;
const num=(n:number)=>(Math.round(n*1000)/1000).toLocaleString('ko-KR',{maximumFractionDigits:3});
const ymd=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const daysFrom=(d:string,to=ymd(new Date()))=>Math.round((new Date(to+'T00:00:00').getTime()-new Date(d+'T00:00:00').getTime())/86400000);

export default function FinishBoard({db,orders,lines,cancelled,ready,isShipped,shortDate,dueTag,onOpenOrder,startTab,startKind}:Props){
 const [data,setData]=useState<Data|null>(null);const [error,setError]=useState('');const [notice,setNotice]=useState('');
 const [tab,setTab]=useState<Tab>(startTab||'send');const [pill,setPill]=useState<Pill>(startKind||'all');const [vendor,setVendor]=useState('');const [sort,setSort]=useState<'due'|'late'|'move'>('due');
 const [qNo,setQNo]=useState('');const [qCust,setQCust]=useState('');const [qProj,setQProj]=useState('');const [qItem,setQItem]=useState('');const [from,setFrom]=useState('');const [to,setTo]=useState('');const [periodOpen,setPeriodOpen]=useState(false);
 const [picked,setPicked]=useState<Record<string,boolean>>({});const [detail,setDetail]=useState<string|null>(null);const [form,setForm]=useState<Form|null>(null);const [formError,setFormError]=useState('');const [busy,setBusy]=useState(false);
 const load=async()=>{const {data:d,error:e}=await db.rpc('list_mes_finish');if(e)setError('후처리 목록을 불러오지 못했습니다: '+e.message);else{setError('');setData(d as Data);}};
 useEffect(()=>{void load();},[db,orders]);
 const openDetail=(key:string)=>{setNotice('');setError('');setDetail(key);};
 const close=()=>{if(!busy){setForm(null);setFormError('');}};
 useBackLayer(detail!==null,()=>setDetail(null));
 useBackLayer(!!form,close);
 useEffect(()=>{if(detail===null||form)return;const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setDetail(null);};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[detail,!!form]);
 useEffect(()=>{if(!form)return;const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[!!form,busy]);

 const orderById=useMemo(()=>new Map(orders.map(o=>[o.id,o])),[orders]);
 const lineById=useMemo(()=>new Map(lines.map(l=>[l.id,l])),[lines]);
 const has=(v:string,q:string)=>!q.trim()||v.toLowerCase().includes(q.trim().toLowerCase());
 const pq=usePhoneQuery(),phone=usePhone();
 const match=(o:Order|undefined,l:Line|undefined,day?:string|null)=>phoneHit(pq,[o?.order_no,o?.customer,o?.project,l?.item_name,l?.spec])&&has(o?.order_no||'',qNo)&&has(o?.customer||'',qCust)&&has(o?.project||'',qProj)&&has([l?.item_name,l?.spec].join(' '),qItem)&&(!from||(!!day&&day>=from))&&(!to||(!!day&&day<=to));
 const byDue=(a?:Order,b?:Order)=>(a?.due_date||'9999').localeCompare(b?.due_date||'9999')||(a?.order_no||'').localeCompare(b?.order_no||'');

 // 보낼 품목: 출고완료·취소·택배 코드는 빼고, 아직 보내야 할 수량이 있는 것. 완료 체크된 것도 안 보냈으면 표시를 달아 남긴다
 const liveLines=useMemo(()=>lines.filter(l=>{const o=orderById.get(l.order_id);return !!o&&!cancelled[o.id]&&!isShipCode(l.item_name)&&!isShipped(o,l);}),[lines,orders,cancelled,ready]);
 type SendRow=FinishDue<Line>&{o:Order};
 const sendRows=useMemo<SendRow[]>(()=>!data?[]:finishDue(data,liveLines).map(x=>({...x,o:orderById.get(x.l.order_id)!})).sort((a,b)=>byDue(a.o,b.o)||a.l.line_no-b.l.line_no),[data,liveLines]);
 const noneRows=useMemo(()=>!data?[]:liveLines.filter(l=>!ready[l.id]&&finishKindOf(data.kinds,l).kind==='none').map(l=>({key:l.id,l,o:orderById.get(l.order_id)!})).sort((a,b)=>byDue(a.o,b.o)||a.l.line_no-b.l.line_no),[data,liveLines]);
 const skipRows=(data?.skips||[]).map(k=>{const l=lineById.get(k.line_id);return {k,l,o:l?orderById.get(l.order_id):undefined};});
 const moves=(data?.shipments||[]).map(s=>{const l=lineById.get(s.line_id);return {s,l,o:l?orderById.get(l.order_id):undefined,left:r3(Number(s.qty)-Number(s.got))};});
 type Move=typeof moves[number];
 const away=moves.filter(x=>x.left>0).sort((a,b)=>sort!=='move'?byDue(a.o,b.o):a.s.sent_on.localeCompare(b.s.sent_on));
 const back=moves.filter(x=>x.left<=0).sort((a,b)=>(b.s.last_on||'').localeCompare(a.s.last_on||''));
 const isLate=(x:Move)=>!!x.o?.due_date&&daysFrom(x.o.due_date)>0;
 const sendFound=sendRows.filter(r=>match(r.o,r.l,r.o.due_date)),noneFound=noneRows.filter(r=>match(r.o,r.l,r.o.due_date)),skipFound=skipRows.filter(r=>match(r.o,r.l,r.o?.due_date));
 const awayFound=away.filter(x=>(!vendor||x.s.vendor===vendor)&&match(x.o,x.l,x.s.sent_on)),backFound=back.filter(x=>(!vendor||x.s.vendor===vendor)&&match(x.o,x.l,x.s.last_on));
 const sendIn=(r:SendRow,p:Pill)=>p==='again'?r.bad+r.lost>0:p==='done'?!!ready[r.l.id]:p==='all'||r.kind===p;
 const moveIn=(x:Move,p:Pill)=>p==='late'?isLate(x):p==='loss'?Number(x.s.bad||0)+Number(x.s.lost||0)>0:p==='all'||x.s.kind===p;
 const other=tab==='send'&&(pill==='none'||pill==='skip');
 const shownSend=other?[]:sendFound.filter(r=>sendIn(r,pill)),shownAway=awayFound.filter(x=>moveIn(x,pill)),shownBack=backFound.filter(x=>moveIn(x,pill));
 const vendors=[...new Set((tab==='away'?away:back).map(x=>x.s.vendor))].sort((a,b)=>a.localeCompare(b,'ko'));
 const can=!!data?.can_manage;
 // 고른 것 중 지금 탭에 보이는 것만 처리한다(검색·필터로 가려진 것은 빠짐)
 const pickedSend=shownSend.filter(r=>picked[r.key]),pickedAway=shownAway.filter(x=>picked[x.s.id]);
 const ids=tab==='send'?shownSend.map(r=>r.key):tab==='away'?shownAway.map(x=>x.s.id):[];
 const choose=(p:Pill)=>{setPill(p);setPicked({});};
 const go=(t:Tab)=>{setTab(t);setError('');setPicked({});setDetail(null);if(sort==='move')setSort('due');setVendor('');setFrom('');setTo('');setNotice('');setPill(pill==='plate'||pill==='paint'?pill:'all');};

 async function run(job:()=>PromiseLike<{error:{message:string}|null}>,ok:string,fail:(m:string)=>void=setError){
  if(busy)return false;setBusy(true);setNotice('');setError('');
  try{const {error:e}=await job();if(e){fail(e.message);return false;}setNotice(ok);setError('');setPicked({});await load();return true;}
  catch(e){fail(e instanceof Error?e.message:String(e));return false;}
  finally{setBusy(false);}
 }
 const setKind=(l:Line,k:string)=>void run(()=>db.rpc('set_mes_finish_kind',{p_line_ids:[l.id],p_kind:k==='auto'?null:k}),`${l.item_name} 구분을 바꿨습니다.`);
 useEffect(()=>setFormError(''),[form]); // 고치면 앞의 오류 문구를 지운다
 const openForm=(mode:Form['mode'])=>{setFormError('');setNotice('');setError('');setForm({mode,date:ymd(new Date()),note:'',plate:'',other:'',why:{},short:{},
  qty:Object.fromEntries(mode==='receive'?pickedAway.map(x=>[x.s.id,String(x.left)]):pickedSend.map(r=>[r.key,String(r.left)]))});};
 // 입고 한 줄: 정상 / 모자란 수량 / 불량·분실 수량
 const recv=(f:Form,x:Move)=>{const good=Number(f.qty[x.s.id]),gap=r3(x.left-good),why=f.why[x.s.id];return {good,gap,why,off:gap>0&&(why==='bad'||why==='lost')?Number(f.short[x.s.id]??gap):0};};
 async function submit(){
  if(!form)return;
  const bad=(v:string,max:number)=>!(Number(v)>0)||Number(v)>max;
  if(form.mode!=='skip'&&!form.date)return setFormError('날짜를 고르세요.');
  if(form.mode==='receive'){
   const rows=pickedAway.map(x=>({x,...recv(form,x)})),name=(r:typeof rows[number])=>r.x.l?.item_name||'품목';
   for(const r of rows){
    if(form.qty[r.x.s.id]===''||!(r.good>=0)||r.gap<0)return setFormError(`${name(r)}: 정상 수량은 ${num(r.x.left)}까지 적을 수 있습니다.`);
    if(r.gap>0&&!r.why)return setFormError(`${name(r)}: 모자란 ${num(r.gap)}개가 어떻게 됐는지 고르세요.`);
    if((r.why==='bad'||r.why==='lost')&&r.gap>0&&(!(r.off>0)||r.off>r.gap))return setFormError(`${name(r)}: ${r.why==='bad'?'불량':'분실·폐기'} 수량은 ${num(r.gap)}까지 적을 수 있습니다.`);
    if(!(r.good+r.off>0))return setFormError(`${name(r)}: 받은 수량이 없습니다. 아직 안 왔으면 선택에서 빼세요.`);
   }
   const items=rows.map(r=>({shipment_id:r.x.s.id,qty:r.good,bad:r.why==='bad'?r.off:0,lost:r.why==='lost'?r.off:0}));
   const sum=(f:(r:typeof rows[number])=>number)=>r3(rows.reduce((n,r)=>n+f(r),0));
   const badN=sum(r=>r.why==='bad'?r.off:0),lostN=sum(r=>r.why==='lost'?r.off:0),stay=sum(r=>r.gap-r.off),next=rows.filter(r=>r.good>0&&r.x.s.kind==='plate'&&r.x.l&&data&&finishKindOf(data.kinds,r.x.l).kind==='both').length;
   const ok=[`${items.length}품목을 입고했습니다.`,badN>0&&`불량 ${num(badN)}개는 "보낼 품목"으로 돌아갔습니다.`,lostN>0&&`분실·폐기 ${num(lostN)}개는 끝내고, 새로 만들어 보낼 수량으로 "보낼 품목"에 넣었습니다.`,next>0&&`도금이 끝난 ${next}품목은 도장 보낼 차례입니다.`,stay>0&&`${num(stay)}개는 "진행중"에 남아 있습니다.`].filter(Boolean).join(' ');
   if(await run(()=>db.rpc('receive_mes_finish',{p_items:items,p_received_on:form.date,p_note:form.note}),ok,setFormError))setForm(null);
   return;
  }
  if(form.mode==='send'&&pickedSend.some(r=>r.kind==='plate')&&!form.plate)return setFormError('도금 업체를 고르세요.');
  const wrong=pickedSend.find(r=>bad(form.qty[r.key],r.left));if(wrong)return setFormError(`${wrong.l.item_name}: 수량은 ${num(wrong.left)}까지 적을 수 있습니다.`);
  if(form.mode==='skip'){
   if(await run(()=>db.rpc('skip_mes_finish',{p_items:pickedSend.map(r=>({line_id:r.l.id,kind:r.kind,qty:Number(form.qty[r.key])}))}),`${pickedSend.length}품목을 "안 보냄"으로 뺐습니다. "안 보냄"에서 되돌릴 수 있습니다.`,setFormError))setForm(null);
   return;
  }
  const plate=form.plate==='기타'&&form.other.trim()?`기타(${form.other.trim()})`:form.plate;
  const items=pickedSend.map(r=>({line_id:r.l.id,kind:r.kind,vendor:r.kind==='plate'?plate:finishVendors.paint[0],qty:Number(form.qty[r.key]),after_plate:r.next}));
  if(await run(()=>db.rpc('send_mes_finish',{p_items:items,p_sent_on:form.date,p_note:form.note}),`${items.length}품목을 보냈습니다. "진행중" 탭에서 볼 수 있습니다.`,setFormError))setForm(null);
 }
 const unskip=(id:string,name:string)=>void run(()=>db.rpc('unskip_mes_finish',{p_ids:[id]}),`${name}: 다시 "보낼 품목"에 넣었습니다.`);
 const cancelSend=()=>{const n=pickedAway.length;if(n&&window.confirm(`선택한 ${n}품목의 보내기 기록을 취소합니다.\n\n잘못 눌렀을 때만 쓰세요. "보낼 품목"으로 돌아갑니다.\n\n계속할까요?`))void run(()=>db.rpc('cancel_mes_finish',{p_shipment_ids:pickedAway.map(x=>x.s.id)}),`${n}품목의 보내기를 취소했습니다.`);};
 const cancelReceipt=(s:Shipment,name:string)=>{if(window.confirm(`${name}\n\n이 품목의 입고 기록을 모두 취소합니다. "진행중"으로 돌아갑니다.\n\n계속할까요?`))void run(()=>db.rpc('cancel_mes_finish_receipts',{p_receipt_ids:s.receipts.map(r=>r.id)}),'입고를 취소했습니다.');};

 const pick=(id:string,i:number,name:string)=><button type="button" className={'mes-order-number-select'+(picked[id]?' is-selected':'')} aria-pressed={!!picked[id]} aria-label={`${i+1}번 ${name} 선택`} disabled={!can} onClick={()=>setPicked(p=>({...p,[id]:!p[id]}))}>{i+1}</button>;
 const itemCell=(l?:Line)=><><b>{l?.item_name||'삭제된 품목'}</b>{l?.spec&&<small> {l.spec}</small>}</>;
 const kindTag=(k:'plate'|'paint')=><span className={'fb-tag k-'+k}>{finishName[k]}</span>;
 const kindSelect=(l:Line,k:FinishKind)=>can?<select aria-label={`${l.item_name} 후처리 구분`} className={'k-'+k} value={k} disabled={busy} onChange={e=>setKind(l,e.target.value)}>{(['plate','paint','both','none'] as const).map(x=><option key={x} value={x}>{finishName[x]}</option>)}</select>:<span className={'fb-tag k-'+k}>{finishName[k]}</span>;
 const lossTags=(bad:number,lost:number)=><>{bad>0&&<span className="fb-tag is-late">불량 {num(bad)}</span>}{lost>0&&<span className="fb-tag is-late">분실·폐기 {num(lost)}</span>}</>;
 const marks=(r:SendRow)=><>{r.bad>0&&<span className="fb-tag is-late">불량 재작업 {num(r.bad)}</span>}{r.lost>0&&<span className="fb-tag is-late">분실분 새로 제작 {num(r.lost)}</span>}{r.next&&<span className="fb-tag is-new">도금 끝 · 도장 차례</span>}{ready[r.l.id]&&<span className="fb-tag is-late">완료 체크됨 · 안 보냄</span>}</>;
 // 발주번호별 묶음(2026-12-17 사용자 요청): 한 발주서의 도금·도장이 한 줄. 표의 한 줄 = 묶음 하나
 type Group={key:string;o?:Order;send:SendRow[];none:typeof noneRows;skip:typeof skipRows;move:Move[];ids:string[];names:Line[]};
 const groups=(()=>{const m=new Map<string,Group>();
  const at=(o?:Order)=>{const key=o?.id||'';let g=m.get(key);if(!g){g={key,o,send:[],none:[],skip:[],move:[],ids:[],names:[]};m.set(key,g);}return g;};
  const add=(g:Group,l?:Line,id?:string)=>{if(l&&!g.names.includes(l))g.names.push(l);if(id&&can)g.ids.push(id);};
  if(tab==='send'&&pill==='none')for(const x of noneFound){const g=at(x.o);g.none.push(x);add(g,x.l);}
  else if(tab==='send'&&pill==='skip')for(const x of skipFound){const g=at(x.o);g.skip.push(x);add(g,x.l);}
  else if(tab==='send')for(const x of shownSend){const g=at(x.o);g.send.push(x);add(g,x.l,x.key);}
  else for(const x of tab==='away'?shownAway:shownBack){const g=at(x.o);g.move.push(x);add(g,x.l,tab==='away'?x.s.id:undefined);}
  const l=[...m.values()];
  return tab!=='back'&&sort==='late'?l.sort((a,b)=>(b.o?.due_date||'').localeCompare(a.o?.due_date||'')||(a.o?.order_no||'').localeCompare(b.o?.order_no||'')):l;})();
 const total=new Set((tab==='send'?sendRows:tab==='away'?away:back).map(x=>x.o?.id||'')).size;
 const onOf=(g:Group)=>g.ids.filter(id=>picked[id]).length,fullOf=(g:Group)=>g.ids.length>0&&onOf(g)===g.ids.length;
 const pickGroups=groups.filter(g=>g.ids.length),pickedGroups=pickGroups.filter(g=>onOf(g)>0),all=pickGroups.length>0&&pickGroups.every(fullOf);
 const setGroup=(g:Group,on:boolean)=>setPicked(p=>({...p,...Object.fromEntries(g.ids.map(id=>[id,on]))}));
 // 진행도: 그 발주서에서 후처리할 품목 가운데 입고까지 끝난 비율
 const stat=(()=>{const m=new Map<string,[number,number,number]>();const add=(o:Order|undefined,i:0|1|2)=>{const k=o?.id||'',v=m.get(k)||[0,0,0];v[i]++;m.set(k,v);};sendRows.forEach(x=>add(x.o,0));away.forEach(x=>add(x.o,1));back.forEach(x=>add(x.o,2));return m;})();
 const stateCell=(g:Group)=>{
  if(g.o&&cancelled[g.o.id])return <span className="mes-order-state is-cancelled">발주 취소</span>;
  if(pill==='none')return <span className="mes-order-state is-waiting">후처리 없음</span>;
  if(pill==='skip')return <span className="mes-order-state is-shipped">안 보냄</span>;
  const [a,b,c]=stat.get(g.key)||[0,0,0],n=a+b+c,pc=n?Math.round(c/n*100):0;
  const [t,cl]=tab==='send'?(b+c?['일부 보냄','in_progress']:['보낼 것','waiting']):tab==='away'?(a?['일부 보냄','in_progress']:c?['일부 입고','in_progress']:['나가 있음','in_progress']):(a+b?['일부 입고','in_progress']:['입고 완료','ready']);
  return <span className="mes-order-state-cell"><span className={'mes-order-state is-'+cl}>{t}</span>{pc<100&&<small><span className="mes-lookup-progress" title={`입고 완료 ${c}/${n}품목 · 나가 있음 ${b} · 보낼 것 ${a}`}><span className="mes-lookup-progress-track" role="progressbar" aria-label={`${g.o?.order_no||''} 후처리 입고율`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pc}><span style={{width:pc+'%'}}/></span><strong>{pc}%</strong></span></small>}</span>;};
 const countTags=(list:{k:'plate'|'paint';v?:string}[])=>[...new Map(list.map(x=>[(x.v||'')+x.k,x])).values()].sort((a,b)=>a.k===b.k?0:a.k==='plate'?-1:1).map(x=><span key={(x.v||'')+x.k} className={'fb-tag k-'+x.k}>{x.v&&x.v+' · '}{finishName[x.k]} {list.filter(y=>y.k===x.k&&y.v===x.v).length}</span>);
 const dayTag=(d:number)=><span className={'fb-tag '+(d>=5?'is-late':d>=2?'is-soon':'is-new')}>{d<=0?'오늘':`${d}일째`}</span>;
 const tabs:[Tab,string,number][]=[['send','보낼 품목',sendRows.length],['away','진행중',away.length],['back','입고 완료',back.length]];
 const pills:[Pill,string,number,boolean?][]=tab==='send'?[...([['all','전체'],['plate','도금'],['paint','도장']] as [Pill,string][]).map(([p,n])=>[p,n,sendFound.filter(r=>sendIn(r,p)).length] as [Pill,string,number]),['again','다시 보낼 것',sendFound.filter(r=>sendIn(r,'again')).length,true],['done','완료인데 안 보냄',sendFound.filter(r=>sendIn(r,'done')).length,true],['skip','안 보냄',skipFound.length],['none','후처리 없음',noneFound.length]]
  :([['all','전체'],['plate','도금'],['paint','도장'],tab==='away'?['late','납기 지남',true]:['loss','불량·분실 있음',true]] as [Pill,string,boolean?][]).map(([p,n,red])=>[p,n,(tab==='away'?awayFound:backFound).filter(x=>moveIn(x,p)).length,red] as [Pill,string,number,boolean?]);
 const items=tab==='send'?(pill==='none'?noneFound:pill==='skip'?skipFound:shownSend).length:(tab==='away'?shownAway:shownBack).length;
 const dayName={send:'납기일',away:'보낸 날',back:'받은 날'}[tab],searching=!!(qNo||qCust||qProj||qItem||from||to||vendor||pill!=='all');
 const groupTags=(g:Group)=>{const again=g.send.filter(x=>x.bad+x.lost>0).length,done=g.send.filter(x=>!!ready[x.l.id]).length,sum=(k:'bad'|'lost')=>r3(g.move.reduce((n,x)=>n+Number(x.s[k]||0),0));
  return <>{countTags(tab==='send'?(pill==='skip'?g.skip.map(x=>({k:x.k.kind})):g.send.map(x=>({k:x.kind}))):g.move.map(x=>({k:x.s.kind,v:x.s.vendor})))}{again>0&&<span className="fb-tag is-late">다시 보낼 것 {again}</span>}{done>0&&<span className="fb-tag is-late">완료인데 안 보냄 {done}</span>}{tab==='away'&&dayTag(Math.max(...g.move.map(x=>daysFrom(x.s.sent_on))))}{lossTags(sum('bad'),sum('lost'))}</>;};
 const names=(g:Group)=>g.names.length?`${g.names[0].item_name}${g.names[0].spec?' ['+g.names[0].spec+']':''}${g.names.length>1?' 외 '+(g.names.length-1)+'건':''}`:'삭제된 품목';
 const emptyText=searching&&pill!=='none'&&pill!=='skip'?'조건에 맞는 품목이 없습니다.':tab==='away'?'나가 있는 품목이 없습니다.':tab==='back'?'최근 90일 동안 입고 완료된 품목이 없습니다.':pill==='none'?'후처리가 없는 품목이 없습니다.':pill==='skip'?'안 보내도 됨으로 뺀 품목이 없습니다.':'보낼 품목이 없습니다.';
 const sel=detail===null?undefined:groups.find(g=>g.key===detail);
 useEffect(()=>{if(detail!==null&&data&&!sel)setDetail(null);},[detail,!sel,data]);
 const pickedN=tab==='send'?pickedSend.length:pickedAway.length,elsewhere=sel?pickedN-onOf(sel):0;
 const cols=(w:(string|undefined)[])=><colgroup>{w.map((x,i)=><col key={i} style={x?{width:x}:undefined}/>)}</colgroup>;

 return <section className="order-lookup mes-lookup-section pr-lookup fb">
  <div className="row"><h2>후처리 관리</h2><button type="button" className="secondary" onClick={()=>void load()}>새로고침</button></div>
  <p className="hint">도금·도장 보낼 품목을 고르고, 나가 있는 품목과 돌아온 품목을 봅니다. 품목명 표기(H.D.G, 색상)로 자동으로 나눕니다. 행을 누르면 품목별 상세와 일부 품목 선택, 구분 바꾸기가 열립니다.</p>
  <PhoneFilter cls="order-lookup mes-lookup-section pr-lookup fb" active={!!(from||to)} reset={()=>{setFrom('');setTo('');setVendor('');}}><div className="mes-lookup-tools mes-lookup-multifilter fb-filters">
   <div className="mes-lookup-period-filter"><span className="mes-lookup-period-label">기간검색</span><div className="mes-lookup-period-anchor">
    <button type="button" className={'mes-lookup-period-trigger'+(periodOpen?' is-open':'')} aria-label={dayName+' 기간검색 달력 열기'} aria-expanded={periodOpen} onClick={()=>setPeriodOpen(v=>!v)}><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg></button>
    {(from||to)&&<span className="mes-lookup-period-value">{from||'전체'} ~ {to||'전체'}</span>}
    {periodOpen&&<div className="mes-lookup-period-popover"><div className="mes-lookup-period-popover-title">{dayName} 기간 선택</div>
     <label>시작일<input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label><label>종료일<input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
     <div className="mes-lookup-period-actions"><button type="button" className="secondary" onClick={()=>{setFrom('');setTo('');}}>기간 지우기</button><button type="button" onClick={()=>setPeriodOpen(false)}>확인</button></div></div>}
   </div></div>
   <input aria-label="발주번호 검색" placeholder="발주번호 검색" value={qNo} onChange={e=>setQNo(e.target.value)}/>
   <input aria-label="거래처 검색" placeholder="거래처 검색" value={qCust} onChange={e=>setQCust(e.target.value)}/>
   <input aria-label="프로젝트 검색" placeholder="프로젝트 검색" value={qProj} onChange={e=>setQProj(e.target.value)}/>
   <input aria-label="품목 검색" placeholder="품목 검색" value={qItem} onChange={e=>setQItem(e.target.value)}/>
   <span>전체 {total.toLocaleString()}건</span>
  </div></PhoneFilter>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="단계">{tabs.map(([t,n,c])=><button type="button" key={t} className={'shipment-status-pill'+(tab===t?' active':'')} aria-pressed={tab===t} onClick={()=>go(t)}>{n} <span className="shipment-pill-count">{c}</span></button>)}</div>
   <div className="mes-manager-row" role="group" aria-label="구분"><span className="mes-manager-label">구분</span><div className="shipment-subtabs">{pills.map(([p,n,c,red])=><button key={p} type="button" className={'shipment-status-pill'+(pill===p?' active':'')+(red&&c?' pr-late-pill':'')} aria-pressed={pill===p} onClick={()=>choose(p)}>{n} <span className="shipment-pill-count">{c}</span></button>)}</div></div>
   <PhoneFilter cls="order-lookup mes-lookup-section pr-lookup fb" active={!!vendor}><div className="mes-lookup-group-tools">
    {tab!=='back'&&<div className="mes-lookup-sort" role="group" aria-label="정렬 방법"><span>정렬</span><div className="shipment-subtabs">{([['due','납기 빠른순'],['late','납기 늦은순'],...(tab==='away'?[['move','보낸 날순']]:[])] as ['due'|'late'|'move',string][]).map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(sort===k?' active':'')} aria-pressed={sort===k} onClick={()=>setSort(k)}>{t}</button>)}</div></div>}
    {tab!=='send'&&<label className="mes-lookup-customer-pick fb-vendor-pick"><span>업체</span><select className="fb-vendor" aria-label="업체" value={vendor} onChange={e=>{setVendor(e.target.value);setPicked({});}}><option value="">전체 업체</option>{vendors.map(v=><option key={v}>{v}</option>)}</select></label>}
   </div></PhoneFilter>
   {can&&tab!=='back'&&!other&&<div className="shipment-bulk">
    <label><input type="checkbox" checked={all} disabled={!ids.length} onChange={()=>setPicked(all?{}:Object.fromEntries(ids.map(id=>[id,true])))}/> 전체 선택 ({pickedGroups.length}/{pickGroups.length})</label>
    {tab==='send'?<><button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={!pickedSend.length||busy} onClick={()=>openForm('send')}>선택 {pickedSend.length}품목 후처리 보내기</button><button type="button" className="shipment-status-pill shipment-bulk-pill fb-sub-pill" disabled={!pickedSend.length||busy} title="이미 처리된 재고이거나 보낼 필요가 없는 품목을 뺍니다" onClick={()=>openForm('skip')}>안 보내도 됨</button></>
    :<><button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={!pickedAway.length||busy} onClick={()=>openForm('receive')}>선택 {pickedAway.length}품목 입고</button><button type="button" className="shipment-status-pill shipment-bulk-pill fb-sub-pill" disabled={!pickedAway.length||busy} onClick={cancelSend}>보내기 취소</button></>}
   </div>}
  </div>
  {error&&<p className="fb-error" role="alert">{error}</p>}{notice&&<p className="fb-notice" role="status">{notice}</p>}
  {data&&!can&&<p className="hint">조회 전용 · 보내기와 입고는 관리자, 생산관리, 출하 담당자가 할 수 있습니다.</p>}
  <div className="mes-lookup-result">조회 결과 <strong>{groups.length.toLocaleString()}</strong>건 <span>· {items.toLocaleString()}품목 · {tab==='back'?'받은 날순':sort==='move'?'보낸 날순':sort==='late'?'납기 늦은순':'납기 빠른순'}</span></div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table fb-list" aria-label="후처리 목록"><colgroup><col style={{width:'62px'}}/><col style={{width:'108px'}}/><col style={{width:'92px'}}/><col style={{width:'180px'}}/><col style={{width:'24%'}}/><col/><col style={{width:'118px'}}/></colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>발주번호</th><th>진행도</th><th>거래처명</th><th>프로젝트명</th><th>품목명(요약)</th><th>{tab==='back'?'받은 날':'납기일자'}</th></tr></thead>
   <tbody>{!data?<tr><td colSpan={7} className="mes-lookup-empty">{error?'':'불러오는 중…'}</td></tr>:!groups.length?<tr><td colSpan={7} className="mes-lookup-empty">{emptyText}</td></tr>:groups.map((g,i)=>{const on=onOf(g),full=fullOf(g),no=g.o?.order_no||'삭제된 발주서';return <tr key={g.key} className={'mes-lookup-row'+(on?' is-selected':'')} onClick={()=>openDetail(g.key)}>
    <td className="mes-lookup-select-cell" onClick={e=>e.stopPropagation()}><button type="button" className={'mes-order-number-select'+(full?' is-selected':on?' is-part':'')} aria-pressed={full?true:on?'mixed':false} disabled={!g.ids.length} aria-label={`${i+1}번 ${no} ${full?'선택 해제':'선택'}`} title={on&&!full?`${g.ids.length}품목 중 ${on}품목 선택됨`:`${i+1}번 발주서의 품목 모두 선택`} onClick={()=>setGroup(g,!full)}>{i+1}</button></td>
    <td><button type="button" className="mes-lookup-link" title="품목 상세 열기" onClick={e=>{e.stopPropagation();openDetail(g.key);}}>{no}</button></td>
    <td className="mes-lookup-progress-cell">{stateCell(g)}</td>
    <td className="mes-lookup-customer">{g.o?.customer||'거래처 미등록'}</td><td className="mes-lookup-project" title={g.o?.project||''}>{g.o?.project||''}</td>
    <td className="mes-lookup-summary" title={g.names.map(l=>l.item_name+' '+l.spec).join(' / ')}><div className="fb-sum">{names(g)}</div><span className="fb-gtags">{on>0&&!full&&<span className="fb-tag is-new">{on}/{g.ids.length} 선택</span>}{groupTags(g)}</span></td>
    <td className="mes-lookup-nowrap mes-lookup-due">{tab==='back'?shortDate(g.move[0]?.s.last_on):<>{shortDate(g.o?.due_date)||'미정'}{dueTag(g.o?.due_date)}</>}</td>{phone&&can&&tab!=='back'&&!other&&g.ids.length>0&&<td className="ph-go"><button type="button" onClick={e=>{e.stopPropagation();setGroup(g,true);openDetail(g.key);}}>{tab==='send'?'후처리 보내기':'입고하기'} · {g.ids.length}품목</button></td>}</tr>;})}</tbody></table></div>

  {sel&&data&&<div className="sk sk-ov fb-pop-ov" role="presentation" onClick={()=>!busy&&setDetail(null)}><div className="sk-pop is-wide fb-pop" role="dialog" aria-modal="true" aria-label={(sel.o?.order_no||'')+' 후처리 품목'} onClick={e=>e.stopPropagation()}>
   <div className="sk-pop-h"><h3>{sel.o?.order_no||'삭제된 발주서'} · {sel.o?.customer||''}</h3><span className="sk-sub">{sel.o?.project}</span><span className="fb-pop-due">납기 {shortDate(sel.o?.due_date)||'미정'}{tab!=='back'&&dueTag(sel.o?.due_date)}</span><button type="button" className="sk-x" aria-label="닫기" onClick={()=>setDetail(null)}>✕</button></div>
   <div className="sk-pop-b">
    {error&&<p className="fb-error" role="alert">{error}</p>}{notice&&<p className="fb-notice" role="status">{notice}</p>}
    <div className="fb-pop-tools">{sel.ids.length>0&&<label className="fb-all"><input type="checkbox" checked={fullOf(sel)} ref={el=>{if(el)el.indeterminate=onOf(sel)>0&&!fullOf(sel);}} onChange={()=>setGroup(sel,!fullOf(sel))}/> 전체 선택 ({onOf(sel)}/{sel.ids.length})</label>}<span className="fb-gtags">{groupTags(sel)}</span></div>
    <div className="fb-table">
     {tab==='send'&&!other&&<table>{cols(['56px',undefined,'130px','150px','28%'])}<thead><tr><th>선택</th><th>품목명 · 규격</th><th className="n">보낼 수량</th><th>후처리</th><th>표시</th></tr></thead><tbody>{sel.send.map((r,i)=><tr key={r.key} className={picked[r.key]?'is-picked':''}><td>{pick(r.key,i,r.l.item_name)}</td><td className="fb-item">{itemCell(r.l)}</td>
     <td className="n"><b>{num(r.left)}</b> {r.l.order_unit}{r.left<Number(r.l.order_qty)&&<small> / {num(Number(r.l.order_qty))}</small>}</td>
     <td><span className="fb-kind">{kindSelect(r.l,r.set)}{r.color&&<small>{r.color}</small>}</span></td><td><span className="fb-gtags">{r.set==='both'&&kindTag(r.kind)}{marks(r)}</span></td></tr>)}</tbody></table>}
     {tab==='send'&&pill==='none'&&<table>{cols(['56px',undefined,'130px','150px'])}<thead><tr><th>번호</th><th>품목명 · 규격</th><th className="n">수량</th><th>후처리</th></tr></thead><tbody>{sel.none.map(r=><tr key={r.key}><td>{r.l.line_no}</td><td className="fb-item">{itemCell(r.l)}</td><td className="n">{num(Number(r.l.order_qty))} {r.l.order_unit}</td><td><span className="fb-kind">{kindSelect(r.l,'none')}</span></td></tr>)}</tbody></table>}
     {tab==='send'&&pill==='skip'&&<table>{cols([undefined,'130px','110px','170px','110px'])}<thead><tr><th>품목명 · 규격</th><th className="n">뺀 수량</th><th>후처리</th><th>뺀 날</th><th/></tr></thead><tbody>{sel.skip.map(({k,l})=><tr key={k.id}><td className="fb-item">{itemCell(l)}</td><td className="n">{num(Number(k.qty))} {l?.order_unit}</td><td>{kindTag(k.kind)}</td><td>{shortDate(k.on)}{k.by&&<small> {k.by}</small>}</td><td>{can&&<button type="button" className="secondary fb-undo" disabled={busy} onClick={()=>unskip(k.id,l?.item_name||'품목')}>되돌리기</button>}</td></tr>)}</tbody></table>}
     {tab==='away'&&<table>{cols(['56px',undefined,'170px','100px','150px','110px','90px'])}<thead><tr><th>선택</th><th>품목명 · 규격</th><th>업체</th><th className="n">보낸 수량</th><th className="n">남은 수량</th><th>보낸 날</th><th>나간 지</th></tr></thead><tbody>{sel.move.map(({s,l,left},i)=><tr key={s.id} className={picked[s.id]?'is-picked':''}><td>{pick(s.id,i,l?.item_name||'')}</td><td className="fb-item">{itemCell(l)}{s.note&&<small className="fb-memo">{s.note}</small>}</td><td><b>{s.vendor}</b> {kindTag(s.kind)}{s.kind==='plate'&&l&&finishKindOf(data.kinds,l).kind==='both'&&<small className="fb-memo">다음은 도장</small>}</td>
     <td className="n">{num(Number(s.qty))} {l?.order_unit}</td><td className="n"><b>{num(left)}</b>{Number(s.got)>0&&<><small> ({num(Number(s.good??s.got))} 입고)</small> {lossTags(Number(s.bad||0),Number(s.lost||0))}{can&&<button type="button" className="secondary fb-undo fb-undo-small" disabled={busy} onClick={()=>cancelReceipt(s,l?.item_name||'')}>입고 취소</button>}</>}</td><td title={s.by&&`${s.by} 처리`}>{shortDate(s.sent_on)}</td>
     <td>{dayTag(daysFrom(s.sent_on))}</td></tr>)}</tbody></table>}
     {tab==='back'&&<table>{cols(['120px',undefined,'170px','110px','170px','80px',...(can?['100px']:[])])}<thead><tr><th>받은 날</th><th>품목명 · 규격</th><th>업체</th><th className="n">정상 입고</th><th>불량 · 분실</th><th>걸린 날</th>{can&&<th/>}</tr></thead><tbody>{sel.move.map(({s,l})=><tr key={s.id}><td title={s.receipts.map(r=>`${r.received_on} 정상 ${num(Number(r.qty))}${Number(r.bad)?` 불량 ${num(Number(r.bad))}`:''}${Number(r.lost)?` 분실 ${num(Number(r.lost))}`:''} ${r.by}`).join('\n')}>{shortDate(s.last_on)}{s.receipts.length>1&&<small> ({s.receipts.length}번에 나눠)</small>}</td>
     <td className="fb-item">{itemCell(l)}{[s.note,...s.receipts.map(r=>r.note)].filter(Boolean).length>0&&<small className="fb-memo">{[s.note,...s.receipts.map(r=>r.note)].filter(Boolean).join(' / ')}</small>}</td><td><b>{s.vendor}</b> {kindTag(s.kind)}</td><td className="n"><b>{num(Number(s.good??s.qty))}</b> {l?.order_unit}</td><td>{lossTags(Number(s.bad||0),Number(s.lost||0))}</td><td>{Math.max(0,daysFrom(s.sent_on,s.last_on||s.sent_on))||'당'}일</td>
     {can&&<td><button type="button" className="secondary fb-undo" disabled={busy} onClick={()=>cancelReceipt(s,l?.item_name||'')}>입고 취소</button></td>}</tr>)}</tbody></table>}
    </div>
   </div>
   <div className="sk-pop-f">{onOpenOrder&&sel.o&&<button type="button" className="sk-btn" onClick={()=>{const id=sel.o!.id;setDetail(null);onOpenOrder(id);}}>발주서 열기</button>}<span className="sk-fill"/>{elsewhere>0&&<span className="sk-sub">다른 발주서에서 고른 {elsewhere}품목 포함</span>}<button type="button" className="sk-btn" onClick={()=>setDetail(null)}>닫기</button>
    {sel.ids.length>0&&(tab==='send'?<><button type="button" className="sk-btn" disabled={!pickedN||busy} title="이미 처리된 재고이거나 보낼 필요가 없는 품목을 뺍니다" onClick={()=>openForm('skip')}>안 보내도 됨</button><button type="button" className="sk-btn pri" disabled={!pickedN||busy} onClick={()=>openForm('send')}>선택 {pickedN}품목 후처리 보내기</button></>
    :<><button type="button" className="sk-btn" disabled={!pickedN||busy} onClick={cancelSend}>보내기 취소</button><button type="button" className="sk-btn pri" disabled={!pickedN||busy} onClick={()=>openForm('receive')}>선택 {pickedN}품목 입고</button></>)}</div>
  </div></div>}

  {form&&<div className="fb-overlay" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)close();}}><form className="fb-dialog" role="dialog" aria-modal="true" aria-label={formName[form.mode]} noValidate onSubmit={e=>{e.preventDefault();void submit();}}>
   <h3>{formName[form.mode]}</h3>
   <div className="fb-field"><span>{form.mode==='send'?'품목과 수량 (일부만 보내도 됩니다)':form.mode==='skip'?'보내지 않을 수량 (이미 처리된 재고, 새로 안 만들 분실분 등)':'정상으로 받은 수량 (모자라면 이유를 고릅니다)'}</span><div className="fb-lines">
    {form.mode!=='receive'?pickedSend.map(r=><label key={r.key}><span>{itemCell(r.l)}<small className="fb-memo">{r.o.order_no} · {r.o.customer} · {finishName[r.kind]}{r.color&&` ${r.color}`}</small></span><input type="number" step="any" min="0" inputMode="decimal" aria-label={`${r.l.item_name} 수량`} value={form.qty[r.key]??''} onChange={e=>setForm({...form,qty:{...form.qty,[r.key]:e.target.value}})}/><em>{r.l.order_unit}</em></label>)
    :pickedAway.map(x=>{const id=x.s.id,{gap,why}=recv(form,x),name=x.l?.item_name||'품목';return <div key={id}><label><span>{itemCell(x.l)}<small className="fb-memo">{x.s.vendor} · {finishName[x.s.kind]} · {shortDate(x.s.sent_on)} 보냄 · 남은 {num(x.left)}</small></span><input type="number" step="any" min="0" inputMode="decimal" aria-label={`${name} 정상 수량`} value={form.qty[id]??''} onChange={e=>setForm({...form,qty:{...form.qty,[id]:e.target.value},short:Object.fromEntries(Object.entries(form.short).filter(([k])=>k!==id))})}/><em>{x.l?.order_unit}</em></label>
     {form.qty[id]!==''&&gap>0&&gap<=x.left&&<div className="fb-why" role="group" aria-label={`${name} 모자란 이유`}><b>{num(gap)} {x.l?.order_unit}{'가 모자랍니다. 어떻게 됐나요?'}</b><div className="fb-vendors">{(['wait','bad','lost'] as const).map(w=><button key={w} type="button" className={why===w?'on':''} aria-pressed={why===w} onClick={()=>setForm({...form,why:{...form.why,[id]:w}})}>{whyName[w]}</button>)}</div>
      {(why==='bad'||why==='lost')&&<label><span>{why==='bad'?'불량':'분실·폐기'} 수량 <small>나머지는 "진행중"에 남습니다</small></span><input type="number" step="any" min="0" inputMode="decimal" aria-label={`${name} ${why==='bad'?'불량':'분실'} 수량`} value={form.short[id]??String(gap)} onChange={e=>setForm({...form,short:{...form.short,[id]:e.target.value}})}/><em>{x.l?.order_unit}</em></label>}</div>}</div>;})}
   </div></div>
   {form.mode==='send'&&pickedSend.some(r=>r.kind==='plate')&&<div className="fb-field"><span>도금 업체</span><div className="fb-vendors">{finishVendors.plate.map(v=><button type="button" key={v} className={form.plate===v?'on':''} aria-pressed={form.plate===v} onClick={()=>setForm({...form,plate:v})}>{v}</button>)}</div>
    {form.plate==='기타'&&<input aria-label="기타 업체명" placeholder="업체명 (안 적어도 됩니다)" maxLength={40} value={form.other} onChange={e=>setForm({...form,other:e.target.value})}/>}</div>}
   {form.mode==='send'&&pickedSend.some(r=>r.kind==='paint')&&<div className="fb-field"><span>도장</span><div className="fb-vendors"><b>{finishVendors.paint[0]}</b></div></div>}
   {form.mode!=='skip'&&<><label className="fb-field"><span>{form.mode==='send'?'보낸 날':'받은 날'}</span><input type="date" value={form.date} max={ymd(new Date())} onChange={e=>setForm({...form,date:e.target.value})}/></label>
   <label className="fb-field"><span>메모</span><input placeholder={form.mode==='send'?'예: 급함, 금요일까지':'예: 도금 두께 다시 확인'} maxLength={300} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></label></>}
   {formError&&<p className="fb-error" role="alert">{formError}</p>}
   <div className="fb-foot"><button type="button" className="secondary" disabled={busy} onClick={close}>취소</button><button type="submit" className={'fb-main'+(form.mode==='receive'?' is-in':'')} disabled={busy}>{busy?'저장 중…':form.mode==='send'?'보내기':form.mode==='skip'?'안 보냄으로 빼기':'입고'}</button></div>
  </form></div>}
 </section>;
}
