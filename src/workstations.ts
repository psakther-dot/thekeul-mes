import type {SupabaseClient} from '@supabase/supabase-js';
import type {FieldActors} from './FieldWorkOrder';

// 내 작업장(로그인 계정이 연결된 사용 중 작업장)과 사용 중 작업자 목록(생산공정 개선 4단계)
// DB: supabase/migrations/20261213160000_workstations.sql. 표가 없거나 읽기 실패면 빈 목록 → 현장 화면은 예전처럼 동작
export async function loadMyWorkstations(db:SupabaseClient,userId:string):Promise<FieldActors>{
 const empty={workstations:[],workers:[]};
 const [u,w,p,k,wk]=await Promise.all([
  db.from('mes_workstation_users').select('workstation_id').eq('user_id',userId),
  db.from('mes_workstations').select('id,name').eq('active',true).order('sort_order').order('name'),
  db.from('mes_workstation_processes').select('workstation_id,process_code'),
  db.from('mes_workers').select('id,name').eq('active',true).order('sort_order').order('name'),
  db.from('mes_workstation_workers').select('workstation_id,worker_id')]);
 if(u.error||w.error||p.error||k.error||wk.error)return empty;
 const mine=new Set((u.data??[]).map(x=>x.workstation_id as string));
 const workstations=(w.data??[]).filter(x=>mine.has(x.id)).map(x=>({id:x.id as string,name:x.name as string,
  processes:(p.data??[]).filter(y=>y.workstation_id===x.id).map(y=>y.process_code as string),
  workers:(wk.data??[]).filter(y=>y.workstation_id===x.id).map(y=>y.worker_id as string)}));
 return {workstations,workers:(k.data??[]).map(x=>({id:x.id as string,name:x.name as string}))};
}
