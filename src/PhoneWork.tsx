// 폰 작업지시서 상세(2027-01-02 시안 phone-ui 4A + 품목을 누르면 한 품목 크게 B). 처리는 FieldWorkOrder의 것을 그대로 쓴다.
import React,{useEffect,useState} from 'react';
import {ChevronLeft,Printer} from 'lucide-react';
import {useBackLayer} from './backNav';
import {CallMap,ProgressBar,phoneNo} from './phone';

type L={id:string;line_no:number;item_name:string;spec:string;thickness:string;treatment:string;order_qty:number;order_unit:string;item_note?:string};
type O={order_no:string;customer:string;project:string;due_date:string|null;special_note?:string;order_remark?:string;customer_contact?:string;our_contact?:string;freight_terms?:string;site_address?:string};
type Props<T extends L>={order:O;items:T[];isSkip:(l:T)=>boolean;isDone:(l:T)=>boolean;byOf:(l:T)=>{name:string;at:string}|undefined;extra:(l:T)=>React.ReactNode;note:(l:T)=>string;canWrite:boolean;busy:boolean;status:string;
 mark:(ids:string[],on:boolean,label:string)=>Promise<boolean>;onClose:()=>void;onAsk:()=>void;onPrint?:()=>void};
const num=(n:number)=>Number(n).toLocaleString();

export default function PhoneWork<T extends L>({order,items,isSkip,isDone,byOf,extra,note,canWrite,busy,status,mark,onClose,onAsk,onPrint}:Props<T>){
 const[view,setView]=useState<'todo'|'all'|'done'>('all'),[one,setOne]=useState(''),[undo,setUndo]=useState<{ids:string[];text:string}|null>(null);
 useBackLayer(!!one,()=>setOne(''));
 useEffect(()=>{if(!undo)return;const t=setTimeout(()=>setUndo(null),7000);return()=>clearTimeout(t);},[undo]);
 const real=items.filter(l=>!isSkip(l)),left=real.filter(l=>!isDone(l)),done=real.length-left.length;
 const shown=view==='todo'?left:view==='done'?real.filter(isDone):items;
 const dd=order.due_date?Math.round((new Date(order.due_date+'T00:00:00').getTime()-new Date(new Date().toDateString()).getTime())/86400000):null;
 const due=dd===null?<span className="ph-tag">납기 미정</span>:!left.length?<span className="ph-tag is-ok">모두 완료</span>:<span className={'ph-tag'+(dd<0?' is-late':dd<=3?' is-soon':' is-ok')}>{dd<0?`${-dd}일 지남`:dd===0?'오늘 납기':`${dd}일 남음`}</span>;
 const finish=async(l:T)=>{if(await mark([l.id],true,'완료 체크'))setUndo({ids:[l.id],text:`${l.line_no}번 완료했습니다`});};
 const back=async(ids:string[])=>{setUndo(null);await mark(ids,false,'완료 취소');};
 const all=async()=>{if(!window.confirm(`남은 품목 ${left.length}개를 모두 완료로 체크할까요?`))return;const ids=left.map(l=>l.id);if(await mark(ids,true,'완료 체크'))setUndo({ids,text:`${ids.length}품목을 완료했습니다`});};
 const specOf=(l:T)=>[l.thickness,l.spec].filter(Boolean).join(' · ');
 const by=(l:T)=>{const r=byOf(l);return r?`${r.name} ${new Date(r.at).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'})}`:'';};
 const cur=items.find(l=>l.id===one),at=cur?items.indexOf(cur):-1;
 const head=(t:string,sub:string,close:()=>void,right?:React.ReactNode)=><div className="ph-wh"><button type="button" className="ph-head-btn" aria-label="뒤로" onClick={close}><ChevronLeft size={27}/></button><div><b>{t}</b><small>{sub}</small></div>{right}</div>;
 const toast=undo&&canWrite&&<div className="ph-undo" role="status"><span>{undo.text}</span><button type="button" disabled={busy} onClick={()=>void back(undo.ids)}>되돌리기</button></div>,bad=/못|실패/.test(status||'')&&<div className="ph-undo is-bad" role="alert"><span>{status}</span></div>;
 if(cur){const fin=isDone(cur),skip=isSkip(cur);return <div className="ph-work" role="dialog" aria-modal="true" aria-label={cur.line_no+'번 품목 크게 보기'}>{head(order.customer||'거래처 미등록',`${at+1} / ${items.length} 품목`,()=>setOne(''))}
  <div className="ph-wb ph-one"><small>{cur.line_no}번</small><h2>{cur.item_name}</h2><p>{specOf(cur)}</p><strong>{num(cur.order_qty)}<small>{cur.order_unit}</small></strong><div>{extra(cur)}</div>{(cur.treatment||note(cur))&&<p className="ph-wn">{[cur.treatment,note(cur)].filter(Boolean).join(' · ')}</p>}
   {fin?<p className="ph-oneok">✓ 완료 {by(cur)}</p>:null}</div>{bad||toast}
  {/* 완료하면 다음 미완료 품목으로 넘어간다 */}<div className="ph-wf is-one"><button type="button" disabled={at<=0} onClick={()=>setOne(items[at-1].id)}>이전</button>
   {skip?<span className="ph-note">완료 체크가 필요 없는 줄</span>:!canWrite?<span className="ph-note">{fin?'완료':'미완료'} · 보기 전용</span>:fin?<button type="button" className="is-mid" disabled={busy} onClick={()=>void back([cur.id])}>되돌리기</button>
   :<button type="button" className="is-grn is-mid" disabled={busy} aria-label={cur.line_no+'번 완료 체크'} onClick={()=>void finish(cur)}>{busy?'저장 중…':'완료하기'}</button>}
   <button type="button" disabled={at>=items.length-1} onClick={()=>setOne(items[at+1].id)}>다음</button></div></div>;}
 return <div className="ph-work" role="dialog" aria-modal="true" aria-label={order.order_no+' 작업지시서 상세'}>{head(order.customer||'거래처 미등록',order.order_no,onClose,onPrint&&<button type="button" className="ph-head-btn" aria-label="인쇄" onClick={onPrint}><Printer size={20}/></button>)}
  <div className="ph-wb">
   <section className="ph-box"><div className="ph-l"><span className="ph-g">{order.project||'프로젝트 미등록'}</span>{due}</div><ProgressBar done={done} total={real.length}/></section>
   {order.special_note&&<section className="ph-box is-note"><b>특이사항</b><p>{order.special_note}</p></section>}
   <details className="ph-box"><summary>주소 · 담당자 · 비고</summary><dl><dt>납기</dt><dd>{order.due_date||'미정'}</dd>{([['주소',order.site_address],['거래처 담당',order.customer_contact],['당사 담당',order.our_contact],['운임',order.freight_terms],['비고',order.order_remark]] as [string,string|undefined][]).filter(x=>x[1]).map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl><div className="ph-acts"><CallMap tel={phoneNo(order.site_address,order.customer_contact)} address={order.site_address}/></div></details>
   {status&&!bad&&<p className="ph-note" role="status">{status}</p>}
   <div className="ph-pills" role="group" aria-label="품목 상태">{([['all','전체',items.length],['todo','미완료',left.length],['done','완료',done]] as const).map(([k,t,n])=><button type="button" key={k} className={view===k?'is-on':''} aria-pressed={view===k} onClick={()=>setView(k)}>{t} {n}</button>)}</div>
   {shown.map(l=>{const fin=isDone(l),skip=isSkip(l);return <article key={l.id} className={'ph-box ph-item'+(fin?' is-done':'')} onClick={()=>setOne(l.id)}><div className="ph-l"><button type="button" className="ph-iname" aria-label={l.line_no+'번 크게 보기'}><i>{l.line_no}</i>{l.item_name}</button><b className="ph-q">{num(l.order_qty)} <small>{l.order_unit}</small></b></div>
     <div className="ph-l"><div className="ph-g"><p>{specOf(l)}</p>{(l.treatment||note(l))&&<p className="ph-wn">{[l.treatment,note(l)].filter(Boolean).join(' · ')}</p>}{extra(l)}</div>
     {skip?null:fin?<span className="ph-okby"><span className="ph-ck is-on">✓ 완료</span><small>{by(l)}</small></span>:canWrite?<button type="button" className="ph-ck" disabled={busy} aria-label={l.line_no+'번 완료 체크'} onClick={e=>{e.stopPropagation();void finish(l);}}>완료하기</button>:<small>미완료</small>}</div></article>;})}
   {!shown.length&&<p className="ph-note">{view==='todo'?'남은 품목이 없습니다.':'완료한 품목이 없습니다.'}</p>}
  </div>{bad||toast}
  <div className="ph-wf"><button type="button" onClick={onAsk}>업무요청</button>{canWrite&&<button type="button" className="is-grn is-wide" disabled={busy||!left.length} onClick={()=>void all()}>{left.length?`남은 ${left.length}개 모두 완료`:'모두 완료했습니다'}</button>}</div></div>;
}
