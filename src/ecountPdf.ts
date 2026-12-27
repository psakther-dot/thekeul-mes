// 이카운트 주문서 인쇄본(PDF로 저장)을 읽는다. 캡처와 달리 PDF 안에 글자가 그대로 들어 있어 글자 인식(추측) 없이 정확하다.
// 글자와 위치(pdfjs-dist getTextContent)로 머리 정보(라벨 오른쪽 값)와 품목 표(칸 이름 줄 아래)를 읽는다.
// 품목 표의 칸 경계는 쪽을 그림으로 그려 칸 이름 줄의 세로 선을 찾는다(왼쪽 정렬된 "16C"가 두께가 아닌 규격 칸에 들어가게).
// 인쇄 양식에 따라 칸이 다를 수 있어 칸 이름으로 찾는다. 기본 양식에는 품목코드·이카운트 주문NO·일자가 없다.
import {emptyHeader,emptyLine,type ImportHeader,type ImportLine} from './ecountPaste';

type Tok={s:string;x0:number;x1:number;y:number;h?:number};  // y: 글자 아래(기준선), h: 글자 높이
// 가로 선 찾기: x0~x1 폭을 90% 이상 지나는 가로 선의 y 목록(쪽 좌표). 그림을 못 그리면 빈 목록.
export type HLines=(x0:number,x1:number)=>number[];
const mid=(t:Tok)=>t.y-(t.h??10)/2;
// 한 칸 안의 글자들: 같은 높이끼리는 띄어 붙이고, 칸 안에서 줄이 꺾인 것은 붙여 쓴다("CDFVEOC4*1GP1." + "6", "(GI+주" + "황)")
// 줄이 꺾인 자리가 띄어쓰기였으면 되살린다("2HOLE SINGLE" + "BRACKET", 2026-12-27 "최대한짧게"):
//  * 영문·숫자끼리: 칸보다 긴 낱말만 중간에서 잘린다 → 앞줄에 이미 띄어쓰기가 있거나 칸에 자리가 남았으면 띄어쓰기
//  * 한글이 낀 자리: 글자 사이 어디서나 꺾이므로 자리가 남았을 때만 띄어쓰기. 자리가 없으면 같은 PDF의 다른 곳(near)에 띄어 쓴 표기가 있을 때만
//  * 괄호·하이픈·점 앞뒤에서 꺾인 것은 그대로 붙인다
export function lineGap(a:string,b:string,room:number,size:number,near=''):string{
 const x=a.slice(-1),y=b[0]??'',latin=/[A-Za-z0-9]/,word=/[A-Za-z0-9가-힣]/;
 if(!word.test(x)||!word.test(y))return '';
 if(latin.test(x)&&latin.test(y))return /\s/.test(a)||room>size?' ':'';
 if(room>size*1.4)return ' ';
 return near.includes(`${a.split(/\s+/).pop()} ${b.split(/\s+/)[0]}`)?' ':'';
}
function joinCell(ts:Tok[],right=0,near=''):string{
 const rows:Tok[][]=[];
 for(const t of [...ts].sort((a,b)=>a.y-b.y||a.x0-b.x0)){const r=rows.find(r=>Math.abs(r[0].y-t.y)<=3);if(r)r.push(t);else rows.push([t]);}
 // 이카운트 PDF 글꼴 탓에 O·Y 같은 글자 뒤에 가짜 띄어쓰기가 붙어 "(5Y )"처럼 닫는 괄호 앞에 빈칸이 생긴다 → 그 빈칸만 뺀다
 let out='',prev='',end=0,size=10;
 for(const r of rows){
  const text=r.sort((a,b)=>a.x0-b.x0).map(t=>t.s.trim()).join(' ');
  if(!text)continue;
  out+=(prev?lineGap(prev,text,right-end,size,near):'')+text;
  prev=text;end=Math.max(...r.map(t=>t.x1));size=r[0].h??10;
 }
 return out.replace(/\s+\)/g,')').trim();
}
const squash=(s:string)=>s.replace(/\s+/g,'');

// 머리 정보 라벨(인쇄 양식 글자) → 칸
const headLabels:[string,keyof ImportHeader|'ourOrCustomerContact'][]=[
 ['거래처명','customer'],['거래처','customer'],['담당자','ourOrCustomerContact'],['거래처담당자(삼인)','ourContact'],['주문담당자(매출처)','customerContact'],
 ['납기일자','due'],['일자','date'],['비고','remark'],['특이사항','special'],['프로젝트','project'],['운임부담여부','freight'],['현장주소','address'],
 ['주문NO.','number'],['주문NO','number'],['주문No.','number'],['발주번호','po'],['출하창고','warehouse'],['발주서등록','purchase'],
];
// 품목 표 칸 이름 → 칸
const lineHeads:[string,keyof ImportLine|null][]=[
 ['품목코드','code'],['품목명','name'],['규격','spec'],['두께','thickness'],['중량','weight'],['단위','unit'],['수량','qty'],['단가','price'],
 ['납기일자','due'],['적요','note'],['순번',null],['공급가액',null],['부가세',null],['합계금액',null],['합계',null],
];

// "12/10(목)"처럼 연도가 없으면: 발주일(orderDate)을 알면 발주일 두 달 전부터 열 달 뒤 사이의 연도로, 모르면 오늘과 가장 가까운 연도로
// (2026-12-27: 오래된 발주서 2026-06-08의 납기 "06/19"가 오늘과 가까운 2027년으로 읽히던 것)
export function pdfDate(v:string,today=new Date(),orderDate=''):string{
 const full=/(\d{4})\s*[-/.년]\s*(\d{1,2})\s*[-/.월]\s*(\d{1,2})/.exec(v);
 if(full)return `${full[1]}-${full[2].padStart(2,'0')}-${full[3].padStart(2,'0')}`;
 const md=/(\d{1,2})\s*[/.월]\s*(\d{1,2})/.exec(v);
 if(!md)return '';
 const m=Number(md[1]),d=Number(md[2]);if(m<1||m>12||d<1||d>31)return '';
 const base=/^(\d{4})-(\d{2})-(\d{2})$/.exec(orderDate);
 if(base){
  const from=new Date(Number(base[1]),Number(base[2])-1,Number(base[3])-60);
  const y=new Date(from.getFullYear(),m-1,d)<from?from.getFullYear()+1:from.getFullYear();
  return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
 }
 const y0=today.getFullYear();
 const best=[y0-1,y0,y0+1].map(y=>({y,diff:Math.abs(new Date(y,m-1,d).getTime()-today.getTime())})).sort((a,b)=>a.diff-b.diff)[0].y;
 return `${best}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}

// 글자 목록 → 머리 정보
export function pdfHeader(toks:Tok[],pageWidth:number,hlines?:HLines):{header:ImportHeader;found:string[]}{
 let dueRaw='';
 const header=emptyHeader();const found:string[]=[];
 const isLabel=(t:Tok)=>headLabels.some(([l])=>squash(t.s)===squash(l));
 const labels=toks.filter(isLabel);
 // 제목 줄 "(발주 NO.261210-109)" = 발주번호
 const all=toks.map(t=>t.s).join(' ');
 const po=/발주\s*N[Oo]\.?\s*([0-9A-Za-z][0-9A-Za-z-]*)/.exec(all);
 if(po){header.po=po[1];found.push('po');}
 // 제목 줄 "(주문서 NO.202612-116)" = 이카운트 주문NO(사용자가 인쇄 양식 위쪽에 넣음)
 const no=/주문서?\s*N[Oo]\.?\s*([0-9A-Za-z][0-9A-Za-z-]*)/.exec(all);
 if(no){header.number=no[1];found.push('number');}
 // 제목 줄 괄호 묶음 "(일자 2026/12/11) (프로젝트 코드 00086) (발주서등록 박재훈) (출하창고 1000 화성본사)"(사용자가 인쇄 양식 위쪽에 넣음)
 // 첫 라벨(거래처명 등) 위의 글자만 본다(품목명 "(5Y)" 같은 괄호와 섞이지 않게)
 const topY=Math.min(...labels.map(l=>l.y),Infinity);
 const title=toks.filter(t=>t.y<topY-5).sort((a,b)=>a.y-b.y||a.x0-b.x0).map(t=>t.s).join(' ');
 const titleKeys:[string,'date'|'projectCode'|'purchase'|'warehouse'][]=[['프로젝트코드','projectCode'],['일자','date'],['발주서등록','purchase'],['출하창고','warehouse']];
 for(const m of title.matchAll(/\(([^()]*)\)/g)){
  const g=m[1].trim(),hit=titleKeys.find(([l])=>squash(g).startsWith(l));
  if(!hit||header[hit[1]])continue;
  const v=g.replace(new RegExp('^'+[...hit[0]].join('\\s*')),'').trim();
  if(!v)continue;
  if(hit[1]==='date'){const d=pdfDate(v);if(!d)continue;header.date=d;}
  // 코드 칸(프로젝트 코드·출하창고 "1000 화성본사")은 앞의 코드만(이카운트 붙여넣기와 같게)
  else if(hit[1]==='projectCode'||hit[1]==='warehouse'){const c=/^[0-9A-Za-z][0-9A-Za-z_-]*/.exec(v);header[hit[1]]=c?c[0]:v;}
  else header[hit[1]]=v;
  found.push(hit[1]);
 }
 // 전표 번호 = 이카운트 일자 칸 "2026/12/24 - 6"의 6(판매를 넘길 때 원래 주문서와 연결, 2026-12-27). 인쇄 양식 위쪽에 "일자-No."가 찍혀 있을 때만
 const slip=/(?:^|[(\s])(?:전표|주문)?\s*일자\s*(?:-\s*N[Oo]\.?)?\s*:?\s*(\d{4})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*-\s*(\d{1,5})(?!\d)/.exec(title);
 if(slip){header.slipNo=String(Number(slip[4]));header.date=`${slip[1]}-${slip[2].padStart(2,'0')}-${slip[3].padStart(2,'0')}`;found.push('slipNo');}
 for(const L of labels){
  const key=headLabels.find(([l])=>squash(L.s)===squash(l))![1];
  // 값 범위: 같은 단(왼쪽 x가 비슷한) 위·아래 라벨과의 가운데까지, 오른쪽은 같은 높이의 다음 라벨 앞까지
  const col=labels.filter(o=>o!==L&&Math.abs(o.x0-L.x0)<70);
  const above=col.filter(o=>o.y<L.y).map(o=>o.y).sort((a,b)=>b-a)[0],below=col.filter(o=>o.y>L.y).map(o=>o.y).sort((a,b)=>a-b)[0];
  let top=above!==undefined?(above+L.y)/2:L.y-12,bot=below!==undefined?(below+L.y)/2:L.y+12;
  // 표 선이 있으면 라벨 칸의 위·아래 가로 선을 경계로(여러 줄 특이사항의 마지막 줄이 아래 칸으로 넘어가지 않게)
  if(hlines){
   const yc=mid(L),hl=hlines(L.x0,L.x1);
   const up=hl.filter(y=>y<yc).sort((a,b)=>b-a)[0],dn=hl.filter(y=>y>yc).sort((a,b)=>a-b)[0];
   if(up!==undefined&&dn!==undefined&&dn-up<200){top=up;bot=dn;}
  }
  const inBand=(t:Tok)=>hlines?mid(t)>top&&mid(t)<bot:t.y>top&&t.y<=bot;
  const right=labels.filter(o=>o.x0>L.x1&&inBand(o)).map(o=>o.x0).sort((a,b)=>a-b)[0]??Infinity;
  const vals=toks.filter(t=>!isLabel(t)&&t.x0>=L.x1-1&&t.x0<right&&inBand(t)).sort((a,b)=>a.y-b.y||a.x0-b.x0);
  const rows:string[]=[];let lastY=-99;
  for(const t of vals){if(Math.abs(t.y-lastY)>3)rows.push(t.s.trim());else rows[rows.length-1]+=' '+t.s.trim();lastY=t.y;}
  const v=rows.filter(Boolean).join(key==='special'||key==='address'?'\n':' ').trim();
  if(!v)continue;
  const k:keyof ImportHeader=key==='ourOrCustomerContact'?(L.x0>pageWidth/2||/\d{2,3}-\d{3,4}-\d{4}/.test(v)&&!header.ourContact?'ourContact':'customerContact'):key;
  if(header[k])continue;
  if(k==='due'||k==='date'){const d=pdfDate(v);if(!d)continue;header[k]=d;if(k==='due')dueRaw=v;}
  else header[k]=v;
  found.push(k);
 }
 if(dueRaw&&header.date)header.due=pdfDate(dueRaw,undefined,header.date); // 발주일은 납기보다 뒤에 읽힐 수 있어 다 읽고 나서
 return {header,found};
}

// 글자 목록 + 칸 경계(세로 선 x) → 품목
export function pdfLines(toks:Tok[],vlines:(y:number)=>number[],hlines?:HLines,orderDate='',near=''):ImportLine[]{
 const out:ImportLine[]=[];
 // 칸 이름 줄: 품목 칸 이름이 3개 이상 같은 높이에 있는 줄
 const heads=toks.filter(t=>lineHeads.some(([h])=>squash(t.s)===h));
 // 같은 줄인데 높이가 1~2 차이 나는 칸 이름(329·330)은 한 줄로
 const rowsY:number[]=[];for(const y of heads.map(h=>Math.round(h.y)).sort((a,b)=>a-b))if(!rowsY.length||y-rowsY[rowsY.length-1]>3)rowsY.push(y);
 for(const hy of rowsY){
  const hrow=heads.filter(h=>Math.abs(h.y-hy)<=3).sort((a,b)=>a.x0-b.x0);
  if(hrow.length<3)continue;
  // 칸 경계: 그림에서 찾은 세로 선. 못 찾으면 이웃 칸 이름 사이 가운데.
  let xs=vlines(hy);
  if(xs.length<hrow.length+1){
   xs=[hrow[0].x0-6,...hrow.slice(1).map((h,i)=>(hrow[i].x1+h.x0)/2),hrow[hrow.length-1].x1+30];
  }
  const cols=hrow.map(h=>{const c=(h.x0+h.x1)/2;const l=[...xs].reverse().find(x=>x<=c)??h.x0-4,r=xs.find(x=>x>c)??h.x1+4;return {field:lineHeads.find(([n])=>n===squash(h.s))![1],l,r};});
  // 칸 이름 줄 아래 줄들: "총합계" 또는 다음 칸 이름 줄까지
  const nextHead=rowsY.filter(y=>y>hy+3).sort((a,b)=>a-b)[0]??Infinity;
  const body=toks.filter(t=>t.y>hy+3&&t.y<nextHead-3&&t.x0>=cols[0].l-2&&t.x1<=cols[cols.length-1].r+2);
  const ends=body.filter(t=>/^(총)?합계$/.test(squash(t.s))).map(t=>t.y);
  const stop=ends.length?Math.min(...ends):Infinity;
  // 줄 나누기: 표의 가로 선 사이를 한 줄로(칸 안에서 두 줄로 꺾인 품목명·품목코드도 한 줄). 선이 없으면 글자 높이로.
  const hl=hlines?hlines(cols[0].l,cols[cols.length-1].r).filter(y=>y>hy-2&&y<(stop===Infinity?Infinity:stop+2)):[];
  const groups:Tok[][]=[];
  if(hl.length>=2){
   for(let i=0;i+1<hl.length;i++){const g=body.filter(t=>t.y<stop-2&&mid(t)>hl[i]&&mid(t)<hl[i+1]);if(g.length)groups.push(g);}
  }else{
   const ys=[...new Set(body.filter(t=>t.y<stop-2).map(t=>Math.round(t.y)))].sort((a,b)=>a-b);
   const used=new Set<number>();
   for(const y of ys){if(used.has(y))continue;const row=body.filter(t=>Math.abs(t.y-y)<=3);row.forEach(t=>used.add(Math.round(t.y)));groups.push(row);}
  }
  for(const row of groups){
   const l=emptyLine();
   for(const c of cols){
    if(!c.field)continue;
    const v=joinCell(row.filter(t=>{const cx=(t.x0+t.x1)/2;return cx>c.l&&cx<c.r;}),c.r,near);
    if(v)l[c.field]=v;
   }
   // 길이 표시 앞은 붙여 쓴다: "MEGA TEC TRAY -L600(GI+N9.0)" → "MEGA TEC TRAY-L600(GI+N9.0)"(2026-12-27 사용자 확인)
   l.name=l.name.replace(/\s+-(?=L\d)/g,'-');
   l.code=l.code.replace(/\s+/g,'');
   l.qty=l.qty.replace(/[,\s]/g,'');l.price=l.price.replace(/[,\s]/g,'');l.weight=l.weight.replace(/[,\s]/g,'');
   l.unit=l.unit.trim().toUpperCase();l.due=l.due?pdfDate(l.due,undefined,orderDate):'';
   if(l.name.trim()||l.code.trim())out.push(l);
  }
 }
 return out;
}

// 가짜 띄어쓰기 없애기(2026-12-27 사용자 지적 "HO R TEE", "JO INER"): 이카운트 PDF는 글자를 하나씩 놓아서, 폭이 넓은 O·W·Y 뒤의 간격을
// pdf.js가 띄어쓰기로 잘못 본다. 진짜 띄어쓰기는 PDF에 빈칸 글자가 따로 있으므로(raw = 그려진 글자를 순서대로 이은 것), 그 빈칸만 남긴다.
// raw에서 같은 글자를 못 찾으면 읽은 그대로 둔다.
export function realSpaces(strs:string[],raw:string):string[]{
 const at:number[]=[];let flat='';
 for(let i=0;i<raw.length;i++)if(!/\s/.test(raw[i])){at.push(i);flat+=raw[i];}
 let pos=0;
 return strs.map(s=>{
  const q=s.replace(/\s+/g,'');if(!q)return s;
  const k=flat.startsWith(q,pos)?pos:flat.indexOf(q,pos);
  if(k<0)return s;
  pos=k+q.length;
  return raw.slice(at[k],at[pos-1]+1).replace(/\s+/g,' ');
 });
}

// ── 브라우저: PDF 파일 → 글자·세로 선 ──
export type PdfOrder={header:ImportHeader;found:string[];lines:ImportLine[];pages:number[]};
// 한 PDF에 주문서 여러 개(이카운트에서 여러 주문을 골라 한 번에 인쇄)가 들어 있을 수 있다.
// 쪽마다 머리 정보를 읽어 앞 쪽과 다른 주문이면 새 주문, 같은 주문이거나 머리 정보가 없는 쪽(품목이 넘어간 쪽)은 앞 주문에 품목을 붙인다.
// 같은 주문인지는 주문서 NO(이카운트 주문NO)로 본다 — 이카운트에서 발주번호가 같은 다른 주문이 있었다(2026-12-13, 휘·성진전기금속 261211-120).
// 주문서 NO가 없는 양식이면 발주번호로 본다.
export function sameEcountOrder(a:ImportHeader,b:ImportHeader):boolean{
 if(a.number&&b.number)return a.number===b.number;
 if(a.po&&b.po)return a.po===b.po;
 return false;
}
export async function readEcountPdf(file:Blob):Promise<PdfOrder[]>{
 const pdfjs=await import('pdfjs-dist');
 // @ts-ignore Vite가 작업용 스크립트 주소로 바꿔 준다
 pdfjs.GlobalWorkerOptions.workerSrc=(await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
 const doc=await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
 const orders:PdfOrder[]=[];
 let near=''; // 지금까지 읽은 쪽의 글(칸에서 꺾인 띄어쓰기 확인용)
 for(let p=1;p<=doc.numPages;p++){
  const page=await doc.getPage(p);
  const vp=page.getViewport({scale:1});
  const tc=await page.getTextContent();
  // 그려진 글자를 순서대로 이어 진짜 빈칸만 확인한다(실패하면 읽은 그대로)
  let raw='';
  try{const ol=await page.getOperatorList();ol.fnArray.forEach((f:number,i:number)=>{if(f===pdfjs.OPS.showText)for(const g of ol.argsArray[i][0])if(g&&typeof g==='object')raw+=g.unicode??'';});}catch{raw='';}
  const items=tc.items as {str?:string;transform?:number[];width?:number}[];
  const fixed=realSpaces(items.map(i=>i.str??''),raw);
  const toks:Tok[]=items.map((i,n)=>({...i,str:fixed[n]}))
   .filter(i=>i.str&&i.str.trim()&&i.transform)
   .map(i=>({s:i.str!,x0:i.transform![4],x1:i.transform![4]+(i.width??0),y:vp.height-i.transform![5],h:(i as {height?:number}).height||Math.abs(i.transform![3])||10}));
  if(!toks.length)continue;
  near+='\n'+toks.map(t=>t.s).join('\n');
  // 칸·줄 경계 찾기용으로 쪽을 2배로 그린다
  const k=2,v2=page.getViewport({scale:k}),cv=document.createElement('canvas');cv.width=Math.ceil(v2.width);cv.height=Math.ceil(v2.height);
  const cx=cv.getContext('2d',{willReadFrequently:true})!;cx.fillStyle='#fff';cx.fillRect(0,0,cv.width,cv.height);
  let img:Uint8ClampedArray|null=null;
  try{await page.render({canvasContext:cx,canvas:cv,viewport:v2} as never).promise;img=cx.getImageData(0,0,cv.width,cv.height).data;}catch{/* 그리기 실패: 칸 이름 위치로 대신 */}
  const vlines=(y:number)=>{
   if(!img)return [];
   const W=cv.width,y0=Math.round((y-6)*k),y1=Math.round((y+4)*k),xs:number[]=[];
   for(let x=0;x<W;x++){let c=0;for(let yy=y0;yy<y1;yy++){const i=(yy*W+x)*4;if(img[i]*.299+img[i+1]*.587+img[i+2]*.114<200)c++;}if(c>=(y1-y0)*.9)xs.push(x/k);}
   const out:number[]=[];for(const x of xs)if(!out.length||x-out[out.length-1]>2)out.push(x);else out[out.length-1]=(out[out.length-1]+x)/2;
   return out;
  };
  const hlines:HLines|undefined=img?(x0,x1)=>{
   const W=cv.width,a=Math.max(0,Math.round(x0*k)),b=Math.min(W,Math.round(x1*k)),ys:number[]=[];
   if(b-a<4)return [];
   for(let y=0;y<cv.height;y++){let c=0;for(let x=a;x<b;x++){const i=(y*W+x)*4;if(img![i]*.299+img![i+1]*.587+img![i+2]*.114<200)c++;}if(c>=(b-a)*.9)ys.push(y/k);}
   const out:number[]=[];for(const y of ys)if(!out.length||y-out[out.length-1]>2)out.push(y);else out[out.length-1]=(out[out.length-1]+y)/2;
   return out;
  }:undefined;
  const h=pdfHeader(toks,vp.width,hlines),ls=pdfLines(toks,vlines,hlines,h.header.date||orders[orders.length-1]?.header.date||'',near);
  const last=orders[orders.length-1];
  const isNew=!last||(!!(h.header.po||h.header.number)&&!sameEcountOrder(h.header,last.header));
  if(isNew)orders.push({header:h.found.length?h.header:emptyHeader(),found:h.found,lines:ls,pages:[p]});
  else{last.lines.push(...ls);last.pages.push(p);}
 }
 if(!orders.some(o=>o.found.length||o.lines.length))throw new Error('PDF에서 글자를 찾지 못했습니다. 이카운트 주문서 인쇄 화면에서 "PDF로 저장"한 파일인지 확인하세요(그림으로 된 PDF는 읽을 수 없습니다).');
 return orders.filter(o=>o.found.length||o.lines.length);
}
