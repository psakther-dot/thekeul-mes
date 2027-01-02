// 부서별 폰 첫 화면(2027-01-02 사용자 선택 시안 docs/mockup/sales-phone.html·ship-phone.html). 폰에서만 쓴다.
// 영업부 "내 발주": 출고 가능 / 나갈 것 / 나간 것. 출하 "출하": 새 요청 / 나갈 것 / 나간 것.
// 카드만 그린다. 상태 바꾸기·상차 확인·인쇄·사진은 출고관리(Dispatch.tsx)의 것을 그대로 쓴다(같은 DB 함수).
import React,{useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {addDays,hasTime,isCarry,methodName,needsInfo,dayWord,ymdOf,type DispatchRequest} from './dispatchTypes';
import {CallMap,phoneNo} from './phone';
import {useBackLayer} from './backNav';

/** 출고 가능 카드 하나 = 발주서 하나. ok/all = 아직 출고요청 안 한 품목 가운데 완료된 수/전체 */
export type ReadyItem={id:string;no:number;name:string;spec:string;qty:number;unit:string;ready:boolean};
export type ReadyOrder={id:string;no:string;cust:string;proj:string;mgr:string;due:string|null;tag:React.ReactNode;note:string;ok:number;all:number;items:ReadyItem[];extra:string[]};
export type SalesHome={me:string;names:string[];all:boolean;setAll:(v:boolean)=>void;ready:ReadyOrder[];making:{mgr:string;late:boolean}[];canAsk:boolean;jump:number;ask:(ids:string[])=>void;openOrder:(id:string)=>void;goMaking:(mgr:string)=>void};
export type DeptRow={d:DispatchRequest;no:string;cust:string;proj:string;go:string;late:number;mgr:string[];note:string;n:number;total:number;part:boolean;orderIds:string[]};
type Act={open:(d:DispatchRequest)=>void;photos:(d:DispatchRequest)=>void;confirm:(d:DispatchRequest)=>void;reject:(d:DispatchRequest)=>void;info:(d:DispatchRequest)=>void;fill:(d:DispatchRequest)=>void;load:(d:DispatchRequest)=>void;print:(d:DispatchRequest)=>void};
type Props={rows:DeptRow[];photoN:Record<string,number>;busy:boolean;canProcess:boolean;canNote:boolean;canInvoice:boolean;act:Act;sales?:SalesHome};
type View='a'|'b'|'c';

const WD='일월화수목금토',RECENT=30,STEP=30;
const num=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const dayText=(ymd:string)=>{const[y,m,d]=ymd.split('-').map(Number);return y?`${m}월 ${d}일 (${WD[new Date(y,m-1,d).getDay()]})`:'날짜 없음';};
const clock=(iso?:string|null)=>{if(!iso)return '';const t=new Date(iso),h=t.getHours();return Number.isFinite(t.getTime())?`${h<12?'오전':'오후'} ${h%12||12}:${String(t.getMinutes()).padStart(2,'0')}`:'';};
const ago=(iso:string)=>{const m=Math.floor((Date.now()-new Date(iso).getTime())/60000);return m<1?'방금 요청':m<60?`${m}분 전 요청`:m<1440?`${Math.floor(m/60)}시간 전 요청`:`${Math.floor(m/1440)}일 전 요청`;};

export default function PhoneDept({rows,photoN,busy,canProcess,canNote,canInvoice,act,sales}:Props){
 const[view,setView]=useState<View>(sales?'a':'b'),[who,setWho]=useState(''),[limit,setLimit]=useState(STEP),[openId,setOpenId]=useState(''),[off,setOff]=useState<Set<string>>(new Set());
 const[slot,setSlot]=useState<HTMLElement|null>(null);
 useEffect(()=>{setSlot(document.getElementById('ph-head-slot'));},[]);
 useEffect(()=>{if(sales?.jump){setView('b');window.scrollTo(0,0);}},[sales?.jump]);
 useBackLayer(!!openId,()=>setOpenId(''));
 const today=ymdOf(new Date()),tomorrow=addDays(today,1),yesterday=addDays(today,-1),since=addDays(today,-RECENT);
 // 내 것 = 당사 담당자 이름이 로그인한 사람과 같은 발주서
 const pick=!sales?'':sales.all?who:sales.me;
 const mine=(m:string[])=>!sales||(sales.all&&!pick)||m.includes(pick);
 const list=rows.filter(r=>mine(r.mgr));
 const ready=sales?sales.ready.filter(o=>mine([o.mgr])):[];
 const wait=list.filter(r=>r.d.status==='requested'),going=list.filter(r=>sales?r.d.status==='requested'||r.d.status==='confirmed':r.d.status==='confirmed');
 const gone=list.filter(r=>r.d.status==='dispatched'&&r.go>=since).sort((a,b)=>String(b.d.dispatched_at||'').localeCompare(String(a.d.dispatched_at||'')));
 const order=(l:DeptRow[])=>[...l].sort((a,b)=>(b.late>0?1:0)-(a.late>0?1:0)||a.go.localeCompare(b.go)||String(a.d.unload_at||'').localeCompare(String(b.d.unload_at||'')));
 const count={a:sales?ready.length:wait.length,b:going.length,c:gone.length};
 const go=(v:View)=>{setView(v);setLimit(STEP);window.scrollTo(0,0);};
 const groupOf=(r:DeptRow)=>r.late?'하차일 지남':r.go===today?'오늘':r.go===tomorrow?'내일':r.go===yesterday?'어제':dayText(r.go);
 const needCar=(d:DispatchRequest)=>d.method==='vehicle'&&!d.car_no&&!d.driver_name;
 const whenText=(d:DispatchRequest)=>{if(!isCarry(d.method))return methodName(d);if(!d.unload_at)return dayWord(d.method)+' 날짜 미정';const y=ymdOf(new Date(d.unload_at));return [y===today?'오늘':y===tomorrow?'내일':dayText(y),hasTime(d)?clock(d.unload_at):'',dayWord(d.method)].filter(Boolean).join(' ');};
 const carText=(d:DispatchRequest)=>isCarry(d.method)?[d.method==='vehicle'?'배차'+(d.unload_type?' '+d.unload_type:''):methodName(d),d.car_no,d.car_type,d.driver_name].filter(Boolean).join(' · '):[d.carrier,d.tracking_no&&'송장 '+d.tracking_no].filter(Boolean).join(' · ');
 const addr=(d:DispatchRequest)=>d.address&&d.address.trim()!=='-'?d.address.trim():'';
 const tag=(r:DeptRow)=>{const d=r.d;
  if(d.edit_unseen&&d.status==='confirmed')return <span className="pd-tag is-y">수정됨</span>;
  if(r.late)return <span className="pd-tag is-r">{r.late}일 지남</span>;
  if(d.status==='requested')return <span className="pd-tag is-y">{sales?'요청함':ago(d.created_at)}</span>;
  if(d.status==='dispatched')return <span className="pd-tag">{needsInfo(d)?'확인 필요':clock(d.dispatched_at)+' 나감'}</span>;
  if(d.method==='vehicle')return needCar(d)?<span className={'pd-tag '+(sales?'is-b':'is-r')}>{sales?'출고팀 확인':'차량 없음'}</span>:<span className="pd-tag is-g">차량 정해짐</span>;
  return <span className={'pd-tag '+(sales?'is-b':'')}>{sales?'출고팀 확인':methodName(d)}</span>;};
 const card=(r:DeptRow)=>{const d=r.d,done=d.status==='dispatched',n=photoN[d.id]||0,tel=phoneNo(d.driver_phone,...(sales?[]:[d.recipient_info,d.address])),btn=(t:string,f:()=>void,c='',dis=false)=><button type="button" className={c} disabled={dis} onClick={e=>{e.stopPropagation();f();}}>{t}</button>;
  return <article key={d.id} className="pd-card" onClick={()=>act.open(d)}>
   <div className="pd-l"><button type="button" className="pd-nm">{r.cust||'거래처 미등록'}</button>{tag(r)}</div>
   <p>{[r.proj,r.no,(!sales||sales.all)&&r.mgr.filter(Boolean).length>0&&'담당 '+r.mgr.filter(Boolean).join('·')].filter(Boolean).join(' · ')}</p>
   {done?<strong className={r.part?'is-part':''}>{r.n<r.total?`${r.total}품목 중 ${r.n}품목 나감`:r.part?`${r.n}품목 나감 (수량 일부)`:`${r.n}품목 모두 나감`}</strong>:<strong className={r.late?'is-late':''}>{whenText(d)} · {r.n}품목</strong>}
   {!needsInfo(d)&&<p>{[done&&!isCarry(d.method)&&methodName(d),carText(d)].filter(Boolean).join(' · ')}</p>}
   {!done&&addr(d)&&<p className="pd-addr">{addr(d)}</p>}
   {!sales&&!done&&r.note&&<p className="pd-note">{r.note}</p>}
   {done?<div className="pd-a">{needsInfo(d)&&canNote&&btn('출고 정보 넣기',()=>act.fill(d),'is-o')}{n>0?btn(`사진 ${n}장`,()=>act.photos(d)):canNote&&btn('사진 올리기',()=>act.photos(d),sales?'':'is-o')}{btn(canInvoice?'거래명세서':'상차표',()=>act.print(d))}</div>
   :sales?tel&&<div className="pd-a"><CallMap tel={tel}/></div>
   :d.status==='requested'?canProcess&&<div className="pd-a">{btn('반려',()=>act.reject(d),'is-s',busy)}{btn('확인했습니다',()=>act.confirm(d),'is-b',busy)}</div>
   :<div className="pd-a">{canNote&&(needCar(d)?btn('차량 넣기',()=>act.info(d),'is-o'):!isCarry(d.method)&&!d.tracking_no&&btn('송장 넣기',()=>act.info(d),'is-o'))}<CallMap tel={tel} address={addr(d)}/>{canProcess&&(d.edit_unseen?btn('바뀐 것 보기',()=>act.open(d),'is-o'):btn('상차 확인',()=>act.load(d),'is-g',busy))}</div>}
  </article>;};
 const grouped=(l:DeptRow[])=>{let last='';return l.slice(0,limit).map(r=>{const g=groupOf(r),head=g!==last;last=g;return <React.Fragment key={r.d.id}>{head&&<div className={'pd-gh'+(r.late?' is-late':'')}><span>{g}</span><span>{l.filter(x=>groupOf(x)===g).length}건</span></div>}{card(r)}</React.Fragment>;});};
 const open=ready.find(o=>o.id===openId);
 const close=()=>setOpenId('');
 const openSheet=(o:ReadyOrder)=>{setOff(new Set());setOpenId(o.id);};
 const chosen=open?open.items.filter(i=>i.ready&&!off.has(i.id)):[];
 const shown=view==='a'?(sales?[]:order(wait)):view==='b'?order(going):gone;
 const making=sales?sales.making.filter(m=>mine([m.mgr])):[];
 const names:[View,string][]=[['a',sales?'출고 가능':'새 요청'],['b','나갈 것'],['c','나간 것']];
 const none=view==='a'?(sales?'지금 내보낼 수 있는 발주서가 없습니다.':'새 요청이 없습니다.'):view==='b'?'나갈 것이 없습니다.':`최근 ${RECENT}일 동안 나간 것이 없습니다.`;
 const root=document.querySelector('.mes-app-root')||document.body;
 return <div className={'ph-dept '+(sales?'is-sales':'is-ship')}>
  {slot&&createPortal(sales?<span className="pd-who" role="group" aria-label="내 것·전체"><button type="button" className={sales.all?'':'is-on'} aria-pressed={!sales.all} onClick={()=>{sales.setAll(false);setWho('');setLimit(STEP);}}>내 것</button><button type="button" className={sales.all?'is-on':''} aria-pressed={sales.all} onClick={()=>{sales.setAll(true);setLimit(STEP);}}>전체</button></span>:<span className="pd-today">{dayText(today)}</span>,slot)}
  <div className="pd-tabs" role="tablist">{names.map(([k,t])=><button type="button" role="tab" key={k} className={'is-'+k+(view===k?' is-on':'')} aria-selected={view===k} onClick={()=>go(k)}><b>{count[k]}</b>{t}</button>)}</div>
  {sales?.all&&<div className="pd-names" role="group" aria-label="담당자">{[['','모두'],...sales.names.map(n=>[n,n])].map(([v,t])=><button type="button" key={v} className={who===v?'is-on':''} aria-pressed={who===v} onClick={()=>{setWho(v);setLimit(STEP);}}>{t}</button>)}</div>}
  {!sales&&view==='b'&&going.length>0&&<div className="pd-sum"><div>오늘까지 나갈 것<b>{going.filter(r=>r.late||r.go<=today).length}건</b></div><div className={going.some(r=>needCar(r.d))?'is-warn':''}>차량 안 정해짐<b>{going.filter(r=>needCar(r.d)).length}건</b></div></div>}
  {view==='a'&&sales&&ready.slice(0,limit).map(o=><article key={o.id} className="pd-card" onClick={()=>openSheet(o)}>
   <div className="pd-l"><button type="button" className="pd-nm">{o.cust||'거래처 미등록'}</button>{o.tag}</div><p>{[o.proj,o.no,sales.all&&o.mgr&&'담당 '+o.mgr].filter(Boolean).join(' · ')}</p>
   <strong className={o.ok===o.all?'is-ok':'is-part'}>{o.ok===o.all?`${o.all}품목 모두 나갈 수 있음`:`${o.all}품목 중 ${o.ok}품목 나갈 수 있음`}</strong>{o.note&&<p className="pd-note">{o.note}</p>}
   {sales.canAsk&&<div className="pd-a"><button type="button" className="is-g" onClick={e=>{e.stopPropagation();openSheet(o);}}>출고요청 하기</button></div>}</article>)}
  {grouped(shown)}
  {!count[view]&&<p className="pd-none">{none}{sales&&!sales.all&&!sales.names.includes(sales.me)?` 당사 담당자가 "${sales.me||'이름 없음'}"인 발주서가 없습니다. 위의 [전체]를 누르면 모두 보입니다.`:''}</p>}
  {count[view]>limit&&<button type="button" className="pd-more" onClick={()=>setLimit(n=>n+STEP)}>{count[view]-limit}건 더 보기</button>}
  {view==='a'&&sales&&making.length>0&&<button type="button" className="pd-making" onClick={()=>sales.goMaking(pick)}><b>아직 만드는 중 {making.length}건</b>{making.some(m=>m.late)&&<em>납기 지남 {making.filter(m=>m.late).length}</em>}<span>›</span></button>}
  {view==='c'&&gone.length>0&&<p className="pd-none">최근 {RECENT}일까지 나옵니다. 더 지난 것은 [전체] → [출고관리]에서 봅니다.</p>}
  {open&&sales&&createPortal(<div className="ph-ov" role="presentation" onClick={close}><div className="ph-sheet pd-sheet" role="dialog" aria-modal="true" aria-label={open.no+' 나갈 수 있는 품목'} onClick={e=>e.stopPropagation()}><i className="ph-grip"/>
   <div className="pd-l"><b className="pd-nm">{open.cust||'거래처 미등록'}</b>{open.tag}</div><p>{[open.proj,open.no].filter(Boolean).join(' · ')}</p>
   <div className="pd-items">{open.items.map(i=>{const on=i.ready&&!off.has(i.id);return <button type="button" key={i.id} className={'pd-it'+(on?' is-on':'')} disabled={!i.ready||!sales.canAsk} aria-pressed={on} onClick={()=>setOff(p=>{const s=new Set(p);on?s.add(i.id):s.delete(i.id);return s;})}><i>{on?'✓':''}</i><span><b>{i.name}</b><small>{[i.spec,i.ready?'':'만드는 중'].filter(Boolean).join(' · ')}</small></span><strong>{num(i.qty)} {i.unit}</strong></button>;})}</div>
   <div className="ph-sheet-f"><button type="button" onClick={()=>{close();sales.openOrder(open.id);}}>발주서 보기</button>{sales.canAsk&&<button type="button" className="is-pri" disabled={!chosen.length} onClick={()=>{const all=chosen.length===open.items.length;close();sales.ask([...chosen.map(i=>i.id),...(all?open.extra:[])]);}}>{chosen.length}품목 출고요청</button>}</div>
  </div></div>,root)}
 </div>;
}
