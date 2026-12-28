/* ArtHub 离线版 v2.0：真无边框沉浸设计 + 经典居中分栏设置 + 方向 X 本地文件夹资源库 */
(() => {
  'use strict';

  const isDesktop = !!(window.chrome && window.chrome.webview);
  const root = document.documentElement;

  // 跳转至过渡资源目录页（无 &id=）时，避免工作区左侧栏与加载遮罩短暂闪现
  try {
    const bootParams = new URLSearchParams(location.search);
    if (bootParams.get('game') === 'pack-viewer' && !bootParams.get('id')) {
      root.classList.add('pack-catalog-boot');
      window.addEventListener('load', () => window.setTimeout(() => root.classList.remove('pack-catalog-boot'), 500), { once: true });
    }
  } catch {}

  const STORAGE_DISPLAY = 'arthub.offline.display.v1';
  const STORAGE_LIBS = 'arthub.offline.userLibs.v2';
  const STORAGE_INTER_OVERRIDES = 'arthub.offline.interOverrides.v1';
  const STORAGE_HOME_VIEW = 'arthub.offline.homeView.v1';
  const STORAGE_HOME_ORDER = 'arthub.offline.homeOrder.v1';
  const STORAGE_HOME_SORT = 'arthub.offline.homeSort.v1';

  let homeEditMode = false;
  let draggingLibId = null;
  let suppressLibClick = false;
  const homeSelected = new Set();
  let homeRenderedLibs = [];

  const DEFAULT_DISPLAY = {
    offlineDisplayMode: 'windowed-borderless',
    offlineWindowSize: '1280x800',
    offlineAlwaysOnTop: false,
  };

  const ACCENT_PRESETS = ['#d17b49', '#4a8fe7', '#35a989', '#d65b7c', '#7c6ae6', '#d69e36'];

  const ENGINE_OPTIONS = [
    { value: 'auto', label: '自动识别（推荐）', desc: '按目录特征自动匹配 Spine / Live2D 引擎' },
    { value: 'spine-standard', label: '通用 Spine 浏览', desc: '适用于常规 Spine 3.8 ~ 4.2 立绘与动画' },
    { value: 'live2d-standard', label: '通用 Live2D 浏览', desc: '适用于 Cubism 4 模型与动作预览' },
    { value: 'spine-multistage', label: '互动模式 1', desc: '支持点按、长按与拖动热区的多阶段互动' },
    { value: 'live2d-interactive', label: '互动模式 2', desc: '支持触摸热点、双形态切换与语音' },
    { value: 'scene-interactive', label: '互动模式 3', desc: '支持互动场景与小游戏演出' },
  ];

  const INTERACTIVE_ENTRIES = [
    {
      engine: 'spine-multistage',
      title: '互动入口 1',
      desc: '支持点按、长按与拖动热区的多阶段手势互动',
      icon: 'sparkles',
      accent: '#d65b7c',
    },
    {
      engine: 'live2d-interactive',
      title: '互动入口 2',
      desc: '支持 Live2D 触摸热区、双形态切换与语音',
      icon: 'layers',
      accent: '#4a8fe7',
    },
    {
      engine: 'scene-interactive',
      title: '互动入口 3',
      desc: '支持剧情演出、互动场景与内置小游戏玩法',
      icon: 'cube',
      accent: '#7c6ae6',
    },
  ];

  const LIB_ICONS = {
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/></svg>',
    layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/></svg>',
    sparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="M19 3v3m-1.5-1.5h3M5 17v3m-1.5-1.5h3"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".7" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".7" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".7" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".7" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-5-4.5-8.6-10-8.6Z"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.8-4.8a1.4 1.4 0 0 0-2 0L6 18.5"/></svg>',
    cube: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 2.5 8.5 4.8v9.4L12 21.5l-8.5-4.8V7.3L12 2.5Z"/><path d="M12 12.1 20.5 7.3M12 12.1 3.5 7.3M12 12.1v9.4"/></svg>',
  };

  const UI_ICONS = {
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    folderOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3V7Z"/><path d="M3 10h18l-1.5 8.2a2 2 0 0 1-2 1.8H6.5a2 2 0 0 1-2-1.8L3 10Z"/></svg>',
    zip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7l-5-5Z"/><path d="M14 2v5h5M10 12h4M10 16h4"/></svg>',
    guide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.8c0 1.8-2.4 2.1-2.4 3.6"/><circle cx="12" cy="17.2" r=".7" fill="currentColor"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/></svg>',
    power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v9"/><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
    monitor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-4-4 4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    minimize: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    maximize: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
    restore: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="8" width="11" height="11" rx="1.8"/><path d="M8 8V6.2A1.8 1.8 0 0 1 9.8 4.4h8A1.8 1.8 0 0 1 19.6 6.2v8a1.8 1.8 0 0 1-1.8 1.8H16"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m-4 4 4-4 4 4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    viewList: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
    viewCompact: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="17" y="3" width="4" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/><rect x="17" y="10" width="4" height="5" rx="1"/><rect x="3" y="17" width="5" height="4" rx="1"/><rect x="10" y="17" width="5" height="4" rx="1"/><rect x="17" y="17" width="4" height="4" rx="1"/></svg>',
    viewLarge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="8" rx="1.6"/><rect x="13" y="3" width="8" height="8" rx="1.6"/><rect x="3" y="13" width="8" height="8" rx="1.6"/><rect x="13" y="13" width="8" height="8" rx="1.6"/></svg>',
  };

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $all = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  function safeParse(raw, fallback) {
    try {
      const v = raw ? JSON.parse(raw) : null;
      return v == null ? fallback : v;
    } catch {
      return fallback;
    }
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k === 'class') node.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (v === true) node.setAttribute(k, '');
      else node.setAttribute(k, String(v));
    }
    for (const c of children) {
      if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }

  /* ---------- 桌面壳双向消息桥 ---------- */
  const pendingRequests = new Map();
  const exportReceipts = new Map();
  if (isDesktop) window.arthubTrackExport = (url, done) => {
    const timeout = setTimeout(() => exportReceipts.delete(url), 180000);
    exportReceipts.set(url, msg => {
      clearTimeout(timeout);
      exportReceipts.delete(url);
      done(msg.path, async () => {
        const answer = await requestNative('revealexport', {id:msg.id}, 5000);
        if (!answer?.ok) throw new Error('文件已移动或无法打开');
      });
    });
  };
  let reqSeq = 1;
  const shellState = { maximized: false, displayMode: 'windowed-borderless', alwaysOnTop: false, lan: false, port: 3212 };

  function postWin(cmd, payload = {}) {
    if (!isDesktop) return;
    try {
      window.chrome.webview.postMessage(JSON.stringify(Object.assign({ cmd, type: cmd }, payload)));
    } catch {
      /* ignore */
    }
  }

  function requestNative(cmd, payload = {}, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      if (!isDesktop) {
        reject(new Error('仅桌面客户端支持此操作'));
        return;
      }
      const reqId = 'r' + (reqSeq++) + '_' + Date.now();
      const timer = window.setTimeout(() => {
        pendingRequests.delete(reqId);
        reject(new Error('操作超时'));
      }, timeoutMs);
      pendingRequests.set(reqId, { resolve, reject, timer });
      postWin(cmd, Object.assign({ reqId }, payload));
    });
  }

  // 内嵌页面（本地资源库 iframe）不能直接收到 WebView2 的宿主回包——回包只进顶层文档。
  // 这里代它调用 mountuserfolder，把文件清单转回去，用于零点击自动匹配语音。
  window.addEventListener('message', async event => {
    const data = event.data;
    if (!data || data.type !== 'arthub:mountUserFolder' || typeof data.path !== 'string') return;
    const reply = payload => {
      try { event.source && event.source.postMessage(Object.assign({ type: 'arthub:mountUserFolder:reply', reqId: data.reqId }, payload), '*'); } catch {}
    };
    try {
      const res = await requestNative('mountuserfolder', { path: data.path }, 20000);
      reply({
        ok: !!res.ok,
        host: res.host || '',
        files: Array.isArray(res.files) ? res.files : [],
        error: res.error || '',
      });
    } catch (error) {
      reply({ ok: false, host: '', files: [], error: String((error && error.message) || error) });
    }
  });

  function loadDisplayPrefs() {
    return Object.assign({}, DEFAULT_DISPLAY, safeParse(localStorage.getItem(STORAGE_DISPLAY), {}));
  }

  function saveDisplayPrefs(prefs) {
    try {
      localStorage.setItem(STORAGE_DISPLAY, JSON.stringify(prefs));
    } catch {}
  }

  function syncDisplayPrefsToNative(prefs, applyWindowSize = false) {
    if (!isDesktop) return;
    postWin('setDisplayMode', { mode: prefs.offlineDisplayMode });
    if (applyWindowSize && prefs.offlineDisplayMode !== 'fullscreen' && prefs.offlineWindowSize) {
      const [w, h] = String(prefs.offlineWindowSize).split('x').map(n => parseInt(n, 10));
      if (w >= 640 && h >= 480) postWin('setWindowSize', { width: w, height: h });
    }
    postWin('setAlwaysOnTop', { value: !!prefs.offlineAlwaysOnTop });
  }

  function bindDragSurface(target) {
    if (!isDesktop || !target || target.dataset.dragBound === '1') return;
    target.dataset.dragBound = '1';
    const isInteractive = n => !!(n && n.closest && n.closest('.lib-card, a, button, input, select, textarea, label, dialog, [role="button"]'));
    target.addEventListener('mousedown', e => {
      if (e.button !== 0 || isInteractive(e.target)) return;
      e.preventDefault();
      postWin('drag');
    });
    target.addEventListener('dblclick', e => {
      if (isInteractive(e.target)) return;
      e.preventDefault();
      postWin('maximize');
    });
  }

  function initDesktopBridge() {
    if (!isDesktop) return;
    root.classList.add('desktop-shell');

    // 顶部 16px 隐形拖拽热区 + 首页整个空白区域均可拖动窗口
    if (!document.getElementById('desktop-drag-zone')) {
      const strip = el('div', { id: 'desktop-drag-zone', 'aria-hidden': 'true' });
      bindDragSurface(strip);
      document.body.appendChild(strip);
    }
    bindDragSurface(document.getElementById('home'));

    // 启动时以桌面宿主保存的 window-state.json（含上次最大化/全屏/位置）为真源，
    // 不再用可能过期的 localStorage 显示模式覆写宿主状态，只主动拉取一次当前宿主状态同步到设置项。
    if (!sessionStorage.getItem('arthub.shell.synced')) {
      sessionStorage.setItem('arthub.shell.synced', '1');
      postWin('getState');
    }

    window.chrome.webview.addEventListener('message', ev => {
      const raw = typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data || {});
      const msg = safeParse(raw, null);
      if (!msg) return;
      if (msg.event === 'mediaSaved') {
        exportReceipts.get(msg.url)?.(msg);
        return;
      }

      if (msg.reqId && pendingRequests.has(msg.reqId)) {
        const p = pendingRequests.get(msg.reqId);
        pendingRequests.delete(msg.reqId);
        window.clearTimeout(p.timer);
        p.resolve(msg);
        return;
      }

      if (typeof msg.maximized === 'boolean') shellState.maximized = msg.maximized;
      if (typeof msg.displayMode === 'string') shellState.displayMode = msg.displayMode;
      if (typeof msg.alwaysOnTop === 'boolean') shellState.alwaysOnTop = msg.alwaysOnTop;
      if (typeof msg.lan === 'boolean') shellState.lan = msg.lan;
      if (typeof msg.port === 'number') shellState.port = msg.port;

      root.classList.toggle('is-fullscreen', shellState.displayMode === 'fullscreen');
      root.classList.toggle('is-native-frame', shellState.displayMode === 'windowed-native');
      const maxBtn = document.getElementById('offline-win-max-btn');
      if (maxBtn) maxBtn.textContent = shellState.maximized ? '还原窗口' : '最大化窗口';
      const topMaxBtns = document.querySelectorAll('#offline-top-max-btn, .otc-max-btn');
      topMaxBtns.forEach((topMaxBtn) => {
        topMaxBtn.innerHTML = shellState.maximized ? UI_ICONS.restore : UI_ICONS.maximize;
        topMaxBtn.title = shellState.maximized ? '还原窗口' : '最大化窗口';
        topMaxBtn.setAttribute('aria-label', topMaxBtn.title);
      });
      const lanBtn = document.getElementById('offline-win-lan-btn');
      if (lanBtn) lanBtn.hidden = !shellState.lan;
    });

    postWin('getState');
  }

  /* ---------- 方向 X：纯净动态本地资源库（对接 /__packs） ---------- */
  let cachedPacks = [];

  async function fetchServerPacks() {
    try {
      const res = await fetch('/__packs', { cache: 'no-store' });
      if (!res.ok) return cachedPacks;
      const data = await res.json();
      if (data && Array.isArray(data.packs)) cachedPacks = data.packs;
    } catch {}
    return cachedPacks;
  }

  /* ---------- 本地资源库容器（首页创建的空资源库） ---------- */
  // 首页「创建本地资源库」只创建一个空容器，不导入任何文件；
  // 进入目录页后点「导入资源」直接选择文件夹，再把资源包装进这个容器。
  const libsApi = window.ArtHubLibraries;
  const LOCAL_LIBS_KEY = 'arthub.localLibs.v1';

  function loadLocalLibs() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_LIBS_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  function saveLocalLibs(list) {
    try { localStorage.setItem(LOCAL_LIBS_KEY, JSON.stringify(Array.isArray(list) ? list : [])); } catch {}
  }

  // 一个真实资源包只能归属一个本地资源库；如果历史数据里同一个包被绑定到多个库
  // （常见原因：新建空库后又导入了之前同一个文件夹），保留最新创建的那个库，避免首页出现多张相同卡。
  function dedupeBoundLocalLibs(list) {
    const owner = new Map();
    const keep = [];
    (Array.isArray(list) ? list : []).forEach(lib => {
      if (!lib) return;
      const memberId = lib.memberPackId ? String(lib.memberPackId) : '';
      if (!memberId) { keep.push(lib); return; }
      const prev = owner.get(memberId);
      if (!prev) { owner.set(memberId, lib); keep.push(lib); return; }
      const prevTime = Number(prev.createdAt || 0);
      const currentTime = Number(lib.createdAt || 0);
      if (currentTime >= prevTime) {
        const index = keep.indexOf(prev);
        if (index >= 0) keep.splice(index, 1, lib);
        else keep.push(lib);
        owner.set(memberId, lib);
      }
    });
    return keep;
  }

  function newLocalLibId() {
    return 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function folderBaseName(folderPath) {
    const text = String(folderPath || '').replace(/[\\/]+$/, '');
    return text.split(/[\\/]/).filter(Boolean).pop() || '资源包';
  }

  async function pickFolderPath(cmd = 'pickFolder') {
    const res = await requestNative(cmd, {}, 180000);
    if (!res) throw new Error('系统选择器没有返回结果');
    if (res.canceled) return '';
    if (res.ok === false && res.error) throw new Error(String(res.error));
    const data = res && res.data;
    const picked = String(res.path || res.folderPath || res.selectedPath || res.value
      || (data && (data.path || data.folderPath || data.selectedPath)) || '');
    if (!picked && res.error) throw new Error(String(res.error));
    return picked;
  }

  function chooseMobileImportMode() {
    return new Promise((resolve) => {
      const overlay = el('div', {
        id: 'arthub-mobile-import-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': '选择导入方式',
        style: 'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.62);backdrop-filter:blur(6px);'
      });
      const card = el('div', {
        style: 'width:min(360px,92vw);padding:20px;border-radius:16px;background:var(--ui-panel);border:1px solid var(--ui-edge);box-shadow:var(--ui-shadow-lg);color:var(--ui-ink);display:flex;flex-direction:column;gap:12px;max-height:calc(100dvh - 32px);overflow-y:auto;box-sizing:border-box;'
      });
      const onKey = e => {
        if (e.key === 'Escape') {e.preventDefault();e.stopPropagation();done('');}
      };
      document.addEventListener('keydown',onKey,true);
      const done = (val) => {
        document.removeEventListener('keydown',onKey,true);
        try { overlay.remove(); } catch {}
        resolve(val);
      };
      card.appendChild(el('div', { text: '导入资源到 ArtHub', style: 'font-size:16px;font-weight:700;' }));
      card.appendChild(el('div', {
        text: '建议直接导入 ZIP，无需解压。资源会复制到本机应用目录。',
        style: 'font-size:12px;line-height:1.5;color:var(--ui-muted);'
      }));
      const zipBtn = el('button', {
        type: 'button',
        text: '导入 ZIP 压缩包（推荐）',
        style: 'width:100%;padding:12px 14px;border-radius:10px;border:none;background:var(--ui-accent);color:var(--ui-accent-ink);font-size:14px;font-weight:700;cursor:pointer;'
      });
      zipBtn.addEventListener('click', () => done('pickZip'));
      const folderBtn = el('button', {
        type: 'button',
        text: '选择文件夹导入',
        style: 'width:100%;padding:12px 14px;border-radius:10px;border:1px solid var(--ui-edge);background:var(--ui-field);color:var(--ui-ink);font-size:14px;font-weight:600;cursor:pointer;'
      });
      folderBtn.addEventListener('click', () => done('pickFolder'));
      card.appendChild(zipBtn);
      card.appendChild(folderBtn);
      card.appendChild(el('div', {
        text: '选择文件夹时，请选资源所在的子目录，避开 Download 根目录与 Android/data。',
        style: 'font-size:11px;line-height:1.45;color:var(--ui-muted);'
      }));
      const cancelBtn = el('button', {
        type: 'button',
        text: '取消',
        style: 'width:100%;padding:9px 12px;border-radius:10px;border:none;background:transparent;color:var(--ui-muted);font-size:13px;cursor:pointer;'
      });
      cancelBtn.addEventListener('click', () => done(''));
      card.appendChild(cancelBtn);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) done(''); });
      overlay.appendChild(card);
      (document.body || document.documentElement).appendChild(overlay);
    });
  }

  async function addPackFromPath(folderPath, meta = {}) {
    const path = String(folderPath || '').trim();
    if (!path) throw new Error('没有选择文件夹');
    const res = await fetch('/__packs/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path,
        name: meta.name || folderBaseName(path),
        engine: meta.engine || 'auto',
        icon: meta.icon || '',
        accent: meta.accent || '',
        customIcon: meta.customIcon || ''
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data.pack;
  }

  // 首页/目录页共用的资源库列表：本地空容器 + 已绑定真实资源包的容器 + 兼容旧的裸资源包
  function buildHomeLibraryList(realPacks) {
    const allLocals = loadLocalLibs();
    const locals = dedupeBoundLocalLibs(allLocals);
    if (locals.length !== allLocals.length) saveLocalLibs(locals);
    const byId = new Map((realPacks || []).map(p => [String(p.id), p]));
    const boundIds = new Set();
    const result = [];
    locals.forEach(lib => {
      if (lib.memberPackId && byId.has(String(lib.memberPackId))) {
        const pack = byId.get(String(lib.memberPackId));
        boundIds.add(String(lib.memberPackId));
        result.push({
          ...pack,
          id: pack.id,
          _localId: lib.localId,
          createdAt: lib.createdAt || pack.createdAt,
          _pending: false,
          name: lib.name || pack.name,
          icon: lib.icon || pack.icon,
          accent: lib.accent || pack.accent,
          customIcon: lib.customIcon || pack.customIcon || ''
        });
      } else if (!lib.memberPackId) {
        result.push({
          id: lib.localId,
          _localId: lib.localId,
          _pending: true,
          createdAt: lib.createdAt,
          name: lib.name || '本地资源库',
          icon: lib.icon || '',
          accent: lib.accent || '',
          customIcon: lib.customIcon || '',
          engine: 'auto',
          detectedEngine: 'auto',
          modelCount: 0,
          fileCount: 0,
          thumbCount: 0,
          source: 'user'
        });
      }
    });
    (realPacks || []).forEach(pack => {
      if (boundIds.has(String(pack.id)) || libsApi.owner(pack.id) !== pack.id) return;
      result.push({ ...pack, _pending: false });
    });
    return result;
  }

  function shortFolderPath(fullPath) {
    const parts = String(fullPath || '').split(/[\\/]+/).filter(Boolean);
    if (parts.length <= 2) return parts.join(' / ');
    return '… / ' + parts.slice(-2).join(' / ');
  }

  function libTagText(pack) {
    const count = Number(pack.modelCount || 0);
    return count > 0 ? `${count} 套模型` : '空目录';
  }

  function engineSubtitle(pack) {
    const eng = pack.engine || pack.detectedEngine || 'auto';
    if (eng === 'spine-multistage') return '互动模式 1';
    if (eng === 'live2d-interactive') return '互动模式 2';
    if (eng === 'scene-interactive') return '互动模式 3';
    if (eng === 'live2d-standard') return 'Live2D 动态立绘';
    if (eng === 'spine-standard') return 'Spine 动态立绘';
    return '动态立绘资源库';
  }

  function consumeLocalFilesToStage(files) {
    window.__arthubPendingLocalFiles = Array.from(files || []);
    const entry = document.getElementById('local-entry');
    if (entry) entry.click();
    const iframe = $('#frame-host iframe');
    if (iframe && iframe.contentWindow && typeof iframe.contentWindow.__arthubConsumePendingFiles === 'function') {
      try { iframe.contentWindow.__arthubConsumePendingFiles(); } catch {}
    }
  }

  function loadInterOverrides() {
    return safeParse(localStorage.getItem(STORAGE_INTER_OVERRIDES), {}) || {};
  }

  function saveInterOverrides(map) {
    try {
      localStorage.setItem(STORAGE_INTER_OVERRIDES, JSON.stringify(map || {}));
    } catch {}
  }

  function getMergedInterEntry(entry) {
    const ov = loadInterOverrides()[entry.engine] || {};
    return Object.assign({}, entry, ov);
  }

  function openUserLibrary(pack) {
    if (!pack || !pack.id) return;
    // 目录加载后由查看器决定是否按用户偏好播放第一项。
    window.location.href = `./?game=pack-viewer&pack=${encodeURIComponent(pack.id)}`;
  }

  /* ---------- 工作区右下角：设置旁增加退出按钮 ---------- */
  function enhanceWorkspaceTools() {
    const tools = document.getElementById('site-tools');
    if (!tools) return;
    const support = document.getElementById('support-link');
    if (support) support.remove();
    const gh = document.getElementById('github-link');
    if (gh) gh.remove();

    if (isMobileRuntime()) {
      tools.hidden = true;
      return;
    }
    if (isDesktop && !document.getElementById('workspace-exit-btn')) {
      const exitBtn = el('button', {
        id: 'workspace-exit-btn',
        type: 'button',
        class: 'workspace-exit-btn',
        title: '退出 ArtHub',
        'aria-label': '退出 ArtHub',
        html: UI_ICONS.power + '<small>退出</small>',
      });
      exitBtn.addEventListener('click', () => postWin('close'));
      tools.appendChild(exitBtn);
    }
    if (document.getElementById('workspace-exit-btn')) {
      document.documentElement.classList.add('has-desktop-exit');
      try { document.querySelector('#workspace iframe')?.contentDocument?.documentElement?.classList?.add('has-desktop-exit'); } catch {}
    }
  }

  /* ---------- 经典桌面 App 居中分栏设置弹窗 ---------- */
  function buildDisplayPane() {
    const fs = el('fieldset', { id: 'offline-display', class: 'settings-group' });
    fs.appendChild(el('legend', { text: '显示与窗口' }));
    const prefs = loadDisplayPrefs();

    const modeLabel = el('label', {}, [el('span', { text: '窗口模式' })]);
    const modeSelect = el('select', { name: 'offlineDisplayMode' }, [
      el('option', { value: 'windowed-borderless', text: '无边框窗口（沉浸）' }),
      el('option', { value: 'fullscreen', text: '无边框全屏' }),
      el('option', { value: 'windowed-native', text: '窗口化（系统标题栏）' }),
    ]);
    modeSelect.value = prefs.offlineDisplayMode;
    modeSelect.addEventListener('change', () => {
      const next = loadDisplayPrefs();
      next.offlineDisplayMode = modeSelect.value;
      saveDisplayPrefs(next);
      syncDisplayPrefsToNative(next);
    });
    modeLabel.appendChild(modeSelect);
    fs.appendChild(modeLabel);

    const sizeLabel = el('label', {}, [el('span', { text: '窗口分辨率预设' })]);
    const sizeSelect = el('select', { name: 'offlineWindowSize' }, [
      el('option', { value: '1280x800', text: '1280 × 800（默认）' }),
      el('option', { value: '1440x900', text: '1440 × 900' }),
      el('option', { value: '1600x900', text: '1600 × 900' }),
      el('option', { value: '1920x1080', text: '1920 × 1080' }),
    ]);
    sizeSelect.value = prefs.offlineWindowSize;
    sizeSelect.addEventListener('change', () => {
      const next = loadDisplayPrefs();
      next.offlineWindowSize = sizeSelect.value;
      saveDisplayPrefs(next);
      syncDisplayPrefsToNative(next, true);
    });
    sizeLabel.appendChild(sizeSelect);
    fs.appendChild(sizeLabel);

    const topLabel = el('label', { class: 'setting-toggle' }, [
      el('span', { text: '窗口始终置顶' }),
    ]);
    const topInput = el('input', { type: 'checkbox', name: 'offlineAlwaysOnTop' });
    topInput.checked = !!prefs.offlineAlwaysOnTop;
    topInput.addEventListener('change', () => {
      const next = loadDisplayPrefs();
      next.offlineAlwaysOnTop = topInput.checked;
      saveDisplayPrefs(next);
      syncDisplayPrefsToNative(next);
    });
    topLabel.appendChild(topInput);
    fs.appendChild(topLabel);

    if (isDesktop) {
      const quickRow = el('div', { class: 'win-action-grid' });
      const minBtn = el('button', { type: 'button', class: 'win-action-btn', text: '最小化窗口' });
      minBtn.addEventListener('click', () => postWin('minimize'));
      const maxBtn = el('button', { id: 'offline-win-max-btn', type: 'button', class: 'win-action-btn', text: shellState.maximized ? '还原窗口' : '最大化窗口' });
      maxBtn.addEventListener('click', () => postWin('maximize'));
      const lanBtn = el('button', { id: 'offline-win-lan-btn', type: 'button', class: 'win-action-btn', text: '手机局域网地址', hidden: !shellState.lan });
      lanBtn.addEventListener('click', () => postWin('lan'));
      const closeBtn = el('button', { type: 'button', class: 'win-action-btn win-action-danger', text: '退出程序' });
      closeBtn.addEventListener('click', () => postWin('close'));
      quickRow.append(minBtn, maxBtn, lanBtn, closeBtn);
      fs.appendChild(quickRow);
    } else {
      fs.appendChild(el('p', { class: 'settings-hint', text: '当前为浏览器访问模式，窗口尺寸与全屏选项仅在桌面客户端中生效。' }));
    }

    return fs;
  }

  /* ---------- 手机端存储占用统计 / 清理 ---------- */
  function isMobileRuntime() {
    try {
      return !!(window.__arthubMobilePacks || (window.__arthubMobileShell && window.__arthubMobileShell.isNative));
    } catch {
      return false;
    }
  }

  function formatBytesValue(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
    if (value >= 1024) return Math.round(value / 1024) + ' KB';
    return Math.max(0, Math.round(value)) + ' B';
  }

  async function refreshMobileStorageStats() {
    const hint = document.getElementById('offline-storage-hint');
    const status = document.getElementById('offline-storage-status');
    if (!hint) return;
    try {
      const res = await fetch('/__packs/storage/stats', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      const parts = [
        `导入占用 ${formatBytesValue(data.totalBytes)}`,
        `${data.importCount || 0} 个导入目录`
      ];
      if (data.orphanBytes > 0) parts.push(`其中未引用 ${formatBytesValue(data.orphanBytes)}`);
      hint.textContent = parts.join(' · ');
      if (status) {
        status.textContent = data.zipBytes > 0
          ? `另外发现已解压但仍保留的旧 ZIP：${data.zipCount || 0} 个（${formatBytesValue(data.zipBytes)}），可点「清理未使用文件」释放。`
          : '';
      }
    } catch (err) {
      hint.textContent = '暂时无法读取存储占用：' + ((err && err.message) || err);
    }
  }

  async function cleanupMobileStorage() {
    const status = document.getElementById('offline-storage-status');
    if (status) status.textContent = '正在清理…';
    try {
      const res = await fetch('/__packs/storage/cleanup', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      if (status) {
        status.textContent = `已清理 ${formatBytesValue(data.freedBytes)}（未引用目录 ${data.removedOrphans || 0} 个，旧 ZIP ${data.removedZips || 0} 个）`;
      }
      await refreshMobileStorageStats();
    } catch (err) {
      if (status) status.textContent = '清理失败：' + ((err && err.message) || err);
    }
  }

  const AUTO_UPDATE_KEY = 'arthub.autoCheckUpdate';

  function getAndroidUpdaterPlugin() {
    try {
      return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ArthubUpdater) || null;
    } catch {
      return null;
    }
  }

  async function updaterFetchJson(path, method, payload) {
    const opts = { method: method || 'GET', cache: 'no-store' };
    if (payload !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(payload);
    }
    const resp = await fetch(path, opts);
    let data = null;
    try { data = await resp.json(); } catch {}
    if (!resp.ok || (data && data.ok === false)) {
      throw new Error((data && (data.error || data.message)) || ('HTTP ' + resp.status));
    }
    return data || {};
  }

  const updaterApi = {
    async getInfo() {
      const plugin = getAndroidUpdaterPlugin();
      if (plugin && typeof plugin.getInfo === 'function') return plugin.getInfo();
      return updaterFetchJson('/__update/info', 'GET');
    },
    async checkUpdate(manifestUrl) {
      const plugin = getAndroidUpdaterPlugin();
      const body = manifestUrl ? { manifestUrl } : {};
      if (plugin && typeof plugin.checkUpdate === 'function') return plugin.checkUpdate(body);
      return updaterFetchJson('/__update/check', 'POST', body);
    },
    async applyWebUpdate(payload) {
      const plugin = getAndroidUpdaterPlugin();
      if (plugin && typeof plugin.applyWebUpdate === 'function') return plugin.applyWebUpdate(payload);
      return updaterFetchJson('/__update/apply-web', 'POST', payload);
    },
    async applyNativeUpdate(payload) {
      const plugin = getAndroidUpdaterPlugin();
      if (plugin && typeof plugin.installApk === 'function') return plugin.installApk(payload);
      return updaterFetchJson('/__update/apply-native', 'POST', payload);
    },
    async rollbackWebUpdate() {
      const plugin = getAndroidUpdaterPlugin();
      if (plugin && typeof plugin.rollbackWebUpdate === 'function') return plugin.rollbackWebUpdate();
      return updaterFetchJson('/__update/rollback', 'POST', {});
    },
  };

  function showUpdaterBanner(text) {
    try {
      const existing = document.getElementById('arthub-update-banner');
      if (existing) existing.remove();
      const banner = el('div', { id: 'arthub-update-banner', role: 'status' }, [
        el('span', { text }),
        el('button', { type: 'button', text: '去更新' }),
        el('button', { type: 'button', text: '×', 'aria-label': '关闭提示' }),
      ]);
      Object.assign(banner.style, {
        position: 'fixed',
        right: '16px',
        bottom: '16px',
        zIndex: '99999',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '10px 14px',
        borderRadius: '10px',
        background: 'rgba(22, 24, 30, 0.92)',
        border: '1px solid rgba(242, 166, 99, 0.35)',
        color: '#f4f4f6',
        fontSize: '0.84rem',
        boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
        backdropFilter: 'blur(12px)',
      });
      const btns = banner.querySelectorAll('button');
      if (btns[0]) {
        Object.assign(btns[0].style, {
          padding: '4px 10px',
          borderRadius: '6px',
          border: 'none',
          background: 'var(--accent, #f2a663)',
          color: '#161412',
          fontWeight: '600',
          cursor: 'pointer',
          fontSize: '0.8rem',
        });
        btns[0].addEventListener('click', () => {
          banner.remove();
          const settingsBtn = document.querySelector('[data-action="settings"], #btn-settings, .offline-settings-btn');
          if (settingsBtn) settingsBtn.click();
          setTimeout(() => {
            const updateTab = document.querySelector('#settings .settings-nav-item[data-tab="update"]');
            if (updateTab) updateTab.click();
          }, 60);
        });
      }
      if (btns[1]) {
        Object.assign(btns[1].style, {
          border: 'none',
          background: 'transparent',
          color: '#a1a1aa',
          cursor: 'pointer',
          fontSize: '1rem',
          lineHeight: '1',
        });
        btns[1].addEventListener('click', () => banner.remove());
      }
      document.body.appendChild(banner);
    } catch {}
  }

  function maybeAutoCheckUpdate() {
    try {
      if (localStorage.getItem(AUTO_UPDATE_KEY) !== '1') return;
      if (sessionStorage.getItem('arthub.updateChecked') === '1') return;
      sessionStorage.setItem('arthub.updateChecked', '1');
      setTimeout(async () => {
        try {
          const res = await updaterApi.checkUpdate();
          if (res && res.kind === 'web' && res.update && res.update.version) {
            showUpdaterBanner(`发现前端热更新 ${res.update.version}，可一键升级`);
          } else if (res && res.kind === 'native' && res.update && res.update.version) {
            showUpdaterBanner(`发现新版客户端 ${res.update.version}`);
          }
        } catch {}
      }, 1500);
    } catch {}
  }

  function buildUpdatePane() {
    const versionText = el('span', { id: 'offline-updater-version', text: 'ArtHub 1.0 正式版' });
    const patchBadge = el('span', { id: 'offline-updater-badge', class: 'offline-updater-badge', text: '热更新生效中' });
    patchBadge.hidden = true;

    const autoCheckInput = el('input', { type: 'checkbox', id: 'offline-auto-update-toggle' });
    try { autoCheckInput.checked = localStorage.getItem(AUTO_UPDATE_KEY) === '1'; } catch {}
    autoCheckInput.addEventListener('change', () => {
      try { localStorage.setItem(AUTO_UPDATE_KEY, autoCheckInput.checked ? '1' : '0'); } catch {}
    });

    const autoCheckRow = el('label', { class: 'setting-toggle', for: 'offline-auto-update-toggle' }, [
      el('span', { class: 'offline-updater-toggle-text' }, [
        el('span', { text: '启动时自动检查更新' }),
        el('small', { text: '默认关闭以保持纯离线零联网；开启后仅在启动时静默检查一次' }),
      ]),
      autoCheckInput,
    ]);

    const checkBtn = el('button', { id: 'offline-updater-check', type: 'button', class: 'offline-updater-btn is-primary', text: '检查更新' });
    const rollbackBtn = el('button', { id: 'offline-updater-rollback', type: 'button', class: 'offline-updater-btn', text: '恢复内置版本' });
    rollbackBtn.hidden = true;

    const statusOut = el('p', { id: 'offline-updater-status', class: 'offline-updater-status', 'aria-live': 'polite', text: '' });
    const card = el('div', { id: 'offline-updater-card', class: 'offline-updater-card' });
    card.hidden = true;

    let busy = false;
    const setStatus = (msg, kind) => {
      statusOut.textContent = msg || '';
      statusOut.classList.toggle('is-error', kind === 'error');
      statusOut.classList.toggle('is-ok', kind === 'ok');
    };

    const refreshInfo = async () => {
      try {
        const info = await updaterApi.getInfo();
        if (!info || !info.appVersion) return;
        versionText.textContent = `ArtHub ${info.appVersion} · 前端 ${info.webVersion || info.builtinWebVersion || '-'}`;
        const hasOverride = !!info.hasOverride;
        patchBadge.hidden = !hasOverride;
        rollbackBtn.hidden = !hasOverride;
      } catch {}
    };

    const renderUpdateCard = (res) => {
      card.innerHTML = '';
      if (!res || res.kind === 'none' || !res.update) {
        card.hidden = true;
        setStatus('当前已是最新版本', 'ok');
        return;
      }
      const isWeb = res.kind === 'web';
      const u = res.update;
      const sizeStr = u.size ? `（${formatBytesValue(u.size)}）` : '';
      const title = isWeb
        ? `发现前端热更新 ${u.version || ''}${sizeStr}`
        : `发现新版安装包 ${u.version || ''}${sizeStr}`;
      card.appendChild(el('div', { class: 'offline-updater-card-title', text: title }));

      const notes = Array.isArray(res.manifest && res.manifest.notes) ? res.manifest.notes : [];
      if (notes.length) {
        const ul = el('ul', { class: 'offline-updater-notes' });
        notes.slice(0, 6).forEach(line => ul.appendChild(el('li', { text: String(line) })));
        card.appendChild(ul);
      }

      const applyBtn = el('button', {
        type: 'button',
        class: 'offline-updater-btn is-primary',
        text: isWeb ? '立即热更新' : '下载并安装新版',
      });
      applyBtn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        applyBtn.disabled = true;
        checkBtn.disabled = true;
        rollbackBtn.disabled = true;
        setStatus(isWeb ? '正在下载并校验前端热更新包…' : '正在下载并校验新版安装包…', '');
        try {
          if (isWeb) {
            await updaterApi.applyWebUpdate({
              version: u.version,
              url: u.url,
              fallbackUrl: u.fallbackUrl || '',
              sha256: u.sha256,
            });
            setStatus('热更新已就绪，正在刷新页面…', 'ok');
            setTimeout(() => { location.reload(); }, 450);
          } else {
            await updaterApi.applyNativeUpdate({
              url: u.url,
              fallbackUrl: u.fallbackUrl || '',
              sha256: u.sha256,
            });
            setStatus(isMobileRuntime() ? '已拉起系统安装界面，请按提示完成覆盖安装' : '正在重启并应用新版程序…', 'ok');
          }
        } catch (err) {
          setStatus('更新失败：' + ((err && err.message) || err), 'error');
          applyBtn.disabled = false;
        } finally {
          busy = false;
          checkBtn.disabled = false;
          rollbackBtn.disabled = false;
        }
      });
      card.appendChild(el('div', { class: 'offline-updater-actions' }, [applyBtn]));
      card.hidden = false;
      setStatus(isWeb ? '热更新仅更新界面与脚本，不会影响已导入资源' : '整包更新会自动保留所有已导入资源库与设置', '');
    };

    checkBtn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      checkBtn.disabled = true;
      rollbackBtn.disabled = true;
      card.hidden = true;
      setStatus('正在检查更新…', '');
      try {
        const res = await updaterApi.checkUpdate();
        renderUpdateCard(res);
      } catch (err) {
        setStatus('检查失败：' + ((err && err.message) || err), 'error');
      } finally {
        busy = false;
        checkBtn.disabled = false;
        rollbackBtn.disabled = false;
      }
    });

    rollbackBtn.addEventListener('click', async () => {
      if (busy) return;
      if (!window.confirm('确定恢复到安装包内置的初始前端版本吗？已导入的资源与设置不会丢失。')) return;
      busy = true;
      checkBtn.disabled = true;
      rollbackBtn.disabled = true;
      setStatus('正在恢复内置版本…', '');
      try {
        await updaterApi.rollbackWebUpdate();
        setStatus('已恢复内置版本，正在刷新…', 'ok');
        setTimeout(() => { location.reload(); }, 400);
      } catch (err) {
        setStatus('恢复失败：' + ((err && err.message) || err), 'error');
        busy = false;
        checkBtn.disabled = false;
        rollbackBtn.disabled = false;
      }
    });

    const updateFs = el('fieldset', { id: 'offline-update', class: 'settings-group' }, [
      el('legend', { text: '软件更新' }),
      el('div', { class: 'offline-updater-meta' }, [versionText, patchBadge]),
      el('p', { class: 'settings-hint', text: '支持前端热更新与整包升级，更新过程不影响已导入的资源库与设置。' }),
      autoCheckRow,
      el('div', { class: 'offline-updater-actions' }, [checkBtn, rollbackBtn]),
      statusOut,
      card,
    ]);

    refreshInfo();
    return updateFs;
  }

  function buildAboutPane() {
    return el('fieldset', { id: 'offline-about', class: 'settings-group' }, [
      el('legend', { text: '关于' }),
      el('p', { class: 'settings-hint', text: 'ArtHub 1.0 正式版 · 在本设备上离线管理、播放和导出动态立绘。' }),
      el('div', { class: 'offline-about-links' }, [
        el('a', { class: 'offline-about-link', href: 'https://github.com/Talors1225/Arthub-app', target: '_blank', rel: 'noopener noreferrer', text: '开源仓库 (GitHub)' }),
      ]),
    ]);
  }

  function enhanceSettingsModal() {    const dlg = document.getElementById('settings');
    const form = dlg && $('form', dlg);
    if (!form || form.dataset.modalEnhanced === '1') return;
    form.dataset.modalEnhanced = '1';

    const titleEl = document.getElementById('settings-title');
    if (titleEl) titleEl.textContent = '应用设置';

    const header = $('header', form);
    const closeBtn = header && $('button', header);
    if (closeBtn) {
      closeBtn.classList.add('settings-close-btn');
      closeBtn.innerHTML = UI_ICONS.close;
      closeBtn.title = '关闭设置';
      closeBtn.setAttribute('aria-label', '关闭设置');
    }
    const existingFieldsets = $all(':scope > fieldset', form);

    // 构建「显示与窗口」、「关于与帮助」和「软件更新」
    const displayFs = buildDisplayPane();
    const aboutFs = buildAboutPane();
    const updateFs = buildUpdatePane();

    // 手机端才显示的「存储占用」：导入会复制到应用私有目录，方便用户看占用并清理历史临时文件
    let storageFs = null;
    if (isMobileRuntime()) {
      storageFs = el('fieldset', { id: 'offline-storage', class: 'settings-group' }, [
        el('legend', { text: '存储占用' }),
        el('p', { id: 'offline-storage-hint', class: 'settings-hint', text: '正在读取导入占用…' }),
        el('div', { class: 'settings-backup-row' }, [
          el('button', { id: 'offline-storage-refresh', type: 'button', class: 'settings-guide-btn', text: '刷新占用' }),
          el('button', { id: 'offline-storage-cleanup', type: 'button', text: '清理未使用文件' }),
        ]),
        el('output', { id: 'offline-storage-status', class: 'settings-status', 'aria-live': 'polite', text: '' }),
      ]);
      $('#offline-storage-refresh', storageFs)?.addEventListener('click', () => { refreshMobileStorageStats(); });
      $('#offline-storage-cleanup', storageFs)?.addEventListener('click', () => {
        if (!window.confirm('仅清理失败/重复导入的临时目录和已经解压过的旧 ZIP，不会删除资源库正在使用的模型、贴图、音频。确定清理吗？')) return;
        cleanupMobileStorage();
      });
    }

    // 整理为左侧分栏导航 + 右侧内容区
    const body = el('div', { class: 'settings-modal-body' });
    const sidebar = el('nav', { class: 'settings-modal-nav', 'aria-label': '设置分类' });
    const content = el('div', { class: 'settings-modal-content' });

    const tabs = [];
    const registerTab = (id, label, iconHtml, nodes) => {
      const valid = nodes.filter(Boolean);
      if (!valid.length) return;
      const pane = el('div', { class: 'settings-pane', 'data-pane': id });
      valid.forEach(n => pane.appendChild(n));
      content.appendChild(pane);

      const short = {display:'窗口',stage:'播放',export:'导出',appearance:'外观',mods:'贴图',about:'帮助',update:'更新'};
      const btn = el('button', { type: 'button', class: 'settings-nav-item', 'data-tab': id, 'aria-label':label }, [
        el('span', { class: 'settings-nav-icon', html: iconHtml }),
        el('span', { class:'ah-tab-full',text:label }),
        el('span', { class:'ah-tab-short',text:short[id] || label }),
      ]);
      btn.addEventListener('click', () => activateTab(id));
      sidebar.appendChild(btn);
      tabs.push({ id, btn, pane });
    };

    const byControl = selector => existingFieldsets.find(f => f.querySelector(selector));
    const stageFs = byControl('[name="stageBg"]');
    const exportFs = byControl('[name="exportQuality"]');
    const viewerFs = document.getElementById('settings-viewer-actions');
    const uiFs = byControl('[name="language"]');
    const modFs = document.getElementById('local-textures-group');
    const dataFs = byControl('#import-backup');

    // 将底部孤立的「恢复默认」并入「关于与帮助」操作行，移除冗余底栏
    const footerEl = $(':scope > footer', form);
    const resetBtn = document.getElementById('reset-settings');
    if (dataFs) {
      const guideBtn = document.getElementById('replay-onboarding');
      const exportBtn = document.getElementById('export-backup');
      const importBtn = document.getElementById('import-backup');
      const backupRow = $('.settings-backup-row', dataFs);
      const compactRow = el('div', { class: 'settings-help-actions' });
      [guideBtn, exportBtn, importBtn, resetBtn].forEach(b => {
        if (b) {
          b.classList.add('settings-compact-btn');
          compactRow.appendChild(b);
        }
      });
      // 「查看使用声明」由 terms-gate 提前注入在 fieldset 里，收进统一按钮网格，避免出现一条突兀的整行按钮
      const termsBtn = document.getElementById('arthubTermsReopenSettings');
      if (termsBtn) {
        termsBtn.classList.remove('settings-guide-btn');
        termsBtn.classList.add('settings-compact-btn');
        compactRow.appendChild(termsBtn);
      }
      backupRow?.querySelectorAll('input').forEach(input => compactRow.appendChild(input));
      if (backupRow) backupRow.replaceWith(compactRow);
      else dataFs.appendChild(compactRow);
    }
    if (footerEl) footerEl.remove();

    // 手机端没有窗口概念，不显示「显示与窗口」设置页。
    if (!isMobileRuntime()) registerTab('display', '显示与窗口', UI_ICONS.monitor, [displayFs]);
    registerTab('stage', '舞台与播放', UI_ICONS.play, [stageFs, viewerFs]);
    registerTab('export', '导出设置', UI_ICONS.download, [exportFs]);
    registerTab('appearance', '界面与外观', LIB_ICONS.palette, [uiFs]);
    registerTab('mods', '贴图替换', LIB_ICONS.layers, [modFs]);
    registerTab('about', '关于与帮助', UI_ICONS.info, [aboutFs, storageFs, dataFs]);
    registerTab('update', '软件更新', '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>', [updateFs]);

    function activateTab(id) {
      tabs.forEach(t => {
        const on = t.id === id;
        t.btn.classList.toggle('is-active', on);
        t.btn.setAttribute('aria-pressed',String(on));
        if (on) content.scrollTop = 0;
        t.pane.hidden = !on;
      });
    }

    if (tabs.length) activateTab(tabs[0].id);

    body.append(sidebar, content);
    if (header) header.after(body);
    if (storageFs) refreshMobileStorageStats();
    else form.appendChild(body);
  }

  /* ---------- 添加 / 编辑本地资源库弹窗（方向 X） ---------- */
  function ensureLibDialog() {
    let dlg = document.getElementById('offline-lib-dialog');
    if (dlg) return dlg;

    dlg = el('dialog', { id: 'offline-lib-dialog', class: 'lib-dialog' });
    const form = el('form', { method: 'dialog', class: 'lib-dialog-form' });
    form.appendChild(el('h3', { class: 'lib-dialog-title', text: '创建本地资源库' }));

    // 1. 选择本地文件夹
    const pathField = el('div', { class: 'lib-field' });
    pathField.appendChild(el('span', { text: '本地文件夹' }));
    const pathRow = el('div', { class: 'lib-path-row' });
    // 路径值仍放在隐藏输入里（表单与原有逻辑不变），界面只显示选中的文件夹
    const pathInput = el('input', { type: 'hidden', name: 'folderPath' });
    const pathShow = el('div', { class: 'lib-picked-path is-empty', text: '未选择文件夹' });
    const syncPathShow = () => {
      const value = String(pathInput.value || '').trim();
      const lines = value ? value.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : [];
      pathShow.textContent = lines.length === 0 ? '未选择文件夹'
        : lines.length === 1 ? lines[0]
        : '已选择 ' + lines.length + ' 个文件夹';
      pathShow.classList.toggle('is-empty', lines.length === 0);
      pathShow.title = value;
    };
    pathInput.addEventListener('input', syncPathShow);
    const pickBtn = el('button', { type: 'button', class: 'lib-btn lib-btn-pick', text: '选择文件夹…' });
    pathRow.append(pathInput, pathShow, pickBtn);
    const scanHint = el('small', { class: 'lib-scan-hint', text: '' });
    pathField.append(pathRow, scanHint);
    form.appendChild(pathField);

    // 2. 资源库名称
    const nameField = el('label', { class: 'lib-field' }, [
      el('span', { text: '资源库名称' }),
    ]);
    const nameInput = el('input', { type: 'text', name: 'libName', maxlength: '32', placeholder: '例如：我的角色收藏' });
    nameField.appendChild(nameInput);
    form.appendChild(nameField);

    // 3. 兼容模式 / 互动引擎
    const engineField = el('label', { class: 'lib-field' }, [
      el('span', { text: '播放与互动模式' }),
    ]);
    const engineSelect = el('select', { name: 'libEngine' });
    ENGINE_OPTIONS.forEach(opt => {
      engineSelect.appendChild(el('option', { value: opt.value, text: opt.label }));
    });
    engineField.hidden = true; // 播放与互动模式由程序自动识别，不再暴露给用户
    engineField.appendChild(engineSelect);
    // 刻意不 append 到表单：整套导入流程只有「选文件夹 + 名称 + 封面/颜色」，
    // 引擎、资源类型、音频等全部自动识别，避免用户看到「播放与互动模式」这种多余选项。

    // 4. 封面与兜底图标（支持上传 16:10 自定义封面，无缩略图时使用预设图标）
    let selectedIcon = 'folder';
    let customIconData = '';
    const iconField = el('div', { class: 'lib-field' }, [el('span', { text: '卡片封面 / 兜底图标' })]);
    const iconRow = el('div', { class: 'lib-icon-picker' });
    Object.entries(LIB_ICONS).forEach(([key, svg]) => {
      const btn = el('button', {
        type: 'button',
        class: 'lib-icon-opt' + (key === selectedIcon ? ' is-active' : ''),
        'data-icon': key,
        html: svg,
      });
      btn.addEventListener('click', () => {
        selectedIcon = key;
        customIconData = '';
        updateCustomIconPreview();
        $all('.lib-icon-opt', iconRow).forEach(b => b.classList.toggle('is-active', b === btn));
      });
      iconRow.appendChild(btn);
    });

    const iconFileInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true });
    const iconUploadBtn = el('button', { type: 'button', class: 'lib-icon-upload-btn', title: '上传自定义 16:10 海报封面' }, [
      el('span', { class: 'lib-upload-ico', html: UI_ICONS.upload }),
      el('span', { text: '自定义封面' }),
    ]);
    const iconPreviewWrap = el('div', { class: 'lib-icon-preview', hidden: true });
    const iconPreviewImg = el('img', { alt: '自定义封面' });
    const iconClearBtn = el('button', { type: 'button', class: 'lib-icon-clear', title: '恢复自动封面', html: UI_ICONS.close });
    iconPreviewWrap.append(iconPreviewImg, iconClearBtn);

    function updateCustomIconPreview() {
      if (customIconData) {
        iconPreviewImg.src = customIconData;
        iconPreviewWrap.hidden = false;
        $all('.lib-icon-opt', iconRow).forEach(b => b.classList.remove('is-active'));
      } else {
        iconPreviewImg.removeAttribute('src');
        iconPreviewWrap.hidden = true;
        $all('.lib-icon-opt', iconRow).forEach(b => b.classList.toggle('is-active', b.dataset.icon === selectedIcon));
      }
    }

    iconUploadBtn.addEventListener('click', () => iconFileInput.click());
    iconClearBtn.addEventListener('click', () => {
      customIconData = '';
      updateCustomIconPreview();
    });
    iconFileInput.addEventListener('change', () => {
      const file = iconFileInput.files && iconFileInput.files[0];
      iconFileInput.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const w = 480, h = 300;
          const cv = document.createElement('canvas');
          cv.width = w;
          cv.height = h;
          const ctx = cv.getContext('2d');
          const scale = Math.max(w / img.width, h / img.height);
          const sw = img.width * scale;
          const sh = img.height * scale;
          ctx.drawImage(img, (w - sw) / 2, (h - sh) / 2, sw, sh);
          try {
            customIconData = cv.toDataURL('image/webp', 0.88);
          } catch {
            customIconData = cv.toDataURL('image/png');
          }
          updateCustomIconPreview();
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });

    iconRow.append(iconUploadBtn, iconPreviewWrap, iconFileInput);
    iconField.appendChild(iconRow);
    form.appendChild(iconField);

    // 5. 光晕强调色（预设 + 自定义取色）
    let selectedAccent = ACCENT_PRESETS[0];
    const colorField = el('div', { class: 'lib-field' }, [el('span', { text: '卡片氛围色' })]);
    const swatches = el('div', { class: 'lib-swatches' });
    const customColorInput = el('input', {
      type: 'color',
      class: 'lib-swatch-color-input',
      value: '#8b5cf6',
      'aria-label': '选择自定义卡片氛围色',
    });
    const customSw = el('button', {
      type: 'button',
      class: 'lib-swatch lib-swatch-custom',
      title: '自定义颜色',
      'aria-label': '自定义颜色',
      'data-color': '#8b5cf6',
    }, [customColorInput]);
    customSw.style.setProperty('--swatch', '#8b5cf6');
    const syncSwatchActive = (color) => {
      const normalized = String(color || ACCENT_PRESETS[0]).toLowerCase();
      let matchedPreset = false;
      $all('.lib-swatch', swatches).forEach(b => {
        if (b === customSw) return;
        const isHit = String(b.dataset.color || '').toLowerCase() === normalized;
        b.classList.toggle('is-active', isHit);
        if (isHit) matchedPreset = true;
      });
      if (!matchedPreset && /^#[0-9a-f]{6}$/i.test(normalized)) {
        customColorInput.value = normalized;
        customSw.dataset.color = normalized;
        customSw.style.setProperty('--swatch', normalized);
        customSw.classList.add('is-active');
      } else {
        customSw.classList.remove('is-active');
      }
    };
    ACCENT_PRESETS.forEach((color, idx) => {
      const sw = el('button', {
        type: 'button',
        class: 'lib-swatch' + (idx === 0 ? ' is-active' : ''),
        style: { background: color },
        'data-color': color,
        'aria-label': color,
      });
      sw.addEventListener('click', () => {
        selectedAccent = color;
        syncSwatchActive(color);
      });
      swatches.appendChild(sw);
    });
    const applyCustomColor = () => {
      selectedAccent = customColorInput.value;
      customSw.dataset.color = selectedAccent;
      customSw.style.setProperty('--swatch', selectedAccent);
      syncSwatchActive(selectedAccent);
    };
    customColorInput.addEventListener('input', applyCustomColor);
    customColorInput.addEventListener('change', applyCustomColor);
    customSw.addEventListener('click', e => {
      if (e.target !== customColorInput) {
        try { customColorInput.click(); } catch {}
      }
      applyCustomColor();
    });
    swatches.appendChild(customSw);
    colorField.appendChild(swatches);
    form.appendChild(colorField);

    const footer = el('div', { class: 'lib-dialog-footer' });
    const cancelBtn = el('button', { type: 'button', class: 'lib-btn', text: '取消' });
    const saveBtn = el('button', { type: 'submit', class: 'lib-btn lib-btn-primary', text: '保存' });
    footer.append(cancelBtn, saveBtn);
    form.appendChild(footer);

    dlg.appendChild(form);
    document.body.appendChild(dlg);

    let editingId = null;
    let editingLocalId = null;
    let editingInterEngine = null;
    let onSavedCallback = null;
    let detectedEngine = 'local';

    const applyPickedPath = (value, nameHint) => {
      pathInput.value = value;
      const base = nameHint || value.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      if (!nameInput.value.trim() && base) nameInput.value = base;
      scanHint.textContent = '已选择：' + value;
      try { pathInput.dispatchEvent(new Event('input')); } catch {}
    };


    // 不用网页的文件选择 API：它每次都会弹「是否上传 N 个文件」或「允许查看文件」，
    // 这是 Chromium 的安全提示，网页无法关闭。改用应用内浏览器，纯网页界面、无任何确认框。
    // 拖文件夹进来：不弹确认框，且能拿到完整文件清单（不受列目录 2500 条限制）
    let dragDepth = 0;
    pathField.addEventListener('dragenter', event => {
      if (!event.dataTransfer) return;
      event.preventDefault();
      dragDepth += 1;
      pathField.classList.add('is-dragover');
    });
    pathField.addEventListener('dragover', event => {
      if (!event.dataTransfer) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });
    pathField.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) pathField.classList.remove('is-dragover');
    });
    pathField.addEventListener('drop', async event => {
      if (!event.dataTransfer) return;
      event.preventDefault();
      dragDepth = 0;
      pathField.classList.remove('is-dragover');
      const items = [...(event.dataTransfer.items || [])];
      const entry = items.map(item => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null)).find(Boolean);
      if (!entry || !entry.isDirectory) {
        scanHint.textContent = '请拖「文件夹」进来，不是单个文件';
        return;
      }
      pickBtn.disabled = true;
      scanHint.textContent = '正在读取拖入的文件夹…';
      try {
        const all = [];
        await readDroppedEntry(entry, '', 0, all);
        const sample = all
          .filter(path => path.split('/').length > 1)
          .map(path => path.split('/').slice(1).join('/'))
          .slice(0, 12);
        const found = await resolveFolderPath(entry.name, sample);
        if (found) {
          applyPickedPath(found, entry.name);
          return;
        }
        scanHint.textContent = '读到了 ' + all.length + ' 个文件，但没能反推绝对路径，请粘贴完整路径';
        const manual = window.prompt('无法自动定位该文件夹的完整路径。\n请粘贴完整路径：', '');
        if (manual && manual.trim()) applyPickedPath(manual.trim(), entry.name);
      } catch (err) {
        scanHint.textContent = '拖入失败：' + ((err && err.message) || err);
      } finally {
        pickBtn.disabled = false;
      }
    });

    const pickViaSystem = async () => {
      // 优先走桌面壳原生文件夹选择器：直接返回绝对路径，不需要反推，一次选择即可
      try {
        const res = await requestNative('pickFolder', {}, 120000);
        if (res && res.canceled) return { canceled: true };
        if (res && res.ok === false && res.error) return { error: String(res.error) };
        const data = res && res.data;
        const path = res && (res.path || res.folderPath || res.selectedPath || res.value
          || (data && (data.path || data.folderPath || data.selectedPath)));
        if (path) return { path: String(path) };
        if (res && res.error) return { error: String(res.error) };
        return { unsupported: true };
      } catch {
        return { unsupported: true };
      }
    };

    pickBtn.addEventListener('click', async () => {
      if (!isDesktop) {
        window.alert('请在桌面客户端 ArtHub.exe 中点击选择本地文件夹。');
        return;
      }
      pickBtn.disabled = true;
      pickBtn.textContent = '选择中…';
      scanHint.textContent = '正在打开文件夹选择器…';
      try {
        // 1) 优先使用浏览器目录选择器（用户习惯的系统/浏览器面板）。
        //    只拿到目录句柄，需要用「文件名样本 + 候选父目录」反推绝对路径。
        if (typeof window.showDirectoryPicker === 'function') {
          try {
            const handle = await window.showDirectoryPicker({ id: 'arthub-library', mode: 'read' });
            scanHint.textContent = '正在根据所选文件夹定位绝对路径…';
            try { await fbGuessUserRoot(); } catch {}
            const found = await resolveFromHandle(handle);
            if (found) {
              applyPickedPath(found, handle.name);
              return;
            }
            // 反推失败时不再自动降级到桌面壳选择器，直接让用户补全路径
            const manual = window.prompt('已选中文件夹「' + handle.name + '」，但无法自动定位完整路径。\n请粘贴该文件夹的完整路径：', '');
            if (manual && manual.trim()) {
              applyPickedPath(manual.trim(), handle.name);
              return;
            }
            scanHint.textContent = '未填写路径。可重试选择，或把文件夹直接拖进上方区域。';
          } catch (err) {
            if (err && err.name === 'AbortError') {
              scanHint.textContent = '';
              return;
            }
            scanHint.textContent = '浏览器文件夹选择器不可用：' + ((err && err.message) || err);
          }
        } else {
          // 2) 仅在浏览器目录选择器不可用时，才使用桌面壳原生选择器
          const picked = await pickViaSystem();
          if (picked.canceled) { scanHint.textContent = ''; return; }
          if (picked.path) { applyPickedPath(picked.path); return; }
          scanHint.textContent = '当前环境不支持选择文件夹，请把文件夹拖进上方区域，或直接在路径框粘贴完整路径。';
        }
      } catch (err) {
        scanHint.textContent = '选择文件夹失败：' + ((err && err.message) || err);
      } finally {
        pickBtn.disabled = false;
        pickBtn.textContent = '选择文件夹…';
      }
    });
    const close = () => {
      if (typeof dlg.close === 'function') dlg.close();
      else dlg.removeAttribute('open');
    };
    cancelBtn.addEventListener('click', close);

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const name = nameInput.value.trim();
      // 编辑既有资源库、或只填一个路径时仍要求名称；批量粘贴多个路径时按文件夹名自动命名。
      const rawPath = pathInput.value.trim();
      const pastedPaths = editingId ? [rawPath] : rawPath.split(/[\r\n]+/).map(text => text.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      const isBatch = !editingId && pastedPaths.length > 1;
      if (!name && !isBatch) {
        nameInput.focus();
        return;
      }

      // 互动入口卡片外观（名称 / 图标 / 颜色）
      if (editingInterEngine) {
        const ov = loadInterOverrides();
        ov[editingInterEngine] = {
          title: name,
          icon: selectedIcon,
          accent: selectedAccent,
          customIcon: customIconData || '',
        };
        saveInterOverrides(ov);
        await renderHomeLibraries();
        close();
        return;
      }

      const folderPath = pastedPaths[0] || '';
      // 编辑本地资源库容器：只改名称/封面/颜色；已绑定的真实资源包同步改名
      if (editingLocalId) {
        const list = loadLocalLibs();
        const rec = list.find(l => l.localId === editingLocalId);
        if (rec) {
          rec.name = name;
          rec.icon = selectedIcon;
          rec.accent = selectedAccent;
          rec.customIcon = customIconData || '';
          if (rec.memberPackId) {
            try {
              await fetch('/__packs/update', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: rec.memberPackId, name, engine: engineSelect.value || 'auto', icon: selectedIcon, accent: selectedAccent, customIcon: customIconData || '' })
              });
            } catch {}
          }
          saveLocalLibs(list);
        }
        await renderHomeLibraries();
        syncWorkspaceNav();
        close();
        return;
      }
      // 首页创建：只创建空资源库容器，不导入任何文件
      if (!folderPath && !editingId) {
        saveBtn.disabled = true;
        saveBtn.textContent = '创建中…';
        try {
          const list = loadLocalLibs();
          const rec = {
            localId: newLocalLibId(),
            name,
            icon: selectedIcon,
            accent: selectedAccent,
            customIcon: customIconData || '',
            memberPackId: null,
            createdAt: Date.now()
          };
          list.push(rec);
          saveLocalLibs(list);
          await renderHomeLibraries();
          syncWorkspaceNav();
          close();
          const cb = onSavedCallback;
          onSavedCallback = null;
          if (typeof cb === 'function') cb({ id: rec.localId, localId: rec.localId, name: rec.name, _pending: true });
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = '保存';
        }
        return;
      }
      const engine = engineSelect.value || 'auto';
      const nameOfPath = value => {
        const text = String(value || '').replace(/[\\/]+$/, '');
        return text.split(/[\\/]/).filter(Boolean).pop() || text || '资源库';
      };
      const post = async payload => {
        const res = await fetch(editingId ? '/__packs/update' : '/__packs/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      };
      const common = { engine, icon: selectedIcon, accent: selectedAccent, customIcon: customIconData || '' };
      saveBtn.disabled = true;
      saveBtn.textContent = editingId ? '保存中…' : '扫描目录中…';
      try {
        if (isBatch) {
          const failures = [];
          let done = 0;
          let firstPack = null;
          for (let i = 0; i < pastedPaths.length; i++) {
            const path = pastedPaths[i];
            saveBtn.textContent = `扫描中 ${i + 1}/${pastedPaths.length}…`;
            try {
              const data = await post({ path, name: nameOfPath(path), ...common });
              const p = data.pack || data;
              if (p?.id && libsApi?.unhidePack) libsApi.unhidePack(p.id, p.id);
              done++;
              if (!firstPack) firstPack = p;
            } catch (err) {
              failures.push(`${nameOfPath(path)}（${(err && err.message) || err}）`);
            }
          }
          await renderHomeLibraries();
          syncWorkspaceNav();
          saveBtn.disabled = false;
          saveBtn.textContent = '保存';
          scanHint.textContent = `已添加 ${done}/${pastedPaths.length} 个资源库` + (failures.length ? '；失败：' + failures.join('、') : '');
          if (!failures.length) {
            const cb = onSavedCallback;
            onSavedCallback = null;
            close();
            if (typeof cb === 'function') cb(firstPack);
          }
          return;
        }
        const data = await post(editingId
          ? { id: editingId, name, ...common }
          : { path: folderPath, name, ...common });
        if (!editingId && data?.pack?.id && libsApi?.unhidePack) {
          libsApi.unhidePack(data.pack.id, data.pack.id);
        }
        await renderHomeLibraries();
        syncWorkspaceNav();
        const cb = onSavedCallback;
        onSavedCallback = null;
        close();
        if (typeof cb === 'function') cb(data.pack || data);
      } catch (err) {
        scanHint.textContent = '保存失败：' + (err.message || err);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    });

    dlg.__open = (lib, preset = null, onSaved = null) => {
      const libLocalId = lib ? (lib._localId || (String(lib.id || '').startsWith('local-') ? lib.id : '')) : '';
      editingLocalId = libLocalId || null;
      editingId = lib && !libLocalId ? lib.id : null;
      editingInterEngine = null;
      onSavedCallback = typeof onSaved === 'function' ? onSaved : null;
      // 创建/编辑都不再需要「本地文件夹」：空容器创建后，进入目录页用「导入资源」选择文件夹
      pathField.hidden = true;
      engineField.hidden = true;
      detectedEngine = lib?.detectedEngine || preset?.engine || 'local';
      $('.lib-dialog-title', dlg).textContent = lib ? '编辑资源库' : (preset?.title ? `创建 · ${preset.title}` : '创建本地资源库');
      nameInput.value = lib ? (lib.name || '') : (preset?.title || '');
      pathInput.value = editingId ? (lib?.folderPath || '') : '';
      try { pathInput.dispatchEvent(new Event('input')); } catch {}
      const initEngine = lib ? lib.engine : preset?.engine;
      engineSelect.value = initEngine && ENGINE_OPTIONS.some(o => o.value === initEngine) ? initEngine : 'auto';
      scanHint.textContent = editingLocalId
        ? (lib?._pending ? '空资源库：进入后点右上角「导入资源」选择文件夹。' : '已绑定资源包：需要新增资源时在目录页点「导入资源」。')
        : (lib?.folderPath ? '已绑定本地路径，点击卡片将进入资源目录。' : '');

      selectedIcon = (lib?.icon || preset?.icon) && LIB_ICONS[lib?.icon || preset?.icon] ? (lib?.icon || preset?.icon) : 'folder';
      customIconData = lib?.customIcon || '';
      updateCustomIconPreview();

      selectedAccent = lib?.accent || preset?.accent || ACCENT_PRESETS[0];
      syncSwatchActive(selectedAccent);

      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      window.setTimeout(() => nameInput.focus(), 40);
    };

    dlg.__openInter = (entry) => {
      editingId = null;
      editingInterEngine = entry.engine;
      onSavedCallback = null;
      pathField.hidden = true;
      engineField.hidden = true;
      $('.lib-dialog-title', dlg).textContent = '自定义入口外观';
      nameInput.value = entry.title || '';
      selectedIcon = entry.icon && LIB_ICONS[entry.icon] ? entry.icon : 'sparkles';
      customIconData = entry.customIcon || '';
      updateCustomIconPreview();
      selectedAccent = entry.accent || ACCENT_PRESETS[0];
      syncSwatchActive(selectedAccent);
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      window.setTimeout(() => nameInput.focus(), 40);
    };

    return dlg;
  }

  /* 首页与整页资源库使用同一个标题栏，窗口状态和事件只绑定一次。 */
  function createTopControls() {
    const topCtrl = el('div', { class: 'offline-top-controls' });
    const guideBtn = el('button', { type: 'button', class: 'otc-btn', title: '使用导引', 'aria-label': '使用导引', html: UI_ICONS.guide });
    guideBtn.addEventListener('click', () => $('[data-onboarding]')?.click());
    const setBtn = el('button', { type: 'button', class: 'otc-btn otc-settings', title: '应用设置', 'aria-label': '应用设置', html: UI_ICONS.settings });
    setBtn.addEventListener('click', () => $('[data-settings]')?.click());
    topCtrl.append(guideBtn, setBtn);
    if (isDesktop && !isMobileRuntime()) {
      topCtrl.appendChild(el('span', { class: 'otc-sep', 'aria-hidden': 'true' }));
      const minBtn = el('button', { type: 'button', class: 'otc-btn', title: '最小化', 'aria-label': '最小化', html: UI_ICONS.minimize });
      minBtn.addEventListener('click', () => postWin('minimize'));
      const maxBtn = el('button', { type: 'button', class: 'otc-btn otc-max-btn', title: shellState.maximized ? '还原窗口' : '最大化窗口', 'aria-label': '最大化窗口', html: shellState.maximized ? UI_ICONS.restore : UI_ICONS.maximize });
      maxBtn.id = 'offline-top-max-btn';
      maxBtn.setAttribute('aria-label', maxBtn.title);
      maxBtn.addEventListener('click', () => postWin('maximize'));
      const exitBtn = el('button', { type: 'button', class: 'otc-btn otc-btn-close', title: '退出 ArtHub', 'aria-label': '退出 ArtHub', html: UI_ICONS.power });
      exitBtn.addEventListener('click', () => postWin('close'));
      topCtrl.append(minBtn, maxBtn, exitBtn);
    }
    return topCtrl;
  }

  function buildLibraryHeader() {
    const homeEl = document.getElementById('home');
    if (!homeEl || document.getElementById('offline-home-topbar')) return;

    const folderInput = el('input', {
      id: 'offline-quick-folder',
      type: 'file',
      webkitdirectory: true,
      directory: true,
      multiple: true,
      hidden: true,
    });
    const filesInput = el('input', {
      id: 'offline-quick-files',
      type: 'file',
      multiple: true,
      accept: '.zip,.skel,.json,.atlas,.png,.webp,.moc3,.bytes,.txt,.gz',
      hidden: true,
    });
    folderInput.addEventListener('change', () => {
      if (folderInput.files?.length) consumeLocalFilesToStage(folderInput.files);
      folderInput.value = '';
    });
    filesInput.addEventListener('change', () => {
      if (filesInput.files?.length) consumeLocalFilesToStage(filesInput.files);
      filesInput.value = '';
    });

    homeEl.prepend(folderInput, filesInput);
    const topbar = el('header', { id: 'offline-home-topbar', class: 'offline-home-topbar' });
    bindDragSurface(topbar);
    const brand = el('div', { class: 'offline-brand' }, [
      el('img', { class: 'offline-brand-img', src: 'common/web-icons/arthub-icon.svg?v=20261125-studio1', width: '28', height: '28', alt: '', draggable: 'false' }),
      el('strong', { class: 'offline-brand-name', text: 'ArtHub' }),
    ]);
    const topCtrl = createTopControls();
    topCtrl.id = 'offline-top-controls';
    topbar.append(brand, topCtrl);
    homeEl.before(topbar);
  }

  function loadHomeOrder() {
    const arr = safeParse(localStorage.getItem(STORAGE_HOME_ORDER), []);
    return Array.isArray(arr) ? arr : [];
  }

  function saveHomeOrder(ids) {
    try { localStorage.setItem(STORAGE_HOME_ORDER, JSON.stringify(ids || [])); } catch {}
  }

  function loadHomeSort() {
    const v = localStorage.getItem(STORAGE_HOME_SORT) || 'custom';
    return ['custom', 'color', 'name', 'count', 'recent'].includes(v) ? v : 'custom';
  }

  function saveHomeSort(mode) {
    try { localStorage.setItem(STORAGE_HOME_SORT, mode); } catch {}
  }

  function applyHomeOrdering(libs) {
    const sortMode = loadHomeSort();
    const list = libs.slice();
    if (sortMode === 'recent') {
      const time = lib => Number(lib.createdAt) || Date.parse(lib.scannedAt) || 0;
      return list.sort((a,b) => time(b) - time(a));
    }
    if (sortMode === 'color') {
      const colorRank = (c) => {
        const idx = ACCENT_PRESETS.indexOf(String(c || '').toLowerCase());
        return idx >= 0 ? idx : 99;
      };
      list.sort((a, b) =>
        (colorRank(a.accent) - colorRank(b.accent)) ||
        String(a.accent || '').localeCompare(String(b.accent || '')) ||
        String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true })
      );
      return list;
    }
    if (sortMode === 'name') {
      list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true }));
      return list;
    }
    if (sortMode === 'count') {
      list.sort((a, b) => (Number(b.modelCount || 0) - Number(a.modelCount || 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
      return list;
    }
    const order = loadHomeOrder();
    if (!order.length) return list;
    const rank = new Map(order.map((id, i) => [id, i]));
    list.sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : 99999;
      const rb = rank.has(b.id) ? rank.get(b.id) : 99999;
      return ra - rb;
    });
    return list;
  }

  function reorderLibrary(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const ordered = homeRenderedLibs.map(x => x.id);
    const fromIdx = ordered.indexOf(fromId);
    const toIdx = ordered.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, fromId);
    saveHomeSort('custom');
    saveHomeOrder(ordered);
    const sortSel = document.getElementById('offline-home-sort');
    if (sortSel) sortSel.value = 'custom';
    renderHomeLibraries();
  }

  function moveLibraryStep(id, delta) {
    const ordered = homeRenderedLibs.map(x => x.id);
    const idx = ordered.indexOf(id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= ordered.length) return;
    ordered.splice(idx, 1);
    ordered.splice(next, 0, id);
    saveHomeSort('custom');
    saveHomeOrder(ordered);
    const sortSel = document.getElementById('offline-home-sort');
    if (sortSel) sortSel.value = 'custom';
    renderHomeLibraries();
  }

  function homeSelectedLibs() {
    return homeRenderedLibs.filter(lib => homeSelected.has(lib.id));
  }

  function updateHomeSelectBar() {
    const bar = document.getElementById('offline-home-select-bar');
    if (!bar) return;
    bar.hidden = !homeEditMode;
    const count = document.getElementById('offline-home-select-count');
    if (count) {
      count.textContent = homeSelected.size ? `已选择 ${homeSelected.size} 项` : '点击卡片选择项目';
    }
    const selectedIndex = homeSelected.size === 1 ? homeRenderedLibs.findIndex(lib => homeSelected.has(lib.id)) : -1;
    for (const btn of bar.querySelectorAll('[data-step]')) {
      const targetIndex = selectedIndex + Number(btn.dataset.step);
      btn.disabled = selectedIndex < 0 || targetIndex < 0 || targetIndex >= homeRenderedLibs.length;
    }
    const allBtn = document.getElementById('offline-home-select-all');
    if (allBtn) {
      const allSelected = homeRenderedLibs.length > 0 && homeSelected.size === homeRenderedLibs.length;
      allBtn.textContent = allSelected ? '取消全选' : '全选';
      allBtn.disabled = homeRenderedLibs.length === 0;
    }
    const editBtn = document.getElementById('offline-home-selected-edit');
    if (editBtn) {
      editBtn.disabled = homeSelected.size !== 1;
      editBtn.title = homeSelected.size > 1 ? '仅单选时可重命名' : '重命名选中的资源库';
    }
    const coverBtn = document.getElementById('offline-home-selected-cover');
    if (coverBtn) {
      coverBtn.disabled = homeSelected.size !== 1;
      coverBtn.title = homeSelected.size > 1 ? '仅单选时可更换封面' : '更换选中资源库的封面';
    }
    const delBtn = document.getElementById('offline-home-selected-delete');
    if (delBtn) delBtn.disabled = homeSelected.size === 0;
  }

  function editSelectedHomeLibrary(focusCover = false) {
    const libs = homeSelectedLibs();
    if (libs.length !== 1) return;
    const dlg = ensureLibDialog();
    dlg.__open(libs[0]);
    if (focusCover) {
      setTimeout(() => {
        const up = dlg.querySelector('.lib-icon-upload-btn');
        up?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        up?.focus();
      }, 60);
    }
  }

  let removing = false;
  async function removeSelectedHomeLibraries(libs = homeSelectedLibs()) {
    if (!libs.length || removing) return;
    const selected = new Set(libs.map(lib => lib.id));
    for (const lib of libs) {
      const linked = libsApi.dependencies(lib.id, selected);
      if (linked.length) {
        const names = linked.map(id => homeRenderedLibs.find(x => x.id === id)?.name || '其他资源库');
        window.alert('「' + lib.name + '」仍为「' + names.join('、') + '」提供模型。请先移回这些模型或从目标库移除引用。');
        return;
      }
    }
    const details = isMobileRuntime()
      ? '同时删除应用内的导入副本和缩略图。手机原文件不受影响，移除后需重新导入。'
      : '只移除资源库记录和缓存，原文件保留在电脑上。';
    if (!window.confirm('移除「' + libs.map(lib => lib.name).join('、') + '」？\n' + details)) return;
    removing = true;
    try {
      const removedIds = new Set();
      const removedLocalIds = new Set();
      for (const lib of libs) {
        const memberIds = !lib._pending ? libsApi.ids(lib.id) : [];
        if (!lib._pending) for (const id of memberIds.slice().reverse()) {
          const res = await fetch('/__packs/remove', { method: 'POST',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
          if (!res.ok || !(await res.json()).ok) throw new Error('移除未完成，请刷新后重试');
          removedIds.add(String(id));
        }
        removedIds.add(String(lib.id));
        if (lib._localId) removedLocalIds.add(String(lib._localId));
        for (const id of memberIds) libsApi.forget(id);
        libsApi.forget(lib.id);
      }
      if (removedLocalIds.size || removedIds.size) {
        saveLocalLibs(loadLocalLibs().filter(l =>
          !removedLocalIds.has(String(l.localId || '')) &&
          !removedIds.has(String(l.memberPackId || ''))
        ));
      }
      if (removedIds.size) {
        await cleanupPackIndexedDB(removedIds).catch(() => {});
      }
    } catch (err) { window.alert(err.message); }
    finally { removing = false; homeSelected.clear(); await renderHomeLibraries(); syncWorkspaceNav(); }
  }

  async function cleanupPackIndexedDB(removedIds) {
    if (typeof indexedDB === 'undefined' || !removedIds?.size) return;
    const idSet = new Set([...removedIds].map(String));
    const openExisting = (name) => new Promise(resolve => {
      let existed = true;
      let req;
      try { req = indexedDB.open(name); } catch { return resolve(null); }
      req.onupgradeneeded = () => {
        existed = false;
        try { req.transaction?.abort(); } catch {}
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!existed) { try { db.close(); indexedDB.deleteDatabase(name); } catch {} return resolve(null); }
        resolve(db);
      };
      req.onerror = req.onblocked = () => resolve(null);
    });

    // 1) Clean arthub-voice-library (bindings, blobs, pack_configs)
    const vdb = await openExisting('arthub-voice-library');
    if (vdb) {
      try {
        const stores = ['bindings', 'blobs', 'pack_configs'].filter(s => vdb.objectStoreNames.contains(s));
        if (stores.length) {
          await new Promise(resolve => {
            const tx = vdb.transaction(stores, 'readwrite');
            const blobKeys = [];
            if (stores.includes('pack_configs')) {
              const pc = tx.objectStore('pack_configs');
              for (const pid of idSet) { try { pc.delete(pid); } catch {} }
            }
            if (stores.includes('bindings')) {
              const bs = tx.objectStore('bindings');
              const curReq = bs.openCursor();
              curReq.onsuccess = () => {
                const cur = curReq.result;
                if (!cur) {
                  if (stores.includes('blobs') && blobKeys.length) {
                    const bl = tx.objectStore('blobs');
                    for (const bk of blobKeys) { try { bl.delete(bk); } catch {} }
                  }
                  return;
                }
                const k = String(cur.key || '');
                const pid = k.split('::')[0];
                if (idSet.has(pid)) {
                  const val = cur.value;
                  if (Array.isArray(val?.clips)) {
                    for (const c of val.clips) if (c?.blobKey) blobKeys.push(c.blobKey);
                  }
                  try { cur.delete(); } catch {}
                }
                cur.continue();
              };
            }
            tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
          });
        }
      } catch {} finally { try { vdb.close(); } catch {} }
    }

    // 2) Clean arthub-local-fated overrides matching removed packIds (or all if no libraries remain)
    const fdb = await openExisting('arthub-local-fated');
    if (fdb) {
      try {
        if (fdb.objectStoreNames.contains('overrides')) {
          const remaining = loadLocalLibs();
          await new Promise(resolve => {
            const tx = fdb.transaction('overrides', 'readwrite');
            const st = tx.objectStore('overrides');
            const curReq = st.openCursor();
            curReq.onsuccess = () => {
              const cur = curReq.result;
              if (!cur) return;
              const k = String(cur.key || '');
              const val = cur.value;
              const valPackId = val && val.packId != null ? String(val.packId) : '';
              if (!remaining.length || idSet.has(k) || (valPackId && idSet.has(valPackId))) {
                try { cur.delete(); } catch {}
              }
              cur.continue();
            };
            tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
          });
        }
      } catch {} finally { try { fdb.close(); } catch {} }
    }
  }

  let homeCtxMenuEl = null;
  function closeHomeContextMenu() {
    if (homeCtxMenuEl) {
      homeCtxMenuEl.remove();
      homeCtxMenuEl = null;
    }
  }

  function showHomeContextMenu(lib, x, y, onAppend) {
    closeHomeContextMenu();
    const menu = el('div', { class: 'ah-ctx-menu', role: 'menu' });
    const addItem = (label, iconHtml, danger, handler) => {
      const btn = el('button', {
        type: 'button',
        role: 'menuitem',
        class: 'ah-ctx-item' + (danger ? ' is-danger' : ''),
      }, [
        el('span', { class: 'ah-ctx-ico', html: iconHtml }),
        el('span', { text: label }),
      ]);
      btn.addEventListener('click', e => {
        e.stopPropagation();
        closeHomeContextMenu();
        handler();
      });
      menu.appendChild(btn);
    };
    addItem('打开资源库', LIB_ICONS.folder || '', false, () => {
      if (lib._pending) window.location.href = './?game=pack-viewer&pack=' + encodeURIComponent(lib._localId || lib.id);
      else openUserLibrary(lib);
    });
    addItem('追加导入资源', UI_ICONS.plus, false, () => onAppend());
    addItem('重命名', UI_ICONS.edit, false, () => ensureLibDialog().__open(lib));
    addItem('更换封面', UI_ICONS.upload, false, () => {
      const dlg = ensureLibDialog();
      dlg.__open(lib);
      setTimeout(() => {
        const up = dlg.querySelector('.lib-icon-upload-btn');
        up?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        up?.focus();
      }, 60);
    });
    menu.appendChild(el('div', { class: 'ah-ctx-sep', role: 'separator' }));
    addItem('移除资源库', UI_ICONS.trash, true, () => void removeSelectedHomeLibraries([lib]));

    document.body.appendChild(menu);
    const mw = menu.offsetWidth || 176;
    const mh = menu.offsetHeight || 220;
    const left = Math.max(8, Math.min(x, window.innerWidth - mw - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - mh - 8));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    homeCtxMenuEl = menu;
    menu.querySelector('button')?.focus({preventScroll:true});
  }

  let homeGlobalBound = false;
  function bindHomeGlobalShortcuts() {
    if (homeGlobalBound) return;
    homeGlobalBound = true;
    document.addEventListener('click', () => closeHomeContextMenu());
    document.addEventListener('scroll', () => closeHomeContextMenu(), true);
    const activeTools = () => {
      const tools = document.querySelector('#offline-lib-section .ah-library-tools');
      return tools?.getClientRects().length ? tools : null;
    };
    window.__arthubCloseHomeTools = () => activeTools()?.dismiss() || false;
    const outside = e => {
      if (!e.target.closest('#offline-home-more,#offline-home-menu')) {
        const tools = activeTools();
        tools?.closeMenu();
        if (tools && !tools.contains(e.target) && !tools.querySelector('.ah-library-search').value)
          tools.setSearchOpen(false);
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', (e) => {
      if (e.isComposing || document.querySelector('dialog[open],#arthub-mobile-import-dialog')) return;
      if (e.key === 'Escape') {
        if (homeCtxMenuEl) { closeHomeContextMenu(); return; }
        if (window.__arthubCloseHomeTools()) e.preventDefault();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        const tools = activeTools();
        if (tools) {
          e.preventDefault();
          tools.openSearch();
        }
      }
    });

    // 桌面端拖放导入蒙层
    if (!isMobileRuntime()) {
      let dragDepth = 0;
      let overlay = null;
      const ensureOverlay = () => {
        if (overlay) return overlay;
        overlay = el('div', { class: 'ah-drop-overlay', hidden: true }, [
          el('div', { class: 'ah-drop-box' }, [
            el('div', { class: 'ah-drop-ico', html: UI_ICONS.upload }),
            el('strong', { text: '松手即可导入文件夹或 ZIP 资源包' }),
            el('span', { text: '支持 Spine 3.8–4.2 与 Live2D Cubism 4，原文件保留在本地' }),
          ]),
        ]);
        document.body.appendChild(overlay);
        return overlay;
      };
      window.addEventListener('dragenter', (e) => {
        if (draggingLibId || !e.dataTransfer?.types?.includes('Files')) return;
        dragDepth++;
        ensureOverlay().hidden = false;
      });
      window.addEventListener('dragover', (e) => {
        if (draggingLibId || !e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
      });
      window.addEventListener('dragleave', () => {
        if (dragDepth > 0) dragDepth--;
        if (dragDepth === 0 && overlay) overlay.hidden = true;
      });
      window.addEventListener('drop', (e) => {
        if (draggingLibId) return;
        dragDepth = 0;
        if (overlay) overlay.hidden = true;
        const files = e.dataTransfer?.files;
        if (!files || !files.length) return;
        e.preventDefault();
        if (typeof window.__arthubOpenAddLib === 'function') {
          void window.__arthubOpenAddLib('auto', openUserLibrary, '');
        }
      });
    }
  }

  function guardDarkCoverImg(img, fallbackIconHtml) {
    img.addEventListener('load', () => {
      try {
        const w = 16, h = 10;
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) {
          sum += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
        }
        const avg = sum / (w * h);
        if (avg < 8) {
          const parent = img.parentElement;
          if (parent) {
            img.remove();
            parent.appendChild(el('div', { class: 'lib-poster-fallback', html: fallbackIconHtml }));
            parent.closest('.lib-card')?.classList.replace('has-cover', 'no-cover');
          }
        }
      } catch { /* cross-origin or tainted canvas noop */ }
    }, { once: true });
  }

  // 仅为进入视野的卡片读取本地预览，避免首屏阻塞在整库扫描上。
  let homePass = 0;
  let pendingCovers;
  const homeFilterKey = 'arthub.homeFilter.v1';
  function homeCount(lib, packs, layout) {
    const cached = localStorage.getItem('arthub.modelCount.v1.' + lib.id);
    if (cached !== null && Number.isFinite(Number(cached))) return Number(cached);
    const total = libsApi.ids(lib.id).reduce((n,id) => n + Number(packs.get(id)?.modelCount || 0), 0);
    return Math.max(0, total + (layout?.moved?.length || 0) - (layout?.hidden?.length || 0));
  }
  async function renderHomeLibraries() {
    const pass = ++homePass;
    const main = $('.home-main');
    if (!main) return;
    bindHomeGlobalShortcuts();

    let section = document.getElementById('offline-lib-section');
    if (!section) {
      section = el('section', { id: 'offline-lib-section', class: 'offline-lib-section' });

      const leftHead = el('div', { class: 'offline-sec-left' }, [
        el('h2', { id: 'offline-home-title', class: 'offline-sec-title', text: '我的资源库' }),
        el('span', { id: 'offline-lib-count', text: '' }),
      ]);

      const grid = el('div', { id: 'offline-lib-grid', class: 'offline-lib-grid', 'data-view': 'large' });

      // 重绘首页时复用视图切换器，保留当前选择。
      const viewSwitch = el('div', { id: 'offline-view-switch', class: 'offline-view-switch', role: 'group', 'aria-label': '首页视图切换' });
      const modes = [
        { id: 'list', label: '列表', icon: UI_ICONS.viewList },
        { id: 'compact', label: '紧凑', icon: UI_ICONS.viewCompact },
        { id: 'large', label: '大图', icon: UI_ICONS.viewLarge },
      ];
      let curMode = localStorage.getItem(STORAGE_HOME_VIEW) || 'large';
      if (!modes.some(m => m.id === curMode)) curMode = 'large';
      grid.dataset.view = curMode;

      const applyMode = (mode) => {
        curMode = mode;
        grid.dataset.view = mode;
        try { localStorage.setItem(STORAGE_HOME_VIEW, mode); } catch {}
        $all('.ovs-btn', viewSwitch).forEach(b => {
          const on = b.dataset.mode === mode;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', String(on));
        });
      };

      modes.forEach(m => {
        const btn = el('button', {
          type: 'button',
          class: 'ovs-btn' + (m.id === curMode ? ' is-active' : ''),
          'data-mode': m.id,
          'aria-pressed': String(m.id === curMode),
          title: m.label, 'aria-label': m.label,
        }, [
          el('span', { class: 'ovs-ico', html: m.icon }),
          el('span', { class: 'ovs-txt', text: m.label }),
        ]);
        btn.addEventListener('click', () => applyMode(m.id));
        viewSwitch.appendChild(btn);
      });

      // 底部悬浮操作条：仅在管理/多选态出现，专职批量操作
      const selectBar = el('div', { id: 'offline-home-select-bar', class: 'offline-home-select-bar', hidden: true });
      const selectCount = el('span', { id: 'offline-home-select-count', class: 'ohs-info', 'aria-live':'polite', text: '点击卡片选择项目' });
      const selectActions = el('div', { class: 'ohs-actions' });

      const selectAllBtn = el('button', {
        id: 'offline-home-select-all',
        type: 'button',
        class: 'ohs-btn',
        text: '全选',
      });
      const editSelectedBtn = el('button', {
        id: 'offline-home-selected-edit',
        type: 'button',
        class: 'ohs-btn',
        title: '重命名选中的资源库',
        disabled: true,
      }, [
        el('span', { class: 'ohs-ico', html: UI_ICONS.edit }),
        el('span', { text: '重命名' }),
      ]);
      const coverSelectedBtn = el('button', {
        id: 'offline-home-selected-cover',
        type: 'button',
        class: 'ohs-btn',
        title: '更换选中资源库的封面',
        disabled: true,
      }, [
        el('span', { class: 'ohs-ico', html: UI_ICONS.upload }),
        el('span', { text: '换封面' }),
      ]);
      const deleteSelectedBtn = el('button', {
        id: 'offline-home-selected-delete',
        type: 'button',
        class: 'ohs-btn is-danger',
        title: '移除选中的资源库',
        disabled: true,
      }, [
        el('span', { class: 'ohs-ico', html: UI_ICONS.trash }),
        el('span', { text: '移除' }),
      ]);
      const doneEditBtn = el('button', {
        id: 'offline-home-edit-done',
        type: 'button',
        class: 'ohs-btn is-primary',
        text: '完成',
      });

      const setEditMode = (on) => {
        homeEditMode = !!on;
        homeSelected.clear();
        section.classList.toggle('is-editing', homeEditMode);
        renderHomeLibraries();
      };
      section.__setEditMode = setEditMode;

      selectAllBtn.addEventListener('click', () => {
        if (homeSelected.size === homeRenderedLibs.length) homeSelected.clear();
        else homeRenderedLibs.forEach(l => homeSelected.add(l.id));
        $all('.lib-poster', grid).forEach(card => {
          const on = homeSelected.has(card.dataset.libId);
          card.classList.toggle('is-selected', on);
          card.setAttribute('aria-pressed', String(on));
        });
        updateHomeSelectBar();
      });
      editSelectedBtn.addEventListener('click', () => editSelectedHomeLibrary(false));
      coverSelectedBtn.addEventListener('click', () => editSelectedHomeLibrary(true));
      deleteSelectedBtn.addEventListener('click', () => removeSelectedHomeLibraries());
      doneEditBtn.addEventListener('click', () => setEditMode(false));

      const stepButton = (step, text) => {
        const btn = el('button',{type:'button', class:'ohs-btn', 'data-step':step, text, title:'切换为手动排序并' + text});
        btn.onclick = () => {
          const [lib] = homeSelectedLibs();
          if (lib && homeSelected.size === 1) moveLibraryStep(lib.id, step);
        };
        return btn;
      };
      selectActions.append(selectAllBtn, stepButton(-1,'前移'), stepButton(1,'后移'), editSelectedBtn, coverSelectedBtn, deleteSelectedBtn, doneEditBtn);
      selectBar.append(selectCount, selectActions);

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && homeEditMode && !document.querySelector('dialog[open], .offline-modal:not([hidden])')) {
          setEditMode(false);
        }
      });

      const titleRow = el('div', { class: 'offline-sec-head' }, [leftHead]);
      section.__viewSwitch = viewSwitch;
      section.append(titleRow, grid, selectBar);
      main.appendChild(section);
    }

    const rawLibs = await fetchServerPacks();
    if (pass !== homePass) return;
    const byId = new Map(rawLibs.map(p => [p.id,p]));
    const layouts = safeParse(localStorage.getItem('arthub.catalogLayout.v1'), {}) || {};
    const libs = applyHomeOrdering(buildHomeLibraryList(rawLibs).map(lib => ({
      ...lib, modelCount: homeCount(lib, byId, layouts[lib.id])
    })));
    homeRenderedLibs = libs;
    for (const id of Array.from(homeSelected)) {
      if (!libs.some(lib => lib.id === id)) homeSelected.delete(id);
    }
    if (!libs.length && homeEditMode) {
      homeEditMode = false;
      homeSelected.clear();
      section.classList.remove('is-editing');
      updateHomeSelectBar();
    }

    const homeTitle = document.getElementById('offline-home-title');
    if (homeTitle) homeTitle.textContent = homeEditMode ? '管理资源库' : '我的资源库';
    const grid = document.getElementById('offline-lib-grid');
    const countEl = document.getElementById('offline-lib-count');
    if (countEl) countEl.textContent = libs.length + ' 个本地库';

    pendingCovers?.disconnect();
    pendingCovers = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        pendingCovers.unobserve(entry.target);
        entry.target.loadCover?.();
      }
    }, {rootMargin:'200px'});
    grid.innerHTML = '';
    const recent = libs.find(l => l.id === localStorage.getItem('arthub.recentLibrary'));
    try {
      const sp = JSON.parse(localStorage.getItem('arthub.sitePrefs') || '{}');
      if (sp?.autoResumeLast && recent && !location.search && !sessionStorage.getItem('arthub.autoResumed')) {
        sessionStorage.setItem('arthub.autoResumed', '1');
        openUserLibrary(recent);
        return;
      }
    } catch {}
    section.classList.toggle('ah-empty', !libs.length);
    queueMicrotask(() => window.ArtHubHistory?.home(section, libs, homeEditMode));

    const head = section.querySelector('.offline-sec-head');
    head.querySelector('.ah-library-tools')?.remove();
    const tools = el('div', { class: 'ah-library-tools' });

    const importInto = async (btn, id) => {
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try { await window.__arthubOpenAddLib('auto', openUserLibrary, id); }
      finally { if (btn) btn.disabled = false; }
    };

    const search = el('input', {
      type: 'search',
      class: 'ah-library-search',
      placeholder: '搜索资源库', title: '搜索资源库 (Ctrl+F)',
      'aria-label': '搜索资源库',
    });
    search.hidden = libs.length === 0 || homeEditMode;
    if (!search.hidden) search.value = sessionStorage.getItem(homeFilterKey) || '';
    const finder = el('div',{class:'ah-finder',hidden:search.hidden},[
      el('span',{class:'ah-search-ico','aria-hidden':'true',html:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>'}),
      search, el('kbd',{text:'Ctrl F','aria-hidden':'true'})
    ]);

    const sortSel = el('select', {
      id: 'offline-home-sort',
      class: 'ah-home-sort',
      'aria-label': '资源库排序',
      title: '排序方式',
    }, [
      el('option', { value: 'custom', text: '手动排序' }),
      el('option', { value: 'name', text: '按名称' }),
      el('option', { value: 'recent', text: '最近更新' }),
      el('option', { value: 'color', text: '按颜色' }),
      el('option', { value: 'count', text: '模型最多' }),
    ]);
    sortSel.value = loadHomeSort();
    sortSel.hidden = libs.length === 0;
    sortSel.addEventListener('change', async () => {
      saveHomeSort(sortSel.value);
      tools.closeMenu();
      await renderHomeLibraries();
      document.getElementById('offline-home-more')?.focus({preventScroll:true});
    });

    const viewSwitch = section.__viewSwitch;
    if (viewSwitch) viewSwitch.hidden = libs.length === 0;

    const add = el('button', { type: 'button', class: 'lib-card-add', title:'新建空资源库', 'aria-label':'新建资源库', html: LIB_ICONS.folder + '<span>新建资源库</span>' });
    add.onclick = () => ensureLibDialog().__open(null);

    const pick = el('button', {
      type: 'button',
      class: 'ah-import',
      html: UI_ICONS.plus + '<span>导入<span class="ah-wide">' + (isMobileRuntime() ? '资源' : '文件夹') + '</span></span>',
      title: '从本地文件夹或 ZIP 导入资源库',
    });
    pick.onclick = () => importInto(pick, '');

    const manageBtn = el('button', {
      id: 'offline-edit-trigger',
      type: 'button',
      class: 'ah-manage-btn',
      title: '批量选择、重命名、换封面或移除资源库',
      disabled: !libs.length,
    }, [
      el('span', { class: 'ah-manage-ico', html: UI_ICONS.edit }),
      el('span', { text: '管理资源库' }),
    ]);
    manageBtn.hidden = !libs.length;
    manageBtn.addEventListener('click', () => section.__setEditMode?.(!homeEditMode));

    const more = el('button', {
      id:'offline-home-more', type:'button', title:'更多操作 · 新建、管理、排序和视图',
      'aria-label':'更多资源库操作', 'aria-expanded':'false', 'aria-controls':'offline-home-menu',
      html:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>'
    });
    const menu = el('div', {id:'offline-home-menu', role:'group', 'aria-label':'资源库操作', hidden:true}, [
      el('div', {class:'ah-home-actions'}, [add,manageBtn]),
      el('div', {class:'ah-home-display'}, [
        el('label',{for:'offline-home-sort',text:'排序'}), sortSel,
        el('span',{text:'视图'}), viewSwitch
      ])
    ]);
    tools.closeMenu = (restore = false) => {
      if (menu.hidden) return;
      menu.hidden = true;
      more.setAttribute('aria-expanded', 'false');
      if (restore) more.focus({preventScroll:true});
    };
    more.onclick = () => {
      if (!menu.hidden) return tools.closeMenu(true);
      menu.hidden = false;
      more.setAttribute('aria-expanded','true');
      add.focus({preventScroll:true});
    };
    menu.addEventListener('click', e => {
      if (e.target.closest('button')) tools.closeMenu(true);
    }, true);

    finder.id = 'offline-home-finder';
    const toggle = el('button', {
      type:'button', id:'offline-home-search-toggle', 'aria-label':'搜索', title:'搜索 (Ctrl+F)',
      'aria-controls':finder.id, html:finder.querySelector('.ah-search-ico').innerHTML
    });
    const cancel = el('button', {type:'button', id:'offline-home-cancel-search', text:'取消'});
    tools.setSearchOpen = open => {
      head.classList.toggle('ah-search-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    tools.openSearch = () => {
      tools.closeMenu();
      tools.setSearchOpen(true);
      search.focus();
      search.select();
    };
    toggle.onclick = tools.openSearch;
    search.addEventListener('input', () => tools.setSearchOpen(true));
    search.addEventListener('blur', () => {
      setTimeout(() => {
        if (!search.value.trim() && document.activeElement !== cancel) {
          tools.setSearchOpen(false);
        }
      }, 120);
    });
    cancel.onclick = () => {
      if (search.value) { search.value = ''; search.oninput(); }
      tools.setSearchOpen(false);
      search.blur();
      toggle.focus({preventScroll:true});
    };
    tools.dismiss = () => {
      if (!menu.hidden) tools.closeMenu(true);
      else if (cancel.getClientRects().length || document.activeElement === search) cancel.click();
      else return false;
      return true;
    };
    tools.setSearchOpen(!!search.value);
    tools.append(toggle, finder, cancel, pick, more, menu);
    head.append(tools);

    if (!libs.length) {
      const emptyGuide = el('div', { class: 'ah-empty-guide' }, [
        el('div', { class: 'ah-empty-icon', html: LIB_ICONS.folder }),
        el('h3', { text: '还没有本地资源库' }),
        el('p', {
          text: isMobileRuntime()
            ? '从 ZIP 或文件夹导入模型，随时离线浏览和播放。'
            : '选择本地文件夹，或将文件夹拖到这里。原文件会保留在原处。',
        }),
        el('div', { class: 'ah-empty-tags' }, [
          el('span', { text: 'Spine 3.8 – 4.2' }),
          el('span', { text: 'Live2D Cubism 4' }),
          el('span', { text: '语音与导出' }),
        ]),
        el('div', { class: 'ah-empty-actions' }, [
          el('button', { type: 'button', class: 'ah-import', html: UI_ICONS.plus + '<span>立即导入资源</span>' }),
          el('button', { type: 'button', class: 'lib-card-add', text: '新建空资源库' }),
        ]),
      ]);
      emptyGuide.querySelector('.ah-import').onclick = (e) => importInto(e.currentTarget, '');
      emptyGuide.querySelector('.lib-card-add').onclick = () => ensureLibDialog().__open(null);
      grid.appendChild(emptyGuide);
      updateHomeSelectBar();
      return;
    }

    const clearSearch = el('button', {type:'button',text:'清空搜索'});
    const emptySearch = el('div', { class: 'ah-no-results', hidden:true }, [el('strong',{text:'没有匹配的资源库'}),clearSearch]);
    clearSearch.onclick = () => { search.value = ''; search.oninput(); search.focus(); };
    search.oninput = () => {
      if (!homeEditMode) sessionStorage.setItem(homeFilterKey,search.value);
      const term = search.value.trim().toLowerCase();
      let matches = 0;
      grid.querySelectorAll('.lib-poster').forEach((card, i) => {
        card.hidden = !libs[i].name.toLowerCase().includes(term);
        if (!card.hidden) matches++;
      });
      emptySearch.hidden = !!matches || !term;
      if (countEl && !homeEditMode && libs.length) countEl.textContent = term ? matches + ' 个匹配' : libs.length + ' 个本地库';
    };

    libs.forEach((lib) => {
      const coverSrc = lib.customIcon || lib.coverUrl || '';
      const selected = homeSelected.has(lib.id);
      const card = el('article', {
        class: 'lib-card lib-poster' + (coverSrc ? ' has-cover' : ' no-cover') + (homeEditMode ? ' is-editing' : '') + (selected ? ' is-selected' : ''),
        'data-lib-id': lib.id,
        tabindex: '0',
        role: 'button',
        title: homeEditMode ? '点击选择，拖动调整顺序' : lib.name,
        draggable: homeEditMode ? 'true' : 'false',
        'aria-pressed': String(selected),
      });
      card.style.setProperty('--card-glow', lib.accent || 'var(--ui-accent,#efab77)');

      // 右键快捷菜单（桌面端）
      card.addEventListener('contextmenu', e => {
        e.preventDefault();
        if (homeEditMode || e.pointerType === 'touch' || lpTimer) return;
        showHomeContextMenu(lib, e.clientX, e.clientY, () => importInto(null, lib.id));
      });

      // 移动端长按进入多选管理态
      let lpTimer = null;
      card.addEventListener('touchstart', e => {
        if (homeEditMode || e.touches.length !== 1 || e.target.closest('button')) return;
        lpTimer = setTimeout(() => {
          lpTimer = null;
          suppressLibClick = true;
          section.__setEditMode?.(true);
          homeSelected.add(lib.id);
          const refreshed = grid.querySelector(`.lib-poster[data-lib-id="${CSS.escape(lib.id)}"]`);
          if (refreshed) {
            refreshed.classList.add('is-selected');
            refreshed.setAttribute('aria-pressed', 'true');
          }
          updateHomeSelectBar();
          setTimeout(() => { suppressLibClick = false; }, 250);
        }, 520);
      }, { passive: true });
      const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
      card.addEventListener('touchend', cancelLp, { passive: true });
      card.addEventListener('touchmove', cancelLp, { passive: true });
      card.addEventListener('touchcancel', cancelLp, { passive: true });

      if (homeEditMode) {
        card.addEventListener('dragstart', e => {
          draggingLibId = lib.id;
          suppressLibClick = true;
          card.classList.add('is-dragging');
          try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', lib.id); } catch {}
        });
        card.addEventListener('dragend', () => {
          draggingLibId = null;
          card.classList.remove('is-dragging');
          $all('.lib-card.is-drag-over', grid).forEach(n => n.classList.remove('is-drag-over'));
          setTimeout(() => { suppressLibClick = false; }, 80);
        });
        card.addEventListener('dragover', e => {
          if (!draggingLibId || draggingLibId === lib.id) return;
          e.preventDefault();
          card.classList.add('is-drag-over');
        });
        card.addEventListener('dragleave', () => card.classList.remove('is-drag-over'));
        card.addEventListener('drop', e => {
          e.preventDefault();
          card.classList.remove('is-drag-over');
          const from = draggingLibId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
          if (from && from !== lib.id) reorderLibrary(from, lib.id);
        });
      }

      const fallbackSvg = LIB_ICONS[lib.icon] || LIB_ICONS.folder;
      const bg = el('div', { class: 'lib-poster-bg' });
      const fallback = () => {
        bg.replaceChildren(el('div', { class: 'lib-poster-fallback', html: fallbackSvg }));
        card.classList.replace('has-cover', 'no-cover');
      };
      const showCover = src => {
        const img = el('img',{class:'lib-poster-img',alt:'',draggable:'false',loading:'lazy'});
        img.onerror = fallback;
        if (!lib.customIcon) guardDarkCoverImg(img, fallbackSvg);
        img.src = src;
        bg.replaceChildren(img);
        card.classList.replace('no-cover','has-cover');
      };
      if (coverSrc && /^(?:data:image\/|blob:|\/__packs\/)/i.test(coverSrc)) showCover(coverSrc);
      else {
        fallback();
        if (!lib._pending && lib.modelCount > 0) {
          card.loadCover = async () => {
            const first = byId.get(lib.id);
            const preview = first?.modelCount === 1 ? await libsApi.readPreview(lib.id) : null;
            if (!card.isConnected) return;
            if (preview?.cover) return showCover(preview.cover);
            if (first?.thumbCount && isMobileRuntime()) {
              try {
                const res = await fetch('/__packs/' + encodeURIComponent(lib.id) + '/catalog');
                const item = (await res.json()).models?.find(m => m.hasThumb && m.thumbUrl?.startsWith('blob:'));
                if (item && card.isConnected) showCover(item.thumbUrl);
              } catch { /* 保留库图标 */ }
            }
          };
          pendingCovers.observe(card);
        }
      }

      const isRecent = recent?.id === lib.id;

      let actions = null;
      if (!homeEditMode) {
        actions = el('div', { class: 'lib-actions' });
        const moreBtn = el('button', {
          type: 'button',
          class: 'lib-action lib-action-more',
          title: '更多操作（重命名 / 换封面 / 移除）',
          'aria-label': '更多操作',
          text: '⋯',
        });
        moreBtn.addEventListener('click', e => {
          e.stopPropagation();
          const r = moreBtn.getBoundingClientRect();
          showHomeContextMenu(lib, r.right - 160, r.bottom + 6, () => importInto(null, lib.id));
        });
        actions.append(moreBtn);
      }

      const countNum = lib.modelCount;
      const sources = lib._pending ? 0 : libsApi.ids(lib.id).length;
      const name = el('strong', { class: 'lib-poster-title', text: lib.name });
      const meta = el('span', { class: 'ah-lib-meta', text: (countNum ? countNum + ' 个模型' : '空库') + (sources ? ' · ' + sources + ' 个目录' : '') });
      const foot = el('div', { class: 'ah-library-info' }, [name, meta]);
      const end = el('div', { class: 'ah-library-end' });
      if (!homeEditMode) {
        if (isRecent) card.append(el('span', { class: 'ah-recent', text: '最近浏览' }));
        const append = el('button', { type: 'button', class: 'ah-append', title: '导入资源到「' + lib.name + '」', 'aria-label': '导入资源到' + lib.name, html: UI_ICONS.plus + '<span>导入</span>' });
        append.onclick = e => { e.stopPropagation(); void importInto(append, lib.id); };
        end.append(append, actions, el('span', { class: 'ah-open-arrow', 'aria-hidden': 'true', text: '›' }));
      }
      if (isRecent) card.dataset.recent = 'true';
      card.append(bg, foot, end);
      card.addEventListener('click', () => {
        if (suppressLibClick) return;
        if (homeEditMode) {
          if (homeSelected.has(lib.id)) homeSelected.delete(lib.id); else homeSelected.add(lib.id);
          const on = homeSelected.has(lib.id);
          card.classList.toggle('is-selected', on);
          card.setAttribute('aria-pressed', String(on));
          updateHomeSelectBar();
          return;
        }
        if (lib._pending) {
          window.location.href = './?game=pack-viewer&pack=' + encodeURIComponent(lib._localId || lib.id);
          return;
        }
        openUserLibrary(lib);
      });
      card.addEventListener('keydown', e => {
        if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          card.click();
        }
      });
      grid.appendChild(card);
    });

    grid.append(emptySearch);
    search.oninput();

    const oldInter = document.getElementById('offline-interactive-section');
    if (oldInter) oldInter.remove();

    updateHomeSelectBar();
  }

  /* 舞台导航保留回首页的操作，品牌栏只出现在首页。 */
  let syncingNav = false;
  function syncWorkspaceNav() {
    if (syncingNav) return;
    syncingNav = true;
    try {
      const switchBtn = document.getElementById('game-switch');
      if (switchBtn) {
        switchBtn.title = '返回首页';
        switchBtn.setAttribute('aria-label', '返回首页');
        switchBtn.removeAttribute('aria-expanded');
        if (!switchBtn.querySelector('.offline-home-icon')) {
          switchBtn.innerHTML = '<svg class="offline-home-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10 12 3l9 7v10H15v-7H9v7H3Z"/></svg>';
        }
        if (switchBtn.dataset.homeBound !== '1') {
          switchBtn.dataset.homeBound = '1';
          switchBtn.addEventListener('click', e => {
            e.preventDefault();
            e.stopImmediatePropagation();
            window.location.href = './';
          }, true);
        }
      }
      const rail = document.getElementById('game-rail');
      if (rail) rail.hidden = true;
    } finally {
      syncingNav = false;
    }
  }

  function installHrefHoverGuard() {
    const saved = new WeakMap();
    const closestLink = t => (t && t.closest ? t.closest('a') : null);
    const restore = link => {
      if (!link || !link.dataset || link.dataset.offlineHover !== '1') return;
      const href = saved.get(link);
      if (href !== undefined) link.setAttribute('href', href);
      saved.delete(link);
      delete link.dataset.offlineHover;
    };
    document.addEventListener('pointerover', e => {
      const link = closestLink(e.target);
      if (!link || link.dataset.offlineHover === '1') return;
      const href = link.getAttribute('href');
      if (!href || href === '#') return;
      saved.set(link, href);
      link.removeAttribute('href');
      link.dataset.offlineHover = '1';
    }, true);
    document.addEventListener('pointerout', e => {
      const link = closestLink(e.target);
      if (link && !(e.relatedTarget && link.contains(e.relatedTarget))) restore(link);
    }, true);
    document.addEventListener('pointerdown', e => restore(closestLink(e.target)), true);
    document.addEventListener('click', e => restore(closestLink(e.target)), true);
    window.addEventListener('blur', () => $all('a[data-offline-hover="1"]').forEach(restore));
  }

  function start() {
    installHrefHoverGuard();
    initDesktopBridge();
    enhanceWorkspaceTools();
    enhanceSettingsModal();
    maybeAutoCheckUpdate();
    buildLibraryHeader();
    renderHomeLibraries();
    syncWorkspaceNav();
    window.__arthubOpenAddLib = async (engine, onSaved, explicitId) => {
      // 目录页「导入资源」：只弹系统文件夹选择器，不再把首页创建面板搬进来。
      const currentPack = explicitId ?? (() => {
        try {
          const direct = new URL(location.href).searchParams.get('pack');
          if (direct) return direct;
        } catch {}
        // 工作区顶部地址可能不带 pack（workspace 只保留 game=pack-viewer），
        // 真正加载的资源库 id 在 iframe src 里。
        try {
          const frames = Array.from(document.querySelectorAll('#frame-host iframe, iframe'));
          for (const frame of frames) {
            try {
              const pack = new URL(frame.src, location.href).searchParams.get('pack');
              if (pack) return pack;
            } catch {}
          }
        } catch {}
        return '';
      })();
      const locals = loadLocalLibs();
      const localLib = locals.find(l => l.localId === currentPack) || null;
      try {
        let pickCmd = 'pickFolder';
        if (isMobileRuntime()) {
          pickCmd = await chooseMobileImportMode();
          if (!pickCmd) return;
        }
        const path = await pickFolderPath(pickCmd);
        if (!path) return;
        const previous = (await fetchServerPacks()).map(p => ({...p}));
        const primary = localLib?.memberPackId || (localLib ? '' : currentPack);
        const targetName = !primary && localLib?.name || folderBaseName(path);
        const pack = await addPackFromPath(path, {
          name: targetName,
          engine: engine || 'auto',
          icon: (localLib && localLib.icon) || '',
          accent: (localLib && localLib.accent) || '',
          customIcon: (localLib && localLib.customIcon) || ''
        });
        const existing = previous.find(p => p.id === pack.id);
        if (existing) {
          // Native add may update the display name even if the folder already exists.
          await fetch('/__packs/update', { method: 'POST', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({ id: pack.id, name: existing.name, engine: existing.engine,
              icon: existing.icon, accent: existing.accent, customIcon: existing.customIcon }) });
          const same = primary && libsApi.ids(primary).includes(pack.id);
          if (same && libsApi?.unhidePack) {
            const restored = libsApi.unhidePack(primary, pack.id);
            if (restored > 0) {
              if (typeof onSaved === 'function') onSaved({...pack, id: primary});
              else await renderHomeLibraries();
              return;
            }
          }
          window.alert(same ? '这个文件夹已经在当前资源库中。' : '该文件夹已在其他资源库中。如需调整归属，请在目录里选择模型并移动。');
          return;
        }
        if (primary) {
          libsApi.attach(primary, pack.id);
          libsApi?.unhidePack?.(primary, pack.id);
        } else if (localLib) {
          libsApi.bindEmpty(localLib.localId, pack.id);
          libsApi?.unhidePack?.(pack.id, pack.id);
          localLib.memberPackId = pack.id;
          saveLocalLibs(locals);
        } else {
          libsApi?.unhidePack?.(pack.id, pack.id);
        }
        if (typeof onSaved === 'function') onSaved({...pack, id: primary || pack.id});
        else await renderHomeLibraries();
      } catch (err) {
        try { window.alert('导入资源失败：' + ((err && err.message) || err)); } catch {}
      }
    };

    const nav = document.getElementById('game-nav');
    if (nav && typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => {
        if (!syncingNav && !$('.offline-nav-lib', nav)) syncWorkspaceNav();
      }).observe(nav, { childList: true });
    }
  }

  /* ---------- 应用内文件夹浏览器（网页式，替代系统对话框） ---------- */

  const FB_DRIVES = ['C:\\', 'D:\\', 'E:\\', 'F:\\'];

  function fbNormalize(value) {
    let text = String(value || '').trim();
    if (!text) return '';
    text = text.replace(/\//g, '\\').replace(/\\{2,}/g, '\\');
    if (/^[a-zA-Z]:$/.test(text)) text += '\\';
    return text;
  }

  function fbParent(value) {
    const text = fbNormalize(value).replace(/\\+$/, '');
    const cut = text.lastIndexOf('\\');
    if (cut <= 0) return '';
    const up = text.slice(0, cut);
    return /^[a-zA-Z]:$/.test(up) ? up + '\\' : up;
  }

  function fbName(value) {
    const parts = fbNormalize(value).split('\\').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : String(value || '');
  }

  async function fbListOnce(path) {
    const res = await requestNative('mountuserfolder', { path }, 20000).catch(() => null);
    if (!res || !res.ok) return { ok: false, dirs: [], files: 0, error: (res && res.error) || '无法读取该文件夹' };
    const dirs = new Set();
    let files = 0;
    for (const rel of res.files || []) {
      const clean = String(rel).replace(/^[\\/]+/, '');
      files += 1;
      const cut = clean.search(/[\\/]/);
      if (cut > 0) dirs.add(clean.slice(0, cut));
    }
    // 原生命令一次最多给 2500 条文件，且不含目录名：满了就说明这个目录没列全
    const truncated = files >= 2500;
    return {
      ok: true,
      dirs: [...dirs].sort((a, b) => a.localeCompare(b, 'zh-CN')),
      files,
      truncated,
      paths: (res.files || []).slice(0, 600).map(rel => String(rel).replace(/^[\\/]+/, '')),
      error: '',
    };
  }

  // 从已添加的资源库路径推出用户目录，作为默认起点
  let fbUserRoot = '';
  let fbUserRootProbing = null;
  async function fbGuessUserRoot() {
    if (fbUserRoot) return fbUserRoot;
    if (fbUserRootProbing) return fbUserRootProbing;
    fbUserRootProbing = (async () => {
      try {
        const res = await fetch('/__packs', { cache: 'no-store' });
        const list = await res.json();
        for (const pack of list.packs || []) {
          const match = /^([a-zA-Z]:\\Users\\[^\\]+)\\/.exec(String(pack.folderPath || ''));
          if (match) { fbUserRoot = match[1]; return fbUserRoot; }
        }
      } catch {}
      // 没有现成资源库路径时，枚举 C:\Users 找到真实用户目录（跳过公共/系统账户）
      try {
        const home = await fbListOnce('C:\\Users');
        const names = (home.dirs || []).filter(name => !/^(public|default|default user|all users|defaultapppool)$/i.test(name));
        for (const name of names.slice(0, 10)) {
          const probe = await fbListOnce('C:\\Users\\' + name + '\\Desktop');
          if (probe && probe.ok) { fbUserRoot = 'C:\\Users\\' + name; break; }
        }
      } catch {}
      return fbUserRoot;
    })();
    try { return await fbUserRootProbing; }
    finally { fbUserRootProbing = null; }
  }

  async function fbCandidateRoots() {
    const roots = new Set();
    for (const drive of FB_DRIVES) roots.add(drive);
    try {
      const res = await fetch('/__packs', { cache: 'no-store' });
      const list = await res.json();
      for (const pack of list.packs || []) {
        const full = String(pack.folderPath || '');
        const cut = full.replace(/[\\/]+$/, '').lastIndexOf('\\');
        if (cut > 2) {
          roots.add(full.slice(0, cut));
          roots.add(full.replace(/[\\/]+$/, ''));
        }
      }
    } catch {}
    try { await fbGuessUserRoot(); } catch {}
    if (fbUserRoot) {
      roots.add(fbUserRoot);
      roots.add(fbUserRoot + '\\Desktop');
      roots.add(fbUserRoot + '\\Documents');
      roots.add(fbUserRoot + '\\Downloads');
      // 常见情况：资源包放在「桌面 / 文档 / 下载」的下一层文件夹里
      for (const sub of ['Desktop', 'Documents', 'Downloads']) {
        try {
          const info = await fbListOnce(fbUserRoot + '\\' + sub);
          if (info && info.ok) {
            for (const dir of (info.dirs || []).slice(0, 60)) roots.add(fbUserRoot + '\\' + sub + '\\' + dir);
          }
        } catch {}
      }
    }
    return [...roots];
  }

  // 在某个根目录的递归文件清单里，寻找与所选目录同名、且包含样本文件的文件夹
  async function fbSearchRootForDir(root, rootName, sample) {
    const base = fbNormalize(root).replace(/\\+$/, '');
    if (!base || !rootName) return null;
    const info = await fbListOnce(base);
    if (!info || !info.ok) return null;
    const rels = (info.paths || []).map(rel => String(rel).replace(/\\/g, '/'));
    const wanted = String(rootName).toLowerCase();
    const dirs = new Set();
    for (const rel of rels) {
      const segs = rel.split('/').filter(Boolean);
      // 去掉文件名部分，收集所有层级目录路径
      for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join('/'));
    }
    for (const dir of dirs) {
      const last = dir.split('/').pop() || '';
      if (last.toLowerCase() !== wanted) continue;
      const prefix = dir + '/';
      const matched = sample.every(item => rels.some(rel => rel === prefix + String(item).replace(/\\/g, '/')));
      if (matched) return base + '\\' + dir.replace(/\//g, '\\');
    }
    return null;
  }

  async function resolveFolderPath(rootName, sample) {
    if (!rootName) return null;
    // 直接拼「候选父目录 + 文件夹名」再验证文件清单，
    // 不依赖列父目录（父目录文件多时列不全，会误判为找不到）
    const roots = await fbCandidateRoots();
    const tried = new Set();
    for (const root of roots) {
      const base = fbNormalize(root).replace(/\\+$/, '');
      if (!base) continue;
      const candidate = base + '\\' + rootName;
      const key = candidate.toLowerCase();
      if (tried.has(key)) continue;
      tried.add(key);
      const inner = await fbListOnce(candidate);
      if (!inner.ok) continue;
      const seen = new Set((inner.paths || []).map(rel => String(rel).replace(/\\/g, '/')));
      if (sample.every(rel => seen.has(rel))) return candidate;
    }
    // 更深的目录层级：在用户目录 / 桌面 / 文档 / 下载等根目录里递归查找同名文件夹
    const searchRoots = [];
    try { await fbGuessUserRoot(); } catch {}
    if (fbUserRoot) {
      searchRoots.push(fbUserRoot, fbUserRoot + '\\Desktop', fbUserRoot + '\\Documents', fbUserRoot + '\\Downloads');
    }
    for (const drive of FB_DRIVES) searchRoots.push(drive);
    for (const root of searchRoots) {
      try {
        const found = await fbSearchRootForDir(root, rootName, sample);
        if (found) return found;
      } catch {}
    }
    return null;
  }
  // 从浏览器目录选择器的句柄里取样本并反查绝对路径
  async function resolveFromHandle(handle) {
    const sample = [];
    const walk = async (dir, prefix, depth) => {
      for await (const entry of dir.values()) {
        const rel = prefix ? prefix + '/' + entry.name : entry.name;
        if (entry.kind === 'file') {
          if (sample.length < 12) sample.push(rel);
        } else if (depth < 5 && sample.length < 12) {
          await walk(entry, rel, depth + 1);
        }
        if (sample.length >= 12) break;
      }
    };
    try { await walk(handle, '', 0); } catch {}
    return resolveFolderPath(handle.name, sample);
  }

  // 递归读拖进来的文件夹（FileSystemEntry API，不触发任何浏览器的「上传确认」）
  function readDroppedEntry(entry, parentPath, depth, out) {
    return new Promise(resolve => {
      const path = parentPath ? parentPath + '/' + entry.name : entry.name;
      if (entry.isFile) {
        out.push(path);
        return resolve();
      }
      if (!entry.isDirectory || depth > 8 || out.length >= 4000) return resolve();
      const reader = entry.createReader();
      const next = () => reader.readEntries(async batch => {
        if (!batch.length) return resolve();
        for (const child of batch) {
          if (out.length >= 4000) break;
          await readDroppedEntry(child, path, depth + 1, out);
        }
        next();
      }, () => resolve());
      next();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
