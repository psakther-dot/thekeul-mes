// 폰 재고 넣기 키오스크(2027-01-03 사용자 선택 시안 docs/mockup/stock-phone.html B). 품목코드를 몰라도 그림을 차례로 눌러 넣는다.
// 품목명·규격은 이카운트 품목과 발주서에 쓰는 이름 그대로 만든다(예: C/T HOR ELBOW(H.D.G) · W300*H100). 그래야 작업지시서에 "재고 있음"으로 잡힌다.
// DB: supabase/migrations/20270103090000_stock_kiosk.sql
import React,{useEffect,useMemo,useState} from 'react';
import {createPortal} from 'react-dom';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';

type Pick={s:string;v:string;t:string};
type Opt={v:string;l:string;d?:string;p?:string;c?:string;t?:string};
type Step={s:string;q:string;o:Opt[];grid?:boolean;ask?:string};
type Found={code:string|null;name:string;spec:string;unit:string;on_hand:number};
type Target={title:string;sub:string;pic?:string;names:string[];spec:string;unit:string;/** 정척 길이(m). 있으면 개수×길이를 M으로 넣는다 */per?:number};
type Product={prod_cd:string;prod_des:string;size_des:string|null;unit:string|null};

const P:Record<string,React.ReactNode>={
 st:<><path d="M6 12h52M6 36h52"/><path className="r" d="M14 13v22M26 13v22M38 13v22M50 13v22"/></>,
 he:<><path d="M6 8h14a26 26 0 0126 26v8M6 28h10a10 10 0 0110 10v4"/><path className="r" d="M14 9v18M33 12L24 28M44 26L27 34"/></>,
 te:<><path d="M5 10h54M5 28h12a5 5 0 015 5v10M59 28H47a5 5 0 00-5 5v10"/><path className="r" d="M13 11v16M25 11v17M39 11v17M51 11v16M23 36h18"/></>,
 cr:<><path d="M5 16h12a5 5 0 005-5V4M59 16H47a5 5 0 01-5-5V4M5 32h12a5 5 0 015 5v7M59 32H47a5 5 0 00-5 5v7"/><path className="r" d="M12 17v14M52 17v14M23 10h18M23 38h18"/></>,
 vi:<><path className="k" d="M6 40h20a22 22 0 0022-22V5h10v13a32 32 0 01-32 27H6z"/><path d="M14 30V16m-5 5l5-6 5 6"/></>,
 vo:<><path className="k" d="M6 6h20a32 32 0 0132 30v8H48v-8a22 22 0 00-22-20H6z"/><path d="M14 24v14m-5-5l5 6 5-6"/></>,
 rd:<><path d="M5 6h18l18 9h18M5 42h18l18-9h18"/><path className="r" d="M13 7v34M26 9v30M38 15v18M51 16v16"/></>,
 cv:<><path className="k" d="M12 12h46l-8 22H4z"/><path d="M4 34v6h46v-6M50 40l8-22v-6"/></>,
 jt:<><path className="k" d="M6 15h52v18H6z"/><circle cx="16" cy="24" r="2.5"/><circle cx="26" cy="24" r="2.5"/><circle cx="38" cy="24" r="2.5"/><circle cx="48" cy="24" r="2.5"/></>,
 ec:<><path className="k" d="M10 10h44v28H10z"/><path d="M10 10l-5-4M10 38l-5 4M54 10l5-4M54 38l5 4"/></>,
 bx:<><path className="k" d="M35 4h23v40H35z"/><path d="M5 15h30M5 33h30M35 10h-5v28h5"/><path className="r" d="M13 16v16M22 16v16"/><circle cx="46" cy="24" r="6"/></>,
 of:<><path d="M5 8h14l22 20h18M5 20h10l22 20h22"/><path className="r" d="M11 9v10M28 18l-7 7M39 28l-5 8M51 29v10"/></>,
 tr:<><path d="M4 30L42 8M20 42L58 20M4 30v-7M20 42v-7M42 8V3M58 20v-6"/><path className="r" d="M11 27l15 11M21 21l15 11M31 15l15 11"/></>,
 du:<><path className="k" d="M4 28L42 7l16 12-38 22z"/><path d="M4 28v-8M20 41v-9M42 7V2M58 19v-8"/></>,
 mg:<><path className="k" d="M4 28L42 7l16 12-38 22z"/><path d="M4 28v-8M20 41v-9M42 7V2M58 19v-8"/><path className="r" d="M16 26l5 4M25 21l5 4M34 16l5 4M24 32l5-3M34 27l5-3M43 22l4-2"/></>,
 ch:<><path d="M8 38V14h10v5M30 38V14H20M8 38h22"/><path className="k" d="M38 8v32h8V16h12V8z"/></>};
const Pic=({k}:{k:string})=><svg className="ks-p" viewBox="0 0 64 48" aria-hidden="true">{P[k]}</svg>;
const KIND:Record<string,[string,string,string,string,string]>={t:['케이블트레이','C/T','CABLE TRAY','tr','사다리 모양'],d:['케이블덕트','C/D','CABLE DUCT','du','바닥이 막힘'],m:['메가텍 트레이','M/T','MEGA TEC TRAY','mg','바닥에 구멍']};
const SHAPE:Record<string,string>={st:'직선',he:'수평 엘보',te:'티 (T자)',cr:'크로스 (+자)',vi:'버티컬 인',vo:'버티컬 아웃',rd:'레듀샤',cv:'커버',jt:'조인트',ec:'엔드캡',bx:'박스콘',of:'오프셋'};
const SURF:Record<string,[string,string,string,string]>={h:['용융도금','거친 은색','H.D.G','linear-gradient(135deg,#a9b0b6,#d3d8dc 45%,#9aa2a9)'],g:['GI','매끈한 은색','GI','linear-gradient(135deg,#dfe6ec,#fff 50%,#cdd6de)'],c:['색칠(분체)','색이 있음','','linear-gradient(90deg,#8f979f 33%,#2c62ad 33% 66%,#efe6cf 66%)'],p:['P/M','포스맥','P/M','linear-gradient(135deg,#8d959b,#b9c0c5 50%,#7d858b)'],s:['SUS','스테인리스','SUS','linear-gradient(135deg,#cfd6da,#f4f7f8 40%,#aeb7bd)']};
const COLOR:Record<string,string>={'회색':'#8f979f','청색':'#2c62ad','5Y':'#ddd9c6','IV0374':'#efe6cf','N9.0':'#f0f1f0','RAL7035':'#cbd0cc'};
const JOINT:Record<string,[string,string,string][]>={d:[['','일반','폭 × 높이'],['L','L형','높이만'],['F','평형','높이만']],m:[['SET','세트','양쪽 + 바닥'],['BAR','바닥 바','폭만'],['SIDE','옆판','높이만']]};
const W=[100,150,200,250,300,350,400,450,500,600,700,750,800,900,1000],H=[50,60,70,75,100,150,200],ANG=['90','45','30','60','15'];
const WHY=['남게 만듦','반품','취소','재고발견'];
const num=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});
const nums=(pre:string,l:number[]):Opt[]=>l.map(n=>({v:String(n),l:String(n),t:pre+n}));

/** 지금까지 고른 것으로 다음 질문을 정한다. 없으면 품목이 정해진 것 */
export function nextStep(a:Pick[],colors:string[]):Step|null{
 const v:Record<string,string|undefined>=Object.fromEntries(a.map(x=>[x.s,x.v]));
 if(!v.k)return {s:'k',q:'무엇인가요?',o:Object.entries(KIND).map(([k,x])=>({v:k,l:x[0],p:x[3],d:x[4]}))};
 if(!v.h)return {s:'h',q:'어떤 모양인가요?',o:Object.entries(SHAPE).filter(([k])=>k!=='of'||v.k==='d').map(([k,l])=>({v:k,l,p:k}))};
 if(v.h==='jt'&&JOINT[v.k]&&v.j===undefined)return {s:'j',q:'어떤 조인트인가요?',o:JOINT[v.k].map(([k,l,d])=>({v:k,l,d,t:l+' 조인트'}))};
 if(!v.f)return {s:'f',q:'겉은 어떤가요?',o:Object.entries(SURF).map(([k,x])=>({v:k,l:x[0],d:x[1],c:x[3]}))};
 if(v.f==='c'&&!v.c)return {s:'c',q:'무슨 색인가요?',o:colors.map(c=>({v:c,l:c,c:COLOR[c]||'repeating-linear-gradient(45deg,#e3e8ef 0 6px,#f7f9fc 6px 12px)'})),ask:'다른 색'};
 const jointH=v.h==='jt'&&(v.k==='t'||v.j==='L'||v.j==='F'||v.j==='SIDE'),jointW=v.j==='BAR';
 if(!jointH&&!v.w)return {s:'w',q:v.h==='rd'?'넓은 쪽 폭은요?':'폭은 몇인가요?',grid:true,o:nums(v.h==='rd'?'넓은 쪽 ':'폭 ',W.filter(n=>v.h!=='rd'||n>100)),ask:'다른 크기'};
 if(v.h==='rd'&&!v.w2)return {s:'w2',q:'좁은 쪽 폭은요?',grid:true,o:nums('좁은 쪽 ',W.filter(n=>n<Number(v.w))),ask:'다른 크기'};
 if(v.h==='rd'&&!v.r)return {s:'r',q:'어느 쪽이 줄었나요?',o:[{v:'S',l:'양쪽',d:'S'},{v:'L',l:'왼쪽',d:'L'},{v:'R',l:'오른쪽',d:'R'}]};
 if(v.h!=='cv'&&!jointW&&!v.t)return {s:'t',q:'높이는요?',grid:true,o:nums('높이 ',H),ask:'다른 크기'};
 if(['he','vi','vo'].includes(v.h)&&!v.g)return {s:'g',q:'각도는요?',grid:true,o:ANG.map(n=>({v:n,l:n+'도'})),ask:'다른 각도'};
 if(v.h==='of'&&!v.d)return {s:'d',q:'단차는 몇인가요?',grid:true,o:nums('단차 ',[100,120,150,180,200,300,400,500,600]),ask:'다른 크기'};
 if((v.h==='st'||v.h==='cv')&&!v.l)return {s:'l',q:'길이는요?',grid:true,o:[3000,2500,2400,2000,1500,1200,1000,600].map(n=>({v:String(n),l:n===3000?'3000':String(n),d:n===3000?'정척':undefined,t:'길이 '+n})),ask:'다른 길이'};
 return null;
}
/** 고른 것 → 품목명 후보(앞의 것이 기본)·규격·단위 */
export function targetOf(a:Pick[]):Target{
 const v:Record<string,string>=Object.fromEntries(a.map(x=>[x.s,x.v])),K=KIND[v.k],k=K[1],pm=v.f==='p';
 const ang=v.g&&v.g!=='90'?v.g:'',angs=ang?['-'+ang+'도','-'+ang]:[''];
 const each=(...b:string[])=>b.flatMap(x=>angs.map(y=>`${k} ${x}${y}`));
 const oneD=v.k==='d',V=(d:string)=>each(...(pm?[`V/ELBOW(${d})`,`VER ELBOW(${d})`]:d==='IN'?['VER ELBOW(IN)','V/ELBOW(IN)']:oneD?['VER ELBOW(OUT)','VER ELBOW(O)']:['VER ELBOW(O)','VER ELBOW(OUT)']));
 const base:Record<string,()=>string[]>={st:()=>[K[2]],he:()=>each(...(pm?['H/ELBOW','HOR ELBOW']:['HOR ELBOW'])),te:()=>each('HOR TEE',...(pm?['H/TEE']:[])),cr:()=>each('HOR CROSS','HOR CORSS'),vi:()=>V('IN'),vo:()=>V('OUT'),
  rd:()=>[`${k} REDUCER(${v.r})`],cv:()=>[`${k} COVER`],ec:()=>[`${k} END CAP`],bx:()=>[`${k} BOX CONN`],of:()=>[`${k} V/OFFSET`],
  jt:()=>v.k==='m'?[`${k} JOINER ${v.j}`,...(v.j==='SIDE'?[`${k} JOINER`]:[])]:v.j==='L'?[`${k} JOINT CONN L-TYPE`,`${k} JOINT CONN-L TYPE`]:v.j==='F'?[`${k} JOINT CONN 평-TYPE`,`${k} JOINT CONN-평`]:oneD&&pm?[`${k} JOINT CONN-일체형`,`${k} JOINT CONN`]:[`${k} JOINT CONN`]};
 const sf=v.f==='c'?['GI+'+v.c]:v.f==='g'?['GI','G.I']:[SURF[v.f][2]];
 const names=base[v.h]().flatMap(b=>sf.map(s=>`${b}(${s})`)).slice(0,11);if(v.k==='m'&&['bx','ec'].includes(v.h))names.push(names[0].replace('(',''));
 const len=Number(v.l||0),std=(v.h==='st'||v.h==='cv')&&len===3000;
 const spec=[v.w2?`W${v.w}-W${v.w2}`:v.w&&`W${v.w}${v.h==='cv'?'F':''}`,v.t&&'H'+v.t,v.d&&'D'+v.d,v.l&&!std&&'L'+v.l].filter(Boolean).join('*');
 return {title:K[0]+' '+(v.h==='jt'&&v.j?(JOINT[v.k].find(x=>x[0]===v.j)?.[1]||'')+' ':'')+SHAPE[v.h],pic:v.h,names,spec,unit:std?'M':v.k==='m'&&v.j==='SET'?'SET':'EA',per:std?3:undefined,
  sub:[v.w2?`폭 ${v.w}→${v.w2}`:v.w&&'폭 '+v.w,v.r&&{S:'양쪽',L:'왼쪽',R:'오른쪽'}[v.r]+' 줄임',v.t&&'높이 '+v.t,v.g&&v.g+'도',v.d&&'단차 '+v.d,v.l&&'길이 '+v.l,v.f==='c'?v.c:SURF[v.f][0]].filter(Boolean).join(' · ')};
}
const thick=(c:string|null)=>{const m=/(\d{2}|\d(?:\.\d+)?)(?:A\d+)?$/.exec(c||'');if(!m)return '';const n=m[1].includes('.')||m[1].length===1?Number(m[1]):Number(m[1])/10;return n>=0.5&&n<=6?n+'T':'';};
const dbErr=(m:string)=>/schema cache|does not exist/i.test(m)?'재고 넣기 DB가 아직 적용되지 않았습니다.':m;

export default function PhoneStockIn({db,itemNames,onDone}:{db:SupabaseClient;itemNames:string[];onDone?:()=>void}){
 const[a,setA]=useState<Pick[]>([]),[found,setFound]=useState<Found[]|null>(null),[item,setItem]=useState<{t:Target;f:Found}|null>(null),[n,setN]=useState(0),[why,setWhy]=useState(0),[busy,setBusy]=useState(false),[err,setErr]=useState('');
 const[ask,setAsk]=useState(''),[askOpen,setAskOpen]=useState(false),[toast,setToast]=useState<{t:string;id?:number}|null>(null),[find,setFind]=useState<string|null>(null),[hits,setHits]=useState<Product[]|null>(null);
 // 발주서에 많이 나온 색부터
 const colors=useMemo(()=>{const c=new Map<string,number>(Object.keys(COLOR).map(k=>[k,0]));for(const x of itemNames){const m=/\(GI\+(.+)\)$/.exec(x.trim());if(m&&!/^분체?$/.test(m[1])){const k=m[1].replace(/\s+/g,'');c.set(k,(c.get(k)||0)+1);}}return [...c].sort((x,y)=>y[1]-x[1]).slice(0,10).map(x=>x[0]);},[itemNames]);
 const step=nextStep(a,colors),target=useMemo(()=>step?null:targetOf(a),[a]);// eslint-disable-line react-hooks/exhaustive-deps
 const reset=()=>{setA([]);setFound(null);setItem(null);setN(0);setErr('');setFind(null);setHits(null);window.scrollTo(0,0);};
 const openItem=(t:Target,f:Found)=>{setItem({t,f});setN(0);setWhy(0);setErr('');};
 const cutTo=(i:number)=>{setA(p=>p.slice(0,i));setFound(null);setItem(null);setErr('');};
 const back=()=>{if(askOpen)setAskOpen(false);else if(item){setItem(null);if(find===null&&(found?.length||0)<2)cutTo(a.length-1);}else if(find!==null){setFind(null);setHits(null);}else cutTo(a.length-1);};
 useBackLayer(a.length>0,back);useBackLayer(find!==null,back);useBackLayer(askOpen||(!!item&&find!==null),back);
 useEffect(()=>{if(!target)return;let live=true;setErr('');void db.rpc('find_mes_kiosk_stock',{p_names:target.names,p_spec:target.spec,p_unit:target.unit}).then(({data,error})=>{if(!live)return;if(error){setErr('품목을 찾지 못했습니다: '+dbErr(error.message));return;}
   const l=(data as Found[])||[];setFound(l);if(l.length<2)openItem(target,l[0]||{code:null,name:target.names[0],spec:target.spec,unit:target.unit,on_hand:0});});return()=>{live=false;};},[target,db]);
 useEffect(()=>{const q=(find||'').trim();if(q.length<2){setHits(null);return;}let live=true;const t=setTimeout(()=>void db.rpc('search_mes_stock_products',{p_term:q}).then(({data,error})=>{if(live)error?setErr('찾지 못했습니다: '+dbErr(error.message)):setHits((data as Product[])||[]);}),350);return()=>{live=false;clearTimeout(t);};},[find,db]);
 useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(null),15000);return()=>clearTimeout(t);},[toast]);
 const choose=(s:Step,o:Opt)=>{setToast(null);setA(p=>[...p,{s:s.s,v:o.v,t:o.t||o.l}]);window.scrollTo(0,0);};
 const askPre:Record<string,string>={w:step?.q.startsWith('넓')?'넓은 쪽 ':'폭 ',w2:'좁은 쪽 ',t:'높이 ',d:'단차 ',l:'길이 '};
 const askText=!!step&&step.s==='c',askVal=ask.trim().replace(/[()]/g,''),askNum=Number(askVal),wide=Number(a.find(x=>x.s==='w')?.v||0);
 const askBad=!step||(askText?!askVal||askVal.length>20:!(askNum>0&&askNum<=(step.s==='g'?89:20000))||(step.s==='w2'&&askNum>=wide));
 const askOk=()=>{if(!step||askBad)return;const val=askText?askVal:String(askNum);setAskOpen(false);setAsk('');choose(step,{v:val,l:val,t:step.s==='g'?val+'도':(askPre[step.s]||'')+val});};
 const per=item?.t.per||1,qty=Math.round(n*per*1000)/1000;
 async function save(){if(!item||!n||busy)return;setBusy(true);setErr('');const f=item.f;
  const {data,error}=await db.rpc('add_mes_kiosk_stock',{p_code:f.code,p_name:f.name,p_spec:f.spec,p_unit:f.unit,p_qty:qty,p_reason:WHY[why],p_memo:item.t.per?`3m ${n}개`:''});setBusy(false);
  if(error){setErr('재고에 넣지 못했습니다: '+dbErr(error.message));return;}const r=data as {move_id:number;on_hand:number};
  setToast({t:`${item.t.title} ${num(n)}개 넣음 · 지금 ${num(r.on_hand)} ${f.unit}`,id:r.move_id});reset();onDone?.();}
 async function undo(){if(!toast?.id||busy)return;setBusy(true);const {error}=await db.rpc('undo_mes_kiosk_stock',{p_move_id:toast.id});setBusy(false);setToast({t:error?'되돌리지 못했습니다: '+dbErr(error.message):'되돌렸습니다.'});onDone?.();}
 const root=document.querySelector('.mes-app-root')||document.body,many=!item&&!step&&(found?.length||0)>1;
 const dup=new Set((found||[]).map(f=>thick(f.code)).filter((t,i,l)=>l.indexOf(t)!==i));
 return <section className="ks">
  {find===null?<><div className="ks-pr">{a.length?<>{a.map((x,i)=><button type="button" key={x.s} onClick={()=>cutTo(i)}>{x.t}</button>)}<button type="button" className="is-r" onClick={reset}>처음부터</button></>:<span>그림을 차례로 누르세요. 잘못 누르면 여기 나오는 파란 글자를 누르면 됩니다.</span>}</div>
   {step&&<><h2>{step.q}</h2><div className={'ks-t'+(step.grid?' is-n':'')}>{step.o.map(o=><button type="button" key={step.s+o.v} onClick={()=>choose(step,o)}>{o.p&&<Pic k={o.p}/>}{o.c&&<i style={{background:o.c}}/>}{o.l}{o.d&&<small>{o.d}</small>}</button>)}</div>
    {step.ask&&<button type="button" className="ks-no" onClick={()=>{setAsk('');setAskOpen(true);}}>{step.ask} 직접 넣기</button>}<button type="button" className="ks-no" onClick={()=>{setFind('');setErr('');}}>여기 없어요 · 이름으로 찾기</button></>}
   {!step&&!found&&!err&&<p className="ks-m">품목을 찾는 중…</p>}
   {many&&target&&<><h2>두께는요?</h2><div className="ks-t is-n">{found!.map(f=><button type="button" key={f.code||f.name} onClick={()=>openItem(target,f)}>{thick(f.code)||f.code||'두께 없음'}{dup.has(thick(f.code))&&thick(f.code)&&<small>{f.code}</small>}{f.on_hand>0&&<small>재고 {num(f.on_hand)}</small>}</button>)}</div><button type="button" className="ks-no" onClick={()=>openItem(target,found!.find(f=>!f.code)||{code:null,name:target.names[0],spec:target.spec,unit:target.unit,on_hand:0})}>두께를 모르겠어요</button></>}</>
  :<><div className="ks-f"><input autoFocus value={find} placeholder="품목 이름이나 규격 (예: BRACKET 1000)" aria-label="품목 이름으로 찾기" onChange={e=>setFind(e.target.value)}/><button type="button" onClick={()=>{setFind(null);setHits(null);}}>그림으로</button></div>
   {hits?<><p className="ks-m">{hits.length?`${hits.length}개${hits.length===50?' 넘게 있습니다. 더 적으면 줄어듭니다':''}`:'맞는 품목이 없습니다.'}</p>{hits.map(h=><button type="button" className="ks-h" key={h.prod_cd} onClick={()=>openItem({title:h.prod_des,sub:h.size_des||'',names:[h.prod_des],spec:h.size_des||'',unit:h.unit||'EA'},{code:h.prod_cd,name:h.prod_des,spec:h.size_des||'',unit:(h.unit||'EA').toUpperCase(),on_hand:-1})}><b>{h.prod_des}</b><small>{[h.size_des,h.unit,h.prod_cd].filter(Boolean).join(' · ')}</small></button>)}</>:<p className="ks-m">두 글자 넘게 적으면 이카운트 품목에서 찾아 줍니다. 띄어 쓰면 둘 다 들어간 것을 찾습니다.</p>}</>}
  {err&&!item&&<p className="ks-e" role="alert">{err}</p>}
  {toast&&createPortal(<div className="ks-toast" role="status"><span>{toast.t}</span>{toast.id&&<button type="button" disabled={busy} onClick={()=>void undo()}>되돌리기</button>}</div>,root)}
  {askOpen&&step&&createPortal(<div className="ph-ov" role="presentation" onClick={back}><form className="ph-sheet ks-ask" role="dialog" aria-modal="true" aria-label={step.ask+' 넣기'} onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();askOk();}}><i className="ph-grip"/><h3>{step.q}</h3><input autoFocus inputMode={askText?'text':'numeric'} value={ask} placeholder={askText?'색 이름 (예: 동부705)':step.s==='g'?'각도':'숫자 (mm)'} aria-label={step.q} onChange={e=>setAsk(e.target.value)}/><div className="ph-sheet-f"><button type="button" onClick={back}>취소</button><button type="submit" className="is-pri" disabled={askBad}>이걸로</button></div></form></div>,root)}
  {item&&createPortal(<div className="ph-ov" role="presentation" onClick={()=>!busy&&back()}><div className="ph-sheet ks-sheet" role="dialog" aria-modal="true" aria-label="수량 넣기" onClick={e=>e.stopPropagation()}>
   <div className="ks-hi">{item.t.pic&&<Pic k={item.t.pic}/>}<div><b>{item.t.title}</b><span>{item.t.sub}</span><small>{[item.f.name,item.f.spec,item.f.code].filter(Boolean).join(' · ')}</small></div></div>
   <div className="ks-nw">{item.f.on_hand>=0&&<><span>지금 <strong>{num(item.f.on_hand)}</strong></span>＋</>}<b>{num(n)}{item.t.per?'개':''}</b>{item.t.per&&<span>({num(qty)} M)</span>}{item.f.on_hand>=0&&<>＝<span><strong>{num(item.f.on_hand+qty)}</strong> {item.f.unit}</span></>}{item.f.on_hand<0&&<span>{item.f.unit}</span>}</div>
   <div className="ks-ad">{[1,5,10,50].map(x=><button type="button" key={x} onClick={()=>setN(p=>Math.min(9999,p+x))}>+{x}</button>)}</div>
   <div className="ks-np">{['1','2','3','4','5','6','7','8','9','지움','0','←'].map(k=><button type="button" key={k} aria-label={k==='←'?'한 글자 지우기':k} onClick={()=>setN(p=>k==='지움'?0:k==='←'?Math.floor(p/10):Math.min(9999,p*10+Number(k)))}>{k}</button>)}</div>
   <div className="ks-ws" role="group" aria-label="왜 생겼나요">{WHY.map((w,i)=><button type="button" key={w} className={why===i?'is-on':''} aria-pressed={why===i} onClick={()=>setWhy(i)}>{w}</button>)}</div>
   {err&&<p className="ks-e" role="alert">{err}</p>}<button type="button" className="ks-go" disabled={!n||busy} onClick={()=>void save()}>{busy?'넣는 중…':n?`${num(n)}개 재고에 넣기`:'수량을 누르세요'}</button></div></div>,root)}
 </section>;
}
