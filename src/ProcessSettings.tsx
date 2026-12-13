import React,{useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import './processSettings.css';
import {loadProcesses,type Process} from './processes';

// 관리자 설정: 공정 마스터·작업장(담당공정·처리 계정·기본 작업자)·작업자 (생산공정 개선 3단계)
// DB: supabase/migrations/20261213140000_process_master.sql, 20261213160000_workstations.sql — 수정은 관리자만(RLS)
// 실적이 있는 공정·작업장·작업자는 지울 수 없다 → '사용' 체크를 끈다(비활성).

type Ws={id:string;name:string;sort_order:number;active:boolean};
type Worker={id:string;name:string;sort_order:number;active:boolean;user_id:string|null};
type Account={user_id:string;display_name:string;role:string};
type Link={workstation_id:string;[k:string]:string};
const roleName:Record<string,string>={admin:'관리자',production:'생산관리',sales:'영업',worker:'작업자'};

export default function ProcessSettings({db}:{db:SupabaseClient}){
 const [view,setView]=useState<'process'|'ws'|'worker'>('ws');
 const [procs,setProcs]=useState<Process[]>([]);
 const [edits,setEdits]=useState<Record<string,Partial<Process>>>({});
 const [wss,setWss]=useState<Ws[]>([]);
 const [workers,setWorkers]=useState<Worker[]>([]);
 const [accounts,setAccounts]=useState<Account[]>([]);
 const [wsProc,setWsProc]=useState<Link[]>([]);
 const [wsUser,setWsUser]=useState<Link[]>([]);
 const [wsWorker,setWsWorker]=useState<Link[]>([]);
 const [msg,setMsg]=useState('');
 const [busy,setBusy]=useState(false);
 const [newProc,setNewProc]=useState({code:'',name:'',parent_code:'',kind:'internal'});
 const [newWs,setNewWs]=useState('');
 const [newWorker,setNewWorker]=useState('');

 async function load(){
  const [p,w,k,a,lp,lu,lw]=await Promise.all([
   db.from('mes_processes').select('code,name,parent_code,kind,sort_order,active').order('sort_order').order('code'),
   db.from('mes_workstations').select('id,name,sort_order,active').order('sort_order').order('name'),
   db.from('mes_workers').select('id,name,sort_order,active,user_id').order('sort_order').order('name'),
   db.from('profiles').select('user_id,display_name,role').order('display_name'),
   db.from('mes_workstation_processes').select('workstation_id,process_code'),
   db.from('mes_workstation_users').select('workstation_id,user_id'),
   db.from('mes_workstation_workers').select('workstation_id,worker_id')]);
  const err=[p,w,k,a,lp,lu,lw].find(x=>x.error)?.error;
  if(err){setMsg('불러오지 못했습니다: '+err.message);return;}
  setProcs(p.data as Process[]);setEdits({});setWss(w.data as Ws[]);setWorkers(k.data as Worker[]);setAccounts(a.data as Account[]);
  setWsProc(lp.data as Link[]);setWsUser(lu.data as Link[]);setWsWorker(lw.data as Link[]);
 }
 useEffect(()=>{void load();},[]);

 // 쓰기 공통: 실패하면 이유를 보여 주고 다시 불러온다
 async function run(label:string,fn:()=>PromiseLike<{error:{message:string;code?:string}|null}>){
  if(busy)return;setBusy(true);setMsg('');
  try{const {error}=await fn();
   if(error)setMsg(label+' 실패: '+(error.code==='23503'?'실적·작업지시에 쓰인 항목이라 지울 수 없습니다. 사용 체크를 꺼서 비활성으로 바꾸세요.':error.code==='23505'?'같은 이름(코드)이 이미 있습니다.':error.message));
   else setMsg(label+' 완료');
   await load();await loadProcesses(db);
  }finally{setBusy(false);}
 }
 const stamp=async()=>({updated_at:new Date().toISOString(),updated_by:(await db.auth.getUser()).data.user?.id});

 // ── 공정 ──
 const procVal=<K extends keyof Process>(p:Process,k:K)=>(edits[p.code]?.[k]??p[k]) as Process[K];
 const editProc=(code:string,patch:Partial<Process>)=>setEdits(e=>({...e,[code]:{...e[code],...patch}}));
 const hasKids=(code:string)=>procs.some(p=>p.parent_code===code);
 async function saveProcs(){
  const changed=Object.entries(edits);if(!changed.length)return;
  if(changed.some(([,e])=>e.name!==undefined&&!e.name.trim())){setMsg('공정 이름을 비울 수 없습니다.');return;}
  const st=await stamp();
  await run('공정 저장',async()=>{for(const [code,e] of changed){const {error}=await db.from('mes_processes').update({...e,...(e.name!==undefined?{name:e.name.trim()}:{}),...st}).eq('code',code);if(error)return {error};}return {error:null};});
 }
 async function moveProc(i:number,dir:number){
  const a=procs[i],b=procs[i+dir];if(!a||!b)return;const st=await stamp();
  // 순서 번호를 맞바꾼다(같은 번호면 10 단위로 다시 매김)
  const sa=a.sort_order===b.sort_order?(i+dir)*10:b.sort_order,sb=a.sort_order===b.sort_order?i*10:a.sort_order;
  await run('순서 변경',async()=>{const r1=await db.from('mes_processes').update({sort_order:sa,...st}).eq('code',a.code);if(r1.error)return r1;return await db.from('mes_processes').update({sort_order:sb,...st}).eq('code',b.code);});
 }
 async function addProc(){
  const code=newProc.code.trim().toLowerCase(),name=newProc.name.trim();
  if(!/^[a-z][a-z0-9_]{1,29}$/.test(code)){setMsg('공정 코드는 영문 소문자로 시작하는 2~30자(영문·숫자·_)입니다. 예: punch');return;}
  if(!name){setMsg('공정 이름을 입력하세요.');return;}
  const parent=procs.find(p=>p.code===newProc.parent_code);
  const sort=parent?Math.max(parent.sort_order,...procs.filter(p=>p.parent_code===parent.code).map(p=>p.sort_order))+1:Math.max(0,...procs.map(p=>p.sort_order))+10;
  const st=await stamp();
  await run('공정 추가',()=>db.from('mes_processes').insert({code,name,parent_code:parent?.code??null,kind:newProc.kind,sort_order:sort,...st}));
  setNewProc({code:'',name:'',parent_code:'',kind:'internal'});
 }

 // ── 작업장 ──
 const linked=(list:Link[],ws:string,key:string,val:string)=>list.some(l=>l.workstation_id===ws&&l[key]===val);
 const toggleLink=(table:string,key:string,ws:string,val:string,on:boolean)=>run(on?'연결':'연결 해제',()=>on?db.from(table).insert({workstation_id:ws,[key]:val}):db.from(table).delete().eq('workstation_id',ws).eq(key,val));
 async function saveWs(w:Ws,patch:Partial<Ws>){const st=await stamp();await run('작업장 저장',()=>db.from('mes_workstations').update({...patch,...st}).eq('id',w.id));}
 async function addWs(){const name=newWs.trim();if(!name)return;const st=await stamp();await run('작업장 추가',()=>db.from('mes_workstations').insert({name,sort_order:(wss.length+1)*10,...st}));setNewWs('');}
 const delWs=(w:Ws)=>{if(window.confirm(`작업장 "${w.name}"을(를) 삭제할까요?\n실적이 있으면 지워지지 않습니다(그때는 사용 체크를 끄세요).`))void run('작업장 삭제',()=>db.from('mes_workstations').delete().eq('id',w.id));};
 const workProcs=procs.filter(p=>!hasKids(p.code)||wsProc.some(l=>l.process_code===p.code)); // 실적을 쌓는 공정(절단처럼 하위공정이 있는 묶음은 빼되, 이미 연결된 것은 보여 줌)

 // ── 작업자 ──
 async function saveWorker(k:Worker,patch:Partial<Worker>){const st=await stamp();await run('작업자 저장',()=>db.from('mes_workers').update({...patch,...st}).eq('id',k.id));}
 async function addWorker(){const name=newWorker.trim();if(!name)return;const st=await stamp();await run('작업자 추가',()=>db.from('mes_workers').insert({name,sort_order:(workers.length+1)*10,...st}));setNewWorker('');}
 const delWorker=(k:Worker)=>{if(window.confirm(`작업자 "${k.name}"을(를) 삭제할까요?\n실적이 있으면 지워지지 않습니다(그때는 사용 체크를 끄세요).`))void run('작업자 삭제',()=>db.from('mes_workers').delete().eq('id',k.id));};
 const accLabel=(a:Account)=>(a.display_name||'이름 없음')+' ('+(roleName[a.role]||a.role)+')';

 return <section className="ps" aria-label="공정·작업장 설정">
  <div className="row"><h2>공정·작업장 설정</h2><button type="button" className="secondary" disabled={busy} onClick={()=>void load()}>새로고침</button></div>
  <p className="hint">공정은 실적 단위(샤링·절곡 등), 작업장은 현장 태블릿 단위입니다. 작업장에 담당공정과 처리할 계정·작업자를 연결하면, 그 계정은 담당공정의 실적을 처리할 수 있습니다. 조회는 전 직원이 가능합니다.</p>
  <div className="ps-tabs" role="group" aria-label="설정 종류">{([['ws','작업장'],['worker','작업자'],['process','공정']] as const).map(([k,l])=><button type="button" key={k} className={view===k?'':'secondary'} aria-pressed={view===k} onClick={()=>{setView(k);setMsg('');}}>{l}</button>)}</div>
  <p role="status" className="ps-msg">{msg}</p>

  {view==='ws'&&<>
   <div className="ps-add"><input aria-label="새 작업장 이름" placeholder="새 작업장 이름 (예: 절곡 작업장)" maxLength={30} value={newWs} onChange={e=>setNewWs(e.target.value)}/><button type="button" disabled={busy||!newWs.trim()} onClick={()=>void addWs()}>작업장 추가</button></div>
   {wss.length===0&&<p className="hint">등록된 작업장이 없습니다.</p>}
   {wss.map(w=><div key={w.id} className={'ps-card'+(w.active?'':' is-off')}>
    <div className="ps-card-head">
     <input aria-label="작업장 이름" maxLength={30} defaultValue={w.name} disabled={busy} onBlur={e=>{const v=e.target.value.trim();if(v&&v!==w.name)void saveWs(w,{name:v});else e.target.value=w.name;}}/>
     <label className="ps-check"><input type="checkbox" checked={w.active} disabled={busy} onChange={e=>void saveWs(w,{active:e.target.checked})}/>사용</label>
     <button type="button" className="secondary" disabled={busy} onClick={()=>delWs(w)}>삭제</button>
    </div>
    <div className="ps-field"><b>담당공정</b><div className="ps-chips">{workProcs.map(p=>{const on=linked(wsProc,w.id,'process_code',p.code);return <label key={p.code} className={'ps-chip'+(on?' is-on':'')+(p.active?'':' is-off')}><input type="checkbox" checked={on} disabled={busy} onChange={e=>void toggleLink('mes_workstation_processes','process_code',w.id,p.code,e.target.checked)}/>{p.name}{p.kind==='outsource'?'(외주)':''}</label>;})}</div></div>
    <div className="ps-field"><b>처리 계정</b><div className="ps-chips">{accounts.map(a=>{const on=linked(wsUser,w.id,'user_id',a.user_id);return <label key={a.user_id} className={'ps-chip'+(on?' is-on':'')}><input type="checkbox" checked={on} disabled={busy} onChange={e=>void toggleLink('mes_workstation_users','user_id',w.id,a.user_id,e.target.checked)}/>{accLabel(a)}</label>;})}</div></div>
    <div className="ps-field"><b>기본 작업자</b><div className="ps-chips">{workers.length===0&&<span className="hint">작업자 탭에서 먼저 등록하세요.</span>}{workers.map(k=>{const on=linked(wsWorker,w.id,'worker_id',k.id);return <label key={k.id} className={'ps-chip'+(on?' is-on':'')+(k.active?'':' is-off')}><input type="checkbox" checked={on} disabled={busy} onChange={e=>void toggleLink('mes_workstation_workers','worker_id',w.id,k.id,e.target.checked)}/>{k.name}</label>;})}</div></div>
   </div>)}
  </>}

  {view==='worker'&&<>
   <div className="ps-add"><input aria-label="새 작업자 이름" placeholder="새 작업자 이름" maxLength={30} value={newWorker} onChange={e=>setNewWorker(e.target.value)}/><button type="button" disabled={busy||!newWorker.trim()} onClick={()=>void addWorker()}>작업자 추가</button></div>
   <p className="hint">작업자는 실적을 실제로 처리한 사람입니다. 로그인 계정이 없어도 등록할 수 있고, 작업장 태블릿에서 이름을 골라 처리합니다. 대신 작업하는 경우 다른 작업장 작업자도 고를 수 있습니다.</p>
   <table className="ps-table"><thead><tr><th>이름</th><th>연결 계정(선택)</th><th>작업장</th><th>사용</th><th/></tr></thead><tbody>
    {workers.map(k=><tr key={k.id} className={k.active?'':'is-off'}>
     <td><input aria-label="작업자 이름" maxLength={30} defaultValue={k.name} disabled={busy} onBlur={e=>{const v=e.target.value.trim();if(v&&v!==k.name)void saveWorker(k,{name:v});else e.target.value=k.name;}}/></td>
     <td><select aria-label="연결 계정" value={k.user_id||''} disabled={busy} onChange={e=>void saveWorker(k,{user_id:e.target.value||null})}><option value="">없음</option>{accounts.map(a=><option key={a.user_id} value={a.user_id}>{accLabel(a)}</option>)}</select></td>
     <td>{wss.filter(w=>linked(wsWorker,w.id,'worker_id',k.id)).map(w=>w.name).join(', ')||'—'}</td>
     <td><input type="checkbox" aria-label="사용" checked={k.active} disabled={busy} onChange={e=>void saveWorker(k,{active:e.target.checked})}/></td>
     <td><button type="button" className="secondary" disabled={busy} onClick={()=>delWorker(k)}>삭제</button></td>
    </tr>)}
    {workers.length===0&&<tr><td colSpan={5} className="hint">등록된 작업자가 없습니다.</td></tr>}
   </tbody></table>
  </>}

  {view==='process'&&<>
   <p className="hint">이름·상위공정·구분·사용을 고친 뒤 "변경 저장"을 누르세요. 순서 ▲▼는 바로 저장됩니다. 공정 코드는 바꿀 수 없습니다. 쓰지 않는 공정은 사용 체크를 끄면 새로 고르는 목록에서 빠집니다(기존 데이터는 그대로).</p>
   <table className="ps-table"><thead><tr><th>순서</th><th>코드</th><th>이름</th><th>상위공정</th><th>구분</th><th>사용</th></tr></thead><tbody>
    {procs.map((p,i)=><tr key={p.code} className={(procVal(p,'active')?'':'is-off')+(edits[p.code]?' is-edited':'')}>
     <td className="ps-order"><button type="button" className="secondary" aria-label={p.name+' 위로'} disabled={busy||i===0} onClick={()=>void moveProc(i,-1)}>▲</button><button type="button" className="secondary" aria-label={p.name+' 아래로'} disabled={busy||i===procs.length-1} onClick={()=>void moveProc(i,1)}>▼</button></td>
     <td><code>{p.code}</code></td>
     <td><input aria-label={p.code+' 이름'} maxLength={30} value={procVal(p,'name')} disabled={busy} onChange={e=>editProc(p.code,{name:e.target.value})}/></td>
     <td><select aria-label={p.code+' 상위공정'} value={procVal(p,'parent_code')||''} disabled={busy||hasKids(p.code)} title={hasKids(p.code)?'하위공정이 있는 공정입니다':''} onChange={e=>editProc(p.code,{parent_code:e.target.value||null})}><option value="">없음</option>{procs.filter(x=>x.code!==p.code&&!x.parent_code).map(x=><option key={x.code} value={x.code}>{x.name}</option>)}</select></td>
     <td><select aria-label={p.code+' 구분'} value={procVal(p,'kind')} disabled={busy} onChange={e=>editProc(p.code,{kind:e.target.value as Process['kind']})}><option value="internal">사내</option><option value="outsource">외주</option></select></td>
     <td><input type="checkbox" aria-label={p.code+' 사용'} checked={procVal(p,'active')} disabled={busy} onChange={e=>editProc(p.code,{active:e.target.checked})}/></td>
    </tr>)}
   </tbody></table>
   <div className="ps-actions"><button type="button" disabled={busy||!Object.keys(edits).length} onClick={()=>void saveProcs()}>변경 저장 {Object.keys(edits).length||''}</button><button type="button" className="secondary" disabled={busy||!Object.keys(edits).length} onClick={()=>setEdits({})}>취소</button></div>
   <div className="ps-add ps-add-proc"><b>공정 추가</b>
    <input aria-label="새 공정 코드" placeholder="코드(영문, 예: punch)" maxLength={30} value={newProc.code} onChange={e=>setNewProc(n=>({...n,code:e.target.value}))}/>
    <input aria-label="새 공정 이름" placeholder="이름(예: 펀칭)" maxLength={30} value={newProc.name} onChange={e=>setNewProc(n=>({...n,name:e.target.value}))}/>
    <select aria-label="새 공정 상위공정" value={newProc.parent_code} onChange={e=>setNewProc(n=>({...n,parent_code:e.target.value}))}><option value="">상위공정 없음</option>{procs.filter(x=>!x.parent_code).map(x=><option key={x.code} value={x.code}>{x.name} 아래</option>)}</select>
    <select aria-label="새 공정 구분" value={newProc.kind} onChange={e=>setNewProc(n=>({...n,kind:e.target.value}))}><option value="internal">사내</option><option value="outsource">외주</option></select>
    <button type="button" disabled={busy||!newProc.code.trim()||!newProc.name.trim()} onClick={()=>void addProc()}>공정 추가</button>
   </div>
  </>}
 </section>;
}
