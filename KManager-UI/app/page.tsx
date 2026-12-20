'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { getBridge, type Account, type Group } from '@/lib/bridge';
import {
  DEFAULT_GROUP_ID,
  EXPANDED_GROUPS_KEY,
  HELP_SEEN_KEY,
  HELP_SEEN_VERSION,
  MAX_AVATAR_BYTES,
  REPOSITORY_URL,
} from '@/lib/appConfig';
import {
  ACCOUNT_REGIONS,
  DEFAULT_ACCOUNT_REGION,
  UNTAGGED_ACCOUNT_REGION,
  getAccountRegionBadgeClass,
  getAccountRegionLabel,
  isAccountRegionTagged,
  normalizeAccountRegion,
} from '@/lib/accountRegions';
import { normalizeSaveAccountResult, normalizeSwitchAccountResult } from '@/lib/bridgeResults';
import { HELP_TABS, type ConfirmDialog, type HelpTab, type TopNotice } from '@/lib/uiTypes';
import { AccountBrowser } from '@/components/AccountBrowser';
import { X, Sparkles, PlusCircle, UserRound, Loader2, Check, AlertCircle, ImagePlus } from 'lucide-react';

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [autoStart, setAutoStart] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isHelpRequired, setIsHelpRequired] = useState(false);
  const [helpTab, setHelpTab] = useState<HelpTab>('first');
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog | null>(null);
  const [armedSwitch, setArmedSwitch] = useState<ConfirmDialog | null>(null);
  useEffect(() => {
    if (!confirmDialog?.switchGuard) return;
    // Do not let a second click from the account list confirm the new dialog.
    const timer = window.setTimeout(() => setArmedSwitch(confirmDialog), 600);
    return () => { window.clearTimeout(timer); setArmedSwitch(null); };
  }, [confirmDialog]);
  const [modalMode, setModalMode] = useState<'select' | 'save' | 'edit'>('select');
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [dataError, setDataError] = useState(false);
  const [loginPending, setLoginPending] = useState(false);
  const loginBusy = useRef(false);
  const [autoPending, setAutoPending] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const [refreshPending, setRefreshPending] = useState(false);
  const [remark, setRemark] = useState('');
  const [battleTag, setBattleTag] = useState('');
  const [saveGroupId, setSaveGroupId] = useState(DEFAULT_GROUP_ID);
  const [accountRegion, setAccountRegion] = useState(DEFAULT_ACCOUNT_REGION);
  const [loginRegion, setLoginRegion] = useState(UNTAGGED_ACCOUNT_REGION);
  const [accountAvatarDataUrl, setAccountAvatarDataUrl] = useState('');
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [saveLoading, setSaveLoading] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [topNotice, setTopNotice] = useState<TopNotice | null>(null);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const [switchPhase, setSwitchPhase] = useState('');
  const switchInFlight = useRef(false);
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [groupEditor, setGroupEditor] = useState<{group?: Group; name: string; error?: string} | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);
  const selectGroup = (id: string) => { setSelected(id); setQuery(''); };
  const expandedInitialized = useRef(false);
  const noticeIdRef = useRef(0);
  const currentReader = useRef<FileReader | null>(null);
  const [avatarPending, setAvatarPending] = useState(false);
  const stopAvatarRead = () => {
    currentReader.current?.abort();
    currentReader.current = null;
    setAvatarPending(false);
  };
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const showTopNotice = (message: string, type: TopNotice['type'] = 'warning') => {
    noticeIdRef.current += 1;
    setTopNotice({ id: noticeIdRef.current, type, message });
  };

  const activeAccount = accounts[0] ?? null;
  const activeGroupId = activeAccount?.GroupId || DEFAULT_GROUP_ID;

  const orderedGroups = useMemo(() => {
    const next = [...groups];
    if (!next.some(group => group.Id === DEFAULT_GROUP_ID)) {
      next.unshift({ Id: DEFAULT_GROUP_ID, Name: '默认分组', CreatedAt: new Date(0).toISOString() });
    }
    return next.sort((a, b) => {
      if (a.Id === DEFAULT_GROUP_ID) return -1;
      if (b.Id === DEFAULT_GROUP_ID) return 1;
      return new Date(a.CreatedAt).getTime() - new Date(b.CreatedAt).getTime();
    });
  }, [groups]);

  const accountsByGroup = useMemo(() => {
    const validGroupIds = new Set(orderedGroups.map(group => group.Id));
    const buckets: Record<string, Account[]> = Object.create(null);
    for (const group of orderedGroups) buckets[group.Id] = [];
    for (const account of accounts) {
      const groupId = validGroupIds.has(account.GroupId) ? account.GroupId : DEFAULT_GROUP_ID;
      buckets[groupId] = buckets[groupId] || [];
      buckets[groupId].push(account);
    }
    return buckets;
  }, [accounts, orderedGroups]);

  const waitForCoreReady = async (bridge: any) => {
    if (typeof bridge.IsCoreReady !== 'function') {
      return;
    }

    const deadline = Date.now() + 60000;
    while (!(await bridge.IsCoreReady())) {
      if (Date.now() > deadline) throw new Error('Core startup timed out');
      await new Promise(resolve => setTimeout(resolve, 60));
    }

    if (typeof bridge.GetCoreInitializationError === 'function') {
      const error = await bridge.GetCoreInitializationError();
      if (error) {
        throw new Error(error);
      }
    }
  };

  const loadData = async (providedBridge?: any) => {
    try {
      const bridge = providedBridge ?? getBridge();
      const [accountsJson, groupsJson] = await Promise.all([
        bridge.GetAccounts(),
        bridge.GetGroups(),
      ]);
      const nextGroups = (JSON.parse(groupsJson) as Group[]).map(group => ({
        ...group,
        Name: group.Name || '未命名分组',
      }));
      const validGroupIds = new Set(nextGroups.map(group => group.Id));
      validGroupIds.add(DEFAULT_GROUP_ID);
      const nextAccounts = (JSON.parse(accountsJson) as Account[])
        .map(account => {
          let storedAvatar: string | null = null;
          if (!account.AvatarDataUrl) {
            try { storedAvatar = localStorage.getItem('avatar_' + account.Id); } catch {}
          }
          return {
            ...account,
            GroupId: account.GroupId && validGroupIds.has(account.GroupId) ? account.GroupId : DEFAULT_GROUP_ID,
            Region: normalizeAccountRegion(account.Region),
            AvatarDataUrl: account.AvatarDataUrl || storedAvatar || '',
          };
        })
        .sort((a, b) => new Date(b.LastUsed).getTime() - new Date(a.LastUsed).getTime());

      setGroups(nextGroups);
      setAccounts(nextAccounts);

      if (!expandedInitialized.current) {
        let restored: string[] | null = null;
        try {
          const value = JSON.parse(localStorage.getItem(EXPANDED_GROUPS_KEY) || 'null');
          if (Array.isArray(value)) restored = value;
        } catch {}

        const fallbackGroupId = nextAccounts[0]?.GroupId || DEFAULT_GROUP_ID;
        const restoredSet = new Set((restored || []).filter(id => validGroupIds.has(id)));
        setExpandedGroupIds(restored?.length === 0 || restoredSet.size > 0 ? restoredSet : new Set([fallbackGroupId]));
        expandedInitialized.current = true;
      }
    } catch (e) {
      setDataError(true);
      console.error('Failed to load data', e);
    }
  };

  useEffect(() => {
    const matchMedia = window.matchMedia('(prefers-color-scheme: dark)');
    const syncTheme = () => {
      let saved = null;
      try { saved = localStorage.getItem('km_theme'); } catch {}
      setIsDarkMode(saved ? saved === 'dark' : matchMedia.matches);
    };
    syncTheme();
    const handleChange = syncTheme;
    matchMedia.addEventListener('change', handleChange);

    const init = async () => {
      try {
        const bridge = getBridge();
        await waitForCoreReady(bridge);
        await loadData(bridge);
        // Keep registry access out of the initial render path.
        void (async () => {
          setAutoPending(true);
          try { setAutoStart(await bridge.GetAutoStart()); }
          catch { showTopNotice('无法读取开机自启设置。', 'warning'); }
          finally { setAutoPending(false); }
        })();
        try {
          if (localStorage.getItem(HELP_SEEN_KEY) !== HELP_SEEN_VERSION) {
            setHelpTab('first');
            setIsHelpRequired(true);
            setIsHelpOpen(true);
          }
        } catch {}
      } catch (e) {
        setDataError(true);
        console.error('Core init failed', e);
      } finally {
        setLoading(false);
      }
    };
    init();
    return () => matchMedia.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    if (!expandedInitialized.current) return;
    try { localStorage.setItem(EXPANDED_GROUPS_KEY, JSON.stringify([...expandedGroupIds])); } catch {}
  }, [expandedGroupIds]);

  useEffect(() => {
    if (!topNotice || topNotice.type !== 'success') return;

    const timer = window.setTimeout(() => {
      setTopNotice(current => current?.id === topNotice.id ? null : current);
    }, 4200);

    return () => window.clearTimeout(timer);
  }, [topNotice]);

  const toggleTheme = () => {
    try { localStorage.setItem('km_theme', isDarkMode ? 'light' : 'dark'); } catch {}
    setIsDarkMode(!isDarkMode);
  };

  const openHelp = (tab: HelpTab = 'faq') => {
    setIsHelpRequired(false);
    setHelpTab(tab);
    setIsHelpOpen(true);
  };

  const closeHelp = () => {
    if (isHelpRequired) return;
    setIsHelpOpen(false);
  };

  const finishRequiredHelp = () => {
    try {
      localStorage.setItem(HELP_SEEN_KEY, HELP_SEEN_VERSION);
    } catch {}
    setIsHelpRequired(false);
    setIsHelpOpen(false);
  };

  const advanceRequiredHelp = () => {
    if (helpTab === 'first') {
      setHelpTab('upgrade');
      return;
    }

    if (helpTab === 'upgrade') {
      setHelpTab('faq');
      return;
    }

    finishRequiredHelp();
  };

  const confirmCurrentDialog = async () => {
    const action = confirmDialog?.onConfirm;
    if (!action) return;

    setConfirmDialog(null);
    await action();
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroupIds(prev => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  };

  const ensureGroupExpanded = (groupId: string) => {
    setExpandedGroupIds(prev => {
      if (prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.add(groupId);
      return next;
    });
  };

  const resetAccountForm = () => {
    stopAvatarRead();
    setEditingAccountId(null);
    setRemark('');
    setBattleTag('');
    setAccountRegion(DEFAULT_ACCOUNT_REGION);
    setLoginRegion(UNTAGGED_ACCOUNT_REGION);
    setAccountAvatarDataUrl('');
    setSaveError(null);
    if (avatarInputRef.current) {
      avatarInputRef.current.value = '';
    }
  };

  const chooseAvatar = () => {
    avatarInputRef.current?.click();
  };

  const clearAvatar = () => {
    stopAvatarRead();
    setSaveError(null);
    setAccountAvatarDataUrl('');
    if (avatarInputRef.current) {
      avatarInputRef.current.value = '';
    }
  };

  const handleAvatarFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    stopAvatarRead();
    event.target.value = '';

    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setSaveError('请选择 PNG、JPEG、WebP 或 GIF 头像。');
      return;
    }

    if (file.size > MAX_AVATAR_BYTES) {
      setSaveError('头像图片过大，请选择 700KB 以下的图片。');
      return;
    }

    const reader = new FileReader();
    currentReader.current = reader;
    setAvatarPending(true);
    reader.onloadend = () => {
      if (currentReader.current === reader) {
        currentReader.current = null;
        setAvatarPending(false);
      }
    };
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      setAccountAvatarDataUrl(result);
      setSaveError(null);
    };
    reader.onerror = () => setSaveError('头像读取失败，请换一张图片。');
    reader.readAsDataURL(file);
  };

  const saveGroup = async () => {
    if (!groupEditor || groupBusy) return;
    const {group} = groupEditor;
    const name = groupEditor.name.trim();
    if (!name) return;
    if (orderedGroups.some(g => g.Id !== group?.Id && g.Name.toLowerCase() === name.toLowerCase())) {
      setGroupEditor({...groupEditor,error:'已经有同名分组，请换一个名字。'});
      return;
    }
    setGroupBusy(true);
    try {
      const bridge = getBridge();
      if (group) {
        if (!await bridge.RenameGroup(group.Id, name)) throw new Error();
      } else {
        const created = JSON.parse(await bridge.CreateGroup(name)) as Group;
        if (!created?.Id) throw new Error();
        ensureGroupExpanded(created.Id);
        selectGroup(created.Id);
      }
      await loadData();
      setGroupEditor(null);
    } catch {
      setGroupEditor({...groupEditor,error:'无法保存分组，请检查文件权限。'});
    } finally {
      setGroupBusy(false);
    }
  };

  const deleteGroup = (group: Group) => {
    if (group.Id === DEFAULT_GROUP_ID) return;

    setConfirmDialog({
      title: '删除分组',
      message: `确定要删除“${group.Name}”分组吗？组内账号会移动到默认分组，账号本身不会被删除。`,
      confirmLabel: '删除分组',
      danger: true,
      onConfirm: async () => {
        try {
          const bridge = getBridge();
          const success = await bridge.DeleteGroup(group.Id);
          if (!success) {
            showTopNotice('删除分组失败，请稍后重试。', 'error');
            return;
          }
          if (selected === group.Id) selectGroup('');
          setExpandedGroupIds(prev => {
            const next = new Set(prev);
            next.delete(group.Id);
            next.add(DEFAULT_GROUP_ID);
            return next;
          });
          await loadData();
        } catch {
          showTopNotice('删除分组失败，请稍后重试。', 'error');
        }
      },
    });
  };

  const requestDeleteAccount = (account: Account) => {
    setConfirmDialog({
      title: '删除账号',
      message: `确定要删除“${account.Remark || '未命名账号'}”这个账号记录吗？这只会删除 KManager 里的记录，不会删除战网账号。`,
      confirmLabel: '删除账号',
      danger: true,
      onConfirm: () => deleteAccount(account.Id),
    });
  };

  const showLegacyAccountReminder = (account?: Account) => {
    setConfirmDialog({
      title: '补全旧账号信息',
      message: '已按旧版方式打开战网。\n\n请先确认这个账号已经在战网里登录成功。\n\n登录成功后，点击“去编辑区服”，选择亚服、美服、欧服或国服并保存。\n\n保存区服后，再从账号菜单点击“更新登录状态”。',
      confirmLabel: '去编辑区服',
      cancelLabel: '稍后处理',
      onConfirm: () => {
        if (account) {
          openEditAccount(account);
          return;
        }

        showTopNotice('请在账号菜单里选择“编辑信息”，补充区服后再更新登录状态。', 'warning');
      },
    });
  };

  const legacyAccountSwitchFailed = (error?: string) => error === 'untagged_region';

  const showSwitchFailure = (error?: string) => {
    if (error === 'launch_failed') {
      showTopNotice('战网未能自动启动。请手动打开战网，确认当前账号。', 'warning');
      return;
    }

    if (legacyAccountSwitchFailed(error)) {
      showTopNotice('这个旧账号还没有区服信息。已保留旧版数据，请先用“编辑信息”补充区服后再切换。', 'warning');
      return;
    }

    if (error === 'client_exit_timeout') {
      showTopNotice('战网仍在运行，已停止切换，账号配置未更改。请从系统托盘退出战网后重试。', 'error');
      return;
    }

    if (error === 'client_unverified') {
      showTopNotice('无法确认战网进程，账号配置未更改。请从系统托盘退出战网后重试。', 'warning');
      return;
    }

    if (error === 'switch_failed') {
      showTopNotice('切换中断，请检查战网状态后重试。', 'error');
      return;
    }

    showTopNotice('切换失败：未找到账号配置，或未能确认战网已完全退出。', 'error');
  };

  const getSessionCaptureWarning = (error?: string) => {
    if (error === 'client_exit_timeout') {
      return '账号基础信息已保存，但 Battle.net 没有完全退出，未能采集完整登录状态。请从战网托盘菜单退出 Battle.net 后，在账号菜单点“更新登录状态”。';
    }

    if (error === 'missing_session_snapshot') {
      return '账号基础信息已保存，但当前登录状态不完整。请确认战网已登录到主界面，再在账号菜单点“更新登录状态”。';
    }

    return '账号已保存，但未采集到完整登录状态；切换时可能需要重新登录后更新状态。';
  };

  const getSessionCaptureError = (error?: string) => {
    if (error === 'client_exit_timeout') {
      return '更新登录状态失败：Battle.net 没有完全退出。请从战网托盘菜单退出 Battle.net，确认窗口和托盘都消失后再重试。';
    }

    if (error === 'missing_session_snapshot') {
      return '更新登录状态失败：没有采集到完整登录状态。请确认战网已登录到主界面，再重新更新。';
    }

    if (error === 'missing_config') {
      return '更新登录状态失败：未找到战网配置文件。请先登录一次 Battle.net。';
    }

    return '更新登录状态失败：请确认战网已登录，并允许 KManager 先关闭战网后采集状态。';
  };

  const moveAccountToGroup = async (accountId: string, groupId: string) => {
    const account = accounts.find(item => item.Id === accountId);
    if (!account || account.GroupId === groupId) {
      return;
    }

    ensureGroupExpanded(groupId);
    setAccounts(prev => prev.map(item => item.Id === accountId ? { ...item, GroupId: groupId } : item));

    try {
      const bridge = getBridge();
      const success = await bridge.MoveAccountToGroup(accountId, groupId);
      if (!success) throw new Error('Move failed');
    } catch {
      showTopNotice('移动分组失败，已重新读取账号列表。', 'error');
      await loadData();
    }
  };

  const openEditAccount = (account: Account) => {
    stopAvatarRead();
    setEditingAccountId(account.Id);
    setRemark(account.Remark || '');
    setBattleTag(account.Username || '');
    setSaveGroupId(account.GroupId || DEFAULT_GROUP_ID);
    setAccountRegion(normalizeAccountRegion(account.Region));
    setAccountAvatarDataUrl(account.AvatarDataUrl || '');
    setSaveError(null);
    setModalMode('edit');
    setIsModalOpen(true);
  };

  const updateAccountInfo = async () => {
    if (!editingAccountId) return;

    setSaveError(null);
    setSaveLoading(true);
    try {
      const bridge = getBridge();
      const nextRemark = remark.trim() || '未命名账号';
      const nextBattleTag = battleTag.trim();
      const targetGroupId = orderedGroups.some(group => group.Id === saveGroupId) ? saveGroupId : DEFAULT_GROUP_ID;
      const targetRegion = normalizeAccountRegion(accountRegion);
      const currentAccount = accounts.find(account => account.Id === editingAccountId);
      if (!isAccountRegionTagged(targetRegion)) {
        setSaveError('请先为这个账号选择区服。');
        return;
      }

      const success = await bridge.UpdateAccountInfo(editingAccountId, nextRemark, nextBattleTag, targetRegion, accountAvatarDataUrl);
      if (!success) {
        setSaveError('保存失败，请确认账号记录仍然存在。');
        return;
      }

      if (currentAccount && currentAccount.GroupId !== targetGroupId) {
        const moved = await bridge.MoveAccountToGroup(editingAccountId, targetGroupId);
        if (!moved) {
          setSaveError('账号信息已保存，但移动分组失败。');
          await loadData();
          return;
        }
      }

      setAccounts(prev => prev.map(account => account.Id === editingAccountId
        ? { ...account, Remark: nextRemark, Username: nextBattleTag, GroupId: targetGroupId, Region: targetRegion, AvatarDataUrl: accountAvatarDataUrl }
        : account));
      // The desktop index owns the avatar. Discard pre-v2 cache entries after saving.
      try { localStorage.removeItem('avatar_' + editingAccountId); } catch {}
      ensureGroupExpanded(targetGroupId);
      selectGroup(selected ? targetGroupId : '');
      setIsModalOpen(false);
      resetAccountForm();
      showTopNotice('账号信息已保存。', 'success');
      await loadData();
    } catch {
      setSaveError('保存修改失败，请检查数据文件是否被占用。');
      await loadData();
    } finally {
      setSaveLoading(false);
    }
  };

  const handleToggleAutoStart = async (enabled: boolean) => {
    if (autoPending) return;
    setAutoPending(true);
    try {
      const bridge = getBridge();
      await bridge.SetAutoStart(enabled);
      const actual = await bridge.GetAutoStart();
      setAutoStart(actual);
      if (actual !== enabled) throw new Error('Setting rejected');
    } catch {
      showTopNotice('开机自启设置未生效，请检查系统权限。', 'error');
    } finally {
      setAutoPending(false);
    }
  };

  const copyToClipboard = async (text: string, id: string) => {
    window.clearTimeout(copyTimer.current);
    setCopiedId(null);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const field = document.createElement('textarea');
        field.value = text;
        field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        const focus = document.activeElement;
        document.body.appendChild(field);
        try {
          field.select();
          if (!document.execCommand?.('copy')) throw new Error('Clipboard unavailable');
        } finally {
          field.remove();
          if (focus instanceof HTMLElement) focus.focus({preventScroll:true});
        }
      }
      setCopiedId(id);
      copyTimer.current = window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      showTopNotice('复制失败，请检查剪贴板权限。', 'error');
    }
  };

  const switchAccount = async (id: string, reapply = false): Promise<void> => {
    if (switchInFlight.current || switchingAccountId || refreshPending || isModalOpen || confirmDialog) return;

    const targetAccount = accounts.find(account => account.Id === id);
    switchInFlight.current = true;
    setTopNotice(null);
    setSwitchingAccountId(id);
    setSwitchPhase('正在检查战网状态…');

    try {
      const bridge = getBridge();
      let result;
      if (typeof bridge.BeginAccountSwitch === 'function' && typeof bridge.PollAccountSwitch === 'function') {
        const started = reapply ? await bridge.BeginProfileReload(id) : await bridge.BeginAccountSwitch(id);
        if (!started) {
          showTopNotice('已有账号正在切换，请稍候。', 'warning');
          return;
        }
        const phases: Record<string, string> = {
          checking: '正在检查战网状态…',
          opening: '正在打开战网窗口…',
          closing: '正在退出战网…',
          tray: '正在请求托盘中的战网退出…',
          waiting: '战网仍在运行。请右键托盘里的战网图标，选择“退出”，随后会自动继续切换。',
          switching: '正在切换账号…',
        };
        for (;;) {
          result = await bridge.PollAccountSwitch();
          const status = JSON.parse(result);
          if (!status.Pending) break;
          setSwitchPhase(phases[status.Phase] || phases.checking);
          await new Promise(resolve => window.setTimeout(resolve, 300));
        }
      } else if (reapply) {
        showTopNotice('无法确认切换请求，已保留战网当前状态。', 'warning');
        return;
      } else {
        result = typeof bridge.SwitchAccountDetailed === 'function'
          ? await bridge.SwitchAccountDetailed(id)
          : await bridge.SwitchAccount(id);
      }
      const switchResult = normalizeSwitchAccountResult(result);

      if (switchResult.Success && switchResult.Error === 'window_unavailable') {
        await loadData();
        showTopNotice('未能将战网窗口切到前台。请稍候重试，或点击系统托盘里的战网图标。已保留当前登录。', 'warning');
        return;
      }
      if (switchResult.Success && ['already_open','just_launched'].includes(switchResult.Error || '')) {
        showTopNotice(switchResult.Error === 'just_launched'
          ? '战网正在启动，请稍候。'
          : '已打开战网窗口，已保留当前登录。', 'success');
        return;
      }
      if (!switchResult.Success) {
        showSwitchFailure(switchResult.Error);
        await loadData();
        return;
      }

      await loadData();
      if (switchResult.Error === 'opened_in_place') {
        showTopNotice('已直接启动战网，保留原有登录状态。', 'success');
        return;
      }
      if (switchResult.Error === 'untagged_region') {
        showLegacyAccountReminder(targetAccount);
        return;
      }

      if (switchResult.Error === 'missing_session_state') {
        showTopNotice('这个账号的登录状态不完整。请在战网登录后，点击账号菜单里的“更新登录状态”。', 'warning');
      } else if (switchResult.RequiresManualLaunch) {
        showTopNotice('请手动打开战网，确认当前账号。', 'warning');
      }
    } catch {
      showTopNotice('无法确认切换结果，请检查战网状态后重试。', 'error');
    } finally {
      switchInFlight.current = false;
      setSwitchPhase('');
      setSwitchingAccountId(null);
    }
  };

  const refreshAccountSession = async (id: string) => {
    if (switchingAccountId || refreshPending) return;
    setRefreshPending(true);
    setTopNotice(null);

    try {
      const bridge = getBridge();
      const refreshResult = normalizeSaveAccountResult(
        typeof bridge.RefreshAccountSessionStateDetailed === 'function'
          ? await bridge.RefreshAccountSessionStateDetailed(id)
          : typeof bridge.RefreshAccountSessionState === 'function'
            ? await bridge.RefreshAccountSessionState(id)
            : false
      );

      if (!refreshResult.Success || !refreshResult.SessionStateSaved) {
        showTopNotice(getSessionCaptureError(refreshResult.Error), 'error');
        return;
      }

      showTopNotice('已更新该账号登录状态。', 'success');
      await loadData();
    } catch {
      showTopNotice('更新登录状态失败：请稍后重试。', 'error');
    } finally {
      setRefreshPending(false);
    }
  };

  const deleteAccount = async (id: string) => {
    try {
      await getBridge().DeleteAccount(id);
      try { localStorage.removeItem('avatar_' + id); } catch {}
      setAccounts(prev => prev.filter(account => account.Id !== id));
      showTopNotice('账号记录已删除。', 'success');
    } catch {
      await loadData();
      showTopNotice('删除未完全完成，请检查账号列表和目录权限。', 'error');
    }
  };

  const openRepository = async () => {
    const bridge = getBridge();
    try {
      if (bridge.OpenExternalUrl) {
        const opened = await bridge.OpenExternalUrl(REPOSITORY_URL);
        if (opened) return;
      }
    } catch {}

    window.open(REPOSITORY_URL, '_blank', 'noopener,noreferrer');
  };

  const loginNewAccount = async () => {
    const targetRegion = normalizeAccountRegion(loginRegion);
    if (!isAccountRegionTagged(targetRegion) || loginBusy.current) return;
    loginBusy.current = true;
    setLoginPending(true);
    setSaveError(null);
    try {
      if (!await getBridge().AddNewAccount(targetRegion)) throw new Error('Launch failed');
      setAccounts(prev => prev.map(account => ({ ...account, IsLastProfile: false })));
      setIsModalOpen(false);
      resetAccountForm();
      showTopNotice('已请求打开' + getAccountRegionLabel(targetRegion) + '登录页。', 'success');
    } catch {
      setSaveError('无法打开登录页。请确认战网已安装并完全退出。');
    } finally {
      loginBusy.current = false;
      setLoginPending(false);
    }
  };

  const saveCurrentAccount = async () => {
    setSaveError(null);
    setSaveLoading(true);
    try {
      const bridge = getBridge();
      const targetGroupId = orderedGroups.some(group => group.Id === saveGroupId) ? saveGroupId : DEFAULT_GROUP_ID;
      const targetRegion = normalizeAccountRegion(accountRegion);
      if (!isAccountRegionTagged(targetRegion)) {
        setSaveError('请先为这个账号选择区服。');
        return;
      }

      const saveResult = normalizeSaveAccountResult(
        typeof bridge.SaveCurrentAccountToGroupDetailed === 'function'
          ? await bridge.SaveCurrentAccountToGroupDetailed(
              remark.trim() || '新账号',
              battleTag.trim(),
              targetGroupId,
              targetRegion,
              accountAvatarDataUrl
            )
          : await bridge.SaveCurrentAccountToGroup(
              remark.trim() || '新账号',
              battleTag.trim(),
              targetGroupId,
              targetRegion,
              accountAvatarDataUrl
            )
      );
      if (saveResult.Success) {
        setIsModalOpen(false);
        resetAccountForm();
        ensureGroupExpanded(targetGroupId);
        selectGroup(selected ? targetGroupId : '');
        showTopNotice(
          saveResult.SessionStateSaved
            ? '已保存账号和登录状态。'
            : getSessionCaptureWarning(saveResult.Error),
          saveResult.SessionStateSaved ? 'success' : 'warning'
        );
        await loadData();
      } else {
        setSaveError(saveResult.Error === 'missing_config'
          ? '未找到战网配置文件。请先登录一次战网。'
          : saveResult.Error === 'copy_config_failed' ? '无法保存配置，请检查目录权限和可用空间。'
          : '账号尚未保存，请检查区服和战网状态后重试。');
      }
    } catch {
      setSaveError('保存失败，请检查数据目录权限和可用空间。');
    } finally {
      setSaveLoading(false);
    }
  };

  const openModal = () => {
    setModalMode('select');
    setEditingAccountId(null);
    setRemark('');
    setBattleTag('');
    setSaveGroupId(selected || (expandedGroupIds.has(activeGroupId) ? activeGroupId : DEFAULT_GROUP_ID));
    setAccountRegion(DEFAULT_ACCOUNT_REGION);
    setLoginRegion(UNTAGGED_ACCOUNT_REGION);
    setAccountAvatarDataUrl('');
    setSaveError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    if (saveLoading || loginBusy.current) return;
    setIsModalOpen(false);
    resetAccountForm();
  };

  const submitAccountForm = () => {
    if (modalMode === 'edit') {
      updateAccountInfo();
      return;
    }
    saveCurrentAccount();
  };

  useEffect(() => {
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (confirmDialog) setConfirmDialog(null);
      else if (isHelpOpen && !isHelpRequired) setIsHelpOpen(false);
      else if (isModalOpen && !saveLoading && !loginPending) {
        currentReader.current?.abort();
        setIsModalOpen(false);
      }
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [confirmDialog, isHelpOpen, isHelpRequired, isModalOpen, saveLoading, loginPending]);

  if (dataError) {
    return (
      <main role="alert" className="h-screen flex flex-col items-center justify-center bg-neutral-950 text-white gap-4 px-8 text-center">
        <h1 className="text-xl">无法读取账号或分组</h1>
        <p>请检查数据文件和访问权限。为保护已有记录，已暂停编辑。</p>
        <button className="rounded-xl bg-white px-5 py-2 text-black" onClick={() => window.location.reload()}>重新加载</button>
        <p>可通过窗口右上角的关闭按钮隐藏到托盘。</p>
      </main>
    );
  }

  if (loading) {
    return (
      <div className={`w-full h-screen flex items-center justify-center border-t shadow-2xl ${isDarkMode ? 'bg-[#050505] border-white/5' : 'bg-[#FAFAFC] border-black/5'}`}>
        <Loader2 className={`w-6 h-6 animate-spin ${isDarkMode ? 'text-white/40' : 'text-black/40'}`} />
      </div>
    );
  }

  return (
    <div className={isDarkMode ? 'desktop dark' : 'desktop'}>
        {topNotice && (
          <div
            key={topNotice.id}
            className="fixed left-1/2 top-2 z-40 w-[calc(100%-48px)] max-w-[660px] -translate-x-1/2 pointer-events-none no-drag"
          >
            <div className={`pointer-events-auto flex items-center gap-3 rounded-md border px-4 py-3 text-[13px] font-semibold shadow-2xl ${
              topNotice.type === 'success'
                ? (isDarkMode ? 'border-[#28C840]/25 bg-[#0D1F13]/95 text-[#C7F8D4] shadow-black/30' : 'border-[#28C840]/25 bg-white/95 text-[#126B2D] shadow-black/10')
                : topNotice.type === 'error'
                  ? (isDarkMode ? 'border-[#FF5F57]/25 bg-[#2A1111]/95 text-[#FFC7C3] shadow-black/30' : 'border-[#FF5F57]/25 bg-white/95 text-[#B42318] shadow-black/10')
                  : (isDarkMode ? 'border-[#FEBC2E]/25 bg-[#261E0B]/95 text-[#FFE6A3] shadow-black/30' : 'border-[#FEBC2E]/30 bg-white/95 text-[#805400] shadow-black/10')
            }`}>
              {topNotice.type === 'success' ? (
                <Check className="h-4 w-4 flex-shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
              )}
              <span className="min-w-0 flex-1 leading-snug">{topNotice.message}</span>
              <button
                type="button"
                onClick={() => setTopNotice(null)}
                className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full transition-colors ${
                  isDarkMode ? 'hover:bg-white/10' : 'hover:bg-black/5'
                }`}
                aria-label="关闭提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {confirmDialog && (
          <div
            role="dialog" aria-modal="true" aria-label={confirmDialog.title}
            data-switch-guard={confirmDialog.switchGuard || undefined}
            className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center no-drag ${isDarkMode ? 'bg-black/75' : 'bg-black/35'}`}
          >
            <div className="absolute inset-0" onClick={() => setConfirmDialog(null)} />
            <div
              className={`relative z-10 w-full sm:max-w-[360px] rounded-lg sm:rounded-md border p-6 shadow-2xl ${
                isDarkMode ? 'bg-[#18181A] border-white/10' : 'bg-white border-black/5'
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className={`text-[17px] font-semibold tracking-tight ${isDarkMode ? 'text-white' : 'text-black'}`}>
                    {confirmDialog.title}
                  </h3>
                  <p className={`mt-2 whitespace-pre-line break-all text-[13px] leading-relaxed ${isDarkMode ? 'text-white/60' : 'text-black/60'}`}>
                    {confirmDialog.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmDialog(null)}
                  className={`w-7 h-7 rounded-full flex flex-shrink-0 items-center justify-center transition-colors ${
                    isDarkMode ? 'bg-white/5 hover:bg-white/10 text-white/50' : 'bg-black/5 hover:bg-black/10 text-black/50'
                  }`}
                  aria-label="关闭确认框"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  autoFocus={confirmDialog.switchGuard}
                  onClick={() => setConfirmDialog(null)}
                  className={`rounded-md px-4 py-3 text-[13px] font-semibold transition-colors ${
                    isDarkMode ? 'bg-white/5 hover:bg-white/10 text-white/80' : 'bg-black/5 hover:bg-black/10 text-black/75'
                  }`}
                >
                  {confirmDialog.cancelLabel || '取消'}
                </button>
                <button
                  type="button"
                  disabled={!!confirmDialog.switchGuard && armedSwitch !== confirmDialog}
                  onClick={confirmCurrentDialog}
                  className={`rounded-md px-4 py-3 text-[13px] font-semibold transition-colors  ${
                    confirmDialog.danger
                      ? 'bg-[#FF5F57] text-white hover:bg-[#E84E48]'
                      : (isDarkMode ? 'bg-white text-black hover:bg-[#E5E5E7]' : 'bg-black text-white hover:bg-[#1D1D1F]')
                  }`}
                >
                  {confirmDialog.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        )}

        {isHelpOpen && (
          <div
            className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center no-drag ${isDarkMode ? 'bg-black/80' : 'bg-black/40'}`}
          >
            <div className="absolute inset-0" onClick={closeHelp} />
            <div
              className={`w-full sm:max-w-[430px] rounded-lg sm:rounded-md shadow-2xl border relative z-10 flex flex-col m-0 sm:m-4 max-h-[86vh] overflow-hidden ${
                isDarkMode ? 'bg-[#18181A] border-white/10' : 'bg-white border-black/5'
              }`}
            >
              <div className="px-6 pt-6 pb-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className={`text-[18px] font-semibold tracking-tight ${isDarkMode ? 'text-white' : 'text-black'}`}>
                      KManager 使用指南
                    </h3>
                    <p className={`mt-1 text-[12px] leading-relaxed ${isDarkMode ? 'text-white/45' : 'text-black/45'}`}>
                      {isHelpRequired ? '请按顺序读完三部分，再开始使用。' : '常见问题和处理方法。'}
                    </p>
                  </div>
                  {!isHelpRequired && (
                    <button
                      type="button"
                      onClick={closeHelp}
                      className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                        isDarkMode ? 'bg-white/5 hover:bg-white/10 text-white/50' : 'bg-black/5 hover:bg-black/10 text-black/50'
                      }`}
                      aria-label="关闭帮助"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className={`mt-5 grid grid-cols-3 gap-1 rounded-md p-1 ${isDarkMode ? 'bg-white/5' : 'bg-black/[0.04]'}`}>
                  {HELP_TABS.map(tab => {
                    const selected = helpTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        disabled={isHelpRequired}
                        onClick={() => setHelpTab(tab.id)}
                        className={`rounded-md px-2 py-2 text-[12px] font-semibold transition-colors ${
                          selected
                            ? (isDarkMode ? 'bg-white text-black' : 'bg-black text-white')
                            : isHelpRequired
                              ? (isDarkMode ? 'text-white/35' : 'text-black/35')
                              : (isDarkMode ? 'text-white/50 hover:text-white hover:bg-white/5' : 'text-black/50 hover:text-black hover:bg-black/5')
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="overflow-y-auto hide-scrollbar px-6 pb-6">
                {helpTab === 'first' && (
                  <div className={`space-y-4 text-[13px] leading-relaxed ${isDarkMode ? 'text-white/78' : 'text-black/72'}`}>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>保存第一个账号</p>
                      <p className="mt-1">先打开官方战网客户端，登录你要保存的账号。回到 KManager，点击右上角“添加账号”，选择“保存当前状态”，填写备注、战网 ID、分组和区服后保存。</p>
                    </div>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>保存更多账号</p>
                      <p className="mt-1">点击“添加账号”里的“前往登录新号”，选择区服后登录另一个战网账号。登录成功后回到 KManager，再保存当前状态。</p>
                    </div>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>切换账号</p>
                      <p className="mt-1">点“打开”或双击上次使用的账号，会将战网窗口调到前台。战网运行时保留当前登录，未运行时直接启动。手动换过号导致账号不符时，可右键选“重新切换”。换到其他账号前请先结束游戏和更新。若提示战网仍在运行，请右键托盘图标选择“退出”，等待期间无需再点切换。</p>
                    </div>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>管理账号</p>
                      <p className="mt-1">账号右侧的“…”菜单可以编辑信息、更新登录状态、删除记录和移动分组。也可以将账号拖到左侧分组。</p>
                    </div>
                  </div>
                )}

                {helpTab === 'upgrade' && (
                  <div className={`space-y-3 text-[13px] leading-relaxed ${isDarkMode ? 'text-white/78' : 'text-black/72'}`}>
                    <p>1. 从旧版本升级后，已保存的账号会保留，不需要删除重建。</p>
                    <p>2. 没有区服标签的旧账号会显示“待标记区服”，仍会先按旧版方式打开战网，方便你登录上去。</p>
                    <p>3. 登录成功后，请在账号菜单里选择“编辑信息”，补充亚服、美服、欧服或国服。</p>
                    <p>4. 补充区服后，再点一次“更新登录状态”，新版跨区切换逻辑才会更稳定。</p>
                    <p>5. 如果旧账号打开后要求密码或验证，按战网官方流程登录成功后再更新状态即可。</p>
                  </div>
                )}

                {helpTab === 'faq' && (
                  <div className={`space-y-4 text-[13px] leading-relaxed ${isDarkMode ? 'text-white/78' : 'text-black/72'}`}>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>保存或更新后战网被关闭了怎么办？</p>
                      <p className="mt-1">这是采集登录状态需要的步骤。KManager 会在保存或更新结束后，自动重新打开原本已经打开的战网。</p>
                    </div>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>保存后仍然需要验证怎么办？</p>
                      <p className="mt-1">请按战网官方流程完成验证并登录成功，然后回到 KManager 重新保存一次，或在账号菜单里点“更新登录状态”。</p>
                    </div>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>遇到 2400 怎么处理？</p>
                      <p className="mt-1">请手动关闭战网，再重新打开战网并输入密码登录。登录成功后回到 KManager，重新保存或更新该账号登录状态。</p>
                    </div>
                    <div>
                      <p className={`font-semibold ${isDarkMode ? 'text-white' : 'text-black'}`}>旧账号显示“待标记区服”怎么办？</p>
                      <p className="mt-1">这是旧版本账号缺少区服信息。可以先登录此号，登录成功后编辑账号补充区服，并更新登录状态。</p>
                    </div>
                  </div>
                )}
              </div>

              <div className={`border-t px-6 py-4 ${isDarkMode ? 'border-white/10' : 'border-black/5'}`}>
                {isHelpRequired ? (
                  <button
                    type="button"
                    onClick={advanceRequiredHelp}
                    className={`w-full rounded-md px-4 py-3 text-[13px] font-semibold   ${
                      isDarkMode ? 'bg-white text-black hover:bg-[#E5E5E7]' : 'bg-black text-white hover:bg-[#1D1D1F]'
                    }`}
                  >
                    {helpTab === 'faq' ? '开始使用' : '下一步'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={closeHelp}
                    className={`w-full rounded-md px-4 py-3 text-[13px] font-semibold transition-colors ${
                      isDarkMode ? 'bg-white/5 hover:bg-white/10 text-white/80' : 'bg-black/5 hover:bg-black/10 text-black/75'
                    }`}
                  >
                    我知道了
                  </button>
                )}
              </div>
            </div>
          </div>
        )}


      {groupEditor && (
        <div className="group-shade" onKeyDown={e=>{if(e.key==='Escape' && !groupBusy)setGroupEditor(null)}}>
          <form className="win-dialog" role="dialog" aria-modal="true" aria-label="分组名称"
            onSubmit={e=>{e.preventDefault();saveGroup()}}>
            <h2>{groupEditor.group ? '重命名分组' : '新建分组'}</h2>
            <input autoFocus aria-label="分组名称" placeholder="输入分组名称" value={groupEditor.name}
              disabled={groupBusy} onChange={e=>setGroupEditor({...groupEditor,name:e.target.value,error:''})}/>
            {groupEditor.error && <p role="alert">{groupEditor.error}</p>}
            <div><button className="win-button primary" disabled={groupBusy || !groupEditor.name.trim()}>确定</button>
              <button className="win-button" type="button" disabled={groupBusy} onClick={()=>setGroupEditor(null)}>取消</button></div>
          </form>
        </div>
      )}
      {refreshPending && <div role="status" className="progress-note">正在更新登录状态，请稍候…</div>}
      {switchPhase && <div role="status" className="progress-note">{switchPhase}</div>}
      <AccountBrowser groups={orderedGroups} buckets={accountsByGroup} count={accounts.length}
        selected={selected} select={selectGroup} expanded={expandedGroupIds} toggle={toggleGroup}
        query={query} search={setQuery} dark={isDarkMode} theme={toggleTheme}
        auto={autoStart} autoPending={autoPending} setAuto={handleToggleAutoStart}
        github={openRepository} help={()=>openHelp()}
        busy={!!(groupEditor || isModalOpen || isHelpOpen || confirmDialog || refreshPending || switchingAccountId)}
        switching={switchingAccountId} copied={copiedId} add={openModal}
        create={()=>setGroupEditor({name:''})} rename={group=>setGroupEditor({group,name:group.Name})}
        remove={deleteGroup} edit={openEditAccount} forget={requestDeleteAccount}
        reload={account=>setConfirmDialog({
          switchGuard: true, title: '重新切换账号？',
          message: '将重新载入「' + (account.Username || account.Remark) + '」保存的配置。战网会重新启动，可能需要登录。仅在直接打开后账号不符时使用。',
          cancelLabel: '取消', confirmLabel: '确认重新切换',
          onConfirm: () => switchAccount(account.Id, true),
        })}
        update={account=>setConfirmDialog({
          title: '确认更新登录状态',
          message: '将用战网当前登录状态覆盖“' + account.Remark + '”的记录。请确认战网中登录的正是这个账号。',
          confirmLabel: '确认更新', cancelLabel: '取消', onConfirm: () => refreshAccountSession(account.Id),
        })}
        copy={copyToClipboard} launch={switchAccount} move={moveAccountToGroup}/>
        {isModalOpen && (
          <div
            className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center no-drag ${isDarkMode ? 'bg-black/80' : 'bg-black/40'}`}
          >
            <div className="absolute inset-0" onClick={closeModal} />

            <div
              className={`w-full account-dialog sm:max-w-[440px] rounded-lg sm:rounded-md p-6 shadow-2xl border relative z-10 flex flex-col m-0 sm:m-4 max-h-[90vh] overflow-hidden ${
                isDarkMode ? 'bg-[#18181A] border-white/10' : 'bg-white border-black/5'
              }`}
            >
              <div className={`w-12 h-1.5 flex-shrink-0 rounded-full mx-auto mb-6 sm:hidden ${isDarkMode ? 'bg-white/10' : 'bg-black/10'}`} />
              
              <div className="flex justify-between items-center flex-shrink-0 mb-6">
                <h3 className={`text-[18px] font-semibold tracking-tight ${isDarkMode ? 'text-white' : 'text-black'}`}>
                  {modalMode === 'select' ? '选择操作' : modalMode === 'edit' ? '编辑账号' : '录入账号'}
                </h3>
                <button 
                  onClick={closeModal} aria-label="关闭账号窗口"
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                    isDarkMode ? 'bg-white/5 hover:bg-white/10 text-white/50' : 'bg-black/5 hover:bg-black/10 text-black/50'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {modalMode === 'select' ? (
                <div className="flex flex-col gap-3 min-h-0 overflow-y-auto overscroll-contain">
                  <button
                    disabled={loginPending}
                    onClick={() => { setSaveError(null); setModalMode('save'); }}
                    className={`flex items-center gap-4 p-4 rounded-md transition-colors border border-transparent  group text-left ${
                      isDarkMode ? 'bg-white/5 hover:bg-white/10 hover:border-white/10' : 'bg-black/[0.02] hover:bg-black/5 hover:border-black/10'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-md flex flex-shrink-0 items-center justify-center text-emerald-500 border ${
                      isDarkMode ? 'bg-emerald-500/10 border-emerald-500/20' : 'bg-emerald-50 border-emerald-100'
                    }`}>
                      <Sparkles className="w-4 h-4 flex-shrink-0" />
                    </div>
                    <div>
                      <div className={`font-semibold text-[14px] ${isDarkMode ? 'text-white/90' : 'text-black/90'}`}>
                        保存当前状态
                      </div>
                      <div className={`text-[12px] mt-0.5 leading-tight pr-2 ${isDarkMode ? 'text-white/40' : 'text-black/40'}`}>
                        关闭战网后采集当前登录状态并保存。
                      </div>
                    </div>
                  </button>

                  <div
                    className={`p-4 rounded-md transition-colors border border-transparent ${
                      isDarkMode ? 'bg-white/5 hover:bg-white/10 hover:border-white/10' : 'bg-black/[0.02] hover:bg-black/5 hover:border-black/10'
                    }`}
                  >
                    <div className="flex items-center gap-4">
                      <div className={`w-10 h-10 rounded-md flex flex-shrink-0 items-center justify-center border ${
                        isDarkMode ? 'bg-white/5 text-white/80 border-white/10' : 'bg-white text-black/80 border-black/10 shadow-sm'
                      }`}>
                        <PlusCircle className="w-4 h-4 flex-shrink-0" />
                      </div>
                      <div>
                        <div className={`font-semibold text-[14px] ${isDarkMode ? 'text-white/90' : 'text-black/90'}`}>
                          前往登录新号
                        </div>
                        <div className={`text-[12px] mt-0.5 leading-tight pr-2 ${isDarkMode ? 'text-white/40' : 'text-black/40'}`}>
                          清空状态并进入指定区服登录页。
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 mt-4">
                      {ACCOUNT_REGIONS.map(region => {
                        const selected = loginRegion === region.value;
                        return (
                          <button
                            key={region.value}
                            type="button"
                            disabled={loginPending}
                            onClick={() => { setSaveError(null); setLoginRegion(region.value); }}
                            className={`rounded-md border px-3 py-2 text-[12px] font-bold  active:scale-[0.97] ${getAccountRegionBadgeClass(region.value, isDarkMode)} ${
                              selected ? 'ring-2 ring-[#5FE8FF]/35 opacity-100' : 'opacity-70 hover:opacity-100'
                            }`}
                          >
                            {region.label}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      disabled={loginPending || !isAccountRegionTagged(loginRegion)}
                      onClick={loginNewAccount}
                      className={`mt-3 w-full py-3 rounded-md font-semibold text-[13px]   ${
                        isAccountRegionTagged(loginRegion)
                          ? (isDarkMode ? 'bg-white text-black hover:bg-[#E5E5E7]' : 'bg-black text-white hover:bg-[#1D1D1F]')
                          : (isDarkMode ? 'bg-white/10 text-white/45 hover:bg-white/15' : 'bg-black/5 text-black/45 hover:bg-black/10')
                      }`}
                    >
                      {loginPending ? '正在打开…' : isAccountRegionTagged(loginRegion) ? `打开${getAccountRegionLabel(loginRegion)}登录页` : '选择区服后打开登录页'}
                    </button>
                    {saveError && <p role="alert" className="mt-2 text-sm text-red-500">{saveError}</p>}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
                  <div className="account-fields">
                    <div className="picture-field">
                      {accountAvatarDataUrl
                        ? <img src={accountAvatarDataUrl} alt="账号头像" className="portrait"/>
                        : <span className="portrait"><UserRound size={22}/></span>}
                      <button type="button" className="win-button" onClick={chooseAvatar}><ImagePlus size={15}/>选择头像</button>
                      {accountAvatarDataUrl && <button type="button" className="win-button" onClick={clearAvatar}>移除</button>}
                      <input ref={avatarInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handleAvatarFileChange} hidden/>
                    </div>
                    <label>账号备注
                      <input autoFocus value={remark} onChange={e=>setRemark(e.target.value)} placeholder="例如: 国服大骑士"/>
                    </label>
                    <label>战网 ID（选填）
                      <input value={battleTag} onChange={e=>setBattleTag(e.target.value)} placeholder="例如: Player#1234"/>
                    </label>
                    <label>所属分组
                      <select value={saveGroupId} onChange={e=>setSaveGroupId(e.target.value)}>
                        {orderedGroups.map(group=><option key={group.Id} value={group.Id}>{group.Name}</option>)}
                      </select>
                    </label>
                    <label>区服
                      <select value={accountRegion} onChange={e=>setAccountRegion(normalizeAccountRegion(e.target.value))}>
                        {!isAccountRegionTagged(accountRegion) && <option value="">请选择区服</option>}
                        {ACCOUNT_REGIONS.map(region=><option key={region.value} value={region.value}>{region.label}</option>)}
                      </select>
                    </label>
                  </div>
                    {saveError && (
                      <div
                        className="text-[12px] text-[#FF3B30] flex flex-shrink-0 items-center gap-1.5 overflow-hidden font-medium bg-[#FF3B30]/10 border border-[#FF3B30]/20 p-3 rounded-md"
                      >
                        <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                        <span>{saveError}</span>
                      </div>
                    )}

                  <div className="form-buttons">
                    <button
                      disabled={saveLoading}
                      onClick={() => {
                        if (modalMode === 'edit') {
                          closeModal();
                        } else {
                          setModalMode('select');
                        }
                      }}
                      className={`px-4 py-3.5 rounded-md font-semibold text-[13px] transition-colors  w-[30%] border ${
                        isDarkMode ? 'bg-white/5 hover:bg-white/10 text-white/80 border-white/5' : 'bg-black/5 hover:bg-black/10 text-black/80 border-transparent hover:border-black/5'
                      }`}
                      type="button"
                    >
                      {modalMode === 'edit' ? '取消' : '返回'}
                    </button>
                    <button
                      onClick={submitAccountForm}
                      disabled={saveLoading || avatarPending}
                      className={`flex-1 px-4 py-3.5 rounded-md font-semibold text-[13px]   flex items-center justify-center gap-2 ${
                        isDarkMode ? 'bg-white hover:bg-[#E5E5E7] text-black shadow-lg shadow-white/20' : 'bg-black hover:bg-[#1D1D1F] text-white shadow-lg shadow-black/20'
                      }`}
                      type="submit"
                    >
                      {saveLoading ? (
                        <>
                          <Loader2 className={`w-4 h-4 animate-spin ${isDarkMode ? 'text-black/60' : 'text-white/60'}`} />
                          <span>处理中...</span>
                        </>
                      ) : (
                        modalMode === 'edit' ? '保存修改' : '确定保存'
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
    </div>
  );
}
