// 캡처 글자 인식(OCR)으로 읽은 품목을 이카운트 품목 목록과 맞춰 보정한다.
// DB 함수 match_ecount_products가 줄마다 비슷한 품목 후보를 주면, 여기서 글자 인식이 자주 틀리는 모양
// (점 빠짐, 0↔O, 1↔I, I4→K 등)을 싸게 쳐서 코드 거리를 재고, 확실할 때만 자동으로 고친다.
// 자동으로 고친 칸은 화면에서 파랗게(읽은 값은 칸 설명에) 보여 주고, 애매하면 노란 칸에 후보 목록만 준다.
import type {ImportLine} from './ecountPaste';

export type Cand={prod_cd:string;prod_des:string;size_des:string|null;unit:string|null;code_sim:number;name_sim:number;spec_sim:number};
export type MatchResult={line:ImportLine;unsure:(keyof ImportLine)[];fixed:(keyof ImportLine)[];was:Partial<Record<keyof ImportLine,string>>;cands:Cand[]};

// 글자 인식이 서로 헷갈리기 쉬운 글자(대문자 기준)
const confusable=new Set(['0O','0D','0Q','1I','1L','5S','8B','2Z','6G','7T','4A','UV','CG','EF','HN','MN','PR','KX']);
const conf=(a:string,b:string)=>confusable.has(a+b)||confusable.has(b+a);
// 한 글자 ↔ 두 글자로 읽히는 경우(I4 → K 등)
const multi:[string,string][]=[['K','I4'],['K','IC'],['M','IN'],['W','VV'],['M','RN'],['D','CL'],['H','I-I']];
const cheap=(c:string)=>c==='.'||c===' '||c==='-'||c===',';

// 글자 인식 오류를 감안한 코드 거리(0 = 같음, 1 = 다른 글자 하나)
export function codeDistance(ocr:string,code:string){
 const a=ocr.toUpperCase().replace(/\s+/g,''),b=code.toUpperCase().replace(/\s+/g,'');
 const n=a.length,m=b.length,d:number[][]=Array.from({length:n+1},()=>new Array(m+1).fill(0));
 for(let i=1;i<=n;i++)d[i][0]=d[i-1][0]+(cheap(a[i-1])?.3:1);
 for(let j=1;j<=m;j++)d[0][j]=d[0][j-1]+(cheap(b[j-1])?.3:1);
 for(let i=1;i<=n;i++)for(let j=1;j<=m;j++){
  const x=a[i-1],y=b[j-1];
  let v=Math.min(d[i-1][j]+(cheap(x)?.3:1),d[i][j-1]+(cheap(y)?.3:1),d[i-1][j-1]+(x===y?0:conf(x,y)?.3:1));
  for(const [s,t] of multi){
   if(i>=s.length&&j>=t.length&&a.slice(i-s.length,i)===s&&b.slice(j-t.length,j)===t)v=Math.min(v,d[i-s.length][j-t.length]+.4);
   if(i>=t.length&&j>=s.length&&a.slice(i-t.length,i)===t&&b.slice(j-s.length,j)===s)v=Math.min(v,d[i-t.length][j-s.length]+.4);
  }
  d[i][j]=v;
 }
 return d[n][m];
}

const squash=(s:string)=>s.replace(/\s+/g,'').toUpperCase();

// 한 줄 보정. unsure: 글자 인식이 자신 없어 한 칸(노란 칸).
// 띄어쓰기 맞추기: a와 m의 띄어쓰기를 뺀 글자가 앞에서부터 같은 부분은 m의 띄어쓰기로, 다른 뒷부분은 a 그대로.
// 글자는 바꾸지 않는다(예: a "C/D VER ELBO W (O UT)(GI+주황)", m "C/D VER ELBOW(OUT)(GI+분체)" → "C/D VER ELBOW(OUT)(GI+주황)").
// 글자 차이 수(바꾸기·넣기·빼기 하나에 1)
function lev(a:string,b:string):number{
 let prev=Array.from({length:b.length+1},(_,j)=>j);
 for(let i=1;i<=a.length;i++){const cur=[i];for(let j=1;j<=b.length;j++)cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=cur;}
 return prev[b.length];
}

export function respace(a:string,m:string):string{
 const A=squash(a),M=squash(m);
 let p=0;while(p<A.length&&p<M.length&&A[p]===M[p])p++;
 if(p===A.length&&p===M.length)return m.trim();
 if(p<4)return a;
 const cut=(s:string,n:number)=>{let c=0,i=0;for(;i<s.length&&c<n;i++)if(!/\s/.test(s[i]))c++;return i;};
 const mi=cut(m,p),ai=cut(a,p);
 const tail=a.slice(ai).trimStart();
 const sep=mi>=m.trimEnd().length?/^\s/.test(a.slice(ai)):/\s/.test(m[mi]??'');
 return (m.slice(0,mi).trimEnd()+(sep&&tail?' ':'')+tail).trim();
}

export function applyMatch(line:ImportLine,unsure:(keyof ImportLine)[],cands:Cand[]):MatchResult{
 const out:MatchResult={line:{...line},unsure:[...unsure],fixed:[],was:{},cands:[]};
 const ocrCode=line.code.trim();
 // 품목코드가 비었는데 품목 목록에서 후보도 못 찾았으면 노란 칸(직접 입력)
 if(!cands.length){if(!ocrCode&&line.name.trim()&&!out.unsure.includes('code'))out.unsure.push('code');return out;}
 const scored=cands.map(c=>{
  const dist=ocrCode?codeDistance(ocrCode,c.prod_cd):9;
  const nameOk=!!line.name.trim()&&squash(c.prod_des)===squash(line.name);
  const specOk=!!line.spec.trim()&&squash(c.size_des??'')===squash(line.spec);
  // 품목명·규격이 맞으면 코드가 좀 달라도 그 품목일 가능성이 높다
  return {c,dist,nameOk,specOk,score:dist-(nameOk?.6:c.name_sim*.5)-(specOk?.6:c.spec_sim*.4)};
 }).sort((x,y)=>x.score-y.score);
 out.cands=scored.slice(0,6).map(s=>s.c);
 const [best,second]=scored;
 const gap=second?second.score-best.score:9;
 const exact=best.dist===0;
 // 코드 없이 품목명·규격만 있을 때(주문서 PDF): 품목명이 같고 규격도 같은(둘 다 비었으면 같은 것으로) 품목이 딱 하나면 그 품목
 const sameSpec=(c:Cand)=>squash(c.size_des??'')===squash(line.spec);
 const byName=!ocrCode?scored.filter(s=>s.nameOk&&sameSpec(s.c)):[];
 if(!ocrCode&&byName.length===1)scored.unshift(...scored.splice(scored.indexOf(byName[0]),1));
 const confident=!ocrCode?byName.length===1:exact||(best.dist<=1.2&&gap>=.5)||(best.dist<=2.5&&best.nameOk&&best.specOk&&gap>=.3);
 if(!ocrCode){
  // 후보 순서: 규격이 같은 것(주문서 규격 "W400*H100(렁조립)"이 목록 규격 "W400*H100"으로 시작해도 같은 것으로) → 두께가 코드에 든 것 → 이름이 비슷한 것
  const sp=squash(line.spec),th=line.thickness.trim().toUpperCase().replace(/T$/,'');
  // 이름 비교는 글자 차이 수로(DB의 글자 조각 비교는 "+"·"(" 같은 기호를 무시해 "(GI+주황)"과 "(GI)"를 못 가림)
  const nm=squash(line.name);
  const nameScore=(c:Cand)=>{const d=squash(c.prod_des);return 1-lev(nm,d)/Math.max(1,nm.length,d.length);};
  const rank=(c:Cand)=>{const cs=squash(c.size_des??'');return (sp&&cs&&(sp===cs||sp.startsWith(cs))?2:0)+(th&&(c.prod_cd.includes(th)||c.prod_cd.includes(th.replace('.','')))?1:0)+nameScore(c);};
  out.cands=[...scored].sort((a,b)=>rank(b.c)-rank(a.c)).slice(0,6).map(s=>s.c);
  if(!confident){
   if(!out.unsure.includes('code'))out.unsure.push('code');
   // 코드는 못 정해도, 가장 비슷한 품목명과 앞 8글자 이상 같으면 띄어쓰기만 그 이름에 맞춘다(글자는 그대로)
   const top=out.cands[0]?.prod_des??'';
   const A=squash(line.name),M=squash(top);let k=0;while(k<A.length&&k<M.length&&A[k]===M[k])k++;
   if(k>=8)out.line.name=respace(line.name,top);
  }
 }
 if(!confident)return out;
 const p=(ocrCode?best:scored[0]).c;
 const set=(f:keyof ImportLine,v:string)=>{
  if(!v||out.line[f]===v){out.unsure=out.unsure.filter(x=>x!==f);return;}
  out.was[f]=out.line[f];out.line[f]=v;out.fixed.push(f);out.unsure=out.unsure.filter(x=>x!==f);
 };
 set('code',p.prod_cd);
 // 품목명·규격·단위: 비어 있거나 글자 인식이 자신 없던 칸만 품목 목록 값으로(주문마다 바꿔 쓴 값은 그대로 둔다)
 const fill=(f:'name'|'spec'|'unit',v:string|null)=>{
  if(!v)return;
  const cur=out.line[f].trim();
  if(squash(cur)===squash(v)){out.unsure=out.unsure.filter(x=>x!==f);return;}
  if(!cur||unsure.includes(f))set(f,f==='unit'?v.toUpperCase():v);
 };
 // 품목명이 품목 목록과 글자는 같고 띄어쓰기만 다르면(PDF의 "ELBO W (O UT)" 같은 글꼴 간격 문제) 목록의 띄어쓰기로(글자는 그대로)
 if(out.line.name.trim()&&!unsure.includes('name'))out.line.name=respace(out.line.name,p.prod_des);
 fill('name',p.prod_des);fill('spec',p.size_des);fill('unit',['EA','M','SET'].includes((p.unit??'').toUpperCase())?p.unit:null);
 // 두께: 품목코드 끝의 두께(CDB4.5*1.5G1.6 → 1.6)나 규격의 두께(40*60*3.2T)와 같으면 확인된 것으로 본다.
 // 점을 놓쳐 "16T"처럼 읽었으면 코드·규격에 있는 "1.6"으로 고친다.
 const th=out.line.thickness.trim().toUpperCase().replace(/T$/,'');
 if(th){
  const known=[...`${p.prod_cd} ${p.size_des??''}`.matchAll(/\d+\.\d+/g)].map(m=>m[0]);
  if(known.includes(th))out.unsure=out.unsure.filter(x=>x!=='thickness');
  else{const hit=known.find(k=>k.replace('.','')===th.replace('.',''));if(hit)set('thickness',hit+'T');}
 }
 return out;
}
