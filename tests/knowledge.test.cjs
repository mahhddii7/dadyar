require('./register.cjs');
const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dadyar-graph-'));
process.env.DATA_DIR = temp;
after(() => fs.rmSync(temp, {recursive:true,force:true}));
const {parseDelimited}=require('../src/server/ingestion/tabular.ts');
const {selectedGraph,removeGraphSource}=require('../src/server/graph/store.ts');
const {graphView,exactEntityKeys}=require('../src/server/graph/read.ts');
const {questionGraph}=require('../src/server/graph/evidence.ts');
const {planSeating,isSeatReleaseQuestion}=require('../src/server/analysis/seating.ts');
const {analyzeFiles}=require('../src/server/analysis/workflow.ts');
const {graphFields}=require('../src/server/graph/entities.ts');
const {requestModel,getModelStatus}=require('../src/server/ai/provider.ts');
const {parseImage}=require('../src/server/ingestion/vision.ts');
const {actionFormat}=require('../src/server/analysis/tools/schema.ts');
const read=name=>fs.readFileSync(path.join(__dirname,'../examples/workplace',name),'utf8');
const table=(name,text=read(name))=>({id:randomUUID(),name,uploadedAt:'2026-01-01',...parseDelimited(text,',',[])});
const seats=table('seats.csv'),people=table('people.csv'),buildings=table('buildings.csv');
const note={id:randomUUID(),name:'note.txt',kind:'document',text:read('note.txt'),uploadedAt:'2026-01-01'};
const all=[seats,people,buildings,note];
const plan=(sources,q='کدوم طبقه رو بفروشم؟')=>planSeating(q,{intent:'seat_release'},sources,{}).answerData;

test('natural Persian sell question triggers the data planner and seat rows infer occupancy without status',()=>{
  const question='میخوام ساختمان هارو پس بدم. به ترتیب کدوم ساختمان یا طبقه رو پس بدم که همه سیت داشته باشن';
  assert.ok(isSeatReleaseQuestion(question));
  const statusless=table('seats-statusless.csv',read('seats.csv').split('\n').map(line=>line.split(',').filter((_,i)=>i!==3).join(',')).join('\n'));
  const p=plan([statusless,people,buildings],question);
  assert.equal(p.issue,undefined,p.answer);
  assert.deepEqual([p.capacity,p.demand],[7,5]);
  assert.ok(p.answer.includes('فهرست نفرات ۵ نفر یکتا دارد'));
  assert.match(p.answer,/وضعیت سیت در فایل موجود نیست/u);
  assert.equal(p.sources[0].role,'seat_inventory');
});
test('sale plans use all seven seats and all five people, including unassigned people',()=>{
  assert.ok(isSeatReleaseQuestion('کدوم طبقه رو بفروشم؟'));
  const p=plan([seats,people,buildings]);
  assert.equal(p.issue,undefined,p.answer);
  assert.deepEqual([p.capacity,p.demand],[6,5]);
  assert.equal(p.scenarios[0].steps.length,1);
  assert.match(p.scenarios[0].steps[0].place,/باران/);
  assert.equal(p.scenarios[0].steps[0].spare,0);
  assert.equal(p.scenarios[0].next.shortfall,2);
});
test('inconsistent roster references cannot produce a sale recommendation',()=>{
  const wrong=table('roster.csv',read('people.csv').replace('P01,سارا,B01,F01,S01','P01,سارا,B01,F01,S02'));
  const p=plan([seats,wrong,buildings]); assert.ok(p.issue);assert.deepEqual(p.scenarios,[]);assert.match(p.answer,/هم‌خوان/);
});
test('three hops resolve the correct seat/floor/building and cite source rows and a document',()=>{
  const item=questionGraph('ارتباط‌های P01 را نشان بده',all);
  assert.ok(item);assert.equal(item.data.focus,'نفر سارا (P01)');
  assert.ok(item.data.paths.some(e=>e.relation==='در ساختمان' && e.to.includes('سرو')));
  assert.equal(item.data.documents[0].sourceId,note.id);
  assert.ok(item.citations.some(c=>c.sourceId===seats.id && c.rowNumber===2));
  assert.equal(exactEntityKeys(selectedGraph(all),['s01']).length,3);
});
test('selected sources bound nodes, edges, citations and document mentions',()=>{
  const scope=selectedGraph([seats]);
  const view=graphView(scope,{focus:exactEntityKeys(scope,['p01'])[0],depth:3});
  assert.ok(view.nodes.length);assert.ok(view.links.length);assert.deepEqual(view.documents,[]);
  assert.ok(view.links.every(link=>link.citations.every(c=>c.sourceId===seats.id)));
  assert.ok(view.nodes.every(n=>n.label!=='سارا' && n.label!=='سرو'));
  const name=graphView(scope,{search:'سارا'});assert.deepEqual(name.nodes,[]);
  assert.deepEqual(graphView(scope,{focus:'not-selected'}).nodes,[]);
});
test('generic ID types join unrelated schemas only on qualified, exact IDs',()=>{
  const a=table('orders','شناسه_سفارش,شناسه_مشتری\n001,C17\n01,C29');
  const b=table('billing','شناسه_مشتری,شماره_سند\nC17,D9');
  const scope=selectedGraph([a,b]);const view=graphView(scope,{focus:exactEntityKeys(scope,['c17'])[0]});
  assert.deepEqual(new Set(view.nodes.map(n=>n.code)),new Set(['C17','001','D9']));
  assert.ok(view.links.every(e=>e.relation==='هم‌ردیف'));
  assert.equal(graphFields(['paid','grid','amount','status'],'test').fields.length,0);
  assert.equal(graphFields(['شناسه_نفر','کد_پرسنلی'],'test').fields.length,0);
  assert.equal(questionGraph('سرنوشت C17 و C29 چیست؟',[a,b]),undefined);
});
test('reopening the same scope uses its disk index and deletion removes facts',()=>{
  const file=table('a','asset_id,invoice_id\nA99,I99');
  const scope=selectedGraph([file]);assert.equal(graphView(scope).totals.links,1);
  assert.equal(graphView(selectedGraph([{...file,rows:[]}])).totals.links,1);
  removeGraphSource(file.id);assert.deepEqual(graphView(scope).totals,{nodes:0,links:0});
});
test('overview reports a calculated concentration, numeric range and missing values without a model',async()=>{
  const f=table('فروش.csv','تیم,مبلغ\nالف,10\nالف,30\nب,');
  const r=await analyzeFiles('از این فایل‌ها چی میفهمی؟',[f]);
  assert.equal(r.usedModel,false);assert.equal(r.result.evidence[0].coverage.scannedRows,3);
  assert.match(r.answer,/۶۶٫۶۷/);assert.match(r.answer,/۲۰/);assert.match(r.answer,/خالی/);
});
test('local Ollama sends a bounded structured plan and supports local OCR without cloud credentials',async(t)=>{
  const saved={...process.env};
  Object.assign(process.env,{AI_PROVIDER:'ollama',OLLAMA_MODEL:'gemma3:4b',OLLAMA_BASE_URL:'http://127.0.0.1:11434',AI_OCR_ENABLED:'true',AI_VISION_MODEL:'gemma3:4b'});
  delete process.env.AI_API_KEY;
  t.after(()=>{process.env=saved;});
  const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(url.endsWith('/api/tags')) return Response.json({models:[{name:'gemma3:12b'}]});
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    assert.equal(init.headers.Authorization,undefined);
    const b=JSON.parse(init.body);assert.equal(b.model,'gemma3:4b');assert.equal(b.options.num_ctx,8192);assert.equal(typeof b.format,'object');
    const result=b.messages.at(-1).images?{text:'اصل سند',tables:[],uncertain:false}:{type:'clarify',question:'کدام پرونده؟'};
    return Response.json({message:{content:JSON.stringify(result)},done_reason:'stop'});
  });
  assert.equal((await getModelStatus()).available,false);
  assert.equal(JSON.parse(await requestModel([{role:'user',content:'نمونه'}],true,undefined,actionFormat)).type,'clarify');
  assert.match((await parseImage(Buffer.from('synthetic image'),'image/png')).text,/اصل سند/);
  assert.equal(mock.mock.callCount(),3);
});


test('a mixed workbook keeps sheet roles, mappings and the winning row separate', () => {
  const sheets = { 'ساختمان':buildings, 'صندلی':seats, 'نفرات':people };
  const book = { id:randomUUID(), kind:'table', name:'مکان.xlsx', uploadedAt:'2026-01-01',
    columns:[...new Set(Object.values(sheets).flatMap(file => file.columns))],
    sheetColumns:Object.fromEntries(Object.entries(sheets).map(([name,file]) => [name,file.columns])),
    rows:Object.entries(sheets).flatMap(([name,file]) => file.rows.map(row => ({...row,__sheet:name}))) };
  const result = plan([book]);
  assert.equal(result.issue,undefined,result.answer);
  assert.deepEqual([result.capacity,result.demand],[6,5]);
  assert.equal(new Set(result.sources.map(s => s.mappingKey)).size,3);
  assert.deepEqual(result.sources.map(s => s.role),['building_lookup','seat_inventory','people_roster']);
  const step = result.scenarios[0].steps[0];
  assert.deepEqual([step.citation.sourceId,step.citation.sheet,step.citation.rowNumber],[book.id,'صندلی',7]);
});

test('repeated seat labels keep distinct floors and a stale deleted source cannot restore its graph', () => {
  const f = table('copy.csv',read('seats.csv'));
  assert.equal(exactEntityKeys(selectedGraph([f]),['s01']).length,3);
  removeGraphSource(f.id);
  assert.throws(() => selectedGraph([f]), /حذف شد/);
});
test('ID namespaces and contradictory vacant-seat rows do not prove an assignment', () => {
  const identity = table('orders.csv','شناسه_فاکتور,asset_id\nF1,A8');
  const numbering = table('bills.csv','شماره_فاکتور,asset_id\nF1,A9');
  assert.equal(exactEntityKeys(selectedGraph([identity,numbering]),['f1']).length,2);
  const wrong = table('bad.csv','seat_id,person_id,status\nS01,P99,free');
  const view = graphView(selectedGraph([wrong]),{search:'P99'});
  assert.ok(view.notices.length);
  assert.ok(!view.links.some(e => e.relation==='ثبت‌شده برای سیت'));
});
test('a location question follows directed assignments and clarifies homonyms', async () => {
  const result = await analyzeFiles('سارا کجاست؟',all);
  assert.equal(result.usedModel,false);
  assert.match(result.answer,/سرو/); assert.match(result.answer,/همکف/); assert.match(result.answer,/S01/);
  assert.doesNotMatch(result.answer,/باران|دوم/);
  const extra = table('هم‌نام.csv','شناسه_نفر,نام\nP09,سارا');
  const ambiguous = await analyzeFiles('سارا کجاست؟',[...all,extra]);
  assert.equal(ambiguous.result.status,'clarification'); assert.match(ambiguous.answer,/شناسه/);
});
test('a literal aggregation scans all compatible rows and cites both extremes of a long ranking', async () => {
  const text = Array.from({length:16},(_,i) => 'واحد'+i+','+(i+1)).join('\n');
  const a = table('الف.csv','تیم,مبلغ\n'+text), b = table('ب.csv','تیم,مبلغ\nواحد0,2');
  const result = await analyzeFiles('مجموع مبلغ در همه فایل‌ها به تفکیک تیم از زیاد به کم مرتب کن',[a,b]);
  assert.equal(result.usedModel,false); assert.equal(result.result.status,'answered');
  assert.equal(result.result.evidence[0].coverage.scannedRows,17);
  assert.match(result.answer,/واحد15/); assert.match(result.answer,/واحد1»/);
  assert.equal(result.result.evidence[0].data.rows.at(-1)['مجموع مبلغ'],2);
  const total = await analyzeFiles('جمع مبلغ چقدره؟',[a]);
  assert.equal(total.usedModel,false); assert.match(total.answer,/۱۳۶/);
  const {metricAnswer} = require('../src/server/analysis/metric-answer.ts');
  const {createDatasets} = require('../src/server/analysis/tools/datasets.ts');
  assert.equal(metricAnswer('جمع مبلغ فقط برای واحد اول',[a],createDatasets([a])),undefined);
});
test('document search preserves the rare identifier, its section and deterministic source order', () => {
  const {rankPassages} = require('../src/server/analysis/document-search.ts');
  const parts = ['مقررات تحویل بسته عادی','راهنمای تحویل پرونده B47 با پیک','راهنمای لغو سفارش'].map((text,i) => ({text,section:i+1}));
  assert.equal(rankPassages(parts,'درباره تحویل B47 چه گفته شده است؟',1)[0].section,2);
  assert.deepEqual(rankPassages(parts,'موشکافانه',3),[]);
});
test('a number must be supported by its own paragraph and Persian-digit references normalize', () => {
  const {validateAnswer,parseAction} = require('../src/server/analysis/workflow.ts');
  const evidence = [{id:'R1',data:{amount:17}},{id:'R2',data:{amount:91}}];
  const good = parseAction(JSON.stringify({type:'answer',answer:'جمع ۱۷. [R۱]\nجمع ۹۱. [R۲]',evidenceIds:['R۱','R۲']}));
  assert.doesNotThrow(() => validateAnswer(good.answer,good.evidenceIds,evidence));
  assert.throws(() => validateAnswer('مبلغ ۹۱ [R1]\nمبلغ ۱۷ [R2]',['R1','R2'],evidence),/همین بند/);
});
