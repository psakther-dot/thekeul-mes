import React,{useEffect,useState} from 'react';
import {applyUpdate,isBusyWriting,isInApp,isIos,isTouch,promptInstall,setPwa,usePwa,wasInstalled} from './pwa';
import {useBackLayer} from './backNav';
import './pwa.css';

// 설치 안내(위 한 줄)·새 버전(아래 알림)·인터넷 끊김 띠(2027-01-02 시안 pwa-app.html 2A·3A·4)
const LATER='mes-install-later',WEEK=7*86400000,OPEN='mes-install-open';
export const openInstall=()=>window.dispatchEvent(new Event(OPEN));
const hm=(t:number)=>new Date(t).toLocaleTimeString('ko-KR',{hour:'numeric',minute:'2-digit'});
export default function PwaShell(){
 const p=usePwa();const[later,setLater]=useState(()=>{try{return Date.now()-Number(localStorage.getItem(LATER)||0)<WEEK;}catch{return false;}});
 const[help,setHelp]=useState(false);const[skip,setSkip]=useState(false);const[busy,setBusy]=useState(false);const[fail,setFail]=useState(false);
 const install=async()=>{if(p.canPrompt){await promptInstall();return;}setHelp(true);};
 useBackLayer(help,()=>setHelp(false));
 const fn=React.useRef(install);fn.current=install;
 useEffect(()=>{const f=()=>void fn.current();window.addEventListener(OPEN,f);return()=>window.removeEventListener(OPEN,f);},[]);
 useEffect(()=>{if(!help)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();setHelp(false);}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[help]);
 // 작성 중인지는 화면을 눌러 바뀌므로 새 버전 알림이 떠 있는 동안만 1초마다 본다
 useEffect(()=>{if(!p.update||skip)return;const f=()=>setBusy(isBusyWriting());f();const t=setInterval(f,1000);return()=>clearInterval(t);},[p.update,skip]);
 // [나중에]는 30분만 미룬다
 useEffect(()=>{if(!skip)return;const t=setTimeout(()=>setSkip(false),1800000);return()=>clearTimeout(t);},[skip]);
 // 위 띠의 높이만큼 왼쪽 메뉴를 내려 맨 아래 단추가 잘리지 않게 한다
 const top=React.useRef<HTMLDivElement>(null);
 useEffect(()=>{const el=top.current;if(!el||typeof ResizeObserver==='undefined')return;const o=new ResizeObserver(()=>document.documentElement.style.setProperty('--pwa-top',el.offsetHeight+'px'));o.observe(el);return()=>o.disconnect();},[]);
 const hide=()=>{setLater(true);try{localStorage.setItem(LATER,String(Date.now()));}catch{/* 선택 사항 */}};
 const recheck=()=>{setPwa({unsure:false});window.dispatchEvent(new Event('mes-recheck'));};
 return <><div className="pwa-top" ref={top}>
   {p.down?<div className="pwa-off" role="alert"><b>인터넷이 끊겼습니다</b><span>지금 보이는 내용은 {hm(p.okAt)} 기준입니다. {p.blocked?'방금 누른 것은 저장하지 않았습니다.':'연결될 때까지 저장할 수 없습니다.'}</span></div>
    :p.back&&<div className="pwa-on" role="status"><b>다시 연결됐습니다</b><span>최신 내용을 다시 불러옵니다.</span></div>}
   {!p.installed&&!later&&!p.down&&(p.canPrompt||(isIos||isTouch())&&!wasInstalled())&&<div className="pwa-ins"><b>앱으로 설치하면 바로 열 수 있습니다</b><span className="pwa-do"><button type="button" onClick={()=>void install()}>설치</button><button type="button" className="w" onClick={hide}>나중에</button></span></div>}
  </div>
  <div className="pwa-bot">
   {p.unsure&&<div className="pwa-card is-err" role="alert"><b>저장됐는지 확인하지 못했습니다</b><span>{p.down?'인터넷이 연결되면 확인할 수 있습니다.':'최신 내용을 불러와서 저장됐는지 본 뒤, 안 됐으면 다시 눌러 주세요.'}</span><div className="pwa-do"><button type="button" disabled={p.down} onClick={recheck}>확인하기</button><button type="button" className="w" onClick={()=>setPwa({unsure:false})}>닫기</button></div></div>}
   {p.update&&!skip&&<div className={'pwa-card'+(busy?' is-wait':'')} role="status"><b>새 버전이 나왔습니다</b><span>{busy?'작성 중인 내용을 저장하거나 닫은 뒤 업데이트할 수 있습니다.':fail?'지금은 업데이트하지 못했습니다. 잠시 뒤 다시 눌러 주세요.':'누르면 잠깐 다시 열립니다.'}</span><div className="pwa-do"><button type="button" disabled={busy} onClick={()=>void applyUpdate().then(ok=>setFail(!ok))}>업데이트</button><button type="button" className="w" onClick={()=>setSkip(true)}>나중에</button></div></div>}
  </div>
  {/* 같은 저장이 두 번 도착해 DB가 두 번째를 막은 때: 첫 번째는 저장됐으므로 다시 누르지 못하게 앞을 막고 새로 연다 */}
  {p.saved&&<div className="pwa-ov" role="presentation"><div className="pwa-dlg" role="alertdialog" aria-modal="true" aria-label="저장은 됐습니다"><h3>저장은 됐습니다</h3><p>인터넷 연결이 잠깐 끊겨 같은 저장이 두 번 도착했고, 한 번만 저장했습니다. 화면을 새로 열어 저장된 내용을 보여 드립니다.</p><div className="pwa-do"><button type="button" autoFocus onClick={()=>location.reload()}>확인</button></div></div></div>}
  {help&&<div className="pwa-ov" role="presentation" onClick={()=>setHelp(false)}><div className="pwa-dlg" role="dialog" aria-modal="true" aria-label="앱 설치 방법" onClick={e=>e.stopPropagation()}>
   {!window.isSecureContext?<><h3>이 주소에서는 설치할 수 없습니다</h3><p>앱 설치는 <b>https</b>로 시작하는 주소에서만 됩니다. 지금은 시험용 주소라 화면만 볼 수 있습니다.</p></>
    :isInApp?<><h3>여기서는 설치할 수 없습니다</h3><p>카카오톡 같은 앱 안에서 열린 화면입니다. 오른쪽 메뉴에서 <b>다른 브라우저로 열기</b>를 누른 뒤 설치해 주세요.</p></>
    :isIos?<><h3>아이폰·아이패드는 이렇게 설치합니다</h3><ol><li>사파리의 <kbd>공유 ⬆</kbd> 누르기</li><li><kbd>홈 화면에 추가</kbd> 누르기</li><li>오른쪽 위 <kbd>추가</kbd> 누르기</li><li>홈 화면의 <b>TK MES</b>로 열고 한 번 로그인하기</li></ol></>
    :<><h3>앱 설치 방법</h3><ol><li>갤럭시(크롬·삼성 인터넷): 브라우저 메뉴에서 <kbd>앱 설치</kbd> 또는 <kbd>홈 화면에 추가</kbd></li><li>PC(크롬·엣지): 주소창 오른쪽 끝의 <kbd>설치</kbd> 그림</li></ol><p>보이지 않으면 이미 설치돼 있는지 확인해 주세요.</p></>}
   <div className="pwa-do"><button type="button" onClick={()=>setHelp(false)}>알겠습니다</button></div></div></div>}</>;
}
