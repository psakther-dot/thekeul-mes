// MES 알림·업무요청 공용(2027-01-02, 시안 docs/mockup/mes-alarm.html C). DB: 20270102150000_alarm_tasks.sql
import type {SupabaseClient} from '@supabase/supabase-js';
export type Notice={id:string;kind:'dispatch'|'work'|'edit'|'cancel'|'restore'|'done'|'purchase'|'task_done'|'shipped'|'system';title:string;body:string;order_id:string|null;at:string;read:boolean;by:string};
export type Task={id:string;body:string;due:string|null;urgent?:boolean;order_id:string|null;order_no:string;customer:string;to:string;dept:boolean;by:string;mine:boolean;at:string;seen_at:string|null;seen_by:string|null;done_at:string|null;done_by:string|null;cancelled_at:string|null};
/** 알림에서 갈 곳: 알림 종류 + 발주서 */
export type AlarmTarget={kind:Notice['kind']|'task'|'tasks'|'order';order_id:string|null};
export type TaskOrder={id:string;order_no:string;customer:string};
const NEW='mes-task-new',CHANGED='mes-alarm-changed';
/** 어느 화면에서든 업무요청 창 열기(창은 AlarmBell.tsx가 띄운다) */
export const openTaskDialog=(order?:TaskOrder)=>window.dispatchEvent(new CustomEvent(NEW,{detail:order||null}));
export const alarmChanged=()=>window.dispatchEvent(new Event(CHANGED));
export function onAlarm(name:'new'|'changed',fn:(o:TaskOrder|null)=>void){const k=name==='new'?NEW:CHANGED,h=(e:Event)=>fn((e as CustomEvent).detail||null);window.addEventListener(k,h);return()=>window.removeEventListener(k,h);}
export const setTask=async(db:SupabaseClient,id:string,action:'seen'|'done'|'undo'|'cancel')=>{const {error}=await db.rpc('set_mes_task',{p_id:id,p_action:action});return error?error.message:'';};
const p2=(n:number)=>String(n).padStart(2,'0');
export const ymd=(d:Date)=>`${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`;
export const plusDays=(n:number)=>{const d=new Date();d.setDate(d.getDate()+n);return ymd(d);};
export function dueText(due:string|null){if(!due)return '기한 없음';const t=ymd(new Date());return due===t?'오늘까지':due===plusDays(1)?'내일까지':`${Number(due.slice(5,7))}/${Number(due.slice(8))} (${'일월화수목금토'[new Date(due+'T00:00:00').getDay()]})까지`;}
export const isLate=(t:Task)=>!!t.due&&!t.done_at&&!t.cancelled_at&&t.due<ymd(new Date());
export function ago(iso:string){const m=Math.floor((Date.now()-Date.parse(iso))/60000);if(m<1)return '방금';if(m<60)return m+'분 전';if(m<1440)return Math.floor(m/60)+'시간 전';const d=new Date(iso);return `${d.getMonth()+1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;}
