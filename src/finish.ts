// 후처리(도금·도장) 자동 구분 — 품목명 표기로 판단한다(2026-12-16). 화면에서 직접 바꾼 값(mes_finish_kinds)이 있으면 그 값이 우선.
//  도금: H.D.G, 도금 / 도장: 분체·도장, 괄호 안의 색(회색·청색·5Y·아이보리·LT YELLOW·RAL… )
//  나머지(GI만 있는 것, P/M, SUS, 아연, 표기 없음)는 후처리 없음
export type FinishKind='plate'|'paint'|'none';
export const finishName:Record<FinishKind,string>={plate:'도금',paint:'도장',none:'없음'};
// 업체(2026-12-16 사용자 지정). '기타'는 업체명을 직접 적을 수 있다. 분체사업부는 같은 회사의 다른 사업장
export const finishVendors:Record<'plate'|'paint',string[]>={plate:['한진금속','군자산업','지테크','기타'],paint:['분체사업부']};

const color=/색$|^5Y|^RAL\d|^N\d(\.\d)?$|주황|노랑|검정|아이보리|베이지|그레이|블랙|화이트|실버|브라운|YELLOW|IVORY|GR[AE]Y|BLACK|WHITE|BLUE|GREEN/;
export function autoFinish(name?:string|null,treatment?:string|null):{kind:FinishKind;color:string}{
 // 이카운트 자료에 'LTY ELLO W'처럼 띄어쓰기가 깨진 것이 있어 공백을 없애고 본다
 const n=String(name||'').replace(/\s+/g,'').toUpperCase(),t=String(treatment||'').replace(/\s+/g,'').toUpperCase();
 if(/H\.?D\.?G|도금/.test(n+' '+t))return {kind:'plate',color:''};
 for(const group of [...n.matchAll(/\(([^)]*)\)/g)].map(m=>m[1]).concat(t))for(const part of group.split(/[+,]/))if(color.test(part))return {kind:'paint',color:part};
 if(/분체|도장/.test(n+' '+t))return {kind:'paint',color:'분체'};
 return {kind:'none',color:''};
}
