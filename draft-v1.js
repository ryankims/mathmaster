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
   let dbPromise=null,queue=Promise.resolve(),last=0;
   function db(){if(!idb)return Promise.reject(Error('IndexedDB unavailable'));if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{let req=idb.open('mathmaster-drafts-v1',1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('drafts'))req.result.createObjectStore('drafts');};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('storage blocked'));}).catch(e=>{dbPromise=null;throw e;});return dbPromise;}
   async function getIDB(k){let d=await db();return new Promise((res,rej)=>{let r=d.transaction('drafts','readonly').objectStore('drafts').get(k);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
   async function putIDB(k,r){let d=await db();return new Promise((res,rej)=>{let tx=d.transaction('drafts','readwrite');tx.objectStore('drafts').put(r,k);tx.oncomplete=()=>res(true);tx.onerror=tx.onabort=()=>rej(tx.error||Error('storage failed'));});}
   function put(k,value){let r={...clone(value),stamp:last=Math.max(Date.now(),last+1)};let local=false;try{ls.setItem(k,JSON.stringify(r));local=true;}catch{}let job=queue.catch(()=>{}).then(()=>putIDB(k,r)).catch(()=>false);queue=job;return {local,done:job.then(ok=>local||ok),record:r};}
   async function get(k){await queue.catch(()=>{});let a,b;try{a=JSON.parse(ls.getItem(k));}catch{}try{b=await getIDB(k);}catch{}let r=!a?b:!b?a:(a.stamp||0)>=(b.stamp||0)?a:b;if(r)last=Math.max(last,r.stamp||0);return r;}
   return {put,get};
 }
 const api={clone,equal,diff,apply,valid,key,scope,recover,createStore};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.MA1=api;
})(globalThis);
