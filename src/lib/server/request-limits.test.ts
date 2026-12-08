import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	MAX_WEBHOOK_BODY_BYTES,
	readBoundedBody,
	requestBudget,
	utf8ByteLength,
	webhookBodyTooLarge
} from './request-limits';

describe('webhook request limits', () => {
	test('rejects invalid and oversized declared lengths', () => {
		assert.equal(webhookBodyTooLarge(null), false);
		assert.equal(webhookBodyTooLarge(String(MAX_WEBHOOK_BODY_BYTES)), false);
		assert.equal(webhookBodyTooLarge(String(MAX_WEBHOOK_BODY_BYTES + 1)), true);
		assert.equal(webhookBodyTooLarge('-1'), true);
		assert.equal(webhookBodyTooLarge('not-a-number'), true);
	});

	test('measures UTF-8 bytes rather than JavaScript code units', () => {
		assert.equal(utf8ByteLength('mail'), 4);
		assert.equal(utf8ByteLength('📧'), 4);
	});
});

 test('bounded streaming rejects an oversized chunked body and accepts exact limits',async()=>{
  assert.deepEqual([...await readBoundedBody(new Response(new Uint8Array([1,2,3])).body,3)],[1,2,3]);
  await assert.rejects(readBoundedBody(new ReadableStream({start(c){c.enqueue(new Uint8Array(2));c.enqueue(new Uint8Array(2));c.close();}}),3),/too large/);
 });

test('request hook preserves a bounded same-origin JSON body and rejects wrong content types',async()=>{
 const {handle}=await import('../../hooks.server');
 for(const type of ['application/json','text/plain']) {
  let resolved=false;
  const request=new Request('https://mail.test/api/auth/login',{method:'POST',headers:{Origin:'https://mail.test','Content-Type':type},body:JSON.stringify({email:'audit@example.test',password:'synthetic-only'})});
  const result=await handle({event:{request,url:new URL(request.url),cookies:{get:()=>undefined},locals:{}} as any,resolve:async(event)=>{resolved=true;assert.equal((await event.request.json()).email,'audit@example.test');return new Response('ok');}});
  assert.equal(result.status,type==='application/json'?200:415);assert.equal(resolved,type==='application/json');
 }
});

test('draft save accepts a null id for a new draft and names the bad field otherwise',async()=>{
 const {handle}=await import('../../hooks.server');
 const send=async(body:unknown)=>{
  const request=new Request('https://mail.test/api/drafts',{method:'POST',headers:{Origin:'https://mail.test','Content-Type':'application/json'},body:JSON.stringify(body)});
  return handle({event:{request,url:new URL(request.url),cookies:{get:()=>undefined},locals:{}} as any,resolve:async()=>new Response('ok')});
 };
 assert.equal((await send({id:null,to:'a@b.test',subject:'',html:'<p>This is a Test</p>',text:'This is a Test'})).status,401); // passes body validation; only auth rejects it
 const bad=await send({to:5});
 assert.equal(bad.status,400);
 assert.match((await bad.json()).error,/to must be text/);
});

test('bulk mail actions count as mutations, never against the send allowance', () => {
	const bulk = requestBudget('/api/mail/actions', 'POST');
	assert.equal(bulk.quota, 'mutation');
	assert.equal(bulk.limit, 262144);
	assert.equal(bulk.checkMessageFields, true);
	assert.equal(requestBudget('/api/mail', 'POST').quota, 'mail');
	assert.equal(requestBudget('/api/mail/abc', 'POST').quota, 'mail');
	assert.equal(requestBudget('/api/mail/abc', 'PATCH').quota, 'mutation');
	assert.equal(requestBudget('/api/drafts', 'POST').quota, 'draft');
	assert.equal(requestBudget('/api/labels', 'POST').quota, null);
	assert.equal(requestBudget('/api/calendar/import', 'POST').limit, 3300000);
});
