import React,{useState,useEffect,useRef} from 'react';
import {useBackLayer} from './backNav';
import './salesOrder.css';
import OrderDeletionPanel, {type Deletion} from './OrderDeletionPanel';
import OrderMasterPanel from './OrderMasterPanel';
import ProjectRequestPanel from './ProjectRequestPanel';
import type {SupabaseClient} from '@supabase/supabase-js';
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
const fields=[['date','일자'],['customer','거래처'],['ourContact','거래처담당자(삼인)'],['customerContact','주문담당자(매출처)'],['purchase','발주서등록'],['warehouse','출하창고코드'],['tax','거래유형'],['number','주문NO.'],['currency','통화'],['remark','비고'],['due','납기일자'],['project','프로젝트'],['po','발주번호'],['freight','운임부담여부'],['confidential','대외비'],['address','현장주소'],['special','특이사항'],['customerCode','거래처코드']];
// 상단 입력 그룹 배치. 순서·소속 변경은 이 배열만 수정 (모든 fields 키가 한 번씩 포함되어야 함)
const fieldGroups:[string,string[]][]=[['기본 정보',['date','due','tax','currency','warehouse','number']],['거래처',['customer','customerCode','customerContact','ourContact','project']],['배송 · 기타',['address','po','purchase','freight','confidential','special','remark']]];
const cols=[['code','품목코드'],['name','품목명'],['spec','규격'],['thickness','두께'],['weight','중량'],['unit','단위'],['qty','수량'],['price','단가'],['due','납기일자'],['note','적요']];
const blank=()=>Object.fromEntries(cols.map(([k])=>[k,'']));
const initial=()=>({...Object.fromEntries(fields.map(([k])=>[k,''])),date:today(),due:today(),tax:'10',currency:'내자'});
// Exact decimal multiplication before rounding, matching Python Decimal HALF_UP.
function decimalParts(raw:string){
 const m=String(raw||'0').trim().match(/^([+]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/);
 if(!m)return null;
 const fraction=m[3]??m[4]??'', exponent=Number(m[5]??0);
 if(!Number.isSafeInteger(exponent)||Math.abs(exponent)>300)return null;
 return {n:BigInt((m[2]??'0')+fraction),scale:fraction.length-exponent};
}
function roundedProduct(a:string,b:string,extraScale=0):number{
 const x=decimalParts(a),y=decimalParts(b);if(!x||!y)return NaN;
 const n=x.n*y.n,scale=x.scale+y.scale+extraScale;
 const result=scale<=0?n*10n**BigInt(-scale):(()=>{const d=10n**BigInt(scale);return (n+d/2n)/d;})();
 const value=Number(result);return Number.isSafeInteger(value)?value:NaN;
}
const amount=(r:Record<string,string>)=>roundedProduct(r.qty,r.price);
// http 주소(태블릿 내부망 접속)에서는 crypto.randomUUID가 없어 화면이 멈추므로 대체 생성기를 쓴다.
function newOrderId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return [...b].map((x,i)=>([4,6,8,10].includes(i)?'-':'')+x.toString(16).padStart(2,'0')).join('')}
type Customer={cust_cd:string;cust_name:string};
type Product={code:string;name:string;spec:string;unit:string};
export default function SalesOrderPage({db,role,onPrepareWork}:{db:SupabaseClient|null;role:string;onPrepareWork?:(header:Record<string,string>,lines:Record<string,string>[])=>void}){
 const [target,T]=useState<number|null>(null),[query,Q]=useState(''),[matches,M]=useState<Product[]>([]),[notice,N]=useState('품목코드를 입력하세요.'),[busy,B]=useState(false);
 useEffect(()=>{
  let active=true; const controller=new AbortController();
  M([]); B(false);
  const term=query.trim();
  if(target===null)return;
  if(!db){N('DB 연결 설정을 확인하세요.');return;}
  if(!term){N('품목코드를 입력하세요.');return;}
  B(true); N('검색 중…');
  const timer=setTimeout(async()=>{
   try{
    const {data,error}=await db.rpc('search_ecount_products',{search_term:term}).abortSignal(controller.signal);
    if(!active)return;
    if(error)throw error;
    const found=(data??[]).map((p:any)=>({code:p.prod_cd,name:p.prod_des,spec:p.size_des??'',unit:p.unit??''}));
    M(found);N(found.length?`${found.length}개 표시 (최대 50개)`:'검색 결과 없음 · 코드를 확인하거나 00073을 선택하세요.');
   }catch(e:any){if(active)N('검색 실패: '+(e?.message??'연결 오류'));}
   finally{if(active)B(false);}
  },250);
  return()=>{active=false;clearTimeout(timer);controller.abort();};
 },[db,target,query]);
 const pending=useRef(false);
 const [directBusy,DBusy]=useState(false),[directNotice,DNotice]=useState('');
 function openSearch(i:number){if(pending.current)return;M([]);T(i);Q(rows[i].code==='00073'?'':rows[i].code)}
 function apply(i:number,p:Product){const misc=p.code==='00073';R(old=>old.map((r,j)=>j===i?{...r,code:p.code,name:misc?'':p.name,spec:misc?'':p.spec,unit:misc?'':p.unit,thickness:'',weight:'',price:''}:r));T(null);P('');requestAnimationFrame(()=>document.querySelector<HTMLInputElement>(`[data-so-field="${i}-${misc?'name':'qty'}"]`)?.focus())}
 function choose(p:Product){if(target!==null)apply(target,p)}
 async function enterCode(i:number){
  if(pending.current)return;
  const term=rows[i].code.trim();if(!term){openSearch(i);return;}
  if(term==='00073'){apply(i,{code:term,name:'',spec:'',unit:''});return;}
  if(!db){DNotice('DB 연결 설정을 확인하세요.');return;}
  pending.current=true;DBusy(true);DNotice('품목 검색 중…');
  try{const {data,error}=await db.rpc('search_ecount_products',{search_term:term});if(error)throw error;
   const found:Product[]=(data??[]).map((p:any)=>({code:p.prod_cd,name:p.prod_des,spec:p.size_des??'',unit:p.unit??''}));
   const exact=found.find(p=>p.code.toLowerCase()===term.toLowerCase());
   if(exact||found.length===1){apply(i,exact??found[0]);DNotice('');}
   else{DNotice(found.length?'':'검색 결과 없음 · 코드를 확인하거나 00073을 입력하세요.');if(found.length){T(i);Q(term);M(found);}}
  }catch(e:any){DNotice('검색 실패: '+(e?.message??'연결 오류'));}
  finally{pending.current=false;DBusy(false);}
 }

 const [h,H]=useState<Record<string,string>>(initial),[rows,R]=useState(()=>Array.from({length:5},blank)),[preview,P]=useState('');
 const [masterKind,MK]=useState<'project'|'employee'|null>(null),[masterQuery,MQ]=useState(''),[masterRows,MR]=useState<{code:string;name:string}[]>([]),[masterNotice,MN]=useState('');useBackLayer(!!masterKind,()=>MK(null));
 useEffect(()=>{
  if(!masterKind||!db)return;
  let active=true; const controller=new AbortController();
  MR([]);MN('검색 중…');
  const timer=setTimeout(async()=>{
   try{
    const term=masterQuery.trim();
    let request=db.from('ecount_order_master').select('code,name').eq('kind',masterKind).eq('is_active',true);
    if(term){const pattern='%'+term.replace(/[\\%_]/g,c=>'\\'+c)+'%';request=request.or('code.ilike.'+JSON.stringify(pattern)+',name.ilike.'+JSON.stringify(pattern));}
    const {data,error}=await request.order('code').limit(50).abortSignal(controller.signal);
    if(!active)return;if(error)throw error;MR(data??[]);MN(data?.length?'최대 50개 표시':'검색 결과 없음');
   }catch(e:any){if(active)MN('검색 실패: '+e.message);}
  },250);
  return()=>{active=false;clearTimeout(timer);controller.abort();};
 },[db,masterKind,masterQuery]);
 function chooseMaster(p:{code:string;name:string}){if(!masterKind)return;if(masterKind==='project')requestContext.current='';const key=masterKind==='project'?'project':'ourContact';H(old=>({...old,[key]:p.name,[key+'Code']:p.code,...(key==='project'?{projectRequestId:''}:{})}));P('');MK(null);}
 const [projectDraft,PD]=useState<string|null>(null),[projectRequestNotice,PRN]=useState(''),[projectRequestBusy,PRB]=useState(false);
 const projectRequestLock=useRef(false);
 const [projectStatus,PS]=useState('');
 const requestContext=useRef('');
 async function requestProject(){
  if(!db||!['admin','sales'].includes(role)||projectDraft===null||!projectDraft.trim()||projectRequestLock.current)return;
  const name=projectDraft.trim();const context=orderId;requestContext.current=context;projectRequestLock.current=true;PRB(true);PRN('요청 접수 중…');
  try{const {data,error}=await db.rpc('request_mes_project',{p_name:projectDraft.trim()});if(error)throw error;
   PRN('등록 요청 접수 · ERP 미등록 · 요청번호: '+String(data));PD(null);
   if(requestContext.current===context)H(old=>({...old,project:name,projectCode:'',projectRequestId:String(data)}));
  }catch(e:any){PRN('요청 결과 확인 필요: '+(e?.message??'연결 오류'));}
  finally{projectRequestLock.current=false;PRB(false);}
 }
 const [customerOpen,CO]=useState(false),[customerQuery,CQ]=useState(''),[customerMatches,CM]=useState<Customer[]>([]),[customerNotice,CN]=useState(''),[customerBusy,CB]=useState(false);
 const customerSeq=useRef(0);
 function closeCustomer(){customerSeq.current++;CO(false);CB(false);}
 function selectCustomer(c:Customer){H(old=>({...old,customerCode:c.cust_cd,customer:c.cust_name,customerContact:old.customerCode===c.cust_cd?old.customerContact:''}));P('');closeCustomer();CN('');requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('[data-so-header="ourContact"]')?.focus());}
 async function findCustomer(term:string,auto:boolean){
  const seq=++customerSeq.current;const q=term.trim();CM([]);CN('');
  if(!q){CO(true);CQ('');CB(false);return;}
  if(!db){CN('DB 연결 설정을 확인하세요.');return;}
  CB(true);CN('거래처 검색 중…');
  try{const {data,error}=await db.from('ecount_customers').select('cust_cd,cust_name').eq('is_active',true).order('cust_cd').limit(1000);if(error)throw error;if(seq!==customerSeq.current)return;
   const all:Customer[]=data??[];const lower=q.toLowerCase();const exact=all.find(c=>c.cust_cd.toLowerCase()===lower);const found=all.filter(c=>c.cust_cd.toLowerCase().includes(lower)||c.cust_name.toLowerCase().includes(lower));
   if(auto&&(exact||found.length===1)){selectCustomer(exact??found[0]);return;}
   CM(found.slice(0,50));CQ(q);CO(true);CN(found.length?`${Math.min(found.length,50)}개 표시`:'검색 결과 없음');
  }catch(e:any){if(seq===customerSeq.current)CN('거래처 검색 실패: '+(e?.message??'연결 오류'));}finally{if(seq===customerSeq.current)CB(false);}
 }
 function openCustomer(q:string){CO(true);CQ(q);CM([]);CN('거래처코드 또는 거래처명을 입력하고 Enter를 누르세요.');if(q.trim())void findCustomer(q,false);}
 const [orderId,OID]=useState(()=>newOrderId()),[revision,REV]=useState(0),[saving,Saving]=useState(false),[saveNotice,SN]=useState(''),[savedList,SL]=useState<any[]>([]),[listOpen,LO]=useState(false);
 useEffect(()=>{requestContext.current=orderId;return()=>{requestContext.current='';};},[orderId]);
 useEffect(()=>{
  const id=h.projectRequestId;if(!db||!id||h.projectCode||!['admin','sales'].includes(role))return;
  let active=true;let running=false;
  async function check(){
   if(!db||running)return;running=true;
   try{const {data,error}=await db.rpc('get_mes_project_request',{p_id:id});if(!active)return;if(error)throw error;
    const item=data?.[0];if(!item){PS('등록 요청 조회 불가');return;}
    PS(({pending:'등록 대기',processing:'등록 중',success:'등록 완료',failed:'등록 실패',unknown:'확인 필요',cancelled:'등록 취소'} as Record<string,string>)[item.status]??'확인 필요');
    if(item.status==='success'&&item.ecount_code&&item.project_name===h.project){
     const {data:master,error:masterError}=await db.from('ecount_order_master').select('code,name').eq('kind','project').eq('code',item.ecount_code).eq('is_active',true).maybeSingle();
     if(!active||saveLock.current||txLock.current)return;if(masterError||!master||master.name!==item.project_name){PS('코드 검증 필요');return;}
     H(old=>old.projectRequestId===id&&old.project===item.project_name&&!old.projectCode?{...old,projectCode:master.code}:old);P('');
    }
   }catch{if(active)PS('등록 상태 조회 실패');}finally{running=false;}
  }
  void check();const timer=setInterval(()=>void check(),10000);return()=>{active=false;clearInterval(timer);};
 },[db,role,orderId,h.projectRequestId,h.project,h.projectCode]);
 const saveLock=useRef(false);
 const [snapshot,SS]=useState(''),[tx,TX]=useState<any>(null),[sending,ST]=useState(false),[txNotice,TN]=useState('');
 const txLock=useRef(false);
 const [deletion,setDeletion]=useState<Deletion|null>(null),[showDeleted,setShowDeleted]=useState(false);
 const currentDeletion=deletion?.order_id===orderId?deletion:null;
 const usedRows=rows.filter(r=>Object.values(r).some(Boolean));
 const dirty=JSON.stringify([h,usedRows])!==snapshot;
 const currentTx=tx?.id===orderId?tx:null;
 const locked=revision>0&&(!currentTx||!['not_sent','pending','failed'].includes(currentTx.status));
 const api='https://thekeul-ecount.duckdns.org/mes/orders';
 async function apiCall(path:string,body?:object){
  if(!db)throw Error('DB 연결 없음');
  const {data,error}=await db.auth.getSession();
  if(error||!data.session)throw Error('다시 로그인하세요.');
  const res=await fetch(api+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+data.session.access_token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const result=await res.json();if(!res.ok)throw Error(typeof result.detail==='string'?result.detail:'API 오류 '+res.status);return result;
 }
 async function refreshTx(){if(role!=='admin'||!revision||txLock.current)return;const id=orderId;TX({id,status:'checking'});try{const result=await apiCall('/status?order_id='+id);TX({...result,id});}catch(e:any){TX({id,status:'unavailable'});TN('상태 조회 실패: '+e.message);}}
 useEffect(()=>{if(role==='admin'&&revision)void refreshTx();},[orderId,revision,role]);
 async function sendOrder(){if((h.project?.trim()||h.projectRequestId)&&!h.projectCode){TN('프로젝트코드 확인 후 모의 전송할 수 있습니다.');return;}if(role!=='admin'||!revision||dirty||locked||txLock.current||saveLock.current||pending.current||customerBusy||target!==null||customerOpen||listOpen)return;
  txLock.current=true;ST(true);TN('모의 전송 검증 중…');P('');
  try{const result=await apiCall('/simulate',{order_id:orderId,revision});
   if(result.status!=='simulated'||result.environment!=='simulation'||result.external_sent!==false||result.order_id!==orderId)throw Error('모의 응답 확인 실패');
   if(result.project_validation!==true||result.external_field_mapping_verified!==false||result.project_code!==(h.projectCode||'')||result.employee_code!==(h.ourContactCode||''))throw Error('서버 기준정보 검증 응답 불일치');
   TN(`모의 검증 완료 · ${result.item_count}개 품목 · 공급가액 ${fmt(result.supply_amount)}원 · 부가세 ${fmt(result.vat_amount)}원 · 합계 ${fmt(result.total_amount)}원 · 외부 전송 없음 · 프로젝트: ${result.project_code?result.project_name+' ('+result.project_code+') 검증 완료':'미지정'} · 담당자: ${result.employee_code?result.employee_name+' ('+result.employee_code+') 검증 완료':'미지정'} · ERP 필드 매핑 미확인`);
   P(JSON.stringify(result.payload,null,2));
  }catch(e:any){TN('모의 검증 실패: '+e.message);}
  finally{txLock.current=false;ST(false);}
 }
 const [recovery,RC]=useState(false),[recoveryStatus,RS]=useState<'success'|'failed'>('success'),[recoverySlip,RP]=useState(''),[recoveryReason,RR]=useState(''),[recoveryConfirmed,RV]=useState(false);
 const canFailRecovery=currentTx?.status==='unknown'&&(!currentTx?.slip_nos||Array.isArray(currentTx.slip_nos)&&currentTx.slip_nos.length===0);
 const canRecover=role==='admin'&&revision>0&&!sending&&!saving&&!dirty&&currentTx?.environment==='test'&&['sending','unknown'].includes(currentTx?.status)&&Number.isInteger(currentTx?.attempt_count)&&currentTx.attempt_count>0;
 function openRecovery(){if(!canRecover||txLock.current)return;RS('success');RP('');RR('');RV(false);RC(true);}
 async function recoverOrder(){if(!canRecover||txLock.current||(recoveryStatus==='failed'&&!canFailRecovery)||!recoveryConfirmed||recoveryReason.trim().length<10||(recoveryStatus==='success'&&!recoverySlip.trim()))return;
  if(!confirm('이카운트 운영 화면에서 실제 등록 여부를 확인했습니까? 잘못된 복구는 중복 등록을 일으킬 수 있습니다.'))return;
  const id=orderId;txLock.current=true;ST(true);TN('복구 처리 중…');
  try{await apiCall('/recover',{order_id:id,attempt_count:currentTx.attempt_count,new_status:recoveryStatus,slip_no:recoveryStatus==='success'?recoverySlip.trim():null,reason:recoveryReason.trim(),confirmed:true});TN('복구 완료 · 상태를 다시 확인합니다.');}
  catch(e:any){TN('복구 결과 확인 필요: '+e.message);}
  finally{RC(false);TX({id,status:'checking'});try{const result=await apiCall('/status?order_id='+id);TX({...result,id});}catch(e:any){TX({id,status:'unavailable'});TN('상태 조회 실패 · 재전송 금지: '+e.message);}txLock.current=false;ST(false);}
 }
 const statusLabel:Record<string,string>={not_sent:'미전송',pending:'미전송',checking:'조회 중',sending:'전송 중',success:'전송 완료',failed:'전송 실패',unknown:'결과 불명 · 잠금',unavailable:'상태 확인 필요'};

 function resetOrder(){requestContext.current='';PD(null);PRN('');PS('');RC(false);OID(newOrderId());REV(0);SS('');TX(null);TN('');SN('');}
 /* draft: 스펙 미확정 — 저장 후 임시저장 표시(작업지시 안 됨, DB set_mes_orders_draft) */async function saveOrder(draft=false){if(!db||currentDeletion||saveLock.current||projectRequestLock.current||pending.current||customerBusy||sending||(role==='admin'&&locked))return;const used=rows.filter(r=>Object.values(r).some(Boolean));if(!h.customerCode||!h.date||!used.length||used.some(r=>!r.code.trim()||!r.name.trim()||!r.qty.trim()||!r.price.trim()||!Number.isFinite(Number(r.qty))||Number(r.qty)<=0||!Number.isFinite(Number(r.price))||Number(r.price)<0||!Number.isSafeInteger(amount(r)))){SN('거래처, 일자, 품목명, 수량 및 단가를 확인하세요.');return;}saveLock.current=true;Saving(true);SN('저장 중…');try{const {data,error}=await db.rpc('save_mes_sales_order',{p_id:orderId,p_revision:revision,p_header:h,p_lines:used});if(error)throw error;const r=Array.isArray(data)?data[0]:data;H(r.header);R(r.lines);REV(r.revision);SS(JSON.stringify([r.header,r.lines]));let note=draft?' 임시저장 완료 · 발주서 조회에서 임시저장 해제 후 작업지시할 수 있습니다.':' 저장 완료';if(draft){const d=await db.rpc('set_mes_orders_draft',{p_order_ids:[r.id],p_draft:true});const why=d.error?.message||(d.data as any)?.failed?.[0]?.reason;if(why)note=' 저장 완료 · 임시저장 표시는 못 했습니다: '+why;}SN(r.order_no+note);}catch(e:any){SN('저장 실패: '+e.message);}finally{saveLock.current=false;Saving(false);}}
 async function listOrders(){if(!db||saveLock.current)return;LO(true);setShowDeleted(false);SN('조회 중…');const {data,error}=await db.from('mes_sales_orders').select('id,order_no,header,lines,revision,updated_at,mes_order_delete_requests(confirmed_at)').order('updated_at',{ascending:false}).limit(100);if(error){SN('조회 실패: '+error.message);return;}SL(data??[]);SN('최근 주문 '+(data??[]).length+'건');}
 function loadOrder(r:any){if(txLock.current)return;if(!confirm('현재 입력 내용을 선택한 주문서로 바꿀까요?'))return;requestContext.current='';PD(null);PRN('');PS('');RC(false);OID(r.id);REV(r.revision);const header={...initial(),...r.header,number:r.order_no};H(header);R(r.lines.length?r.lines:[blank()]);SS(JSON.stringify([header,r.lines]));TX(null);TN('');P('');LO(false);SN(r.order_no+' 불러오기 완료');}
 const update=(i:number,k:string,v:string)=>{R(old=>old.map((r,j)=>j===i?{...r,[k]:v}:r));P('')};
 const tax=(r:Record<string,string>)=>roundedProduct(String(amount(r)),h.tax,2);
 const total=rows.reduce((s,r)=>s+amount(r),0),vat=rows.reduce((s,r)=>s+tax(r),0);
 const fmt=(n:number)=>Number.isSafeInteger(n)?n.toLocaleString('ko-KR'):'계산 확인';
 function verify(){const used=rows.filter(r=>Object.values(r).some(Boolean));if(!h.customerCode.trim()||!h.warehouse.trim()||!h.date||!used.length||used.some(r=>!r.code.trim()||(r.code.trim()==='00073'&&!r.name.trim())||!r.qty.trim()||!r.price.trim()||!Number.isFinite(Number(r.qty))||Number(r.qty)<=0||!Number.isFinite(Number(r.price))||Number(r.price)<0||!Number.isSafeInteger(amount(r)))){P('거래처코드, 창고코드, 일자, 품목코드, 양수 수량 및 단가를 확인하세요.');return;}P(JSON.stringify({MESValidation:{projectName:h.project||'',projectCode:h.projectCode||'',employeeName:h.ourContact||'',employeeCode:h.ourContactCode||'',projectRequestId:h.projectRequestId||'',externalFieldMappingVerified:false},SaleOrderList:used.map(r=>({BulkDatas:{UPLOAD_SER_NO:'1',IO_DATE:h.date.replaceAll('-',''),CUST:h.customerCode.trim(),WH_CD:h.warehouse.trim(),PROD_CD:r.code.trim(),PROD_DES:r.name,SIZE_DES:r.spec,QTY:r.qty,PRICE:r.price,...((r.due||h.due)?{TIME_DATE:(r.due||h.due).replaceAll('-','')}:{}),REMARKS:r.note}}))},null,2));}
 return <section className="sales-order"><div className="row"><h2>주문서 입력</h2><span>v65 · 모의 전송 전용</span></div><p className="hint">저장 시 주문번호 자동 발급 · 실제 ERP 전송 차단 · 모의 검증만 가능 · 저장하지 않은 입력은 메뉴 이동 시 초기화됩니다.</p><fieldset disabled={saving||sending||!!currentDeletion||(role==='admin'&&locked)} style={{border:0,padding:0,margin:0,minWidth:0}}><div className="so-groups">{fieldGroups.map(([title,keys])=><div className="so-group" key={title}><div className="so-group-title">{title}</div><div className="so-head">{keys.map(key=>fields.find(([k])=>k===key)!).map(([k,label])=><label key={k}>{label}{k==='tax'?<select value={h[k]} onChange={e=>{H({...h,[k]:e.target.value});P('')}}><option value="10">부가세율 적용 (10%)</option><option value="0">부가세 없음 (0%)</option></select>:<div className={['customer','customerCode','project','ourContact'].includes(k)?'so-customer-field':undefined}><input data-so-header={k} type={['date','due'].includes(k)?'date':'text'} value={h[k]} placeholder={k==='number'?'저장 시 자동 발급':undefined} readOnly={k==='number'||customerBusy&&['customer','customerCode'].includes(k)} onChange={e=>{const v=e.target.value;if(k==='project')requestContext.current='';H(old=>({...old,[k]:v,...(['project','ourContact'].includes(k)?{[k+'Code']:''}:{}),...(k==='project'?{projectRequestId:''}:{}),...(k==='customerCode'?{customer:'',customerContact:''}:k==='customer'?{customerCode:'',customerContact:''}:{})}));P('')}} onKeyDown={e=>{if(e.nativeEvent.isComposing||!['customer','customerCode'].includes(k))return;if(e.key==='Enter'){e.preventDefault();void findCustomer(h[k],true)}else if(e.key==='F3'){e.preventDefault();openCustomer(h[k])}}}/>{['project','ourContact'].includes(k)&&<button type="button" onClick={()=>{MR([]);MQ(h[k]||'');MK(k==='project'?'project':'employee')}}>검색</button>}{['customer','customerCode'].includes(k)&&<button type="button" disabled={customerBusy} onClick={()=>openCustomer(h[k])}>검색</button>}</div>}</label>)}</div></div>)}</div>{customerNotice&&!customerOpen&&<p role="status">{customerNotice}</p>}<p className="hint">첨부 및 거래처 상세정보는 후속 개발 예정입니다. 품목별 공급가액을 원 단위 반올림한 후 부가세도 반올림하여 합산합니다.</p><p className="hint">중앙 품목 DB · 품목코드 입력 후 Enter / F3 검색 · 단가 직접입력</p><div className="row"><button type="button" disabled={directBusy} onClick={()=>R([...rows,blank()])}>+ 행 추가</button><span>엑셀: 품목코드부터 적요까지 열 순서대로 붙여넣기</span></div>{directNotice&&<p role="status">{directNotice}</p>}<div className="so-scroll"><table><thead><tr><th>No.</th>{cols.map(([k,l])=><React.Fragment key={k}><th>{l}</th>{k==='price'&&<><th>공급가액</th><th>부가세</th></>}</React.Fragment>)}<th>삭제</th></tr></thead><tbody>{rows.map((r,i)=><tr key={i}><td>{i+1}</td>{cols.map(([k,l],j)=><React.Fragment key={k}><td className={k==='code'?'so-code-cell':undefined}><input data-so-field={`${i}-${k}`} readOnly={directBusy} aria-label={`${i+1}행 ${l}`} type={k==='due'?'date':['qty','price'].includes(k)?'number':'text'} step={['qty','price'].includes(k)?'any':undefined} value={r[k]} onChange={e=>update(i,k,e.target.value)} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='F3'){e.preventDefault();openSearch(i)}else if(k==='code'&&e.key==='Enter'){e.preventDefault();void enterCode(i)}}} onPaste={e=>{if(pending.current){e.preventDefault();return;}const t=e.clipboardData.getData('text');if(!/[\t\n]/.test(t))return;e.preventDefault();const data=t.replace(/\r/g,'').trimEnd().split('\n').map(x=>x.split('\t'));R(old=>{const next=old.map(x=>({...x}));data.forEach((cells,y)=>{while(next.length<=i+y)next.push(blank());cells.forEach((v,x)=>{if(cols[j+x])next[i+y][cols[j+x][0]]=v})});return next});P('')}}/>{k==='code'&&<button type="button" onClick={()=>openSearch(i)}>검색</button>}</td>{k==='price'&&<><td>{fmt(amount(r))}</td><td>{fmt(tax(r))}</td></>}</React.Fragment>)}<td><button type="button" className="secondary" disabled={directBusy} onClick={()=>{R(rows.length===1?[blank()]:rows.filter((_,j)=>i!==j));P('')}}>×</button></td></tr>)}</tbody></table></div><div className="so-totals">공급가액 <b>{fmt(total)}원</b>　부가세 <b>{fmt(vat)}원</b>　합계 <b>{fmt(total+vat)}원</b></div></fieldset><div className="row"><button type="button" disabled={sending} onClick={verify}>전송 형식 미리보기</button><button type="button" disabled={saving||sending||directBusy||customerBusy||(role==='admin'&&locked)} onClick={()=>void saveOrder()}>{revision?'수정 저장':'주문서 저장'}</button><button type="button" className="secondary" disabled={saving||sending||directBusy||customerBusy||(role==='admin'&&locked)} title="스펙(규격·수량 등)이 아직 확정되지 않은 주문서 — 저장하되 작업지시되지 않게 표시" onClick={()=>void saveOrder(true)}>임시저장</button><button type="button" disabled={saving||sending||directBusy||customerBusy} onClick={()=>void listOrders()}>저장 주문 조회</button>{role==='admin'&&<><button type="button" disabled={!revision||dirty||locked||sending||saving||directBusy||customerBusy} onClick={()=>void sendOrder()}>{sending?'처리 중…':'모의 전송 (실제 등록 없음)'}</button><button type="button" className="secondary" disabled={!revision||sending||saving} onClick={()=>void refreshTx()}>전송 상태 조회</button>{canRecover&&<button type="button" onClick={openRecovery}>관리자 복구 (기존 이력)</button>}</>}<button type="button" className="secondary" disabled={directBusy||saving||sending||customerBusy} onClick={()=>{if(confirm('입력 내용을 초기화할까요?')){resetOrder();closeCustomer();CN('');H(initial());R(Array.from({length:5},blank));P('')}}}>다시 작성</button></div>{onPrepareWork&&revision>0&&!currentDeletion&&<div className="row"><button type="button" disabled={dirty||saving||sending||currentTx?.status==='checking'} onClick={()=>{const saved=JSON.parse(snapshot);onPrepareWork(saved[0],saved[1]);}}>작업지시 준비</button>{dirty&&<small>변경 내용을 저장한 뒤 작업지시를 준비할 수 있습니다.</small>}</div>}{db&&revision>0&&['admin','sales'].includes(role)&&<OrderDeletionPanel key={orderId} db={db} role={role} orderId={orderId} orderNo={h.number} revision={revision} slip={currentTx?.status==='success'&&currentTx?.environment==='production'&&currentTx?.slip_nos?.length===1?currentTx.slip_nos[0]:undefined} state={currentDeletion} onChange={setDeletion} disabled={saving||sending||dirty}/>}{role==='admin'&&<div className="so-tx" role="status"><strong>실제 전송 차단 · {revision?(statusLabel[currentTx?.status]||'상태 조회 중'):'저장 전'}</strong><span>{revision&&dirty?'수정 내용 저장 후 모의 검증 가능':''}</span>{currentTx?.slip_nos?.length>0&&<span>전표번호: {currentTx.slip_nos.join(', ')}</span>}{currentTx?.error_message&&<span>{currentTx.error_message}</span>}{txNotice&&<span>{txNotice}</span>}</div>}{recovery&&<div className="so-modal" role="dialog" aria-modal="true" aria-label="관리자 전송 복구"><div className="so-modal-body"><div className="row"><h3>관리자 전송 복구 · 기존 이력</h3><button type="button" disabled={sending} onClick={()=>RC(false)}>닫기</button></div><p>{h.number} · 시도 {currentTx?.attempt_count}회</p><p>이카운트에서 주문번호와 실제 등록 여부를 직접 확인하세요. 전송 중 상태는 실패 복구가 금지되며 성공 복구도 최소 10분 대기해야 합니다. 결과 불명 상태의 실패 복구는 최소 15분 대기 및 ERP 처리 종료·미등록 확인이 필요합니다. 기존 전표번호가 있거나 확인이 불확실하면 실패 복구하지 마세요. 대기시간은 서버에서 검증합니다.</p><fieldset disabled={sending} style={{display:'grid',gap:10}}><label>확인 결과 <select value={recoveryStatus} onChange={e=>{RS(e.target.value as 'success'|'failed');RV(false);RP('')}}><option value="success">등록 확인 · 성공 처리</option><option value="failed" disabled={!canFailRecovery}>미등록 확인 · 실패 처리</option></select></label>{recoveryStatus==='success'&&<label>이카운트 전표번호 <input value={recoverySlip} maxLength={100} onChange={e=>{RP(e.target.value);RV(false)}}/></label>}<label>복구 사유 (10자 이상)<textarea value={recoveryReason} maxLength={2000} onChange={e=>RR(e.target.value)}/></label><label><input type="checkbox" checked={recoveryConfirmed} onChange={e=>RV(e.target.checked)}/> 이카운트 운영 화면에서 실제 등록 여부를 직접 확인했습니다. 실패 처리 시 ERP 처리가 완전히 종료되었으며 미등록임을 확인했습니다.</label><button type="button" disabled={!canRecover||(recoveryStatus==='failed'&&!canFailRecovery)||!recoveryConfirmed||recoveryReason.trim().length<10||(recoveryStatus==='success'&&!recoverySlip.trim())} onClick={()=>void recoverOrder()}>복구 처리</button></fieldset></div></div>}{h.projectRequestId&&<p role="status">프로젝트 등록: {h.projectCode?'코드 확인 완료':projectStatus||'상태 확인 중'}</p>}{saveNotice&&<p role="status">{saveNotice}</p>}{listOpen&&<div className="so-modal"><div className="so-modal-body"><div className="row"><h3>{showDeleted?'삭제 이력':'최근 저장 주문서'}</h3><button type="button" onClick={()=>setShowDeleted(!showDeleted)}>{showDeleted?'일반 목록':'삭제 이력'}</button><button onClick={()=>LO(false)}>닫기</button></div><div className="so-results">{savedList.filter(r=>Boolean((Array.isArray(r.mes_order_delete_requests)?r.mes_order_delete_requests[0]:r.mes_order_delete_requests)?.confirmed_at)===showDeleted).map(r=><button key={r.id} onClick={()=>loadOrder(r)}>{r.order_no} | {r.header.date} | {r.header.customer}{showDeleted?' · 삭제 완료':''}</button>)}</div></div></div>}{target!==null&&<div className="so-modal" role="dialog" aria-label="품목 검색" onKeyDown={e=>{if(e.key==='Escape')T(null)}}><div className="so-modal-body"><div className="row"><h3>{target+1}행 품목 검색</h3><button onClick={()=>T(null)}>닫기</button></div><input autoFocus placeholder="품목코드" value={query} onChange={e=>{M([]);Q(e.target.value)}} onKeyDown={e=>{if(e.key==='Enter'&&!busy&&matches.length===1){e.preventDefault();choose(matches[0])}}}/><button onClick={()=>choose({code:'00073',name:'',spec:'',unit:''})}>00073 기타품목 직접 입력</button><p>{notice}</p><div className="so-results">{matches.map(p=><button key={p.code} onClick={()=>choose(p)}>{p.code} | {p.name} | {p.spec} | {p.unit}</button>)}</div></div></div>}{customerOpen&&<div className="so-modal" role="dialog" aria-label="거래처 검색" onKeyDown={e=>{if(e.key==='Escape')closeCustomer()}}><div className="so-modal-body"><div className="row"><h3>거래처 검색</h3><button type="button" onClick={closeCustomer}>닫기</button></div><input autoFocus placeholder="거래처코드 또는 거래처명" value={customerQuery} onChange={e=>{customerSeq.current++;CB(false);CQ(e.target.value);CM([]);CN('Enter로 검색하세요.')}} onKeyDown={e=>{if(!e.nativeEvent.isComposing&&e.key==='Enter'){e.preventDefault();void findCustomer(customerQuery,true)}}}/><button type="button" disabled={customerBusy} onClick={()=>void findCustomer(customerQuery,false)}>검색</button><p role="status">{customerNotice}</p><div className="so-results">{customerMatches.map(c=><button type="button" key={c.cust_cd} onClick={()=>selectCustomer(c)}>{c.cust_cd} | {c.cust_name}</button>)}</div></div></div>}{masterKind&&<div className="so-modal" role="dialog" aria-modal="true" aria-label="기준정보 검색" onKeyDown={e=>{if(e.key==='Escape')MK(null)}}><div className="so-modal-body"><div className="row"><h3>{masterKind==='project'?'프로젝트':'담당자'} 검색</h3><button type="button" onClick={()=>MK(null)}>닫기</button></div><input autoFocus value={masterQuery} placeholder="코드 또는 명칭" onChange={e=>{MR([]);MQ(e.target.value)}}/><p role="status">{masterNotice}</p>{masterKind==='project'&&['admin','sales'].includes(role)&&<><button type="button" disabled={projectRequestBusy} onClick={()=>{PD(masterQuery);PRN('')}}>+ 신규 등록 요청</button>{projectDraft!==null&&<div><label>신규 프로젝트명<input value={projectDraft} maxLength={200} disabled={projectRequestBusy} onChange={e=>PD(e.target.value)}/></label><p>기존 검색 결과를 확인하세요. 현재는 요청만 접수하며 ERP 등록은 비활성화되어 있습니다.</p><button type="button" disabled={projectRequestBusy||!projectDraft.trim()} onClick={()=>void requestProject()}>등록 요청</button><button type="button" disabled={projectRequestBusy} onClick={()=>PD(null)}>취소</button></div>}<p role="status">{projectRequestNotice}</p></>}<div className="so-results">{masterRows.map(p=><button type="button" key={p.code} onClick={()=>chooseMaster(p)}>{p.code} | {p.name}</button>)}</div></div></div>}{role==='admin'&&<details><summary>프로젝트 / 담당자 기준정보 관리</summary><OrderMasterPanel db={db}/><ProjectRequestPanel db={db}/></details>}{preview&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{preview}</pre>}</section>
}
