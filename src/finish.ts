// 후처리(도금·도장) 자동 구분 — 품목명 표기로 판단한다(2026-12-16). 화면에서 직접 바꾼 값(mes_finish_kinds)이 있으면 그 값이 우선.
//  도금: H.D.G, 도금 / 도장: 분체·도장, 괄호 안의 색(회색·청색·5Y·아이보리·LT YELLOW·RAL… )
//  나머지(GI만 있는 것, P/M, SUS, 아연, 표기 없음)는 후처리 없음
// both = 도금한 뒤 도장(2026-12-27). H.D.G와 색상·분체가 함께 적힌 품목
export type FinishKind='plate'|'paint'|'both'|'none';
export const finishName:Record<FinishKind,string>={plate:'도금',paint:'도장',both:'도금 + 도장',none:'없음'};
// 업체(2026-12-16 사용자 지정). '기타'는 업체명을 직접 적을 수 있다. 분체사업부는 같은 회사의 다른 사업장
export const finishVendors:Record<'plate'|'paint',string[]>={plate:['한진금속','군자산업','지테크','기타'],paint:['분체사업부']};

const color=/색$|^5Y|^RAL\d|^N\d(\.\d)?$|주황|노랑|검정|아이보리|베이지|그레이|블랙|화이트|실버|브라운|YELLOW|IVORY|GR[AE]Y|BLACK|WHITE|BLUE|GREEN/;
export function autoFinish(name?:string|null,treatment?:string|null):{kind:FinishKind;color:string}{
 // 이카운트 자료에 'LTY ELLO W'처럼 띄어쓰기가 깨진 것이 있어 공백을 없애고 본다
 const n=String(name||'').replace(/\s+/g,'').toUpperCase(),t=String(treatment||'').replace(/\s+/g,'').toUpperCase();
 const plate=/H\.?D\.?G|도금/.test(n+' '+t);
 for(const group of [...n.matchAll(/\(([^)]*)\)/g)].map(m=>m[1]).concat(t))for(const part of group.split(/[+,]/))if(color.test(part))return {kind:plate?'both':'paint',color:part};
 if(/분체|도장/.test(n+' '+t))return {kind:plate?'both':'paint',color:'분체'};
 return {kind:plate?'plate':'none',color:''};
}

// list_mes_finish 응답(20261227090000_finish_defects.sql). sent.qty = 해결된 수량(보낸 것 - 불량 - 분실 + 안 보내도 됨)
export type FinishReceipt={id:string;qty:number;bad?:number;lost?:number;received_on:string;note:string;by:string};
export type FinishShipment={id:string;line_id:string;kind:'plate'|'paint';vendor:string;qty:number;got:number;good?:number;bad?:number;lost?:number;sent_on:string;last_on:string|null;note:string;by:string;receipts:FinishReceipt[]};
export type FinishSent={line_id:string;kind:string;qty:number;gross?:number;good?:number;bad?:number;lost?:number};
export type FinishSkip={id:string;line_id:string;kind:'plate'|'paint';qty:number;on:string;by:string};
export type FinishData={can_manage:boolean;kinds:Record<string,FinishKind>;sent:FinishSent[];skips?:FinishSkip[];shipments:FinishShipment[]};
type FinishLine={id:string;item_name:string;treatment?:string|null;order_qty:number};
export type FinishDue<L>={key:string;l:L;kind:'plate'|'paint';set:FinishKind;color:string;left:number;bad:number;lost:number;next:boolean};

const r3=(n:number)=>Math.round(n*1000)/1000;
export const finishKindOf=(kinds:Record<string,FinishKind>,l:FinishLine)=>{const auto=autoFinish(l.item_name,l.treatment),kind=kinds[l.id]||auto.kind;return {kind,color:kind==='paint'||kind==='both'?auto.color:''};};
// 아직 보내야 할 것. 후처리 관리·대시보드·출고요청 알림이 같은 기준을 쓴다.
//  불량·분실 수량은 다시 나오고, 도금 + 도장은 도금에서 정상으로 돌아온 수량만큼만 도장 차례로 나온다.
export function finishDue<L extends FinishLine>(data:Pick<FinishData,'kinds'|'sent'>,lines:L[]):FinishDue<L>[]{
 const sent=new Map(data.sent.map(x=>[x.line_id+':'+x.kind,x]));
 return lines.flatMap(l=>{const {kind:set,color}=finishKindOf(data.kinds,l);if(set==='none')return [];
  return (set==='both'?['plate','paint'] as const:[set]).flatMap(kind=>{
   const next=set==='both'&&kind==='paint',x=sent.get(l.id+':'+kind),qty=Number(x?.qty||0),gross=Number(x?.gross??qty),bad=Number(x?.bad||0),lost=Number(x?.lost||0);
   const need=next?Math.min(Number(l.order_qty),Number(sent.get(l.id+':plate')?.good||0)):Number(l.order_qty),left=r3(need-qty);
   if(left<=0)return [];
   // 남은 것 중 한 번도 안 보낸 수량을 뺀 나머지가 다시 보낼 것(분실분은 새로 만들어야 하니 나중에 남는 것으로 본다)
   const again=Math.min(left,Math.max(0,r3(left-Math.max(0,need-gross-(qty-(gross-bad-lost)))))),lostLeft=Math.min(lost,again);
   return [{key:l.id+':'+kind,l,kind,set,color:kind==='paint'?color:'',left,bad:r3(Math.min(bad,again-lostLeft)),lost:lostLeft,next}];});});
}
