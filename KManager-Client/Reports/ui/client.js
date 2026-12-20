(()=>{
  const $=id=>document.getElementById(id), pending=new Map(), run=$('run'), summary=$('summary');
  let seq=0, ready=false;
  const rows=['','','',''].map((tag,i)=>{
    const tr=$('rows').insertRow(), input=document.createElement('input');
    input.setAttribute('aria-label','账号 '+(i+1));input.spellcheck=false;input.autocomplete='off';input.value=tag;
    tr.insertCell().append(input);tr.insertCell().textContent='—';tr.insertCell().textContent='—';tr.insertCell().textContent='—';tr.insertCell().textContent='待查询';
    input.addEventListener('input',()=>{input.dataset.edited='true';for(const row of rows)reset(row);summary.textContent='核对四个战网 ID 后再查询。';summary.className=''});
    return {tr,input};
  });
  function reset({tr}){tr.cells[1].textContent=tr.cells[2].textContent='—';tr.cells[3].textContent='—';tr.cells[4].textContent='待查询';tr.cells[4].className=''}
  function call(path,body={}){
    return new Promise((resolve,reject)=>{
      const id=++seq;
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('等待超时，请关闭窗口后重试。'))},60000);
      pending.set(id,{resolve,reject,timer});
      window.chrome.webview.postMessage(JSON.stringify({id,path,body,remember:path==='dashen-auth/qr/complete'&&$('keep').checked}));
    });
  }
  window.chrome.webview.addEventListener('message',({data:{id,reply}})=>{
    const req=pending.get(id); if(!req)return;
    clearTimeout(req.timer);pending.delete(id);
    if(reply.status!=='ok')return req.reject(Error(reply.message));
    req.resolve(reply.data);
    if(reply.data?.configured&&reply.data.slot)readyForReport(reply.data);
  });
  const add=$('another'),update=$('reloadOwn'),note=$('reportNote'),accounts=new Map();
  const modes={quick:'快速 · 职责',openQuick:'快速 · 开放',ranked:'竞技 · 职责',openRanked:'竞技 · 开放'};
  let current=null,busy=false,showLogin=true,requestId=0;
  const el=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e};
  function button(text,click,cls='link'){const b=el('button',text,cls);b.type='button';b.onclick=click;return b}
  function picture(data){
    const fallback=el('span',Array.from(data.name||'战')[0],'portrait');
    if(data.icon){
      const img=el('img');img.alt='';img.referrerPolicy='no-referrer';img.loading='lazy';
      img.onload=()=>{img.onload=null;fallback.firstChild?.nodeType===3&&fallback.firstChild.remove()};img.src=data.icon;
      // Lazy images are only loaded when in the document.
      img.onerror=()=>{if(data.remote){img.onerror=()=>img.remove();img.src=data.remote}else img.remove()};fallback.append(img);
    }
    return fallback;
  }
  function warn(text){$('problem').hidden=!text;$('problem').textContent=text}
  function block(on){
    busy=on;
    reportActivity();
    if(!busy){overview();publish()}
    add.disabled=update.disabled=on;
    run.disabled=on||!ready||showLogin;
    $('members').inert=on||(showLogin&&ready);
    for(const b of document.querySelectorAll('#members button,#members input,#forgetAll,#accounts button,#list button'))b.disabled=on;
    $('forgetAll').disabled=on||(showLogin&&ready);
  }
  function showForm(show){
    showLogin=show;
    overview();
    ready=accounts.size>0;
    document.body.classList.toggle('authorized',!show);
    $('accountButtons').hidden=!ready||show;
    $('back').hidden=!ready;
    $('overview').hidden=$('hint').hidden=!ready;
    $('extra').hidden=!ready||show;
    $('sessionState').textContent=show?'等待扫码':accounts.size+' 个角色';
    $('sessionState').className='badge '+(show?'badge-muted':'badge-ok');
    $('startQrButton').disabled=!show;
    $('members').inert=show&&ready;
    $('forgetAll').disabled=show&&ready;
  }
  function clearPanel(){
    clearTimeout(pageTimer);
    activeReport=null;requestId++;$('games').hidden=true;$('list').replaceChildren();$('heroes').replaceChildren();
    $('matchBody').replaceChildren();$('board').close();
  }
  function confirmRemove(text){
    const d=$('confirm');d.returnValue='no';$('confirmMessage').textContent=text;
    return new Promise(resolve=>{d.onclose=()=>resolve(d.returnValue==='yes');d.showModal()})
  }
  async function remove(slot){
    if(busy||!await confirmRemove((slot?'将移除 '+accounts.get(slot).name:'将移除全部角色')+' 的本机授权和战报缓存，网易大神的账号绑定不受影响。'))return;
    try{
      block(true);
      const state=await call(slot?'forget':'clear',{slot});
      clearPanel();
      if(slot)accounts.delete(slot);else accounts.clear();
      if(!selected())filter='';
      for(const row of rows)reset(row);
      summary.textContent='可在查询前核对战网 ID。';
      current=accounts.keys().next().value;
      warn(state.broken?'仍有无法读取的本机授权。':'');
      if(!accounts.size){
        $('qrStage').hidden=true;$('message').hidden=true;$('rolePanel').hidden=true;
        $('roleList').replaceChildren();$('qrImage').removeAttribute('src');$('keep').checked=false;
        $('startQrButton').textContent='获取二维码';
      }
      render();showForm(!accounts.size);
      note.textContent=accounts.size?'已移除所选角色。':'请扫码选择角色。';
    }catch(e){warn(e.message)}finally{block(false)}
  }
  $('forgetAll').onclick=()=>remove(null);
  const parentOrigin='https://kmanager-ui.invalid';
  const send=(type,data={})=>window.parent.postMessage({type,...data},parentOrigin);
  function reportActivity(){
    const hold=[...accounts.values()].some(a=>!a.remember)||(showLogin&&!$('qrStage').hidden)||
      $('confirm').open||($('extra').open&&rows.some(row=>row.input.dataset.edited));
    send('km-rest',{state:hold?'hold':busy?'busy':'ready'});
  }
  const activityObserver=new MutationObserver(reportActivity);
  for(const id of ['qrStage','confirm','extra','manage'])activityObserver.observe($(id),{attributeFilter:['hidden','open']});
  const key=s=>String(s||'').trim().toLowerCase();
  const total=values=>values.reduce((sum,n)=>sum+n,0);
  function sum(reports) {
    const v=[0,0,0];let missing=false;
    for(const r of reports){
      if(!r || r.error){missing=true;continue}
      if(!r.totals){if(r.label!=='暂无对局')missing=true;continue}
      r.totals.forEach((n,i)=>v[i]+=n);
    }
    return {v,missing};
  }
  let filter='',lastSerial=0;
  const selected=()=>[...accounts.values()].find(a=>key(a.name)===key(filter));
  function overview(){
    const all=[...accounts.values()],a=filter&&selected(),list=a?[a]:all;
    $('selection').hidden=!filter;
    $('target').textContent=a?'当前角色　'+a.name:filter+(busy?'　正在匹配…':'　未匹配到战报，请核对 ID 或扫码授权');
    $('score').hidden=true;
    if(!list.length||filter&&!a||showLogin)return;
    const {v,missing}=sum(list.flatMap(t=>Object.keys(modes).map(m=>t.reports[m])));
    const n=total(v);
    if(!n)return;
    $('score').hidden=false;
    $('scope').textContent='近七天胜率'+(missing?'　·　部分数据':a?'':'　·　全部角色');
    $('rate').textContent=(100*v[0]/n).toFixed(1);
    $('record').replaceChildren(n+' 场',el('i',null,'key'),v[0]+' 胜',el('i',null,'key loss'),v[1]+' 负');
    if(v[2])$('record').append(el('i',null,'key draw'),v[2]+' 平');
    $('split').replaceChildren();
    for(const [m,label] of Object.entries(modes)){
      const {v,missing}=sum(list.map(t=>t.reports[m])),count=total(v);
      const row=el('div',null,'queue'),bar=el('div',null,'track');
      if(count)for(const x of v){
        const part=el('i');part.style.width=x*100/count+'%';bar.append(part);
      }
      row.title=count?v[0]+' 胜 '+v[1]+' 负 '+v[2]+' 平':missing?'数据不完整':'暂无对局';
      row.append(el('span',label),bar,el('span',count?count+' 场':missing?'—':'0 场'));$('split').append(row);
    }
  }
  let lastPublish='';
  function publish(){
    const items=[];
    for(const a of accounts.values()){
      const {v,missing}=sum(Object.keys(modes).map(m=>a.reports[m]));
      // Only packaged portraits and display names cross into the account view.
      const heroes=Object.values(a.reports).flatMap(r=>(r.heroes||[]).map(h=>({
        icon:h.icon,name:h.name,games:h.games
      }))).filter(h=>/^heroes\/\d+\.png$/.test(h.icon)&&h.games>0);
      items.push({name:a.name,icon:a.avatar,totals:missing?null:v,heroes});
    }
    const signature=JSON.stringify(items);
    if(lastPublish!==signature){lastPublish=signature;send('km-accounts',{items})}
  }
  function focus(name){
    filter=name;clearPanel();$('extra').open=false;$('manage').open=false;
    render();window.scrollTo(0,0);
  }
  $('all').onclick=()=>focus('');
  window.addEventListener('message',e=>{
    if(e.origin!==parentOrigin||e.source!==parent)return;
    const data=e.data;
    if(data?.type==='km-active'){
      lastProfile=key(data.name);
      if(!data.visible&&activeReport)clearPanel();
      return;
    }
    if(data?.type==='km-theme')document.documentElement.dataset.theme=data.dark?'dark':'light';
    if(data?.type!=='km-focus'||!Array.isArray(data.tags))return;
    if(!rows.some(r=>r.input.dataset.edited))rows.forEach(({input},i)=>{
      const next=data.tags[i]||'';
      if(next!==input.value&&!input.disabled){input.value=next;reset(rows[i])}
    });
    if(lastSerial===data.serial)return;
    lastSerial=data.serial;
    focus(data.name||'');
  });
  function render(){
    const one=filter&&selected();
    overview();
    $('accounts').replaceChildren();$('members').replaceChildren();
    $('manage').hidden=!accounts.size&&$('problem').hidden;
    for(const [slot,a] of accounts){
      const tr=$('accounts').insertRow(), cell=tr.insertCell();
      tr.hidden=!!one&&one!==a;
      const identity=button('',()=>{$('manage').open=true;$('manage').scrollIntoView({block:'nearest'})},'identity');
      const title=el('span',a.name);title.append(el('small',a.dates||(a.remember?'已记住授权':'本次授权')));
      identity.append(picture({name:a.name,icon:a.avatar}),title);cell.append(identity);
      for(const mode in modes) {
        const td=tr.insertCell(),r=a.reports[mode];
        if(!r){td.textContent='待刷新';continue}
        if(r.label==='暂无对局'){td.textContent='—';td.title='暂无对局';td.setAttribute('aria-label','暂无对局');continue}
        if(r.matches?.length||r.heroes?.length)td.append(button(r.label,()=>openGames(a,mode),'link result'));
        else td.textContent=r.label;
        if(r.error)td.className='bad';
      }
      const line=el('div',null,'member'),label=el('label'),check=el('input');
      check.type='checkbox';check.checked=a.remember;
      check.onchange=async()=>{
        block(true);
        try{
          await call('remember',{slot,enabled:check.checked});a.remember=check.checked;
          note.textContent=check.checked?'下次打开会自动刷新该角色。':'已取消记住，退出程序后需重新扫码。';
        }catch(e){check.checked=a.remember;warn(e.message)}finally{block(false)}
      };
      label.append(check,' 记住授权');
      line.append(el('strong',a.name),label,button('刷新',()=>refreshReports([slot])),button('移除',()=>remove(slot),'link bad'));
      $('members').append(line);
    }
    block(busy);
  }
  let lastProfile='',autoTimer,round=0,cursor=0;
  function schedule(delay=180000){
    clearTimeout(autoTimer);
    if(accounts.size&&!document.hidden)autoTimer=setTimeout(autoRefresh,delay);
  }
  function autoRefresh(){
    if(document.hidden)return;
    if(!ready||busy||showLogin||activeReport||$('manage').open||$('extra').open||
       $('confirm').open){schedule(60000);return}
    const eligible=[...accounts.values()].filter(a=>Object.values(a.reports).some(r=>r.totals));
    if(!eligible.length)return;
    // Check just one account. Reserve every fourth turn for a different role.
    const primary=eligible.find(a=>key(a.name)===lastProfile);
    const others=eligible.filter(a=>a!==primary);
    const next=primary&&(!others.length||++round%4!==0)?primary:others[cursor++%others.length];
    refreshReports([next.slot],true);
  }
  async function refreshReports(ids,automatic=false){
    if(busy||showLogin)return;
    clearTimeout(autoTimer);
    block(true);clearPanel();let failures=0,completed=0,changed=false;
    try{
      for(const id of ids){
        const a=accounts.get(id);
        for(const [mode,title] of Object.entries(modes)){
          if(document.hidden){note.textContent='后台已暂停，回到窗口后继续刷新。';return}
          if(!automatic)note.textContent='正在刷新 '+a.name+' · '+title+'　'+(++completed)+' / '+ids.length*4;
          let r;
          try{
            r=await call('own',{slot:id,mode,automatic});
            if(r.slot!==id)throw Error();
            if(r.unchanged)continue;
          }catch{r={label:'刷新失败'}}
          if(r.name&&(!a.name.includes('#')||r.name.includes('#')))a.name=r.name;
          if(r.avatar)a.avatar=r.avatar;
          if(r.dates)a.dates=r.dates;
          if(r.historyWarning)warn('本次战报对比仅在当前窗口有效。请检查本机存储。');
          if(!r.ok&&r.label!=='暂无对局'){
            failures++;r.error=true;
            if(automatic)break;
            if(/\b(401|403)\b/.test(r.label))r.label='请重新授权';
          }
          a.reports[mode]=r;changed=true;
        }
        if(!automatic&&changed){render();changed=false}
      }
      if(changed)render();
      note.textContent=failures?(automatic?'后台检查中断，未更新的项目保留上次数据。':failures+' 项未确认。若提示授权失效，仅需重新扫码对应角色。'):
        (automatic?'已检查 '+accounts.get(ids[0]).name:'已刷新 '+ids.length+' 个角色')+'　·　'+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    }finally{block(false);schedule(automatic&&failures?600000:180000)}
  }
  function readyForReport(status){
    if(!status.slot)return;
    current=status.slot;filter='';
    for(const row of rows)reset(row);
    const name=document.querySelector('#roleList input:checked + span strong')?.textContent||'角色 '+current;
    accounts.set(current,{slot:current,name,remember:status.remember,reports:{}});
    if(status.saveFailed)warn('本次登录成功，但无法更新本机授权。请检查本机授权设置。');
    showForm(false);render();window.scrollTo(0,0);
    summary.textContent='请核对战网 ID。';
    $('extra').open=false;
    refreshReports([current]);
  }
  update.onclick=()=>refreshReports([...accounts.keys()]);
  add.onclick=async()=>{
    if(busy||showLogin)return;
    try{
      block(true);
      await call('another');
      clearPanel();$('extra').open=false;
      $('qrStage').hidden=true;$('message').hidden=true;$('rolePanel').hidden=true;
      $('startQrButton').textContent='获取二维码';
      $('manage').open=false;
      showForm(true);window.scrollTo(0,0);
    }catch(e){warn(e.message)}finally{block(false)}
  };
  $('back').onclick=()=>{
    if(!$('qrStage').hidden)$('cancelQrButton').click();
    showForm(false);render();block(false);
  };
  function duration(n){return n==null?'':Math.floor(n/60)+'分'+n%60+'秒'}
  let activeReport=null,heroFilter='',pageTimer;
  function matchHeroes(m){
    const group=el('span',null,'played');
    const played=m.played||[];
    if(!played.length){group.append(el('span',m.mid?'未取得英雄':'未提供英雄','missing'));return group}
    for(const h of played){
      const badge=el('span',null,'pick');
      badge.title=h.name+(h.seconds!=null?' · '+duration(h.seconds):'');
      badge.append(picture(h),el('span',h.name));
      if(h.seconds!=null)badge.append(el('small',duration(h.seconds)));
      if(m.estimatedHeroes){
        badge.title+=' · 根据常用英雄场次变化推断，可能未包含全部英雄';
        badge.append(el('em','推测','estimate'));
      }
      group.append(badge);
    }
    return group;
  }
  function renderGames(a,mode){
    const r=a.reports[mode],filter=$('byHero');
    const heroes=new Map();
    for(const m of r.matches)for(const h of m.played||[])heroes.set(h.name,h);
    if(!heroes.has(heroFilter))heroFilter='';
    filter.replaceChildren();
    function choice(name,h){
      const b=button('',()=>{
        heroFilter=heroFilter===name?'':name;
        renderGames(a,mode);
        filter.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
      },'filterHero');
      b.setAttribute('aria-pressed',String(heroFilter===name));
      b.setAttribute('aria-label',name||'全部英雄');b.title=name||'全部英雄';
      if(h)b.append(picture(h));
      if(!name||name===heroFilter)b.append(name||'全部英雄');
      filter.append(b);
    }
    filter.hidden=!heroes.size;
    choice('',null);
    for(const [name,h] of heroes)choice(name,h);
    $('list').replaceChildren();
    if(!r.matches.length){$('list').textContent='战报没有返回逐局记录。';return}
    const head=el('div',null,'game legend');
    for(const h of ['时间 / 地图','胜负','本场英雄','击杀 / 助攻 / 死亡',''])head.append(el('span',h));
    $('list').append(head);
    let count=0;
    r.matches.forEach((m,index)=>{
      if(heroFilter&&!m.played?.some(h=>h.name===heroFilter))return;
      const line=button('',()=>openMatch(a,mode,index,m),'game');
      const time=el('span',m.time,'when');
      if(m.map)time.append(el('small',m.map));
      const result=el('b',m.outcome||'—',m.outcome==='胜'?'won':m.outcome==='负'?'lost':'');
      if(m.estimatedResult){
        result.title='根据同模式胜负平场次变化推断';
        result.append(el('em','推测','estimate'));
      }
      line.append(time,result,
          matchHeroes(m),el('span',m.stats.map(x=>x??'—').join(' / ')),el('span',m.mid?'详情 ›':'记录'));
      $('list').append(line);count++;
    });
    $('heading').textContent=a.name+'　'+modes[mode]+'　·　'+count+' 场';
    $('estimateNote').hidden=!r.matches.some(m=>m.estimatedHeroes||m.estimatedResult);
    showProgress(r);
  }
  function showProgress(r){
    const known=r.matches.filter(m=>m.played?.length&&!m.estimatedHeroes).length;
    const status='已匹配英雄 '+known+' / '+r.matches.length+' 场';
    $('pageStatus').textContent=r.loading?status+' · 正在加载…':r.pageError||
      (status+(r.more?'':' · 点击对局查看换人和时长'));
    $('moreHeroes').hidden=!!r.loading||!r.more;
    $('moreHeroes').textContent=r.pageError?'重试':'继续匹配';
  }
  async function loadHeroes(a,mode){
    const r=a.reports[mode];
    if(document.hidden||activeReport!==r||r.loading||!r.more)return;
    clearTimeout(pageTimer);
    r.loading=true;showProgress(r);
    try{
      const page=await call('match-page',{slot:a.slot,mode,page:r.nextPage});
      if(page.error){r.pageError=page.error;r.more=!page.stop;return}
      const matches=new Map(r.matches.map(m=>[m.mid,m]));
      for(const u of page.updates){
        const m=matches.get(u.mid);
        if(!m)continue;
        if(u.played?.length&&!m.detailed){m.played=u.played;m.estimatedHeroes=!!u.estimatedHeroes}
        if(u.outcome&&!m.resultDetailed){m.outcome=u.outcome;m.estimatedResult=!!u.estimatedResult}
        if(u.map)m.map=u.map;
      }
      r.pageError='';r.nextPage++;r.more=page.more;
    }catch(e){r.pageError=e.message}
    finally{
      r.loading=false;
      if(activeReport===r){
        renderGames(a,mode);
        // Fetch only while viewing this list. Keep individual scoreboards on demand.
        if(r.more&&!r.pageError&&r.nextPage<=8){
          pageTimer=setTimeout(()=>{
            if(activeReport===r&&a.reports[mode]===r)loadHeroes(a,mode);
          },950);
        }
      }
    }
  }
  function openGames(a,mode){
    clearTimeout(pageTimer);
    const r=a.reports[mode];activeReport=r;$('games').hidden=false;
    $('heading').textContent=a.name+'　'+modes[mode]+'　·　'+r.matches.length+' 场';
    $('heroes').replaceChildren();$('list').replaceChildren();
    if(r.heroes.length)$('heroes').append(el('span','本周常用','topLabel'));
    for(const h of r.heroes){
      const chip=el('div',null,'heroChip');chip.append(picture(h),el('span',h.name),el('small',[h.games!=null?h.games+'场':'',h.rate?'胜率 '+h.rate:''].join(' ')));$('heroes').append(chip);
    }
    const first=!r.nextPage;
    if(first){r.nextPage=1;r.more=r.matches.some(m=>m.mid&&(!m.played?.length||!m.outcome||m.estimatedHeroes||m.estimatedResult))}
    $('toolbarGames').hidden=!r.matches.length;
    heroFilter='';
    $('moreHeroes').onclick=()=>loadHeroes(a,mode);
    renderGames(a,mode);
    if(r.more&&!r.pageError&&r.nextPage<=8)loadHeroes(a,mode);
    $('games').scrollIntoView({block:'start'});
  }
  $('hideGames').onclick=clearPanel;
  $('dismiss').onclick=()=>$('board').close();
  $('board').onclose=()=>{requestId++};
  async function openMatch(a,mode,index,m){
    const nonce=++requestId,body=$('matchBody');
    const title=()=>{$('matchTitle').textContent=m.time+'　'+modes[mode]+(m.outcome?'　'+m.outcome+(m.estimatedResult?'（推测）':''):'')};
    title();
    const info=el('p',a.name+'　击杀 / 助攻 / 死亡　'+m.stats.map(x=>x??'—').join(' / '),'personal');
    const status=el('p',m.mid?'正在加载对局…':'战报未返回该场编号。');
    const picks=el('div',null,'detailPicks');
    if(m.played?.length)picks.append(matchHeroes(m));
    body.replaceChildren(info,picks,status);$('board').showModal();
    if(!m.mid)return;
    try{
      const b=await call('details',{slot:a.slot,mode,index});
      if(nonce!==requestId)return;
      if(b.error){status.textContent=b.error;return}
      status.textContent=[b.map,b.mode,duration(b.seconds),b.outcome,b.score.map(x=>x??'—').join(' : ')].filter(Boolean).join('　');
      if(b.heroes.length){
        m.played=b.heroes;m.detailed=true;m.estimatedHeroes=false;
        picks.replaceChildren(matchHeroes(m));
      }
      if(b.map&&b.map!=='未知地图')m.map=b.map;
      if(b.outcome){
        m.outcome=({'胜利':'胜','战败':'负','平局':'平'})[b.outcome]||m.outcome;
        m.estimatedResult=false;m.resultDetailed=true;title();
      }
      if(activeReport===a.reports[mode])renderGames(a,mode);
      if(!b.teams.some(t=>t.length)){body.append(el('p','该场未返回双方记分板。'));return}
      b.teams.forEach((team,i)=>{
        const heading=el('h3',i?'对方':'我方',i?'rival':'ally');
        if(b.bans[i].length)heading.append(el('small','　禁用　'+b.bans[i].join('、')));
        body.append(heading);
        if(!team.length){body.append(el('p','未返回该队数据'));return}
        const table=el('table'),head=table.createTHead().insertRow();
        for(const name of ['玩家 / 英雄','击杀','助攻','死亡','伤害','治疗','减伤'])head.append(el('th',name));
        const tbody=table.createTBody();
        for(const player of team){
          const tr=tbody.insertRow(),label=el('div',null,'player');
          const name=el('span',player.name);
          name.append(el('small',[player.hero.name,...player.perks].join(' · ')));
          label.append(picture(player.hero),name);tr.insertCell().append(label);
          for(const stat of player.stats)tr.insertCell().textContent=stat??'—';
        }
        body.append(table);
      });
    }catch(e){if(nonce===requestId)status.textContent=e.message}
  }
  async function boot(){
    try{
      const state=await call('inventory');
      send('km-ready');
      if(state.broken)warn('本机授权文件无法读取，可在管理中清除后重新授权。');
      for(const a of state.accounts)accounts.set(a.slot,{...a,name:'角色 · '+a.suffix,reports:{}});
      current=accounts.keys().next().value;
      showForm(!accounts.size);render();
      if(accounts.size)await refreshReports([...accounts.keys()]);
      else note.textContent='扫码选择角色后会自动查询。';
    }catch(e){warn(e.message);send('km-failure')}
  }
  window.AstrBotPluginPage={ready:async()=>{},apiGet:call,apiPost:call};
  const refresh=$('refreshNotice'), banner=$('publicNotice');
  let maintenance=false;
  async function checkNews(){
    refresh.disabled=true;
    banner.textContent='正在检查网易的搜索维护公告…';
    let state;
    try{state=await call('notice')}catch{state='unknown'}
    maintenance=state==='maintenance';
    banner.textContent=maintenance?'玩家搜索维护中。上方的个人战报无需搜索。':
      state==='no_notice'?'未查到搜索维护公告，能否查询以实际结果为准。':'未能读取网易公告，搜索服务状态未知。';
    banner.className=maintenance?'bad':'';
    refresh.disabled=false;
  }
  refresh.onclick=checkNews;
  document.addEventListener('visibilitychange',()=>{
    clearTimeout(autoTimer);clearTimeout(pageTimer);
    if(document.hidden||!ready||showLogin||busy)return;
    if(activeReport){
      for(const a of accounts.values())for(const [mode,r] of Object.entries(a.reports)){
        if(r===activeReport&&r.more&&!r.pageError&&r.nextPage<=8)loadHeroes(a,mode);
      }
    }else if([...accounts.values()].some(a=>Object.keys(a.reports).length<4)){
      refreshReports([...accounts.keys()]);return;
    }
    schedule();
  });
  boot();
  $('extra').ontoggle=()=>{if($('extra').open)checkNews()};
  run.onclick=async()=>{
    if(!ready||run.disabled)return;
    const tags=rows.map(({input})=>input.value.trim().replace('＃','#'));
    summary.className='';
    if(tags.some(t=>!/^[^\s#]{1,32}#[0-9]{3,12}$/.test(t))||new Set(tags.map(t=>t.toLowerCase())).size!==4){
      summary.textContent='请输入四个不同的完整战网 ID，包含 # 和数字。';return;
    }
    block(true);for(const row of rows){reset(row);row.input.disabled=true}
    let n=0, misses=0;
    try{
      await call('start',{tags,slot:current});
      for(const [i,{tr}] of rows.entries()){
        summary.textContent='使用同一份授权查询第 '+(i+1)+' / 4 个账号…';
        tr.cells[4].textContent='查询中…';
        const result=await call('next');
        if(result.tag!==tags[i])throw Error('返回账号不符，已停止查询。');
        tr.cells[1].textContent=result.rank;tr.cells[2].textContent=result.quick;tr.cells[3].textContent=result.matches;
        tr.cells[4].textContent=result.state;tr.cells[4].className=result.ok?'ok':'bad';
        if(result.ok)n++;
        if(result.state==='搜索无数据')misses++;
      }
      summary.textContent='同一份授权下，'+n+' / 4 个账号同时查到段位和竞技战绩。'+(n===4?'':'空数据无法证明没有权限。');
      if(misses===4)summary.textContent=maintenance?'搜索接口维护中，四个战网 ID 都未返回玩家资料。尚未验证段位和战绩权限。':'四个战网 ID 的搜索结果均为空。尚未查询段位和战绩，请检查搜索公告。';
      summary.className=n===4?'ok':'bad';
    }catch(e){summary.textContent=e.message;summary.className='bad'}
    finally{block(false);for(const row of rows)row.input.disabled=false}
  };
})();
