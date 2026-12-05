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

export function BackButton({fallback}:{fallback?:(()=>void)|null}){
 const depth=useSyncExternalStore(subscribe,size);
 if(!depth&&!fallback)return null;
 const back=()=>{
  const top=stack[stack.length-1];
  if(top)top.close();else fallback?.();
 };
 return <div className="mes-back-bar"><button type="button" className="mes-back-btn" onClick={back} aria-label="뒤로가기" title="뒤로가기">← 뒤로</button></div>;
}
