import './navMenu.css';
// 왼쪽 메뉴 묶음(2026-12-27 사용자 선택 시안 A+B 2번, docs/mockup/side-menu.html): 제목(발주서·생산·출하·판매·구매·재고)을 누르면 접힌다.
// 운영 대시보드·업무요청은 맨 위에 따로, 어느 묶음에도 없는 메뉴는 "더보기"로 간다.
export type NavGroup={id:string;name:string;tabs:string[]};
const GROUPS:NavGroup[]=[
 {id:'order',name:'발주서',tabs:['order_import','lookup']},
 {id:'prod',name:'생산',tabs:['work','finish','outsource','prod_status','daily']},
 {id:'ship',name:'출하',tabs:['dispatch','dispatch_stats']},
 {id:'sale',name:'판매',tabs:['dispatch_sales']},
 {id:'buy',name:'구매',tabs:['purchase','purchase_po','purchase_vendor','purchase_stats']},
 {id:'stock',name:'재고',tabs:['stock','stock_items']}];
export const groupOf=(t:string)=>GROUPS.find(g=>g.tabs.includes(t))?.id||'';
// 볼 수 있는 메뉴(tabs)와 관리자가 정한 순서 → 묶음. 순서를 안 정한 묶음·메뉴는 기본 순서로 뒤에 붙는다. 볼 메뉴가 없는 묶음은 나오지 않는다.
export function navLayout(tabs:string[],order:string[]|null):{top:string[];groups:NavGroup[];more:string[]}{
 const rank=(t:string)=>{const i=(order||[]).indexOf(t);return i<0?1000:i;};
 const sort=(l:string[])=>[...l].sort((a,b)=>rank(a)-rank(b));
 const groups=GROUPS.map(g=>({...g,tabs:sort(g.tabs.filter(t=>tabs.includes(t)))})).filter(g=>g.tabs.length);
 groups.sort((a,b)=>rank(a.tabs[0])-rank(b.tabs[0]));
 return {top:['insights','tasks'].filter(t=>tabs.includes(t)),groups,more:sort(tabs.filter(t=>t!=='insights'&&t!=='tasks'&&!groupOf(t)))};
}
export const navFlat=(n:{top:string[];groups:NavGroup[];more:string[]})=>[...n.top,...n.groups.flatMap(g=>g.tabs),...n.more];
// 접어 둔 묶음(이 브라우저에 기억). 처음에는 구매·재고만 접혀 있다.
const KEY='mes-nav-closed';
export const loadClosed=():string[]=>{try{const v=JSON.parse(localStorage.getItem(KEY)||'null');return Array.isArray(v)?v:['buy','stock'];}catch{return ['buy','stock'];}};
export const saveClosed=(v:string[])=>{try{localStorage.setItem(KEY,JSON.stringify(v));}catch{/* 저장 못 해도 화면은 그대로 */}};
