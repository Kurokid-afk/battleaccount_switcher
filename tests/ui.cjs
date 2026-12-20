const { JSDOM, ResourceLoader, VirtualConsole } = require('../work/ui-check/node_modules/jsdom');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || 'KManager-UI/out');
const wait = ms => new Promise(r=>setTimeout(r,ms));
class Local extends ResourceLoader {
  fetch(url) {
    const u = new URL(url);
    const file=path.resolve(root, '.'+u.pathname);
    if(u.host!=='kmanager-ui.invalid'||!file.startsWith(root+path.sep)||!file.endsWith('.js')) return null;
    return Promise.resolve(fs.readFileSync(file));
  }
}
let failures = 0;
function check(condition, label) {
  if(!condition) failures++;
  console.log(condition?'PASS':'FAIL',label);
}
async function run(mode) {
  let switches=0, launches=0, refreshes=0;
  const errors=[];
  const groups=[{Id:'default',Name:'默认分组',CreatedAt:'2020-01-01'}];
  const accounts=mode==='empty'?[]:[{Id:'demo',Remark:'测试账号',Username:'Example#999',Region:'asia',GroupId:'default',LastUsed:'2026-01-01'}];
  const bridge={
    IsCoreReady:async()=>true, GetCoreInitializationError:async()=>'',
    GetAccounts:async()=>mode==='broken'?'bad':JSON.stringify(accounts),
    GetGroups:async()=>JSON.stringify(groups),
    GetAutoStart:async()=>false, SetAutoStart:async()=>{throw Error('read only')},
    CreateGroup:async name=>{const g={Id:'g',Name:name,CreatedAt:'2026-01-01'};groups.push(g);return JSON.stringify(g)},
    SwitchAccountDetailed:async()=>{switches++;return '{"Success":true}'},
    AddNewAccount:async()=>{launches++;await wait(110);return false},
    RefreshAccountSessionStateDetailed:async()=>{refreshes++;return '{"Success":true,"SessionStateSaved":true}'},
    UpdateAccountInfo:async(id,remark)=>{accounts[0].Remark=remark;return true},
    DeleteAccount:async()=>{accounts.length=0},
    SaveCurrentAccountToGroupDetailed:async()=>'{"Success":false,"Error":"copy_config_failed"}',
  };
  let phase='closing';
  let reloads=0;
  if(mode==='guard'){
    accounts[0].IsLastProfile=true;
    accounts.push({...accounts[0], Id:'other', Remark:'另一个账号', IsLastProfile:false});
    bridge.BeginAccountSwitch=async id=>{switches++;return true};
    bridge.BeginProfileReload=async id=>{if(id!=='demo')throw Error('wrong target');reloads++;return true};
    bridge.PollAccountSwitch=async()=>JSON.stringify({Success:true,Error:phase});
  }
  if(mode==='switch'){
    bridge.BeginAccountSwitch=async id=>{if(id!=='demo')throw Error('wrong id'); switches++;return true};
    bridge.PollAccountSwitch=async()=>JSON.stringify(phase==='done'?{Success:true}:
      phase==='timeout'?{Success:false,Error:'client_exit_timeout'}:{Pending:true,Phase:phase});
  }
  const vc=new VirtualConsole();
  vc.on('jsdomError',e=>errors.push(e.message));
  vc.on('error',(...args)=>{if(!String(args[0]).includes('Failed to load')&&!String(args[0]).includes('Core init'))errors.push(String(args[0]))});
  const dom=new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),{
    url:'https://kmanager-ui.invalid/index.html', runScripts:'dangerously',resources:new Local(),virtualConsole:vc,pretendToBeVisual:true,
    beforeParse(w){
      // jsdom does not implement viewport scrolling or layout.
      w.scrollTo = () => {};
      Object.assign(w,{TextDecoder,TextEncoder,ReadableStream,TransformStream,WritableStream,Response,Request,Headers,structuredClone,
        matchMedia:()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}),
        ResizeObserver:class{observe(){}unobserve(){}disconnect(){}},
        chrome:{webview:{hostObjects:{bridge}}}});
      w.localStorage.setItem('kmanager_help_seen_version','2.0-guide-v1');
      if(mode==='disconnected') delete w.chrome.webview.hostObjects.bridge;
      if(mode==='collapsed') w.localStorage.setItem('kmanager_expanded_groups','[]');
      if(mode==='blocked') Object.defineProperty(w,'localStorage',{get(){throw Error('disabled')}});
      w.performance.mark=()=>{};w.performance.measure=()=>{};w.performance.getEntriesByName=()=>[];
    }
  });
  const w=dom.window,d=w.document;
  const body=()=>d.body.textContent.split('(self.__next')[0];
  const btn=label=>Array.from(d.querySelectorAll('button')).find(b=>b.textContent.trim()===label);
  const type=async(input,value)=>{
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(input,value);
    input.dispatchEvent(new w.Event('input',{bubbles:true}));
    await wait(90);
  };
  try{
    for(let i=0;i<65&&!d.querySelector('main')&&!btn('重新加载')&&!errors.length;i++)await wait(35);
    await wait(130);
    if(mode==='broken'||mode==='disconnected')check(!!btn('重新加载')&&!btn('添加账号'),mode+' blocks writes and shows reload');
    if(mode==='blocked')check(body().includes('测试账号'),'disabled browser storage does not hide accounts');
    if(mode==='collapsed')check(!!d.querySelector('section')&&!d.querySelector('[title="点击复制"]'),'collapsed groups survive reload');
    if(mode==='empty'){
      btn('新建分组')?.click();await wait(100);
      const input=d.querySelector('input[aria-label="分组名称"]');
      await type(input,'默认分组');
      btn('确定').click();await wait(60);
      check(body().includes('同名分组'),'group editor rejects duplicate names');
      await type(input,'新分组测试');
      btn('确定').click();await wait(90);
      check(d.querySelector('main h1')?.textContent==='新分组测试'&&!!d.querySelector('nav button[title="新分组测试"]'),'new group visible before first account');
      d.querySelector('nav button[title="默认分组"]').click();await wait(60);
      check(d.querySelector('main h1')?.textContent==='默认分组','folder navigation');
    }
    if(mode==='guard'){
      const current=()=>d.querySelector('[data-row="demo"]');
      check(!!current().querySelector('.last-profile')&&current().querySelector('[data-action="switch"]').textContent==='打开','show previous profile and direct open');
      check(d.querySelector('[data-row="other"] [data-action="switch"]').textContent==='切换','other profile has normal switch');
      phase='opened_in_place';
      current().querySelector('[data-action="switch"]').click();await wait(220);
      check(switches===1&&reloads===0&&body().includes('直接启动战网'),'A to A when closed');
      phase='already_open';
      current().dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));await wait(220);
      check(switches===2&&reloads===0&&body().includes('已打开战网窗口'),'double click A restores the running window');
      const menu=async()=>{current().querySelector('[title="账号操作"]').click();await wait(80);btn('重新切换').click();await wait(90)};
      await menu();
      check(btn('确认重新切换')?.disabled&&body().includes('Example#999'),'explicit reload armed after delay');
      btn('取消').click();await wait(140);
      check(reloads===0,'cancel leaves profile alone');
      await menu();await wait(650);phase='';
      btn('确认重新切换').click();await wait(200);
      check(reloads===1&&switches===2,'reload only on explicit confirmation');
      d.querySelector('[data-row="other"] [data-action="switch"]').click();await wait(200);
      check(switches===3&&reloads===1,'A to B keeps one-click switch');
      phase='window_unavailable';
      current().querySelector('[data-action="switch"]').click();await wait(220);
      check(switches===4&&reloads===1&&body().includes('未能将战网窗口切到前台'),'foreground failure never reapplies a profile');
      phase='already_open';
      d.querySelector('.quick-launch button.primary').click();await wait(220);
      check(switches===5&&reloads===1&&body().includes('已打开战网窗口'),'sidebar restores the same window');
    }
    if(mode==='switch'){
      const button=d.querySelector('[data-action="switch"]');
      button.click();button.click();await wait(110);
      check(switches===1&&body().includes('正在退出战网'),'switch only starts once');
      phase='tray';await wait(400);
      check(body().includes('托盘中的战网'),'tray exit progress');
      phase='waiting';await wait(400);
      check(body().includes('随后会自动继续切换'),'manual tray fallback');
      phase='switching';await wait(400);
      check(body().includes('正在切换账号'),'resumes after exit');
      phase='done';await wait(450);
      check(!d.querySelector('.progress-note')&&!!btn('切换')&&switches===1,'progress cleared after success');
      phase='timeout';
      d.querySelector('[data-row="demo"]').dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));
      await wait(160);
      check(switches===2&&body().includes('账号配置未更改')&&!d.querySelector('.progress-note'),'double-click uses same path and timeout releases UI');
    }
    if(mode==='edit'){
      const menu=async()=>{d.querySelector('[title="账号操作"]')?.click();await wait(80)};
      await menu();btn('更新登录状态')?.click();await wait(100);
      check(!!btn('确认更新')&&refreshes===0&&body().includes('“测试账号”'),'confirm target before any update');
      btn('取消')?.click();await wait(400);
      check(!btn('确认更新')&&refreshes===0,'cancel does not update');
      await menu();btn('编辑信息')?.click();await wait(110);
      const input=d.querySelector('input[placeholder*="国服"]');
      if(input){
        Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(input,'新备注');
        input.dispatchEvent(new w.Event('input',{bubbles:true}));await wait(50);
      }
      btn('保存修改')?.click();await wait(450);
      check(accounts[0]?.Remark==='新备注'&&body().includes('新备注'),'edit and reload remark');
      await menu();btn('删除账号')?.click();await wait(110);
      check(accounts.length===1&&!!btn('取消'),'delete requires confirmation');
      btn('删除账号')?.click();await wait(400);
      check(accounts.length===0&&body().includes('未找到账号记录'),'confirmed deletion updates list');
      btn('添加账号')?.click();await wait(100);
      Array.from(d.querySelectorAll('button')).find(b=>b.textContent.includes('保存当前状态'))?.click();await wait(90);
      btn('确定保存')?.click();await wait(100);
      check(body().includes('目录权限')&&!!btn('确定保存'),'save failure keeps dialog open with correct error');
    }
    if(mode==='normal'){
      const copy=d.querySelector('[title="点击复制"]');
      check(!!copy,'account row rendered');
      const search=d.querySelector('input[aria-label="搜索账号"]');
      await type(search,'no match');
      check(!d.querySelector('[data-row]')&&body().includes('没有匹配'),'empty search results');
      await type(search,'example#999');
      check(!!d.querySelector('[data-row]'),'case insensitive battle tag search');
      await type(search,'测试');
      check(!!d.querySelector('[data-row]'),'remark search');
      d.querySelector('[title="清除搜索"]').click();await wait(60);
      check(search.value==='','clear filter');
      const currentCopy=d.querySelector('[title="点击复制"]');
      currentCopy?.dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true}));await wait(80);
      check(switches===0,'double-click on ID never switches');
      currentCopy?.click();await wait(60);
      check(body().includes('复制失败'),'clipboard unavailable is reported');
      d.querySelector('[role=switch]')?.click();await wait(60);
      check(d.querySelector('[role=switch]')?.getAttribute('aria-checked')==='false','autostart reverted on failure');
      d.querySelector('[title="账号操作"]')?.click();await wait(80);
      check(!!btn('编辑信息'),'account menu opens');
      d.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait(70);
      check(!btn('编辑信息'),'Escape closes menu');
      btn('添加账号')?.click();await wait(100);
      btn('亚服')?.click();await wait(60);
      const launch=btn('打开亚服登录页');launch?.click();launch?.click();await wait(220);
      check(launches===1,'only one pending login request');
      check(!!d.querySelector('[role=alert]')&&body().includes('登录页'),'login failure shown inside dialog');
    }
    check(!errors.length,mode+' no uncaught UI errors '+errors.join(' ').slice(0,200));
  }finally{w.close()}
}
(async()=>{for(const mode of ['normal','empty','collapsed','broken','blocked','disconnected','edit','switch','guard'])await run(mode);
process.exit(failures?1:0)})().catch(e=>{console.error(e);process.exit(1)});
