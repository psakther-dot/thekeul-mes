// 관리자가 직원을 골라 그 사람 화면으로 본다(2027-01-03 사용자 요청). 진짜 로그인이 아니라 화면만 바꾼다:
// 부서·이름·권한은 고른 사람 것으로 보이고, DB에는 계속 관리자로 접속돼 있어 저장은 관리자 이름으로 남는다.
import React,{useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import type {SupabaseClient} from '@supabase/supabase-js';
import {loginName} from './perms';
import {useBackLayer} from './backNav';
import './accountView.css';

export type ViewUser={user_id:string;name:string;role:string;dept:string|null;active:boolean;login:string;perms:string[]};
const ROLE:Record<string,string>={sales:'영업(예전)',production:'생산관리(예전)',worker:'작업자(예전)'};
const ORDER=['대표','영업부','생산부','출하','구매부','경영관리부'];
const deptOf=(u:ViewUser)=>u.dept||ROLE[u.role]||'부서 없음';
const rank=(d:string)=>{const i=ORDER.indexOf(d);return i<0?99:i;};

export default function AccountView({db,current,open,setOpen,onPick}:{db:SupabaseClient;current:ViewUser|null;open:boolean;setOpen:(v:boolean)=>void;onPick:(u:ViewUser|null)=>void}){
 const[rows,setRows]=useState<ViewUser[]|null>(null),[err,setErr]=useState('');
 useBackLayer(open,()=>setOpen(false));
 useEffect(()=>{if(!open)return;let live=true;setErr('');void db.rpc('list_mes_accounts').then(({data,error})=>{if(!live)return;if(error)setErr('계정을 불러오지 못했습니다: '+error.message);else setRows(((data as ViewUser[])||[]).filter(u=>u.role!=='admin'&&u.active));});return()=>{live=false;};},[open,db]);
 useEffect(()=>{if(!open)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[open]);
 const list=[...(rows||[])].sort((a,b)=>rank(deptOf(a))-rank(deptOf(b))||deptOf(a).localeCompare(deptOf(b))||a.name.localeCompare(b.name));
 const bar=document.querySelector('.pwa-top');
 return <>{current&&bar&&createPortal(<div className="av-bar" role="status"><span><b>{current.name}</b> 화면<small>저장은 관리자 이름으로 남음</small></span><button type="button" onClick={()=>setOpen(true)}>다른 사람</button><button type="button" className="is-back" onClick={()=>onPick(null)}>관리자로</button></div>,bar)}
  {open&&createPortal(<div className="av-ov" role="presentation" onClick={()=>setOpen(false)}><div className="av-pop" role="dialog" aria-modal="true" aria-label="계정별 화면 보기" onClick={e=>e.stopPropagation()}>
   <div className="av-h"><b>계정별 화면 보기</b><button type="button" aria-label="닫기" onClick={()=>setOpen(false)}>✕</button></div>
   <p>누른 사람의 부서·권한대로 화면이 바뀝니다. 비밀번호는 필요 없습니다.</p>
   {err&&<p className="av-err" role="alert">{err}</p>}{!rows&&!err&&<p>불러오는 중…</p>}{rows&&!list.length&&<p>직원 계정이 없습니다.</p>}
   <div className="av-list">{list.map((u,i)=>{const d=deptOf(u),on=u.user_id===current?.user_id;return <React.Fragment key={u.user_id}>{(!i||deptOf(list[i-1])!==d)&&<h4>{d}</h4>}<button type="button" className={on?'is-on':''} aria-pressed={on} onClick={()=>onPick(u)}><b>{u.name}</b><small>{loginName(u.login)}</small>{on&&<em>보는 중</em>}</button></React.Fragment>;})}</div>
   {current&&<button type="button" className="av-admin" onClick={()=>onPick(null)}>관리자 화면으로 돌아가기</button>}
  </div></div>,document.body)}</>;
}
