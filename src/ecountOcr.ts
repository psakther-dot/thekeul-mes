// 이카운트 주문수정 화면 캡처(이미지)에서 품목 표를 읽는다(글자 인식, OCR).
// 주문수정 화면의 품목 칸은 복사가 안 되므로 캡처를 쓴다. 인식은 브라우저 안에서 하고 이미지는 밖으로 보내지 않는다
// (처음 한 번 글자 인식 데이터만 내려받는다).
// 방법: 1) 화면 전체를 읽어 칸 이름 줄(품목코드·품목명·규격…)을 찾고 2) 표의 회색 칸 선으로 칸·줄 위치를 잡은 뒤
//       3) 칸마다 잘라 크게 키워 따로 읽는다(한 번에 읽으면 칸이 밀리고 코드 글자가 틀리기 쉽다).
import {emptyLine,type ImportLine} from './ecountPaste';

export type Gray={w:number;h:number;d:Uint8ClampedArray};
export type OcrWord={text:string;x0:number;y0:number;x1:number;y1:number};
export type OcrAdapter={
 words:(g:Gray)=>Promise<OcrWord[]>;                    // 화면 전체 글자와 위치(g 좌표)
 cell:(g:Gray,kind:'text'|'code'|'num')=>Promise<string>; // 칸 하나(한 줄). num: 숫자만
 progress?:(done:number,total:number)=>void;
};

const px=(g:Gray,x:number,y:number)=>g.d[y*g.w+x];

export function crop(g:Gray,x0:number,y0:number,x1:number,y1:number):Gray{
 x0=Math.max(0,Math.round(x0));y0=Math.max(0,Math.round(y0));x1=Math.min(g.w,Math.round(x1));y1=Math.min(g.h,Math.round(y1));
 const w=Math.max(1,x1-x0),h=Math.max(1,y1-y0),d=new Uint8ClampedArray(w*h);
 for(let y=0;y<h;y++)d.set(g.d.subarray((y0+y)*g.w+x0,(y0+y)*g.w+x0+w),y*w);
 return {w,h,d};
}
export function scale(g:Gray,k:number):Gray{
 const w=Math.round(g.w*k),h=Math.round(g.h*k),d=new Uint8ClampedArray(w*h);
 for(let y=0;y<h;y++){const sy=Math.min(g.h-1,Math.max(0,(y+.5)/k-.5)),y0=Math.floor(sy),y1=Math.min(g.h-1,y0+1),fy=sy-y0;
  for(let x=0;x<w;x++){const sx=Math.min(g.w-1,Math.max(0,(x+.5)/k-.5)),x0=Math.floor(sx),x1=Math.min(g.w-1,x0+1),fx=sx-x0;
   d[y*w+x]=(px(g,x0,y0)*(1-fx)+px(g,x1,y0)*fx)*(1-fy)+(px(g,x0,y1)*(1-fx)+px(g,x1,y1)*fx)*fy;}}
 return {w,h,d};
}
// 칸 하나를 글자 인식하기 좋게: 키우고(글자 높이 약 3~4배), 밝기 범위를 늘리고, 여백 추가.
// 흑백으로 바꾸면 붙은 글자(E2→EZ2)가 잘못 읽혀 회색 그대로 둔다. f: 키우는 배율 조정(여러 번 읽어 다수결).
export function prepareCell(g:Gray,f=1):Gray{
 const k=Math.max(1.5,Math.min(5,110/g.h))*f;
 const s=scale(g,k);let lo=255,hi=0;for(const v of s.d){if(v<lo)lo=v;if(v>hi)hi=v;}
 const span=Math.max(1,hi-lo),pad=20,w=s.w+pad*2,h=s.h+pad*2,d=new Uint8ClampedArray(w*h).fill(255);
 for(let y=0;y<s.h;y++)for(let x=0;x<s.w;x++)d[(y+pad)*w+x+pad]=(s.d[y*s.w+x]-lo)*255/span;
 return {w,h,d};
}
type CellKind='text'|'code'|'num';
const kindOf=(f:keyof ImportLine):CellKind=>f==='name'||f==='note'||f==='spec'?'text':f==='qty'||f==='price'||f==='weight'?'num':'code';
// 코드·숫자 칸은 배율을 달리해 세 번 읽고 가장 많이 나온 값(빈 값 제외)을 쓴다.
// 글자 칸(품목명·규격·적요)은 한글 인식과 영문 인식으로 한 번씩 읽어, 한글이 있으면 한글 인식 값, 없으면 영문 인식 값(영문은 이쪽이 정확).
// sure=false: 여러 번 읽은 값이 서로 다르거나 한글이 섞인 칸(틀리기 쉬움) → 화면에서 노랗게 표시해 확인을 받는다.
async function readCell(ocr:OcrAdapter,cell:Gray,kind:CellKind):Promise<{v:string;sure:boolean}>{
 const rd=async(f:number,k:CellKind)=>(await ocr.cell(prepareCell(cell,f),k)).replace(/\s+/g,' ').trim();
 if(kind==='text'){
  const kor=await rd(1,'text');
  if(/[가-힣]/.test(kor))return {v:kor,sure:false};
  const a=await rd(1,'code'),b=await rd(1.15,'code');
  return {v:a||b||kor,sure:!!a&&a===b};
 }
 const got:string[]=[];
 for(const f of [1,.9,1.15])got.push(await rd(f,kind));
 const votes=new Map<string,number>();for(const v of got)if(v)votes.set(v,(votes.get(v)??0)+1);
 let best='',n=0;for(const [v,c] of votes)if(c>n){best=v;n=c;}
 return {v:best,sure:n===3};
}
const hasInk=(g:Gray)=>{let n=0;for(const v of g.d)if(v<150)n++;return n>=4;};

// 세로 칸 선: 밝은 회색(표 선) 한 줄이 칸 이름 줄 높이 대부분에 걸쳐 양옆보다 어두운 x
export function verticalLines(g:Gray,y0:number,y1:number):number[]{
 y0=Math.round(y0);y1=Math.round(y1);
 const xs:number[]=[];const n=y1-y0;if(n<4)return xs;
 for(let x=2;x<g.w-2;x++){let c=0;
  for(let y=y0;y<y1;y++){const v=px(g,x,y);if(v>=150&&v<=242&&v+8<=px(g,x-2,y)&&v+8<=px(g,x+2,y))c++;}
  if(c>=n*.85)xs.push(x);}
 return merge(xs);
}
// 가로 줄 선
export function horizontalLines(g:Gray,x0:number,x1:number,y0:number,y1:number):number[]{
 x0=Math.round(x0);x1=Math.round(x1);y0=Math.round(y0);y1=Math.round(y1);
 const ys:number[]=[];const n=x1-x0;
 for(let y=Math.max(2,y0);y<Math.min(g.h-2,y1);y++){let c=0;
  for(let x=x0;x<x1;x++){const v=px(g,x,y);if(v<=242&&v+6<=px(g,x,y-2)&&v+6<=px(g,x,y+2))c++;}
  if(c>=n*.6)ys.push(y);}
 return merge(ys);
}
function merge(a:number[]){const out:number[]=[];let s=-9,p=-9;for(const v of a){if(v-p>2){if(p>=0)out.push(Math.round((s+p)/2));s=v;}p=v;}if(p>=0)out.push(Math.round((s+p)/2));return out;}

const fieldOf:[keyof ImportLine,RegExp][]=[['code',/코드/],['name',/목명|품명/],['spec',/규격/],['thickness',/두께/],['weight',/중량/],
 ['unit',/단위/],['qty',/수량/],['price',/단가/],['due',/일자/],['note',/적요/]];
const headRe=/코드|목명|규격|두께|중량|단위|수량|단가|일자|적요/;

export async function readEcountItems(g:Gray,ocr:OcrAdapter):Promise<{lines:ImportLine[];checks:(keyof ImportLine)[][];note:string}>{
 // 1) 칸 이름 줄 찾기
 const words=await ocr.words(g);
 // 같은 높이 낱말을 한 줄로 붙여(한 글자씩 끊어 읽힌 "품 목 코드"도) 칸 이름이 가장 많이 나오는 줄을 고른다.
 // 화면 전체 읽기는 일부 칸 이름을 놓치기도 하므로 여기서는 줄 위치만 정하고, 칸 이름은 아래에서 칸마다 다시 읽는다.
 const headG=new RegExp(headRe.source,'g');
 let best:OcrWord[]=[],bestHits=0;
 for(const h of words){
  const cy=(h.y0+h.y1)/2,hgt=Math.max(4,h.y1-h.y0);
  const row=words.filter(o=>Math.abs((o.y0+o.y1)/2-cy)<=hgt*.6).sort((a,b)=>a.x0-b.x0);
  const hits=(row.map(o=>o.text).join('').replace(/\s/g,'').match(headG)??[]).length;
  if(hits>bestHits){best=row.filter(o=>/[가-힣]/.test(o.text));bestHits=hits;}
 }
 if(bestHits<2||!best.length)throw new Error('품목 표의 칸 이름 줄(품목코드·품목명·수량…)을 찾지 못했습니다. 품목 표가 보이게 캡처하세요.');
 const ty0=Math.min(...best.map(w=>w.y0)),ty1=Math.max(...best.map(w=>w.y1)),th=ty1-ty0;
 const rowWords=words.filter(w=>{const c=(w.y0+w.y1)/2;return c>=ty0-th*.5&&c<=ty1+th*.5;});
 const left=Math.max(0,Math.min(...rowWords.map(w=>w.x0))-200),right=Math.min(g.w,Math.max(...rowWords.map(w=>w.x1))+200);

 // 2) 칸 이름 줄의 위·아래 선, 세로 칸 선
 const near=horizontalLines(g,left,right,Math.max(0,ty0-th*3),Math.min(g.h,ty1+th*3));
 const top=[...near].reverse().find(y=>y<ty0)??Math.max(0,ty0-th);
 const bottom=near.find(y=>y>ty1)??Math.min(g.h-1,ty1+th);
 const vx=verticalLines(g,top+2,bottom-1);
 if(vx.length<4)throw new Error('품목 표의 칸 선을 찾지 못했습니다. 화면 확대 비율을 100%로 두고 다시 캡처하세요.'+` (y${Math.round(top)}~${Math.round(bottom)}, 선 ${vx.length}개)`);
 // 칸 이름을 못 읽은 칸은 이카운트 기본 칸 순서로 앞뒤 칸 사이에 하나만 비면 그 칸으로 본다(예: 두께와 단위 사이 → 중량).
 const all:{field:keyof ImportLine|'_skip'|null;x0:number;x1:number}[]=[];
 for(let i=0;i+1<vx.length;i++){
  const x0=vx[i],x1=vx[i+1];if(x1-x0<8)continue;
  let label=rowWords.filter(w=>{const c=(w.x0+w.x1)/2;return c>x0&&c<x1;}).sort((a,b)=>a.x0-b.x0).map(w=>w.text).join('').replace(/\s/g,'');
  const known=()=>fieldOf.some(([,re])=>re.test(label))||/공급|부가|가액/.test(label);
  if(!known()){
   const cell=crop(g,x0+3,top+3,x1-2,bottom-2);
   if(hasInk(cell))label=(await ocr.cell(prepareCell(cell),'text')).replace(/\s/g,'');
  }
  const f=fieldOf.find(([,re])=>re.test(label));
  all.push({field:f&&!all.some(c=>c.field===f[0])?f[0]:/공급|부가|가액/.test(label)?'_skip':null,x0,x1});
 }
 const order:(keyof ImportLine|'_skip')[]=['code','name','spec','thickness','weight','unit','qty','price','_skip','_skip','due','note'];
 for(let i=1;i+1<all.length;i++){
  if(all[i].field)continue;
  const a=all[i-1].field,b=all[i+1].field;if(!a||!b||a==='_skip'||b==='_skip')continue;
  const ia=order.indexOf(a),ib=order.indexOf(b);
  if(ib-ia===2&&order[ia+1]!=='_skip'&&!all.some(c=>c.field===order[ia+1]))all[i].field=order[ia+1];
 }
 const cols=all.filter((c):c is {field:keyof ImportLine;x0:number;x1:number}=>!!c.field&&c.field!=='_skip');
 if(!cols.some(c=>c.field==='name')||!cols.some(c=>c.field==='qty'))throw new Error('품목명·수량 칸을 찾지 못했습니다. 품목 표 맨 위 칸 이름 줄까지 보이게 캡처하세요.');

 // 3) 줄 위치: 칸 이름 줄 아래 가로 선들
 const tx0=vx[0],tx1=vx[vx.length-1],hh=bottom-top;
 const hs=horizontalLines(g,tx0,tx1,bottom-1,g.h);
 const rows:[number,number][]=[];let prev=bottom;
 for(const y of hs){if(y<=prev+2)continue;if(y-prev>hh*3)break;if(y-prev>=hh*.6)rows.push([prev,y]);prev=y;}

 // 4) 칸마다 읽기
 const out:ImportLine[]=[];const checks:(keyof ImportLine)[][]=[];let done=0;const total=rows.length;
 for(const [ry0,ry1] of rows){
  ocr.progress?.(done++,total);
  const cellOf=(f:keyof ImportLine)=>{const c=cols.find(c=>c.field===f);return c?crop(g,c.x0+3,ry0+3,c.x1-2,ry1-2):null;};
  const nameCell=cellOf('name'),codeCell=cellOf('code');
  if(!(nameCell&&hasInk(nameCell))&&!(codeCell&&hasInk(codeCell)))continue; // 빈 줄·합계 줄
  const line=emptyLine();const unsure:(keyof ImportLine)[]=[];
  for(const c of cols){
   const cell=crop(g,c.x0+3,ry0+3,c.x1-2,ry1-2);
   if(!hasInk(cell))continue;
   const r=await readCell(ocr,cell,kindOf(c.field));
   line[c.field]=clean(c.field,r.v);
   if(!r.sure||!line[c.field])unsure.push(c.field);
  }
  out.push(line);checks.push(unsure);
 }
 ocr.progress?.(total,total);
 return {lines:out,checks,note:`칸 ${cols.length}개(${cols.map(c=>c.field).join(',')}), 줄 ${rows.length}개 확인`};
}

function clean(f:keyof ImportLine,v:string){
 if(f==='qty'||f==='price'||f==='weight')return v.replace(/[,\s]/g,'').replace(/[Oo]/g,'0');
 if(f==='code')return v.replace(/\s+/g,'');
 if(f==='thickness')return v.replace(/\s+/g,'').replace(/^(\d+\.\d)7$/,'$1T'); // 두께 "2.3T"의 T를 7로 읽는 경우
 if(f==='name'||f==='note'||f==='spec')return v.replace(/[{[]/g,'(').replace(/[}\]]/g,')').replace(/\bELEOW\b/g,'ELBOW'); // 자주 틀리는 글자
 if(f==='unit'){const u=v.replace(/\s/g,'').toUpperCase();return u==='EA'||u==='M'||u==='SET'?u:u.replace(/^E[A4]$/,'EA');}
 if(f==='due'){const m=/(\d{4})\D*(\d{1,2})\D*(\d{1,2})/.exec(v);return m?`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`:'';}
 return v;
}

// ── 브라우저용: 이미지 파일 → 회색 배열, tesseract.js 연결 ──
export async function imageToGray(file:Blob):Promise<Gray>{
 const bmp=await createImageBitmap(file);
 const cv=document.createElement('canvas');cv.width=bmp.width;cv.height=bmp.height;
 const cx=cv.getContext('2d',{willReadFrequently:true})!;cx.fillStyle='#fff';cx.fillRect(0,0,cv.width,cv.height);cx.drawImage(bmp,0,0);
 const rgba=cx.getImageData(0,0,cv.width,cv.height).data,d=new Uint8ClampedArray(cv.width*cv.height);
 for(let i=0;i<d.length;i++)d[i]=rgba[i*4]*.299+rgba[i*4+1]*.587+rgba[i*4+2]*.114;
 return {w:cv.width,h:cv.height,d};
}
// 회색 배열 → 8비트 BMP 파일 바이트. 캔버스(PNG 변환)를 거치지 않아 칸마다 읽을 때 빠르다.
export function grayToBmp(g:Gray):Uint8Array{
 const row=(g.w+3)&~3,off=14+40+1024,size=off+row*g.h,b=new Uint8Array(size),v=new DataView(b.buffer);
 b[0]=0x42;b[1]=0x4d;v.setUint32(2,size,true);v.setUint32(10,off,true);
 v.setUint32(14,40,true);v.setInt32(18,g.w,true);v.setInt32(22,g.h,true);v.setUint16(26,1,true);v.setUint16(28,8,true);
 v.setUint32(34,row*g.h,true);v.setInt32(38,11811,true);v.setInt32(42,11811,true);v.setUint32(46,256,true);
 for(let i=0;i<256;i++){b[54+i*4]=b[55+i*4]=b[56+i*4]=i;}
 for(let y=0;y<g.h;y++)b.set(g.d.subarray(y*g.w,(y+1)*g.w),off+(g.h-1-y)*row);
 return b;
}

type TWorker=Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
export const CODE_CHARS='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789*/.()-,#+_ ';
let workers:Promise<{kor:TWorker;eng:TWorker;num:TWorker}>|null=null;
function getWorkers(){
 if(!workers)workers=(async()=>{
  const {createWorker,PSM}=await import('tesseract.js');
  const kor=await createWorker(['kor','eng']);
  const eng=await createWorker('eng');
  const num=await createWorker('eng');
  await eng.setParameters({tessedit_pageseg_mode:PSM.SINGLE_LINE,tessedit_char_whitelist:CODE_CHARS});
  await num.setParameters({tessedit_pageseg_mode:PSM.SINGLE_LINE,tessedit_char_whitelist:'0123456789,.-'});
  return {kor,eng,num};
 })().catch(e=>{workers=null;throw e;});
 return workers;
}

export async function readEcountItemsFromImage(file:Blob,progress?:(msg:string)=>void){
 progress?.('글자 인식 준비 중(처음 한 번은 인식 데이터를 내려받아 조금 걸립니다)…');
 const [g,{kor,eng,num}]=await Promise.all([imageToGray(file),getWorkers()]);
 progress?.('품목 표 위치 찾는 중…');
 return readEcountItems(g,{
  words:async img=>{
   const k=img.w<2500?2:1;const big=k===1?img:scale(img,k);
   await kor.setParameters({tessedit_pageseg_mode:'3' as never});
   const {data}=await kor.recognize(grayToBmp(big) as never);
   return (data.words??[]).map(w=>({text:w.text,x0:w.bbox.x0/k,y0:w.bbox.y0/k,x1:w.bbox.x1/k,y1:w.bbox.y1/k}));
  },
  cell:async(img,kind)=>{
   const w=kind==='text'?kor:kind==='num'?num:eng;
   if(kind==='text')await kor.setParameters({tessedit_pageseg_mode:'7' as never});
   return (await w.recognize(grayToBmp(img) as never)).data.text;
  },
  progress:(d,t)=>progress?.(`품목 읽는 중… (${d}/${t}줄)`),
 });
}
