import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';

const uid='11111111-1111-4111-8111-111111111111';
const orders=[21,70,120].map(n=>({id:'order-'+n,order_no:'TEST-'+n,customer:'검증 거래처',project:'검증 현장',special_note:'공통 작업지시\n****층별 포장****'}));
const lines=orders.flatMap((order,index)=>Array.from({length:[21,70,120][index]},(_,i)=>({
 id:order.id+'-'+(i+1),order_id:order.id,line_no:i+1,item_name:'CABLE DUCT',spec:'W100*H100',thickness:'1.6T',treatment:'GI+회색',
 item_note:i===0?'236장':'45도',order_qty:i===0?708:20,order_unit:i===0?'M':'EA',production_unit:i===0?'장':'EA',factor:i===0?3:1,
})));
const stages=lines.flatMap(line=>['cut',...(line.line_no%2?[]:['weld'])].map(stage=>({line_id:line.id,stage})));
const entries=lines.filter(l=>l.order_id==='order-21').map(l=>({line_id:l.id,stage:'cut',qty:l.line_no===1?236:20})),corrections=[];
const initialCount=entries.length;
const boot=`
window.THEKEUL_MES_CONFIG={supabaseUrl:location.origin,supabasePublishableKey:'fixture-key'};
localStorage.setItem('sb-127-auth-token',JSON.stringify({access_token:'fixture',refresh_token:'fixture',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:${JSON.stringify(uid)},email:'fixture@example.test'}}));
`;
const scenario=`
(async()=>{
 const find=s=>document.querySelector(s);
 const check=(condition,context)=>{if(!condition)throw Error(context);};
 const wait=async fn=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,40));}throw Error('시간 초과 '+fn);};
 const button=(text)=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
 const register=(n)=>find('[aria-label="'+n+'번 실적 등록"]').click();
 const partial=async n=>{register(n);await wait(()=>button('부분 완료'));button('부분 완료').click();await wait(()=>find('dialog.fw-dialog:last-child').open);};
 const confirm=()=>find('.fw-dialog button[type=submit]').click();
 const choose=n=>find('[aria-label="'+n+'번 품목 선택"]').click();
 await wait(()=>button('생산현황'));
 button('생산현황').click();
 await wait(()=>document.querySelectorAll('.fw-list tbody tr').length===3);
 check(!find('.fw-sheet-items'),'초기 목록 전용');
 check(find('.fw-list tbody tr:last-child').textContent.includes('공정완료'),'공정 완료 및 미완료 우선 정렬');
 button('TEST-21').click();await wait(()=>document.querySelectorAll('.fw-sheet-items tbody tr').length===21);
 check(find('.fw-note').textContent.includes('층별 포장'),'공통 특이사항');
 check(find('.fw-scroll tbody tr').textContent.includes('708'),'수주 수량');
 check(find('.fw-sheet-items tbody tr').textContent.includes('236')&&find('.fw-sheet-items tbody tr').textContent.includes('장'),'생산 단위');
 for(const n of [70,120]){
  button('← 목록으로').click();await wait(()=>button('TEST-'+n));
  button('TEST-'+n).click();await wait(()=>document.querySelectorAll('.fw-sheet-items tbody tr').length===n);
 }
 if(new URLSearchParams(location.search).has('preview')){document.body.dataset.fieldTest='preview';return;}
 const scroll=find('.fw-scroll');
 check(scroll.scrollWidth<=scroll.clientWidth+1,'가로 스크롤');
 const head=scroll.querySelector('th'), y=head.getBoundingClientRect().y;
 scroll.scrollTop=300;check(Math.abs(y-head.getBoundingClientRect().y)<2,'고정 헤더');
 choose(71);await partial(70);
 button('전량').click();await wait(()=>find('.fw-dialog input').value==='20');button('+10').click();
 check(find('.fw-dialog input').value==='20','전량 상한');
 const invalidInput=find('.fw-dialog input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(invalidInput,'21'); invalidInput.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,40));confirm();await wait(()=>find('.fw-dialog [role=alert]'));
 button('닫기').click();await wait(()=>!find('dialog.fw-dialog:last-child').open);await partial(70);
 button('+5').click();await wait(()=>find('.fw-dialog input').value==='5');confirm();await wait(()=>!find('dialog.fw-dialog:last-child').open);
 check(scroll.scrollTop===300,'등록 후 스크롤');
 check(find('[aria-label="71번 품목 선택"]').checked,'선택 유지');
 choose(72);await wait(()=>find('[aria-label="72번 품목 선택"]').checked);button('선택 완료 (2)').click();await wait(()=>find('dialog.fw-dialog:last-child').open);confirm();
 await wait(()=>!find('dialog.fw-dialog:last-child').open);await wait(()=>find('[aria-label="72번 품목 선택"]').disabled);
 button('미완료').click();await wait(()=>document.querySelectorAll('.fw-sheet-items tbody tr').length===118);
 button('↶ 마지막 등록 취소').click();await wait(()=>find('dialog.fw-dialog:last-child').open);
 const reason=find('.fw-dialog label:last-of-type input');
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(reason,'검증 취소');
 reason.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,40));confirm();
 await wait(()=>!find('dialog.fw-dialog:last-child').open);
 await wait(()=>document.querySelectorAll('.fw-sheet-items tbody tr').length===119);
 register(73);await wait(()=>button('전체 완료'));const full=button('전체 완료');full.click();full.click();
 await wait(()=>!find('[aria-label="73번 품목 선택"]'));
 button('← 목록으로').click();await wait(()=>button('TEST-120'));
 const row=button('TEST-120').closest('tr');
 check(row.textContent.includes('1%')&&row.textContent.includes('작업중'),'취소 반영 진행률');
 button('용접').click();await wait(()=>find('.fw-list tbody tr:last-child')?.textContent.includes('작업대기'));
 button('TEST-120').click();await wait(()=>find('.field-work').textContent.includes('조회 전용'));
 await wait(()=>document.querySelectorAll('.fw-sheet-items tbody tr').length===60);
 check(!find('[aria-label="70번 실적 등록"]'),'타 공정 등록 차단');
 document.body.dataset.fieldTest='pass';
})().catch(e=>{document.body.dataset.fieldTest='fail';document.body.dataset.fieldError=e.message;});
`;
let index=await readFile('dist/index.html','utf8');
index=index.replace('</head>','<script src="/boot.js"></script></head>').replace('</body>','<script src="/scenario.js"></script></body>');
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost'), name=url.pathname.split('/').at(-1);
  const body=(data)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
  if(url.pathname==='/')return res.end(index);
  if(url.pathname==='/boot.js'||url.pathname==='/scenario.js'){
   res.setHeader('Content-Type','text/javascript');return res.end(name==='boot.js'?boot:scenario);
  }
  if(url.pathname.startsWith('/rest/v1/')){
   if(name==='record_production'||name==='correct_production'){
    let raw='';for await(const buf of req)raw+=buf;
    const row=JSON.parse(raw);
    const entry={line_id:row.p_line_id,stage:row.p_stage,qty:row.p_qty};
    if(name==='correct_production')corrections.push({...entry,id:'correction-1',reason:row.p_reason,created_at:new Date().toISOString(),created_by:uid});
    else entries.push(entry);
    return body(null);
   }
   return body(({profiles:{user_id:uid,role:'worker',display_name:'현장 검증',stage:'cut'},orders,order_lines:lines,line_stages:stages,production_entries:entries,production_corrections:corrections})[name]??[]);
  }
  if(!/^\/(assets\/[\w.-]+|mes-config\.js)$/.test(url.pathname)){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript');
  res.end(await readFile('dist'+url.pathname));
 }catch(error){res.statusCode=500;res.end(error.message);}
}).listen(0,'127.0.0.1');
try{
 await new Promise(resolve=>server.once('listening',resolve));
 for(const viewport of ['768,1024','1440,900']){
 const output=await new Promise((resolve,reject)=>{
  const child=spawn('google-chrome',['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--window-size='+viewport,'--virtual-time-budget=15000','--dump-dom','http://127.0.0.1:'+server.address().port+'/']);
  let html='';child.stdout.on('data',part=>html+=part);child.stderr.resume();
  const timeout=setTimeout(()=>child.kill(),30000);
  child.on('error',reject);child.on('close',code=>{clearTimeout(timeout);if(code!==0)reject(Error('Chrome exit '+code));else resolve(html);});
 });
 assert.match(output,/data-field-test="pass"/,output.match(/data-field-error="[^"]+"/)?.[0]??output.slice(-1200));
 assert.deepEqual(entries.slice(initialCount).map(row=>row.qty),[5,20,20,20]);
 assert.deepEqual(corrections.map(row=>row.qty),[20]);
 entries.length=initialCount;corrections.length=0;
 }
 entries.length=0;
 await mkdir('field-preview',{recursive:true});
 for(const [name,viewport] of [['tablet','768,1024'],['desktop','1440,900']]){
  await new Promise((resolve,reject)=>{
   const child=spawn('google-chrome',['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--window-size='+viewport,'--virtual-time-budget=10000','--screenshot=field-preview/'+name+'.png','http://127.0.0.1:'+server.address().port+'/?preview=1']);
   child.stderr.resume();child.stdout.resume();child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error('Screenshot exit '+code)));
  });
 }
 console.log('PASS: portrait tablet and desktop Chrome, 21/70/120 rows, units, sticky header, partial and batch, preserved scroll/selection, read-only alternate stage');
}finally{server.close();}
