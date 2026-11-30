import test from 'node:test';
import assert from 'node:assert/strict';
import {parseProjectRows,registerProject,readVisibleProjects} from './project-selectors.mjs';
const entries=[
 {cid:'tbody—PJT_CD—00001',text:'00001'},
 {cid:'tbody—PJT_DES—00001',text:'모의 프로젝트'},
];
test('preserves leading zero and pairs name',()=>{
 assert.deepEqual(parseProjectRows(entries),[{code:'00001',name:'모의 프로젝트'}]);
});
test('rejects missing name',()=>assert.throws(()=>parseProjectRows(entries.slice(0,1))));
test('rejects mismatched code',()=>assert.throws(()=>parseProjectRows([{...entries[0],text:'00002'},entries[1]])));
test('rejects duplicate result',()=>assert.throws(()=>parseProjectRows([...entries,entries[0]])));
test('empty search',()=>assert.deepEqual(parseProjectRows([]),[]));
test('reads mock DOM without network',async()=>{
 const page={locator:()=>({evaluateAll:fn=>fn(entries.map(e=>({getAttribute:()=>e.cid,textContent:e.text})))})};
 assert.deepEqual(await readVisibleProjects(page),[{code:'00001',name:'모의 프로젝트'}]);
});
test('live registration remains disabled',async()=>assert.rejects(registerProject(),/PROJECT_LIVE_WRITE_DISABLED/));
