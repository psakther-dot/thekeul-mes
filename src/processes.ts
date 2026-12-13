import {useSyncExternalStore} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

// 공정 마스터(DB mes_processes, 2026-12-13 생산공정 개선 1단계).
// 화면마다 공정 6개를 직접 적던 것을 이 목록 하나로 모은다. DB에 표가 아직 없으면(마이그레이션 전) 기존 6개로 동작한다.
export type Process={code:string;name:string;parent_code:string|null;kind:'internal'|'outsource';sort_order:number;active:boolean};

const fallback:Process[]=[
 {code:'cut',name:'절단',parent_code:null,kind:'internal',sort_order:10,active:true},
 {code:'bend',name:'절곡',parent_code:null,kind:'internal',sort_order:20,active:true},
 {code:'weld',name:'용접',parent_code:null,kind:'internal',sort_order:30,active:true},
 {code:'plate',name:'도금',parent_code:null,kind:'outsource',sort_order:40,active:true},
 {code:'paint',name:'도장',parent_code:null,kind:'outsource',sort_order:50,active:true},
 {code:'form',name:'포밍',parent_code:null,kind:'internal',sort_order:60,active:true},
];

let current:Process[]=fallback;
const listeners=new Set<()=>void>();
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn)}};

export async function loadProcesses(db:SupabaseClient){
 const {data,error}=await db.from('mes_processes').select('code,name,parent_code,kind,sort_order,active').order('sort_order').order('code');
 if(error||!data?.length)return; // 표가 없거나 읽기 실패: 기존 6개 유지
 current=data as Process[];
 listeners.forEach(fn=>fn());
}

/** 전체 공정(비활성 포함, 표시 순서). 기존 데이터 표시·검사용 */
export const getProcesses=()=>current;
export const useProcesses=()=>useSyncExternalStore(subscribe,()=>current);
/** 공정 코드 → 이름(비활성 포함) */
export const processNames=(list:Process[])=>Object.fromEntries(list.map(p=>[p.code,p.name])) as Record<string,string>;
/** 상위 단계에서 고르는 공정: 사용 중이고 하위공정이 아닌 것(절단처럼 하위공정이 있으면 누른 뒤 하위공정을 고른다) */
export const choosableProcesses=(list:Process[])=>list.filter(p=>p.active&&!p.parent_code);
/** 사용 중인 하위공정(예: 절단 → 샤링·레이저·NCT) */
export const childProcesses=(list:Process[],code:string)=>list.filter(p=>p.active&&p.parent_code===code);
/** 하위공정이 있는 상위공정 코드(예: cut). 이 코드만 지정되면 '하위공정 미지정' — 작업지시 전에 하위공정을 골라야 한다 */
export const groupCodes=(list:Process[])=>new Set(list.filter(p=>p.parent_code&&p.active).map(p=>p.parent_code as string));
/** 실적을 쌓는 공정으로 바로 고를 수 있는 것: 사용 중이고, 사용 중인 하위공정이 없는 것(샤링·절곡·조립 등) */
export const leafProcesses=(list:Process[])=>{const g=groupCodes(list);return list.filter(p=>p.active&&!g.has(p.code));};
/** 공정 코드를 표시 순서대로 정렬 */
export const sortByProcess=(list:Process[],codes:string[])=>list.map(p=>p.code).filter(c=>codes.includes(c));
/** 품목 공정 순서에 공정 하나를 끼워 넣는다: 사용자가 바꾼 순서는 유지하고, 새 공정은 표시 순서상 알맞은 자리에 */
export function insertStage(list:Process[],stages:string[],code:string){
 if(stages.includes(code))return stages;
 const rank=(c:string)=>{const i=list.findIndex(p=>p.code===c);return i<0?1e9:i;};
 const at=stages.findIndex(s=>rank(s)>rank(code));
 return at<0?[...stages,code]:[...stages.slice(0,at),code,...stages.slice(at)];
}
