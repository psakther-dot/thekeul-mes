// 사용자계정 관리(2026-12-27, 시안 docs/mockup/user-accounts.html A). 더보기 메뉴, 관리자만.
// 직원 계정 만들기, 권한 알약 켜고 끄기, 비밀번호 새로 정하기, 사용 중지. 모든 저장은 DB 함수가 관리자인지 다시 확인한다.
import React,{useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {ALL_PERMS,DEPTS,PERM_GROUPS,loginName,permName,type Perm} from './perms';
import {Pop} from './DispatchDialogs';
import {useBackLayer} from './backNav';
import './userAccounts.css';

type Account={user_id:string;name:string;role:string;dept:string|null;active:boolean;login:string;custom:boolean;last_sign_in_at:string|null;created_at:string;perms:string[]};
type Change={id:string;kind:string;detail:{field?:string;from?:string|null;to?:string|null;perm?:string;on?:boolean}[];at:string;by:string|null};
const ROLE:Record<string,string>={admin:'관리자',sales:'영업(예전)',production:'생산관리(예전)',worker:'작업자(예전)'};
const KIND:Record<string,string>={create:'계정 만듦',password:'비밀번호 새로 정함',stop:'사용 중지',start:'다시 사용'};
const p2=(n:number)=>String(n).padStart(2,'0');
const when=(iso?:string|null)=>{if(!iso)return '';const t=new Date(iso);return `${p2(t.getMonth()+1)}-${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())}`;};
const dbErr=(m:string)=>/function|relation|does not exist|schema cache/i.test(m)?'계정 관리 DB가 아직 적용되지 않았습니다.':m;
const same=(a:Set<string>,b:string[])=>a.size===b.length&&b.every(x=>a.has(x));
const deptOf=(a:Account)=>a.role==='admin'?'관리자':a.dept||ROLE[a.role]||'부서 없음';

function PermPanel({value,onChange,dept,onDept,locked}:{value:Set<string>;onChange:(s:Set<string>)=>void;dept:string;onDept:(d:string)=>void;locked?:boolean}){
 // 다른 권한을 켜면 그 메뉴의 "보기"도 같이 켜고, "보기"를 끄면 그 메뉴 권한을 모두 끈다
 function toggle(g:(typeof PERM_GROUPS)[number],p:Perm){const s=new Set(value);
  if(s.has(p)){s.delete(p);if(p===g.view)g.items.forEach(i=>s.delete(i[0]));}else{s.add(p);if(g.view)s.add(g.view);}onChange(s);}
 return <>{!locked&&<div className="ua-pre"><b>부서 기본값</b>{Object.keys(DEPTS).map(d=><button key={d} type="button" className={dept===d&&same(value,DEPTS[d])?'on':''} aria-pressed={dept===d&&same(value,DEPTS[d])} title={d+' 기본 권한으로 한 번에 맞춥니다'} onClick={()=>{onDept(d);onChange(new Set(DEPTS[d]));}}>{d}</button>)}</div>}
  <div>{PERM_GROUPS.map(g=><div className="ua-g" key={g.name}><b>{g.name}{g.sub&&<small>{g.sub}</small>}</b><div>{g.items.map(([p,t,h])=>{const on=value.has(p);return <button key={p} type="button" role="switch" aria-checked={on} aria-label={permName(p)} title={h||undefined} disabled={locked} className={'ua-t'+(on?' on':'')+(p==='admin.delete'?' red':'')} onClick={()=>toggle(g,p)}><i aria-hidden="true"/>{t}</button>;})}</div></div>)}</div></>;
}

function NewDialog({db,onClose,onDone}:{db:SupabaseClient;onClose:()=>void;onDone:(m:string)=>void}){
 const[name,setName]=useState('');const[login,setLogin]=useState('');const[pw,setPw]=useState('');const[show,setShow]=useState(false);const[dept,setDept]=useState('영업부');const[perms,setPerms]=useState<Set<string>>(new Set(DEPTS['영업부']));const[busy,setBusy]=useState(false);const[err,setErr]=useState('');
 async function save(){setErr('');setBusy(true);const {error}=await db.rpc('create_mes_account',{p_login:login,p_password:pw,p_name:name,p_dept:dept,p_perms:[...perms]});setBusy(false);if(error)setErr(dbErr(error.message));else onDone(`${name.trim()} 계정을 만들었습니다. 로그인 아이디: ${login.trim().toLowerCase()}`);}
 return <Pop title="새 계정 만들기" wide busy={busy} onClose={onClose} foot={<><span className="sk-fill"/><button type="button" className="sk-btn" disabled={busy} onClick={onClose}>취소</button><button type="button" className="sk-btn pri" disabled={busy||!name.trim()||login.trim().length<2||pw.length<8} onClick={()=>void save()}>{busy?'만드는 중…':'계정 만들기'}</button></>}>
  {err&&<p className="sk-warn" role="alert">{err}</p>}
  <div className="ua-f"><label>이름·직책<input value={name} maxLength={40} placeholder="예) 홍길동 부장" onChange={e=>setName(e.target.value)}/></label>
   <label>부서<select value={dept} onChange={e=>{setDept(e.target.value);setPerms(new Set(DEPTS[e.target.value]));}}>{Object.keys(DEPTS).map(d=><option key={d}>{d}</option>)}</select></label>
   <label>로그인 아이디<input value={login} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="영어 소문자·숫자 (예: sales1)" onChange={e=>setLogin(e.target.value)}/></label>
   <label>처음 비밀번호<span className="ua-pw"><input type={show?'text':'password'} value={pw} autoComplete="new-password" placeholder="8자 이상" onChange={e=>setPw(e.target.value)}/><button type="button" className="sk-btn" onClick={()=>setShow(v=>!v)}>{show?'숨기기':'보기'}</button></span></label></div>
  <PermPanel value={perms} onChange={setPerms} dept={dept} onDept={setDept}/>
 </Pop>;
}

function EditDialog({db,a,onClose,onDone,onStop}:{db:SupabaseClient;a:Account;onClose:()=>void;onDone:(m:string)=>void;onStop:()=>void}){
 const admin=a.role==='admin';
 const[name,setName]=useState(a.name);const[dept,setDept]=useState(a.dept||'');const[perms,setPerms]=useState<Set<string>>(new Set(a.perms));
 const[pwOpen,setPwOpen]=useState(false);const[pw,setPw]=useState('');const[show,setShow]=useState(false);const[busy,setBusy]=useState(false);const[err,setErr]=useState('');const[note,setNote]=useState('');const[log,setLog]=useState<Change[]|null>(null);const[logKey,setLogKey]=useState(0);
 useEffect(()=>{let live=true;void db.rpc('list_mes_account_changes',{p_user:a.user_id}).then(({data})=>{if(live)setLog((data as Change[])||[]);});return()=>{live=false;};},[db,a.user_id,logKey]);
 const dirty=name.trim()!==a.name||(!admin&&(dept!==(a.dept||'')||!same(perms,a.perms)));
 const close=()=>{if(!dirty||window.confirm('저장하지 않은 변경이 있습니다. 닫을까요?'))onClose();};
 async function save(){setErr('');setBusy(true);const {error}=await db.rpc('save_mes_account',{p_user:a.user_id,p_name:name,p_dept:dept,p_perms:[...perms]});setBusy(false);if(error)setErr(dbErr(error.message));else onDone(`${name.trim()} 계정을 저장했습니다. 그 직원 화면은 새로고침하면 바뀝니다(저장 막기는 바로 적용).`);}
 async function savePw(){setErr('');setBusy(true);const {error}=await db.rpc('set_mes_account_password',{p_user:a.user_id,p_password:pw});setBusy(false);if(error)setErr(dbErr(error.message));else{setPw('');setPwOpen(false);setNote('비밀번호를 새로 정했습니다. 직원에게 알려 주세요.');setLogKey(k=>k+1);}}
 const text=(c:Change)=>c.kind==='edit'?c.detail.map(d=>d.perm?`${permName(d.perm)} ${d.on?'켬':'끔'}`:`${d.field} ${d.from||'없음'} → ${d.to||'없음'}`).join(', '):KIND[c.kind]||c.kind;
 return <Pop title={a.name||loginName(a.login)} sub={<>{loginName(a.login)} · {deptOf(a)} <span className={'ua-st'+(a.active?'':' off')}>{a.active?'사용중':'사용 중지'}</span></>} wide busy={busy} onClose={close} foot={<>
   <button type="button" className="sk-btn" disabled={busy} onClick={()=>setPwOpen(v=>!v)}>비밀번호 새로 정하기</button>{!admin&&<button type="button" className={'sk-btn'+(a.active?' ua-red':'')} disabled={busy} onClick={onStop}>{a.active?'사용 중지':'다시 사용'}</button>}<span className="sk-fill"/>
   <button type="button" className="sk-btn" disabled={busy} onClick={close}>닫기</button><button type="button" className="sk-btn pri" disabled={busy||!dirty||!name.trim()} onClick={()=>void save()}>{busy?'저장 중…':'저장'}</button></>}>
  {err&&<p className="sk-warn" role="alert">{err}</p>}{note&&<p className="sk-msg" role="status">{note}</p>}
  {pwOpen&&<div className="ua-f"><label>새 비밀번호<span className="ua-pw"><input type={show?'text':'password'} value={pw} autoComplete="new-password" placeholder="8자 이상" onChange={e=>setPw(e.target.value)}/><button type="button" className="sk-btn" onClick={()=>setShow(v=>!v)}>{show?'숨기기':'보기'}</button><button type="button" className="sk-btn pri" disabled={busy||pw.length<8} onClick={()=>void savePw()}>바꾸기</button></span></label><p className="sk-sub">바꾸면 그 직원의 지금 접속은 끊기고, 새 비밀번호로 다시 로그인해야 합니다.</p></div>}
  <div className="ua-f"><label>이름·직책<input value={name} maxLength={40} onChange={e=>setName(e.target.value)}/></label>{!admin&&<label>부서<select value={dept} onChange={e=>setDept(e.target.value)}>{!DEPTS[dept]&&<option value={dept}>{dept||'부서 없음'}</option>}{Object.keys(DEPTS).map(d=><option key={d}>{d}</option>)}</select></label>}</div>
  {admin?<p className="sk-msg">관리자는 모든 권한이 켜져 있고 끌 수 없습니다. 아무도 못 들어가는 일을 막기 위해서입니다.</p>:!a.custom&&<p className="sk-msg">예전 직책({(ROLE[a.role]||a.role).replace('(예전)','')})으로 쓰는 계정입니다. 저장하면 아래에서 켠 권한만 쓰는 계정으로 바뀝니다.</p>}
  <PermPanel value={perms} onChange={setPerms} dept={dept} onDept={setDept} locked={admin}/>
  <details><summary className="ua-h">바뀐 기록 {log?log.length+'건':''}</summary>{log&&(log.length?<ul className="ua-log">{log.map(c=><li key={c.id}><span>{when(c.at)}</span><span>{text(c)}</span><small>{c.by||''}</small></li>)}</ul>:<p className="sk-sub">아직 바뀐 기록이 없습니다.</p>)}</details>
 </Pop>;
}

export default function UserAccounts({db,onView}:{db:SupabaseClient;onView?:()=>void}){
 const[rows,setRows]=useState<Account[]>([]);const[loading,setLoading]=useState(true);const[msg,setMsg]=useState('');const[q,setQ]=useState({name:'',login:''});const[view,setView]=useState('all');const[sel,setSel]=useState<Set<string>>(new Set());const[open,setOpen]=useState<string|null>(null);const[adding,setAdding]=useState(false);const[busy,setBusy]=useState(false);
 async function load(){setLoading(true);const {data,error}=await db.rpc('list_mes_accounts');setLoading(false);if(error)setMsg('계정을 불러오지 못했습니다: '+dbErr(error.message));else setRows((data as Account[])||[]);}
 useEffect(()=>{void load();},[db]);// eslint-disable-line react-hooks/exhaustive-deps
 useBackLayer(!!open||adding,()=>{setOpen(null);setAdding(false);});
 const depts=useMemo(()=>[...new Set(rows.map(deptOf))],[rows]);
 const found=rows.filter(a=>a.name.toLowerCase().includes(q.name.trim().toLowerCase())&&loginName(a.login).toLowerCase().includes(q.login.trim().toLowerCase()));
 const pass=(a:Account,v:string)=>v==='all'||(v==='off'?!a.active:deptOf(a)===v);
 const list=found.filter(a=>pass(a,view));const can=(a:Account)=>a.role!=='admin';
 const picked=list.filter(a=>sel.has(a.user_id)&&can(a)),pOn=picked.filter(a=>a.active),pOff=picked.filter(a=>!a.active),choosable=list.filter(can);
 async function setActive(l:Account[],on:boolean){
  if(busy||!l.length)return;if(!window.confirm(on?`${l.map(a=>a.name).join(', ')} 계정을 다시 쓸 수 있게 할까요?`:`${l.map(a=>a.name).join(', ')} 계정을 사용 중지할까요?\n\n- 바로 접속이 끊기고 로그인할 수 없습니다.\n- 그 직원이 한 기록은 그대로 남고, 언제든 다시 켤 수 있습니다.`))return;
  setBusy(true);const {data,error}=await db.rpc('set_mes_accounts_active',{p_users:l.map(a=>a.user_id),p_active:on});setBusy(false);
  if(error)setMsg('바꾸지 못했습니다: '+dbErr(error.message));else{setMsg(`${data}명을 ${on?'다시 사용으로 바꿨습니다':'사용 중지했습니다'}.`);setSel(new Set());setOpen(null);void load();}
 }
 const done=(m:string)=>{setOpen(null);setAdding(false);setMsg(m);void load();};const cur=rows.find(a=>a.user_id===open);
 return <section className="order-lookup mes-lookup-section sk pr-lookup ua">
  <div className="row"><h2>사용자계정 관리</h2><span className="pr-title-acts">{onView&&<button type="button" className="secondary" onClick={onView}>계정별 화면 보기</button>}<button type="button" className="secondary" onClick={()=>setAdding(true)}>+ 새 계정</button><button type="button" className="secondary" onClick={()=>void load()}>새로고침</button></span></div>
  <p className="hint">직원 계정을 만들고 권한을 켜고 끕니다. 줄을 누르면 권한 창이 열리고, 번호 칸은 선택입니다. 관리자만 볼 수 있습니다.</p>
  {msg&&<p className="sk-msg" role="status">{msg}</p>}
  <div className="mes-lookup-tools mes-lookup-multifilter">{([['name','이름 검색'],['login','로그인 아이디 검색']] as const).map(([k,ph])=><input key={k} value={q[k]} placeholder={ph} aria-label={ph} onChange={e=>{const v=e.target.value;setQ(p=>({...p,[k]:v}));}}/>)}<span>전체 {rows.length}명</span></div>
  <div className="shipment-toolbar">
   <div className="shipment-subtabs" role="group" aria-label="부서">{[['all','전체'],...depts.map(d=>[d,d]),['off','사용 중지']].map(([k,t])=><button key={k} type="button" className={'shipment-status-pill'+(view===k?' active':'')} aria-pressed={view===k} onClick={()=>setView(k)}>{t} <span className="shipment-pill-count">{found.filter(a=>pass(a,k)).length}</span></button>)}</div>
   <div className="shipment-bulk"><label><input type="checkbox" checked={choosable.length>0&&choosable.every(a=>sel.has(a.user_id))} disabled={!choosable.length} onChange={e=>setSel(e.target.checked?new Set(choosable.map(a=>a.user_id)):new Set())}/> 전체 선택 ({picked.length}/{choosable.length})</label>
    <button type="button" className="shipment-status-pill shipment-bulk-pill mes-admin-delete" disabled={busy||!pOn.length} onClick={()=>void setActive(pOn,false)}>선택 {pOn.length}명 사용 중지</button>{pOff.length>0&&<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={busy} onClick={()=>void setActive(pOff,true)}>선택 {pOff.length}명 다시 사용</button>}</div>
  </div>
  <div className="mes-lookup-result">조회 결과 <strong>{list.length}</strong>명 <span>· 만든 순</span></div>
  <div className="mes-lookup-scroll"><table className="mes-lookup-table ua-table" aria-label="사용자계정 목록"><colgroup>{Array.from({length:7},(_,i)=><col key={i}/>)}</colgroup>
   <thead><tr><th className="mes-lookup-col-check">선택</th><th>이름</th><th>로그인 아이디</th><th>부서</th><th>켜진 권한</th><th>마지막 로그인</th><th>상태</th></tr></thead>
   <tbody>{!list.length?<tr><td colSpan={7} className="mes-lookup-empty">{loading?'불러오는 중…':'조건에 맞는 계정이 없습니다.'}</td></tr>:list.map((a,i)=>{const on=can(a)&&sel.has(a.user_id);return <tr key={a.user_id} className={'mes-lookup-row'+(on?' is-selected':'')} title="권한 보기" onClick={()=>setOpen(a.user_id)}>
    <td className="mes-lookup-select-cell" onClick={e=>e.stopPropagation()}><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} disabled={!can(a)} aria-label={`${i+1}번 계정 선택`} onClick={()=>setSel(p=>{const s=new Set(p);on?s.delete(a.user_id):s.add(a.user_id);return s;})}>{i+1}</button></td>
    <td><b>{a.name}</b></td><td title={a.login}>{loginName(a.login)}</td><td>{deptOf(a)}</td>
    <td>{can(a)?<>{a.perms.length} / {ALL_PERMS.length}<span className="ua-bar"><i style={{width:a.perms.length/ALL_PERMS.length*100+'%'}}/></span></>:'전부'}</td>
    <td>{when(a.last_sign_in_at)||'아직 없음'}</td><td><span className={'ua-st'+(a.role==='admin'?' adm':a.active?'':' off')}>{a.role==='admin'?'관리자':a.active?'사용중':'사용 중지'}</span></td></tr>;})}</tbody></table></div>
  {adding&&<NewDialog db={db} onClose={()=>setAdding(false)} onDone={done}/>}
  {cur&&<EditDialog key={cur.user_id} db={db} a={cur} onClose={()=>setOpen(null)} onDone={done} onStop={()=>void setActive([cur],!cur.active)}/>}
 </section>;
}
