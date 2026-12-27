// 담당자별로 보기(2026-12-27 시안 my-orders B): 발주서 조회·작업지시서 조회가 같이 쓴다.
// 당사 담당자는 "이름 직책 전화번호"가 한 칸에 적혀 있어 이름만 비교한다(직책·전화가 달라도 같은 사람).
import React from 'react';

/** 고른 값: 전체 / 내 것 / 담당자 없음 / 'n:이름' */
export type ManagerPick='all'|'me'|'none'|`n:${string}`;
export type ManagerFilter={pick:ManagerPick;me:string;names:string[];hasNone:boolean;setPick:(v:ManagerPick)=>void};

const TITLE=/(대표이사|대표님|대표|부사장|사장|전무|상무|이사|실장|부장|차장|과장|대리|팀장|주임|사원|기사|님)+$/;
export function managerOf(text?:string|null):string{
 const first=String(text||'').trim().split(/[\s/,(·0-9]+/)[0]||'';
 // "홍길동부장"처럼 붙여 쓴 직책만 떼고, 떼면 두 글자가 안 남는 이름은 그대로 둔다
 const cut=first.replace(TITLE,'');
 return cut.length>=2?cut:first;
}
export const managerMatch=(f:ManagerFilter|undefined,contact?:string|null)=>{
 if(!f||f.pick==='all')return true;
 const n=managerOf(contact);
 return f.pick==='none'?!n:n===(f.pick==='me'?f.me:f.pick.slice(2));
};
/** 조회 결과 줄에 붙는 말: "홍길동 담당 · " */
export const managerLabel=(f?:ManagerFilter)=>!f||f.pick==='all'?'':f.pick==='none'?'담당자 없음 · ':(f.pick==='me'?f.me:f.pick.slice(2))+' 담당 · ';

/** 담당자 알약 줄. contacts = 지금 상태 탭에 있는 발주서들의 당사 담당자(건수 세기용) */
export default function ManagerPills({filter,contacts,look}:{filter:ManagerFilter;contacts:(string|null|undefined)[];look:'lookup'|'work'}){
 const {pick,me,names,hasNone,setPick}=filter;
 if(!names.length)return null;
 const counts=new Map<string,number>();
 for(const c of contacts){const n=managerOf(c);counts.set(n,(counts.get(n)||0)+1);}
 const list:[ManagerPick,string,number][]=[['all','전체',contacts.length]];
 if(me)list.push(['me','★ 내 것',counts.get(me)||0]);
 for(const n of names)if(n!==me)list.push([`n:${n}`,n,counts.get(n)||0]);
 if(hasNone)list.push(['none','담당자 없음',counts.get('')||0]);
 const work=look==='work';
 return <div className="mes-manager-row" role="group" aria-label="당사 담당자로 보기"><span className="mes-manager-label">담당자</span>
  <div className={work?'fw-state-tabs':'shipment-subtabs'}>{list.map(([v,name,n])=>{const on=pick===v;return <button key={v} type="button" aria-pressed={on} title={v==='me'?`${me} 담당 발주서`:undefined}
   className={work?(on?'':'secondary'):'shipment-status-pill'+(on?' active':'')} onClick={()=>setPick(v)}>{name} <span className={work?'fw-filter-count':'shipment-pill-count'}>{n}</span></button>;})}</div>
 </div>;
}
