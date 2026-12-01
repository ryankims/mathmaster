/* MathMaster draft helpers, no session secrets stored. */
(function(root){
 const clone=x=>JSON.parse(JSON.stringify(x));
 const equal=(a,b)=>{if(a===b)return true;if(!a||!b||typeof a!==typeof b||typeof a!=='object'||Array.isArray(a)!==Array.isArray(b))return false;const ak=Object.keys(a),bk=Object.keys(b);return ak.length===bk.length&&ak.every(k=>Object.prototype.hasOwnProperty.call(b,k)&&equal(a[k],b[k]));};
 const diff=(base,work)=>work.flatMap((w,i)=>equal(base[i],w)?[]:[{i,work:clone(w)}]);
 const apply=(base,changes)=>{const out=clone(base);for(const p of changes)out[p.i]=clone(p.work);return out;};
 const valid=(w,qs)=>Array.isArray(w)&&w.length===qs.length&&w.every((q,i)=>q&&Array.isArray(q.answers)&&q.answers.length===qs[i].units.length&&q.answers.every(a=>typeof a==='string')&&typeof q.text==='string'&&Array.isArray(q.strokes)&&q.strokes.every(s=>s&&typeof s.erase==='boolean'&&Array.isArray(s.points)&&s.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))));
 const key=(project,student,exam)=>'ma1:'+project+':'+student+':'+exam;
 const scope=(r,project,student,exam)=>r?.schema===1&&r.project===project&&r.student===student&&r.exam===exam;
 const recover=(local,server)=>local&&equal(local.work,server.work)?'same':local&&(local.version===server.version||(local.pending?.rid&&local.pending.rid===server.last_request))?'resume':'conflict';
 function createStore(ls,idb){
   let dbPromise=null,running=null,last=0;
   const pending=new Map();
   function db(){
     if(!idb)return Promise.reject(Error('IndexedDB unavailable'));
     if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
       let expired=false;const req=idb.open('mathmaster-drafts-v1',1);
       const timer=setTimeout(()=>{expired=true;reject(Error('storage open timeout'));},3000);
       req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('drafts'))req.result.createObjectStore('drafts');};
       req.onsuccess=()=>{clearTimeout(timer);if(expired){req.result.close();return;}resolve(req.result);};
       req.onerror=()=>{clearTimeout(timer);reject(req.error);};
       req.onblocked=()=>{clearTimeout(timer);expired=true;reject(Error('storage blocked'));};
     }).catch(e=>{dbPromise=null;throw e;});
     return dbPromise;
   }
   async function getIDB(k){
     const d=await db();return new Promise((res,rej)=>{
       const tx=d.transaction('drafts','readonly'),r=tx.objectStore('drafts').get(k);
       const timer=setTimeout(()=>{try{tx.abort();}catch{}rej(Error('storage read timeout'));},4000);
       r.onsuccess=()=>{clearTimeout(timer);res(r.result);};r.onerror=()=>{clearTimeout(timer);rej(r.error);};
       tx.onabort=()=>{clearTimeout(timer);rej(tx.error||Error('storage read aborted'));};
     });
   }
   async function putIDB(k,r){
     const d=await db();return new Promise((res,rej)=>{
       const tx=d.transaction('drafts','readwrite');tx.objectStore('drafts').put(r,k);
       const timer=setTimeout(()=>{try{tx.abort();}catch{}rej(Error('storage write timeout'));},4000);
       tx.oncomplete=()=>{clearTimeout(timer);res(true);};
       tx.onerror=tx.onabort=()=>{clearTimeout(timer);rej(tx.error||Error('storage failed'));};
     });
   }
   function pump(){
     if(running)return;
     running=(async()=>{
       while(pending.size){
         const [k,item]=pending.entries().next().value;pending.delete(k);
         const ok=await putIDB(k,item.record).catch(()=>false);
         item.waiters.forEach(fn=>fn(ok));
       }
     })().finally(()=>{running=null;if(pending.size)pump();});
   }
   function put(k,value){
     const r={...clone(value),stamp:last=Math.max(Date.now(),last+1)};
     let local=false;try{ls.setItem(k,JSON.stringify(r));local=true;}catch{}
     const done=new Promise(resolve=>{
       const old=pending.get(k);
       pending.set(k,{record:r,waiters:[...(old?.waiters||[]),ok=>resolve(local||ok)]});pump();
     });
     return {local,done:local?Promise.resolve(true):done,record:r};
   }
   async function get(k){
     while(running)await running.catch(()=>{});
     let a,b;try{a=JSON.parse(ls.getItem(k));}catch{}try{b=await getIDB(k);}catch{}
     const r=!a?b:!b?a:(a.stamp||0)>=(b.stamp||0)?a:b;
     if(r)last=Math.max(last,r.stamp||0);return r;
   }
   return {put,get};
 }
 const api={clone,equal,diff,apply,valid,key,scope,recover,createStore};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.MA1=api;
})(globalThis);
