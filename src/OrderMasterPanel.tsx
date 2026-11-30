import React,{useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
export default function OrderMasterPanel({db}:{db:SupabaseClient|null}){
 const [kind,K]=useState('project'),[code,C]=useState(''),[name,N]=useState(''),[active,A]=useState(true),[raw,R]=useState(''),[notice,S]=useState(''),[busy,B]=useState(false);
 async function save(bulk:boolean){
  if(!db||busy)return;
  B(true);
  try{
   const rows=bulk?raw.trim().split(/\r?\n/).filter(Boolean).map(line=>{
    const [c,n,a]=line.split('\t').map(v=>v.trim());
    if(!c||!n||!['Yes','No'].includes(a))throw Error('코드, 명칭, Yes/No 세 열을 확인하세요.');
    return {kind,code:c,name:n,is_active:a==='Yes'};
   }):[{kind,code:code.trim(),name:name.trim(),is_active:active}];
   if(!rows.length||rows.length>10000||rows.some(r=>!r.code||!r.name||r.code.length>50||r.name.length>500)||new Set(rows.map(r=>r.code)).size!==rows.length)throw Error('빈 값, 중복 코드 또는 입력 범위를 확인하세요.');
   if(!confirm(rows.length+'건을 등록 또는 갱신할까요?'))return;
   const {error}=await db.from('ecount_order_master').upsert(rows,{onConflict:'kind,code'});
   if(error)throw error;S(rows.length+'건 등록 및 갱신 완료');
  }catch(e:any){S('실패: '+e.message);}finally{B(false);}
 }
 return <fieldset disabled={busy}><legend>관리자 기준정보 관리</legend><select value={kind} onChange={e=>{K(e.target.value);C('');N('');R('');S('')}}><option value="project">프로젝트</option><option value="employee">담당자</option></select><div className="row"><input placeholder="코드" value={code} onChange={e=>C(e.target.value)}/><input placeholder="명칭" value={name} onChange={e=>N(e.target.value)}/><label><input type="checkbox" checked={active} onChange={e=>A(e.target.checked)}/>사용</label><button type="button" onClick={()=>void save(false)}>등록 / 갱신</button></div><p>엑셀에서 제목행을 제외하고 코드, 명칭, Yes/No 세 열을 복사하여 붙여넣으세요. 기존에 없는 행을 자동 삭제하지 않습니다.</p><textarea rows={5} value={raw} onChange={e=>R(e.target.value)}/><button type="button" onClick={()=>void save(true)}>일괄 등록 / 갱신</button><p role="status">{notice}</p></fieldset>;
}
