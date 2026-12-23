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
// 2026-12-14 개발 방향 변경: 공정 등록 폐지. 기존 작업지시서 화면 양식 그대로, 실적 등록 대신 출하팀(관리자) 완료 체크를 검증한다.
const ready=new Map(lines.filter(l=>l.order_id==='order-21').map(l=>[l.id,{line_id:l.id,ready_at:new Date().toISOString(),ready_by_name:'검증'}]));
const calls=[];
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
 const choose=n=>find('[aria-label="'+n+'번 품목 선택"]').click();
 window.confirm=()=>true;
 await wait(()=>button('작업지시서'));
 button('작업지시서').click();
 await wait(()=>document.querySelectorAll('.fw-list tbody tr').length===3);
 check(!find('.fw-detail-table'),'초기 목록 전용');
 check(!find('.fw-stages'),'공정 탭 숨김');
 check(find('.fw-list tbody tr:last-child').textContent.includes('완료'),'완료 발주서 뒤로 정렬');
 button('TEST-21').click();await wait(()=>document.querySelectorAll('.fw-detail-table tbody tr').length===21);
 check(find('.fw-note').textContent.includes('층별 포장'),'공통 특이사항');
 check(find('.fw-modal .fw-scroll tbody tr').textContent.includes('708 M'),'수주 수량');
 check(find('.fw-detail-table tbody tr').textContent.includes('236')&&find('.fw-detail-table tbody tr').textContent.includes('장'),'생산 단위');
 for(const n of [70,120]){
  button('← 뒤로').click();await wait(()=>button('TEST-'+n));
  button('TEST-'+n).click();await wait(()=>document.querySelectorAll('.fw-detail-table tbody tr').length===n);
 }
 if(new URLSearchParams(location.search).has('preview')){document.body.dataset.fieldTest='preview';return;}
 const scroll=find('.fw-modal .fw-scroll'),box=find('.fw-modal-box'); // 상세는 목록 위 팝업(2026-12-21): 팝업 안에서 스크롤
 check(scroll.scrollWidth<=scroll.clientWidth+1,'가로 스크롤');
 check(scroll.scrollHeight<=scroll.clientHeight+1,'표 안쪽 스크롤 없음');
 const head=scroll.querySelector('th');box.scrollTop=1500;document.getAnimations().forEach(a=>a.finish());
 await wait(()=>box.scrollTop>1000&&Math.abs(head.getBoundingClientRect().y-box.getBoundingClientRect().y-56)<2); // 고정 헤더(버튼 줄 56px 아래). 화면 없는 Chrome은 전환 움직임이 첫 장면에 멈출 때가 있어 먼저 끝낸다
 find('[aria-label="70번 완료 체크"]').click();
 await wait(()=>find('[aria-label="70번 완료 취소"]'));
 choose(71);choose(72);await wait(()=>find('.fw-modal .fw-pick-submit .fw-pick-count').textContent==='2');
 find('.fw-modal .fw-pick-submit').click();await wait(()=>find('[aria-label="72번 완료 취소"]'));
 find('[aria-label="70번 완료 취소"]').click();await wait(()=>find('[aria-label="70번 완료 체크"]'));
 check(find('.fw-paper-summary').textContent.includes('완료 2'),'완료 수');
 button('← 뒤로').click();await wait(()=>button('TEST-120'));
 check((button('TEST-120').closest('tr').querySelector('.fw-progress')?.title||'').includes('완료 2/120'),'목록 완료율'); // 12-22 목록 새 모양: 완료 수는 칸에 올리면 보이는 안내(title)에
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
   if(name==='set_mes_lines_ready'){
    let raw='';for await(const buf of req)raw+=buf;
    const row=JSON.parse(raw);calls.push({ids:row.p_line_ids.length,ready:row.p_ready});
    for(const id of row.p_line_ids){if(row.p_ready){if(!ready.has(id))ready.set(id,{line_id:id,ready_at:new Date().toISOString(),ready_by_name:'검증'});}else ready.delete(id);}
    return body(row.p_line_ids.length);
   }
   if(name==='list_mes_line_ready')return body([...ready.values()]);
   return body(({profiles:{user_id:uid,role:'admin',display_name:'출하 검증',stage:null},orders,order_lines:lines})[name]??[]);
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
 assert.deepEqual(calls,[{ids:1,ready:true},{ids:2,ready:true},{ids:1,ready:false}]);
 calls.length=0;for(const id of [...ready.keys()])if(!id.startsWith('order-21-'))ready.delete(id);
 }
 await mkdir('field-preview',{recursive:true});
 for(const [name,viewport] of [['tablet','768,1024'],['desktop','1440,900']]){
  await new Promise((resolve,reject)=>{
   const child=spawn('google-chrome',['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--window-size='+viewport,'--virtual-time-budget=10000','--screenshot=field-preview/'+name+'.png','http://127.0.0.1:'+server.address().port+'/?preview=1']);
   child.stderr.resume();child.stdout.resume();child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error('Screenshot exit '+code)));
  });
 }
 console.log('PASS: portrait tablet and desktop Chrome, 21/70/120 rows, units, sticky header, line/selected completion check and cancel, list completion rate');
}finally{server.close();}
