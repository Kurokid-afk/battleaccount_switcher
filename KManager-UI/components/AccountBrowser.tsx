'use client';

import { memo, useDeferredValue, useEffect, useRef, useState } from 'react';
import type { DragEvent, MouseEvent } from 'react';
import {
  ChartNoAxesColumn, UsersRound, Folder, Plus, Search, Sun, Moon, CircleHelp, Github, ChevronDown, ChevronRight,
  Check, Copy, MoreHorizontal, Pencil, Trash2, RefreshCw, X, UserRoundPlus, FolderPlus, Play, LayoutGrid
} from 'lucide-react';
import { getAccountRegionLabel } from '@/lib/accountRegions';
import { DEFAULT_GROUP_ID } from '@/lib/appConfig';
import type { Account, Group } from '@/lib/bridge';
import { Toggle } from './Toggle';

type Props = {
  groups: Group[];
  buckets: Record<string,Account[]>;
  count: number;
  expanded: Set<string>;
  selected: string;
  select: (id: string) => void;
  query: string;
  search: (text: string) => void;
  toggle: (id: string) => void;
  dark: boolean;
  theme: () => void;
  auto: boolean;
  autoPending: boolean;
  setAuto: (value: boolean) => void;
  github: () => void;
  help: () => void;
  busy: boolean;
  switching: string | null;
  copied: string | null;
  add: () => void;
  create: () => void;
  rename: (group: Group) => void;
  remove: (group: Group) => void;
  edit: (account: Account) => void;
  update: (account: Account) => void;
  forget: (account: Account) => void;
  copy: (text: string,id: string) => void;
  launch: (id: string) => void;
  reload: (account: Account) => void;
  move: (id: string,group: string) => void;
};

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

const reportOrigin='https://reports.kmanager.invalid';
type HeroPreview={icon:string;name:string;games:number};
type Summary={name:string; icon:string; totals:number[]|null;heroes:HeroPreview[]};
const accountKey=(name:string)=>(name||'').trim().toLowerCase();
const Row = memo(function Row({account:a, copied, switching, report}: {account:Account;copied:boolean;switching:boolean;report?:Summary}) {
  const name = a.Remark || a.Username || '未命名账号';
  const date = new Date(a.LastUsed);
  const valid = Number.isFinite(date.getTime()) && date.getFullYear() > 1;
  const image=a.AvatarDataUrl||report?.icon;
  const [failed,setFailed]=useState('');
  const tally=report?.totals;
  const n=tally?.reduce((t,x)=>t+x,0)||0;
  const hue = (a.Id.charCodeAt(a.Id.length - 1) || 0) % 6;
  return (
    <div className="account-line columns" draggable data-row={a.Id} data-last={!!a.IsLastProfile}>
      <div className="identity">
        {image&&failed!==image
          ? <img src={image} referrerPolicy="no-referrer" onError={()=>setFailed(image)} className="portrait" loading="lazy" decoding="async" draggable={false} alt="" />
          : <span className={'portrait tone-' + hue}>{Array.from(name)[0]}</span>}
        <div className="min-w-0">
          <div className="row-name" title={name}><span className="truncate">{name}</span>
            {a.IsLastProfile && <small className="last-profile">上次使用</small>}
          </div>
          {a.Username && <button className="tag-copy" data-action="copy" title="点击复制">
            <span className="truncate">{a.Username}</span>{copied ? <Check size={13}/> : <Copy size={12}/>}
          </button>}
        </div>
      </div>
      <span className="region"><span>{getAccountRegionLabel(a.Region)}</span></span>
      <div className="recent-stats">
        {tally&&n>0 ? <button data-action="report" title="查看七天战报">
          <span><b>{tally[0]} 胜</b>　{tally[1]} 负{tally[2]?'　'+tally[2]+' 平':''}</span>
          <i><i style={{width:(tally[0]*100/n)+'%'}}/></i>
        </button>:<span>{tally?'暂无对局':'—'}</span>}
      </div>
      <time title={valid ? date.toLocaleString('zh-CN') : ''}>{valid ? dateFormat.format(date) : '—'}</time>
      <div className="row-actions">
        <button className="icon-btn open-report" data-action="report" title="查看战报" aria-label={'查看 '+name+' 的战报'}><ChartNoAxesColumn/></button>
        <button className="win-button" data-action="switch" title={a.IsLastProfile?'保留登录状态，直接打开战网':undefined}>
          {switching ? '请稍候' : a.IsLastProfile ? '打开' : a.Region ? '切换' : '登录此号'}
        </button>
        <button className="icon-btn" data-account-menu data-action="menu" title="账号操作" aria-label={'账号操作 ' + name}><MoreHorizontal /></button>
      </div>
    </div>
  );
});

type Menu = {x:number; y:number} & ({account:Account;group?:never} | {group:Group;account?:never});
const dragType = 'application/x-kmanager-row';

export function AccountBrowser(p:Props) {
  const [menu,setMenu] = useState<Menu|null>(null);
  const [showReports,setShowReports]=useState(false);
  const [installed,setInstalled]=useState(false);
  const [summaries,setSummaries]=useState<Map<string,Summary>>(new Map());
  const [reportError,setReportError]=useState(false);
  const [instance,setInstance]=useState(0);
  const [connected,setConnected]=useState(false);
  const [focus,setFocus]=useState({name:'',serial:0});
  const frame=useRef<HTMLIFrameElement>(null);
  const openReports=(name='')=>{
    setMenu(null);setShowReports(true);
    setFocus(f=>({name,serial:f.serial+1}));
    if((window as any).chrome?.webview?.postMessage) setInstalled(true);
    else setReportError(true);
  };
  function select(group:string){
    setMenu(null);setShowReports(false);p.select(group);
  }
  useEffect(()=>{
    const receive=(e:MessageEvent)=>{
      if(e.source!==frame.current?.contentWindow||e.origin!==reportOrigin)return;
      if(e.data?.type==='km-rest'&&frame.current&&['ready','busy','hold'].includes(e.data.state))
        frame.current.dataset.rest=e.data.state;
      if(e.data?.type==='km-ready'){setConnected(true);setReportError(false)}
      if(e.data?.type==='km-failure')setReportError(true);
      if(e.data?.type!=='km-accounts'||!Array.isArray(e.data.items))return;
      const updated=new Map<string,Summary>();
      for(const r of e.data.items){
        if(typeof r?.name!=='string'||!r.name.includes('#'))continue;
        const icon=typeof r.icon==='string'&&/^https:\/\/(?:img\.166\.net|ld5picproxy\.ds\.163\.com|d15f34w2p8l1cc\.cloudfront\.net|ld5\.res\.netease\.com|cc\.fp\.ps\.netease\.com|club-img\.dn\.netease\.com)\//.test(r.icon)?r.icon:'';
        const totals=Array.isArray(r.totals)&&r.totals.length===3&&r.totals.every((v:number)=>Number.isSafeInteger(v)&&v>=0)?r.totals:null;
        const heroes=Array.isArray(r.heroes)?r.heroes.slice(0,12).filter((h:HeroPreview)=>
          typeof h?.icon==='string'&&/^heroes\/\d{1,24}\.png$/.test(h.icon)&&
          typeof h.name==='string'&&h.name.length<=30&&Number.isSafeInteger(h.games)&&h.games>0):[];
        updated.set(accountKey(r.name),{name:r.name,icon,totals,heroes});
      }
      setSummaries(updated);
    };
    window.addEventListener('message',receive);
    const start=window.setTimeout(()=>{if((window as any).chrome?.webview?.postMessage)setInstalled(true)},1100);
    return ()=>{window.clearTimeout(start);window.removeEventListener('message',receive)};
  },[]);
  useEffect(()=>{
    if(!installed||connected)return;
    const timer=window.setTimeout(()=>setReportError(true),14000);
    return ()=>window.clearTimeout(timer);
  },[installed,connected,instance]);
  useEffect(()=>{
    if(connected)frame.current?.contentWindow?.postMessage({type:'km-theme',dark:p.dark},reportOrigin);
  },[p.dark,connected]);
  useEffect(()=>{
    if(!connected)return;
    const last=Object.values(p.buckets).flat().find(a=>a.IsLastProfile&&a.Region==='cn');
    frame.current?.contentWindow?.postMessage({type:'km-active',name:last?.Username||'',visible:showReports},reportOrigin);
  },[connected,showReports,p.buckets]);
  useEffect(()=>{
    if(connected&&showReports){
      const tags=Object.values(p.buckets).flat().filter(a=>a.Region==='cn'&&a.Username?.includes('#')).map(a=>a.Username).slice(0,4);
      frame.current?.contentWindow?.postMessage({type:'km-focus',name:focus.name,serial:focus.serial,tags},reportOrigin);
    }
  },[focus,connected,showReports,p.buckets]);
  const search = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const term = useDeferredValue(p.query.trim().toLowerCase());
  const current = p.groups.find(g => g.Id === p.selected);
  const visible = (current ? [current] : p.groups).map(group => {
    const items = p.buckets[group.Id];
    return {group, items:term ? items.filter(a => [a.Remark,a.Username,getAccountRegionLabel(a.Region)]
      .some(value => value?.toLowerCase().includes(term))) : items};
  }).filter(entry => !term || entry.items.length);
  const total = visible.reduce((n,entry)=>n+entry.items.length,0);

  useEffect(()=>{
    if(scroll.current) scroll.current.scrollTop = 0;
  },[p.selected,term]);
  useEffect(()=>{
    function key(e:KeyboardEvent) {
      if(e.key==='Escape') setMenu(null);
      if(e.ctrlKey && e.key.toLowerCase()==='f' && !p.busy && !showReports){
        e.preventDefault();
        search.current?.select();
      }
    }
    document.addEventListener('keydown',key);
    return ()=>document.removeEventListener('keydown',key);
  },[p.busy,showReports]);
  useEffect(()=>{
    if(!menu) return;
    const close = () => setMenu(null);
    function outside(e:PointerEvent) {
      if(!(e.target as Element).closest('[data-account-menu]')) close();
    }
    document.addEventListener('pointerdown',outside);
    window.addEventListener('resize',close);
    window.addEventListener('blur',close);
    return ()=>{
      document.removeEventListener('pointerdown',outside);
      window.removeEventListener('resize',close);
      window.removeEventListener('blur',close);
    };
  },[menu]);
  function rowEvent(e:MouseEvent) {
    const target = e.target as Element;
    const id = target.closest<HTMLElement>('[data-row]')?.dataset.row;
    if(!id || p.busy) return;
    const group = target.closest<HTMLElement>('[data-group]')?.dataset.group;
    const account = group && p.buckets[group].find(a=>a.Id===id);
    if(!account) return;
    const button = target.closest('button');
    const action = button?.dataset.action;
    if(e.type==='contextmenu' || (action==='menu' && e.type==='click')){
      e.preventDefault();
      const box = button?.getBoundingClientRect();
      if (action==='menu' && menu?.account?.Id===id && e.type==='click') return setMenu(null);
      setMenu({account,x:box ? box.right-204 : e.clientX,y:box ? box.bottom+3 : e.clientY});
    } else if(e.type==='dblclick'){
      if(!button) p.launch(id);
    } else if(action==='report') openReports(account.Username);
    else if(action==='switch') p.launch(id);
    else if(action==='copy') p.copy(account.Username,id);
  }
  function dropProps(id:string) {
    return {
      onDragOver:(e:DragEvent)=>{
        if(e.dataTransfer.types.includes(dragType)){
          e.preventDefault();
          e.currentTarget.classList.add('dropping');
        }
      },
      onDragLeave:(e:DragEvent)=>e.currentTarget.classList.remove('dropping'),
      onDrop:(e:DragEvent)=>{
        e.preventDefault();
        e.currentTarget.classList.remove('dropping');
        const row=e.dataTransfer.getData(dragType);
        if(row) p.move(row,id);
      }
    };
  }
  const linked=new Set(Object.values(p.buckets).flat().filter(a=>a.Region==='cn').map(a=>accountKey(a.Username)));
  const included=[...summaries].filter(([name,s])=>linked.has(name)&&s.totals);
  const [wins,losses,draws]=included.reduce(([w,l,d],[,s])=>[w+s.totals![0],l+s.totals![1],d+s.totals![2]],[0,0,0]);
  const games=wins+losses+draws;
  const rate=games?wins*100/games:0;
  const last=Object.values(p.buckets).flat().find(a=>a.IsLastProfile);
  const lastIcon=last?.AvatarDataUrl||(last?.Region==='cn'&&summaries.get(accountKey(last.Username))?.icon)||'';
  const picks=new Map<string,HeroPreview>();
  for(const [,s] of included)for(const h of s.heroes){
    picks.set(h.icon,{...h,games:(picks.get(h.icon)?.games||0)+h.games});
  }
  const featured=[...picks.values()].sort((a,b)=>b.games-a.games).slice(0,3);
  return (
    <div className="explorer" inert={p.busy}>
      <header className="client-bar">
        <div className="km-title"><img src="/kmanager.png" alt="" draggable={false}/>KManager</div>
        <button className="nav-row" aria-current={!showReports} onClick={()=>select('')}>
          <UsersRound/><span>账号管理</span>
        </button>
        <button className="nav-row" aria-current={showReports} onClick={()=>openReports()}>
          <ChartNoAxesColumn/><span>战报中心</span>
        </button>
        <div className="side-foot tools">
          <button className="icon-btn" onClick={p.help} title="帮助" aria-label="帮助"><CircleHelp/></button>
          <button className="icon-btn" onClick={p.github} title="GitHub 项目主页"><Github/></button>
          <button className="icon-btn" onClick={p.theme} title={p.dark?'浅色模式':'深色模式'}>{p.dark?<Sun/>:<Moon/>}</button>
        </div>
      </header>
      <aside aria-label="账号导航" hidden={showReports}>
        {last&&<div className="quick-launch">
          <div className="profile-line">
            <span className="portrait">{Array.from(last.Remark||last.Username||'战')[0]}
              {lastIcon&&<img key={lastIcon} alt="" src={lastIcon} referrerPolicy="no-referrer" onError={e=>{e.currentTarget.hidden=true}}/>}
            </span>
            <div className="min-w-0"><small>上次使用</small>
              <strong className="truncate" title={last.Username}>{last.Remark||last.Username}</strong>
            </div>
          </div>
          <button className="win-button primary" disabled={!!p.switching} onClick={()=>p.launch(last.Id)}
            title="沿用上次登录状态打开战网"><Play size={15} fill="currentColor"/>{p.switching===last.Id?'请稍候':'打开战网'}</button>
        </div>}
        <div className="nav-label">账号分组</div>
        <button className="nav-row" aria-current={!current} onClick={()=>select('')}>
          <LayoutGrid/><span>全部账号</span><small>{p.count}</small>
        </button>
        <nav onScroll={()=>menu && setMenu(null)}>
          {p.groups.map(g=>(
            <div key={g.Id} className="nav-item" {...dropProps(g.Id)}>
              <button className="nav-row" aria-current={!showReports&&g===current} onClick={()=>select(g.Id)} title={g.Name}>
                <Folder/><span className="truncate">{g.Name}</span><small>{p.buckets[g.Id].length}</small>
              </button>
              {g.Id!==DEFAULT_GROUP_ID && <button className="icon-btn group-more" data-account-menu title="分组操作"
                onClick={e=>{
                  const box=e.currentTarget.getBoundingClientRect();
                  setMenu(menu?.group===g ? null : {group:g,x:box.right-16,y:box.bottom+2});
                }}><MoreHorizontal/></button>}
            </div>
          ))}
        </nav>
        <button onClick={()=>{setShowReports(false);p.create()}} className="nav-row create"><FolderPlus/>新建分组</button>
        <div className="side-foot">
          <label>开机自启<Toggle checked={p.auto} disabled={p.autoPending} onChange={p.setAuto}/></label>
        </div>
      </aside>
      <main className="account-main" hidden={showReports}>
        <div className="toolbar">
          <h1 className="truncate" title={current?.Name}>{current?.Name || '全部账号'}</h1>
          <label className="search-box"><Search/>
            <input ref={search} value={p.query} placeholder="搜索账号或战网 ID" aria-label="搜索账号" title="Ctrl+F"
              onChange={e=>p.search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')p.search('')}}/>
            {p.query ? <button title="清除搜索" onClick={()=>p.search('')}><X/></button>:<kbd>Ctrl F</kbd>}
          </label>
          <button className="win-button primary" onClick={p.add}><Plus/>添加账号</button>
        </div>
        {!term&&!current&&games>0&&<button className="season" onClick={()=>openReports()} title="查看全部角色的战报">
          <span className="meter" style={{background:'conic-gradient(#35bcff '+rate+'%, #ffffff24 0)'}}><ChartNoAxesColumn/></span>
          <span className="season-main"><small>近七天胜率</small><strong>{rate.toFixed(1)}<em>%</em></strong></span>
          <span className="season-totals"><small>{included.length} 个已匹配账号　·　{games} 场</small><b>{wins} 胜　{losses} 负{draws?'　'+draws+' 平':''}</b></span>
          {!!featured.length&&<span className="lineup" aria-label="近七天常用英雄">
            {featured.map(h=><span key={h.icon} title={h.name}>
              <img src={reportOrigin+'/'+h.icon} alt={h.name} draggable={false} decoding="async"/>
            </span>)}
          </span>}
          <span className="season-open">查看战报 <ChevronRight size={16}/></span>
        </button>}
        <div className="list-surface">
          <div className="account-scroll" ref={scroll} onScroll={()=>menu && setMenu(null)}
            onClick={rowEvent} onDoubleClick={rowEvent} onContextMenu={rowEvent}
            onDragStart={e=>{
              const id=(e.target as Element).closest<HTMLElement>('[data-row]')?.dataset.row;
              if(!id) return;
              e.dataTransfer.setData(dragType,id);
              e.dataTransfer.effectAllowed='move';
              setMenu(null);
            }}>
            <div className="columns list-head"><span>账号</span><span>区服</span><span className="recent-stats">近七天战绩</span><span className="used-at">最近使用</span><span>操作</span></div>
            {total===0 && (current || term || p.groups.length===1) ?
              <div className="empty-list"><UserRoundPlus/>
                <strong>{term?'没有匹配的账号':current?'此分组暂无账号':'未找到账号记录'}</strong>
                {term?<button className="win-button" onClick={()=>p.search('')}>清除搜索</button>
                  :<span>在战网登录后，点击右上角的“添加账号”。</span>}
              </div> :
              visible.map(({group:g,items})=>{
                const expanded = !!current || !!term || p.expanded.has(g.Id);
                return <section key={g.Id} data-group={g.Id} {...dropProps(g.Id)}>
                  {!current && !term && <button className="section-title" aria-expanded={expanded} onClick={()=>p.toggle(g.Id)}>
                    {expanded?<ChevronDown/>:<ChevronRight/>}<span className="truncate">{g.Name}</span><small>{items.length}</small>
                  </button>}
                  {expanded && (items.length ? items.map(a=>
                    <Row key={a.Id} account={a} report={a.Region==='cn'?summaries.get(accountKey(a.Username)):undefined} copied={a.Id===p.copied} switching={a.Id===p.switching}/>
                  ) : <div className="drop-note">拖动账号到这里</div>)}
                </section>
              })}
          </div>
        </div>
        <footer>{term ? '找到 '+total+' 个账号' : '共 '+total+' 个账号'}<span>双击切换账号，右键查看更多操作</span></footer>
      </main>
      <div className="report-shell" hidden={!showReports}>
        {installed && <iframe key={instance} title="战报中心" name="km-reports" ref={frame} referrerPolicy="no-referrer" src={reportOrigin+'/index.html'}/>}
        {(!connected||reportError)&&<div className="report-cover" role="status">
          {reportError?<><strong>战报暂时无法加载</strong><button className="win-button" onClick={()=>{setReportError(false);setConnected(false);setInstance(v=>v+1)}}>重新加载战报</button></>:'正在打开战报中心…'}
        </div>}
      </div>
      {menu && <div data-account-menu className="flyout" style={{
        left:Math.max(6,Math.min(menu.x,window.innerWidth-212)),
        top:Math.max(6,Math.min(menu.y,window.innerHeight-(menu.account?304:94)))
      }} onClick={()=>setMenu(null)}>
        {menu.group ? <>
          <button onClick={()=>p.rename(menu.group)}><Pencil/>重命名分组</button>
          <button onClick={()=>p.remove(menu.group)}><Trash2/>删除分组</button>
        </> : <>
          <button onClick={()=>p.edit(menu.account)}><Pencil/>编辑信息</button>
          {menu.account.IsLastProfile && <button onClick={()=>p.reload(menu.account)}><UsersRound/>重新切换</button>}
          <button onClick={()=>p.update(menu.account)}><RefreshCw/>更新登录状态</button>
          <button onClick={()=>p.forget(menu.account)}><Trash2/>删除账号</button>
          <div className="move-title">移动到分组</div>
          {p.groups.map(g=><button key={g.Id} disabled={g.Id===menu.account.GroupId} onClick={()=>p.move(menu.account.Id,g.Id)}>
            <Folder/><span className="truncate">{g.Name}</span></button>)}
        </>}
      </div>}
    </div>
  );
}
