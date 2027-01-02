import React,{useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import type {SupabaseClient} from '@supabase/supabase-js';
import {useBackLayer} from './backNav';
import {getPush,onPushSettings,pushBlock,pushOff,pushOn,syncPush,type PushInfo} from './push';

// 알림 받기 설정(시안 docs/mockup/pwa-app.html 5: 기본 A 내용까지, B 제목만으로 바꿀 수 있음). 기기마다 켜고, 종류는 사람마다 정한다
const KIND:Record<string,[string,string]>={work:['새 작업지시',''],urgent:['긴급 생산 요청','업무요청을 긴급으로 보낸 것'],edit:['발주서 변경·취소',''],done:['생산 완료','출고요청을 올리면 되는 발주서'],dispatch:['출고요청',''],shipped:['출하 완료',''],purchase:['구매요청',''],task:['업무요청','받은 것, 내가 보낸 것의 완료'],system:['시스템 장애','관리자만']};
const Sw=({on,name,sub,off,flip}:{on:boolean;name:string;sub?:string;off?:boolean;flip:()=>void})=><button type="button" role="switch" aria-checked={on} className={'pu-sw'+(on?' is-on':'')} disabled={off} onClick={flip}><span>{name}{sub&&<small>{sub}</small>}</span><i aria-hidden="true"/></button>;
export default function PushSettings({db,userId}:{db:SupabaseClient;userId:string}){
 const[open,setOpen]=useState(false),[info,setInfo]=useState<PushInfo|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[note,setNote]=useState('');
 const close=()=>setOpen(false);useBackLayer(open,close);
 useEffect(()=>{void syncPush(db,userId).catch(()=>{/* 다음에 열 때 다시 */});},[db,userId]);
 useEffect(()=>onPushSettings(()=>{setOpen(true);setErr('');setNote('');setInfo(null);void getPush(db).then(setInfo,e=>setErr((e as Error).message));}),[db]);
 useEffect(()=>{if(!open)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[open]);
 if(!open)return null;
 const run=async(f:()=>Promise<void>,ok='')=>{setBusy(true);setErr('');setNote('');try{await f();setInfo(await getPush(db));setNote(ok);}catch(e){setErr((e as Error).message);}setBusy(false);};
 const set=(off:string[],brief:boolean)=>{const old=info!;setErr('');setNote('');setInfo({...old,off,brief});void db.rpc('save_mes_push_setting',{p_off:off,p_brief:brief}).then(({error})=>{if(error){setInfo(old);setErr('설정을 저장하지 못했습니다: '+error.message);}});};
 const why=pushBlock(),on=!!info?.on;
 return createPortal(<div className="sk sk-ov al-ov" role="presentation" onClick={close}><div className="sk-pop is-form pu" role="dialog" aria-modal="true" aria-label="알림 받기" onClick={e=>e.stopPropagation()}>
  <div className="sk-pop-h"><h3>알림 받기</h3><span>MES를 꺼 두어도 옵니다</span></div>
  <div className="sk-pop-b">{err&&<p className="al-err" role="alert">{err}</p>}{note&&<p className="pu-ok" role="status">{note}</p>}
   {!info?!err&&<p className="al-none">불러오는 중…</p>:<>
    {why?<p className="pu-why">{why}</p>:<><Sw on={on} name="이 기기로 받기" sub={on?'켜짐':'눌러서 켜고, 물어보면 [허용]을 누르세요'} off={busy} flip={()=>void run(()=>on?pushOff(db):pushOn(db,userId,info.key),on?'이 기기에는 알림이 오지 않습니다.':'켰습니다. 아래에서 시험 알림을 보내 보세요.')}/>
     {on&&<button type="button" className="sk-btn pu-test" disabled={busy} onClick={()=>void run(async()=>{const s=await (await navigator.serviceWorker.getRegistrations()).reduce<Promise<PushSubscription|null>>(async(p,r)=>await p||r.pushManager.getSubscription(),Promise.resolve(null));const {error}=await db.rpc('test_mes_push',{p_endpoint:s?.endpoint||''});if(error)throw new Error(error.message);},'보냈습니다. 몇 초 안에 알림이 오면 됩니다.')}>시험 알림 보내기</button>}</>}
    <h4>받을 알림</h4><div className="pu-list">{info.kinds.map(k=><Sw key={k} on={!info.off.includes(k)} name={KIND[k]?.[0]||k} sub={KIND[k]?.[1]} off={busy} flip={()=>set(info.off.includes(k)?info.off.filter(x=>x!==k):[...info.off,k],info.brief)}/>)}</div>
    <h4>잠금화면에 보이는 것</h4><div className="al-pills">{([[false,'내용까지'],[true,'제목만']] as const).map(([v,t])=><button type="button" key={t} className={'al-btn'+(info.brief===v?' is-on':'')} aria-pressed={info.brief===v} onClick={()=>set(info.off,v)}>{t}</button>)}</div>
    <small className="pu-hint">{info.brief?'거래처와 발주번호가 안 보이고 "눌러서 확인하세요"라고만 나옵니다.':'발주번호와 거래처가 보입니다. 금액은 나오지 않습니다.'} 종류와 보이는 방식은 내 모든 기기에 같이 적용됩니다.</small></>}</div>
  <div className="sk-pop-f"><span className="sk-fill"/><button type="button" className="sk-btn pri" onClick={close}>닫기</button></div>
 </div></div>,document.querySelector('.mes-app-root')||document.body);
}
