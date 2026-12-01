(async function(){
 const app=document.getElementById('app'),footer=document.querySelector('footer'),cfg=window.MA_CONFIG||{};
 function load(src){return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=()=>reject(Error('프로그램 파일을 불러오지 못했습니다.'));document.body.append(s);});}
 function showError(e){app.replaceChildren();const box=document.createElement('section'),p=document.createElement('p'),b=document.createElement('button');p.textContent='MathMaster 연결 확인 실패: '+e.message;b.textContent='다시 시도';b.onclick=()=>location.reload();box.append(p,b);app.append(box);}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{
  if(!cfg.url||!cfg.anonKey)throw Error('서버 연결 설정을 확인하세요.');
  const r=await fetch(cfg.url.replace(/\/$/,'')+'/rest/v1/rpc/ma_release_v1',{method:'POST',headers:{apikey:cfg.anonKey,'Content-Type':'application/json'},body:'{}',signal:controller.signal,cache:'no-store'});
  const data=await r.json().catch(()=>null);
  if(r.ok&&data?.release==='1.0'&&data.ready===true){await load('draft-release-v1.js');footer.textContent='MathMaster · v1.0';await load('app-release-v1.js');}
  else if(r.status===404&&data?.code==='PGRST202'){footer.textContent='MathMaster · v0.10';await load('app-v10.js');}
  else throw Error(data?.message||'새 버전 서버 설정을 확인할 수 없습니다.');
 }catch(e){showError(e);}finally{clearTimeout(timer);}
})();
