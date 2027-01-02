import React,{useEffect,useRef,useSyncExternalStore} from 'react';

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

export function BackButton({fallback}:{fallback?:(()=>void)|null}){
 const depth=useSyncExternalStore(subscribe,size);
 const back=()=>{
  const top=stack[stack.length-1];
  if(top)top.close();else fallback?.();
 };
 // 브라우저/태블릿 뒤로가기(버튼·밀기)를 누르면 MES 밖으로 나가지 않고 화면 안의 뒤로가기로 처리
 const backRef=useRef(back);
 backRef.current=back;
 useEffect(()=>{goBackNow=()=>backRef.current();return()=>{goBackNow=null;};},[]);useEffect(()=>{hasFallback=!!fallback;emit();},[!!fallback]);
 useEffect(()=>{
  history.pushState({mesBackGuard:true},'');
  const onPop=()=>{history.pushState({mesBackGuard:true},'');backRef.current();};
  window.addEventListener('popstate',onPop);
  return()=>window.removeEventListener('popstate',onPop);
 },[]);
 if(!depth&&!fallback)return null;
 return <div className="mes-back-bar"><button type="button" className="mes-back-btn" onClick={back} aria-label="뒤로가기" title="뒤로가기">← 뒤로</button></div>;
}
