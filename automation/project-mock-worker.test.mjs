import test from 'node:test';
import assert from 'node:assert/strict';
import {createMockWorker} from './project-mock-worker.mjs';
test('disabled by default',()=>{const w=createMockWorker();const r=w.enqueue('A');assert.equal(w.runNext(),null);assert.equal(w.get(r.id).status,'pending');});
test('deduplicates and processes sequentially',()=>{const w=createMockWorker({enabled:true});const a=w.enqueue('A B');assert.equal(w.enqueue('ab').id,a.id);w.enqueue('C');assert.equal(w.runNext().code,'MOCK-1');assert.equal(w.runNext().code,'MOCK-2');assert.equal(w.runNext(),null);});
test('reuses existing code',()=>{const w=createMockWorker({enabled:true,projects:[{code:'001',name:'A'}]});w.enqueue('A');assert.equal(w.runNext().code,'001');});
test('ambiguous results fail closed',()=>{const w=createMockWorker({enabled:true,projects:[{code:'001',name:'A'},{code:'002',name:'A'}]});w.enqueue('A');assert.equal(w.runNext().status,'unknown');});
