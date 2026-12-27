// 직원 계정별 권한(2026-12-27 시안 user-accounts A). 권한 이름은 DB의 mes_perm_codes()와 같아야 한다.
// 화면에서 숨기는 것과 별개로 저장·금액 읽기는 DB(has_mes_perm)가 막는다.
export type Perm='order.view'|'order.price'|'order.create'|'order.edit'|'order.instruct'|'work.view'|'work.done'|'work.print'|'dispatch.view'|'dispatch.request'|'dispatch.handle'|'dispatch.invoice'|'dispatch.stats'|'dispatch.sales'|'finish.view'|'finish.move'|'purchase.view'|'purchase.request'|'purchase.order'|'purchase.vendor'|'purchase.stats'|'stock.view'|'stock.move'|'stock.items'|'dash.view'|'cal.view'|'admin.delete';
export type PermGroup={name:string;sub?:string;view?:Perm;items:[Perm,string,string][]};
export const PERM_GROUPS:PermGroup[]=[
 {name:'발주서',view:'order.view',items:[['order.view','조회','발주서 조회 메뉴'],['order.price','금액 보기','단가·공급가액·부가세, 거래명세서 금액'],['order.create','등록','발주서 등록'],['order.edit','수정·취소','발주서 고치기, 발주 취소·취소 해제, 임시저장'],['order.instruct','작업지시 내리기','작업지시, 작업지시 취소']]},
 {name:'작업지시서',view:'work.view',items:[['work.view','보기','작업지시서 메뉴'],['work.done','완료 체크','품목 완료하기·되돌리기'],['work.print','인쇄','작업지시서 인쇄']]},
 {name:'출고관리',view:'dispatch.view',items:[['dispatch.view','보기','출고요청 목록'],['dispatch.request','출고요청 올리기','출고요청 등록·수정·취소'],['dispatch.handle','출고 처리','출고팀 확인, 상차 확인, 출고완료, 되돌리기(3일 안)'],['dispatch.invoice','거래명세서 인쇄','금액은 발주서 금액 보기도 켜야 나옴'],['dispatch.stats','출고 현황','월별 출고 건수·운임'],['dispatch.sales','판매 넘기기','출고완료를 이카운트 판매 자료로. 발주서 금액 보기도 켜야 나옴']]},
 {name:'후처리',sub:'도금·도장',view:'finish.view',items:[['finish.view','보기','후처리 관리 메뉴'],['finish.move','보내기·입고','업체로 보내기, 입고, 취소']]},
 {name:'구매',view:'purchase.view',items:[['purchase.view','보기','구매요청 목록'],['purchase.request','구매요청 올리기','발주서 품목·재고 보충 구매요청'],['purchase.order','구매발주·입고','구매발주서 만들기, 입고, 요청 고치기'],['purchase.vendor','구매처 관리','구매처 추가·수정·숨기기'],['purchase.stats','구매 현황·금액','월별 구매 금액']]},
 {name:'재고·품목',view:'stock.view',items:[['stock.view','보기','재고관리 메뉴'],['stock.move','수량 바꾸기','입고·출고·조정'],['stock.items','품목 관리','재고 사용 켜기, 품목 정보 고치기']]},
 {name:'기타',items:[['dash.view','운영 대시보드',''],['cal.view','캘린더','']]},
 {name:'주의',sub:'되돌릴 수 없음',items:[['admin.delete','삭제하기','발주서·출고요청을 통째로 삭제']]}];
export const ALL_PERMS:Perm[]=PERM_GROUPS.flatMap(g=>g.items.map(i=>i[0]));
export const permName=(p:string)=>{for(const g of PERM_GROUPS)for(const i of g.items)if(i[0]===p)return g.name==='기타'||g.name==='주의'?i[1]:g.name+' '+i[1];return p;};
const BASE:Perm[]=['order.view','work.view','work.print','dispatch.view','finish.view','stock.view','dash.view','cal.view'];
const of=(...g:string[])=>PERM_GROUPS.filter(x=>g.includes(x.name)).flatMap(x=>x.items.map(i=>i[0]));
const uniq=(l:Perm[])=>ALL_PERMS.filter(p=>l.includes(p));
export const DEPTS:Record<string,Perm[]>={
 '대표':uniq([...BASE,'order.price','dispatch.invoice','dispatch.stats','purchase.view','purchase.stats']),
 '영업부':uniq([...BASE,...of('발주서'),'dispatch.request','dispatch.invoice','dispatch.stats','dispatch.sales','purchase.view','purchase.request']),
 '생산부':uniq([...BASE,'order.instruct',...of('작업지시서','후처리','구매','재고·품목'),'dispatch.stats']),
 '출하':uniq([...BASE,...of('작업지시서','출고관리','후처리').filter(p=>p!=='dispatch.sales')]),
 '구매부':uniq([...BASE,...of('구매','재고·품목')]),
 '경영관리부':uniq([...BASE,'order.price','dispatch.invoice','dispatch.stats','dispatch.sales','purchase.view','purchase.stats'])};
// 예전 직책 계정(perms가 비어 있음)의 권한 = DB mes_role_perms
const ROLE:Record<string,Perm[]>={
 sales:[...of('발주서'),'work.view','work.print','dispatch.view','dispatch.request','dispatch.invoice','dispatch.stats','dispatch.sales','finish.view','purchase.view','purchase.request',...of('재고·품목','기타')],
 production:['order.view','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.invoice','dispatch.stats',...of('후처리','구매','재고·품목','기타')],
 worker:['order.view','work.view','work.print','dispatch.view','dispatch.invoice','finish.view','dash.view','cal.view']};
export function permsOf(p:{role:string;perms?:string[]|null}|null,handler:boolean):Set<string>{
 if(!p)return new Set();if(p.role==='admin')return new Set(ALL_PERMS);if(p.perms)return new Set(p.perms);
 return new Set([...(ROLE[p.role]||[]),...(handler&&ROLE[p.role]?['work.done','dispatch.handle','finish.move']:[])]);
}
// 직원은 이메일 대신 짧은 아이디로 로그인한다(DB create_mes_account와 같은 규칙)
export const LOGIN_DOMAIN='@mes.local';
export const loginEmail=(v:string)=>{const t=v.trim();return t.includes('@')?t:t.toLowerCase()+LOGIN_DOMAIN;};
export const loginName=(e?:string|null)=>String(e||'').endsWith(LOGIN_DOMAIN)?String(e).slice(0,-LOGIN_DOMAIN.length):String(e||'');
