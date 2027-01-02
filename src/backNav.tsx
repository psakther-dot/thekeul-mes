import React,{useEffect,useRef,useState,useSyncExternalStore} from 'react';

// 통합 뒤로가기: 화면마다 "열린 상세/창"을 등록하면, 화면 아래 뒤로 버튼이 가장 최근에 열린 것부터 닫는다.
// 등록된 것이 없으면 fallback(이전 메뉴로 이동)을 실행한다.
type Entry={id:number;close:()=>void};
let stack:Entry[]=[];
let nextId=1;
const listeners=new Set<()=>void>();
const emit=()=>listeners.forEach(fn=>fn());
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn)}};
const size=()=>stack.length;

/** active 동안 close를 뒤로가기 대상으로 등록한다. */
export function useBackLayer(active:boolean,close:()=>void){
 const ref=useRef(close);
 ref.current=close;
 useEffect(()=>{
  if(!active)return;
  const id=nextId++;
  stack=[...stack,{id,close:()=>ref.current()}];
  emit();
  return()=>{stack=stack.filter(e=>e.id!==id);emit()};
 },[active]);
}

/** 열린 상세/창을 모두 닫는다 (같은 메뉴를 다시 눌렀을 때 목록으로 복귀). */
export function closeAllLayers(){
 for(const e of [...stack].reverse())e.close();
}

// 폰 제목줄의 ‹ 단추(phone.tsx)가 쓰는 것: 지금 뒤로 갈 곳이 있는지, 뒤로 가기
let goBackNow:(()=>void)|null=null,hasFallback=false;
export const useCanGoBack=(tabs=false)=>useSyncExternalStore(subscribe,()=>stack.length>0||(tabs&&hasFallback));
export const goBack=()=>goBackNow?.();

const ROOM=20;
const isHandheld=()=>window.matchMedia('(max-width:650px)').matches||window.matchMedia('(hover:none) and (pointer:coarse)').matches;

export function BackButton({fallback}:{fallback?:(()=>void)|null}){
 const depth=useSyncExternalStore(subscribe,size);
 const back=()=>{
  const top=stack[stack.length-1];
  if(top)top.close();else if(fallback)fallback();else return false;
  return true;
 };
 const[bye,setBye]=useState(false);
 // 폰·태블릿·브라우저의 뒤로가기(버튼·밀기)를 누르면 MES 밖으로 나가지 않고 화면 안의 뒤로가기로 처리.
 // 크롬·삼성 인터넷은 화면을 만지지 않은 채 쌓은 뒤로가기 기록을 건너뛰어 앱이 닫힌다(뒤로가기를 연달아 누를 때).
 // 그래서 화면을 만졌을 때 기록을 여러 칸(ROOM) 미리 쌓아 두고, 뒤로가기 때는 쌓지 않고 한 칸씩 쓴다.
 const backRef=useRef(back);
 backRef.current=back;
 useEffect(()=>{goBackNow=()=>backRef.current();return()=>{goBackNow=null;};},[]);useEffect(()=>{hasFallback=!!fallback;emit();},[!!fallback]);
 useEffect(()=>{
  const read=()=>{const n=history.state?.mesBackGuard;return typeof n==='number'?n:0;};
  let at=read(),jumping=false,timer=0;
  const fill=(to:number)=>{try{while(at<to){history.pushState({mesBackGuard:at+1},'');at++;}}catch{/* 너무 자주 쌓으면 막는 브라우저: 다음에 만질 때 다시 */}};
  const touched=()=>{if(jumping)return;if(timer){clearTimeout(timer);timer=0;setBye(false);}fill(ROOM);};
  const onPop=()=>{
   const was=at;at=read();
   if(jumping){jumping=false;return;}
   if(at>=was||backRef.current()||!isHandheld())return;
   // 더 돌아갈 곳이 없음: 맨 앞 칸으로 가 두어 한 번 더 누르면 닫히게 하고, 안 누르면 제자리로
   const n=at;setBye(true);if(n){jumping=true;history.go(-n);}
   clearTimeout(timer);timer=window.setTimeout(()=>{timer=0;setBye(false);if(n&&at===0){jumping=true;history.go(n);}},2500);
  };
  fill(Math.max(1,at));
  window.addEventListener('popstate',onPop);window.addEventListener('click',touched,true);window.addEventListener('keydown',touched,true);
  return()=>{clearTimeout(timer);window.removeEventListener('popstate',onPop);window.removeEventListener('click',touched,true);window.removeEventListener('keydown',touched,true);};
 },[]);
 const toast=bye&&<div className="mes-back-bye" role="status">한 번 더 누르면 앱이 닫힙니다</div>;
 if(!depth&&!fallback)return toast||null;
 return <>{toast}<div className="mes-back-bar"><button type="button" className="mes-back-btn" onClick={back} aria-label="뒤로가기" title="뒤로가기">← 뒤로</button></div></>;
}
