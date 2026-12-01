/* Run: node tests-v1.cjs ; synthetic data, no network. */
const assert=require('node:assert/strict'),M=require('./draft-v1.js');
const Q=[{units:['cm']},{units:['cm','cm']}],empty=()=>[{answers:[''],text:'',strokes:[]},{answers:['',''],text:'',strokes:[]}];
(async()=>{
 let base=empty(),work=M.clone(base);work[1].answers=['3','4'];work[1].strokes=[{erase:false,points:[[.1,.2],[.3,.4]]}];
 assert.equal(M.diff(base,work).length,1);assert(M.equal(M.apply(base,M.diff(base,work)),work));assert(M.valid(work,Q));
 assert(!M.valid([{answers:['1'],text:'',strokes:[]}],Q));
 assert(!M.valid([{answers:['1'],text:'',strokes:[{erase:false,points:[[Infinity,0]]}]},base[1]],Q));
 assert(M.equal({a:1,b:2},{b:2,a:1}));
 const mem=new Map(),ls={getItem:k=>mem.get(k)||null,setItem:(k,v)=>mem.set(k,v)};
 const store=M.createStore(ls,null),key=M.key('test-project','student-a','exam-a');
 const record={schema:1,project:'test-project',student:'student-a',exam:'exam-a',work,version:'v1',pending:null};
 assert(await store.put(key,record).done);assert(M.equal((await M.createStore(ls,null).get(key)).work,work));
 assert(M.scope(record,'test-project','student-a','exam-a'));assert(!M.scope(record,'test-project','student-b','exam-a'));
 assert.equal(M.recover(record,{work:base,version:'v1'}),'resume');
 assert.equal(M.recover(record,{work:base,version:'v2'}),'conflict');
 assert.equal(M.recover({...record,pending:{rid:'req1'}},{work:base,version:'v2',last_request:'req1'}),'resume');
 assert.equal(M.recover(record,{work,version:'v2'}),'same');
 const denied=M.createStore({getItem(){throw Error('denied')},setItem(){throw Error('quota')}},null);
 assert.equal(await denied.put(key,record).done,false);
 // In-memory model of the SQL protocol. This does NOT execute Postgres.
 function server(){let state={version:1,work:empty(),submitted:false,last:null};
  return {get:()=>M.clone(state),send(req){if(state.last?.rid===req.rid&&state.last.version===state.version){assert(M.equal(state.last.req,req));return state.last.reply;}
   if(state.submitted)return {accepted:false,submitted:true,version:state.version};
   if(req.base_version!==state.version)return {accepted:false,conflict:true,version:state.version};
   state.work=M.apply(state.work,req.changes);state.version++;state.submitted=req.finish;
   const reply={accepted:true,version:state.version,submitted:state.submitted};state.last={rid:req.rid,version:state.version,req:M.clone(req),reply};return reply;}};
 }
 let s=server(),req={rid:'save-a',base_version:1,changes:M.diff(empty(),work),finish:false};
 s.send(req);assert.equal(s.send(req).version,2);assert.equal(s.get().version,2);
 assert.equal(s.send({...req,rid:'stale'}).conflict,true);
 const final={rid:'finish-a',base_version:2,changes:[],finish:true};s.send(final);
 assert.equal(s.send(final).accepted,true);assert.equal(s.send({...final,rid:'other'}).accepted,false);assert(M.equal(s.get().work,work));
 // 20/50/100 independent synthetic state machines, not a real load test.
 for(const count of [20,50,100]){const sims=Array.from({length:count},()=>server());for(let i=0;i<count;i++){let req={rid:'save-'+i,base_version:1,changes:M.diff(empty(),work),finish:false};sims[i].send(req);sims[i].send(req);sims[i].send({rid:'final-'+i,base_version:2,changes:[],finish:true});}assert(sims.every(x=>x.get().submitted&&M.equal(x.get().work,work)));}
 console.log('PASS: diff/apply, validation, scoped local fallback/reload, conflicts, storage failure, lost ACK/idempotency protocol model, 20/50/100 independent model submissions');
})().catch(e=>{console.error(e);process.exitCode=1});
