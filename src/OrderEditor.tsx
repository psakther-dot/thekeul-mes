// 발주서 조회(PC 큰 팝업)에서 발주서 수정: 머리 정보 + 품목 수정·추가·삭제 + 품목별 공정
// 저장은 edit_mes_order(관리자·생산관리·영업) 한 번으로 처리. 주문서 원본·이카운트는 바꾸지 않는다.
import React,{useEffect,useMemo,useState} from 'react';
import './orderEditor.css';
import {useProcesses,leafProcesses,insertStage} from './processes';

type Order={id:string;order_no:string;customer:string;project:string;due_date:string|null;order_remark?:string;special_note?:string;customer_contact?:string;our_contact?:string;freight_terms?:string;site_address?:string};
type Line={id:string;line_no:number;item_name:string;spec:string;thickness:string;treatment:string;item_weight?:string;item_note?:string;order_qty:number;order_unit:string;production_unit:string;factor:number};
type Stage={line_id:string;stage:string;sort_order:number};
type Row={key:string;id:string|null;line_no:number|null;item_name:string;spec:string;thickness:string;treatment:string;item_weight:string;item_note:string;order_qty:string;order_unit:string;stages:string[];del:boolean};

const UNITS=['M','EA','SET'];
let seq=0;

export default function OrderEditor({db,order,lines,stages,names,done,onCancel,onSaved,onDirtyChange}:{
  db:any;order:Order;lines:Line[];stages:Stage[];names:Record<string,string>;
  done:(lineId:string,stage:string)=>number;onCancel:()=>void;onSaved:()=>void;onDirtyChange?:(dirty:boolean)=>void;
}){
  const initHead=()=>({customer:order.customer||'',project:order.project||'',due_date:order.due_date||'',customer_contact:order.customer_contact||'',our_contact:order.our_contact||'',
    order_remark:order.order_remark||'',special_note:order.special_note||'',freight_terms:order.freight_terms||'',site_address:order.site_address||''});
  const initRows=():Row[]=>lines.map(l=>({key:l.id,id:l.id,line_no:l.line_no,item_name:l.item_name||'',spec:l.spec||'',thickness:l.thickness||'',treatment:l.treatment||'',
    item_weight:l.item_weight||'',item_note:l.item_note||'',order_qty:String(l.order_qty??''),order_unit:l.order_unit||'EA',
    stages:stages.filter(s=>s.line_id===l.id).sort((a,b)=>a.sort_order-b.sort_order).map(s=>s.stage),del:false}));
  const[head,setHead]=useState(initHead);
  const[rows,setRows]=useState<Row[]>(initRows);
  const[saving,setSaving]=useState(false);
  const[error,setError]=useState('');
  const start=useMemo(()=>JSON.stringify([initHead(),initRows()]),[]);// eslint-disable-line react-hooks/exhaustive-deps
  const dirty=JSON.stringify([head,rows])!==start;
  useEffect(()=>{onDirtyChange?.(dirty);},[dirty]);// eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>()=>onDirtyChange?.(false),[]);// eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{setError('');},[head,rows]);// 고치기 시작하면 이전 오류 문구는 지움

  const lineOf=(id:string|null)=>lines.find(l=>l.id===id);
  // 공정별 이미 생산한 양(생산단위) → 발주 단위로 환산한 최소 수량
  const doneOf=(r:Row,stage:string)=>r.id?done(r.id,stage):0;
  const allProcesses=useProcesses();
  const STAGES=allProcesses.map(p=>p.code); // 공정 마스터 표시 순서(비활성 포함: 기존 공정 표시용)
  // 고를 수 있는 공정: 실적을 쌓는 공정(샤링·레이저·NCT·절곡·조립 등). 기존 '절단'처럼 이미 지정된 공정은 그대로 보여 준다
  const choosable=new Set(leafProcesses(allProcesses).map(p=>p.code));
  const hasRecords=(r:Row)=>!!r.id&&STAGES.some(s=>doneOf(r,s)>0);
  const minQty=(r:Row)=>{const l=lineOf(r.id);if(!l)return 0;return Math.max(0,...r.stages.map(s=>doneOf(r,s)))*(Number(l.factor)||1);};
  const setH=(k:keyof ReturnType<typeof initHead>)=>(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>setHead(h=>({...h,[k]:e.target.value}));
  const setR=(key:string,patch:Partial<Row>)=>setRows(rs=>rs.map(r=>r.key===key?{...r,...patch}:r));
  // 공정 넣기·빼기: 지금 순서는 유지하고 새 공정은 표시 순서상 알맞은 자리에(2단계)
  const toggleStage=(r:Row,s:string)=>setR(r.key,{stages:r.stages.includes(s)?r.stages.filter(x=>x!==s):insertStage(allProcesses,r.stages,s)});
  const addRow=()=>setRows(rs=>[...rs,{key:'new'+(++seq),id:null,line_no:null,item_name:'',spec:'',thickness:'',treatment:'',item_weight:'',item_note:'',order_qty:'',order_unit:'EA',stages:[],del:false}]);

  // 저장 전 화면에서 먼저 확인(서버도 같은 검사를 다시 함)
  const check=():string=>{
    if(!head.customer.trim())return '거래처명을 입력하세요.';
    const live=rows.filter(r=>!r.del);
    if(!live.length)return '품목이 하나 이상 있어야 합니다.';
    for(const r of live){
      const label=r.id?`${r.line_no}번 ${r.item_name||'품목'}`:`새 품목 ${r.item_name}`.trim();
      if(!r.item_name.trim())return `${label}: 품목명을 입력하세요.`;
      const q=Number(r.order_qty);
      if(!r.order_qty.trim()||!Number.isFinite(q)||q<=0)return `${label}: 수량은 0보다 커야 합니다.`;
      const m=minQty(r);
      if(q+1e-9<m)return `${label}: 이미 생산한 수량(${m.toLocaleString()} ${r.order_unit})보다 적게 줄일 수 없습니다.`;
    }
    return '';
  };

  async function save(){
    const msg=check();if(msg){setError(msg);return;}
    setSaving(true);setError('');
    const p_lines=rows.filter(r=>r.id||!r.del).map(r=>({id:r.id,delete:r.del,item_name:r.item_name.trim(),spec:r.spec,thickness:r.thickness,treatment:r.treatment,
      item_weight:r.item_weight.trim(),item_note:r.item_note,order_qty:r.order_qty.trim(),order_unit:r.order_unit,stages:r.stages}));
    const{error:err}=await db.rpc('edit_mes_order',{p_order_id:order.id,p_header:head,p_lines});
    setSaving(false);
    if(err){setError(err.message||'저장하지 못했습니다.');return;}
    onDirtyChange?.(false);
    onSaved();
  }
  const cancel=()=>{if(dirty&&!window.confirm('수정한 내용을 저장하지 않고 닫을까요?'))return;onCancel();};

  const tools=<div className="oe-tools">
    {error&&<p className="oe-error" role="alert">{error}</p>}
    <button type="button" className="oe-cancel" disabled={saving} onClick={cancel}>취소</button>
    <button type="button" className="oe-save" disabled={saving||!dirty} onClick={()=>void save()}>{saving?'저장 중…':'저장'}</button>
  </div>;

  return <div className="oe">
    <div className="oe-head">
      <strong>발주서 수정</strong>
      <small>MES 발주서만 바뀝니다. 주문서 원본·이카운트에는 반영되지 않습니다.</small>
    </div>
    <table className="mes-lookup-order-info oe-info" aria-label="발주서 기본 정보 수정"><colgroup><col style={{width:'12%'}}/><col style={{width:'48%'}}/><col style={{width:'13%'}}/><col/></colgroup><tbody>
      <tr><th>거래처명 <em>*</em></th><td><input aria-label="거래처명" value={head.customer} onChange={setH('customer')}/></td><th>납기일자</th><td><input type="date" aria-label="납기일자" value={head.due_date} onChange={setH('due_date')}/></td></tr>
      <tr><th>프로젝트</th><td colSpan={3}><input aria-label="프로젝트" value={head.project} onChange={setH('project')}/></td></tr>
      <tr><th>비고</th><td colSpan={3}><input aria-label="비고" value={head.order_remark} onChange={setH('order_remark')}/></td></tr>
      <tr><th>특이사항</th><td colSpan={3} className="mes-lookup-order-note"><textarea aria-label="특이사항" rows={2} value={head.special_note} onChange={setH('special_note')}/></td></tr>
      <tr><th>거래처 담당자</th><td><input aria-label="거래처 담당자" value={head.customer_contact} onChange={setH('customer_contact')}/></td><th>당사 담당자</th><td><input aria-label="당사 담당자" value={head.our_contact} onChange={setH('our_contact')}/></td></tr>
      <tr><th>현장주소</th><td><input aria-label="현장주소" value={head.site_address} onChange={setH('site_address')}/></td><th>운임부담</th><td><input aria-label="운임부담" value={head.freight_terms} onChange={setH('freight_terms')}/></td></tr>
    </tbody></table>

    <div className="oe-lines-head"><strong>품목 {rows.filter(r=>!r.del).length}개</strong><small>생산 실적이 있는 품목은 삭제·단위 변경을 할 수 없고, 생산한 수량보다 적게 줄일 수 없습니다.</small></div>
    <div className="oe-scroll"><table className="oe-lines">
      <colgroup><col style={{width:'44px'}}/><col/><col style={{width:'11%'}}/><col style={{width:'6%'}}/><col style={{width:'7%'}}/><col style={{width:'6%'}}/><col style={{width:'74px'}}/><col style={{width:'8%'}}/><col style={{width:'172px'}}/><col style={{width:'14%'}}/><col style={{width:'76px'}}/></colgroup>
      <thead><tr><th>번호</th><th>품목명 *</th><th>규격</th><th>두께</th><th>표면처리</th><th>중량</th><th>단위</th><th>수량 *</th><th>공정</th><th>적요</th><th>삭제</th></tr></thead>
      <tbody>{rows.map(r=>{const rec=hasRecords(r);const m=minQty(r);const nm=r.item_name||(r.id?`${r.line_no}번`:'새 품목');
        return <tr key={r.key} className={(r.del?'is-deleted ':'')+(r.id?'':'is-new')}>
          <td className="oe-no">{r.id?r.line_no:<span className="oe-new-tag">새</span>}</td>
          <td><input aria-label={`${nm} 품목명`} value={r.item_name} disabled={r.del} onChange={e=>setR(r.key,{item_name:e.target.value})}/></td>
          <td><input aria-label={`${nm} 규격`} value={r.spec} disabled={r.del} onChange={e=>setR(r.key,{spec:e.target.value})}/></td>
          <td><input aria-label={`${nm} 두께`} value={r.thickness} disabled={r.del} onChange={e=>setR(r.key,{thickness:e.target.value})}/></td>
          <td><input aria-label={`${nm} 표면처리`} value={r.treatment} disabled={r.del} onChange={e=>setR(r.key,{treatment:e.target.value})}/></td>
          <td><input aria-label={`${nm} 중량`} value={r.item_weight} disabled={r.del} onChange={e=>setR(r.key,{item_weight:e.target.value})}/></td>
          <td><select aria-label={`${nm} 단위`} value={r.order_unit} disabled={r.del||rec} title={rec?'생산 실적이 있어 단위를 바꿀 수 없습니다':''} onChange={e=>setR(r.key,{order_unit:e.target.value})}>{UNITS.map(u=><option key={u}>{u}</option>)}</select></td>
          <td><input type="number" inputMode="decimal" step="any" min={m||0} aria-label={`${nm} 수량`} className={!r.del&&r.order_qty&&Number(r.order_qty)+1e-9<m?'is-bad':''} value={r.order_qty} disabled={r.del} onChange={e=>setR(r.key,{order_qty:e.target.value})}/>{m>0&&<small className="oe-min">생산 {m.toLocaleString()} 이상</small>}</td>
          <td><div className="oe-stages">{STAGES.filter(s=>choosable.has(s)||r.stages.includes(s)).map(s=>{const on=r.stages.includes(s);const locked=on&&doneOf(r,s)>0;
            return <button type="button" key={s} aria-pressed={on} aria-label={`${nm} ${names[s]||s}`} disabled={r.del||locked} title={locked?'생산 실적이 있어 뺄 수 없습니다':''} className={locked?'is-locked':''} onClick={()=>toggleStage(r,s)}>{names[s]||s}</button>;})}</div></td>
          <td><input aria-label={`${nm} 적요`} value={r.item_note} disabled={r.del} onChange={e=>setR(r.key,{item_note:e.target.value})}/></td>
          <td className="oe-del">{r.del
            ?<button type="button" className="oe-undo" onClick={()=>setR(r.key,{del:false})}>되돌리기</button>
            :<button type="button" className="oe-remove" aria-label={`${nm} 삭제`} disabled={rec} title={rec?'생산 실적이 있어 삭제할 수 없습니다':''} onClick={()=>r.id?setR(r.key,{del:true}):setRows(rs=>rs.filter(x=>x.key!==r.key))}>삭제</button>}</td>
        </tr>;})}</tbody>
    </table></div>
    <button type="button" className="oe-add" onClick={addRow}>+ 품목 추가</button>
    {tools}
  </div>;
}
