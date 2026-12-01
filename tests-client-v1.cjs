/* Synthetic actual client-core tests. Run node tests-client-v1.cjs. No live network. */
const assert=require('node:assert/strict'),fs=require('node:fs'),M=require('./draft-v1.js');
const src=fs.readFileSync(__dirname+'/app-v1.js','utf8');
const core=src.slice(src.indexOf('function localKey()'),src.indexOf('function results()'));
const empty=()=>[{answers:[''],text:'',strokes:[]},{answers:[''],text:'',strokes:[]}];
function harness(){
 let server={work:empty(),version:'1',submitted:null,last:null},requests=[],fail=false,lose=false;
 const rpc=async(name,args)=>{
  assert.equal(name,'sync_v1');let req=M.clone(args);requests.push(req);
  if(fail){let e=Error('offline');e.transient=true;throw e;}
  if(server.last?.req.rid===req.rid){assert(M.equal(server.last.req,req));return M.clone(server.last.reply);}
  if(server.submitted)return {accepted:false,submitted:server.submitted,result:[true,true],version:server.version};
  if(req.base_version!==server.version)return {accepted:false,conflict:true,version:server.version};
  server.work=M.apply(server.work,req.changes);server.version=String(Number(server.version)+1);server.submitted=req.finish?'submitted':null;
  const reply={accepted:true,version:server.version,submitted:server.submitted,result:req.finish?[true,true]:null};server.last={req,reply};
  if(lose){lose=false;let e=Error('lost response');e.transient=true;throw e;}
  return M.clone(reply);
 };
 const mem=new Map(),storage={put(k,v){mem.set(k,M.clone(v));return {local:true,done:Promise.resolve(true)};},get(k){return Promise.resolve(mem.get(k));}};
 const make=new Function('MA1','rpc','draftStore','initial',`
 const project='test';const session={id:'student',token:'synthetic',login:'01'};let exam={questions:[{units:['cm']},{units:['cm']}],submitted:null},eid='exam',work=MA1.clone(initial),baseWork=MA1.clone(initial),baseVersion='1',pendingRequest=null,finalWanted=false,conflict=false,localDurable=false,localJob=Promise.resolve(false),localSeq=0,epoch=1,backupRecord=null,dirty=false,closing=false,submitFlight=null,saveFlight=null,timer=null,revision=0,retryDelay=15000,index=0;
 let resultCount=0,renderCount=0,timerCount=0,nextID=0;
 const crypto={randomUUID:()=>String(++nextID)},localStorage={removeItem(){}},$=()=>null;
 const app={querySelectorAll:()=>[],querySelector:()=>null};const el=()=>({append(){}}),button=()=>({});const results=()=>resultCount++;const renderQuestion=()=>renderCount++;
 const setTimeout=(fn,delay)=>{timerCount++;if(delay<10000)Promise.resolve().then(fn);return timerCount;},clearTimeout=()=>{};
 `+core+`
 return {edit(i,v){work[i].answers[0]=v;changed();},save,state:()=>({work:MA1.clone(work),baseVersion,pendingRequest,dirty,conflict,finalWanted,submitted:exam.submitted,resultCount,timerCount})};
 `);
 const client=make(M,rpc,storage,empty());
 return {client,server,requests,mem,setFail:v=>fail=v,lose:()=>lose=true};
}
(async()=>{
 const h=harness(),c=h.client;
 c.edit(0,'10');let first=c.state().timerCount;c.edit(0,'11');assert.equal(c.state().timerCount,first,'editing does not reset periodic timer');
 h.setFail(true);await c.save(false).catch(()=>{});assert(c.state().pendingRequest);assert(h.mem.size);assert.equal(h.server.version,'1');
 h.setFail(false);h.lose();await c.save(false).catch(()=>{});assert.equal(h.server.version,'2');assert(c.state().pendingRequest);
 await c.save(false);assert.equal(h.server.version,'2');assert.equal(h.requests[0].rid,h.requests[2].rid);assert.equal(c.state().dirty,false);
 c.edit(1,'20');await c.save(true);assert.equal(c.state().submitted,'submitted');assert.deepEqual(h.server.work.map(x=>x.answers[0]),['11','20']);assert.equal(c.state().resultCount,1);
 const k=harness();k.client.edit(0,'99');k.server.version='2';await k.client.save(false).catch(()=>{});assert.equal(k.client.state().conflict,true);assert.equal(k.server.work[0].answers[0],'');assert(k.mem.size);
 console.log('PASS: actual extracted client core: fixed save interval, offline draft, lost ACK retry with same ID, exact final submission, conflict preservation.');
})().catch(e=>{console.error(e);process.exitCode=1});
