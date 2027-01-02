import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Bell} from 'lucide-react';
import {useBackLayer} from './backNav';
import {ago,alarmChanged,dueText,isLate,onAlarm,plusDays,setTask,type AlarmTarget,type Notice,type Task,type TaskOrder} from './alarm';
import {openPushSettings} from './push';
import './alarm.css';

// 화면 위 종 + 오른쪽 아래에 뜨는 알림 + 업무요청 보내기 창(2027-01-02 사용자 선택 시안 C, docs/mockup/mes-alarm.html)
// 15초마다 새 알림을 확인한다. 자동 알림은 8초 뒤 사라지고(종에 남음), 업무요청은 [확인]이나 [완료]를 누를 때까지 남는다.
const ICON:Record<Notice['kind'],string>={dispatch:'🚚',work:'🏭',edit:'✏️',cancel:'🚫',restore:'↩️',done:'✅',purchase:'🛒',task_done:'👍',shipped:'📦',system:'⚠️'};
const POLL=15000,SHOW=8000;
type Inbox={notices:Notice[];tasks:Task[]};
type Props={db:SupabaseClient;canGo:(t:AlarmTarget)=>boolean;go:(t:AlarmTarget)=>void;onCount:(n:number)=>void};

export default function Alarm({db,canGo,go,onCount}:Props){
 const[box,setBox]=useState<Inbox|null>(null);const[open,setOpen]=useState(false);const[pick,setPick]=useState<'all'|'task'|'auto'>('all');
 const[fresh,setFresh]=useState<string[]>([]);const[ask,setAsk]=useState<{order:TaskOrder|null}|null>(null);const[busy,setBusy]=useState('');const[err,setErr]=useState('');
 const known=useRef<Set<string>|null>(null);const wrap=useRef<HTMLDivElement>(null);const count=useRef(onCount);count.current=onCount;const req=useRef(0);
 const load=async()=>{const n=++req.current;const {data,error}=await db.rpc('get_mes_inbox');if(n!==req.current||error||!data||!Array.isArray((data as Inbox).notices)||!Array.isArray((data as Inbox).tasks))return;
  const d=data as Inbox;
  // 처음 열 때 쌓여 있던 자동 알림은 종에만 두고, 그 뒤에 새로 온 것만 띄운다
  if(known.current){const add=d.notices.filter(x=>!x.read&&!known.current!.has(x.id)).map(x=>x.id);if(add.length){setFresh(f=>[...add,...f]);setTimeout(()=>setFresh(f=>f.filter(i=>!add.includes(i))),SHOW);}}
  known.current=new Set(d.notices.map(x=>x.id));setBox(d);count.current(d.tasks.length);};
 const ref=useRef(load);ref.current=load;
 useEffect(()=>{const f=()=>void ref.current();f();const t=setInterval(f,POLL),off=onAlarm('changed',f);window.addEventListener('focus',f);return()=>{req.current++;clearInterval(t);off();window.removeEventListener('focus',f);};},[db]);
 useEffect(()=>onAlarm('new',o=>{setOpen(false);setAsk({order:o});}),[]);
 useEffect(()=>{if(!open)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);},m=(e:MouseEvent)=>{if(!wrap.current?.contains(e.target as Node))setOpen(false);};window.addEventListener('keydown',k);document.addEventListener('mousedown',m);return()=>{window.removeEventListener('keydown',k);document.removeEventListener('mousedown',m);};},[open]);
 useBackLayer(open,()=>setOpen(false));
 const read=async(ids:string[]|null)=>{setFresh(f=>ids?f.filter(i=>!ids.includes(i)):[]);setBox(b=>b&&{...b,notices:b.notices.map(n=>!ids||ids.includes(n.id)?{...n,read:true}:n)});await db.rpc('read_mes_notices',{p_ids:ids});void ref.current();};
 const act=async(t:Task,a:'seen'|'done')=>{setBusy(t.id);setErr(await setTask(db,t.id,a));setBusy('');alarmChanged();};
 const openNotice=(n:Notice)=>{setOpen(false);void read([n.id]);go({kind:n.kind,order_id:n.order_id});};
 const openTask=(t:Task)=>{setOpen(false);if(!t.seen_at)void act(t,'seen');go({kind:'task',order_id:t.order_id});};
 if(!box)return ask?<TaskDialog db={db} order={ask.order} onClose={()=>setAsk(null)}/>:null;
 const unread=box.notices.filter(n=>!n.read).length,n=unread+box.tasks.length;
 const pops=box.notices.filter(x=>fresh.includes(x.id)&&!x.read),asks=box.tasks.filter(t=>!t.seen_at&&!t.mine);
 const taskBtns=(t:Task)=><>{!t.seen_at&&<button type="button" className="al-btn" disabled={busy===t.id} onClick={()=>void act(t,'seen')}>확인</button>}<button type="button" className="al-btn is-done" disabled={busy===t.id} onClick={()=>void act(t,'done')}>완료</button></>;
 const root=document.querySelector('.mes-app-root')||document.body;
 return <div className="al" ref={wrap}>
  <button type="button" className="al-bell" aria-label={n?`알림 ${n}건`:'알림'} aria-expanded={open} title="알림" onClick={()=>{setOpen(v=>!v);setErr('');}}><Bell size={18} strokeWidth={2}/>{n>0&&<i>{n>99?'99+':n}</i>}</button>
  {open&&<div className="al-drop" role="dialog" aria-label="알림"><div className="al-h"><b>알림</b>{([['all','전체'],['task','업무요청'],['auto','자동']] as const).map(([k,t])=><button type="button" key={k} className={'al-btn'+(pick===k?' is-on':'')} aria-pressed={pick===k} onClick={()=>setPick(k)}>{t}</button>)}{unread>0&&<button type="button" className="al-link" onClick={()=>void read(null)}>모두 읽음</button>}</div>
   {err&&<p className="al-err">{err}</p>}
   <div className="al-list">{pick!=='auto'&&box.tasks.map(t=><div key={t.id} className="al-it is-new"><span aria-hidden="true">🙋</span><button type="button" className="al-tx" onClick={()=>openTask(t)}><b>{t.urgent&&<em className="al-urg">긴급</em>}{t.by}: {t.body}</b><small>{[t.order_no,t.customer].filter(Boolean).join(' ')}{t.order_no?' · ':''}<em className={isLate(t)?'is-late':''}>{dueText(t.due)}</em> · {ago(t.at)}</small></button><span className="al-do">{taskBtns(t)}</span></div>)}
    {pick!=='task'&&box.notices.map(x=><div key={x.id} className={'al-it'+(x.read?'':' is-new')}><span aria-hidden="true">{ICON[x.kind]}</span><button type="button" className="al-tx" onClick={()=>openNotice(x)}><b>{x.title}</b><small>{x.body}</small><small>{[x.by,ago(x.at)].filter(Boolean).join(' · ')}</small></button><span className="al-do">{!x.read&&<button type="button" className="al-btn" onClick={()=>void read([x.id])}>확인</button>}</span></div>)}
    {!(pick!=='auto'&&box.tasks.length)&&!(pick!=='task'&&box.notices.length)&&<p className="al-none">{pick==='task'?'안 끝난 업무요청이 없습니다.':'알림이 없습니다.'}</p>}</div>
   <div className="al-f"><button type="button" className="al-link" onClick={()=>{setOpen(false);go({kind:'tasks',order_id:null});}}>업무요청 메뉴</button><button type="button" className="al-link" onClick={()=>{setOpen(false);openPushSettings();}}>알림 받기 설정</button><button type="button" className="al-btn is-on" onClick={()=>{setOpen(false);setAsk({order:null});}}>+ 업무요청 보내기</button></div></div>}
  {createPortal(<div className="al-toasts" aria-live="polite">
   {pops.length>2?<div className="al-t"><small>🔔 알림</small><b>새 알림 {pops.length}건</b><small>{pops[0].title} 외</small><div><button type="button" className="al-btn is-on" onClick={()=>{setPick('auto');setFresh([]);setOpen(true);}}>보기</button><button type="button" className="al-btn" onClick={()=>void read(pops.map(x=>x.id))}>모두 확인</button></div></div>
    :pops.map(x=><div key={x.id} className="al-t"><small>{ICON[x.kind]} {x.by||'자동 알림'}</small><b>{x.title}</b><small>{x.body}</small><div>{canGo({kind:x.kind,order_id:x.order_id})&&<button type="button" className="al-btn is-on" onClick={()=>openNotice(x)}>열기</button>}<button type="button" className="al-btn" onClick={()=>void read([x.id])}>확인</button></div></div>)}
   {asks.slice(0,3).map(t=><div key={t.id} className={'al-t is-req'+(t.urgent?' is-urgent':'')}><small>{t.urgent?'🔴 긴급 생산 요청':'🙋 업무요청'} · {t.by}{t.dept?` → ${t.to} 전체`:''}</small><b>{t.body}</b><small>{[t.order_no,t.customer].filter(Boolean).join(' ')}{t.order_no?' · ':''}<em className={isLate(t)?'is-late':''}>{dueText(t.due)}</em></small><div>{t.order_id&&canGo({kind:'task',order_id:t.order_id})&&<button type="button" className="al-btn is-on" onClick={()=>openTask(t)}>발주서 열기</button>}{taskBtns(t)}</div></div>)}
   {asks.length>3&&<button type="button" className="al-more" onClick={()=>go({kind:'tasks',order_id:null})}>업무요청 {asks.length-3}건 더 보기</button>}
  </div>,root)}
  {ask&&<TaskDialog db={db} order={ask.order} onClose={()=>setAsk(null)}/>}
 </div>;
}

const QUICK=['먼저 만들어 주세요','도면 확인 부탁합니다','수량 확인 부탁합니다'];
function TaskDialog({db,order,onClose}:{db:SupabaseClient;order:TaskOrder|null;onClose:()=>void}){
 const[who,setWho]=useState<{depts:string[];users:{id:string;name:string;dept:string}[]}|null>(null);const[users,setUsers]=useState<string[]>([]);const[depts,setDepts]=useState<string[]>([]);
 const[body,setBody]=useState('');const[urgent,setUrgent]=useState(false);const[due,setDue]=useState(plusDays(0));const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 const close=()=>{if(busy||(body.trim()&&!window.confirm('적은 내용을 보내지 않고 닫을까요?')))return;onClose();};
 const ref=useRef(close);ref.current=close;
 useEffect(()=>{let live=true;void db.rpc('list_mes_task_targets').then(({data,error})=>{if(!live)return;if(error)setErr(error.message);else setWho(data as typeof who);});return()=>{live=false;};},[db]);
 // 아래에 깔린 발주서 팝업까지 같이 닫히지 않게 Esc를 여기서 멈춘다
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();ref.current();}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[]);
 useBackLayer(true,()=>ref.current());
 const flip=(l:string[],x:string)=>l.includes(x)?l.filter(y=>y!==x):[...l,x];
 const friday=(()=>{const g=new Date().getDay();return plusDays(g<=5?5-g:0);})();
 const dues:[string,string][]=[['오늘까지',plusDays(0)],['내일까지',plusDays(1)],...(friday>plusDays(1)?[['금요일까지',friday] as [string,string]]:[]),['기한 없음','']];
 const send=async()=>{if(!users.length&&!depts.length){setErr('받는 사람을 골라 주세요.');return;}if(!body.trim()){setErr('할 일을 적어 주세요.');return;}
  setBusy(true);setErr('');const {error}=await db.rpc('create_mes_tasks',{p_users:users,p_depts:depts,p_body:body.trim(),p_due:due||null,p_order_id:order?.id||null,...(urgent?{p_urgent:true}:{})});setBusy(false);if(error){setErr('보내지 못했습니다: '+error.message);return;}alarmChanged();onClose();};
 const root=document.querySelector('.mes-app-root')||document.body;
 return createPortal(<div className="sk sk-ov al-ov" role="presentation" onClick={close}><div className="sk-pop is-form" role="dialog" aria-modal="true" aria-label="업무요청 보내기" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>업무요청 보내기</h3>{order&&<span>{order.order_no} · {order.customer||'거래처 미등록'}</span>}</div>
  <div className="sk-pop-b">{err&&<p className="al-err" role="alert">{err}</p>}
   <div><h4>받는 사람</h4>{!who?<small>불러오는 중…</small>:<>{who.depts.length>0&&<div className="al-pills">{who.depts.map(d=><button type="button" key={d} className={'al-btn'+(depts.includes(d)?' is-on':'')} aria-pressed={depts.includes(d)} title="부서에서 한 명이 완료하면 끝납니다" onClick={()=>setDepts(flip(depts,d))}>{d} 전체</button>)}</div>}
    <div className="al-pills">{who.users.map(u=><button type="button" key={u.id} className={'al-btn'+(users.includes(u.id)?' is-on':'')} aria-pressed={users.includes(u.id)} onClick={()=>setUsers(flip(users,u.id))}>{u.name||'이름 없음'}{u.dept&&<small> {u.dept}</small>}</button>)}</div>{!who.users.length&&<small>보낼 수 있는 다른 계정이 없습니다.</small>}</>}</div>
   <div><h4>할 일</h4><div className="al-pills">{QUICK.map(t=><button type="button" key={t} className="al-btn" onClick={()=>setBody(t)}>{t}</button>)}</div><textarea aria-label="할 일" rows={3} maxLength={500} value={body} onChange={e=>setBody(e.target.value)} placeholder="무엇을 해 달라고 할지 적어 주세요"/></div>
   <div><h4>급한 일인가요?</h4><div className="al-pills"><button type="button" className={'al-btn'+(urgent?'':' is-on')} aria-pressed={!urgent} onClick={()=>setUrgent(false)}>보통</button><button type="button" className={'al-btn al-hot'+(urgent?' is-on':'')} aria-pressed={urgent} onClick={()=>setUrgent(true)}>🔴 긴급 생산</button></div></div>
   <div><h4>기한</h4><div className="al-pills">{dues.map(([t,v])=><button type="button" key={t} className={'al-btn'+(due===v?' is-on':'')} aria-pressed={due===v} onClick={()=>setDue(v)}>{t}</button>)}<input type="date" aria-label="기한 날짜" value={due} min={plusDays(0)} onChange={e=>setDue(e.target.value)}/></div></div></div>
  <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={close}>닫기</button><button type="button" className="sk-btn pri" disabled={busy||!who} onClick={()=>void send()}>{busy?'보내는 중…':'보내기'}</button></div>
 </div></div>,root);
}
