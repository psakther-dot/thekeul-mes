import React,{useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
type RequestRow={id:string;project_name:string;status:string;ecount_code:string|null;created_at:string};
const labels:Record<string,string>={pending:'등록 대기',processing:'등록 중',success:'등록 완료',failed:'등록 실패',unknown:'확인 필요',cancelled:'취소'};
export default function ProjectRequestPanel({db}:{db:SupabaseClient|null}){
 const [rows,setRows]=useState<RequestRow[]>([]),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 async function refresh(){if(!db||busy)return;setBusy(true);setNotice('조회 중');try{const {data,error}=await db.rpc('list_mes_project_requests');if(error)throw error;setRows(data??[]);setNotice('최근 최대 200건');}catch(e:any){setRows([]);setNotice('조회 실패: '+(e?.message??'연결 오류'));}finally{setBusy(false);}}
 return <section><p>실제 ERP 자동 등록: OFF (운영 활성화 차단)</p><button type="button" disabled={!db||busy} onClick={()=>void refresh()}>등록 요청 조회</button><p role="status">{notice}</p><div style={{overflowX:'auto'}}><table><thead><tr><th>요청일시</th><th>프로젝트명</th><th>상태</th><th>코드</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{new Date(r.created_at).toLocaleString('ko-KR')}</td><td>{r.project_name}</td><td>{labels[r.status]??r.status}</td><td>{r.ecount_code??'—'}</td></tr>)}</tbody></table></div></section>;
}
