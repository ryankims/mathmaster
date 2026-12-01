'use strict';
const $=s=>document.querySelector(s), el=(tag,txt)=>{let e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;return e;}, app=$('#app');
const rawCfg=window.MA_CONFIG||{};const cfg=String(rawCfg.url||'').includes('dvzfjzsjxykbhivbabnz')?{}:rawCfg; // test branch refuses the production project
const draftStore=MA1.createStore(localStorage,window.indexedDB);const project=String(cfg.url||'').replace(/\/$/,'');let session=null,exam=null,eid=null,work=[],index=0,timer=null,saveFlight=null,submitFlight=null,revision=0,retryDelay=2500,view=0,draw=null,dirty=false,closing=false,statusBusy=false,teacherRefresh=null;
let baseWork=[],baseVersion=null,pendingRequest=null,finalWanted=false,conflict=false,localDurable=false,localJob=Promise.resolve(false),localSeq=0,epoch=0,backupRecord=null;
function button(text,fn,secondary=false){let b=el('button',text);b.type='button';if(secondary)b.className='secondary';b.onclick=async()=>{try{await fn();}catch(e){alert(e.message||e);}};return b;}
function section(parent=app){let s=el('section');parent.append(s);return s;}function field(parent,label,value='',type='text'){let l=el('label',label),i=el('input');i.type=type;i.value=value;parent.append(l,i);return i;}function clear(){clearTimeout(teacherRefresh);app.classList.remove('workspace-main');app.replaceChildren();view++;}function showError(e){alert(e.message||e);}
async function rpc(name,args={}){
  if(!cfg.url||!cfg.anonKey)throw Error('Supabase 설정이 필요합니다. README를 참고하세요.');
  const timed=['save','sync_v1','open_v1','status','list','report_summary','roster'].includes(name),controller=timed?new AbortController():null;
  const timeout=controller?setTimeout(()=>controller.abort(),name==='save'||name==='sync_v1'?18000:name==='status'?8000:15000):null;
  try{
    let r=await fetch(cfg.url.replace(/\/$/,'')+'/rest/v1/rpc/ma_'+name,{method:'POST',headers:{apikey:cfg.anonKey,'Content-Type':'application/json'},body:JSON.stringify(args),...(controller?{signal:controller.signal}:{})});
    let data=await r.json().catch(()=>null);
    if(!r.ok){let e=Error(data?.message||'서버 오류 (HTTP '+r.status+')');e.transient=r.status===408||r.status===429||r.status>=500||data?.code==='57014'||data?.code==='40P01';throw e;}
    if(timed&&(!data||typeof data!=='object')){let e=Error('서버 응답을 확인하지 못했습니다.');e.transient=true;throw e;}
    return data;
  }catch(e){if(e.name==='AbortError'||e instanceof TypeError){let err=Error(e.name==='AbortError'?'서버 응답 시간 초과':'인터넷 연결 오류');err.transient=true;throw err;}throw e;}
  finally{clearTimeout(timeout);}
}
function call(name,args={}){return rpc(name,{t:session.token,...args});}
function login(){clear();$('#user').replaceChildren();let s=section();s.className='login';let mark=el('div','∑');mark.className='login-mark';s.append(mark,el('h1','MathMaster'),el('p','우리 반 수학 평가 · 발급받은 계정으로 로그인하세요.'));let id=field(s,'아이디'),pw=field(s,'비밀번호','','password');let b=button('로그인',async()=>{let auth=await rpc('login',{p_login:id.value,p_password:pw.value});if(auth.error)throw Error(auth.error);session={...auth,login:id.value.trim().toLowerCase()};sessionStorage.setItem('ma_session',JSON.stringify(session));await home();});s.append(b);pw.onkeydown=e=>{if(e.key==='Enter')b.click();};if(!cfg.url)s.append(el('p','초기 설정 전입니다. config.js에 Supabase 프로젝트 정보를 입력하세요.'));}
async function home(){
  if(!await leaveExam())return;clear();
  let u=$('#user'),identity=el('span',session.name);identity.className='identity';
  u.replaceChildren(identity,button('로그아웃',async()=>{if(!await leaveExam())return;await call('logout');sessionStorage.removeItem('ma_session');session=null;login();},true));
  const teacher=session.role==='teacher',s=section();s.classList.add('dashboard');
  const top=el('div');top.className='dashboard-top';const intro=el('div');
  let kicker=el('p',teacher?'TEACHER WORKSPACE':'STUDENT WORKSPACE');kicker.className='eyebrow';
  intro.append(kicker,el('h1',teacher?'평가 관리':'나의 수학 평가'),el('p',teacher?'공용 시험지를 관리하고 우리 반에 배포하세요.':'배포된 평가에 응시하고 내가 푼 문제를 확인하세요.'));
  top.append(intro);
  if(teacher){let tools=el('div');tools.className='dashboard-actions';tools.append(button('시험지 등록',upload),button('학생 계정 관리',studentRoster,true));top.append(tools);}s.append(top);
  const loading=el('p','평가 목록을 불러오는 중…');loading.className='muted';s.append(loading);
  const currentView=view;let list;
  try{list=await call('list');if(!Array.isArray(list))throw Error('평가 목록 응답 형식 오류');}
  catch(e){if(view!==currentView)return;loading.remove();let message=el('div');message.className='report-error';message.append(el('strong','평가 목록을 불러오지 못했습니다.'),el('p',e.message||String(e)),el('p','시험지나 답안을 삭제하지 않았습니다. 서버 연결 상태를 확인한 후 다시 시도하세요.'),button('다시 시도',home,true));s.append(message);return;}
  if(view!==currentView)return;loading.remove();
  list.sort((a,b)=>String(a.title).localeCompare(String(b.title),'ko',{numeric:true,sensitivity:'base'}));
  let metrics=el('div');metrics.className='metrics';
  const stats=teacher?[['전체 시험지',list.length,'neutral'],['배포 중',list.filter(e=>e.distributed&&!e.closing_at).length,'live'],['종료',list.filter(e=>e.ended_at).length,'neutral']]:[['전체 평가',list.length,'neutral'],['응시 가능',list.filter(e=>!e.submitted).length,'live'],['제출 완료',list.filter(e=>e.submitted).length,'neutral']];
  stats.forEach(([label,count,style])=>{let item=el('div');item.className='metric '+style;item.append(el('span',label),el('strong',String(count)));metrics.append(item);});s.append(metrics);
  let listHead=el('div');listHead.className='list-heading';listHead.append(el('h2',teacher?'공용 시험지':'평가 목록'),el('span',list.length+'개'));s.append(listHead);
  if(!list.length){let empty=el('div');empty.className='empty-state';empty.append(el('strong',teacher?'등록된 시험지가 없습니다.':'현재 응시할 평가가 없습니다.'),el('p',teacher?'시험지 등록 버튼으로 새 평가를 추가하세요.':'담임 선생님이 평가를 배포하면 이곳에 나타납니다.'));s.append(empty);}
  let items=el('div');items.className='exam-list';s.append(items);
  for(let e of list){
    let p=el('article');p.className='exam-card';
    let icon=el('span','∑');icon.className='exam-symbol';icon.setAttribute('aria-hidden','true');
    let info=el('div');info.className='exam-info';let title=el('strong',e.title.replace(/_/g,' '));title.title=e.title;info.append(title);
    let meta=el('div');meta.className='exam-meta';let status=el('span',teacher?(e.ended_at?'종료':e.closing_at?'종료 처리 중':e.distributed?'배포 중':'배포 대기'):(e.submitted?'제출 완료':'응시 가능'));
    status.className='state-pill '+(teacher?(e.ended_at?'state-done':e.closing_at?'state-closing':e.distributed?'state-live':'state-idle'):(e.submitted?'state-done':'state-live'));
    meta.append(status);if(teacher&&e.creator)meta.append(el('span','등록: '+e.creator));info.append(meta);
    let actions=el('div');actions.className='exam-actions';
    if(teacher){
      if(!e.closing_at&&!e.ended_at){
        let deploy=button(e.distributed?'중지':'배포',async()=>{if(!confirm(e.distributed?'배포를 중지할까요? 제출된 결과는 유지됩니다.':'우리 반 학생에게 이 평가를 배포할까요?'))return;await call('distribute',{eid:e.id,enabled:!e.distributed});await home();},e.distributed);
        deploy.title=e.distributed?'배포 일시 중지':'우리 반 학생에게 배포';deploy.classList.add(e.distributed?'pause-button':'deploy-button');actions.append(deploy);
        if(e.distributed){let end=button('평가 종료',async()=>{if(!confirm('평가를 종료하면 45초 동안 마지막 저장을 받은 뒤 응시 기록이 있는 미제출 학생을 자동 채점합니다. 종료 후 다시 응시할 수 없습니다. 계속할까요?'))return;end.disabled=true;try{await call('end_exam',{eid:e.id});await home();}finally{end.disabled=false;}});end.className='finish-button';end.title='평가 종료 및 자동 제출';actions.append(end);}
      }
      actions.append(button('결과',()=>report(e),true));
      if(e.is_owner!==false){let del=button('삭제',async()=>{if(!confirm('「'+e.title+'」 평가를 삭제할까요? 삭제 후 복구할 수 없습니다.'))return;await call('delete_exam',{eid:e.id});await home();},true);del.className='danger-button';del.disabled=!!e.distributed||e.can_delete===false;del.title=del.disabled?'모든 학급 배포 중지 및 학생 작성 기록이 없는 경우만 삭제 가능':'시험지 삭제';actions.append(del);}
    }else actions.append(button(e.submitted?'결과 · 내 풀이':'응시하기',()=>openExam(e.id),!!e.submitted));
    p.append(icon,info,actions);items.append(p);
  }
  if(teacher&&list.some(e=>e.closing_at&&!e.ended_at)){const v=view;teacherRefresh=setTimeout(()=>{if(view===v)home().catch(showError);},2000);}
}
async function studentRoster(){
  clear();const v=view;let s=section();s.append(el('h2','우리 반 학생 계정 관리'),button('뒤로',home,true),button('학생 계정 일괄 생성',accounts));
  const rows=await call('roster');if(view!==v)return;
  s.append(el('p','등록된 학생 '+rows.length+'명'));
  if(!rows.length){s.append(el('p','등록된 학생 계정이 없습니다.'));return;}
  let t=el('table'),head=el('tr');['번호','학생 이름','아이디'].forEach(x=>head.append(el('th',x)));t.append(head);
  rows.forEach((r,i)=>{let tr=el('tr');[String(i+1),r.name,r.login].forEach(x=>tr.append(el('td',x)));t.append(tr);});s.append(t);
  s.append(el('p','비밀번호는 보안상 조회할 수 없습니다.'),button('학생 명단 복사',()=>navigator.clipboard.writeText(['번호\t이름\t아이디',...rows.map((r,i)=>(i+1)+'\t'+r.name+'\t'+r.login)].join('\n')),true));
}
function workspace(s,left,right,label){
  app.classList.add('workspace-main');s.classList.add('student-workspace');
  left.classList.add('problem-panel');right.classList.add('calculation-panel');
  let heading=el('div');heading.className='bar calc-heading';heading.append(el('h3',label));
  let toggle=button('계산 공간 확대',()=>{const expanded=s.classList.toggle('wide-paper');toggle.textContent=expanded?'문제와 함께 보기':'계산 공간 확대';toggle.setAttribute('aria-pressed',String(expanded));},true);toggle.setAttribute('aria-pressed','false');heading.append(toggle);right.append(heading);
}
function password(){const chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';let a=crypto.getRandomValues(new Uint32Array(12));return Array.from(a,x=>chars[x%chars.length]).join('');}
function accounts(){clear();let s=section();s.append(el('h2','학생 계정 일괄 생성'),el('p','학생 이름을 한 줄에 한 명씩 입력하세요. 기본 비밀번호는 학생 아이디와 동일합니다. 실제 학생 정보 등록 전에는 무작위 비밀번호를 사용하세요.'));let match=/^([0-9]{3})00$/.exec(session.login||'');let cls=/^([0-9])학년\s+([0-9]+)반\s+담임$/.exec(session.name||'');let classPrefix=match?match[1]:cls?cls[1]+String(cls[2]).padStart(2,'0'):'';if(!classPrefix){s.append(el('p','학급 번호를 확인할 수 없습니다. 학급 담임 계정으로 다시 로그인하세요.'),button('뒤로',home,true));return;}let prefix=field(s,'아이디 접두사 (자동 적용)',classPrefix);prefix.readOnly=true;let names=el('textarea');names.rows=10;names.placeholder='학생 1\n학생 2';s.append(names,button('20명 예시 입력',()=>{names.value=Array.from({length:20},(_,i)=>'학생 '+(i+1)).join('\n');},true));let mode=el('select');for(let [v,label] of [['same','아이디와 동일 (테스트용)'],['random','무작위 비밀번호 (권장)']]){let opt=el('option',label);opt.value=v;mode.append(opt);}s.append(el('label','비밀번호 생성 방식'),mode);let out=el('pre');s.append(button('계정 생성',async()=>{let arr=names.value.split('\n').map(x=>x.trim()).filter(Boolean).map((name,i)=>{const login=classPrefix+String(i+1).padStart(2,'0');return {name,login,password:mode.value==='same'?login:password()};});if(!arr.length)throw Error('이름을 입력하세요');if(arr.length>99)throw Error('최대 99명까지 생성할 수 있습니다.');await call('students',{students:arr});out.textContent=arr.map(x=>`${x.name}\t${x.login}\t${x.password}`).join('\n');s.append(button('계정표 복사',()=>navigator.clipboard.writeText(out.textContent)));}),button('뒤로',home,true),out);}
const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main', A='http://schemas.openxmlformats.org/drawingml/2006/main',R='http://schemas.openxmlformats.org/officeDocument/2006/relationships';const all=(n,ns,tag)=>[...n.getElementsByTagNameNS(ns,tag)],txt=n=>all(n,W,'t').map(x=>x.textContent).join('').replace(/\s+/g,' ').trim();
async function parseDoc(file){if(!window.JSZip)throw Error('워드 읽기 모듈 연결 실패');let z=await JSZip.loadAsync(file),read=async p=>{let x=z.file(p);if(!x)throw Error('워드 파일 형식 오류');return x.async('string');},xml=s=>new DOMParser().parseFromString(s,'application/xml'),d=xml(await read('word/document.xml')),rels=xml(await read('word/_rels/document.xml.rels')),map=new Map([...rels.documentElement.children].map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]));let body=all(d,W,'body')[0],qs=[],keys={},title='',instruction='',answer=false;for(let n of body.children){if(n.localName==='p'){let p=txt(n);if(/정답\s*(및|과)\s*풀이|^정답$/.test(p)){answer=true;continue;}if(answer){let m=p.match(/^(\d+)\s*(?:\((\d+)\))?\s*\.\s*([+-]?\d+(?:\.\d+)?)\s*(.*)$/);if(m){(keys[+m[1]]??=[])[m[2]?+m[2]-1:0]={value:m[3],unit:m[4].trim()};}}else if(!title&&p)title=p;else if(p.startsWith('※'))instruction=p;continue;}if(answer||n.localName!=='tbl')continue;for(let cell of all(n,W,'tc')){let paras=all(cell,W,'p'),first=paras.map(txt).find(x=>/^\d+\s*\./.test(x));if(!first)continue;let m=first.match(/^(\d+)\s*\.\s*(.*)$/),imgs=[];for(let b of all(cell,A,'blip')){let target=map.get(b.getAttributeNS(R,'embed'));if(!target)continue;let path=target.startsWith('/')?target.slice(1):'word/'+target;let ext=path.split('.').pop().toLowerCase(),mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'}[ext];if(!mime||!z.file(path))throw Error('지원하지 않는 도형 이미지: '+ext);imgs.push('data:'+mime+';base64,'+await z.file(path).async('base64'));}let answerLine=paras.map(txt).find(x=>/^답/.test(x))||'',units=[...answerLine.matchAll(/(?:cm|mm|km|m)(?:²|³|2|3)?/g)].map(x=>x[0]);qs.push({number:+m[1],prompt:m[2],images:imgs,units:units.length?units:['']});}}
qs.sort((a,b)=>a.number-b.number);if(!qs.length||qs.length>10||qs.some((q,i)=>q.number!==i+1))throw Error('1~10번의 연속된 표 문항을 확인하세요.');return {title,instruction,questions:qs,keys:qs.map(q=>q.units.map((u,j)=>keys[q.number]?.[j]?.value||''))};}
function addImages(parent,q){for(let src of q.images||[]){if(!/^data:image\/(png|jpeg|gif|webp);base64,/.test(src))continue;let im=el('img');im.className='diagram';im.alt='문항 도형';im.src=src;parent.append(im);}}
function upload(){
  clear();const currentView=view;let s=section();s.append(el('h2','워드 시험지 일괄 등록'),el('p','DOCX 파일을 최대 10개까지 동시에 선택하세요. 등록한 시험지는 6학년 담임 모두와 공유되며, 각 반의 배포 대기 상태로 등록됩니다.'));
  let f=el('input');f.type='file';f.accept='.docx';f.multiple=true;
  let back=button('뒤로',home,true),summary=el('p'),preview=el('div'),controls=el('div'),entries=[],busy=false,generation=0;
  s.append(f,back,summary,preview,controls);
  let submit=button('확인 후 일괄 등록',async()=>{
    if(busy)return;
    let todo=entries.filter(x=>x.d&&!x.saved);
    if(!todo.length)return;
    for(let x of todo){
      x.data={title:x.title.value.trim(),instruction:x.instruction.value,questions:x.d.questions,keys:x.inputs.map(r=>r.map(v=>v.value.trim()))};
      if(!x.data.title||x.data.title.length>200||x.data.keys.flat().some(v=>!/^[-+]?\d+(\.\d+)?$/.test(v))){
        x.details.open=true;throw Error(x.file.name+': 제목과 모든 숫자 정답을 확인하세요.');
      }
    }
    if(!confirm(todo.length+'개 시험지를 배포 대기 상태로 등록할까요?'))return;
    busy=true;f.disabled=true;back.disabled=true;submit.disabled=true;let count=0;
    for(let x of todo){
      x.status.textContent='등록 중…';
      try{
        await call('publish',x.data);x.saved=true;count++;
        x.status.textContent='등록 완료';x.status.className='ok';
        x.details.open=false;x.details.querySelectorAll('input').forEach(i=>i.disabled=true);
      }catch(e){x.status.textContent='등록 실패: '+(e.message||e);x.status.className='bad';x.details.open=true;}
    }
    busy=false;back.disabled=false;
    let left=entries.filter(x=>x.d&&!x.saved).length;
    f.disabled=left>0;submit.disabled=!left;
    summary.textContent='이번 등록 '+count+'개 · 전체 등록 완료 '+entries.filter(x=>x.saved).length+'개 · 미등록 '+entries.filter(x=>!x.saved).length+'개';
    submit.textContent=left?'실패한 시험지 다시 등록':'등록 완료';
    if(left)summary.textContent+=' (네트워크 오류인 경우 평가 목록에서 중복 여부 확인 후 재시도하세요.)';
    if(!left&&entries.every(x=>x.saved))await home();
  });submit.disabled=true;controls.append(submit);
  f.onchange=async()=>{
    if(busy)return;
    let files=[...f.files],g=++generation;entries=[];preview.replaceChildren();submit.disabled=true;
    if(files.length>10){summary.textContent='최대 10개까지 선택할 수 있습니다.';f.value='';return;}
    files.sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true}));
    summary.textContent=files.length+'개 파일 분석 중…';
    for(let file of files){
      let details=el('details');details.className='panel upload-preview';
      let titleBar=el('summary'),label=el('strong',file.name+' · '),status=el('span','분석 중…');titleBar.append(label,status);details.append(titleBar);preview.append(details);
      let x={file,details,status,saved:false};entries.push(x);
      try{
        let d=await parseDoc(file);
        if(g!==generation||currentView!==view)return;
        let base=file.name.replace(/\.docx$/i,'');
        let name=files.length>1?base:(d.title||base);
        x.d=d;x.title=field(details,'평가 제목',name);x.title.maxLength=200;
        x.instruction=field(details,'공통 안내',d.instruction);x.inputs=[];
        for(let [i,q] of d.questions.entries()){
          let p=el('div');p.className='panel';p.append(el('h3',q.number+'. '+q.prompt));addImages(p,q);
          x.inputs.push(q.units.map((u,j)=>field(p,'정답 '+(j+1)+' '+u,d.keys[i][j]??'')));details.append(p);
        }
        status.textContent=d.questions.length+'문항 · 정답 '+x.inputs.flat().length+'개';status.className='ok';details.open=files.length===1||x.inputs.flat().some(v=>!v.value.trim());
      }catch(e){if(g!==generation||currentView!==view)return;delete x.d;status.textContent='인식 실패: '+(e.message||e);status.className='bad';details.open=true;}
    }
    if(g!==generation||currentView!==view)return;
    let valid=entries.filter(x=>x.d).length;summary.textContent='선택 '+files.length+'개 · 인식 성공 '+valid+'개 · 실패 '+(files.length-valid)+'개. 각 파일을 펼쳐 문항과 정답을 확인하세요.';
    if(valid<files.length)summary.textContent+=' 인식 실패 파일은 등록되지 않습니다.';
    submit.disabled=!valid;submit.textContent=valid+'개 시험지 일괄 등록';
  };
}
function localKey(){return MA1.key(project,session.id,eid);}
function setSaveStatus(message,kind=''){let s=$('#status');if(s){s.textContent=message;s.dataset.kind=kind;}}
function envelope(){return {schema:1,project,student:session.id,exam:eid,version:baseVersion,work:MA1.clone(work),pending:pendingRequest?MA1.clone(pendingRequest):null,finalWanted,conflict};}
function stash(){
  if(!exam||exam.submitted)return false;
  const seq=++localSeq,write=draftStore.put(localKey(),envelope());localDurable=write.local;
  localJob=write.done.then(ok=>{if(seq===localSeq){localDurable=ok;if(!ok)setSaveStatus('기기 저장 실패 · 답안 백업 후 창을 닫지 마세요','error');}return ok;});
  return write.local;
}
async function flushLocal(){stash();return localDurable||await localJob;}
function sameExam(id,token,ep=epoch){return !!exam&&eid===id&&session?.token===token&&epoch===ep;}
function cancelTimer(){clearTimeout(timer);timer=null;}
function scheduleSave(delay=15000+Math.random()*3000){
  if(timer!==null||!dirty||closing||conflict||finalWanted||submitFlight||exam?.submitted)return;
  timer=setTimeout(()=>{timer=null;save(false).catch(()=>{});},delay);
}
function changed(){
  if(closing||submitFlight||finalWanted||exam?.submitted)return;
  revision++;dirty=true;const local=stash();
  if(local)setSaveStatus(conflict?'다른 기기와 답안 충돌 · 백업 필요':'기기에 저장 · 서버 동기화 대기',conflict?'error':'');
  else setSaveStatus('기기 저장 확인 중');
  scheduleSave();
}
function backupDraft(){
  const record=exam?.submitted?backupRecord:envelope();if(!record||!Array.isArray(record.work))throw Error('백업할 답안이 없습니다.');
  if(!confirm('학생 답안이 포함됩니다. 학교에서 허용한 보관 장소에만 저장하고 담임에게 전달하세요.'))return;
  const payload={schema:1,project:record.project,student:record.student,exam:record.exam,work:record.work,version:record.version||null,exportedAt:new Date().toISOString()};
  const url=URL.createObjectURL(new Blob([JSON.stringify(payload)],{type:'application/json'}));
  let link=el('a');link.href=url;link.download='mathmaster-draft-'+String(session.login||'student').replace(/[^0-9a-z_-]/gi,'')+'-'+eid+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function importDraft(){
  if(finalWanted||closing||submitFlight||exam?.submitted)throw Error('현재 답안을 가져올 수 없습니다.');
  const id=eid,token=session.token,ep=epoch;const f=el('input');f.type='file';f.accept='.json,application/json';f.onchange=async()=>{try{
    const file=f.files[0];if(!file)return;if(file.size>5000000)throw Error('백업 파일 용량 초과');
    const data=JSON.parse(await file.text());if(!sameExam(id,token,ep)||finalWanted||closing)return;
    if(!MA1.scope(data,project,session.id,eid)||!MA1.valid(data.work,exam.questions))throw Error('이 계정과 시험에 해당하는 백업이 아닙니다.');
    if(!confirm('현재 기기 답안을 이 백업으로 바꿀까요? 서버 저장 내용과 다르면 자동 전송하지 않습니다.'))return;
    if(saveFlight)await saveFlight.catch(()=>{});
    if(!sameExam(id,token,ep)||exam.submitted||finalWanted||closing)return;
    work=MA1.clone(data.work);pendingRequest=null;conflict=true;dirty=true;stash();renderQuestion();
  }catch(e){showError(e);}};f.click();
}
async function resolveConflict(){
  if(!conflict||exam.submitted)return;
  const id=eid,token=session.token,ep=epoch;
  const server=await call('open_v1',{eid:id});if(!sameExam(id,token,ep))return;
  if(server.submitted){backupRecord=envelope();acceptSubmitted(server,true);return;}
  if(!confirm('서버와 기기 답안이 다릅니다. 담임과 확인 후 현재 기기 답안을 기준으로 다시 동기화할까요?'))return;
  baseWork=MA1.clone(server.work);baseVersion=server.version;pendingRequest=null;conflict=false;finalWanted=false;dirty=true;stash();renderQuestion();scheduleSave();
}
async function leaveExam(){
  if(submitFlight)await submitFlight;
  if(saveFlight)await saveFlight.catch(()=>{});
  if(exam&&!exam.submitted&&(dirty||pendingRequest||finalWanted||conflict)){
    if(!await flushLocal()){alert('답안을 기기에 저장하지 못했습니다. 먼저 답안 백업을 하세요.');return false;}
  }
  cancelTimer();epoch++;exam=null;dirty=false;closing=false;pendingRequest=null;finalWanted=false;conflict=false;return true;
}
function acceptSubmitted(result,uncertain=false){
  cancelTimer();dirty=false;closing=false;
  if(uncertain){backupRecord=backupRecord||envelope();exam.unsynced=true;draftStore.put(localKey(),backupRecord);}
  else{backupRecord=null;draftStore.put(localKey(),{schema:1,project,student:session.id,exam:eid,closed:true,receipt:{submitted:result.submitted,version:result.version||baseVersion}});try{localStorage.removeItem('ma_draft_'+session.id+'_'+eid);}catch{}}
  finalWanted=false;pendingRequest=null;
  exam.submitted=result.submitted;exam.result=result.result;exam.auto_submitted=result.auto_submitted;results();
}
async function sendPending(){
  const id=eid,token=session.token,ep=epoch,req=pendingRequest;
  const result=await rpc('sync_v1',{t:token,eid:id,...req});
  if(!sameExam(id,token,ep)||exam.submitted)return result;
  if(result.conflict){conflict=true;dirty=true;stash();if(!finalWanted)renderQuestion();throw Error('서버와 기기 답안이 다릅니다. 백업 후 담임에게 확인하세요.');}
  if(result.submitted){
    if(!Array.isArray(result.result))throw Error('제출 응답 형식 오류');
    const exact=result.accepted===true&&req.finish&&MA1.equal(MA1.apply(baseWork,req.changes),work);
    acceptSubmitted(result,!exact);return result;
  }
  if(result.accepted!==true||typeof result.version!=='string'||req.finish)throw Error('저장 완료 응답을 확인할 수 없습니다.');
  baseWork=MA1.apply(baseWork,req.changes);baseVersion=result.version;pendingRequest=null;
  dirty=!MA1.equal(baseWork,work);stash();
  setSaveStatus(dirty?'기기에 저장 · 다음 동기화 대기':'✓ 서버 저장 완료',dirty?'':'ok');return result;
}
async function performSave(finish){
  if(conflict)throw Error('답안 충돌을 먼저 해결해야 합니다.');
  if(pendingRequest){const p=await sendPending();if(exam.submitted||!finish)return p;}
  const changes=MA1.diff(baseWork,work);
  if(!finish&&!changes.length){dirty=false;return null;}
  pendingRequest={base_version:baseVersion,rid:crypto.randomUUID(),changes,finish};
  // Persist request identity before network transmission; retries reuse identical bytes.
  if(!await flushLocal())throw Error('제출 요청을 기기에 보존하지 못했습니다. 먼저 답안 백업을 하세요.');
  return sendPending();
}
function save(finish){
  if(finish)return submitExam();
  if(submitFlight||finalWanted)return submitFlight||Promise.resolve(null);
  if(saveFlight)return saveFlight;
  if(!exam||exam.submitted||!dirty||closing||conflict)return Promise.resolve(null);
  cancelTimer();const id=eid,token=session.token,ep=epoch;
  const job=(async()=>{try{const res=await performSave(false);retryDelay=15000;return res;}
    catch(e){if(sameExam(id,token,ep)&&!exam.submitted){dirty=true;stash();setSaveStatus(e.message+' · 답안은 기기에 보존 시 다시 전송 가능','error');retryDelay=Math.min(60000,Math.max(15000,retryDelay*1.6));}throw e;}})();
  saveFlight=job;job.finally(()=>{if(saveFlight===job)saveFlight=null;if(sameExam(id,token,ep)&&dirty&&!closing&&!submitFlight&&!exam.submitted)scheduleSave(retryDelay+Math.random()*3000);}).catch(()=>{});return job;
}
function lockSubmission(){
  app.querySelectorAll('button,input,textarea').forEach(x=>x.disabled=true);
  app.querySelectorAll('canvas').forEach(x=>x.style.pointerEvents='none');
}
function pendingPanel(message){
  app.querySelector('.submit-error')?.remove();const box=el('div');box.className='submit-error';
  box.append(el('strong','제출 확인 대기'),el('p',message),el('p','서버 제출 완료가 확인되지 않았습니다. 저장에 성공한 기기 답안은 유지됩니다.'),button('제출 다시 시도',()=>save(true)),button('답안 백업',backupDraft,true),button('목록',home,true));
  if(conflict&&!closing)box.append(button('답안 충돌 확인',resolveConflict,true));
  app.querySelector('.student-workspace')?.append(box);
}
function submitExam(){
  if(submitFlight)return submitFlight;
  if(!exam||exam.submitted)return Promise.resolve(null);
  if(conflict){pendingPanel('답안 충돌을 먼저 해결하세요.');return Promise.resolve(null);}
  const id=eid,token=session.token,ep=epoch;cancelTimer();finalWanted=true;dirty=true;lockSubmission();setSaveStatus('최종 제출 중 · 창을 닫지 마세요','busy');
  const job=(async()=>{try{
    if(!await flushLocal())throw Error('기기 저장 실패 · 답안을 백업하세요');
    if(saveFlight)await saveFlight.catch(()=>{});
    if(!sameExam(id,token,ep)||exam.submitted)return;
    for(let i=0;i<3;i++){
      try{return await performSave(true);}
      catch(e){if(!sameExam(id,token,ep)||exam.submitted)return;if(conflict||!e.transient||i===2)throw e;
        setSaveStatus('최종 제출 재시도 중 '+(i+1)+'/2','busy');await new Promise(r=>setTimeout(r,1200+i*2000+Math.random()*1500));}
    }
  }catch(e){if(!sameExam(id,token,ep)||exam.submitted)return;dirty=true;stash();setSaveStatus(e.message,'error');pendingPanel(e.message);}})();
  submitFlight=job;job.finally(()=>{if(submitFlight===job)submitFlight=null;}).catch(()=>{});return job;
}
async function openExam(id){
  if(exam&&!exam.submitted&&(dirty||pendingRequest||finalWanted||conflict)){if(!await leaveExam())return;}
  cancelTimer();const ep=++epoch,token=session.token;const loaded=await call('open_v1',{eid:id});if(epoch!==ep||session?.token!==token)return;eid=id;exam=loaded;dirty=false;closing=false;revision=0;retryDelay=15000;pendingRequest=null;finalWanted=false;conflict=false;backupRecord=null;
  baseWork=MA1.clone(exam.work||[]);baseVersion=exam.version;work=MA1.clone(baseWork);
  if(!MA1.valid(work,exam.questions))throw Error('서버 답안 형식 확인 필요');
  let local=await draftStore.get(localKey());if(!sameExam(id,token,ep))return;
  if(!local){try{const legacy=JSON.parse(localStorage.getItem('ma_draft_'+session.id+'_'+eid));if(MA1.valid(legacy,exam.questions))local={schema:1,project,student:session.id,exam:eid,work:legacy,version:null};}catch{}}
  if(MA1.scope(local,project,session.id,eid)&&!local.closed&&MA1.valid(local.work,exam.questions)){
    if(exam.submitted){if(!MA1.equal(local.work,baseWork)){backupRecord=local;exam.unsynced=true;}else draftStore.put(localKey(),{schema:1,project,student:session.id,exam:eid,closed:true,receipt:{submitted:exam.submitted,version:baseVersion}});}
    else{
      work=MA1.clone(local.work);const mode=MA1.recover(local,exam);conflict=mode==='conflict';finalWanted=!!local.finalWanted&&!conflict;
      if(!conflict&&local.pending&&local.version===baseVersion&&local.pending.rid!==exam.last_request&&(!local.pending.finish||finalWanted))pendingRequest=local.pending;
      dirty=!MA1.equal(baseWork,work)||!!pendingRequest||finalWanted||conflict;stash();
    }
  }
  if(exam.submitted)return results();
  index=0;renderQuestion();if(finalWanted){lockSubmission();pendingPanel('이전에 제출을 시도한 답안이 남아 있습니다. 다시 제출하세요.');}else if(dirty)scheduleSave();
}
function results(){
  clear();let s=section();
  s.append(el('h1',exam.title),el('p',exam.auto_submitted?'평가 종료 · 자동 제출 완료':'제출 완료 · 문항별 정답 여부'));
  s.append(el('p','문항 번호를 누르면 내가 제출한 답과 계산 과정을 다시 볼 수 있습니다.'));
  let row=el('div');row.className='results';
  exam.result.forEach((v,i)=>{let b=button((i+1)+'번 '+(v?'○':'×'),()=>openReview(i),true);b.className='result review-result '+(v?'ok':'bad');b.setAttribute('aria-label',(i+1)+'번 '+(v?'정답':'오답')+' · 제출 답안 보기');row.append(b);});
  s.append(row);
  if(exam.unsynced)s.append(el('p','종료 시 서버에 저장된 답안으로 채점했습니다. 전송되지 않은 마지막 입력은 반영되지 않았을 수 있습니다.'));
  if(backupRecord)s.append(button('미확인 기기 답안 백업',backupDraft,true));s.append(button('내가 푼 문제 다시 보기',()=>openReview(0)),button('평가 목록',home,true));
}
async function openReview(i){
  if(session?.role!=='student'||!exam?.submitted)return;
  const id=eid,token=session.token,v=view;
  const snapshot=await call('open',{eid:id});
  if(view!==v||eid!==id||session?.token!==token)return;
  if(!snapshot?.submitted||!Array.isArray(snapshot.result)||!Array.isArray(snapshot.questions))throw Error('제출된 답안을 확인할 수 없습니다.');
  renderReview(snapshot,i);
}
function renderReview(snapshot,i){
  if(!snapshot.questions[i])return;
  clear();
  const q=snapshot.questions[i],w=Array.isArray(snapshot.work)?snapshot.work[i]:null,correct=snapshot.result[i],s=section();
  let bar=el('div');bar.className='bar';
  bar.append(el('h2',snapshot.title),el('span','제출 답안 · 읽기 전용'));s.append(bar);
  let nav=el('div');nav.className='tabs review-nav';
  snapshot.questions.forEach((_,j)=>{let b=button((j+1)+'번 '+(snapshot.result[j]?'○':'×'),()=>renderReview(snapshot,j),true);b.className='review-result '+(snapshot.result[j]?'ok':'bad')+(i===j?' selected-review':'');if(i===j)b.setAttribute('aria-current','true');nav.append(b);});s.append(nav);
  s.append(el('p',snapshot.instruction||''));
  let split=el('div');split.className='split';let left=el('div'),right=el('div');left.className=right.className='panel';
  left.append(el('h3',q.number+'. '+q.prompt));addImages(left,q);
  let mark=el('p',correct?'○ 정답':'× 오답');mark.className=correct?'ok':'bad';left.append(mark);
  (q.units||['']).forEach((unit,j)=>{let line=el('div');line.className='answer review-answer';let value=String(w?.answers?.[j]??'').trim();line.append(el('strong',(q.units.length>1?'내가 제출한 답 ('+(j+1)+')':'내가 제출한 답')),el('span',value||'미입력'));if(value&&unit)line.append(el('span',unit));left.append(line);});
  workspace(s,left,right,'내가 작성한 계산 과정');right.append(el('p','손글씨 풀이'));canvas(right,Array.isArray(w?.strokes)?w.strokes:[],false);
  if(!w?.strokes?.length){let no=el('p','작성한 손글씨 풀이 없음');no.className='muted small';right.append(no);}
  let typing=el('details');typing.className='typing-work';typing.open=!!w?.text;typing.append(el('summary','키보드 풀이'));let text=el('pre',w?.text||'작성한 키보드 풀이 없음');text.className='review-text';typing.append(text);right.append(typing);
  split.append(left,right);s.append(split);
  let foot=el('div');foot.className='bar exam-footer';let prev=button('← 이전 문항',()=>renderReview(snapshot,i-1),true),next=button('다음 문항 →',()=>renderReview(snapshot,i+1),true);prev.disabled=i===0;next.disabled=i===snapshot.questions.length-1;foot.append(prev,next,button('채점 결과',results,true),button('평가 목록',home,true));s.append(foot);
  let note=el('p','서버에 최종 제출된 내용입니다. 답안 수정이나 재제출은 할 수 없으며 실제 정답은 공개하지 않습니다.');note.className='muted small';s.append(note);
}
function paint(c,strokes){let ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);for(let st of strokes||[]){if(!st.points?.length)continue;ctx.globalCompositeOperation=st.erase?'destination-out':'source-over';ctx.strokeStyle='#163a60';ctx.lineWidth=st.erase?25:3;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();let p=st.points[0];ctx.moveTo(p[0]*c.width,p[1]*c.height);ctx.lineTo(p[0]*c.width+.1,p[1]*c.height+.1);for(let pt of st.points.slice(1))ctx.lineTo(pt[0]*c.width,pt[1]*c.height);ctx.stroke();}ctx.globalCompositeOperation='source-over';}
function canvas(parent,strokes,editable=true){let box=el('div');box.className='paper';let c=el('canvas');c.width=800;c.height=520;box.append(c);if(!editable){parent.append(box);paint(c,strokes);return;}let erase=false,active=null,redo=[],lastPointSave=0;let tools=el('div');tools.className='pen-tools';let pen=button('펜',()=>{erase=false;pen.classList.add('tool-selected');rubber.classList.remove('tool-selected');pen.setAttribute('aria-pressed','true');rubber.setAttribute('aria-pressed','false');},true),rubber=button('지우개',()=>{erase=true;rubber.classList.add('tool-selected');pen.classList.remove('tool-selected');rubber.setAttribute('aria-pressed','true');pen.setAttribute('aria-pressed','false');},true);pen.classList.add('tool-selected');pen.setAttribute('aria-pressed','true');rubber.setAttribute('aria-pressed','false');tools.append(pen,rubber,button('실행 취소',()=>{if(strokes.length)redo.push(strokes.pop());paint(c,strokes);changed();},true),button('다시 실행',()=>{if(redo.length)strokes.push(redo.pop());paint(c,strokes);changed();},true),button('전체 지우기',()=>{if(confirm('계산 공간을 지울까요?')){strokes.splice(0);redo=[];paint(c,strokes);changed();}},true));parent.append(tools,box);let point=e=>{let r=c.getBoundingClientRect();return [Math.round((e.clientX-r.left)/r.width*10000)/10000,Math.round((e.clientY-r.top)/r.height*10000)/10000];};c.onpointerdown=e=>{if(closing||submitFlight||finalWanted||exam?.submitted||active!==null)return;c.setPointerCapture(e.pointerId);active=e.pointerId;redo=[];strokes.push({erase,points:[point(e)]});paint(c,strokes);changed();};c.onpointermove=e=>{if(closing||submitFlight||finalWanted||exam?.submitted||active!==e.pointerId)return;strokes.at(-1).points.push(point(e));paint(c,strokes);if(Date.now()-lastPointSave>500){lastPointSave=Date.now();changed();}};c.onpointerup=c.onpointercancel=e=>{if(active===e.pointerId){active=null;changed();}};paint(c,strokes);}
function renderQuestion(){clear();let q=exam.questions[index],w=work[index],s=section(),bar=el('div');bar.className='bar';let status=el('span',dirty?'기기에 임시 저장':'자동 저장');status.id='status';status.className='muted';bar.append(el('h2',exam.title),status);s.append(bar,el('p',exam.instruction));if(conflict){let c=el('div');c.className='submit-error';c.append(el('p','서버와 기기 답안이 다릅니다. 자동 저장을 중단했습니다.'),button('답안 충돌 확인',resolveConflict,true));s.append(c);}let nav=el('div');nav.className='tabs';exam.questions.forEach((_,i)=>{let b=button(String(i+1),()=>{index=i;renderQuestion();},i!==index);if(i===index)b.classList.add('active');if(work[i].answers.every(x=>x.trim()))b.classList.add('done');nav.append(b);});s.append(nav);let split=el('div');split.className='split';let left=el('div'),right=el('div');left.className=right.className='panel';left.append(el('h3',`${q.number}. ${q.prompt}`));addImages(left,q);q.units.forEach((unit,j)=>{let row=el('div');row.className='answer';let i=el('input');i.inputMode='decimal';i.placeholder='숫자 입력';i.value=w.answers[j]||'';i.oninput=()=>{w.answers[j]=i.value;changed();};row.append(el('strong',q.units.length>1?`답 (${j+1})`:'답'),i,el('span',unit));left.append(row);});workspace(s,left,right,'계산 공간');canvas(right,w.strokes);let text=el('textarea');text.placeholder='키보드로 풀이를 입력해도 됩니다.';text.value=w.text;text.oninput=()=>{w.text=text.value;changed();};let typing=el('details');typing.className='typing-work';typing.open=!!w.text;typing.append(el('summary','키보드로 풀이 입력'),text);right.append(typing);split.append(left,right);s.append(split);let foot=el('div');foot.className='bar exam-footer';let prev=button('← 이전',()=>{index--;renderQuestion();},true),next=button('다음 →',()=>{index++;renderQuestion();});prev.disabled=index===0;next.disabled=index===exam.questions.length-1;foot.append(prev,next,button('답안 백업',backupDraft,true),button('백업 가져오기',importDraft,true),button('목록',home,true),button('최종 제출',async()=>{let n=work.filter(w=>w.answers.some(a=>!a.trim())).length;if(confirm((n?`미완료 문항 ${n}개가 있습니다. `:'')+'제출하면 수정할 수 없습니다. 제출할까요?'))await save(true);}));s.append(foot);}
async function report(e){
  clear();const v=view;let s=section();s.className='report-section';
  let heading=el('div');heading.className='bar';let intro=el('div');intro.append(el('h2',e.title.replace(/_/g,' ')+' · 평가 결과'),el('p',session.name));heading.append(intro);let actions=el('div');actions.append(button('새로고침',()=>report(e),true),button('목록',home,true));heading.append(actions);s.append(heading);
  const loading=el('p','평가 결과를 불러오는 중…');loading.className='muted';s.append(loading);
  try{
    let data=await call('report_summary',{eid:e.id});if(view!==v)return;
    if(!data||!Array.isArray(data.students)||!Array.isArray(data.questions))throw Error('결과 데이터 형식이 올바르지 않습니다.');
    loading.remove();const rows=data.students,questions=data.questions,submitted=rows.filter(r=>r.submitted).length,started=rows.filter(r=>r.started&&!r.submitted).length;
    let metrics=el('div');metrics.className='metrics report-metrics';
    for(let [label,count,style] of [['전체 학생',rows.length,'neutral'],['제출 완료',submitted,'live'],['응시 중',started,'neutral'],['미응시',rows.length-submitted-started,'neutral']]){let item=el('div');item.className='metric '+style;item.append(el('span',label),el('strong',String(count)));metrics.append(item);}s.append(metrics);
    if(!rows.length){s.append(el('p','우리 반에 등록된 학생이 없습니다. 학생 계정 관리에서 확인하세요.'));return;}
    let wrap=el('div');wrap.className='report-table-wrap';let table=el('table'),head=el('tr');
    ['학생','아이디',...questions.map(q=>q.number+'번'),'합계','제출 상태','풀이'].forEach(x=>head.append(el('th',x)));table.append(head);
    for(let r of rows){
      let tr=el('tr');tr.append(el('td',r.name),el('td',r.login));
      for(let i=0;i<questions.length;i++){let val=r.result?.[i],td=el('td',typeof val!=='boolean'?'–':val?'○':'×');td.className=typeof val!=='boolean'?'muted':val?'ok':'bad';tr.append(td);}
      tr.append(el('td',r.submitted&&Array.isArray(r.result)?r.result.filter(x=>x===true).length+'/'+questions.length:'–'));
      let st=el('td'),pill=el('span',r.submitted?(r.auto_submitted?'자동 제출':'제출 완료'):(r.started?'응시 중':'미응시'));pill.className='state-pill '+(r.submitted?'state-done':r.started?'state-live':'state-idle');st.append(pill);tr.append(st);
      let td=el('td');if(r.started||r.submitted)td.append(button(r.submitted?'보기':'저장 답안',()=>reportWork(e,r),true));else td.textContent='–';tr.append(td);table.append(tr);
    }
    wrap.append(table);s.append(wrap);
  }catch(err){if(view!==v)return;loading.remove();let message=el('div');message.className='report-error';message.append(el('strong','결과를 불러오지 못했습니다.'),el('p',String(err.message||err)),el('p','v0.8 SQL 업데이트가 적용되었는지 확인하세요.'),button('다시 시도',()=>report(e),true));s.append(message);}
}
async function reportWork(e,r){
  clear();const v=view;let s=section();s.append(el('h2',r.name+(r.submitted?' · 제출 풀이':' · 서버 저장 답안')),button('결과 목록',()=>report(e),true));let loading=el('p','풀이를 불러오는 중…');s.append(loading);
  try{
    const data=await call('teacher_draft_v1',{eid:e.id,sid:r.id});if(view!==v)return;loading.remove();
    if(!Array.isArray(data?.work)||!Array.isArray(data?.questions))throw Error('저장된 풀이 형식을 확인할 수 없습니다.');if(!data.submitted){let warning=el('div');warning.className='report-error';warning.append(el('strong','미제출 · 서버에 저장된 내용만 표시'),el('p','학생 기기에만 남아 있는 최신 풀이가 있을 수 있습니다. 학생 화면과 대조하고 제출 여부를 결정하세요.'),button('이 저장 답안으로 제출',async()=>{if(!confirm('이 학생의 서버 저장 답안을 최종 제출하고 채점할까요? 미저장 내용은 반영되지 않으며 이미 제출된 기록은 수정하지 않습니다.'))return;await call('teacher_finish_saved_v1',{eid:e.id,sid:r.id,expected_version:data.version});await report(e);},true));s.append(warning);}
    data.questions.forEach((q,i)=>{const w=data.work[i]||{},val=data.result?.[i];let p=el('div');p.className='panel';let title=el('h3',q.number+'번 '+(typeof val!=='boolean'?'–':val?'○':'×'));title.className=val===true?'ok':val===false?'bad':'muted';p.append(title,el('p',q.prompt));let split=el('div');split.className='split';let left=el('div'),right=el('div');addImages(left,q);(q.units||['']).forEach((unit,j)=>left.append(el('p','제출 답 '+(j+1)+': '+(w.answers?.[j]||'미입력')+(w.answers?.[j]?' '+unit:''))));canvas(right,Array.isArray(w.strokes)?w.strokes:[],false);if(w.text)right.append(el('pre',w.text));split.append(left,right);p.append(split);s.append(p);});
  }catch(err){if(view!==v)return;loading.remove();let message=el('p','풀이 조회 오류: '+(err.message||err));message.className='error';s.append(message,button('다시 시도',()=>reportWork(e,r),true));}
}

async function pollExamStatus(){
 if(statusBusy||submitFlight||session?.role!=='student'||!exam||exam.submitted||!eid)return;
 const id=eid,token=session.token,ep=epoch;statusBusy=true;
 try{
  const st=await rpc('status',{t:token,eid:id});if(!sameExam(id,token,ep)||exam.submitted||submitFlight)return;
  if(st.submitted&&Array.isArray(st.result)){acceptSubmitted(st,dirty||!!pendingRequest||finalWanted);return;}
  if(st.closing_at){closing=true;cancelTimer();stash();await save(true);}
  else if(!st.distributed)setSaveStatus('배포 중지 · 기기 답안 보존','error');
 }catch(e){}finally{statusBusy=false;}
}
async function statusLoop(){try{if(session?.role==='student'&&exam&&!exam.submitted)await pollExamStatus();}finally{setTimeout(statusLoop,8500+Math.random()*2500);}}
setTimeout(statusLoop,Math.random()*3000);
window.addEventListener('online',()=>{if(dirty&&exam&&!exam.submitted){if(closing||finalWanted)save(true).catch(()=>{});else scheduleSave(1000+Math.random()*3000);}});window.addEventListener('pagehide',()=>{if(exam&&!exam.submitted)stash();});document.addEventListener('visibilitychange',()=>{if(document.hidden&&exam&&!exam.submitted)stash();});try{session=JSON.parse(sessionStorage.getItem('ma_session'));}catch{}if(session)home().catch(()=>{session=null;sessionStorage.removeItem('ma_session');login();});else login();
