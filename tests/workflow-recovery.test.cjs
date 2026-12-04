require('./register.cjs');
const {test}=require('node:test');const assert=require('node:assert/strict');
const {analyzeFiles,isSchemaQuestion}=require('../src/server/analysis/workflow.ts');
const {parseDelimited}=require('../src/server/ingestion/tabular.ts');
const {planSeating}=require('../src/server/analysis/seating.ts');
const {randomUUID}=require('node:crypto');
const table=(name,text)=>({id:randomUUID(),name,uploadedAt:'2026-01-01',...parseDelimited(text,',',[])});
const sales=table('sales.csv','واحد,مبلغ\nA,11\nB,26');
test('schema route never intercepts questions about computed column values',()=>{
 assert.equal(isSchemaQuestion('جمع ستون مبلغ چقدره؟'),false);
 assert.equal(isSchemaQuestion('بیشترین مقدار ستون مبلغ چیه؟'),false);
 assert.equal(isSchemaQuestion('ستون های فایل رو بگو'),true);
});
test('capacity table and independent roster compute demand without asking for counts',()=>{
 const cap=table('capacity.csv','شناسه_ساختمان,نام_ساختمان,طبقه,ظرفیت\nB1,سرو,1,5\nB2,باران,1,2');
 const people=table('staff.csv','شناسه_نفر,شناسه_سیت\nP1,S1\nP2,S2\nP3,');
 const result=planSeating('کدام ساختمان را پس بدهم؟',{intent:'seat_release'},[cap,people],{}).answerData;
 assert.equal(result.issue,undefined,result.answer);assert.deepEqual([result.capacity,result.demand],[7,3]);assert.equal(result.scenarios[0].steps[0].remaining,5);
});
test('file name cannot turn a roster into a seat inventory',()=>{
 const seats=table('inventory.csv','ساختمان,طبقه,شناسه_سیت,وضعیت,شناسه_نفر\nB1,1,S1,اشغال,P1\nB1,1,S2,آزاد,');
 const people=table('visits-seats.csv','شناسه_نفر,ساختمان,طبقه,شناسه_سیت\nP1,B1,1,S1\nP2,,,');
 const result=planSeating('کدام طبقه را پس بدهم؟',{intent:'seat_release'},[seats,people],{}).answerData;
 assert.equal(result.issue,undefined,result.answer);assert.deepEqual([result.capacity,result.demand],[2,2]);assert.equal(result.scenarios[0].steps.length,0);
});
test('early clarification triggers data inspection; repeated tools converge to a required final answer',async()=>{
 const original=global.fetch;const prior={...process.env};let calls=0;
 Object.assign(process.env,{AI_PROVIDER:'ollama',OLLAMA_MODEL:'qwen2.5:7b',AI_MAX_STEPS:'6'});
 global.fetch=async(_,options)=>{
  const body=JSON.parse(options.body);calls++;
  const last=JSON.parse(body.messages.at(-1).content);let action;
  if(calls===1)action={type:'clarify',question:'مقادیر را بدهید'};
  else if(calls===2 || calls===3)action={type:'tools',calls:[{type:'query',datasetIds:[sales.id+':T1'],metrics:[{name:'total',operation:'sum',column:'مبلغ'}]}]};
  else {
   assert.match(last.instruction,/final turn/i);
   const result=last.toolResults.find(item=>item.tool==='query');assert.equal(result.data.rows[0].total,37);
   action={type:'answer',answer:`مجموع برابر ۳۷ است. [${result.id}]`,evidenceIds:[result.id]};
  }
  return new Response(JSON.stringify({message:{content:JSON.stringify(action)}}));
 };
 try { const result=await analyzeFiles('کل هزینه ثبت شده چنده؟',[sales]);assert.equal(result.result.status,'answered',result.answer);assert.equal(calls,4);assert.equal(result.result.evidence.filter(e=>e.tool==='query').length,1); }
 finally {global.fetch=original;for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);}
});
