// 이카운트 주문수정 화면을 복사(Ctrl+A, Ctrl+C)해 붙여넣은 글자에서 머리 정보와 품목을 읽는다.
// 화면 복사 방식(브라우저·선택 범위)에 따라 모양이 달라질 수 있어, 못 읽은 칸은 화면에서 직접 고치게 한다.
// 머리 정보: "라벨 값" 또는 "라벨(줄바꿈)값". 품목: 단위(EA·M·SET) 칸이 있는 줄(탭 또는 2칸 이상 띄어쓰기로 구분).

export type ImportHeader={date:string;due:string;customer:string;customerCode:string;ourContact:string;customerContact:string;purchase:string;
 warehouse:string;tax:string;currency:string;number:string;remark:string;project:string;projectCode:string;po:string;freight:string;confidential:string;address:string;special:string};
export type ImportLine={code:string;name:string;spec:string;thickness:string;weight:string;unit:string;qty:string;price:string;due:string;note:string};

export const emptyHeader=():ImportHeader=>({date:'',due:'',customer:'',customerCode:'',ourContact:'',customerContact:'',purchase:'',warehouse:'',tax:'',currency:'',
 number:'',remark:'',project:'',projectCode:'',po:'',freight:'',confidential:'',address:'',special:''});
export const emptyLine=():ImportLine=>({code:'',name:'',spec:'',thickness:'',weight:'',unit:'',qty:'',price:'',due:'',note:''});

// 라벨: 이카운트 화면 글자. 긴 라벨을 먼저 찾아야 "거래처"가 "거래처담당자"에 잘못 걸리지 않는다.
const labels:[keyof ImportHeader|'_skip',string][]=[
 ['ourContact','거래처담당자(삼인)'],['customerContact','주문담당자(매출처)'],['freight','운임부담여부'],['purchase','발주서등록'],
 ['warehouse','출하창고'],['tax','거래유형'],['number','주문NO.'],['number','주문NO'],['currency','통화'],['remark','비고'],['due','납기일자'],
 ['project','프로젝트'],['po','발주번호'],['confidential','대외비'],['address','현장주소'],['special','특이사항'],['_skip','첨부'],
 ['customer','거래처'],['date','일자'],
];
const squash=(s:string)=>s.replace(/\s+/g,'');
const isLabelLine=(line:string)=>{const s=squash(line);return labels.some(([,l])=>s===squash(l));};
const lineHeads=['품목코드','품목명','규격','두께','중량','단위','수량','단가','공급가액','부가세','납기일자','적요'];

function toDate(raw:string){
 const m=/(\d{4})\s*[-/.년]?\s*(\d{1,2})\s*[-/.월]?\s*(\d{1,2})/.exec(raw);
 if(!m)return '';
 const mm=Number(m[2]),dd=Number(m[3]);
 if(mm<1||mm>12||dd<1||dd>31)return '';
 return `${m[1]}-${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')}`;
}
const num=(s:string)=>s.replace(/[,\s]/g,'');
const splitCells=(line:string)=>(line.includes('\t')?line.split('\t'):line.split(/\s{2,}/)).map(c=>c.trim());
const units=['EA','M','SET'];
// 머리 정보가 끝나는 줄: 품목 표 위 도구 줄(찾기(F3)…) 또는 품목 줄
const isStop=(line:string)=>{const s=squash(line);if(s.startsWith('찾기(F3)')||s.includes('품목코드'))return true;const cells=splitCells(line);const u=cells.findIndex(c=>units.includes(c.toUpperCase()));return u>=1&&/^[\d,.]+$/.test(cells[u+1]??'');};

// "코드 이름" 꼴(예: 672-87-01203 주식회사 보광테크, 01885 태림전력, 1000 화성본사)
function codeName(v:string):[string,string]{
 const m=/^([0-9A-Za-z][0-9A-Za-z-]*)\s+(.+)$/.exec(v.trim());
 return m&&/\d/.test(m[1])?[m[1],m[2].trim()]:['',v.trim()];
}

export function parseEcountPaste(text:string):{header:ImportHeader;lines:ImportLine[];found:string[]}{
 const header=emptyHeader();
 const found:string[]=[];
 const rawLines=text.replace(/\r/g,'').split('\n').map(l=>l.replace(/ /g,' ').trimEnd());
 const lines=rawLines.map(l=>l.trim());
 let itemStart=lines.findIndex(l=>{const s=squash(l);return s.startsWith('품목코드')||(s.includes('품목코드')&&s.includes('품목명'));});
 const stopAt=rawLines.findIndex((l,k)=>k>0&&isStop(l));
 if(stopAt>=0&&(itemStart<0||stopAt<itemStart))itemStart=stopAt;
 const headerEnd=itemStart<0?lines.length:itemStart;

 // 머리 정보: 뒤에 깔린 주문서조회 목록까지 함께 복사되므로, 주문수정 창이 시작하는 줄부터 읽는다.
 const popupAt=lines.lastIndexOf('주문수정',headerEnd);
 for(let i=popupAt>=0?popupAt:0;i<headerEnd;i++){
  const line=lines[i];if(!line)continue;
  for(const [key,label] of labels){
   const pat=new RegExp('^'+label.split('').map(c=>c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s*')+'(?:\\s*[:：])?(?:\\s+|\\t|$)');
   const m=pat.exec(line);
   if(!m)continue;
   if(key==='_skip')break;
   let value=line.slice(m[0].length).trim();
   let j=i;
   {
    // 값이 다음 줄(들)로 이어질 수 있다: 코드와 이름이 따로 줄(거래처·프로젝트·담당자·창고), 날짜 "2026 / 12 / 10"이 칸마다 줄, 특이사항 여러 줄.
    // 다음 라벨 줄이 나올 때까지 모은다. 주문NO·발주번호는 첫 값만.
    const multi=key==='special'||key==='address'||key==='remark';
    const parts:string[]=value?[value]:[];
    if(key!=='number'&&key!=='po'||!value){
     for(j=i+1;j<headerEnd;j++){
      const next=lines[j];
      if(!next){if(parts.length&&multi)break;continue;}
      if(isLabelLine(next)||labels.some(([,l])=>new RegExp('^'+l.split('').map(c=>c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s*')+'(\\s|\\t|$)').test(next)))break;
      if(squash(next)===squash(label))continue; // 빈 칸의 안내 글자(예: 비고 칸에 "비고")
      parts.push(next);
      if(key==='number'||key==='po')break;
     }
    }
    value=parts.join(multi?'\n':' ');
   }
   value=value.replace(/\t+/g,' ').replace(/ {2,}/g,' ').trim();
   if(!value||header[key])break;
   if(key==='date'||key==='due'){const d=toDate(value);if(d){header[key]=d;found.push(key);}break;}
   if(key==='customer'){const [c,n]=codeName(value);header.customerCode=c;header.customer=n;found.push(key);break;}
   if(key==='project'){const [c,n]=codeName(value);header.projectCode=c;header.project=n;found.push(key);break;}
   if(key==='ourContact'){const [c,n]=codeName(value);header.ourContact=c&&/^\d+$/.test(c)?n:value;found.push(key);break;}
   if(key==='warehouse'){const [c,n]=codeName(value);header.warehouse=c||value;if(!c&&n)header.warehouse=n;found.push(key);break;}
   if(key==='number'||key==='po'){const m2=/[0-9A-Za-z][0-9A-Za-z-]*/.exec(value);header[key]=m2?m2[0]:value;found.push(key);break;}
   header[key]=value;found.push(key);
   break;
  }
 }

 // 주문서조회 목록(뒤에 깔린 표)에서 같은 주문 줄을 찾아 빈 칸을 채운다.
 // 주문수정 창의 일자·납기일자는 연·월이 선택 상자라 복사되지 않으므로 날짜는 주로 여기서 얻는다.
 const listHead=rawLines.findIndex(l=>l.includes('\t')&&l.includes('주문No.')&&l.includes('발주번호'));
 if(listHead>=0){
  const hcols=rawLines[listHead].split('\t').map(c=>squash(c));
  const col=(name:string)=>hcols.indexOf(squash(name));
  const iNo=col('주문No.'),iPo=col('발주번호');
  for(let k=listHead+1;k<rawLines.length;k++){
   const cells=rawLines[k].split('\t').map(c=>c.trim());
   if(cells.length<=Math.max(iNo,iPo))continue;
   const hit=(header.number&&cells[iNo]===header.number)||(!header.number&&header.po&&cells[iPo]===header.po);
   if(!hit)continue;
   const at=(name:string)=>{const c=col(name);return c<0?'':(cells[c]??'').trim();};
   const fill=(key:keyof ImportHeader,v:string)=>{if(!header[key]&&v){header[key]=v;if(!found.includes(key))found.push(key);}};
   fill('date',toDate(at('일자-No.')));fill('due',toDate(at('납기일자')));
   fill('number',at('주문No.'));fill('po',at('발주번호'));fill('customer',at('거래처명'));fill('project',at('프로젝트명'));
   fill('customerContact',at('주문담당자(매출처)'));fill('ourContact',at('거래처담당자(삼인)명'));fill('purchase',at('발주서등록'));
   fill('freight',at('운임부담여부'));fill('remark',at('비고'));fill('address',at('현장주소'));
   break;
  }
 }

 // 품목
 const out:ImportLine[]=[];
 let cols:string[]|null=null;
 const start=itemStart<0?0:itemStart;
 for(let i=start;i<lines.length;i++){
  const raw=rawLines[i];const line=lines[i];
  if(!line)continue;
  const cells=splitCells(raw).filter((c,k,arr)=>!(c===''&&(k===0||k===arr.length-1)));
  const sq=squash(line);
  if(sq.includes('품목코드')&&sq.includes('품목명')){
   cols=cells.map(c=>squash(c));continue;
  }
  const u=cells.findIndex(c=>units.includes(c.toUpperCase()));
  if(u<1)continue;
  const after=cells.slice(u+1);
  if(!after.length||!/^[\d,.]+$/.test(after[0])||Number(num(after[0]))<=0)continue;
  const l=emptyLine();
  if(cols&&cols.indexOf('단위')>=0&&cells.length>=cols.length-2){
   // 머리줄 기준으로 칸 맞추기(앞쪽 번호·체크 칸 차이는 단위 위치로 보정)
   const shift=u-cols.indexOf('단위');
   const at=(name:string)=>{const k=cols!.indexOf(name);return k<0?'':(cells[k+shift]??'').trim();};
   l.code=at('품목코드');l.name=at('품목명');l.spec=at('규격');l.thickness=at('두께');l.weight=at('중량');
   l.qty=num(at('수량'));l.price=num(at('단가'));l.due=toDate(at('납기일자'));l.note=at('적요');
  }else{
   // 머리줄 없음: 단위 앞 = 품목코드·품목명·규격·두께·중량, 뒤 = 수량·단가·공급가액·부가세·납기일자·적요
   const before=cells.slice(0,u).filter(c=>!/^\d{1,3}$/.test(c)||cells.slice(0,u).length<=5);
   const pick=(k:number)=>before[before.length-k]??'';
   l.weight=pick(1);l.thickness=pick(2);l.spec=pick(3);l.name=pick(4);l.code=before.length>=5?before[before.length-5]:'';
   l.qty=num(after[0]??'');l.price=num(after[1]??'');
   const d=after.find(c=>toDate(c));l.due=d?toDate(d):'';
   const di=d?after.indexOf(d):-1;l.note=di>=0?(after.slice(di+1).join(' ').trim()):'';
  }
  l.unit=cells[u].toUpperCase();
  if(/^[0,.]*$/.test(l.weight))l.weight=l.weight==='0'?'':l.weight;
  if(l.name||l.code)out.push(l);
 }
 return {header,lines:out,found};
}
