import React,{useEffect,useState} from 'react';
import {createClient} from '@supabase/supabase-js';
import {Paperclip,Eye,Download,Upload,History,Trash2} from 'lucide-react';
import './attachments.css';
import {netFetch} from './pwa';

const url=import.meta.env.VITE_SUPABASE_URL||'';
const key=import.meta.env.VITE_SUPABASE_ANON_KEY||'';
// The same auth session is persisted by supabase-js across clients on the same origin.
const client=url&&key?createClient(url,key,{global:{fetch:netFetch}}):null;
const BUCKET='mes-attachments';
function newId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return [...b].map((x,i)=>[4,6,8,10].includes(i)?'-'+x.toString(16).padStart(2,'0'):x.toString(16).padStart(2,'0')).join('')}
const MAX_BYTES=20*1024*1024;
const ALLOWED=['application/pdf','image/jpeg','image/png','image/webp','application/acad','application/x-acad','application/autocad','application/x-autocad','application/dwg','image/vnd.dwg','application/dxf','image/vnd.dxf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/octet-stream'];
const EXTENSIONS=['pdf','jpg','jpeg','png','webp','dwg','dxf','xlsx'];
type Attachment={id:string;order_id:string;line_id:string|null;file_name:string;storage_path:string;file_type:string;file_size:number;category:string;document_key:string;version_no:number;uploaded_by:string;created_at:string};
function kind(file:File){return file.name.split('.').pop()?.toLowerCase()||''}
function safeFileName(name:string){return name.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100)||'file'}
function filePreview(name:string){return /\.(pdf|png|jpe?g|webp)$/i.test(name)}
export default function AttachmentPanel({orderId,lineId=null,canUpload,title,compact=false,iconOnly=false,viewOnly=false}:{orderId:string;lineId?:string|null;canUpload:boolean;title:string;compact?:boolean;iconOnly?:boolean;viewOnly?:boolean}){
 const[open,setOpen]=useState(!compact),[hasFiles,setHasFiles]=useState<boolean|null>(viewOnly&&compact?null:true),[items,setItems]=useState<Attachment[]>([]),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[category,setCategory]=useState('제작도면'),[replaceId,setReplaceId]=useState(''),[history,setHistory]=useState(false);
 async function load(){if(!client)return;setLoading(true);const query=client.from('order_attachments').select('*').eq('order_id',orderId).order('created_at',{ascending:false});const {data,error:e}=lineId?await query.eq('line_id',lineId):await query.is('line_id',null);if(e)setError('첨부파일 조회 실패: '+e.message);else{setItems((data||[]) as Attachment[]);setError('')}setLoading(false)}
 useEffect(()=>{if(open)void load()},[orderId,lineId,open]);
 // Read-only drawing buttons are visible only when this exact item has attachments.
 // Keep the check separate from the full list query so empty items show no button.
 useEffect(()=>{
  if(!viewOnly||!compact)return;
  let cancelled=false;
  setHasFiles(null);
  if(!client){setHasFiles(false);return;}
  const query=client.from('order_attachments').select('id').eq('order_id',orderId).limit(1);
  void (lineId?query.eq('line_id',lineId):query.is('line_id',null)).then(({data,error:e})=>{
   if(!cancelled)setHasFiles(e?false:!!data?.length);
  });
  return ()=>{cancelled=true};
 },[orderId,lineId,viewOnly,compact]);
 async function removeFile(item:Attachment){
  if(!client||busy||!canUpload)return;
  if(!window.confirm(`정말 이 파일을 완전히 삭제할까요?\n\n${item.file_name} (V${item.version_no})\n\nSupabase Storage에서도 삭제되며 복구할 수 없습니다.`))return;
  setBusy(true);setError('');
  try{
   // Delete the object first. A failed storage deletion leaves the metadata intact.
   const {data:removed,error:storageError}=await client.storage.from(BUCKET).remove([item.storage_path]);
   if(storageError)throw storageError;
   if(!removed?.some(x=>x.name===item.storage_path || item.storage_path.endsWith('/'+x.name)))throw new Error('Storage에서 파일 삭제를 확인하지 못했습니다.');
   const {data:deleted,error:dbError}=await client.from('order_attachments').delete().eq('id',item.id).select('id');
   if(dbError)throw new Error('파일은 삭제됐지만 목록 정리에 실패했습니다. 관리자에게 문의하세요: '+dbError.message);
   if(!deleted?.length)throw new Error('파일은 삭제됐지만 목록 삭제 권한을 확인할 수 없습니다. 새로고침 후 관리자에게 문의하세요.');
   setReplaceId('');await load();
  }catch(e){setError('삭제 실패: '+(e instanceof Error?e.message:String(e)))}finally{setBusy(false)}
 }
 const grouped=new Map<string,Attachment[]>();for(const item of items){const group=grouped.get(item.document_key)||[];group.push(item);grouped.set(item.document_key,group)}
 const visible=history?items:[...grouped.values()].map(g=>g.sort((a,b)=>b.version_no-a.version_no)[0]).sort((a,b)=>b.created_at.localeCompare(a.created_at));
 async function access(item:Attachment,download:boolean){if(!client)return;setError('');const {data,error:e}=await client.storage.from(BUCKET).createSignedUrl(item.storage_path,60,download?{download:item.file_name}:undefined);if(e||!data?.signedUrl){setError('파일 열기 실패: '+(e?.message||'주소 생성 실패'));return}window.open(data.signedUrl,'_blank','noopener,noreferrer')}
 async function upload(file:File|null){if(!client||!file||busy)return;const ext=kind(file);if(!EXTENSIONS.includes(ext)||!ALLOWED.includes(file.type||'application/octet-stream')){setError('PDF, JPG, PNG, WEBP, DWG, DXF, XLSX만 첨부할 수 있습니다.');return}if(file.size<=0||file.size>MAX_BYTES){setError('파일 크기는 0MB 초과, 20MB 이하여야 합니다.');return}
  const previous=items.find(x=>x.id===replaceId);const documentKey=previous?.document_key||newId();const nextVersion=previous?Math.max(...items.filter(x=>x.document_key===documentKey).map(x=>x.version_no))+1:1;
  const path=`${orderId}/${lineId||'common'}/${newId()}_${safeFileName(file.name)}`;
  setBusy(true);setError('');let uploaded=false;
  try{const {error:upErr}=await client.storage.from(BUCKET).upload(path,file,{upsert:false,contentType:file.type||'application/octet-stream'});if(upErr)throw upErr;uploaded=true;
   const {error:dbErr}=await client.from('order_attachments').insert({order_id:orderId,line_id:lineId,file_name:file.name,storage_path:path,file_type:ext,file_size:file.size,category:previous?.category||category,document_key:documentKey,version_no:nextVersion});if(dbErr)throw dbErr;
   setReplaceId('');await load();
  }catch(e){if(uploaded)await client.storage.from(BUCKET).remove([path]);setError('첨부 실패: '+(e instanceof Error?e.message:String(e)))}finally{setBusy(false)}
 }
 if(viewOnly&&compact&&hasFiles!==true)return null;
 if(compact&&!open)return <div className="mes-attachment-compact-trigger"><button type="button" className="mes-attachment-minibtn" onClick={()=>setOpen(true)}>{viewOnly?"도면":<><Paperclip size={13}/> 도면·사진 보기 / 첨부</>}</button></div>;
 return <section className={'mes-attachment-panel'+(compact?' compact':'')+((iconOnly||viewOnly)?' mes-attachment-icon-popover':'')}>
  <div className="mes-attachment-heading"><button type="button" className="mes-attachment-toggle" onClick={()=>setOpen(v=>!v)} aria-expanded={open}><Paperclip size={15}/> {title} <span>({items.length})</span></button>{open&&<button type="button" className="mes-attachment-minibtn" onClick={()=>void load()} disabled={loading}>새로고침</button>}</div>
  {open&&<div className="mes-attachment-content">
   {canUpload&&!viewOnly&&<div className="mes-attachment-actions"><select aria-label="첨부파일 구분" value={category} onChange={e=>setCategory(e.target.value)} disabled={busy}><option>제작도면</option><option>참고사진</option><option>기타</option></select><select aria-label="새 파일 또는 기존 파일의 새 버전" value={replaceId} onChange={e=>setReplaceId(e.target.value)} disabled={busy}><option value="">새 파일로 첨부</option>{[...grouped.values()].map(g=>g.sort((a,b)=>b.version_no-a.version_no)[0]).map(x=><option key={x.id} value={x.id}>새 버전: {x.file_name}</option>)}</select><label className="mes-attachment-upload"><Upload size={14}/> {busy?'업로드 중...':'파일 선택'}<input type="file" disabled={busy} accept=".pdf,.jpg,.jpeg,.png,.webp,.dwg,.dxf,.xlsx" onChange={e=>{const f=e.target.files?.[0]||null;e.target.value='';void upload(f)}}/></label></div>}
   {items.length>0&&<label className="mes-attachment-history"><input type="checkbox" checked={history} onChange={e=>setHistory(e.target.checked)}/><History size={13}/> 이전 버전 표시</label>}
   {loading?<p className="mes-attachment-note">파일 목록 불러오는 중...</p>:visible.length===0?<p className="mes-attachment-note">등록된 도면·사진이 없습니다.</p>:<div className="mes-attachment-list">{visible.map(item=>{const current=Math.max(...(grouped.get(item.document_key)||[item]).map(x=>x.version_no))===item.version_no;return <div className="mes-attachment-file" key={item.id}><span className="mes-attachment-file-name" title={item.file_name}>{item.file_name} <small>{item.category} · V{item.version_no}{current?' · 최신본':' · 이전본'}</small></span><button type="button" className="mes-attachment-minibtn" onClick={()=>void access(item,false)} title={filePreview(item.file_name)?'미리보기':'파일 열기'}><Eye size={15}/></button><button type="button" className="mes-attachment-minibtn" onClick={()=>void access(item,true)} title="다운로드"><Download size={15}/></button>{canUpload&&!viewOnly&&<button type="button" className="mes-attachment-minibtn mes-attachment-delete" disabled={busy} onClick={()=>void removeFile(item)} title="파일 완전 삭제"><Trash2 size={15}/></button>}</div>})}</div>}
   {error&&<p role="alert" className="mes-attachment-error">{error}</p>}
   <p className="mes-attachment-note">PDF·사진은 브라우저에서 미리보기 가능 · CAD/Excel은 다운로드 · 최대 20MB</p>
  </div>}
 </section>
}
