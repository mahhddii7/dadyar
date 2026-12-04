// HTTP acceptance checks with synthetic files. Set AI_PROVIDER=ollama to also
// exercise the actual installed model; no model answers are mocked here.
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const http=require('node:http');
const {once}=require('node:events');const fs=require('node:fs/promises');
const path=require('node:path');const os=require('node:os');
const normalize=s=>String(s).replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
async function main(){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dadyar-acceptance-'));
 const probe=http.createServer().listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
 const provider=process.env.AI_PROVIDER||'none';
 const server=spawn(process.execPath,['.next/standalone/server.js'],{env:{...process.env,PORT:String(port),HOSTNAME:'127.0.0.1',DATA_DIR:temp,AI_PROVIDER:provider},stdio:['ignore','pipe','pipe']});
 let logs='';server.stdout.on('data',d=>logs+=d);server.stderr.on('data',d=>logs+=d);
 const base=`http://127.0.0.1:${port}`;const results=[];
 const upload=async(files)=>{const form=new FormData();for(const [name,data]of files)form.append('files',new Blob([data]),name);const r=await fetch(base+'/api/files',{method:'POST',body:form});const b=await r.json();assert.equal(r.status,201,JSON.stringify(b));return b.sources.map(s=>s.id);};
 const check=async(question,ids,verify)=>{const start=Date.now();let body;try{const response=await fetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,sourceIds:ids}),signal:AbortSignal.timeout(610000)});body=await response.json();assert.equal(response.status,200,JSON.stringify(body));verify(body);results.push({question,passed:true,seconds:(Date.now()-start)/1000,answer:body.answer,steps:body.result?.steps,usedModel:body.usedModel});}catch(error){results.push({question,passed:false,seconds:(Date.now()-start)/1000,error:error.message,body});process.exitCode=1;}console.log(JSON.stringify(results.at(-1)));};
 try{
  let ready=false;for(let i=0;i<100;i++){try{await fetch(base+'/api/health');ready=true;break;}catch{}await new Promise(r=>setTimeout(r,100));}assert.ok(ready,logs);
  await check('کی هستی؟',[],b=>assert.equal(b.plan.intent,'assistant_info'));
  const names=['seats.csv','people.csv','buildings.csv'];const files=await Promise.all(names.map(async n=>[n,await fs.readFile(path.join(__dirname,'../examples/workplace',n))]));
  const workplace=await upload(files);
  await check('ستون های فایل ها رو بگو',workplace,b=>{assert.equal(b.usedModel,false);assert.match(b.answer,/شناسه_سیت/);assert.match(b.answer,/شناسه_نفر/);});
  for(const q of ['میخوام ساختمان هارو پس بدم. به ترتیب کدوم ساختمان یا طبقه رو پس بدم که همه سیت داشته باشن','کدوم طبقه رو بفروشم؟'])await check(q,workplace,b=>{assert.equal(b.result.issue,undefined,b.answer);assert.deepEqual([b.result.capacity,b.result.demand],[6,5]);assert.ok(b.result.scenarios.every(s=>s.steps.length===1&&s.steps[0].remaining===5));});
  await check('سارا کجاست؟',workplace,b=>assert.match(b.answer,/سرو/));
  const cap=await upload([['capacity.csv','شناسه_ساختمان,طبقه,ظرفیت\nB1,1,5\nB2,1,2'],['employees.csv','شناسه_نفر\nP1\nP2\nP3']]);
  await check('کدام ساختمان را پس بدهم؟',cap,b=>{assert.equal(b.result.issue,undefined,b.answer);assert.deepEqual([b.result.capacity,b.result.demand],[7,3]);});
  const sales=await upload([['sales.csv','واحد,وضعیت,مبلغ\nA,تأیید,11\nA,لغو,90\nB,تأیید,26\nB,تأیید,13']]);
  await check('جمع مبلغ چقدر است؟',sales,b=>assert.match(normalize(b.answer),/140/));
  await check('میانگین مبلغ چقدر است؟',sales,b=>assert.match(normalize(b.answer),/35/));
  await check('تعداد ردیف ها چقدر است؟',sales,b=>assert.match(normalize(b.answer),/4/));
  await check('جمع مبلغ به تفکیک واحد',sales,b=>{assert.match(normalize(b.answer),/101/);assert.match(normalize(b.answer),/39/);});
  if(provider==='ollama'){
   const answered=b=>assert.equal(b.result.status,'answered',b.answer);
   await check('جمع ستون مبلغ چقدره؟',sales,b=>{answered(b);assert.match(normalize(b.answer),/140/);assert.notEqual(b.result.evidence[0]?.tool,'schema');});
   await check('فقط برای ردیف‌های دارای وضعیت «تأیید»، جمع مبلغ چقدر است؟',sales,b=>{answered(b);assert.match(normalize(b.answer),/50/);});
   await check('کدام واحد بیشترین مجموع مبلغ را دارد و مبلغ آن چند است؟',sales,b=>{answered(b);assert.match(b.answer,/A/);assert.match(normalize(b.answer),/101/);});
   const docs=await upload([['guide.txt','تحویل عادی حداکثر هشت روز طول می‌کشد. مهلت تحویل سفارش فوری طبق این راهنما ۲۳ ساعت است.']]);
   await check('مهلت تحویل سفارش فوری طبق راهنما چقدر است؟ عدد و واحد را بنویس.',docs,b=>{answered(b);assert.match(normalize(b.answer),/23\s*ساعت/);});
  }
  console.log(`ACCEPTANCE ${results.filter(r=>r.passed).length}/${results.length} provider=${provider} model=${process.env.OLLAMA_MODEL||''}`);
  if(process.env.ACCEPTANCE_REPORT)await fs.writeFile(process.env.ACCEPTANCE_REPORT,JSON.stringify({provider,model:process.env.OLLAMA_MODEL,results},null,2));
 }finally{server.kill();await once(server,'exit');await fs.rm(temp,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
