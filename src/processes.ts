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
/** 새로 지정할 때 고를 수 있는 공정: 사용 중이고 하위공정이 아닌 것(하위공정 선택은 2단계에서 추가) */
export const choosableProcesses=(list:Process[])=>list.filter(p=>p.active&&!p.parent_code);
/** 공정 코드를 표시 순서대로 정렬 */
export const sortByProcess=(list:Process[],codes:string[])=>list.map(p=>p.code).filter(c=>codes.includes(c));
