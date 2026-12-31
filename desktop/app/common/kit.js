/* ============================================================
   viewer-common/kit.js — 两个 Spine 查看器的共享库 (window.SpineKit)
   兼容 spine-webgl 4.1 与 4.2 运行时(特性检测)。
   依赖: 先于本文件或后于本文件加载 spine 运行时均可(调用时才取 window.spine)。
   ============================================================ */
(() => {
  'use strict';
  const K = {};
  // The active player supplies actions and reads its current model and favorite store.
  K.navigation = {
    changed() { window.dispatchEvent(new Event('arthub-viewer-navigation')); },
    requestLibrary() {
      const event = new Event('arthub-open-directory', {cancelable: true});
      if (window.dispatchEvent(event)) this.openLibrary?.();
    },
  };
  K.inWorkspace = window.frameElement?.dataset?.workspace === 'viewer';
  const originalOnly = window.document?.documentElement?.dataset.framing === 'original';
  const framingModeFromURL = () => {
    if (originalOnly) return 'original';
    const param = new URLSearchParams(window.location?.search || '').get('framing');
    if (param === 'original' || param === 'fit' || param === 'cover') return param;
    try {
      const prefs = JSON.parse(localStorage.getItem('arthub.sitePrefs'));
      // A standalone viewer can load before the workspace preference editor.
      if (prefs && typeof prefs === 'object' && !Array.isArray(prefs) && !prefs.framingCoverV1) {
        if (prefs.stageFraming === 'fit') prefs.stageFraming = 'cover';
        prefs.framingCoverV1 = true;
        try { localStorage.setItem('arthub.sitePrefs', JSON.stringify(prefs)); } catch {}
      }
      const saved = prefs?.stageFraming;
      if (saved === 'original' || saved === 'fit' || saved === 'cover') return saved;
    } catch {}
    return 'cover';
  };
  let framingMode = framingModeFromURL();
  let originalFraming = framingMode === 'original';
  let updateFraming;
  const framingListeners = new Set();
  const notifyFraming = (original) => {
    for (const fn of framingListeners) {
      try { fn(original, framingMode); } catch {}
    }
  };
  window.addEventListener('popstate', () => {
    const nextMode = framingModeFromURL();
    const original = nextMode === 'original';
    if (nextMode === framingMode && original === originalFraming) return;
    framingMode = nextMode;
    originalFraming = original;
    updateFraming?.(original);
    notifyFraming(original);
  });
  K.framing = {
    get mode() { return originalFraming ? 'original' : framingMode; },
    get original() { return originalFraming || !!K.crop?.originalForCurrent; },
    refresh() { K.stageFramingMenuItem?.(); updateFraming?.(this.original); },
    setMode(next) {
      if (originalOnly) return;
      const mode = next === 'original' || next === 'fit' || next === 'cover' ? next : 'cover';
      const targetOrig = mode === 'original';
      if (mode === framingMode && targetOrig === originalFraming) return;
      framingMode = mode;
      originalFraming = targetOrig;
      const url = new URL(window.location.href);
      if (originalFraming) url.searchParams.set('framing', 'original');
      else url.searchParams.delete('framing');
      window.history.replaceState(window.history.state, '', url);
      K.stageFramingMenuItem?.();
      updateFraming?.(originalFraming);
      notifyFraming(originalFraming);
    },
    setOriginal(next) {
      if (originalOnly) return;
      const target = !!next;
      if (target === originalFraming) return;
      originalFraming = target;
      if (target) framingMode = 'original';
      else if (framingMode === 'original') framingMode = 'cover';
      const url = new URL(window.location.href);
      if (originalFraming) url.searchParams.set('framing', 'original');
      else url.searchParams.delete('framing');
      window.history.replaceState(window.history.state, '', url);
      K.stageFramingMenuItem?.();
      updateFraming?.(originalFraming);
      notifyFraming(originalFraming);
    },
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      framingListeners.add(fn);
      return () => framingListeners.delete(fn);
    },
    menuItem({ onChange, disabled = false } = {}) {
      if (originalOnly) return null;
      updateFraming = onChange;
      return {
        label: '原始画面（未裁切）',
        checked: originalFraming,
        disabled,
        fn() {
          originalFraming = !originalFraming;
          if (originalFraming) framingMode = 'original';
          else if (framingMode === 'original') framingMode = 'cover';
          const url = new URL(window.location.href);
          if (originalFraming) url.searchParams.set('framing', 'original');
          else url.searchParams.delete('framing');
          window.history.replaceState(window.history.state, '', url);
          onChange?.(originalFraming);
          notifyFraming(originalFraming);
        },
      };
    },
  };
  // Smart cover fit helper: fills desktop/wide viewports cleanly for
  // full-scene/backdrop artworks while preserving full contain for transparent portraits.
  K.stageFitScale = (viewW, viewH, contentW, contentH, opts = {}) => {
    const vw = Math.max(1, Number(viewW) || 1), vh = Math.max(1, Number(viewH) || 1);
    const cw = Math.max(1, Number(contentW) || 1), ch = Math.max(1, Number(contentH) || 1);
    const containPadding = Number.isFinite(opts.containPadding) ? opts.containPadding : 0.92;
    const containScale = Math.min(vw / cw, vh / ch) * containPadding;
    if (K.framing.mode !== 'cover' || K.framing.original || K.crop?.stageFrame?.()) return containScale;
    const phone = K.inWorkspace ? K.workspacePhone?.matches : matchMedia('(max-width: 720px) and (orientation: portrait)').matches;
    const contentAspect = cw / ch;
    const minAspect = Number.isFinite(opts.coverMinAspect) ? opts.coverMinAspect : 1.15;
    // A portrait drawer can shrink a wide scene to a thumbnail. In smart
    // mode only, preserve more of its previous scale without ever making it
    // larger than the available pre-drawer view. Full fit/crop return above.
    if (phone && K.offlinePortraitWidth && contentAspect >= minAspect) {
      const fullFit = Math.min(K.offlinePortraitWidth / cw, vh / ch) * containPadding;
      return Math.max(containScale, Math.min(fullFit, containScale * 1.8));
    }
    if (phone || vw < vh * 0.95) return containScale;
    const shouldCover = !!opts.hasBackdrop || contentAspect >= minAspect;
    if (!shouldCover) return containScale;
    const coverScale = Math.max(vw / cw, vh / ch);
    return Math.min(coverScale, containScale * 2.35);
  };
  K.stageFitUnits = (viewW, viewH, contentW, contentH, opts = {}) => 1 / Math.max(1e-6, K.stageFitScale(viewW, viewH, contentW, contentH, opts));
  K.autoOpeningEnabled = () => {
    try { return localStorage.getItem('arthub.autoOpeningMotion') !== '0'; } catch { return true; }
  };
  K.pickOpeningAnimation = (names = []) => {
    const list = (Array.isArray(names) ? names : []).map(n => typeof n === 'string' ? n : n?.name).filter(Boolean);
    const priority = [/^login$/i, /^in$/i, /^enter$/i, /^start$/i, /^appear$/i, /^intro$/i, /^opening$/i, /^debut$/i, /^chuchang$/i];
    for (const re of priority) {
      const hit = list.find(n => re.test(n));
      if (hit) return hit;
    }
    return null;
  };
  K.normalizeDragPoint = (x, y, stageEl) => {
    const w = Math.max(1, stageEl?.clientWidth || window.innerWidth || 1920);
    const h = Math.max(1, stageEl?.clientHeight || window.innerHeight || 1080);
    const scale = Math.min(1920 / w, 1080 / h);
    return { x: x * scale, y: y * scale, scale, scaleX: 1920 / w, scaleY: 1080 / h };
  };
  // One vector grid for navigation and playback; no platform-dependent glyphs.
  const uiIconPaths = {
    home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
    undo: '<path d="m9 5-5 5 5 5M4 10h9a6 6 0 0 1 6 6v2"/>',
    back: '<path d="m9 5-7 7 7 7M2 12h20"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18h1.2a2.3 2.3 0 0 0 1.8-3.7 1.6 1.6 0 0 1 1.3-2.6h1.1A3.6 3.6 0 0 0 21 11a9 9 0 0 0-9-8Z"/><circle cx="7.5" cy="10" r=".9" fill="currentColor"/><circle cx="11" cy="6.8" r=".9" fill="currentColor"/><circle cx="16" cy="8" r=".9" fill="currentColor"/><circle cx="7.5" cy="15" r=".9" fill="currentColor"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
    star: '<path d="m12 3 2.8 5.7 6.3.9-4.5 4.4 1.1 6.2-5.7-3-5.7 3 1.1-6.2L3.2 9.6l6.3-.9Z"/>',
    sort: '<path d="M8 3v18m-4-4 4 4 4-4M16 21V3m-4 4 4-4 4 4"/>',
    up: '<path d="M12 21V3m-6 6 6-6 6 6"/>',
    down: '<path d="M12 3v18m-6-6 6 6 6-6"/>',
    chevL: '<path d="m15 18-6-6 6-6"/>',
    chevR: '<path d="m9 18 6-6-6-6"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    controls: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="var(--panel, #111318)"/><circle cx="15" cy="12" r="2" fill="var(--panel, #111318)"/><circle cx="9" cy="18" r="2" fill="var(--panel, #111318)"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    play: '<path d="M7.5 4.5 19 12 7.5 19.5Z" fill="currentColor" stroke="none"/>',
    anim: '<path d="m8 5 11 7-11 7Z"/>',
    animFrame: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16.5l9 5 9-5"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16m4-11h4m-4 6h4"/>',
    edit: '<path d="m15 5 4 4M4 20l4.5-1L20 7.5a2.8 2.8 0 0 0-4-4L4.5 15Z"/>',
    eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="m3 3 18 18M10.5 6.1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3 3.5M6.2 7.4A17 17 0 0 0 2 12s3.5 6 10 6a12 12 0 0 0 4.5-.8M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/>',
    loop: '<path d="m17 3 4 4-4 4M3 11V9a2 2 0 0 1 2-2h16M7 21l-4-4 4-4m14 0v2a2 2 0 0 1-2 2H3"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    move: '<path d="M12 3v18M3 12h18m-12-6 3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/>',
    interact: '<path d="M8 12V5a2 2 0 0 1 4 0v5m0-2a2 2 0 0 1 4 0v3m0-1a2 2 0 0 1 4 0v5c0 4-2 6-6 6h-1c-2 0-3-1-4-2l-5-6a2 2 0 0 1 3-2l1 1Z"/>',
    more: '<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
    settings: '<path d="M10 3h4l.7 2.1 2 .8 2-.9 2.8 2.8-.9 2 .8 2 2.1.7v4l-2.1.7-.8 2 .9 2-2.8 2.8-2-.9-2 .8-.7 2.1h-4l-.7-2.1-2-.8-2 .9-2.8-2.8.9-2-.8-2-2.1-.7v-4l2.1-.7.8-2-.9-2L5.3 5l2 .9 2-.8.7-2.1z" transform="translate(2 1) scale(.83)"/><circle cx="12" cy="12" r="3"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3.5"/>',
    video: '<rect x="3" y="6" width="13" height="13" rx="2"/><path d="m16 10 5-3v11l-5-3z"/>',
    export: '<path d="M12 3v12m-4-4 4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    volume: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
    volumeOff: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m22 9-6 6m0-6 6 6"/>',
    focus: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  };
  K.uiIcon = (name, size = 18, filled = false) => uiIconPaths[name]
    ? '<svg class="arthub-icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="' + (filled ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + uiIconPaths[name] + '</svg>' : '';
  K.setUiIcon = (node, name, label = '') => {
    if (!node) return;
    const key = name + ':' + label;
    if (node.dataset.uiIcon !== key || !node.querySelector('svg.arthub-icon') || (label && node.querySelector('.arthub-action-label')?.textContent !== label)) {
      node.innerHTML = K.uiIcon(name) + (label ? '<span class="arthub-action-label">' + K.esc(label) + '</span>' : '');
      node.dataset.uiIcon = key;
    }
  };
  const displayOverrides = window.ArtHubDisplayOverrides || { get: () => null, apply: (_source, entry) => entry };

  // ---------- Store: localStorage 封装 ----------
  // 部件显隐只作用于当前 Skeleton，但旧版会把 hiddenMap 按资源 ID 长期保存。
  // 资源更新后同名 ID 可能复用旧槽位记录，导致完整资源仍以残缺状态显示。
  // 仅对三个公开查看器做一次状态迁移；不触碰 data/ 下的原始资源。
  const HIDDEN_STATE_MIGRATION = 'visible-assets-20260921';
  const HIDDEN_STATE_PREFIXES = new Set(['bd2', 'nikki', 'majsoul']);
  K.Store = (prefix) => {
    const prefixText = String(prefix || '');
    const key = n => prefixText + ':' + n;
    if (HIDDEN_STATE_PREFIXES.has(prefixText)) {
      try {
        const markerKey = key('hiddenStateMigration');
        if (localStorage.getItem(markerKey) !== JSON.stringify(HIDDEN_STATE_MIGRATION)) {
          localStorage.removeItem(key('hiddenMap'));
          localStorage.setItem(markerKey, JSON.stringify(HIDDEN_STATE_MIGRATION));
        }
      } catch {}
    }
    return {
      get(n, def) {
        try {
          const v = localStorage.getItem(key(n));
          return v == null ? def : JSON.parse(v);
        } catch { return def; }
      },
      set(n, v) { try { localStorage.setItem(key(n), JSON.stringify(v)); } catch {} },
      del(n) { try { localStorage.removeItem(key(n)); } catch {} },
    };
  };

  const animationNames = [
    [/^battle[_ -]?idle(?:[_ -]|\d|$)/i, '战斗待机'],
    [/^(?:special[_ -]?attack|skill)(?:[_ -]|\d|$)/i, '技能'],
    [/^idle(?:[_ -]|\d|$)/i, '待机'],
    [/^attack(?:[_ -]|\d|$)/i, '攻击'],
    [/^(?:pain|damage|hit)(?:[_ -]|\d|$)/i, '受击'],
    [/^(?:death|die)(?:[_ -]|\d|$)/i, '倒下'],
    [/^walk(?:[_ -]|\d|$)/i, '行走'],
    [/^run(?:[_ -]|\d|$)/i, '奔跑'],
    [/^angry(?:[_ -]|\d|$)/i, '生气'],
    [/^(?:delight|happy)(?:[_ -]|\d|$)/i, '开心'],
    [/^sad(?:[_ -]|\d|$)/i, '难过'],
    [/^surprise(?:[_ -]|\d|$)/i, '惊讶'],
    [/^think(?:[_ -]|\d|$)/i, '思考'],
    [/^special(?:[_ -]|\d|$)/i, '特殊动作'],
    [/^expression(?:[_ -]|\d|$)/i, '表情'],
    [/^action(?:[_ -]|\d|$)/i, '动作'],
    [/^talk(?:[_ -]|\d|$)/i, '说话'],
  ];
  K.viewerAnimationLabel = function (name) {
    const text = String(name || '');
    const found = animationNames.find(entry => entry[0].test(text));
    return found ? found[1] : '';
  };

  K.animationMatches = (name, query, label = '') =>
    (name + ' ' + label + ' ' + K.viewerAnimationLabel(name)).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  K.animationTitle = (name, label) => {
    const title = label || K.viewerAnimationLabel(name);
    return title && title !== name ? title + ' · ' + name : name;
  };
  K.frameStepTime = (time, duration, direction, fps = 30) =>
    Math.max(0, Math.min(Math.max(0, duration - 0.000001), time + direction / fps));
  K.exportPrefs = K.Store('export-preferences');
  K.playbackPrefs = K.Store('viewer-playback');
  K.playbackRate = (fallback = 1) => Math.max(0.05, Math.min(3, Number(K.playbackPrefs.get('speed', fallback)) || 1));
  K.adjacentResource = (rows, id, direction) => {
    const index = rows.findIndex(row => String(row.id) === String(id));
    if (index < 0) return null;
    return rows[index + direction] ?? null;
  };
  // ---------- 本地设置迁移（收藏、别名、主题、布局等） ----------
  // 只导出查看器自己使用的 JSON 设置键，不触碰 data/ 下的资源文件。
  const SETTINGS_KEY_RE = /^(?:arthub[.:]|gav:|majsoul:|bd2:|bd2mod:|nikke:|nikki:|azurlane|crosscore|riichicity|export-preferences:|viewer-playback:|png-export:)/;
  K.settings = {
    snapshot() {
      const storage = {};
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key || !SETTINGS_KEY_RE.test(key)) continue;
          const value = localStorage.getItem(key);
          if (value == null) continue;
          try { JSON.parse(value); } catch { continue; }
          storage[key] = value;
        }
      } catch {}
      return { version: 1, exportedAt: new Date().toISOString(), storage };
    },
    download() {
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(this.snapshot(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'game-asset-viewer-settings-' + stamp + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    async importFile(file) {
      if (!file) return 0;
      const data = JSON.parse(await file.text());
      const storage = data && data.storage;
      if (!storage || typeof storage !== 'object' || Array.isArray(storage)) throw new Error('不是查看器设置文件');
      let count = 0;
      for (const [key, value] of Object.entries(storage)) {
        if (!SETTINGS_KEY_RE.test(key) || typeof value !== 'string') continue;
        try { JSON.parse(value); } catch { continue; }
        localStorage.setItem(key, value);
        count++;
      }
      return count;
    },
  };

  // ---------- NIKKE 目录资源的显示分类 ----------
  // 原始索引保持只读。发布索引自带分类；本地旧索引按文件名回退。
  const NIKKE_CATEGORY_LABEL = {
    cutscene: '过场', skill: '技能', battle: '战斗', lobby: '立绘',
    idle: '待机', store: '客户端提取', unknown: '其它',
  };
  // 保留原始文件，但不把非角色、解析失败或缩略图链路无法稳定渲染的条目放进查看器。
  const NIKKE_VIEWER_OMIT_PREFIX = /^(?:favoriteitem_|pirate_ui_deco_monkey_|azxservicetime_)/i;
  // 独立的小游戏素材也可能被发布索引归类为过场。
  const NIKKE_MINIGAME_PREFIX = /^(?:(?:catalog-|chapter\d+_)?mvg|fortheking_monster|foolsday_monster|far_cutscene|icedragonsaga|dessert|(?:catchcoin|climbing|running|smash|stackup)soda|tcr)_/i;
  const NIKKE_VIEWER_OMIT_IDS = new Set([
    // Atlas references point to pages/sequence frames that are absent from the extracted atlas.
    'EventScene_Chap_22_06', 'EventScene_Main_01_02', 'c160_skillcut', 'c112_01',
    'c250_00', 'c282_00', 'c800_00', 'c800_01', 'c802_00', 'c803_00', 'c804_00',
    'c909_00', 'c919_00', 'c928_00', 'c937_00', 'c131_aim_01', 'c330_aim_00',
    'c392_cover_00', 'c550_aim_00', 'c801_aim_00', 'c802_aim_00', 'c802_cover_00',
    // Known incomplete catalog-only entries retained in the source index for auditability.
    'c102_00_skillcut', 'c210_00_skillcut',
    // Independent scene layers and props are still available to their compositions.
    'Chapter4_Glass_Back2', 'Chapter4_Glass_Front',
    'ce009_skill_01', 'ce009_skill_02', 'ce009_skill_03', 'mecha_shifty',
    'c915_00', 'c931_00', 'c931_01', 'c945_00', 'c976_00', 'c984_00', 'c984_01',
    'c999_00', 'dummy_aim_00', 'dummy_cover_00',
    'c017_01_bg', 'c017_02_bg', 'c103_00_bg', 'c105_00_bg', 'c262_01_bg',
    'c441_00_bg', 'c450_03_bg', 'c451_03_bg', 'c511_03_bg', 'c513_03_bg', 'c513_03_fg',
    'c515_00_bg', 'c515_00_fg', 'c580_01_bg', 'c582_01_bg', 'c582_01_fg',
    'c600_00_bg', 'c601_00_bg', 'c870_02_bg', 'c870_02_fg',
    'c871_00_bg', 'c871_01_bg', 'c871_02_bg', 'c872_00_bg',
  ]);
  K.shouldOmitNikkeViewerEntry = (entry) => {
    const id = String(entry && entry.id || '');
    return entry?.resourceType === 'catalog' || NIKKE_VIEWER_OMIT_PREFIX.test(id)
      || NIKKE_MINIGAME_PREFIX.test(id) || NIKKE_VIEWER_OMIT_IDS.has(id);
  };
  K.classifyNikkeCatalog = (entry) => {
    if (!entry || entry.type !== 'catalog') return null;
    let type = String(displayOverrides.get('nikki', entry.id)?.resourceType || entry.resourceType || '').toLowerCase();
    if (!type) {
      const id = String(entry.id || '');
      if (/skillcut|(?:^|[_-])(?:skill|burst)(?:[_-]|$)/i.test(id)) type = 'skill';
      else if (/(?:^|[_-])(?:aim|cover|battle|attack|combat)(?:[_-]|$)/i.test(id)) type = 'battle';
      else if (/^c\d{3,4}_\d{2}(?:$|_lobby)|lobby|standing|portrait/i.test(id)) type = 'lobby';
    }
    if (!['skill', 'battle', 'lobby'].includes(type)) type = 'unknown';
    return { type, label: NIKKE_CATEGORY_LABEL[type] };
  };
  K.decorateNikkeIndex = (data) => {
    if (!data || !Array.isArray(data.characters)) return data;
    let changed = false;
    const characters = data.characters.reduce((out, originalEntry) => {
      const entry = displayOverrides.apply('nikki', originalEntry);
      if (entry !== originalEntry) changed = true;
      if (K.shouldOmitNikkeViewerEntry(entry) && !/^core-\d+$/.test(entry.burst?.key || '')) {
        changed = true;
        return out;
      }
      const category = K.classifyNikkeCatalog(entry);
      if (!category) {
        out.push(entry);
        return out;
      }
      changed = true;
      const source = String(entry.source || 'NIKKE core catalog via ndb VFS')
        .replace(/\s+·\s+(过场|技能|战斗|立绘|待机|客户端提取|其他|其它)$/, '');
      out.push({
        ...entry,
        type: category.type,
        category: category.label,
        source: source + ' · ' + category.label,
      });
      return out;
    }, []);
    return changed ? { ...data, characters } : data;
  };

  // cutscene.html 会从 ../nikki_chars.json 读取索引；在 fetch 层装饰后，
  // 现有页面的类型 chips、卡片标签和文本搜索都能直接复用，无需改动原页面。
  if (!window.__gavNikkeIndexDecorator) {
    window.__gavNikkeIndexDecorator = true;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      let path = '';
      try { path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname; } catch {}
      const target = /\/nikki\/nikki_chars\.json$/i.test(path);
      return nativeFetch(input, init).then(async (response) => {
        if (!target || !response.ok) return response;
        try {
          const data = await response.clone().json();
          const decorated = K.decorateNikkeIndex(data);
          if (decorated === data) return response;
          const headers = new Headers(response.headers);
          headers.delete('content-encoding');
          headers.delete('content-length');
          headers.set('content-type', 'application/json; charset=utf-8');
          return new Response(JSON.stringify(decorated), {
            status: response.status,
            statusText: response.statusText,
            headers,
          });
        } catch { return response; }
      });
    };
  }

  // ---------- 资源名称目录与稳定排序 ----------
  // 名称目录由 scripts/build-asset-catalog.js 根据本地索引生成。它只改变显示层，
  // 不改动原始文件名、URL 或用户导出的资源；目录不存在时仍保留原页面行为。
  const ASSET_CATALOG_FALLBACK = {
    schemaVersion: 'asset-catalog/fallback',
    typeLabels: { cutscene: '剧情 / 过场', skill: '技能动画', battle: '战斗动作', lobby: '立绘 / 大厅', idle: '待机动作', other: '其它', store: '客户端提取', catalog: '目录素材', unknown: '其他资源' },
    typeOrder: { cutscene: 10, skill: 20, battle: 30, lobby: 40, idle: 50, other: 60, store: 80, catalog: 90, unknown: 99 },
    spine: {},
    gallery: { tokenLabels: {}, majsoulCharacterLabels: {}, categoryGroupOrder: [] },
  };
  const catalogFetchBase = window.fetch.bind(window);
  let assetCatalog = ASSET_CATALOG_FALLBACK;
  const assetCatalogReady = (window.ArtHubLibraries || window.ARTHUB_COS_CONFIG?.staticCatalog
    ? Promise.resolve(ASSET_CATALOG_FALLBACK)
    : catalogFetchBase('../../common/asset-catalog.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : ASSET_CATALOG_FALLBACK))
    .then(data => { if (data && typeof data === 'object') assetCatalog = data; return assetCatalog; })
    .catch(() => assetCatalog);
  K.assetCatalogReady = assetCatalogReady;
  K.assetCatalog = () => assetCatalog;

  const assetTypeLabels = () => ({ ...ASSET_CATALOG_FALLBACK.typeLabels, ...(assetCatalog.typeLabels || {}) });
  const assetTypeOrder = () => ({ ...ASSET_CATALOG_FALLBACK.typeOrder, ...(assetCatalog.typeOrder || {}) });
  const naturalAssetCompare = (a, b) => String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  const jsonResponse = (response, data) => {
    const headers = new Headers(response.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    headers.set('content-type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers });
  };
  const embeddedSpineMeta = {};

  K.spineMeta = (source, id) => {
    const map = assetCatalog.spine && assetCatalog.spine[source];
    return (embeddedSpineMeta[source] && embeddedSpineMeta[source][String(id)]) || (map && map[String(id)]) || null;
  };

  K.decorateAssetIndex = (data, source) => {
    if (!data || !Array.isArray(data.characters)) return data;
    const labels = assetTypeLabels();
    const map = assetCatalog.spine && assetCatalog.spine[source] || {};
    const embedded = embeddedSpineMeta[source] || (embeddedSpineMeta[source] = {});
    const characters = data.characters.map(entry => {
      const id = String(entry && (entry.id || entry.name) || '');
      const mappedMeta = data.catalogNormalized ? entry : map[id];
      const meta = displayOverrides.apply(source, mappedMeta || entry);
      if (!mappedMeta && meta === entry) return entry;
      embedded[id] = meta;
      if (data.catalogNormalized) return meta;
      const originalName = String(meta.originalName || entry.originalName || entry.name || id);
      const displayName = String(meta.displayName || entry.displayName || originalName);
      const oldSource = String(entry.source || '').replace(/\s+·\s+原名：?[^\n]+$/u, '');
      const displaySource = oldSource && originalName !== displayName
        ? oldSource + ' · 原名: ' + originalName
        : oldSource;
      return {
        ...entry,
        originalName,
        displayName,
        name: displayName,
        characterName: meta.characterName || '',
        characterNameEn: meta.characterNameEn || '',
        characterCode: meta.characterCode || '',
        resourceType: meta.resourceType || entry.type || 'unknown',
        typeLabel: meta.typeLabel || labels[meta.resourceType] || labels.unknown,
        sortName: meta.sortName || displayName,
        sortKey: meta.sortKey || displayName,
        nameConfidence: meta.confidence || 'original-name',
        source: displaySource,
      };
    });
    return { ...data, characters };
  };

  function galleryFrameInfo(rel) {
    const base = String(rel || '').split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    const m = base.match(/^(.+?)_(\d{1,4})$/);
    return m ? { base, stem: m[1], frame: Number(m[2]) } : { base, stem: base, frame: -1 };
  }

  function splitGalleryWords(text) {
    return String(text || '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  }

  K.formatGalleryName = (rel, libId, categoryPath) => {
    const raw = String(rel || '');
    const info = galleryFrameInfo(raw);
    const labels = (assetCatalog.gallery && assetCatalog.gallery.tokenLabels) || {};
    const majsoulLabels = (assetCatalog.gallery && assetCatalog.gallery.majsoulCharacterLabels) || {};
    const bd2Spine = assetCatalog.spine && assetCatalog.spine.bd2 || {};
    let stem = info.stem.replace(/_[a-f0-9]{8}$/i, '');
    const parts = [];
    const char = stem.match(/^(Char|NPC)(?:Map)?0*(\d+)(?:_(.*))?$/i);
    if (char) {
      const kind = /^npc/i.test(char[1]) ? 'NPC' : '角色';
      const code = String(Number(char[2]));
      const code6 = char[2].padStart(6, '0');
      const bd2Meta = libId === 'bd2' && Object.values(bd2Spine).find(meta => meta.characterCode === code6 && meta.characterName);
      const mapped = (libId === 'majsoul' && (majsoulLabels[char[2]] || majsoulLabels[code]))
        || (bd2Meta && bd2Meta.characterName);
      parts.push(mapped || kind + ' ' + code.padStart(4, '0'));
      for (const word of splitGalleryWords(char[3] || '')) {
        const lower = word.toLowerCase();
        if (/^[bfrl]{1,2}$/i.test(word)) parts.push('方向 ' + word.toUpperCase());
        else if (labels[lower]) parts.push(labels[lower]);
        else if (/^\d+$/.test(word)) parts.push(word);
        else parts.push(word);
      }
    } else {
      for (const word of splitGalleryWords(stem)) {
        const lower = word.toLowerCase();
        if (/^[a-f0-9]{8,}$/i.test(word)) continue;
        parts.push(labels[lower] || word);
      }
    }
    let display = parts.filter(Boolean).join(' · ') || info.stem;
    if (info.frame >= 0) display += ' · 第' + info.frame + '帧';
    if (categoryPath && /(?:other|uncategorized)/i.test(categoryPath) && display === info.stem) display = '未分类 · ' + display;
    return {
      displayName: display,
      rawName: info.base,
      sortKey: String(categoryPath || '') + '|' + info.stem + '|' + String(info.frame < 0 ? 0 : info.frame).padStart(5, '0') + '|' + raw,
    };
  };

  K.decorateGalleryFiles = (data, libId) => {
    if (!data || !data.files || typeof data.files !== 'object') return data;
    const files = {};
    for (const [categoryPath, list] of Object.entries(data.files)) {
      files[categoryPath] = (Array.isArray(list) ? list : []).map(file => {
        const meta = K.formatGalleryName(file.rel, libId, categoryPath);
        return { ...file, displayName: meta.displayName, rawName: meta.rawName, sortKey: meta.sortKey };
      }).sort((a, b) => naturalAssetCompare(a.sortKey, b.sortKey));
    }
    return { ...data, files };
  };

  K.decorateGalleryMeta = (data) => {
    if (!data || !Array.isArray(data.libraries)) return data;
    const order = (assetCatalog.gallery && assetCatalog.gallery.categoryGroupOrder) || [];
    const rank = value => { const i = order.indexOf(String(value || '')); return i < 0 ? order.length + 10 : i; };
    const libraries = data.libraries.map(lib => ({
      ...lib,
      categories: Array.isArray(lib.categories) ? lib.categories.map((cat, index) => ({ ...cat, _catalogIndex: index }))
        .sort((a, b) => rank(a.group) - rank(b.group) || naturalAssetCompare(a.path, b.path))
        .map(({ _catalogIndex, ...cat }) => cat) : lib.categories,
    }));
    return { ...data, libraries };
  };

  K.initAssetNamingUI = () => {
    if (document.documentElement.dataset.gavAssetNamingReady) return;
    const spineGrid = document.getElementById('thumbGrid');
    const galleryGrid = document.getElementById('imgGrid');
    if (!spineGrid && !galleryGrid) return;
    document.documentElement.dataset.gavAssetNamingReady = '1';

    const route = location.pathname.split('/').find(part => ['bd2', 'bd2mod', 'nikke', 'nikki', 'majsoul', 'azurlane-interaction', 'crosscore-interaction', 'crosscore', 'gallery'].includes(part)) || '';
    const sourceMap = () => ({ ...(assetCatalog.spine && assetCatalog.spine[route] || {}), ...(embeddedSpineMeta[route] || {}) });
    const galleryContext = () => {
      const params = new URLSearchParams(location.hash.replace(/^#/, ''));
      return { lib: params.get('lib') || '', cat: params.get('cat') || '' };
    };

    let spineSortQueued = false;
    const sortSpineCards = () => {
      if (!spineGrid || K.inWorkspace) return;
      const select = document.querySelector('#filterChips .sort-sel, .sort-sel');
      const savedMode = K.Store(route).get('sortMode', null);
      const mode = select ? select.value : (savedMode || 'default');
      // MaJsoul handles its own page ordering; do not rewrite the visible page.
      if (route === 'majsoul' || route === 'azurlane-interaction' || route === 'crosscore-interaction' || mode === 'name') return;
      const direction = K.Store(route).get('sortDirection', 'asc') === 'desc' ? -1 : 1;
      const map = sourceMap();
      const cards = [...spineGrid.querySelectorAll('.thumb-card')];
      if (cards.length < 2) return;
      const key = card => {
        const id = card.dataset.id || '';
        const meta = map[id];
        return (meta && meta.sortKey) || ('999|' + id);
      };
      const sorted = cards.slice().sort((a, b) => direction * naturalAssetCompare(key(a), key(b)));
      if (sorted.every((card, index) => card === cards[index])) return;
      const frag = document.createDocumentFragment();
      for (const card of sorted) frag.appendChild(card);
      spineGrid.appendChild(frag);
      for (const card of sorted) {
        const meta = map[card.dataset.id || ''];
        const title = card.querySelector('.tn');
        if (title && meta) {
          title.title = '原始名称: ' + (meta.originalName || meta.displayName || '');
          card.dataset.displayName = meta.displayName || '';
        }
      }
    };
    const queueSpineSort = () => {
      if (spineSortQueued) return;
      spineSortQueued = true;
      requestAnimationFrame(() => { spineSortQueued = false; sortSpineCards(); });
    };

    let galleryNameQueued = false;
    const patchGalleryNames = () => {
      if (!galleryGrid) return;
      const { lib, cat } = galleryContext();
      for (const label of galleryGrid.querySelectorAll('.fname')) {
        const raw = label.dataset.gavRaw || (label.getAttribute('title') || label.textContent || '').split('\n')[0];
        if (!raw) continue;
        const meta = K.formatGalleryName(raw, lib, cat);
        if (label.dataset.gavRaw === raw && label.dataset.gavDisplay === meta.displayName) continue;
        label.dataset.gavRaw = raw;
        label.dataset.gavDisplay = meta.displayName;
        label.textContent = meta.displayName;
        label.title = meta.displayName + '\n原始名称: ' + raw;
      }
      const info = document.getElementById('lbInfo');
      if (info && info.textContent && !info.dataset.gavPatched) {
        const raw = info.textContent.split(' · ')[0];
        const meta = K.formatGalleryName(raw, lib, cat);
        if (meta.displayName !== raw) {
          info.textContent = meta.displayName + ' · 原始名称: ' + info.textContent;
          info.dataset.gavPatched = '1';
        }
      }
      const playerTitle = document.getElementById('plTitle');
      if (playerTitle && playerTitle.textContent && playerTitle.dataset.gavRaw !== playerTitle.textContent) {
        const raw = playerTitle.textContent;
        const meta = K.formatGalleryName(raw, lib, cat);
        playerTitle.dataset.gavRaw = raw;
        playerTitle.textContent = meta.displayName;
        playerTitle.title = '原始名称: ' + raw;
      }
    };
    const queueGalleryNames = () => {
      if (galleryNameQueued) return;
      galleryNameQueued = true;
      requestAnimationFrame(() => { galleryNameQueued = false; patchGalleryNames(); });
    };

    if (spineGrid) {
      const observer = new MutationObserver(queueSpineSort);
      observer.observe(spineGrid, { childList: true });
      document.addEventListener('change', event => {
        if (event.target && event.target.matches && event.target.matches('.sort-sel')) queueSpineSort();
      });
    }
    if (galleryGrid) {
      const observer = new MutationObserver(queueGalleryNames);
      observer.observe(galleryGrid, { childList: true, subtree: true, characterData: true });
      const infoObserver = new MutationObserver(queueGalleryNames);
      const info = document.getElementById('lbInfo');
      const title = document.getElementById('plTitle');
      if (info) infoObserver.observe(info, { childList: true, characterData: true });
      if (title) infoObserver.observe(title, { childList: true, characterData: true });
    }
    assetCatalogReady.then(() => { queueSpineSort(); queueGalleryNames(); });
    setTimeout(() => { queueSpineSort(); queueGalleryNames(); }, 300);
  };

  if (!window.__gavAssetCatalogDecorator) {
    window.__gavAssetCatalogDecorator = true;
    const previousFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      let path = '';
      try { path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname; } catch {}
      const spineMatch = path.match(/\/(bd2|bd2mod|nikke|nikki)\/(?:bd2|bd2mod|nikke|nikki)_chars\.json$/i);
      const galleryFilesMatch = path.match(/\/gallery\/index\/gallery_files_([^/]+)\.json$/i);
      const galleryMetaMatch = /\/gallery\/index\/gallery_meta\.json$/i.test(path);
      return previousFetch(input, init).then(async response => {
        if (!response.ok || (!spineMatch && !galleryFilesMatch && !galleryMetaMatch)) return response;
        try {
          const data = await response.clone().json();
          if (!data.catalogNormalized && !window.ARTHUB_COS_CONFIG?.staticCatalog) await assetCatalogReady;
          let decorated = data;
          if (spineMatch) decorated = K.decorateAssetIndex(data, spineMatch[1].toLowerCase());
          else if (galleryFilesMatch) decorated = K.decorateGalleryFiles(data, galleryFilesMatch[1]);
          else if (galleryMetaMatch) decorated = K.decorateGalleryMeta(data);
          return jsonResponse(response, decorated);
        } catch { return response; }
      });
    };
  }

  let nikkeSearchPromise = null;
  const staticSearchIndexes = new Map();
  K.searchStaticCatalog = async (query) => {
    const q = String(query || '').trim().toLowerCase();
    if (q.length < 2) return [];
    const root = K.siteRoot();
    const games = [
    ];
    const settled = await Promise.allSettled(games.map(async game => {
      if (!staticSearchIndexes.has(game.key)) {
        const pending = (game.load ? game.load() : K.fetchJSON(root + game.index)).then(data => game.rows ? game.rows(data) : data.characters || []);
        staticSearchIndexes.set(game.key, pending);
        pending.catch(() => staticSearchIndexes.delete(game.key));
      }
      const characters = await staticSearchIndexes.get(game.key);
      return characters.filter(c => [c.id, c.name, c.label, c.displayName, c.characterName, c.originalName, c.skin, c.skinName, c.title, c.source, c.group, c.searchText].filter(Boolean).join(' ').toLowerCase().includes(q))
        .slice(0, 15).map(c => ({
          group: game.label,
          title: c.displayName || c.label || [c.name, c.skin].filter(Boolean).join(' · ') || c.title || String(c.id),
          sub: c.id,
          url: root + game.page + (game.key === 'majsoul' ? '#sel=' : game.key === 'interaction' ? '?model=' : '?id=') + encodeURIComponent(c.id),
        }));
    }));
    return settled.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  };
  K.searchNikkeCatalog = (query) => {
    const q = String(query || '').trim().toLowerCase();
    if (q.length < 2) return Promise.resolve([]);
    if (!nikkeSearchPromise) {
      nikkeSearchPromise = fetch('../../nikki/nikki_chars.json')
        .then(r => r.ok ? r.json() : { characters: [] })
        .then(data => K.decorateNikkeIndex(data).characters || [])
        .catch(() => []);
    }
    return nikkeSearchPromise.then(characters => characters
      .filter(c => [c.id, c.name, c.source, c.category].filter(Boolean).join(' ').toLowerCase().includes(q))
      .slice(0, 20)
      .map(c => ({
        group: 'NIKKE · ' + (c.category || '其他'),
        title: c.name || c.id,
        sub: c.id,
        url: '../../nikki/viewer/cutscene.html?id=' + encodeURIComponent(c.id),
      })));
  };

  // ---------- 脚本 / 运行时加载 ----------
  K.loadScript = (src) => new Promise((res, rej) => {
    const s = document.createElement('script');
    const timer = setTimeout(() => { s.remove(); rej(new Error('运行库加载超时')); }, 20000);
    s.src = src;
    s.onload = () => { clearTimeout(timer); res(); };
    s.onerror = () => { clearTimeout(timer); s.remove(); rej(new Error('运行库加载失败')); };
    document.head.appendChild(s);
  });

  // 依次尝试多个源,任一成功且 window.spine 可用即返回
  K.loadRuntime = async (sources, okFlag) => {
    if (window.spine && window.spine.SkeletonBinary) return true;
    for (const src of sources) {
      try {
        await K.loadScript(src);
        if (window.spine && window.spine.SkeletonBinary) {
          if (window.spine.GLTexture) window.spine.GLTexture.DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL = true;
          return true;
        }
      } catch {}
    }
    return false;
  };

  // ---------- 多版本运行时共存 ----------
  // 各版本 IIFE 都往全局写 `spine`, 这里逐版本加载后捕获命名空间:
  // K.spineNS['4.0'] / ['4.1'] / ['4.2'], 供不同版本骨骼使用各自的 SkeletonBinary/渲染器。
  K.spineNS = {};
  K.captureSpine = (v) => {
    if (window.spine && window.spine.SkeletonBinary) K.spineNS[v] = window.spine;
  };
  K.loadSpineVersion = async (v, urls) => {
    if (K.spineNS[v]) return true;
    const prev = window.spine;
    for (const url of urls) {
      try {
        // 注意: spine 是 var 声明的全局(不可配置), 严格模式 delete 会抛错; 置空检测即可
        window.spine = null;
        await K.loadScript(url);
        if (window.spine && window.spine.SkeletonBinary) {
          K.spineNS[v] = window.spine;
          window.spine = prev;
          return true;
        }
      } catch {}
    }
    window.spine = prev;
    return false;
  };
  // entry.spineVersion('4.0.64' 等) → 对应命名空间, 缺省回退 4.1
  K.getSpine = (v) => {
    if (v) {
      const m = String(v).match(/^(\d+)\.(\d+)/);
      if (m && K.spineNS[m[1] + '.' + m[2]]) return K.spineNS[m[1] + '.' + m[2]];
    }
    return K.spineNS['4.1'] || window.spine || K.spineNS[Object.keys(K.spineNS)[0]] || null;
  };

  // ---------- GL ----------
  K.createGL = (canvas, ns, { premultipliedAlpha = false } = {}) => {
    try {
      const sp = ns || window.spine;
      if (!sp) return null;
      const attributes = { alpha: true, premultipliedAlpha, preserveDrawingBuffer: true };
      const raw = canvas.getContext('webgl', attributes) || canvas.getContext('experimental-webgl', attributes);
      if (!raw) return null;
      if (sp.GLTexture) sp.GLTexture.DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL = true;
      const mgl = new sp.ManagedWebGLRenderingContext(raw);
      const renderer = new sp.SceneRenderer(canvas, mgl);
      return { mgl, renderer };
    } catch (e) { console.error(e); return null; }
  };

  K.resizeCanvas = (canvas, renderer) => {
    const w = Math.max(1, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1)));
    const h = Math.max(1, Math.round(canvas.clientHeight * (window.devicePixelRatio || 1)));
    canvas.width = w; canvas.height = h;
    if (renderer) {
      try { renderer.resize(window.spine.ResizeMode ? window.spine.ResizeMode.Expand : undefined); } catch {}
    }
  };

  // canvas buffer 已被外部改为目标尺寸(如高清导出)后,同步 viewport 与相机。
  // 不能用 renderer.resize():它会按 clientWidth×dpr 把 buffer 重置回去。
  K.syncRendererSize = (canvas, mgl, renderer) => {
    const raw = (mgl && mgl.gl) || mgl;
    if (raw && raw.viewport) raw.viewport(0, 0, canvas.width, canvas.height);
    if (renderer && renderer.camera && renderer.camera.setViewport) {
      renderer.camera.setViewport(canvas.width, canvas.height);
      renderer.camera.update();
    }
  };

  K.parseColor = (hex, fallback) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return fallback || [0.09, 0.1, 0.13];
    const n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };

  // Solve constraints in authored coordinates, then apply the viewer transform.
  // Spine 4.1 single-bone IK (OnlyTranslation/NoScale + compress/stretch)
  // compares a world-space target distance with a local bone length. Feeding
  // viewport zoom into that solve changes the pose, especially chained legs.
  // Keep local/applied poses and skeleton data untouched; hit tests, debug
  // drawing, meshes and clipping all consume the same transformed bone matrices.
  // Only active bones are updated by Spine and drawn by the renderer — re-scale
  // inactive bones too and their stale world matrices get multiplied again.
  K.updateWorldTransform = (skeleton, physics) => {
    const { x, y, scaleX, scaleY } = skeleton;
    const runtimeVersion = String(skeleton.data?.version || '').match(/^\d+\.\d+/)?.[0];
    const step = physics ?? K.spineNS[runtimeVersion]?.Physics?.update ?? (skeleton.updateWorldTransform.length >= 1 ? (K.spineNS['4.2']?.Physics?.update ?? 2) : undefined);
    try {
      skeleton.x = skeleton.y = 0;
      skeleton.scaleX = skeleton.scaleY = 1;
      skeleton.updateWorldTransform(step);
    } finally {
      skeleton.x = x; skeleton.y = y;
      skeleton.scaleX = scaleX; skeleton.scaleY = scaleY;
    }
    for (const bone of skeleton.bones) {
      if (bone.active === false) continue;
      const bp = bone.appliedPose || bone;
      bp.a *= scaleX; bp.b *= scaleX;
      bp.c *= scaleY; bp.d *= scaleY;
      bp.worldX = bp.worldX * scaleX + x;
      bp.worldY = bp.worldY * scaleY + y;
    }
  };

  // ---------- 包围盒 / 命中测试 ----------
  const SCRATCH = new Float32Array(600000); // 复用顶点缓冲(约 2.4MB)

  // 部件点选和轮廓预览使用调用方的顶点缓冲，不复用渲染期间的 SCRATCH。
  K.computeRegionVertices = (attachment, slot, out, offset = 0, stride = 2) => {
    if (typeof attachment.getOffsets === 'function') {
      const offsets = attachment.getOffsets(slot.appliedPose || slot.pose);
      attachment.computeWorldVertices(slot, offsets, out, offset, stride);
    } else {
      attachment.computeWorldVertices('sequence' in attachment ? slot : slot.bone, out, offset, stride);
    }
  };
  K.computeMeshVertices = (attachment, slot, count, out, offset = 0, stride = 2) => {
    if (attachment.computeWorldVertices.length >= 7 || 'pose' in slot) {
      attachment.computeWorldVertices(slot.skeleton, slot, 0, count, out, offset, stride);
    } else {
      attachment.computeWorldVertices(slot, 0, count, out, offset, stride);
    }
  };

  K.spineDrawOrder = skeleton => {
    const d = skeleton?.drawOrder;
    if (Array.isArray(d)) return d;
    const arr = (d?.appliedPose || d?.pose)?.drawOrder;
    return Array.isArray(arr) ? arr : (skeleton?.slots || []);
  };

  // 遍历可见附件的世界顶点 → 包围盒
  // ns: 该骨架所属的 spine 命名空间(多版本运行时), 省略时用 window.spine。
  // 4.0/4.1/4.2/4.3 附件类互相 instanceof 都会失败, 必须用骨架自己的版本类判断。
  const measureBoundsRaw = (skeleton, ns) => {
    const sp = ns || window.spine;
    if (!sp) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const slot of skeleton.slots) {
      const spose = slot.appliedPose || slot.pose || slot;
      const a = spose.attachment ?? slot.attachment;
      const sc = spose.color || slot.color;
      if (!a || slot.bone.active === false || (sc && sc.a <= 0.001) || a.color?.a <= 0.001 || skeleton.color?.a <= 0.001) continue;
      let n = 0;
      if (a instanceof sp.RegionAttachment) {
        n = 8;
        K.computeRegionVertices(a, slot, SCRATCH, 0, 2);
      } else if (a instanceof sp.MeshAttachment) {
        n = a.worldVerticesLength;
        if (n > 0 && n < SCRATCH.length) K.computeMeshVertices(a, slot, n, SCRATCH, 0, 2);
      } else continue;
      for (let i = 0; i < n; i += 2) {
        const x = SCRATCH[i], y = SCRATCH[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  };

  // 某些 NIKKE 演出骨架的 setup pose 没有可见附件，但动画第一帧有完整画面。
  // 缩略图引擎会先量 setup pose；这里用首个可用动画再尝试一次，避免“能打开但无预览”。
  K.measureBounds = (skeleton, ns, allowAnimationFallback = true) => {
    const first = measureBoundsRaw(skeleton, ns);
    const span = first && (first.maxX - first.minX) > 0 && (first.maxY - first.minY) > 0;
    if (span || !allowAnimationFallback) return first;
    const sp = ns || window.spine;
    const animations = skeleton && skeleton.data && skeleton.data.animations;
    const animation = animations && (animations.find(a => /^(loop|idle|skill|default)/i.test(a.name)) || animations[0]);
    if (!sp || !animation || !sp.AnimationState || !sp.AnimationStateData) return first;
    try {
      if (typeof animation.apply === 'function') {
        animation.apply(skeleton, 0, 0.001, false, [], 1,
          sp.MixBlend ? sp.MixBlend.setup : 0,
          sp.MixDirection ? sp.MixDirection.mixIn : 0);
      } else {
        const stateData = new sp.AnimationStateData(skeleton.data);
        const state = new sp.AnimationState(stateData);
        state.setAnimation(0, animation.name, false);
        state.update(0.001);
        state.apply(skeleton);
      }
      K.updateWorldTransform(skeleton);
      return measureBoundsRaw(skeleton, ns) || first;
    } catch {
      return first;
    }
  };

  K.hitTestSlot = (skeleton, wx, wy, ns) => {
    const sp = ns || window.spine;
    const slots = K.spineDrawOrder(skeleton);
    for (let i = slots.length - 1; i >= 0; i--) {
      const slot = slots[i];
      const a = slot.attachment;
      if (!a || !slot.bone.active || slot.color.a <= 0.001) continue;
      let n = 0;
      if (a instanceof sp.RegionAttachment) {
        n = 8;
        a.computeWorldVertices(sp === K.spineNS['4.0'] ? slot.bone : slot, SCRATCH, 0, 2);
      } else if (a instanceof sp.MeshAttachment) {
        n = a.worldVerticesLength;
        if (n > 0 && n < SCRATCH.length) a.computeWorldVertices(slot, 0, n, SCRATCH, 0, 2);
      } else if (a instanceof sp.PathAttachment) {
        n = a.worldVerticesLength || (a.points ? a.points.length : 0);
        if (n > 0 && n < SCRATCH.length) a.computeWorldVertices(slot, 0, n, SCRATCH, 0, 2);
      } else continue;
      if (!n) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let j = 0; j < n; j += 2) {
        const x = SCRATCH[j], y = SCRATCH[j + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (wx >= minX && wx <= maxX && wy >= minY && wy <= maxY) return slot.data.name;
    }
    return null;
  };

  // Picking and highlighting share the animated attachment's actual triangles.
  const regionTriangles = [0, 1, 2, 2, 3, 0];
  function slotTriangles(slot) {
    const a = slot?.attachment;
    if (!a || slot.bone.active === false || slot.color.a <= 0.001 || a.color?.a === 0) return null;
    if (a.triangles?.length) {
      if (!a.worldVerticesLength || a.worldVerticesLength > SCRATCH.length) return null;
      a.computeWorldVertices(slot, 0, a.worldVerticesLength, SCRATCH, 0, 2);
      return a.triangles;
    }
    if (!a.offset || a.offset.length !== 8 || !a.computeWorldVertices) return null;
    a.computeWorldVertices('sequence' in a ? slot : slot.bone, SCRATCH, 0, 2);
    return regionTriangles;
  }
  let alphaContext;
  const unreadableImages = new WeakSet();
  function opaquePixel(image, u, v) {
    if (!image || unreadableImages.has(image)) return true;
    try {
      if (!alphaContext) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        alphaContext = canvas.getContext('2d', {willReadFrequently:true});
      }
      const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
      const x = Math.max(0, Math.min(w-1, Math.floor(u*w))), y = Math.max(0, Math.min(h-1, Math.floor(v*h)));
      alphaContext.clearRect(0,0,1,1);
      alphaContext.drawImage(image,x,y,1,1,0,0,1,1);
      return alphaContext.getImageData(0,0,1,1).data[3] > 8;
    } catch {
      unreadableImages.add(image);
      alphaContext = null;
      return true;
    }
  }
  K.partContains = (geometry, x, y) => {
    if (!geometry?.triangles) return false;
    const {triangles, vertices, points, uvs, image} = geometry;
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t], b = triangles[t+1], c = triangles[t+2];
      const ax = vertices ? vertices[2*a] : points[a][0], ay = vertices ? vertices[2*a+1] : points[a][1];
      const bx = vertices ? vertices[2*b] : points[b][0], by = vertices ? vertices[2*b+1] : points[b][1];
      const cx = vertices ? vertices[2*c] : points[c][0], cy = vertices ? vertices[2*c+1] : points[c][1];
      const area = (bx-ax)*(cy-ay) - (by-ay)*(cx-ax);
      if (Math.abs(area) < 1e-8) continue;
      const u = ((x-ax)*(cy-ay) - (y-ay)*(cx-ax)) / area;
      const v = ((bx-ax)*(y-ay) - (by-ay)*(x-ax)) / area;
      if (u < 0 || v < 0 || u+v > 1) continue;
      if (!image || !uvs || opaquePixel(image,
        (1-u-v)*uvs[2*a] + u*uvs[2*b] + v*uvs[2*c],
        (1-u-v)*uvs[2*a+1] + u*uvs[2*b+1] + v*uvs[2*c+1])) return true;
    }
    return false;
  };
  K.hitTestPart = (skeleton, x, y) => {
    const order = skeleton.drawOrder || skeleton.slots;
    for (let i = order.length - 1; i >= 0; i--) {
      const slot = order[i], triangles = slotTriangles(slot);
      if (!triangles) continue;
      const a = slot.attachment, region = a.region || a.rendererObject;
      const image = (region?.texture || region?.page?.texture)?.getImage?.();
      if (K.partContains({triangles, vertices: SCRATCH, uvs:a.uvs, image}, x, y)) return slot.data.name;
    }
    return null;
  };
  K.spinePartAt = (canvas, layers, clientX, clientY, bounds, anchor) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (clientX - rect.left) * canvas.width / rect.width - canvas.width / 2;
    const y = canvas.height / 2 - (clientY - rect.top) * canvas.height / rect.height;
    if (bounds && anchor) {
      const lx = (x - anchor.x) / anchor.scaleX, ly = (y - anchor.y) / anchor.scaleY;
      if (lx < bounds.minX || lx > bounds.maxX || ly < bounds.minY || ly > bounds.maxY) return null;
    }
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      if (layer.active === false || layer.visible === false) continue;
      const id = K.hitTestPart(layer.skeleton, x, y);
      if (id != null) return {layer, id};
    }
    return null;
  };

  // ---------- 部件(slot)显隐 ----------
  K.showSlot = (skeleton, name) => {
    const slot = skeleton.findSlot(name);
    if (!slot) return;
    const setupName = slot.data.attachmentName;
    slot.setAttachment(setupName ? skeleton.getAttachment(slot.data.index, setupName) : null);
  };
  K.hideSlot = (skeleton, name) => {
    const slot = skeleton.findSlot(name);
    if (slot) slot.setAttachment(null);
  };
  K.applyHiddenSlots = (skeleton, hiddenSet) => {
    if (!hiddenSet || !hiddenSet.size) return;
    for (const name of hiddenSet) K.hideSlot(skeleton, name);
  };

  // ---------- 跨源收藏 / 最近浏览（同源 localStorage 共享, 首页聚合展示） ----------
  // entry: { k: 唯一键, src: 源 id, t: 标题, s: 副标题, u: 深链 URL, ts }
  function readStoreArr(key, cap) {
    try {
      const a = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(a) ? a.slice(0, cap) : [];
    } catch { return []; }
  }
  K.favs = {
    list: () => readStoreArr('gav:favs', 500),
    has: (k) => readStoreArr('gav:favs', 500).some(x => x.k === k),
    toggle(entry) {
      const list = readStoreArr('gav:favs', 500);
      const i = list.findIndex(x => x.k === entry.k);
      if (i >= 0) { list.splice(i, 1); localStorage.setItem('gav:favs', JSON.stringify(list)); return false; }
      entry.ts = Date.now(); list.unshift(entry);
      localStorage.setItem('gav:favs', JSON.stringify(list));
      return true;
    },
  };
  K.history = {
    list: (n = 40) => readStoreArr('gav:hist', n),
    push(entry) {
      entry.ts = Date.now();
      const list = readStoreArr('gav:hist', 60).filter(x => x.k !== entry.k);
      list.unshift(entry);
      localStorage.setItem('gav:hist', JSON.stringify(list.slice(0, 60)));
    },
  };

  // ---------- Ctrl+K 全局搜索面板 (任何查看器页可用, 跨源跳转) ----------
  K.initSearchPalette = () => {
    if (document.getElementById('kPal')) return;
    const style = document.createElement('style');
    style.textContent = [
      '#kPal{position:fixed;inset:0;z-index:300;display:none;background:rgba(4,7,12,.68);backdrop-filter:blur(8px)}',
      '#kPal.open{display:block}',
      '#kPal:not([data-docked-tool]) .kpal-panel{width:min(680px,92vw);margin:11vh auto 0;background:var(--glass,#12161f);border:1px solid var(--border2,rgba(255,255,255,.12));border-radius:16px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.56)}',
      '#kPal input{width:100%;box-sizing:border-box;color:var(--text,#e2e8f2);font-family:inherit}',
      '#kPal:not([data-docked-tool]) input{padding:16px 18px;background:transparent;border:none;outline:none;font-size:15px;border-bottom:1px solid var(--border,rgba(255,255,255,.08))}',
      '#kPal input::placeholder{color:var(--text-faint,#697589)}',
      '#kPal:not([data-docked-tool]) .kpal-list{max-height:56vh;overflow-y:auto;padding:7px}',
      '#kPal .kpal-item{border-radius:9px;cursor:pointer;color:var(--text-dim,#c7cfdd);text-decoration:none;font-size:13px}',
      '#kPal:not([data-docked-tool]) .kpal-item{display:flex;align-items:center;gap:10px;padding:10px 12px}',
      '#kPal .kpal-item.active,#kPal .kpal-item:hover{background:var(--accent-dim-bg,rgba(143,183,239,.12));color:var(--accent-hi,#c3d8fa)}',
      '#kPal .kpal-group{font-size:10.5px;color:var(--text-faint,#5d6678);border:1px solid var(--border2,rgba(255,255,255,.1));border-radius:999px;padding:2px 8px;flex:none}',
      '#kPal .kpal-sub{font-size:11px;color:var(--text-faint,#5d6678);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '#kPal:not([data-docked-tool]) .kpal-sub{flex:1;text-align:right}',
      '#kPal .kpal-empty{padding:24px;text-align:center;color:var(--text-faint,#5d6678);font-size:12.5px}',
    ].join('\n');
    document.head.appendChild(style);
    const pal = document.createElement('div');
    pal.id = 'kPal';
    const placeholder = K.inWorkspace ? '搜索名称或编号' : '搜索全部资源: 模型名称 / 编号 / 图库文件名…';
    pal.innerHTML = '<div class="kpal-panel"><input id="kPalInput" aria-label="全局搜索" placeholder="' + placeholder + '" enterkeyhint="search" autocomplete="off">'
      + '<div class="kpal-list" id="kPalList"><div class="kpal-empty">输入关键词跨源搜索</div></div></div>';
    document.body.appendChild(pal);
    const input = pal.querySelector('#kPalInput');
    const list = pal.querySelector('#kPalList');
    let rows = [], active = -1, timer = null;
    function render(results) {
      rows = results; active = results.length ? 0 : -1;
      if (!results.length) {
        list.innerHTML = '<div class="kpal-empty">' + (input.value ? '没有匹配结果' : '输入关键词跨源搜索') + '</div>';
        return;
      }
      let h = '';
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        h += '<a class="kpal-item' + (i === active ? ' active' : '') + '" data-i="' + i + '" href="' + K.esc(r.url || '#') + '">'
          + '<span class="kpal-group">' + K.esc(r.group || '') + '</span><span class="kpal-title">' + K.esc(r.title || '') + '</span><span class="kpal-sub">' + K.esc(r.sub || '') + '</span></a>';
      }
      list.innerHTML = h;
      list.querySelectorAll('.kpal-item').forEach((el) => {
        el.addEventListener('click', (event) => {
          const item = rows[Number(el.dataset.i)];
          if (!item) return;
          if (item.run) {
            event.preventDefault();
            event.stopPropagation();
            close();
            item.run();
          }
        });
      });
    }
    function move(d) {
      if (!rows.length) return;
      active = (active + d + rows.length) % rows.length;
      const els = list.querySelectorAll('.kpal-item');
      els.forEach((el, i) => el.classList.toggle('active', i === active));
      if (els[active]) els[active].scrollIntoView({ block: 'nearest' });
    }
    function currentCommands() {
      const commands = [];
      const add = (id, title, sub) => {
        const el = document.getElementById(id);
        if (!el || el.disabled) return;
        const run = id === 'gridSearch'
          ? () => {
            const gridView = document.getElementById('gridView');
            if (gridView && !gridView.classList.contains('open')) K.navigation.requestLibrary();
            setTimeout(() => {
              const box = el.closest('.kit-search-box');
              const toggle = box && box.querySelector('.kit-search-toggle');
              if (box && box.classList.contains('is-collapsed') && toggle) toggle.click();
              el.focus(); el.select();
            }, 40);
          }
          : () => el.click();
        commands.push({ group: '操作', title, sub: sub || '', run });
      };
      commands.push({group:'操作', title:'打开资源库', sub:'G', run:() => K.navigation.requestLibrary()});
      add('gridClose', '返回舞台', 'Esc');
      add('gridSearch', '聚焦资源搜索', '/');
      add('btnParts', '打开部件面板', '');
      add('btnAnimTab', '打开动画面板', '');
      add('pbPlay', '播放 / 暂停', 'Space');
      add('btnPng', '导出当前画面 PNG', '');
      add('btnGif', '导出动画', '');
      add('btnPresetImmersive', '切换沉浸模式', 'I');
      add('btnTheme', '切换主题', '');
      return commands;
    }
    function quickRows() {
      const out = [];
      const seen = new Set();
      const add = (arr, group, cap) => {
        for (const item of arr.slice(0, cap)) {
          if (!item || !item.u || seen.has(item.k)) continue;
          seen.add(item.k);
          out.push({ group, title: item.t || item.k, sub: item.s || '', url: item.u });
        }
      };
      out.push(...currentCommands().slice(0, 8));
      add(K.favs.list(), '收藏', 8);
      add(K.history.list(12), '最近', 12);
      return out.slice(0, 22);
    }
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const q = input.value.trim();
        if (!q) { render(quickRows()); return; }
        const remote = window.ARTHUB_COS_ROOT ? Promise.resolve({ results: [] }) : fetch('/api/search?q=' + encodeURIComponent(q))
          .then(r => r.ok ? r.json() : { results: [] })
          .catch(() => ({ results: [] }));
        const localSearch = window.ARTHUB_COS_ROOT ? K.searchStaticCatalog(q) : K.searchNikkeCatalog(q);
        Promise.all([remote, localSearch.catch(() => [])]).then(([d, local]) => {
          if (input.value.trim() !== q) return;
          const seen = new Set();
          const commands = currentCommands().filter(item => {
            const hay = (item.title + ' ' + item.sub).toLowerCase();
            return hay.includes(q.toLowerCase());
          });
          const merged = [...commands, ...(d.results || []), ...local].filter(item => {
            if (!item) return false;
            if (item.run) return true;
            if (!item.url || seen.has(item.url)) return false;
            seen.add(item.url);
            return true;
          });
          render(merged.slice(0, 30));
        });
      }, 180);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter' && rows[active]) {
        const item = rows[active];
        close();
        if (item.run) item.run();
        else if (item.url) list.querySelector('.kpal-item.active')?.click();
      }
    });
    function open() {
      if (pal.classList.contains('open')) { input.focus(); return; }
      const dock = document.getElementById('workspace-tools');
      if (dock) {
        if (parent.document.getElementById('settings')?.open) parent.document.getElementById('settings').close();
        K.attachPopupChrome(pal, {button:document.getElementById('btnGlobalSearch'), title:'全局搜索', close:() => {
          pal.classList.remove('open');
          pal.querySelector('.arthub-popup-head')?.remove();
          document.body.append(pal);
        }});
      }
      pal.classList.add('open'); input.value = ''; render(quickRows()); setTimeout(() => input.focus(), 0); }
    function close() { if (pal._toolDismiss) pal._toolDismiss(); else pal.classList.remove('open'); }
    K.openSearchPalette = open;
    pal.addEventListener('click', (e) => { if (e.target === pal) close(); });
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); open(); }
      else if (e.key === 'Escape' && pal.classList.contains('open')) close();
    });
  };

  // ---------- 可搜索角色列表(含收藏置顶) ----------
  // o: { el, items:[{id,label,sub,badge,keywords?}], onPick(id),
  //      store?, placeholder?, countEl?, emptyText? }
  // 返回 { setActive(id), refresh(), nav(delta), items }
  K.SearchList = (o) => {
    const el = o.el;
    const store = o.store || null;
    let starred = store ? (store.get('stars', []) || []) : [];
    let activeId = null;

    el.innerHTML =
      '<div class="search-wrap"><input class="search-input" placeholder="' + (o.placeholder || '搜索名称 / 编号') + '" autocomplete="off"></div>'
      + '<div class="char-list"></div>';
    const input = el.querySelector('.search-input');
    const list = el.querySelector('.char-list');

    const isStarred = id => starred.includes(id);
    const toggleStar = (id) => {
      const i = starred.indexOf(id);
      if (i >= 0) starred.splice(i, 1); else starred.push(id);
      if (store) store.set('stars', starred);
      render();
    };

    const filtered = () => {
      const q = input.value.trim().toLowerCase();
      const arr = o.items.filter(c => {
        if (!q) return true;
        if ((c.label || '').toLowerCase().includes(q)) return true;
        if ((c.sub || c.id || '').toLowerCase().includes(q)) return true;
        if (c.keywords && c.keywords.some(k => k.toLowerCase().includes(q))) return true;
        return false;
      });
      return arr.sort((a, b) => (isStarred(b.id) ? 1 : 0) - (isStarred(a.id) ? 1 : 0));
      // sort 稳定,收藏内保持原相对顺序
    };

    const render = () => {
      const items = filtered();
      list.innerHTML = '';
      for (const c of items) {
        const b = document.createElement('button');
        b.className = 'char-item' + (activeId === c.id ? ' active' : '');
        const star = document.createElement('span');
        star.className = 'star' + (isStarred(c.id) ? ' on' : '');
        star.textContent = isStarred(c.id) ? '★' : '☆';
        star.title = '收藏/取消收藏';
        star.onclick = (e) => { e.stopPropagation(); toggleStar(c.id); };
        const names = document.createElement('span');
        names.className = 'names';
        const nm = document.createElement('span');
        nm.className = 'name';
        nm.textContent = c.label || c.id;
        if (c.sub) {
          const sub = document.createElement('span');
          sub.className = 'sub';
          sub.textContent = c.sub;
          names.appendChild(sub);
        }
        names.insertBefore(nm, names.firstChild);
        b.appendChild(star);
        b.appendChild(names);
        if (c.badge) {
          const badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = c.badge;
          b.appendChild(badge);
        }
        b.onclick = () => o.onPick(c.id);
        list.appendChild(b);
      }
      if (!items.length) list.innerHTML = '<div class="empty-tip">' + (o.emptyText || '无匹配结果') + '</div>';
      if (o.countEl) o.countEl.textContent = o.items.length + ' 个条目';
    };

    // 列表内移动选择(delta = ±1),自动滚入视野
    const nav = (delta) => {
      const items = filtered();
      if (!items.length) return;
      let i = items.findIndex(c => c.id === activeId);
      i = i < 0 ? (delta > 0 ? 0 : items.length - 1) : (i + delta + items.length) % items.length;
      o.onPick(items[i].id);
      const node = list.children[i];
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
    };

    input.addEventListener('input', render);
    render();
    return {
      get items() { return o.items; },
      setActive(id) { activeId = id; render(); },
      isStarred(id) { return isStarred(id); },
      toggleStar,
      refresh: render,
      nav,
      focus() { input.focus(); },
    };
  };

  // ---------- 键盘快捷键 ----------
  // map: { 'ArrowLeft': fn, ' ': fn, ... };输入框聚焦时忽略;命中即 preventDefault
  K.bindKeys = (map) => {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const fn = map[e.key];
      if (fn) { e.preventDefault(); fn(); }
    });
  };

  // ---------- 调试视图(骨骼/网格/包围盒) ----------
  // flags: { bones, regions, bounds, meshHull, meshTris, paths, clipping }
  K.debugActive = (flags) => !!(flags && (flags.bones || flags.regions || flags.bounds || flags.meshHull || flags.meshTris || flags.paths || flags.clipping));
  K.applyDebugFlags = (renderer, flags) => {
    const d = renderer && renderer.skeletonDebugRenderer;
    if (!d) return;
    d.drawBones = !!flags.bones;
    d.drawRegionAttachments = !!flags.regions;
    d.drawBoundingBoxes = !!flags.bounds;
    d.drawMeshHull = !!flags.meshHull;
    d.drawMeshTriangles = !!flags.meshTris;
    d.drawPaths = !!flags.paths;
    d.drawClipping = !!flags.clipping;
    d.premultipliedAlpha = false;
  };
  K.drawDebug = (renderer, skeletons) => {
    for (const sk of skeletons) {
      try { renderer.drawSkeletonDebug(sk, false); } catch {}
    }
  };

  K.drawSlotHighlight = (renderer, skeleton, name, fillAlpha = 0.36, project) => {
    const slot = skeleton.findSlot(name);
    const triangles = slotTriangles(slot);
    if (!triangles) return;
    const count = slot.attachment.worldVerticesLength || 8;
    if (project) for (let i = 0; i < count; i += 2) {
      const p = project(SCRATCH[i], SCRATCH[i + 1]);
      if (!p) return;
      SCRATCH[i] = p[0]; SCRATCH[i + 1] = p[1];
    }
    const fill = { r: 1, g: 0.72, b: 0.18, a: fillAlpha };
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t]*2, b = triangles[t+1]*2, c = triangles[t+2]*2;
      renderer.triangle(true, SCRATCH[a], SCRATCH[a+1], SCRATCH[b], SCRATCH[b+1], SCRATCH[c], SCRATCH[c+1], fill);
    }
    const hull = triangles === regionTriangles ? 8 : slot.attachment.hullLength;
    const line = { ...fill, a: 1 };
    for (let i = 0; i < hull; i += 2) {
      const j = (i + 2) % hull;
      renderer.line(SCRATCH[i], SCRATCH[i+1], SCRATCH[j], SCRATCH[j+1], line);
    }
  };

  // ---------- 导出质量：图片三档、GIF 两档、视频三档 + 自定义 ----------
  K.exportPresets = Object.freeze([
    Object.freeze({ id: 'medium', label: '中等质量', pngEdge: 1024, gifEdge: 768, fps: 25, videoEdge: 1280, videoFps: 30, videoBitrate: 6000000 }),
    Object.freeze({ id: 'high', label: '高等质量', pngEdge: 4096, gifEdge: 1280, fps: 50, videoEdge: 1920, videoFps: 60, videoBitrate: 14000000 }),
    Object.freeze({ id: 'lossless', label: '无损质量', pngEdge: 0, gifEdge: 0, fps: 0 }),
  ]);
  K.exportPreset = value => K.exportPresets.find(p => p.id === (value?.id || value)) || K.exportPresets[1];
  K.animationExportPresets = Object.freeze(K.exportPresets.slice(0, 2));
  K.videoExportPresets = Object.freeze([...K.animationExportPresets,
    Object.freeze({ id: 'ultra', label: '超清质量', videoOnly: true, gifEdge: 1280, fps: 50, videoEdge: 3840, videoMaxPixels: 3840 * 2160, videoFps: 60, videoBitrate: 36000000 }),
    Object.freeze({ id: 'native', label: '原画质量', videoOnly: true, videoEdge: 0, videoSizeMode: 'original', videoFps: 60, videoBitrate: 48000000 }),
    Object.freeze({ id: 'custom', label: '自定义', videoOnly: true, videoEdge: 2560, videoFps: 60, videoBitrate: 24000000 }),
  ]);
  // Per-preset adaptive bitrate: scales with actual output pixels and frame rate,
  // clamped per tier so small native artwork never inherits a 4K/1080p budget.
  K.effectiveVideoBitrate = (preset, size) => {
    const fallback = preset?.videoBitrate || 0;
    if (!size?.width || !size?.height) return fallback;
    if (preset.id === 'custom' && preset.videoPresetId !== 'native') return fallback;
    const tier = preset.videoPresetId || preset.id;
    const tiers = {
      medium: { factor: 0.65, min: 4, max: 10 },
      high: { factor: 1.0, min: 6, max: 22 },
      ultra: { factor: 1.5, min: 10, max: 36 },
      native: { factor: 2.0, min: 12, max: 48 },
    };
    const spec = tiers[tier];
    if (!spec) return fallback;
    const base = 14 * Math.pow((size.width * size.height) / (1920 * 1080), 0.72) * Math.pow((preset.videoFps || 60) / 60, 0.7);
    return Math.round(Math.max(spec.min, Math.min(spec.max, base * spec.factor))) * 1e6;
  };
  const videoCodecLabels = { avc: 'MP4 · H.264（最通用）', hevc: 'MP4 · H.265（体积更小）', vp9: 'WebM · VP9（大分辨率）', av1: 'WebM · AV1', png: 'MOV · PNG 无损（剪辑用）' };
  const videoCodecAutoLabel = '自动选择（MP4 / WebM）';
  K.advancedVideoLimits = Object.freeze({ videoFps: 120, videoBitrate: 200 });
  const manualCodecError = preset => new Error('当前设置无法使用 ' + (videoCodecLabels[preset.videoCodec] || videoCodecAutoLabel) + '，请更换编码格式或选择自动。');
  const customVideoFields = [
    { key: 'videoEdge', label: '长边像素', min: 240, max: 3840, step: 2, unit: 1 },
    { key: 'videoFps', label: '帧率 (fps)', min: 1, max: 120, step: 1, unit: 1 },
    { key: 'videoBitrate', label: '码率 (Mbps)', min: 4, max: 200, step: 'any', unit: 1e6 },
  ];
  K.suggestVideoMbps = (w, h, fps) => Math.round(Math.max(4, Math.min(68, 14 * Math.pow((w * h) / (1920 * 1080), 0.72) * Math.pow((fps || 60) / 60, 0.7))));
  // Old saved PNG-sequence selections now export a playable high-quality animation.
  K.animationExportPreset = value => {
    const preset = K.videoExportPresets.find(p => p.id === (value?.id || value)) || K.animationExportPresets[1];
    if (preset.id !== 'custom' || typeof value !== 'object') return preset;
    const result = { ...preset };
    const advanced = value.videoAdvanced === true;
    const original = advanced && value.videoSizeMode === 'original';
    const lossless = advanced && value.videoCodec === 'png';
    if (advanced) Object.assign(result, { videoAdvanced: true, videoSizeMode: original ? 'original' : 'edge' });
    for (const { key, label, min, max: standardMax, step, unit } of customVideoFields) {
      if ((original && key === 'videoEdge') || (lossless && key === 'videoBitrate')) { result[key] = 0; continue; }
      const edge = key === 'videoEdge';
      const max = edge && advanced ? (value.videoNativeEdge ?? Infinity) : advanced ? K.advancedVideoLimits[key] : standardMax;
      const minimum = edge && advanced ? Math.min(value.videoNativeEdge ?? 1, min) : min;
      const increment = edge && advanced ? 1 : step;
      const n = value[key];
      if (!Number.isSafeInteger(n) || n < minimum * unit || n > max * unit || (increment === 2 && n % 2)) {
        throw new Error(label + '请输入 ' + minimum + (Number.isFinite(max) ? '～' + max : ' 以上') + (increment === 2 ? ' 的偶数' : increment === 1 ? ' 的整数' : ''));
      }
      result[key] = n;
    }
    if (advanced && Number.isSafeInteger(value.videoNativeEdge)) result.videoNativeEdge = value.videoNativeEdge;
    if (value.videoPresetId) result.videoPresetId = value.videoPresetId;
    result.videoCodec = Object.hasOwn(videoCodecLabels, value.videoCodec) && (value.videoCodec !== 'png' || lossless) ? value.videoCodec : 'auto';
    if (advanced && !lossless && ['constant', 'variable'].includes(value.videoBitrateMode)) {
      result.videoBitrateMode = value.videoBitrateMode;
    }
    return result;
  };
  const videoPillSet = (key, items) => '<div class="video-pills" data-video-pills="' + key + '">'
    + items.map(([name, val]) => '<button type="button" class="video-pill" data-pill="' + val + '">' + name + '</button>').join('')
    + '</div>';
  const customFieldPills = {
    videoEdge: [['720p', 1280], ['1080p', 1920], ['2K', 2560], ['4K', 3840], ['原画', 'native']],
    videoFps: [['30', 30], ['60', 60], ['120', 120]],
    videoBitrate: [['推荐码率', 'auto']],
  };
  K.customVideoFieldsHtml = '<div class="png-size-settings custom-video-settings" hidden>'
    + '<div class="custom-video-grid">'
    + customVideoFields.map(({ key, label, min, max, step }) =>
      '<div class="custom-video-row" data-video-row="' + key + '">'
      + '<label class="custom-video-field"><span>' + label + '<small>' + min + '～' + max + (step === 2 ? ' 偶' : '') + '</small></span>'
      + '<input type="number" required data-video-field="' + key + '" min="' + min + '" max="' + max
      + '" step="' + step + '" inputmode="' + (step === 'any' ? 'decimal' : 'numeric') + '"></label>'
      + videoPillSet(key, customFieldPills[key])
      + '</div>').join('')
    + '<label class="custom-video-field"><span>视频格式</span><select class="video-codec"><option value="auto">' + videoCodecAutoLabel + '</option>'
    + Object.entries(videoCodecLabels).map(([id, name]) => '<option value="' + id + '">' + name + '</option>').join('')
    + '</select></label>'
    + '</div>'
    + '<details class="video-advanced"><summary>高级选项</summary>'
    + '<label class="custom-video-field video-bitrate-mode-field"><span>码率策略</span>'
    + '<select class="video-bitrate-mode"><option value="constant">贴近目标码率</option><option value="variable">体积优先</option></select></label>'
    + '</details>'
    + '<small class="video-warning" data-warning></small>'
    + '</div>';
  K.videoInspectionJob = signal => ({signal,check(){signal?.throwIfAborted();},async update(){signal?.throwIfAborted();},close(){}});
  K.videoCanvasLimit = gl => {
    const limit=gl && Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE),gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    if(!Number.isSafeInteger(limit) || limit<1)throw new Error('无法读取本机画布上限，请重新打开查看器。');
    if(K.videoRendererId===undefined){
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      K.videoRendererId=gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL || gl.RENDERER) || '';
    }
    return limit;
  };
  K.requireVideoCanvasSize = (size,limit=size.deviceEdge) => {
    if(Math.max(size.width,size.height)<=limit)return;
    const error=new Error(size.width+' × '+size.height+' 超过本机画布长边上限 '+limit+' 像素。');
    error.deviceEdge=limit;
    throw error;
  };
  // Use the measured values directly; estimates remain ordinary live text in
  // viewers that do not opt in to the offline drawer.
  function showExportFacts(target, rows) {
    const fragment = document.createDocumentFragment();
    for (const [name, value] of rows) {
      if (!value) continue;
      const row = document.createElement('span');
      row.className = 'output-fact';
      const label = document.createElement('span');
      const data = document.createElement('b');
      label.textContent = name;
      data.textContent = value;
      row.append(label, data);
      fragment.append(row);
    }
    target.replaceChildren(fragment);
  }
  K.mountCustomVideoFields = (panel,getSize,openVideoTrial,exportSample) => {
    const group=panel.querySelector('.custom-video-settings'), prefs=K.Store('video-export');
    const select=group.querySelector('.video-codec');
    const grid=group.querySelector('.custom-video-grid');
    const fields=customVideoFields.map(field=>grid.querySelector('[data-video-field="'+field.key+'"]'));
    const rows=customVideoFields.map(field=>grid.querySelector('[data-video-row="'+field.key+'"]'));
    const rateMode=group.querySelector('.video-bitrate-mode');
    const advancedBox=group.querySelector('.video-advanced');
    const warning=group.querySelector('[data-warning]');
    const info=panel.querySelector('.video-export-summary');
    const edgePills=Array.from(group.querySelectorAll('[data-video-pills="videoEdge"] .video-pill'));
    const fpsPills=Array.from(group.querySelectorAll('[data-video-pills="videoFps"] .video-pill'));
    const bitratePill=group.querySelector('[data-video-pills="videoBitrate"] .video-pill');
    let ready=false, revision=0, controller, timer, previewId=null;
    let measured, pending, nativeFrame, edgeEdited=false, bitrateEdited=false;
    function nativePreset() {
      const fps = previewId==='native' ? 60 : fields[1].valueAsNumber;
      return {...K.animationExportPreset('custom'), videoAdvanced:true, videoSizeMode:'original', videoEdge:0,
        videoFps:Number.isInteger(fps) && fps>=1 && fps<=120 ? fps : 60, videoCodec:previewId!=='native' && select.value==='png'?'png':'auto'};
    }
    function currentNative() {
      if (nativeFrame?.key!==shapeKey(nativePreset()) || nativeFrame.size.valid && !nativeFrame.size.valid()) return null;
      return nativeFrame.size;
    }
    function nativeEdge() {
      const size=currentNative();
      return size && size.nativeLongEdge;
    }
    const shapeKey=p=>[location.href,p.id,p.videoSizeMode,p.videoEdge,p.videoFps,p.videoCodec==='png',K.framing?.original,JSON.stringify(K.crop?.saved())].join('|');
    function estimateDimensions(edge) {
      const nat=currentNative();
      if (!nat?.width || !nat?.height) return { width: edge || 1920, height: Math.round((edge || 1920) * 9 / 16) };
      const maxDim=Math.max(nat.width, nat.height);
      const scale=edge > 0 ? Math.min(1, edge / maxDim) : 1;
      return { width: Math.max(2, Math.round(nat.width * scale)), height: Math.max(2, Math.round(nat.height * scale)) };
    }
    function applyRecommendedBitrate() {
      const edge=fields[0].valueAsNumber || nativeEdge() || 1920;
      const fps=fields[1].valueAsNumber || 60;
      const dim=estimateDimensions(edge);
      fields[2].value=String(K.suggestVideoMbps(dim.width, dim.height, fps));
    }
    function syncPills() {
      const max=nativeEdge();
      const curEdge=Math.round(fields[0].valueAsNumber || 0);
      const curFps=Math.round(fields[1].valueAsNumber || 0);
      for (const btn of edgePills) {
        const v=btn.dataset.pill;
        if (v==='native') {
          btn.hidden=!max;
          btn.classList.toggle('is-active', !!max && curEdge===max);
        } else {
          const n=Number(v);
          btn.hidden=!!max && n>=max;
          btn.classList.toggle('is-active', curEdge===n);
        }
      }
      for (const btn of fpsPills) {
        btn.classList.toggle('is-active', curFps===Number(btn.dataset.pill));
      }
    }
    function setLimits(){
      fields.forEach((input,i)=>{
        const spec=customVideoFields[i];
        const max=i===0 ? nativeEdge() : spec.max;
        const hint=input.closest('label').querySelector('small');
        if (max===null) {
          input.removeAttribute('max');
          hint.textContent='正在读取原画幅…';
        } else {
          input.min=Math.min(spec.min,max);
          input.max=max;
          hint.textContent=input.min+'～'+max;
          if(i===0){
            const cap=currentNative()?.deviceEdge;
            if(cap && cap<max)hint.textContent+=' · 本机 '+cap;
            hint.title='按当前资源原画幅计算';
          }
        }
        if (i===0) input.step=1;
      });
      const isPng=select.value==='png';
      rows[2].hidden=isPng;
      advancedBox.hidden=isPng;
      rateMode.disabled=isPng;
      syncPills();
    }
    function request(id) {
      if(id==='native'){
        const size=currentNative();
        if(!size)throw new Error('正在读取原始画幅…');
        return {...nativePreset(),videoPresetId:'native',videoNativeEdge:size.nativeLongEdge,videoBitrate:K.effectiveVideoBitrate({ id: 'native', videoFps: 60, videoBitrate: K.animationExportPreset(id).videoBitrate }, size)};
      }
      if(id!=='custom')return K.animationExportPreset(id);
      const limit=nativeEdge();
      if (!limit) throw new Error('正在读取当前资源的原画幅，请稍候。');
      const value={id,videoCodec:select.value,videoAdvanced:true,videoSizeMode:'edge',videoNativeEdge:limit,videoBitrateMode:rateMode.value==='variable'?'variable':'constant'};
      fields.forEach((el,i)=>value[customVideoFields[i].key]=el.validity.valid?Math.round(el.valueAsNumber*customVideoFields[i].unit):NaN);
      return K.animationExportPreset(value);
    }
    function values(p){
      edgeEdited=false;bitrateEdited=false;
      select.value=p.videoCodec||'auto';
      rateMode.value=p.videoBitrateMode==='variable'?'variable':'constant';
      fields.forEach((el,i)=>{const spec=customVideoFields[i];el.value=(p[spec.key]||K.animationExportPreset('custom')[spec.key])/spec.unit;});
    }
    const saved=prefs.get('viewSettingsV2',K.animationExportPreset('custom'));
    setLimits();values(saved);setLimits();
    for (const btn of edgePills) {
      btn.onclick=()=>{
        const v=btn.dataset.pill;
        const target=v==='native' ? nativeEdge() : Number(v);
        if (!target) return;
        edgeEdited=true;
        fields[0].value=String(target);
        if (!bitrateEdited && select.value!=='png') applyRecommendedBitrate();
        refresh();
      };
    }
    for (const btn of fpsPills) {
      btn.onclick=()=>{
        fields[1].value=btn.dataset.pill;
        if (!bitrateEdited && select.value!=='png') applyRecommendedBitrate();
        refresh();
      };
    }
    if (bitratePill) {
      bitratePill.onclick=()=>{
        bitrateEdited=false;
        applyRecommendedBitrate();
        refresh();
      };
    }
    function describe(p,size){
      const {width:w,height:h}=size;
      const duration=size.duration;
      const lossless=p.videoCodec==='png';
      const time=duration>0 ? Number(duration.toFixed(2))+' 秒' : '随录制时长';
      const bitrate=K.effectiveVideoBitrate(p,size);
      const rate=bitrate/1e6;
      const mb=rate*(duration>0?duration:60)/8;
      const amount=mb>=1000?(mb/1000).toFixed(2)+' GB':Number(mb.toFixed(1))+' MB';
      const format=videoCodecLabels[p.videoCodec] || videoCodecAutoLabel;
      const userCustom=p.id==='custom' && p.videoPresetId!=='native';
      const native=currentNative();
      const nativeSize=native?.width && native?.height ? native.width+' × '+native.height : '';
      const modeTag=userCustom && !lossless && p.videoBitrateMode==='variable' ? '体积优先' : '';
      const fileSize=lossless?'约 '+Math.max(1,Math.round(w*h*0.45*p.videoFps/1048576))+' MB/秒':'约 '+amount+(duration>0?'':'/分钟');
      if (document.body.classList.contains('pack-viewer-body')) {
        showExportFacts(info, [
          ['输出尺寸',w+' × '+h],
          ['原画尺寸',nativeSize !== w+' × '+h ? nativeSize : ''],
          ['视频格式',format.split('（')[0]],
          ['帧率',p.videoFps+' 帧/秒'],
          ['码率',lossless ? '' : rate+' Mbps'],
          ['码率模式',modeTag],
          ['时长',time],
          ['预计大小',fileSize],
        ]);
      } else {
        info.textContent='预计输出　'+w+' × '+h+(nativeSize?' · 原画 '+nativeSize:'')+'\n'
          +[format,p.videoFps+' 帧/秒',lossless?'无损':rate+' Mbps',modeTag].filter(Boolean).join(' · ')+'\n'
          +time+' · '+fileSize;
      }
      ready=true;
      group.oninput?.();
      warning.textContent='';
      if(!ready || p.id!=='custom')return;
      if(lossless){
        const mbPerSec=Math.max(1,Math.round(w*h*0.45*p.videoFps/1048576));
        warning.textContent='无损 MOV 体积较大（约 '+mbPerSec+' MB/秒），桌面 Chrome/Edge 将直接写入所选本地文件；普通播放器可能无法直接播放。';
      }
    }
    async function actual(p,signal){
      const key=shapeKey(p);
      if(measured?.key===key && (!measured.size.valid || measured.size.valid()))return measured.size;
      const native=currentNative();
      if (p.id==='custom' && native && p.videoFps===nativePreset().videoFps && (p.videoCodec==='png')===(select.value==='png') &&
          (p.videoSizeMode==='original' || p.videoEdge===native.nativeLongEdge)) return native;
      if(pending?.key===key && !pending.signal?.aborted)return pending.promise;
      const item={key,signal};pending=item;
      item.promise=Promise.resolve(getSize?.(p,signal)).then(size=>{
        if(!signal?.aborted && pending===item && size?.width)measured={key,size};
        return size;
      }).finally(()=>{if(pending===item)pending=null;});
      const size=await item.promise;
      if(!size?.width||!size?.height)throw new Error('暂时无法取得当前动作的实际画幅，请等待动作加载后重新检测。');
      return size;
    }
    async function readNative(signal) {
      if (currentNative()) return;
      const preset=nativePreset(), key=shapeKey(preset);
      const size=await actual(preset,signal);
      signal?.throwIfAborted();
      if (key!==shapeKey(nativePreset()) || size.valid && !size.valid()) throw new Error('画幅已变更，请重新检测。');
      if (!Number.isSafeInteger(size.nativeLongEdge) || size.nativeLongEdge<1) throw new Error('暂时无法取得当前资源的原画幅，请重新打开导出面板。');
      nativeFrame={key,size};
      setLimits();
      const edge=fields[0];
      if (!edgeEdited && edge.valueAsNumber>Number(edge.max)) edge.value=edge.max;
      syncPills();
      group.oninput?.();
    }
    function refresh(invalidate=false){
      if(invalidate===true){measured=null;nativeFrame=null;edgeEdited=false;}
      const wasReady=ready;
      ready=false;
      const token=++revision;clearTimeout(timer);controller?.abort();
      if(wasReady)group.oninput?.();
      setLimits();
      warning.textContent='';info.textContent='';
      if(!previewId || !group.isConnected)return;
      controller=new AbortController();const {signal}=controller;
      info.textContent='正在计算实际画幅…';
      timer=setTimeout(async()=>{try{
        if(previewId==='custom'||previewId==='native')await readNative(signal);
        if(token!==revision)return;
        const p=request(previewId);
        if(previewId==='custom')prefs.set('viewSettingsV2',p);
        const size=await actual(p,signal);
        if(token===revision)describe(p,size);
      }catch(e){if(token===revision){
        info.textContent=e.message;
        if(!currentNative()) fields[0].closest('label').querySelector('small').textContent='未取得原画幅';
      }}},200);
    }
    group.addEventListener('input',e=>{
      if(e.target===fields[0])edgeEdited=true;
      if(e.target===fields[2])bitrateEdited=true;
      refresh();
    });
    group.addEventListener('change',e=>{
      if(e.target===select || e.target===rateMode)refresh();
    });
    const observer=new MutationObserver(()=>{
      if(!group.isConnected){clearTimeout(timer);controller?.abort();observer.disconnect();}
    });
    for(let parent=panel;parent;parent=parent.parentElement)observer.observe(parent,{childList:true});
    function setPreview(id){
      group.hidden=id!=='custom';
      info.hidden=!id;
      if(previewId===id)return;
      previewId=id;
      refresh();
    }
    return {group,request,setPreview,canExport:()=>ready,isLosslessSelected:()=>select.value==='png',refresh:()=>refresh(true), async exportRequest(id='custom'){
      const n=revision;await readNative(controller?.signal);
      const p=request(id),stamp=shapeKey(p);
      const size=await actual(p,controller?.signal);
      if(!group.isConnected || revision!==n || shapeKey(request(id))!==stamp || size.valid && !size.valid())throw Error('画幅或参数已变更，请再次导出');
      K.requireVideoCanvasSize(size);
      return {...p,videoFramePlan:size};
    }};
  };

  K.pngRequest = (quality, mode = 'preset', edge = 4096) => {
    const preset = K.exportPreset(quality);
    if (!['preset', 'auto', 'custom'].includes(mode)) mode = 'preset';
    if (mode === 'custom' && (!Number.isSafeInteger(Number(edge)) || Number(edge) < 1 || Number(edge) > 0x7fffffff)) throw new Error('请输入有效的长边像素数');
    return { ...preset, pngMode: mode, pngEdge: mode === 'custom' ? Number(edge) : preset.pngEdge };
  };
  K.pngSizePlan = (size, request) => {
    let factor = 1;
    if (request?.pngMode === 'auto') {
      const nav = typeof navigator === 'undefined' ? {} : navigator;
      const small = /Android|iPhone|iPad|iPod/i.test(nav.userAgent || '') || (nav.deviceMemory > 0 && nav.deviceMemory <= 4);
      factor = Math.min(1, (small ? 8192 : 16384) / Math.max(size.width, size.height), Math.sqrt((small ? 8 : 32) * 1024 * 1024 / (size.width * size.height)));
    }
    return { ...size, width: Math.max(1, Math.floor(size.width * factor)), height: Math.max(1, Math.floor(size.height * factor)),
      scale: size.scale * factor, requestedWidth: size.width, requestedHeight: size.height, adapted: factor < 1 };
  };
  K.exportDimensions = (bounds, quality, kind = 'png', padding = 16) => {
    const preset = kind === 'png' ? K.exportPreset(quality) : K.animationExportPreset(quality);
    const spanW = bounds.maxX - bounds.minX, spanH = bounds.maxY - bounds.minY;
    if (![spanW, spanH].every(v => Number.isFinite(v) && v > 0)) throw new Error('没有可导出的可见部件');
    const nativeW = spanW + padding * 2, nativeH = spanH + padding * 2;
    const edge = kind === 'video' ? preset.videoEdge : kind === 'gif' ? preset.gifEdge
      : Number.isSafeInteger(quality?.pngEdge) && quality.pngEdge >= 0 ? quality.pngEdge : preset.pngEdge;
    const nativeScale = (kind === 'png' || preset.videoSizeMode === 'original') ? quality?.pngPixelsPerUnit || 1 : 1;
    const videoNativeScale = quality?.pngPixelsPerUnit || 1;
    const nativeLong = Math.max(nativeW, nativeH) * videoNativeScale;
    const pixelBudget = kind === 'video' ? preset.videoMaxPixels : 0;
    const edgeScale = edge ? edge / Math.max(nativeW, nativeH) : nativeScale;
    let requestedScale = pixelBudget ? Math.min(edgeScale, Math.sqrt(pixelBudget / nativeW / nativeH)) : edgeScale;
    if (kind === 'video' && preset.id !== 'custom') {
      if (preset.id === 'medium') {
        const targetLong = nativeLong <= preset.videoEdge
          ? Math.min(nativeLong, Math.max(480, Math.round(nativeLong * 0.75)))
          : preset.videoEdge;
        requestedScale = targetLong / Math.max(nativeW, nativeH);
      } else if (preset.id === 'high' || preset.id === 'ultra') {
        requestedScale = Math.min(videoNativeScale, requestedScale);
      } else if (preset.id === 'native') {
        requestedScale = videoNativeScale;
      }
    }
    const scale = kind === 'png' && preset.id === 'high' && quality?.pngMode !== 'custom'
      ? Math.min(nativeScale, requestedScale) : requestedScale;
    let width = Math.max(1, Math.ceil(nativeW * scale - 1e-7));
    let height = Math.max(1, Math.ceil(nativeH * scale - 1e-7));
    if (kind === 'video' && preset.videoCodec !== 'png') {
      width += width % 2;
      height += height % 2;
      if (width % 4 === 2) width = width >= 4 ? width - 2 : 4;
    }
    if (pixelBudget && width * height > pixelBudget) {
      width = Math.max(4, 4 * Math.floor(nativeW * scale / 4));
      height = Math.max(2, 2 * Math.floor(nativeH * scale / 2));
    }
    if (![width, height].every(v => Number.isSafeInteger(v) && v > 0)) throw new Error('无法计算有效的原始尺寸');
    // Keep the native artwork limit before compressed video pads odd dimensions to even pixels.
    const nativeInfo = kind==='video' && preset.videoSizeMode==='original'
      ? {nativeLongEdge:Math.max(1, Math.ceil(Math.max(nativeW,nativeH)*nativeScale-1e-7))} : {};
    return { ...nativeInfo, width, height, scale, centerX: (bounds.minX + bounds.maxX) / 2, centerY: (bounds.minY + bounds.maxY) / 2 };
  };
  K.exportTimeline = (duration, quality, kind = 'gif') => {
    const preset = K.animationExportPreset(quality), video = kind === 'video';
    const fps = video ? preset.videoFps : preset.fps;
    const dur = Number.isFinite(duration) && duration > 0 ? duration : 1 / fps;
    // GIF uses centiseconds. Distribute rounding error instead of repeating
    // one rounded delay and slowing down the entire animation.
    const ticks = Math.max(2, Math.round(dur * 100));
    const frames = video ? Math.max(1, Math.ceil(dur * fps - Math.max(1e-5, dur * fps * 1e-7)))
      : Math.max(1, Math.min(Math.round(dur * fps), Math.floor(ticks / 2)));
    return { fps, duration: dur, frames,
      timeAt: k => k * dur / frames,
      delayAt: k => (Math.round((k + 1) * ticks / frames) - Math.round(k * ticks / frames)) * 10 };
  };
  // A reference illustration defines the frame. Isolated particles must not
  // enlarge a PNG or a video, and black export backgrounds must not affect it.
  K.illustrationPixelBounds = (rgba, width, height, insetScene=false) => {
    const count = width * height, queue = new Uint32Array(count);
    const components = excluded => {
    const seen = new Uint8Array(count), regions = [];
    for (let first = 0; first < count; first++) {
      if (seen[first] || excluded?.[first] || rgba[first * 4 + 3] < 8) continue;
      let head = 0, tail = 1, pixels = 0, minX = width, minY = height, maxX = 0, maxY = 0;
      queue[0] = first; seen[first] = 1;
      while (head < tail) {
        const index = queue[head++], x = index % width, y = Math.floor(index / width); pixels++;
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (!seen[next] && !excluded?.[next] && rgba[next * 4 + 3] >= 8) { seen[next] = 1; queue[tail++] = next; }
        }
      }
      regions.push({ minX, minY, maxX: maxX + 1, maxY: maxY + 1, pixels });
    }
    regions.sort((a, b) => b.pixels - a.pixels);
    return regions;
    };
    let regions = components();
    if (!regions.length) throw new Error('没有可导出的可见立绘');
    // Some game scenes contain an oversized, opaque black curtain. Alpha alone
    // counts the curtain as artwork and spends most video pixels on that border.
    // Trim only a flat dark surround on all four sides of a substantial inset
    // illustration. The picture can be off-center inside its source canvas;
    // gradients, edge-to-edge art and fully dark art stay intact.
    const outer = regions[0], ow = outer.maxX - outer.minX, oh = outer.maxY - outer.minY;
    const ix = Math.max(1, Math.floor(ow * .025)), iy = Math.max(1, Math.floor(oh * .025));
    if (ow > 32 && oh > 32) {
      const seeds = [[outer.minX + ix, outer.minY + iy], [outer.maxX - 1 - ix, outer.minY + iy],
        [outer.minX + ix, outer.maxY - 1 - iy], [outer.maxX - 1 - ix, outer.maxY - 1 - iy]].map(([x, y]) => y * width + x);
      const color = [0, 1, 2].map(c => rgba[seeds[0] * 4 + c]);
      const same = (index, tolerance) => rgba[index * 4 + 3] >= 8 && color.every((v, c) => Math.abs(rgba[index * 4 + c] - v) <= tolerance);
      if (Math.max(...color) <= 40 && seeds.every(index => rgba[index * 4 + 3] >= 240 && same(index, 4))) {
        const mask = new Uint8Array(count); let head = 0, tail = 0;
        for (const index of seeds) if (!mask[index]) { mask[index] = 1; queue[tail++] = index; }
        while (head < tail) {
          const index = queue[head++], x = index % width, y = Math.floor(index / width);
          for (const next of [x ? index - 1 : -1, x + 1 < width ? index + 1 : -1, y ? index - width : -1, y + 1 < height ? index + width : -1]) {
            if (next >= 0 && !mask[next] && same(next, 7)) { mask[next] = 1; queue[tail++] = next; }
          }
        }
        if (tail >= outer.pixels * .55) {
          const trimmed = components(mask), core = trimmed[0];
          if (core && core.pixels >= outer.pixels * .025 && core.pixels <= outer.pixels * .6
            && ((core.minX - outer.minX >= ow * .08 && outer.maxX - core.maxX >= ow * .08
              && core.minY - outer.minY >= oh * .08 && outer.maxY - core.maxY >= oh * .08)
              || (insetScene && core.pixels >= .86*(core.maxX-core.minX)*(core.maxY-core.minY)))) regions = trimmed;
        }
      }
    }
    const main = regions[0], result = { ...main }, span = Math.max(main.maxX - main.minX, main.maxY - main.minY);
    for (const item of regions.slice(1)) {
      const gap = Math.max(main.minX - item.maxX, item.minX - main.maxX, main.minY - item.maxY, item.minY - main.maxY, 0);
      if (item.pixels < main.pixels * .25 && !(item.pixels >= main.pixels * .02 && gap <= span * .12)) continue;
      result.minX = Math.min(result.minX, item.minX); result.minY = Math.min(result.minY, item.minY);
      result.maxX = Math.max(result.maxX, item.maxX); result.maxY = Math.max(result.maxY, item.maxY);
    }
    const x = Math.max(0, result.minX - 1), y = Math.max(0, result.minY - 1);
    return { x, y, width: Math.min(width, result.maxX + 1) - x, height: Math.min(height, result.maxY + 1) - y };
  };
  K.canvasIllustrationBounds = (source,insetScene=false) => {
    const factor = Math.min(1, 1024 / Math.max(source.width, source.height)), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * factor)); canvas.height = Math.max(1, Math.round(source.height * factor));
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); if (!ctx) throw new Error('无法读取立绘画面');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const crop = K.illustrationPixelBounds(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, insetScene);
    return { x: crop.x * source.width / canvas.width, y: crop.y * source.height / canvas.height,
      width: crop.width * source.width / canvas.width, height: crop.height * source.height / canvas.height };
  };
  function illustrationBoundsInReference(reference, source, yUp = true, insetScene=false) {
    const crop = K.canvasIllustrationBounds(source,insetScene), x = reference.centerX + (crop.x - reference.width / 2) / reference.scale;
    const y1 = reference.centerY + (yUp ? reference.height / 2 - crop.y - crop.height : crop.y - reference.height / 2) / reference.scale;
    return { minX: x, minY: y1, maxX: x + crop.width / reference.scale, maxY: y1 + crop.height / reference.scale };
  }
  function originalIllustrationSize(reference, quality, kind) {
    const halfWidth = reference.width / reference.scale / 2;
    const halfHeight = reference.height / reference.scale / 2;
    const { centerX, centerY } = reference;
    const bounds = { minX: centerX - halfWidth, maxX: centerX + halfWidth,
      minY: centerY - halfHeight, maxY: centerY + halfHeight };
    return { ...K.exportDimensions(bounds, quality, kind, 0), fullFrame: true, tiled: kind === 'png' };
  }
  K.refineIllustrationSize = (reference, source, quality, kind = 'png', yUp = true, insetScene=false) => {
    if (K.framing.original) return originalIllustrationSize(reference, quality, kind);
    const bounds = illustrationBoundsInReference(reference, source, yUp, insetScene);
    return { ...K.exportDimensions(bounds, quality, kind, 0), fullFrame: true, tiled: kind === 'png' };
  };
  K.animationFramingSize = (reference, duration, quality, kind, draw, visibleTime) => {
    if (K.framing.original) return originalIllustrationSize(reference, quality, kind);
    const sample = time => {
      try { return illustrationBoundsInReference(reference, draw(time)); }
      catch (error) {
        if (!/没有可导出的可见立绘/.test(error.message)) throw error;
        return null;
      }
    };
    for (const time of new Set([0, Math.min(.1, duration / 4), Math.min(.5, duration / 2)])) {
      const bounds = sample(time);
      if (bounds) return K.exportDimensions(bounds, quality, kind, 0);
    }
    if (!(duration > 0)) return null;
    // A delayed entrance can show a few small particles before the artwork.
    // Combine the substantial later poses while retaining the full timeline.
    const bounds = [.125, .25, .5, .75, .875, .99].map(fraction => sample(duration * fraction)).filter(Boolean);
    // A short effect can sit between all of the evenly spaced samples.
    if (!bounds.length && Number.isFinite(visibleTime)) {
      const effectBounds = sample(visibleTime);
      if (effectBounds) bounds.push(effectBounds);
    }
    const area = b => (b.maxX - b.minX) * (b.maxY - b.minY);
    if (!bounds.length) return null;
    const cutoff = Math.max(...bounds.map(area)) * .25;
    const visible = bounds.filter(b => area(b) >= cutoff);
    return K.exportDimensions({
      minX: Math.min(...visible.map(b => b.minX)), minY: Math.min(...visible.map(b => b.minY)),
      maxX: Math.max(...visible.map(b => b.maxX)), maxY: Math.max(...visible.map(b => b.maxY)),
    }, quality, kind, 0);
  };
  K.illustrationExportSize = (session, quality, kind = 'png') => {
    if (kind === 'png' && session.pngPixelsPerUnit) {
      quality = { ...K.exportPreset(quality), ...(typeof quality === 'object' ? quality : {}), pngPixelsPerUnit: session.pngPixelsPerUnit };
    }
    const cropFrame=K.crop?.saved();
    if (cropFrame) return {...K.exportDimensions(cropFrame,quality,kind,0), fullFrame:true, customCrop:true, tiled:kind==='png'};
    if (session.fixedFrame) {
      return { ...K.exportDimensions(session.fixedFrame, quality, kind, 0), fullFrame: true, tiled: kind === 'png' };
    }
    const reference = session.pngSize('medium');
    if (K.framing.original) return originalIllustrationSize(reference, quality, kind);
    const source = session.draw(null, reference, null);
    const size = K.refineIllustrationSize(reference, source, quality, kind, session.pixelYUp !== false);
    if (kind === 'video' && session.insetScene) {
      // Imported Live2D scenes can have a second opaque matte around the painted rectangle.
      const probe = {...size, ...K.exportDimensions({
        minX:size.centerX-size.width/(2*size.scale),maxX:size.centerX+size.width/(2*size.scale),
        minY:size.centerY-size.height/(2*size.scale),maxY:size.centerY+size.height/(2*size.scale)
      },'medium','png',0),tiled:false};
      return K.refineIllustrationSize(probe,session.draw(null,probe,null),quality,kind,session.pixelYUp!==false,true);
    }
    return size;
  };
  K.animationExportSize = async ({ session, duration, quality, kind, signal, onProgress }) => {
    const check = () => { if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError'); };
    if(kind==='video' && quality?.videoFramePlan && (!quality.videoFramePlan.valid || quality.videoFramePlan.valid()))return quality.videoFramePlan;
    if (kind === 'video' && quality?.videoSizeMode === 'original' && session.pngPixelsPerUnit) quality = {...quality,pngPixelsPerUnit:session.pngPixelsPerUnit};
    const cropFrame=K.crop?.saved();
    if (cropFrame) return {...K.exportDimensions(cropFrame,quality,kind,0),fullFrame:true,tiled:false,customCrop:true};
    const noArtwork = error => /没有可导出的可见(?:立绘|部件)/.test(error.message);
    try {
      check(); await onProgress?.(0); check();
      let size;
      try {
        if (K.framing.original && !session.fixedFrame && session.measure && duration > 0) {
          const timeline = K.exportTimeline(duration, quality, kind);
          const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
          for (let index = 0; index < timeline.frames; index++) {
            check();
            try {
              const frame = session.measure(timeline.timeAt(index));
              if (frame && [frame.minX, frame.minY, frame.maxX, frame.maxY].every(Number.isFinite)) {
                bounds.minX = Math.min(bounds.minX, frame.minX);
                bounds.minY = Math.min(bounds.minY, frame.minY);
                bounds.maxX = Math.max(bounds.maxX, frame.maxX);
                bounds.maxY = Math.max(bounds.maxY, frame.maxY);
              }
            } catch (error) {
              if (!noArtwork(error)) throw error;
            }
            if (index % 64 === 63) await onProgress?.((index + 1) / timeline.frames);
          }
          if (bounds.maxX > bounds.minX && bounds.maxY > bounds.minY) {
            size = { ...K.exportDimensions(bounds, quality, kind, 0), fullFrame: true, tiled: false };
          }
        }
        size ??= K.illustrationExportSize(session, quality, kind);
      } catch (error) {
        if (!session.measure || !(duration > 0) || !noArtwork(error)) throw error;
        // A fade-in may have a deliberately blank opening pose. Probe later
        // poses for framing, then rewind so the original opening is encoded.
        for (const [index, fraction] of [.125, .25, .5, .75, .99].entries()) {
          const time = duration * fraction;
          await onProgress?.((index + 1) / 6); check();
          session.rewind();
          try {
            const reference = { ...K.exportDimensions(session.measure(time), 'medium', 'png'), fullFrame: true, tiled: false };
            size = K.refineIllustrationSize(reference, session.draw(time, reference, null), quality, kind, session.pixelYUp !== false);
            break;
          } catch (probeError) {
            if (!noArtwork(probeError)) throw probeError;
          }
        }
        if (!size) throw error;
      }
      await onProgress?.(1); check(); return size;
    } finally { session.rewind(); }
  };
  K.pngExportPose = (skeletons, quality, ns, fixedFrame, frameView) => {
    const transform = skeleton => K.updateWorldTransform(skeleton, (ns || window.spine)?.Physics?.pose);
    const saved = skeletons.map(skeleton => ({ skeleton, scaleX: skeleton.scaleX, scaleY: skeleton.scaleY, x: skeleton.x, y: skeleton.y }));
    const reference = Math.abs(frameView?.scaleX ?? saved[0]?.scaleX) || 1;
    let native;
    if (fixedFrame && saved.length) {
      const { x, y } = frameView || saved[0];
      native = {
        minX: fixedFrame.minX + x / reference, maxX: fixedFrame.maxX + x / reference,
        minY: fixedFrame.minY + y / reference, maxY: fixedFrame.maxY + y / reference,
      };
    } else {
      const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const skeleton of skeletons) {
        transform(skeleton);
        const b = K.measureBounds(skeleton, ns);
        if (!b) continue;
        bounds.minX = Math.min(bounds.minX, b.minX); bounds.minY = Math.min(bounds.minY, b.minY);
        bounds.maxX = Math.max(bounds.maxX, b.maxX); bounds.maxY = Math.max(bounds.maxY, b.maxY);
      }
      native = Object.fromEntries(Object.entries(bounds).map(([key, value]) => [key, value / reference]));
    }
    const padding = fixedFrame ? 0 : undefined;
    const size = K.exportDimensions(native, quality, 'png', padding);
    return { size, quality, fixedFrame, probeSize: () => K.exportDimensions(native, 'medium', 'png', padding), useSize: next => Object.assign(size, next),
      apply(tile) { const factor = size.scale / reference, centerX = size.centerX * reference, centerY = size.centerY * reference; for (const item of saved) {
        const sk = item.skeleton;
        sk.scaleX = item.scaleX * factor; sk.scaleY = item.scaleY * factor;
        sk.x = (item.x - centerX) * factor + (tile ? (size.width - tile.width) / 2 - tile.x : 0);
        sk.y = (item.y - centerY) * factor + (tile ? tile.y - (size.height - tile.height) / 2 : 0);
        transform(sk);
      } },
      restore() { for (const item of saved) {
        Object.assign(item.skeleton, { scaleX: item.scaleX, scaleY: item.scaleY, x: item.x, y: item.y });
        transform(item.skeleton);
      } },
    };
  };
  K.videoSizeEstimate = (duration, quality) => {
    const preset = K.animationExportPreset(quality);
    const mb = Math.max(0, Number(duration) || 0) * preset.videoBitrate / 8 / 1e6;
    return `按目标码率估算约 ${mb.toFixed(1)} MB（实际随画面与编码器变化，兼容编码可能更大）`;
  };
  K.prepareExportMenu = (pop, prepare, mount) => {
    pop.closest('.stage-popup')?.classList.add('export-popup');
    const body = document.createElement('div');
    body.style.display = 'contents';
    pop.append(body);
    const open = () => body.isConnected && pop.style.display !== 'none';
    async function load() {
      const message = document.createElement('p');
      message.setAttribute('role', 'status');
      message.textContent = '正在准备导出用的原始贴图…';
      body.replaceChildren(message);
      try {
        await prepare();
        if (open()) mount(body);
      } catch (error) {
        if (!open()) return;
        message.textContent = error.message || '原始贴图加载失败';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = '重试';
        retry.onclick = load;
        body.replaceChildren(message, retry);
      }
    }
    load();
  };
  // Session storage survives a reload and is scoped to the current tab.
  const recoveryKey=()=> 'arthub.video.pending:'+location.pathname+'?'+new URLSearchParams(location.search).get('id');
  const recoveryStore={
    read(){try{return JSON.parse(sessionStorage.getItem(recoveryKey()));}catch{return null;}},
    write(record){try{sessionStorage.setItem(recoveryKey(),JSON.stringify(record));}catch{}},
    clear(token){try{if(this.read()?.token===token)sessionStorage.removeItem(recoveryKey());}catch{}}
  };
  const previousExport=recoveryStore.read();
  if(previousExport)window.addEventListener('load',()=>{
    K.toast('上次视频导出未完成。打开视频导出可降低参数重试。','info',8000);
  },{once:true});
  K.mountExportOptions = (pop, options) => {
    pop.closest('.stage-popup')?.classList.add('export-popup');
    if (options.prepareOriginals) {
      return K.prepareExportMenu(pop, options.prepareOriginals, body =>
        K.mountExportOptions(body, { ...options, prepareOriginals: null }));
    }
    const animation = options.kind === 'animation';
    const prefs = K.exportPrefs;
    const qualityKey = animation ? 'animationQuality' : 'pngQuality';
    const initialQuality = prefs.get(qualityKey, options.quality);
    const presets = animation ? K.videoExportPresets : K.exportPresets;
    const offline = document.body.classList.contains('pack-viewer-body');
    const shortNames = {medium:'标准',high:'高清',ultra:'超清',native:'原画',lossless:'原始尺寸',custom:'自定义'};
    let quality = (animation ? K.animationExportPreset(initialQuality) : K.exportPreset(initialQuality)).id;
    const pngPrefs = animation ? null : K.Store?.('png-export');
    let pngMode = pngPrefs?.get('sizeMode', 'preset') || 'preset', pngEdge = pngPrefs?.get('edge', 4096) || 4096;
    const forcedFormat = options.forceFormat === 'gif' || options.forceFormat === 'video' ? options.forceFormat : null;
    let format = forcedFormat || (prefs.get('format', options.format || 'video') === 'gif' ? 'gif' : 'video');
    const savedTransparent = prefs.get('pngTransparent', null);
    const initialTransparent = typeof savedTransparent === 'boolean' ? savedTransparent : !!options.transparent;
    const manualCamera = Number.isFinite(options.cameraAngle);
    pop.innerHTML = '<div class="col export-options"><div class="col-title">' + (animation ? '导出动画' : '导出 PNG') + '</div>'
      + (animation ? '<div class="export-formats" role="group" aria-label="动画文件格式"><button type="button" data-format="video">视频</button><button type="button" data-format="gif">GIF</button></div>' : '')
      + (K.inWorkspace ? '<div class="export-section-label">导出质量</div>' : '')
      + '<div class="export-choices" role="radiogroup" aria-label="导出质量">'
      + presets.map(p => {
        const sizing = p.pngEdge ? (p.id === 'high' ? '长边最多 ' : '长边 ') + p.pngEdge : '';
        const detail = animation ? '' : offline ? (sizing ? sizing + ' px' : '不缩放')
          : 'PNG · ' + (sizing ? sizing + ' 像素' : '原始尺寸');
        return '<button type="button" class="export-choice" role="radio" data-quality="' + p.id + '"><strong>'
          + (offline ? shortNames[p.id] || p.label : p.label) + '</strong><small>' + detail + '</small></button>';
      }).join('') + '</div>' + (animation ? K.customVideoFieldsHtml : '')
      + '<div class="export-detail" role="status"></div>'
      + (animation ? '' : '<details class="png-size-settings"><summary>尺寸设置（保持比例）</summary><label>尺寸方式<select class="png-size-mode" aria-label="PNG 尺寸方式"><option value="preset">按所选质量</option><option value="auto">自动适配设备</option><option value="custom">自定义长边</option></select></label><label class="png-edge-row" hidden>长边像素<input class="png-edge" type="number" min="1" max="2147483647" step="1" inputmode="numeric" aria-label="PNG 长边像素"></label><small class="muted">自动适配允许缩小；原始尺寸保留像素，超大图分块编码。</small></details><label><input type="checkbox" class="png-alpha"' + (initialTransparent ? ' checked' : '') + '> 透明背景</label>')
      + (typeof options.cameraLevel === 'boolean' ? '<label><input class="export-level" type="checkbox"' + (options.cameraLevel ? ' checked' : '') + '> '
        + (manualCamera ? '手动旋转当前镜头（仅导出）' : '水平校正当前镜头（仅导出）') + '</label>' : '')
      + (manualCamera ? '<label class="export-angle-row" hidden>旋转角度 <output></output><input class="export-angle" type="range" min="-30" max="30" step="0.5" aria-label="旋转角度"></label>' : '')
      + (animation ? '<output class="video-export-summary" data-dimensions hidden aria-live="polite"></output>' : '')
      + '<div class="export-actions"><button type="button" class="export-go"></button>'
      + (options.onCopy ? '<button type="button" class="export-copy">复制图片</button>' : '') + '</div></div>';
    // 手机抽屉里：顶部已有导出类型切换时，隐藏重复的「视频/GIF」行，质量选项改为单列避免文字截断。
    if (pop.querySelector('.export-kind-tabs')) {
      pop.querySelectorAll('.export-formats').forEach(node => { node.hidden = true; node.style.setProperty('display', 'none', 'important'); });
    }
    if (!offline && matchMedia('(max-width: 720px), (max-height: 520px) and (max-width: 1000px)').matches) {
      const mobileChoices = pop.querySelector('.export-choices');
      if (mobileChoices) mobileChoices.style.setProperty('grid-template-columns', 'minmax(0, 1fr)', 'important');
    }
    const buttons = [...pop.querySelectorAll('.export-choice')], go = pop.querySelector('.export-go');
    const formats = [...pop.querySelectorAll('[data-format]')];
    if (forcedFormat) for (const button of formats) button.hidden = button.dataset.format !== forcedFormat;
    const copy = pop.querySelector('.export-copy'), detail = pop.querySelector('.export-detail');
    let preparingTimer;
    const modeSelect = pop.querySelector('.png-size-mode'), edgeInput = pop.querySelector('.png-edge');
    if (modeSelect) { modeSelect.value = ['preset', 'auto', 'custom'].includes(pngMode) ? pngMode : 'preset'; pngMode = modeSelect.value; edgeInput.value = pngEdge; }
    const pngRequest = () => K.pngRequest(quality, pngMode, pngEdge);
    let videoQuality = quality, submitting=false;
    const recovery=document.createElement('div');
    recovery.className='col';recovery.hidden=true;
    if (offline) {
      recovery.classList.add('export-recovery');
      go.parentElement.before(recovery);
    } else go.before(recovery);
    const customVideo = animation ? K.mountCustomVideoFields(pop, options.getVideoProbeSize, options.openVideoTrial, options.trialVideoExport) : null;
    const videoRequest = () => customVideo.request(quality);
    if (customVideo) customVideo.group.oninput = () => {recovery.hidden=true;update();};
    const update = () => {
      clearTimeout(preparingTimer);
      if (animation && format !== 'video' && K.animationExportPreset(quality).videoOnly) { quality = 'high'; prefs.set(qualityKey, quality); options.onChange?.(quality); }
      buttons.forEach(button => { const preferred = button.dataset.quality === quality, selected = preferred && (animation || pngMode === 'preset');
        button.hidden = !!(animation && format !== 'video' && K.animationExportPreset(button.dataset.quality).videoOnly);
        button.style.display = button.hidden ? 'none' : '';
        button.classList.toggle('on', selected); button.setAttribute('aria-checked', String(selected)); button.tabIndex = preferred ? 0 : -1;
        if (animation) { const p = K.animationExportPreset(button.dataset.quality);
          const note = button.querySelector('small');
          const hint = format === 'video'
            ? (p.id === 'custom' ? '' : p.videoEdge ? '长边 ' + p.videoEdge : '原始尺寸')
            : '长边 ' + p.gifEdge + ' · ' + p.fps + ' 帧/秒';
          const text = offline && format === 'gif' ? p.gifEdge + ' px · ' + p.fps + ' 帧/秒'
            : offline ? hint : format === 'video' ? '' : 'GIF · ' + hint;
          if (note.textContent !== text) note.textContent = text;
        }
      });
      formats.forEach(button => { const selected = button.dataset.format === format;
        button.classList.toggle('on', selected); button.setAttribute('aria-pressed', String(selected)); });
      go.textContent = animation ? (format === 'video' ? '导出视频' : '导出 GIF') : '导出 PNG';
      if (modeSelect) pop.querySelector('.png-edge-row').hidden = pngMode !== 'custom';
      const video=animation && format==='video';
      recovery.style.display=video && !recovery.hidden?'':'none';
      pop.querySelector('.export-options').classList.toggle('is-video',video);
      customVideo?.setPreview(video ? quality : null);
      let request;
      try { request = animation ? (format === 'video' ? videoRequest() : K.animationExportPreset(quality)) : pngRequest();
        const description=options.getDetail(request,format,offline);
        detail.hidden=video;
        if (Array.isArray(description)) showExportFacts(detail, description);
        else if (video || !offline || animation || !options.getSize)
          detail.textContent=video?'':description+(animation && format==='gif'?' · GIF 每帧最多 256 色。':'');
        if (!animation && options.getSize) {
          const raw = options.getSize(request), size = K.pngSizePlan(raw, request);
          const oversized = copy && size.width * size.height > 64 * 1024 * 1024;
          if (copy) copy.disabled = oversized;
          const mode = size.adapted ? '已自动缩小' : pngMode === 'custom' ? '自定义尺寸' : quality === 'lossless' ? '原始尺寸' : '';
          if (offline) {
            showExportFacts(detail, [
              ['输出尺寸',size.width + ' × ' + size.height],['尺寸方式',mode],
              ['图像范围','按立绘裁剪'],['编码','PNG 无损'],['复制限制',oversized ? '超大图请保存文件' : ''],
            ]);
          } else {
            detail.textContent = '预计 '+size.width+'×'+size.height+' 像素'+(mode ? ' · '+mode : '')+' · 按立绘范围裁剪 · PNG 无损编码'+(oversized?' · 超大图片请下载文件':'');
          }
        } else if (copy) copy.disabled = false;
        go.disabled = submitting || (video && !customVideo.canExport()); }
      catch (error) { detail.hidden=video && quality==='custom' && !request; detail.textContent = error.message; go.disabled = true; if (copy) copy.disabled = true;
        if (options.isPreparing?.()) preparingTimer = setTimeout(() => { if (pop.isConnected) update(); }, 150);
      }
    };
    buttons.forEach((button, index) => {
      button.onclick = () => { recovery.hidden=true; quality = button.dataset.quality; if (modeSelect) { pngMode = modeSelect.value = 'preset'; pngPrefs?.set('sizeMode', pngMode); } prefs.set(qualityKey, quality); options.onChange?.(quality); update(); };
      button.onkeydown = event => {
        if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const step = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1;
        const shown = buttons.filter(item => !item.hidden), current = shown.indexOf(button);
        const next = shown[(current + step + shown.length) % shown.length]; next.click(); next.focus();
      };
    });
    formats.forEach(button => { button.onclick = () => { if (format === 'video') videoQuality = quality;
      format = button.dataset.format; if (format === 'video') { quality = videoQuality; prefs.set(qualityKey, quality); options.onChange?.(quality); }
      prefs.set('format', format); options.onFormatChange?.(format); update(); }; });
    if (modeSelect) { modeSelect.onchange = () => { pngMode = modeSelect.value; pngPrefs?.set('sizeMode', pngMode); update(); }; edgeInput.oninput = () => { pngEdge = edgeInput.value; if (Number(pngEdge) > 0) pngPrefs?.set('edge', pngEdge); update(); }; }
    const level = pop.querySelector('.export-level');
    const angleRow = pop.querySelector('.export-angle-row'), angle = angleRow?.querySelector('input');
    if (angle) {
      angle.value = options.cameraAngle;
      const label = angleRow.querySelector('output');
      const readAngle = () => { label.textContent = angle.value + '°'; };
      readAngle();
      angleRow.hidden = !level?.checked;
      angle.oninput = readAngle;
      angle.onchange = () => { options.onCameraAngle?.(angle.valueAsNumber); customVideo?.refresh(); update(); };
    }
    if (level) level.onchange = () => {
      if (angleRow) angleRow.hidden = !level.checked;
      options.onCameraLevel?.(level.checked); customVideo?.refresh(); update();
    };
    const transparent = () => !!pop.querySelector('.png-alpha')?.checked;
    function showRetry(message,record){
      const note=document.createElement('p');
      note.setAttribute('role','alert');note.textContent=message;
      const retry=document.createElement('button');retry.type='button';retry.className='edit-btn';
      const value={id:'custom',videoAdvanced:true,videoSizeMode:'edge',videoCodec:'auto',
        videoEdge:Math.max(2,Math.min(1280,Math.floor((record.edge||2560)/4)*2)),
        videoFps:Math.min(30,record.fps||30),videoBitrate:Math.min(8e6,record.rate||8e6)};
      retry.textContent='用长边 '+value.videoEdge+' · '+value.videoFps+' 帧/秒 · '+value.videoBitrate/1e6+' Mbps 重试';
      retry.onclick=()=>runExport(value);
      const dismiss=document.createElement('button');dismiss.type='button';dismiss.className='edit-btn';dismiss.textContent='关闭';
      dismiss.onclick=()=>{recovery.hidden=true;recoveryStore.clear(record.token);};
      recovery.replaceChildren(note,retry,dismiss);
      recovery.classList.remove('needs-confirmation');
      recovery.hidden=false;recovery.style.display='';
      if (offline) requestAnimationFrame(() => {
        if (recovery.isConnected && !recovery.hidden) recovery.scrollIntoView({block:'nearest'});
      });
    }
    function needsMobileChoice(){
      if(!animation || format!=='video' || !matchMedia('(pointer:coarse)').matches)return false;
      if(quality==='native' || quality==='ultra')return true;
      if(quality!=='custom')return false;
      const preset=videoRequest();
      return preset.videoSizeMode==='original' || preset.videoEdge>1920 || preset.videoFps>60 || preset.videoBitrate>32e6;
    }
    function showMobileChoice(){
      const note=document.createElement('p');
      note.setAttribute('role','status');
      if (!offline) note.textContent='高画质导出可能使手机浏览器刷新页面。可以先用较低负载导出。';
      const makeButton=(label,action)=>{
        const button=document.createElement('button');
        button.type='button';button.className='edit-btn';button.textContent=label;button.onclick=action;
        return button;
      };
      const selected=K.animationExportPreset(videoRequest());
      const safe={id:'custom',videoAdvanced:true,videoSizeMode:'edge',videoCodec:'auto',
        videoEdge:Math.min(selected.videoEdge||1280,1280),videoFps:Math.min(selected.videoFps||30,30),
        videoBitrate:Math.min(selected.videoBitrate||8e6,8e6)};
      const specs = '长边 '+safe.videoEdge+' px · '+safe.videoFps+' 帧/秒';
      if (offline) {
        note.textContent = '高画质占用内存较多。省内存模式将使用以下设置。';
        const facts = document.createElement('p');
        facts.className = 'export-file-info';
        showExportFacts(facts, [['长边', safe.videoEdge + ' px'], ['帧率', safe.videoFps + ' 帧/秒'], ['码率', safe.videoBitrate/1e6 + ' Mbps']]);
        const confirm = makeButton('省内存导出',()=>runExport(safe));
        confirm.classList.add('is-primary');
        recovery.classList.add('needs-confirmation');
        recovery.replaceChildren(note,facts,confirm,makeButton('按当前设置导出',()=>runExport(null,true)));
      } else {
        recovery.replaceChildren(note,
          makeButton('手机省内存导出 · '+specs+' · MP4',()=>runExport(safe)),
          makeButton('仍按当前设置导出',()=>runExport(null,true)));
      }
      recovery.hidden=false;recovery.style.display='';
      recovery.scrollIntoView({block:'nearest'});
      if (offline) recovery.querySelector('button').focus({preventScroll:true});
    }
    async function runExport(retryValue,confirmed=false){
      if(submitting || (!retryValue && go.disabled))return;
      if(!retryValue && !confirmed && needsMobileChoice()){showMobileChoice();return;}
      const video=animation && (retryValue || format==='video');
      let videoFileHandle = null;
      // Pick disk target synchronously inside the user click before any await so lossless MOV streams straight to disk.
      if (video && !retryValue && quality==='custom' && customVideo?.isLosslessSelected?.()) {
        const pickerHost = (() => { try { return window.top?.showSaveFilePicker ? window.top : window; } catch { return window; } })();
        if (typeof pickerHost.showSaveFilePicker === 'function') {
          try {
            videoFileHandle = await pickerHost.showSaveFilePicker({
              suggestedName: 'arthub-lossless.mov',
              types: [{ description: 'QuickTime MOV (PNG 无损)', accept: { 'video/quicktime': ['.mov'] } }],
            });
          } catch (pickErr) {
            if (pickErr?.name === 'AbortError') return;
          }
        }
      }
      const record={token:Date.now()+'-'+Math.random(),stage:'准备导出'};
      if(video)recoveryStore.write(record);
      recovery.hidden=true;submitting=true;go.disabled=true;
      try {
        const value=retryValue || (animation ? (format==='video' && (quality==='custom'||quality==='native') ? await customVideo.exportRequest(quality) : quality) : pngRequest());
        if (videoFileHandle && value && typeof value === 'object') value.videoFileHandle = videoFileHandle;
        if(video){
          const preset=K.animationExportPreset(value);
          const size=value.videoFramePlan || await options.getVideoProbeSize?.(preset);
          Object.assign(record,{edge:size?Math.max(size.width,size.height):preset.videoEdge,fps:preset.videoFps,rate:preset.videoBitrate});
          recoveryStore.write(record);
          if(!retryValue && matchMedia('(pointer:coarse)').matches && size && preset.videoCodec!=='png' &&
            (size.width*size.height>3840*2160 || preset.videoFps>60 || preset.videoBitrate>80e6) &&
            (options.openVideoTrial || options.trialVideoExport)){
            const job=K.exportProgress('video-trial');let trial;
            try{
              const {encodeSceneSample}=await import('./video-export-recommendation.mjs');
              trial=await options.openVideoTrial?.(job.signal);
              const trialSize=trial ? await trial.getSize(preset) : size;
              if(trialSize.width!==size.width || trialSize.height!==size.height)throw Error('试编画幅已变化，请重新选择导出');
              const result=await encodeSceneSample(K,{trial,exportSample:options.trialVideoExport,job},trialSize,
                {...preset,videoCodec:preset.videoCodec||'auto'},Math.min(.5,24/preset.videoFps));
              if(!result?.blob?.size)throw Error('短片试编未完成');
            }finally{trial?.dispose();job.close();}
          }
        }
        await options.onExport(value,transparent(),retryValue?'video':format);
      }catch(error){
        if(!K.isAbort(error)){
          if(video){
            showRetry('视频导出失败：'+(error.message||error),record);
            if(error.exportSize)K.videoRecovery(error,p=>runExport(p),recovery);
          }
          else K.toast(error.message,'err');
        }
      }finally{if(video)recoveryStore.clear(record.token);submitting=false;if(go.isConnected)update();}
    }
    go.onclick=()=>runExport();
    const interrupted=recoveryStore.read();
    if(animation && interrupted && interrupted.token===previousExport?.token)
      showRetry('上次视频导出未完成，可以降低参数重试。',interrupted);
    if (copy) copy.onclick = () => options.onCopy(animation ? quality : pngRequest(), transparent());
    update();
  };
  K.exportProgress = (kind = 'animation') => {
    const controller = new AbortController(), node = document.createElement('div');
    node.className = 'export-progress'; node.setAttribute('role', 'dialog'); node.setAttribute('aria-label', '动画导出进度'); node.setAttribute('aria-modal', 'true');
    node.innerHTML = '<div class="export-progress-card"><strong>正在导出动画</strong><div class="export-progress-text" role="status">准备资源…</div>'
      + '<progress max="1" value="0"></progress><button type="button">取消导出</button></div>';
    if (kind === 'png') { node.setAttribute('aria-label', 'PNG 导出进度'); node.querySelector('strong').textContent = '正在导出 PNG'; }
    if (kind==='video-trial' || kind==='video-limit') {
      const title = kind==='video-limit' ? '正在检测本机最高档' : '正在检测推荐画质';
      node.setAttribute('aria-label',title);
      node.querySelector('strong').textContent=title;
      node.querySelector('button').textContent='取消检测';
    }
    document.body.appendChild(node);
    const cancel = node.querySelector('button'), previousFocus = document.activeElement;
    cancel.onclick = () => controller.abort(); cancel.focus();
    const keydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); controller.abort(); }
      if (event.key === 'Tab') { event.preventDefault(); cancel.focus(); }
      // Keep viewer shortcuts and focus inside the export dialog until it closes.
      event.stopImmediatePropagation();
    };
    document.addEventListener('keydown', keydown, true);
    return { signal: controller.signal, cancel: () => controller.abort(),
      check() { if (controller.signal.aborted) throw new DOMException('已取消导出', 'AbortError'); },
      async update(value, text) {
        if (controller.signal.aborted) throw new DOMException('已取消导出', 'AbortError');
        node.querySelector('progress').value = value; node.querySelector('.export-progress-text').textContent = text;
        await new Promise(resolve => setTimeout(resolve, 0));
        if (controller.signal.aborted) throw new DOMException('已取消导出', 'AbortError');
      },
      close() { document.removeEventListener('keydown', keydown, true); node.remove(); previousFocus?.focus?.(); },
    };
  };
  K.finishMediaExport = (blob, filename, width, height, extra = null) => {
    const savedToDisk = !!blob?.savedToDisk;
    const mobileSave = !savedToDisk && typeof window.arthubSaveBlob === 'function';
    const downloadUrl = !savedToDisk && !mobileSave ? K.downloadBlob(blob, filename) : '';
    const video = blob.type.startsWith('video/');
    const button = document.getElementById(blob.type === 'image/png' ? 'btnPng' : 'btnGif');
    if (!button) {
      if (mobileSave) return window.arthubSaveBlob(blob,filename)
        .then(result => window.alert(result.path ? '已保存到 ' + result.path : '已交给系统分享，请在目标应用中确认保存。'))
        .catch(error => window.alert('保存未完成，' + (error?.message || '请检查存储空间')));
      return;
    }
    const pop = document.createElement('div');
    pop.className = 'stage-popup viewer-tools-popup export-popup';
    const box = document.createElement('div'); box.className = 'col export-result';
    const reveal = document.createElement('button');
    reveal.type = 'button';
    reveal.className = 'edit-btn';
    reveal.textContent = '打开所在文件夹';
    reveal.hidden = true;
    const showLocation = (status,path,open) => {
      const caption = document.createElement('span');
      caption.className = 'export-saved-path';
      caption.textContent = path;
      status.replaceChildren('已保存到', caption);
      reveal.hidden = !open;
      reveal.onclick = async () => {
        try { await open(); }
        catch { K.toast?.('无法打开文件夹，请按上方路径查找文件','info'); }
      };
    };
    const detail = document.createElement('p');
    const displaySize = savedToDisk ? (blob.savedSize || 0) : blob.size;
    const fileType = filename.split('.').pop().toUpperCase();
    const fileSize = (displaySize / 1048576).toFixed(2) + ' MB';
    const dimensions = width && height ? width + ' × ' + height : '';
    if (document.body.classList.contains('pack-viewer-body')) {
      detail.className = 'export-file-info';
      showExportFacts(detail, [
        ['文件格式',fileType], ['输出尺寸',dimensions], ['实际大小',fileSize],
        ['保存位置',savedToDisk ? '本地文件' : ''],
      ]);
    } else {
      detail.textContent = [fileType, dimensions, fileSize, savedToDisk ? '已直接保存到本地文件' : ''].filter(Boolean).join(' · ');
    }
    const url = savedToDisk ? (blob.poster ? URL.createObjectURL(blob.poster) : '') : URL.createObjectURL(blob);
    box.append(detail);
    if (extra?.rate) K.appendVideoRate(box, extra.rate, extra.onRetry, !!extra.live);
    if (savedToDisk) {
      if (url) {
        const preview = document.createElement('img');
        preview.alt = '首帧预览'; preview.src = url; box.append(preview);
      }
    } else {
      if (blob.type !== 'image/png' || width * height <= 64 * 1024 * 1024) {
        const preview = document.createElement(video ? 'video' : 'img');
        if (video) { preview.controls = true; preview.preload = 'none'; } else preview.alt = '导出预览';
        preview.src = url; box.append(preview);
      }
      if (mobileSave) {
        const status = document.createElement('p');
        status.setAttribute('role','status');
        status.style.overflowWrap = 'anywhere';
        const action = document.createElement('button');
        action.type = 'button'; action.className = 'edit-btn';
        box.append(status,reveal,action);
        const save = async () => {
          status.textContent = '正在保存到手机…';
          action.hidden = true;
          try {
            const result = await window.arthubSaveBlob(blob, filename);
            if (result.path && document.body.classList.contains('pack-viewer-body')) {
              showLocation(status,result.path,window.arthubOpenExportFolder);
            } else status.textContent = result.path ? '已保存到 ' + result.path : '已交给系统分享，请在目标应用中确认保存。';
            if (result.path && window.arthubMobile?.capabilities?.nativeShare) {
              action.textContent = '分享文件';
              action.onclick = () => window.arthubShareSaved(result).catch(() => K.toast?.('文件已保存，分享未完成','info'));
              action.hidden = false;
            }
          } catch (error) {
            status.textContent = '保存未完成，' + (error?.message || '请检查存储空间后重试');
            action.textContent = '重新保存';
            action.onclick = save;
            action.hidden = false;
          }
          if (!pop.isConnected) window.alert(status.textContent);
        };
        void save();
      } else {
        const save = document.createElement('a');
        save.href = url; save.download = filename; save.textContent = '再次保存'; save.className = 'edit-btn';
        const status = document.createElement('p');
        status.setAttribute('role','status');
        const track = link => {
          reveal.hidden = true;
          status.textContent = '可在下载记录中查看保存位置';
          try {
            window.top.arthubTrackExport?.(link, (path,open) => {
              if (path) showLocation(status,path,open);
              else status.textContent = '未确认保存，请检查下载记录或重新保存';
            });
          } catch { /* A normal browser cannot reveal the local file path. */ }
        };
        track(downloadUrl);
        save.addEventListener('click', () => track(url));
        box.append(status,reveal,save);
      }
    }
    pop.append(box); document.body.append(pop);
    K.attachPopupChrome(pop, { button, title: mobileSave ? '导出文件' : '导出完成', close() { pop.remove(); if (url) URL.revokeObjectURL(url); } });
  };
  K.downloadBlob = (blob, filename) => {
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return url;
  };
  K.awaitExportTask = (promise, signal) => {
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
      const abort = () => reject(new DOMException('已取消导出', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      promise.then(value => { signal.removeEventListener('abort', abort); resolve(value); },
        error => { signal.removeEventListener('abort', abort); reject(error); });
    });
  };
  K.canvasVideoEncodings = [
    { codec: 'avc', container: 'mp4', extension: 'mp4', label: 'MP4' },
    { codec: 'hevc', container: 'mp4', extension: 'mp4', label: 'MP4' },
    { codec: 'vp9', container: 'webm', extension: 'webm', label: 'WebM' },
    { codec: 'av1', container: 'webm', extension: 'webm', label: 'WebM' },
  ];
  K.manualVideoCodecError = preset => videoCodecLabels[preset.videoCodec] ? manualCodecError(preset) : null;
  K.videoEncodingCandidates = (preset, encodings, skipped = []) => {
    if (!videoCodecLabels[preset.videoCodec]) encodings=encodings.filter(e=>e.container==='mp4');
    if (preset.id !== 'custom') return encodings.filter(e=>!skipped.includes(e.codec));
    const available = encodings.filter(e => !skipped.includes(e.codec) && (!videoCodecLabels[preset.videoCodec] || e.codec === preset.videoCodec));
    const modes = preset.videoBitrateMode === 'variable' ? ['variable', 'constant'] : ['constant', 'variable'];
    return modes.flatMap(bitrateMode => available.map(e => ({ ...e, bitrateMode })));
  };
  K.allowRecorderFormat = (mime, skipped) => {
    if (!skipped?.length) return true;
    const codec = mime.includes('vp8') ? 'vp8' : mime.includes('vp9') ? 'vp9' : mime.includes('avc1') ? 'avc' : null;
    return codec && !skipped.includes(codec);
  };
  K.measureCustomVideo = async (result, preset, mode, codecName, skipped = []) => {
    if (preset.id !== 'custom') return result;
    let input, actual, fps;
    try {
      const codec = await import('./vendor/mediabunny-1.61.0.esm.js');
      input = new codec.Input({ source: new codec.BlobSource(result.blob), formats: codec.ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      codecName = await track.getCodec() || codecName;
      const stats = await track.computePacketStats();
      if (Number.isFinite(stats.averageBitrate) && stats.averageBitrate > 0) actual = stats.averageBitrate;
      if (Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 0) fps = stats.averagePacketRate;
    } catch (error) { console.warn('无法读取成片码率', error); }
    finally { input?.dispose(); }
    const tried = codecName ? [...new Set([...skipped, codecName])] : skipped;
    result.rate = { target: preset.videoBitrate, actual, fps, mode, codecName, tried, manual: !!videoCodecLabels[preset.videoCodec] };
    return result;
  };
  K.appendVideoRate = (panel, rate, retry, live = false) => {
    if (!rate) return;
    const line = document.createElement('p');
    line.className = 'export-rate-line';
    const mode = rate.mode === 'constant' ? '恒定码率模式' : rate.mode === 'variable' ? '可变码率模式' : '浏览器兼容录制';
    const target = rate.target / 1e6 + ' Mbps';
    const actual = rate.actual ? (rate.actual / 1e6).toFixed(2) + ' Mbps' : '';
    const codec = rate.codecName?.toUpperCase();
    const fps = rate.fps ? Number(rate.fps.toFixed(2)) + ' 帧/秒' : '';
    const differs = rate.actual && Math.abs(rate.actual - rate.target) > rate.target * .1;
    if (document.body.classList.contains('pack-viewer-body')) {
      showExportFacts(line, [
        ['编码', codec], ['实际帧率', fps], ['码率模式', mode],
        ['目标码率', target], ['实际码率', actual || '未能读取'],
      ]);
      if (differs) {
        const warning = document.createElement('span');
        warning.className = 'export-rate-hint';
        warning.textContent = '实际码率与目标相差超过 10%';
        line.append(warning);
      }
    } else {
      line.textContent = '目标 ' + target + ' · ' + (actual ? '成片 ' + actual : '未能读取成片码率')
        + ' · ' + [codec,fps,mode].filter(Boolean).join(' · ') + (differs ? ' · 偏离目标超过 10%' : '');
    }
    panel.append(line);
    if (differs) {
      if (!rate.codecName || rate.manual) return;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'edit-btn'; button.textContent = live ? '换编码器重新录制' : '换编码器重试';
      button.onclick = () => { K.closeToolPopup(); retry?.(rate.tried); };
      panel.append(button);
    }
  };
  K.showVideoRate = (button, rate, retry, live = false) => {
    if (!rate) return;
    const pop = document.createElement('div'); pop.className = 'stage-popup export-popup';
    const box = document.createElement('div'); box.className = 'col export-result';
    K.appendVideoRate(box, rate, retry, live);
    pop.append(box);
    document.body.append(pop);
    K.attachPopupChrome(pop, { button, title: '视频导出结果', close: () => pop.remove() });
  };
  // Keep large exports out of one growing ArrayBuffer. MP4 and WebM both
  // seek back to patch headers, so apply writes at their actual offsets.
  function videoFileOutput(codec, extension, large) {
    const chunkSize = 2 ** 20, blocks = [];
    const streamed = large && typeof WritableStream === 'function';
    let size = 0, zeroBlock;
    const target = streamed ? new codec.StreamTarget(new WritableStream({
      write({ position, data }) {
        for (let offset = 0; offset < data.length;) {
          const start = position + offset, index = Math.floor(start / chunkSize);
          const within = start % chunkSize, n = Math.min(chunkSize - within, data.length - offset);
          const previous = blocks[index];
          const parts = [];
          if (within) {
            if (previous) parts.push(previous.slice(0, within));
            const gap = within - (previous?.size || 0);
            if (gap > 0) parts.push(new Uint8Array(gap));
          }
          parts.push(data.subarray(offset, offset + n));
          if (previous && previous.size > within + n) parts.push(previous.slice(within + n));
          blocks[index] = new Blob(parts);
          offset += n;
        }
        size = Math.max(size, position + data.length);
      },
    }), { chunked: true, chunkSize }) : new codec.BufferTarget();
    const format = extension === 'mp4'
      ? new codec.Mp4OutputFormat({ fastStart: streamed ? false : 'in-memory' }) : new codec.WebMOutputFormat();
    return {
      output: new codec.Output({ format, target }),
      blob() {
        const type = 'video/' + extension;
        if (!streamed) return new Blob([target.buffer], { type });
        const parts = [];
        for (let i = 0; i * chunkSize < size; i++) {
          const block = blocks[i];
          if (block) parts.push(block);
          const gap = Math.min(size - i * chunkSize, chunkSize) - (block?.size || 0);
          if (gap) { zeroBlock ??= new Blob([new Uint8Array(chunkSize)]); parts.push(zeroBlock.slice(0, gap)); }
        }
        return new Blob(parts, { type });
      },
    };
  }
  K.writeCanvasVideo = async ({ canvas, duration, quality, draw, signal, onProgress }, codec, encoding = K.canvasVideoEncodings[0]) => {
    const { VideoSampleSource, Quality } = codec;
    const { makeSdrReader, createSdrPacketPolicy }=await import('./video-sdr.mjs');
    let read;
    const preset = K.animationExportPreset(quality), plan = K.exportTimeline(duration, quality, 'video');
    const videoBitrate = K.effectiveVideoBitrate(preset, canvas);
    const file = videoFileOutput(codec, encoding.container, plan.duration * videoBitrate / 8 >= 32 * 2 ** 20);
    const { output } = file;
    const check = () => { if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError'); };
    const abort = () => { output.cancel().catch(() => {}); };
    let finished = false;
    signal?.addEventListener('abort', abort, { once: true });
    try {
      check();
      read=makeSdrReader(canvas,codec.VideoSample,plan.frames>1);
      const colorPolicy = createSdrPacketPolicy();
      const source = new VideoSampleSource({ onEncodedPacket:colorPolicy.handle, codec: encoding.codec, quality: new Quality({ bitrate: videoBitrate, bitrateMode: encoding.bitrateMode }),
        latencyMode: encoding.latencyMode || 'quality', hardwareAcceleration: encoding.hardwareAcceleration,fullCodecString:encoding.fullCodecString });
      // Fixed-spacing timestamps keep the container strictly at the requested CFR;
      // the drawn animation time still follows the real clip duration.
      const frameStep = 1 / plan.fps;
      const gop = Math.max(1, Math.round(plan.fps));
      output.addVideoTrack(source, { frameRate: plan.fps }); await output.start();
      let lastReport = 0;
      for (let k = 0; k < plan.frames; k++) {
        check(); const time = plan.timeAt(k); draw(time);
        const stamp = k * frameStep;
        const sample=read(stamp,frameStep);
        try { await source.add(sample,{keyFrame:k%gop===0}); }
        finally { sample.close(); }
        if (onProgress) {
          const now = performance.now(), last = k === plan.frames - 1;
          if (!k || last || now - lastReport >= 80) {
            lastReport = now;
            await onProgress((k + 1) / plan.frames, stamp + frameStep);
          }
        }
      }
      check(); await output.finalize(); finished = true; colorPolicy.check(); check();
      const blob = file.blob();
      if (!blob.size) throw new Error('视频文件为空，请重试');
      return { blob, extension: encoding.extension, label: encoding.label };
    } catch (error) { check(); throw error; }
    finally { read?.close(); signal?.removeEventListener('abort', abort); if (!finished) await output.cancel().catch(() => {}); }
  };
  K.selectCanvasEncoding = async (options, codec) => {
    const preset=K.animationExportPreset(options.quality);
    const {signal}=options;
    const dimensions=options.canvas || options.size;
    const videoBitrate=K.effectiveVideoBitrate(preset,dimensions);
    const sw=dimensions.width%4===2 && navigator.userAgentData?.platform==='Windows' && navigator.userAgentData.brands.some(b=>b.brand==='Google Chrome');
    const formats=sw ? K.canvasVideoEncodings.flatMap(e=>e.codec==='avc'?[{...e,hardwareAcceleration:'prefer-software'},e]:[e]) : K.canvasVideoEncodings;
    const probeCache=K.selectCanvasEncoding.probeCache||(K.selectCanvasEncoding.probeCache=new Map());
    const candidates=K.videoEncodingCandidates(preset,formats,options.skippedCodecs);
    const skippedSet=new Set(options.skippedCodecs||[]);
    const auto=!videoCodecLabels[preset.videoCodec];
    const fallbackModes=preset.videoBitrateMode==='variable'?['variable','constant']:['constant','variable'];
    // Append software fallback (and VP9 WebM in auto mode) when hardware MP4 rejects the frame plan.
    if (auto) {
      if (!skippedSet.has('avc') && !candidates.some(c=>c.codec==='avc' && c.hardwareAcceleration==='prefer-software')) {
        candidates.push(...fallbackModes.map(m=>({codec:'avc',container:'mp4',extension:'mp4',label:'MP4',bitrateMode:m,hardwareAcceleration:'prefer-software'})));
      }
      if (!skippedSet.has('vp9')) {
        candidates.push(...fallbackModes.map(m=>({codec:'vp9',container:'webm',extension:'webm',label:'WebM',bitrateMode:m,hardwareAcceleration:'prefer-software'})));
      }
    } else if (!skippedSet.has(preset.videoCodec) && !candidates.some(c=>c.codec===preset.videoCodec && c.hardwareAcceleration==='prefer-software')) {
      const base=K.canvasVideoEncodings.find(e=>e.codec===preset.videoCodec);
      if (base) candidates.push(...fallbackModes.map(m=>({...base,bitrateMode:m,hardwareAcceleration:'prefer-software'})));
    }
    for (const candidate of candidates) {
      const encoding = {...candidate, latencyMode:options.latencyMode || 'quality'};
      // The bundled codec table can select L5 High before trying L5.1 Main.
      // Select a supported Main tier from both samples/second and bitrate.
      const pixels=dimensions.width*dimensions.height, perSecond=pixels*(options.frameRate || preset.videoFps);
      if(encoding.codec==='hevc' && pixels<=8912896 && perSecond<=534773760 && videoBitrate<=40e6){
        if(pixels>2228224 || perSecond>133693440 || videoBitrate>20e6){
          encoding.fullCodecString='hev1.1.6.L'+(perSecond<=267386880 && videoBitrate<=25e6?'150':'153')+'.B0';
        }else if(pixels>983040 || perSecond>33177600 || videoBitrate>10e6){
          encoding.fullCodecString='hev1.1.6.L'+(perSecond<=66846720 && videoBitrate<=12e6?'120':'123')+'.B0';
        }
      }
      try {
        const supported=await K.awaitExportTask(codec.canEncodeVideo(encoding.codec,{
          width:dimensions.width,height:dimensions.height,frameRate:options.frameRate || preset.videoFps,
          quality:new codec.Quality({bitrate:videoBitrate,bitrateMode:encoding.bitrateMode}),
          latencyMode:encoding.latencyMode,hardwareAcceleration:encoding.hardwareAcceleration,fullCodecString:encoding.fullCodecString
        }),signal);
        if (!supported) continue;
        if(options.audioSettings && !await codec.canEncodeAudio(encoding.container==='mp4'?'aac':'opus',{
          numberOfChannels:options.audioSettings.channelCount || 2,sampleRate:options.audioSettings.sampleRate || 48000,bitrate:128000
        })) continue;
        const probeKey=[encoding.codec,encoding.bitrateMode,encoding.hardwareAcceleration||'auto',dimensions.width,dimensions.height,
          options.frameRate||preset.videoFps,videoBitrate,encoding.latencyMode,options.audioSettings?'audio':''].join('|');
        if (probeCache.has(probeKey)) {
          if (probeCache.get(probeKey)) return encoding;
          continue;
        }
        // Allocate the probe surface only after the exact configuration passes capability checks.
        const canvas = options.canvas || document.createElement('canvas');
        try {
          if (!options.canvas) { canvas.width=dimensions.width; canvas.height=dimensions.height; }
          await K.writeCanvasVideo({...options,canvas,duration:1/preset.videoFps,draw(){},onProgress:undefined},codec,encoding);
          if (probeCache.size>=64) probeCache.clear();
          probeCache.set(probeKey,true);
        } catch (probeError) {
          if (!signal?.aborted && !K.isAbort(probeError)) {
            if (probeCache.size>=64) probeCache.clear();
            probeCache.set(probeKey,false);
          }
          throw probeError;
        } finally {
          if (!options.canvas) canvas.width=canvas.height=1;
        }
        return encoding;
      } catch(error) { if(signal?.aborted || K.isAbort(error)) throw error; }
    }
    return null;
  };
  K.codecFailure = (preset,size) => {
    const pixels=size.width*size.height, mbps=preset.videoBitrate/1e6;
    const hints=[];
    if (['avc','hevc'].includes(preset.videoCodec) && pixels>8912896) hints.push('像素超过 891 万，需更高硬件级别');
    if(preset.videoCodec==='hevc' && mbps>40) hints.push('码率超过 4K Main Tier 的 40 Mbps');
    const error = new Error((videoCodecLabels[preset.videoCodec] || '编码器') + ' 未能编码 '+size.width+'×'+size.height+' · '+preset.videoFps+' 帧/秒 · '+mbps+' Mbps。'
      +(hints.length?hints.join('；')+'。':'本机编码器拒绝了这组宽高、帧率和码率。')+'可在自定义面板一键调整。');
    error.exportSize={width:size.width,height:size.height};error.exportPreset=preset;
    return error;
  };
  K.videoPresetRecovery = (box,retry,close) => {
    const choices=document.createElement('details'), title=document.createElement('summary');
    choices.className='video-preset-recovery';title.textContent='使用网站预设导出';choices.append(title);
    for(const preset of K.videoExportPresets.filter(p=>p.id!=='custom' && p.id!=='native')){
      const button=document.createElement('button');
      button.type='button';button.className='edit-btn';button.textContent=preset.label;
      button.onclick=()=>{close?.();retry(preset);};
      choices.append(button);
    }
    box.append(choices);
  };
  K.videoRecovery = (error,retry,host) => {
    if (!error.exportSize || !error.exportPreset) return false;
    const {width,height}=error.exportSize, preset=error.exportPreset;
    const box=host || document.createElement('dialog');
    if (!host) {box.className='video-recovery';const msg=document.createElement('p');msg.textContent=error.message;box.append(msg);}
    const edge=Math.min(3840,Math.max(width,height));
    const safeEdge=Math.min(edge,Math.max(2,2*Math.floor((Math.min(edge,Math.max(width,height)*Math.sqrt(8912896/(width*height)))-2)/2)));
    const add=(text,apply)=>{const btn=document.createElement('button');btn.type='button';btn.textContent=text;btn.className='edit-btn';btn.onclick=()=>{if(!host)box.close();apply();};box.append(btn);};
    if(error.recheckLimit)add('重新检测本机最高并重试',async()=>{
      try{await retry(await error.recheckLimit());}
      catch(e){if(!K.isAbort(e))K.toast(e.message,'err');}
    });
    const mp4=['avc','hevc'].includes(preset.videoCodec);
    if(mp4 || width*height>8912896 || preset.videoBitrate>40e6){
      const adjusted = {...preset,id:'custom',videoAdvanced:true,videoSizeMode:'edge',videoEdge:safeEdge,videoBitrate:Math.min(32e6,preset.videoBitrate)};
      add(mp4?'保留MP4，自动降档':'保留编码，自动降档',async()=>{
        const label=host || box;
        const message=document.createElement('p');message.textContent='正在试编安全档…';label.append(message);
        try {
          const media=await import('./vendor/mediabunny-1.61.0.esm.js');
          const canvas=document.createElement('canvas');
          try {
            for(const [edge,fps,bitrate] of [[safeEdge,preset.videoFps,adjusted.videoBitrate],[Math.min(safeEdge,2560),Math.min(60,preset.videoFps),24e6],[Math.min(safeEdge,1920),Math.min(30,preset.videoFps),12e6],[Math.min(safeEdge,1280),Math.min(30,preset.videoFps),8e6]]){
              const candidate={...adjusted,videoFramePlan:undefined,videoEdge:edge,videoFps:Math.min(fps,preset.videoFps),videoBitrate:Math.min(bitrate,preset.videoBitrate)};
              const ratio=edge/Math.max(width,height);
              canvas.width=Math.max(4,Math.floor(width*ratio/4)*4);canvas.height=Math.ceil(height*ratio/2-1e-7)*2;
              if(await K.selectCanvasEncoding({canvas,quality:candidate},media)){await retry(candidate);return;}
            }
          }finally{canvas.width=canvas.height=1;}
          K.toast('所选格式未通过安全档试编，可改用 H.264 或 VP9。','info');
        }catch(e){K.toast(e.message,'err');}finally{message.remove();}
      });
    }
    if(mp4)add('保留原分辨率，改用WebM',()=>retry({...preset,id:'custom',videoAdvanced:true,videoCodec:'vp9',videoSizeMode:preset.videoSizeMode==='original'?'original':'edge',videoEdge:Math.max(width,height)}));
    else add('改用 H.264 · MP4',()=>retry({...preset,videoCodec:'avc'}));
    K.videoPresetRecovery(box,retry,host?null:()=>box.close());
    if(!host){add('关闭',()=>{});box.onclose=()=>box.remove();document.body.append(box);box.showModal();}
    return true;
  };
  K.invalidateFailedVideoLimit = async (quality,error) => {
    if(!quality?.videoFramePlan || K.isAbort(error))return;
    const {invalidateLimit}=await import('./video-limit-history.mjs');
    if(await invalidateLimit(K,quality,quality.videoFramePlan)){
      error.recheckLimit=quality.recheckLimit;
      error.exportPreset??=quality;
      error.exportSize??=quality.videoFramePlan;
      error.message+=' 已清除本档记录，再点「本机最高」会重新检测。';
    }
  };
  K.encodeCanvasVideo = async options => {
    const preset = K.animationExportPreset(options.quality);
    if(preset.videoCodec==='png') {
      const {encodePngMovie}=await import('./png-movie.mjs');
      const handle = options.quality?.videoFileHandle;
      const writable = handle ? await handle.createWritable() : null;
      const res = await encodePngMovie({...options,plan:K.exportTimeline(options.duration,preset,'video'),writable});
      if (writable && !res.blob) {
        const marker = Object.assign(new Blob([], { type: 'video/quicktime' }), { savedToDisk: true, savedSize: res.size, savedName: handle.name, poster: res.poster });
        return { ...res, blob: marker };
      }
      return res;
    }
    if (window.VideoEncoder && window.VideoFrame) {
      const codec=await import('./vendor/mediabunny-1.61.0.esm.js');
      const chosen=await K.selectCanvasEncoding(options,codec);
      if(chosen) {
        const auto=!videoCodecLabels[preset.videoCodec];
        const failed=[...(options.skippedCodecs||[])];
        let attemptCodec=chosen, attempt=0, lastCause;
        while (attemptCodec) {
          try {
            const result=await K.writeCanvasVideo(options,codec,attemptCodec);
            return K.measureCustomVideo(result,preset,attemptCodec.bitrateMode,attemptCodec.codec,failed);
          } catch (cause) {
            lastCause=cause;
            if (options.signal?.aborted || K.isAbort(cause)) throw cause;
            if (!auto || attempt >= 2) break;
            attempt++;
            failed.push(attemptCodec.codec);
            const next=await K.selectCanvasEncoding({...options,skippedCodecs:failed},codec);
            attemptCodec=next && !failed.includes(next.codec) ? next : null;
          }
        }
        const error = K.codecFailure({...preset,videoFramePlan:options.quality?.videoFramePlan},options.canvas);
        error.message = (attemptCodec?'试编通过，完整导出中断：':'没有其他可用编码器，完整导出失败：') + (lastCause?.message||'') + '。' + error.message;
        error.cause = lastCause;
        if(!options.inspection)await K.invalidateFailedVideoLimit(options.quality,error);
        throw error;
      }
    }
    if(videoCodecLabels[preset.videoCodec]) {
      const error=K.codecFailure({...preset,videoFramePlan:options.quality?.videoFramePlan},options.canvas);
      if(!options.inspection)await K.invalidateFailedVideoLimit(options.quality,error);
      throw error;
    }
    if(options.canvas.width*options.canvas.height>8912896){
      const error=K.codecFailure({...preset,videoCodec:'avc'},options.canvas);
      error.message='当前设备未通过 '+options.canvas.width+' × '+options.canvas.height+' 的 MP4 编码检测。可以保留尺寸改用 WebM，或保留 MP4 降档。';
      throw error;
    }
    let selected, lastError;
    const formats=K.videoExportFormats().filter(f=>f.extension==='mp4' && K.allowRecorderFormat(f.mimeType,options.skippedCodecs));
    if(!formats.length){
      const error=K.codecFailure({...preset,videoCodec:'avc'},options.canvas);
      error.message='当前设置无法导出 MP4，可降低分辨率重试，或手动选择 WebM。';
      throw error;
    }
    for (const format of formats) {
      try {
        await K.recordExactCanvasVideo({ ...options, duration: 1 / preset.videoFps, draw() {}, onProgress: undefined }, format);
        selected = format; break;
      } catch (error) { if (error.name === 'AbortError') throw error; lastError = error; }
    }
    if(!selected && !options.skippedCodecs?.length){
      const error=K.codecFailure({...preset,videoCodec:'avc'},options.canvas);
      error.message='当前设置的 MP4 试编失败，可降低分辨率重试，或手动选择 WebM。';
      throw error;
    }
    if (!selected) throw options.skippedCodecs?.length ? new Error('没有其他编码器支持当前设置，可使用上一次下载的文件') : lastError || new Error('当前浏览器没有可用的视频编码器');
    const result = await K.recordExactCanvasVideo(options, selected);
    return K.measureCustomVideo(result, preset, 'recorder', null, options.skippedCodecs);
  };
  K.recordExactCanvasVideo = async (options, format) => {
    const probePlan = K.exportTimeline(options.duration, options.quality, 'video');
    // Per-frame MediaRecorder start/stop is very slow for longer clips; use continuous recording instead.
    if (probePlan.frames > 24 && options.onProgress) return K.recordCanvasVideo(options, format);
    const codec = await K.awaitExportTask(import('./vendor/mediabunny-1.61.0.esm.js'), options.signal);
    const plan = probePlan, step = plan.duration / plan.frames;
    const stillCanvas = document.createElement('canvas');
    stillCanvas.width = options.canvas.width; stillCanvas.height = options.canvas.height;
    const stillContext = stillCanvas.getContext('2d');
    const paintStill = () => { stillContext.clearRect(0, 0, stillCanvas.width, stillCanvas.height); stillContext.drawImage(options.canvas, 0, 0); };
    let file, output, source, decoder, finished = false;
    try {
      for (let k = 0; k < plan.frames; k++) {
        if (options.signal?.aborted) throw new DOMException('已取消导出', 'AbortError');
        options.draw(plan.timeAt(k));
        let input, track, packet, captureError;
        for (const window of [Math.max(.1, step * 2), .3, .75]) {
          try {
            const still = await K.recordCanvasVideo({ ...options, canvas: stillCanvas, duration: window, draw: paintStill, onProgress: undefined }, format);
            input = new codec.Input({ source: new codec.BlobSource(still.blob), formats: codec.ALL_FORMATS });
            track = await input.getPrimaryVideoTrack();
            packet = track && await new codec.EncodedPacketSink(track).getFirstKeyPacket();
            if (packet) break;
            throw new Error('未能捕获完整视频帧，请重试');
          } catch (error) {
            input?.dispose(); input = null; captureError = error;
            if (error.name === 'AbortError' || options.signal?.aborted) throw error;
          }
        }
        if (!packet) throw captureError;
        try {
          if (!output) {
            decoder = await track.getDecoderConfig();
            file = videoFileOutput(codec, format.extension, plan.frames > 1);
            output = file.output;
            source = new codec.EncodedVideoPacketSource(await track.getCodec());
            output.addVideoTrack(source, { frameRate: 1 / step }); await output.start();
          }
          await source.add(new codec.EncodedPacket(packet.data, 'key', plan.timeAt(k), step), { decoderConfig: decoder });
        } finally { input.dispose(); }
        await options.onProgress?.((k + 1) / plan.frames, (k + 1) * step);
      }
      if (options.signal?.aborted) throw new DOMException('已取消导出', 'AbortError');
      await output.finalize(); finished = true;
      if (options.signal?.aborted) throw new DOMException('已取消导出', 'AbortError');
      return { blob: file.blob(), extension: format.extension, label: format.label };
    } finally { try { if (output && !finished) await output.cancel().catch(() => {}); } finally { stillCanvas.width = stillCanvas.height = 1; } }
  };
  K.videoExportFormats = (Recorder = window.MediaRecorder) => {
    if (!Recorder?.isTypeSupported) throw new Error('当前浏览器不支持视频导出，请使用 GIF');
    // Let the browser choose a profile for the actual adaptive frame size;
    // a fixed AVC level can be too restrictive for wide or square portraits.
    // Probe recording support, not merely whether an existing file can play.
    const formats = [];
    for (const mimeType of ['video/mp4', 'video/mp4;codecs=avc1.64002A',
      'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
      if (Recorder.isTypeSupported(mimeType)) {
        const mp4 = mimeType.startsWith('video/mp4');
        formats.push({ mimeType, extension: mp4 ? 'mp4' : 'webm', label: mp4 ? 'MP4' : 'WebM' });
      }
    }
    if (formats.length) return formats;
    throw new Error('当前浏览器没有可用的视频编码格式，请使用 GIF');
  };
  K.videoExportFormat = (Recorder = window.MediaRecorder) => K.videoExportFormats(Recorder)[0];
  K.recordCanvasVideo = async ({ canvas, duration, quality, draw, signal, onProgress, audioTrack }, format = K.videoExportFormat()) => {
    const preset = K.animationExportPreset(quality);
    if (!canvas.captureStream) throw new Error('当前浏览器不支持画面录制，请使用 GIF');
    const totalMs = (Number.isFinite(duration) && duration > 0 ? duration : 1 / preset.videoFps) * 1000;
    const checkAbort = () => { if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError'); };
    checkAbort(); draw(0);
    let stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
    const manualFrames = typeof track?.requestFrame === 'function';
    if (!manualFrames) {
      stream.getTracks().forEach(track => track.stop());
      stream = canvas.captureStream(preset.videoFps); track = stream.getVideoTracks()[0];
    }
    if (audioTrack) stream.addTrack(audioTrack);
    let recorder, stopTimer, recorderError;
    try {
      recorder = new window.MediaRecorder(stream, { mimeType: format.mimeType, videoBitsPerSecond: K.effectiveVideoBitrate(preset, canvas) });
      const chunks = [];
      let finish;
      const stopped = new Promise(resolve => { finish = resolve; });
      recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      recorder.onerror = event => { recorderError = event.error || new Error('视频编码失败'); finish(); };
      recorder.onstop = () => finish();
      recorder.start();
      const started = performance.now(), interval = 1000 / preset.videoFps;
      for (;;) {
        checkAbort();
        if (recorderError) throw recorderError;
        if (recorder.state !== 'recording') throw new Error('视频录制被中断，请重试');
        if (document.hidden) throw new Error('视频导出时请保持页面在前台，然后重试');
        const elapsed = performance.now() - started;
        if (elapsed >= totalMs) break;
        // Sample by elapsed time. A slower device may drop video frames but
        // must not stretch the animation or export only its beginning.
        draw(elapsed / 1000);
        if (manualFrames) track.requestFrame();
        await onProgress?.(Math.min(1, elapsed / totalMs), elapsed / 1000);
        const next = started + (Math.floor(elapsed / interval) + 1) * interval;
        await new Promise(resolve => setTimeout(resolve, Math.max(1, Math.ceil(Math.min(next, started + totalMs) - performance.now()))));
      }
      recorder.stop();
      await Promise.race([stopped, new Promise((_, reject) => {
        stopTimer = setTimeout(() => reject(new Error('视频编码没有完成，请重试或使用 GIF')), 10000);
      })]);
      checkAbort();
      if (recorderError) throw recorderError;
      const mimeType = recorder.mimeType || format.mimeType;
      const blob = new Blob(chunks, { type: mimeType });
      if (!blob.size) throw new Error('视频文件为空，请重试或使用 GIF');
      const mp4 = mimeType.startsWith('video/mp4');
      return { blob, extension: mp4 ? 'mp4' : 'webm', label: mp4 ? 'MP4' : 'WebM' };
    } finally {
      clearTimeout(stopTimer);
      if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch (_) {} }
      for (const track of stream.getTracks()) track.stop();
      if (recorder) recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
    }
  };

  // ---------- PNG 导出 ----------
  let exportCheckerCanvas;
  K.checkerColors = ['#151515', '#1b1b1b'];
  K.paintExportBackground = (ctx, width, height, background) => {
    ctx.clearRect(0, 0, width, height);
    if (!background) return;
    if (background === 'checker') {
      if (!exportCheckerCanvas) {
        exportCheckerCanvas = document.createElement('canvas'); exportCheckerCanvas.width = exportCheckerCanvas.height = 20;
        const tile = exportCheckerCanvas.getContext('2d');
        tile.fillStyle = K.checkerColors[0]; tile.fillRect(0, 0, 20, 20);
        tile.fillStyle = K.checkerColors[1]; tile.fillRect(0, 0, 10, 10); tile.fillRect(10, 10, 10, 10);
      }
      ctx.fillStyle = ctx.createPattern(exportCheckerCanvas, 'repeat');
    } else ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  };
  // A browser may silently allocate a smaller GPU drawing buffer than the
  // requested canvas, even below MAX_TEXTURE_SIZE. Render bounded tiles and
  // assemble them losslessly on a 2D canvas instead of cropping or downscaling.
  K.renderTiledPNG = (size, draw, background) => {
    const output = document.createElement('canvas'); output.width = size.width; output.height = size.height;
    const ctx = output.getContext('2d'); if (!ctx) throw new Error('导出画布不可用');
    K.paintExportBackground(ctx, size.width, size.height, background);
    for (let y = 0; y < size.height; y += 2048) for (let x = 0; x < size.width; x += 2048) {
      const tile = { x, y, width: Math.min(2048, size.width - x), height: Math.min(2048, size.height - y) };
      const source = draw(tile), gl = source.getContext('webgl2') || source.getContext('webgl');
      if (gl && (gl.drawingBufferWidth !== tile.width || gl.drawingBufferHeight !== tile.height)) throw new Error('设备无法分配导出绘图区域，请选择较低质量');
      ctx.drawImage(source, 0, 0, tile.width, tile.height, tile.x, tile.y, tile.width, tile.height);
    }
    return output;
  };
  K.loadPNGEncoder = () => import('./png-encoder.mjs?v=20261104-unified-final');
  K.pngTileSize = (size, tile, yUp = true) => ({ ...size,
    width: tile.width, height: tile.height, tile: true, tiled: false, fullFrame: true,
    centerX: size.centerX + (tile.x + tile.width / 2 - size.width / 2) / size.scale,
    centerY: size.centerY + (yUp ? -1 : 1) * (tile.y + tile.height / 2 - size.height / 2) / size.scale,
  });
  K.encodePNGFrame = async ({ size, request, drawTile, onSize, background, signal, onProgress, copy = false, sourceDensity = 0 }) => {
    const codec = await K.awaitExportTask(K.loadPNGEncoder(), signal);
    const check = () => { if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError'); };
    const scratch = document.createElement('canvas');
    let current = K.pngSizePlan(size, request), shrink = 0, edgeIndex = 0;
    if (copy && current.width * current.height > 64 * 1024 * 1024) throw new Error('超大 PNG 请下载保存，剪贴板可能无法承受此尺寸');
    const edges = [2048, 1024, 512];
    try {
      while (true) {
        check(); onSize?.(current);
        try {
          // Sample minified artwork on a 2x grid before reducing each tile.
          // Integer tile coordinates keep the filter aligned across tile boundaries.
          const samples = sourceDensity > current.scale * 1.25 ? 2 : 1;
          const frame = samples === 1 ? current : { ...current, width: current.width * samples,
            height: current.height * samples, scale: current.scale * samples };
          const result = await codec.encodePNG({ width: current.width, height: current.height, tileEdge: edges[edgeIndex] / samples, signal,
            onProgress: onProgress ? value => onProgress(value, current) : undefined,
            readTile: tile => {
              check();
              const renderTile = samples === 1 ? tile : { x: tile.x * samples, y: tile.y * samples,
                width: tile.width * samples, height: tile.height * samples };
              const source = drawTile(renderTile, frame);
              const gl = source.getContext('webgl2') || source.getContext('webgl');
              if (source.width !== renderTile.width || source.height !== renderTile.height || gl && (gl.isContextLost() || gl.drawingBufferWidth !== renderTile.width || gl.drawingBufferHeight !== renderTile.height)) {
                throw Object.assign(new Error('设备无法分配 PNG 绘图区域'), { code: 'PNG_ALLOCATION_FAILED' });
              }
              scratch.width = tile.width; scratch.height = tile.height;
              const ctx = scratch.getContext('2d', { willReadFrequently: true });
              if (!ctx || ctx.isContextLost?.()) throw Object.assign(new Error('PNG 像素缓存不可用'), { code: 'PNG_ALLOCATION_FAILED' });
              ctx.save(); ctx.translate(-tile.x, -tile.y);
              K.paintExportBackground(ctx, current.width, current.height, background); ctx.restore();
              ctx.drawImage(source, 0, 0, tile.width, tile.height);
              try { return ctx.getImageData(0, 0, tile.width, tile.height).data; }
              catch (error) { if (error.name === 'SecurityError') throw new Error('资源的跨域设置不允许读取图片像素'); throw Object.assign(error, { code: 'PNG_ALLOCATION_FAILED' }); }
            },
          });
          return { ...result, size: current };
        } catch (error) {
          check();
          if (error.code !== 'PNG_ALLOCATION_FAILED' && error.name !== 'RangeError' && error.name !== 'QuotaExceededError') throw error;
          if (edgeIndex < edges.length - 1) { edgeIndex++; continue; }
          if (request?.pngMode !== 'auto' || shrink++ >= 3 || Math.max(current.width, current.height) <= 64) throw new Error('当前设备内存不足，请选择自动适配或减小自定义尺寸');
          const factor = .75;
          current = { ...current, width: Math.max(1, Math.floor(current.width * factor)), height: Math.max(1, Math.floor(current.height * factor)), scale: current.scale * factor, adapted: true };
          edgeIndex = 0; await onProgress?.(0, current);
        }
      }
    } finally { scratch.width = scratch.height = 1; }
  };
  K.copyPNGBlob = async (blob, size) => {
    const makeFallbackErr = (msg) => { const e = new Error(msg); e.copyFallback = true; return e; };
    if (size.width * size.height > 64 * 1024 * 1024) throw makeFallbackErr('超大 PNG 请改用导出保存，剪贴板无法承受此尺寸');
    if (!navigator.clipboard?.write || !window.ClipboardItem) throw makeFallbackErr('当前环境不支持直接复制图片，请改用「导出 PNG」保存');
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); }
    catch (error) {
      if (error && error.name === 'NotAllowedError') throw makeFallbackErr('系统未允许写入图片剪贴板，请改用「导出 PNG」保存');
      throw makeFallbackErr('当前设备/WebView 不支持复制图片到剪贴板，请改用「导出 PNG」保存');
    }
  };
  // o: { canvas, scale=1, transparent=false, background, bg=[r,g,b],
  //      filename, resize(k), draw(transparent), restore() }
  // resize(k): 画布已变为 k 倍尺寸后,调整渲染器/变换;draw: 同步重绘一帧;restore(): 恢复
  K.exportPNG = async (o) => {
    if (K.pngExporting) throw new Error('已有 PNG 正在导出，请稍候');
    const canvas = o.canvas;
    const k = Math.max(1, o.scale || 1);
    const w0 = canvas.width, h0 = canvas.height;
    const kk = k;
    let blob, width, height, finalSize;
    const job = K.exportProgress('png');
    K.pngExporting = true;
    try {
      await job.update(0, '正在识别立绘范围…');
      if (o.pose && !o.pose.fixedFrame && !K.framing.original) {
        const probe = o.pose.probeSize(); o.pose.useSize(probe);
        canvas.width = probe.width; canvas.height = probe.height;
        o.resize?.(1, { x: 0, y: 0, width: probe.width, height: probe.height }); o.draw(true);
        o.pose.useSize(K.refineIllustrationSize(probe, canvas, o.pose.quality));
      }
      width = o.size ? o.size.width : Math.round(w0 * kk);
      height = o.size ? o.size.height : Math.round(h0 * kk);
      if (![width, height].every(v => Number.isSafeInteger(v) && v > 0)) throw new Error('无法计算有效的导出尺寸');
      const result = await K.encodePNGFrame({ size: { ...(o.size || {}), width, height, scale: o.size?.scale || 1 }, request: o.pose?.quality || o.quality,
        background: o.transparent ? null : o.background, signal: job.signal, copy: !!o.copy,
        onSize: size => { if (o.pose) o.pose.useSize(size); },
        onProgress: (value, size) => job.update(value, `分块编码 PNG · ${size.width}×${size.height}${size.adapted ? ' · 适配尺寸' : ''} · ${Math.round(value * 100)}%`),
        drawTile: tile => { canvas.width = tile.width; canvas.height = tile.height; o.resize?.(kk, tile); o.draw(true); return canvas; },
      });
      blob = result.blob; finalSize = result.size; width = finalSize.width; height = finalSize.height;
    } finally {
      canvas.width = w0;
      canvas.height = h0;
      try { if (o.restore) o.restore(); } finally { K.pngExporting = false; job.close(); }
    }
    // copy 模式: 写入剪贴板而非下载
    if (o.copy) {
      await K.copyPNGBlob(blob, finalSize);
      return { w: width, h: height, size: blob.size, copied: true, adapted: finalSize.adapted };
    }
    K.finishMediaExport(blob, o.filename || ('spine-' + Date.now() + '.png'), width, height);
    return { w: width, h: height, size: blob.size, adapted: finalSize.adapted };
  };

  // ---------- 杂项 ----------
  K.esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  // ---------- Toast 通知 ----------
  const toastChannels = new Map();
  const removeToast = t => {
    clearTimeout(t._expiry); clearTimeout(t._fade);
    if (toastChannels.get(t.dataset.channel) === t) toastChannels.delete(t.dataset.channel);
    t.remove();
  };
  K.clearToasts = channel => {
    if (channel) { const t = toastChannels.get(channel); if (t) removeToast(t); }
    else document.querySelectorAll('.toast').forEach(removeToast);
  };
  K.toast = (msg, type = 'info', ms = 2600, channel = '') => {
    if (!channel && /部件编辑|骨骼编辑|恢复点击|点击播放语音|姿势锁定|锁定当前姿势/.test(String(msg))) channel = 'mode';
    if (channel) K.clearToasts(channel);
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const t = document.createElement('div');
    t.className = 'toast ' + type;
    t.dataset.channel = channel;
    t.textContent = msg;
    wrap.appendChild(t);
    if (channel) toastChannels.set(channel, t);
    while (wrap.children.length > 3) removeToast(wrap.firstElementChild);
    t._expiry = setTimeout(() => {
      t.style.transition = 'opacity .25s, transform .25s';
      t.style.opacity = '0';
      t.style.transform = 'translateX(16px)';
      t._fade = setTimeout(() => removeToast(t), 260);
    }, ms);
  };

  // ---------- 右键菜单 ----------
  // items: [{label, fn, danger?, sep?}] —— 在 (x,y) 显示,点选或点外关闭
  let menuDismiss = null;
  K.showMenu = (items, x, y, options = {}) => {
    const dock = options.moreMenu && document.getElementById('workspace-tools');
    if (dock) {
      document.querySelector('#floatPanel.open [data-panel-close], #floatPanel.open #panel-close, #floatPanel.open .rp-panel-close')?.click();
      document.getElementById('floatPanel')?.classList.remove('open');
      document.querySelector('#playbar:not(.collapsed) #sitePlaybackClose')?.click();
    }
    K.closeToolPopup?.();
    K.closeThemePalette?.();
    K.hideMenu();
    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.setAttribute('role', 'menu');
    menu.addEventListener('keydown', event => { if (event.key !== 'Escape') event.stopPropagation(); });
    if (options.title) {
      menu.setAttribute('aria-label', options.title);
      const head = document.createElement('div');
      head.className = 'arthub-popup-head';
      const title = document.createElement('strong'); title.textContent = options.title;
      const dismiss = document.createElement('button'); dismiss.type = 'button';
      dismiss.className = 'arthub-popup-close';
      if (dock) dismiss.textContent = '收起';
      else dismiss.innerHTML = K.uiIcon('close');
      dismiss.title = dock ? '收起工具栏' : '关闭' + options.title;
      dismiss.setAttribute('aria-label', dismiss.title);
      dismiss.onclick = event => { event.stopPropagation(); K.hideMenu(); options.owner?.focus(); };
      head.append(title, dismiss); menu.append(head);
    }
    if (options.moreMenu) menu.classList.add('site-more-menu');
    if (options.partPick) menu.classList.add('part-pick-menu');
    for (const it of items) {
      if (it.sep) { const s = document.createElement('div'); s.className = 'sep'; menu.appendChild(s); continue; }
      if (it.heading) {
        const h = document.createElement('div'); h.className = 'menu-heading'; h.textContent = it.heading; menu.appendChild(h);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      const text = document.createElement('span'); text.textContent = it.label; b.appendChild(text);
      b.setAttribute('role', typeof it.checked === 'boolean' ? 'menuitemcheckbox' : 'menuitem');
      if (typeof it.checked === 'boolean') {
        b.setAttribute('aria-checked', String(it.checked));
        const mark = document.createElement('span'); mark.className = 'menu-mark'; mark.textContent = it.checked ? '✓' : ''; b.appendChild(mark);
      }
      if (it.shortcut) { const hint = document.createElement('span'); hint.className = 'menu-shortcut'; hint.textContent = it.shortcut; b.appendChild(hint); }
      b.disabled = !!it.disabled;
      if (it.danger) b.className = 'danger';
      b.onclick = (event) => {
        event.stopPropagation();
        if (!dock || !it.keepOpen) K.hideMenu();
        it.fn && it.fn();
        if (dock && it.keepOpen && typeof it.checked === 'boolean') {
          it.checked = !it.checked;
          b.setAttribute('aria-checked', String(it.checked));
          b.querySelector('.menu-mark').textContent = it.checked ? '✓' : '';
        }
      };
      menu.appendChild(b);
    }
    (dock || document.body).appendChild(menu);
    options.owner?.setAttribute('aria-expanded', 'true');
    // The entrance animation scales getBoundingClientRect(); layout dimensions
    // keep the final menu and its last item inside small screens.
    if (!dock) {
      const offset = options.partPick ? 10 : 0;
      menu.style.left = Math.max(8, Math.min(x + offset, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(y + offset, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    }
    const close = (event) => {
      // 菜单内部点击先交给菜单项自身处理，不能被“点击外部关闭”抢先移除。
      if (event?.type === 'click' && (menu.contains(event.target) || options.owner?.contains(event.target))) return;
      menu.remove();
      document.removeEventListener('click', close, true);
      window.removeEventListener('blur', close);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', close);
      options.owner?.setAttribute('aria-expanded', 'false');
      if (menuDismiss === close) menuDismiss = null;
    };
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); options.owner?.focus(); } };
    menuDismiss = close;
    if (!dock) {
      setTimeout(() => { if (menu.isConnected) document.addEventListener('click', close, true); }, 0);
      window.addEventListener('blur', close);
      window.addEventListener('resize', close);
    }
    document.addEventListener('keydown', escape);
    if (options.title) menu.querySelector('.arthub-popup-close')?.focus({ preventScroll: true });
    return menu;
  };
  K.hideMenu = () => { if (menuDismiss) menuDismiss(); else document.querySelector('.ctx-menu')?.remove(); };

  // One dismissible surface at a time. Native viewer handlers still own content.
  let toolPopupDismiss = null;
  K.closeToolPopup = () => toolPopupDismiss?.();
  K.attachPopupChrome = (pop, { button, title, close, keepOpenOnPointer }) => {
    K.closeToolPopup(); K.hideMenu(); K.closeThemePalette?.();
    const dock = document.getElementById('workspace-tools');
    const siteExport = dock && (button?.id === 'btnPng' || button?.id === 'btnGif')
      ? document.getElementById('siteExport')
      : null;
    const siteVoice = dock && (button?.id === 'btnVoice' || button?.id === 'btnVoiceSettings')
      ? document.getElementById('siteVoice')
      : null;
    const dockOwner = (siteExport && !siteExport.hidden) ? siteExport
      : (siteVoice && !siteVoice.hidden) ? siteVoice : button;
    if (dock) {
      document.querySelector('#floatPanel.open [data-panel-close], #floatPanel.open #panel-close, #floatPanel.open .rp-panel-close')?.click();
      document.getElementById('floatPanel')?.classList.remove('open');
      document.querySelector('#playbar:not(.collapsed) #sitePlaybackClose')?.click();
      dock.append(pop);
      pop.dataset.dockedTool = dockOwner?.id || '';
      dockOwner?.setAttribute('aria-expanded', 'true');
    }
    const owner = button?._kitMenuAnchor || (button?.classList.contains('kit-secondary-tool') || button?.getBoundingClientRect().width < 2
      ? document.querySelector('.kit-more-tool') || button : button);
    pop.classList.add('arthub-tool-popup');
    if (K.inWorkspace) title = dockOwner === siteExport ? '导出' : dockOwner === siteVoice ? '声音' : (pop.querySelector('.export-options .col-title')?.textContent.trim() || title);
    pop.setAttribute('role', dock ? 'region' : 'dialog'); pop.setAttribute('aria-label', title);
    if (!pop.dataset.popupKeys) {
      pop.dataset.popupKeys = '1';
      pop.addEventListener('keydown', event => event.stopPropagation());
    }
    const head = document.createElement('div'); head.className = 'arthub-popup-head';
    const caption = document.createElement('strong'); caption.textContent = title;
    const repeatedTitle = pop.querySelector('.col-title');
    if (repeatedTitle && (repeatedTitle.textContent.trim() === title.trim() || dockOwner === siteExport)) repeatedTitle.remove();
    const dismiss = document.createElement('button'); dismiss.type = 'button';
    dismiss.className = 'arthub-popup-close'; dismiss.title = dock ? '收起工具栏' : '关闭' + title;
    dismiss.setAttribute('aria-label', dismiss.title);
    if (dock) dismiss.textContent = '收起';
    else dismiss.innerHTML = K.uiIcon('close');
    head.append(caption, dismiss); pop.prepend(head);
    if (dock && dockOwner === siteExport && (pop.querySelector('.export-options') || pop.querySelector('.video-options') || pop.classList.contains('export-popup')) && !pop.querySelector('.export-result')) {
      const pngBtn = document.getElementById('btnPng');
      const gifBtn = document.getElementById('btnGif');
      const isFated = document.body.classList.contains('fated-viewer');
      const formatButtons = [...pop.querySelectorAll('.export-formats button[data-format]')];
      const hasGifOption = !isFated && (button.id === 'btnPng' || !formatButtons.length || formatButtons.some(node => node.dataset.format === 'gif'));
      let currentTab = button.id === 'btnPng'
        ? 'png'
        : (K.exportPrefs.get('format', 'video') === 'gif' && hasGifOption ? 'gif' : 'video');
      K.exportPrefs.set('kind', currentTab === 'png' ? 'png' : 'animation');
      const tabs = document.createElement('div');
      tabs.className = 'export-kind-tabs';
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', '导出类型');
      const tabSpecs = [
        ['png', '静图', pngBtn, null],
        ['video', '视频', gifBtn, 'video'],
        ...(hasGifOption ? [['gif', 'GIF', gifBtn, 'gif']] : []),
      ];
      const tabButtons = [];
      const syncTabs = () => {
        for (const tab of tabButtons) {
          const selected = tab.dataset.exportTab === currentTab;
          tab.setAttribute('aria-selected', String(selected));
          tab.classList.toggle('on', selected);
        }
      };
      tabs.style.setProperty('grid-template-columns', `repeat(${Math.max(1, tabSpecs.length)}, minmax(0, 1fr))`, 'important');
      tabs.style.setProperty('width', '100%', 'important');
      for (const [id, label, targetBtn, nextFormat] of tabSpecs) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.dataset.exportTab = id;
        tab.textContent = label;
        tab.disabled = !targetBtn || targetBtn.disabled || targetBtn.hidden;
        tab.onclick = (event) => {
          event.stopPropagation();
          if (currentTab === id || tab.disabled) return;
          if (id === 'png') {
            K.exportPrefs.set('kind', 'png');
            pngBtn.click();
            return;
          }
          K.exportPrefs.set('kind', 'animation');
          K.exportPrefs.set('format', nextFormat);
          if (button.id === 'btnGif') {
            const inner = pop.querySelector('.export-formats button[data-format="' + nextFormat + '"]');
            if (inner) {
              currentTab = id;
              inner.click();
              const scroll = pop.querySelector('.output-scroll');
              if (scroll) scroll.scrollTop = 0;
              syncTabs();
              return;
            }
          }
          gifBtn.click();
        };
        tabButtons.push(tab);
        tabs.append(tab);
      }
      syncTabs();
      pop.classList.add('has-kind-tabs');
      pop.querySelectorAll('.export-formats').forEach(node => { node.hidden = true; node.style.setProperty('display', 'none', 'important'); });
      head.after(tabs);
    }
    const position = () => {
      if (!pop.isConnected) { finish(); return; }
      if (pop.classList.contains('export-popup') && window.visualViewport) {
        pop.style.setProperty('--export-visible-height', visualViewport.height + 'px');
        pop.style.setProperty('--export-visible-top', visualViewport.offsetTop + 'px');
      }
      const r = owner?.getBoundingClientRect() || {left:8, right:8, top:8, bottom:8};
      const left = Math.max(8, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8));
      const below = r.bottom + 8;
      const top = below + pop.offsetHeight <= innerHeight - 8 ? below : Math.max(8, r.top - pop.offsetHeight - 8);
      pop.style.left = left + 'px'; pop.style.top = top + 'px';
    };
    const finish = (restoreFocus = false) => {
      if (pop._toolDismiss !== finish) return;
      pop._toolDismiss = null;
      if (dock) {
        delete pop.dataset.dockedTool;
        dockOwner?.setAttribute('aria-expanded', 'false');
      }
      if (toolPopupDismiss === finish) toolPopupDismiss = null;
      observer?.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
      close();
      const focusTarget = dock && dockOwner?.isConnected ? dockOwner : owner;
      if (restoreFocus && focusTarget?.isConnected) focusTarget.focus();
    };
    const outside = event => { if (!pop.contains(event.target) && !keepOpenOnPointer?.(event.target)) finish(); };
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopImmediatePropagation(); finish(true);
    };
    const observer = !dock && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(position) : null;
    dismiss.onclick = event => { event.stopPropagation(); finish(true); };
    pop._toolDismiss = toolPopupDismiss = finish;
    if (!dock) {
      document.addEventListener('pointerdown', outside, true);
      window.addEventListener('resize', position);
      window.visualViewport?.addEventListener('resize', position);
      observer?.observe(pop); position();
    }
    document.addEventListener('keydown', escape, true);
    dismiss.focus({preventScroll:true});
    return finish;
  };
  K.makeStagePopup = (button, onOpen) => {
    const pop = document.createElement('div'); pop.className = 'stage-popup';
    pop.style.position = 'fixed'; pop.style.display = 'none'; document.body.appendChild(pop);
    const api = { close() { if (pop._toolDismiss) pop._toolDismiss(); else pop.style.display = 'none'; } };
    button.addEventListener('click', event => {
      event.stopPropagation(); const show = pop.style.display === 'none';
      api.close(); K.closeToolPopup(); K.hideMenu();
      if (!show) return;
      pop.innerHTML = ''; onOpen(pop); pop.style.display = 'flex';
      const rawTitle = button.title || button.dataset.railTip || button.getAttribute('aria-label') || '功能设置';
      K.attachPopupChrome(pop, {button, title: rawTitle.replace(/\s*[（(][^）)]*[）)]\s*$/, ''), close:()=>{pop.style.display='none';}});
    });
    pop.addEventListener('click', event => event.stopPropagation());
    pop.addEventListener('pointerdown', event => event.stopPropagation());
    return api;
  };

  // ---------- 清爽界面层 ----------
  // 不改变具体查看器的业务逻辑，只把低频工具收进统一的“更多”菜单。
  // 这样资源页仍保留原有按钮和事件，旧快捷键也不会失效。
  K.initCleanChrome = () => {
    const root = document.documentElement;
    root.dataset.gavUi = 'clean';
    const panel = document.getElementById('floatPanel');
    const partsTrigger = document.getElementById('btnParts');
    const animTrigger = document.getElementById('btnAnimTab');
    // BD2/NIKKE 的浮动面板原页面漏了 tab click 监听；
    // 顶部按钮仍然有完整状态逻辑，复用它们可以避免复制业务状态。
    if (panel && partsTrigger && animTrigger && panel.dataset.kitTabFix !== '1') {
      panel.dataset.kitTabFix = '1';
      for (const tab of panel.querySelectorAll('.rp-tabs button[data-tab]')) {
        tab.addEventListener('click', () => {
          const target = tab.dataset.tab;
          if (target === panel.dataset.tab) return;
          if (target === 'parts' && !(K.inWorkspace && K.workspacePhone?.matches)) partsTrigger.click();
          else if (target === 'anim') {
            animTrigger._kitSwitchTab = true;
            try { animTrigger.click(); } finally { delete animTrigger._kitSwitchTab; }
          }
          else {
            // 只切换列表标签，画面点选和姿势编辑各自从面板内开启。
            panel.dataset.tab = target;
            panel.classList.add('open');
            panel.querySelectorAll('.rp-tabs button').forEach(x => x.classList.toggle('on', x === tab));
            panel.querySelectorAll('.rp-page').forEach(page => page.classList.toggle('on', page.dataset.page === target));
          }
        });
      }
    }
    // 面板内部提供明确的关闭按钮，避免用户必须再次寻找外部工具按钮。
    if (panel && panel.dataset.kitCloseFix !== '1') {
      panel.dataset.kitCloseFix = '1';
      const closeButton = panel.querySelector('[data-panel-close]');
      if (closeButton) {
        closeButton.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          panel.classList.remove('open');
          panel.querySelectorAll('.rp-tabs button').forEach(button => button.classList.remove('on'));
          ['btnParts', 'btnAnimTab', 'btnLayerPanel', 'btnAnimPanel', 'btnPanel']
            .map(id => document.getElementById(id))
            .filter(Boolean)
            .forEach(button => {
              button.classList.remove('on');
              if (button.id === 'btnPanel') button.classList.remove('active');
            });
        });
      }
    }
    const toolStrip = document.querySelector('.tool-strip');
    if (!toolStrip || toolStrip.dataset.kitClean === '1') {
      root.dataset.gavChrome = 'ready';
      return;
    }
    const primary = new Set(['btnParts', 'btnAnimTab', 'btnLayerPanel', 'btnAnimPanel', 'siteAnim', 'siteParts', 'siteVoice']);
    if (K.inWorkspace) {
      primary.add('pbPlay');
      primary.add('sitePlayback');
      primary.add('expand-tools');
    }
    const secondary = [...toolStrip.querySelectorAll('button')]
      .filter(button => button.parentElement === toolStrip)
      .filter(button => !primary.has(button.id) && !button.hasAttribute('data-stage-primary'));
    if (!secondary.length) {
      root.dataset.gavChrome = 'ready';
      return;
    }
    toolStrip.dataset.kitClean = '1';

    const labelOf = (button) => {
      const raw = button.getAttribute('title') || button.getAttribute('aria-label') || button.textContent || '操作';
      return raw.replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim() || '操作';
    };
    const studioActions = {btnBg:['palette','画面'], btnPresetImmersive:['focus','沉浸']};
    const wide = window.matchMedia?.('(min-width: 721px), (min-width: 521px) and (orientation: landscape)');
    const pngButton = secondary.find(b => b.id === 'btnPng') || null;
    const gifButton = secondary.find(b => b.id === 'btnGif') || null;
    let siteExport = null;
    if (K.inWorkspace && (pngButton || gifButton)) {
      siteExport = document.createElement('button');
      siteExport.id = 'siteExport';
      siteExport.type = 'button';
      siteExport.title = '导出静图、视频或 GIF';
      siteExport.setAttribute('aria-label', '导出');
      siteExport.setAttribute('aria-expanded', 'false');
      siteExport.dataset.actionLabel = '导出';
      K.setUiIcon(siteExport, 'export');
      siteExport.addEventListener('click', (event) => {
        event.stopPropagation();
        const activeDocked = document.querySelector('#workspace-tools [data-docked-tool="siteExport"]');
        if (activeDocked) { K.closeToolPopup(); return; }
        const pref = K.exportPrefs.get('kind', 'png');
        const preferred = pref === 'animation' ? gifButton : pngButton;
        const fallback = pref === 'animation' ? pngButton : gifButton;
        const target = (preferred && !preferred.disabled && !preferred.hidden) ? preferred
          : (fallback && !fallback.disabled && !fallback.hidden) ? fallback : null;
        if (target) target.click();
      });
      toolStrip.appendChild(siteExport);
      const syncExportState = () => {
        const pngAvail = !!(pngButton && !pngButton.hidden && !pngButton.disabled);
        const gifAvail = !!(gifButton && !gifButton.hidden && !gifButton.disabled);
        siteExport.hidden = !pngButton && !gifButton;
        siteExport.disabled = !pngAvail && !gifAvail;
      };
      syncExportState();
      const exportObserver = new MutationObserver(syncExportState);
      for (const b of [pngButton, gifButton]) {
        if (b) exportObserver.observe(b, { attributes: true, attributeFilter: ['disabled', 'hidden'] });
      }
      wide?.addEventListener('change', syncExportState);
    }
    function assignTools() {
      for (const button of secondary) {
        const action = K.inWorkspace && (wide?.matches || button.id === 'btnBg') && studioActions[button.id];
        button.classList.toggle('kit-secondary-tool', !action);
        if (action) {
          K.setUiIcon(button, action[0]);
          button.dataset.actionLabel = action[1];
        }
      }
      if (siteExport) siteExport.hidden = !pngButton && !gifButton;
    }
    assignTools();
    if (K.inWorkspace) wide?.addEventListener('change', assignTools);
    const more = document.createElement('button');
    more.type = 'button';
    more.className = K.inWorkspace ? 'kit-more-tool workspace-settings-trigger' : 'kit-more-tool';
    K.setUiIcon(more, K.inWorkspace ? 'settings' : 'more');
    more.title = K.inWorkspace ? '设置' : '更多操作';
    more.setAttribute('aria-label', more.title);
    more.setAttribute('aria-haspopup', K.inWorkspace ? 'dialog' : 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.dataset.actionLabel = K.inWorkspace ? '设置' : '更多';
    const invokeSecondary = (button) => {
      const originalStyle = button.getAttribute('style');
      const anchor = more.offsetWidth ? more : toolStrip;
      const rect = anchor.getBoundingClientRect();
      const parent = button.parentNode, next = button.nextSibling;
      // The blurred toolbar creates a containing block for fixed descendants.
      // Move the hidden anchor to body briefly so its rect uses viewport coordinates.
      document.body.appendChild(button);
      button.classList.remove('kit-secondary-tool');
      button.style.position = 'fixed';
      button.style.left = rect.left + 'px';
      button.style.top = rect.top + 'px';
      button.style.width = '1px';
      button.style.height = '1px';
      button.style.opacity = '0';
      button.style.pointerEvents = 'none';
      button._kitMenuAnchor = anchor;
      try { button.click(); }
      finally {
        delete button._kitMenuAnchor;
        if (originalStyle == null) button.removeAttribute('style');
        else button.setAttribute('style', originalStyle);
        button.classList.add('kit-secondary-tool');
        parent.insertBefore(button, next && next.parentNode === parent ? next : null);
      }
    };
    const getMoreItems = () => {
      const groups = [
        ['播放', []],
        ['导出', ['btnPng', 'btnGif']],
        ['画面', ['btnBg', 'btnPresetImmersive']],
        ['声音', ['btnVoiceSettings', 'btnVoice']],
        ['互动', ['btnStagePan', 'stageClickMode']],
        ['工具', ['btnDebug', 'btnPartEdit', 'btnBoneEdit']],
        ['资源', ['btnGlobalSearch', 'btnRestoreParts', 'btnRetry']],
      ];
      const mergedExport = !!(siteExport && !siteExport.hidden);
      const desktopWorkspace = K.inWorkspace && !K.workspacePhone?.matches;
      const railVoice = document.getElementById('siteVoice');
      const hasRailVoice = !!(K.inWorkspace && railVoice && !railVoice.hidden);
      const pending = new Map(secondary.filter(button => button.classList.contains('kit-secondary-tool') && button.isConnected && !button.hidden && (!mergedExport || (button.id !== 'btnPng' && button.id !== 'btnGif')) && (!hasRailVoice || (button.id !== 'btnVoice' && button.id !== 'btnVoiceSettings')) && (!desktopWorkspace || button.id !== 'btnRestoreParts') && (K.inWorkspace || button.id !== 'btnGlobalSearch')).map(button => [button.id, button]));
      const buckets = new Map(groups.map(([heading]) => [heading, []]));
      for (const item of K.getSiteMoreItems?.() || []) {
        if (item.heading) continue;
        for (const id of item.replaces || []) pending.delete(id);
        (buckets.get(item.group) || buckets.get('工具')).push(item);
      }
      const shortcuts = { btnGlobalSearch: 'Ctrl+K', btnPresetImmersive: 'I' };
      const items = [], itemFor = button => ({
        label: button.id === 'btnDebug' ? '调试视图' : labelOf(button),
        disabled: button.disabled,
        ...(shortcuts[button.id] ? { shortcut: shortcuts[button.id] } : {}),
        ...(button.hasAttribute('aria-pressed') ? { checked: button.getAttribute('aria-pressed') === 'true' } : {}),
        fn: () => invokeSecondary(button),
      });
      for (const [heading, ids] of groups) {
        for (const id of ids) { const button = pending.get(id); if (button) { buckets.get(heading).push(itemFor(button)); pending.delete(id); } }
      }
      // Advanced/unclassified tools stay before Resources, never after it.
      for (const button of pending.values()) buckets.get('工具').push(itemFor(button));
      for (const [heading, entries] of buckets) if (entries.length) items.push({heading}, ...entries);
      return items;
    };
    if (K.inWorkspace) K.getWorkspaceActions = getMoreItems;
    more.addEventListener('click', (event) => {
      event.stopPropagation();
      if (K.inWorkspace) {
        window.dispatchEvent(new CustomEvent('arthub-settings-request', { detail: more }));
        return;
      }
      if (more.getAttribute('aria-expanded') === 'true') { K.hideMenu(); return; }
      const rect = more.getBoundingClientRect();
      document.querySelector('#floatPanel.open [data-panel-close],#floatPanel.open #panel-close')?.click();
      K.showMenu(getMoreItems(), rect.left, rect.bottom + 6, {title:'更多功能', owner:more, moreMenu:true});
    });
    toolStrip.appendChild(more);
    // Reveal navigation and tools together only after the compact menu is ready.
    root.dataset.gavChrome = 'ready';
  };

  // ---------- 主题切换 ----------
  K.initTheme = (store) => {
    // 旧版本曾保存四套主题预设；现在统一由自定义背景颜色控制。
    // 清掉旧主题状态，避免用户点“恢复默认”后仍残留旧预设。
    const root = document.documentElement;
    root.removeAttribute('data-theme');
    if (store && store.get('theme', null)) store.del('theme');
    let background = store && store.get('backgroundColor', null);
    try {
      const shared = localStorage.getItem('arthub:site-theme:v1');
      if (shared !== null) background = JSON.parse(shared).color;
      else localStorage.setItem('arthub:site-theme:v1', JSON.stringify({ color: background || null }));
    } catch (_) { /* Storage may be unavailable; the current page still works. */ }
    K.setBackground(background);
    if (!K._siteThemeBound) {
      K._siteThemeBound = true;
      window.addEventListener('storage', event => {
        if (event.key !== 'arthub:site-theme:v1') return;
        try { K.setBackground(event.newValue ? JSON.parse(event.newValue).color : null); } catch (_) {}
      });
    }
    return 'deep';
  };

  // ---------- 主题调色板 ----------
  // 主题负责背景层；自定义颜色会派生出面板、边框和文字对比度。
  const BACKGROUND_STYLE_KEYS = [
    '--bg', '--bg-glow', '--panel', '--panel-grad', '--panel2', '--panel3', '--glass', '--glass-hi',
    '--border', '--border2', '--text', '--text-dim', '--text-faint', '--shadow-1', '--shadow-2',
    '--accent', '--accent-hi', '--accent-dim-bg', '--star',
  ];
  const normalizeHex = (value) => {
    const raw = String(value || '').trim().replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(raw)) return null;
    return '#' + raw.toLowerCase();
  };
  const hexRgb = (hex) => {
    const value = normalizeHex(hex);
    if (!value) return null;
    return [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
  };
  const mixRgb = (rgb, target, amount) => rgb.map((channel, index) => Math.round(channel + (target[index] - channel) * amount));
  const rgbHex = (rgb) => '#' + rgb.map(channel => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0')).join('');

  K.setBackground = (value, store) => {
    const root = document.documentElement;
    const hex = K.inWorkspace ? null : normalizeHex(value);
    if (store && !K.inWorkspace) {
      try { localStorage.setItem('arthub:site-theme:v1', JSON.stringify({ color: hex })); } catch (_) {}
    }
    if (hex) {
      root.style.colorScheme = hexRgb(hex).reduce((sum,c,i) => sum + c * [299,587,114][i],0) / 1000 > 156 ? 'light' : 'dark';
    } else {
      root.style.removeProperty('color-scheme');
    }
    if (!hex) {
      BACKGROUND_STYLE_KEYS.forEach(key => root.style.removeProperty(key));
      root.removeAttribute('data-user-background');
      if (store && !K.inWorkspace) store.del('backgroundColor');
      return null;
    }
    const rgb = hexRgb(hex);
    const luminance = ((rgb[0] * 299) + (rgb[1] * 587) + (rgb[2] * 114)) / 1000;
    const light = luminance > 156;
    root.style.setProperty('--accent', light ? '#765319' : '#e2c288');
    root.style.setProperty('--accent-hi', light ? '#5b3b09' : '#f2dcae');
    root.style.setProperty('--accent-dim-bg', light ? 'rgba(118,83,25,.10)' : 'rgba(226,194,136,.10)');
    root.style.setProperty('--star', light ? '#765319' : '#e2c288');
    const surfaceTarget = light ? [0, 0, 0] : [255, 255, 255];
    const panel = rgbHex(mixRgb(rgb, surfaceTarget, light ? .06 : .10));
    const panel2 = rgbHex(mixRgb(rgb, surfaceTarget, light ? .11 : .16));
    const panel3 = rgbHex(mixRgb(rgb, surfaceTarget, light ? .18 : .24));
    const gradA = rgbHex(mixRgb(rgb, surfaceTarget, light ? .08 : .13));
    const gradB = rgbHex(mixRgb(rgb, surfaceTarget, light ? .04 : .07));
    const cssRgb = rgb.join(', ');
    root.style.setProperty('--bg', hex);
    root.style.setProperty('--bg-glow', `radial-gradient(1200px 800px at 70% -10%, rgba(${cssRgb}, ${light ? '.16' : '.10'}), transparent 60%)`);
    root.style.setProperty('--panel', panel);
    root.style.setProperty('--panel-grad', `linear-gradient(180deg, ${gradA}, ${gradB})`);
    root.style.setProperty('--panel2', panel2);
    root.style.setProperty('--panel3', panel3);
    root.style.setProperty('--glass', `rgba(${cssRgb}, ${light ? '.82' : '.74'})`);
    root.style.setProperty('--glass-hi', light ? 'rgba(255, 255, 255, .42)' : 'rgba(255, 255, 255, .06)');
    root.style.setProperty('--border', light ? 'rgba(20, 30, 45, .12)' : 'rgba(255, 255, 255, .06)');
    root.style.setProperty('--border2', light ? 'rgba(20, 30, 45, .22)' : 'rgba(255, 255, 255, .12)');
    const text = light ? '#000000' : '#ffffff';
    const textDim = light ? 'rgba(0, 0, 0, .68)' : 'rgba(255, 255, 255, .72)';
    const textFaint = light ? 'rgba(0, 0, 0, .48)' : 'rgba(255, 255, 255, .48)';
    root.style.setProperty('--text', text);
    root.style.setProperty('--text-dim', textDim);
    root.style.setProperty('--text-faint', textFaint);
    root.style.setProperty('--shadow-1', `0 2px 10px rgba(0, 0, 0, ${light ? '.15' : '.40'})`);
    root.style.setProperty('--shadow-2', `0 12px 32px rgba(0, 0, 0, ${light ? '.22' : '.55'})`);
    root.dataset.userBackground = '1';
    if (store) store.set('backgroundColor', hex);
    return hex;
  };

  K.closeThemePalette = (restoreFocus = false) => {
    const panel = document.querySelector('.theme-palette');
    if (!panel) return;
    const owner = panel.dataset.owner && document.getElementById(panel.dataset.owner);
    if (owner) owner.setAttribute('aria-expanded', 'false');
    if (panel._outsideHandler) document.removeEventListener('pointerdown', panel._outsideHandler, true);
    if (panel._escapeHandler) document.removeEventListener('keydown', panel._escapeHandler, true);
    if (panel._resizeHandler) window.removeEventListener('resize', panel._resizeHandler);
    panel.remove();
    if (restoreFocus && owner?.isConnected) owner.focus();
  };

  K.bindThemePalette = (button, store) => {
    if (!button || button.dataset.themePaletteBound === '1') return;
    button.dataset.themePaletteBound = '1';
    const editCatalog = K.inWorkspace && !!document.getElementById('thumbGrid');
    button.title = editCatalog ? '编辑' : '打开主题调色板';
    button.setAttribute('aria-label', editCatalog ? '编辑' : '主题调色板');
    button.dataset.actionLabel = editCatalog ? '编辑' : '主题';
    K.setUiIcon(button, editCatalog ? 'edit' : 'palette');
    if (!editCatalog) button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (editCatalog) {
        window.dispatchEvent(new CustomEvent('arthub-catalog-edit-request', { detail: button }));
        return;
      }
      const existing = document.querySelector('.theme-palette');
      if (existing && existing.dataset.owner === button.id) {
        K.closeThemePalette();
        return;
      }
      K.closeThemePalette();
      K.closeToolPopup?.(); K.hideMenu();
      const root = document.documentElement;
      const panel = document.createElement('div');
      panel.className = 'theme-palette';
      panel.dataset.owner = button.id;
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', '主题调色板');
      panel.addEventListener('keydown', event => event.stopPropagation());
      panel.innerHTML = `
        <div class="theme-palette-head"><strong>主题调色板</strong><button type="button" class="theme-palette-close" aria-label="关闭调色板">${K.uiIcon('close')}<span>关闭</span></button></div>
        <label class="theme-palette-picker"><span>界面背景颜色</span><input type="color" aria-label="选择界面背景颜色"></label>
        <button type="button" class="theme-palette-reset">恢复默认界面颜色</button>`;
      document.body.appendChild(panel);
      button.setAttribute('aria-expanded', 'true');

      const grid = document.getElementById('thumbGrid');
      let densitySelect = null;
      if (grid) {
        const densityRow = document.createElement('label');
        densityRow.className = 'theme-palette-density';
        densityRow.innerHTML = '<span>\u7f29\u7565\u56fe</span><select aria-label="\u7f29\u7565\u56fe\u5927\u5c0f"><option value="compact">\u7d27\u51d1</option><option value="standard">\u6807\u51c6</option><option value="large">\u5927\u56fe</option></select>';
        densitySelect = densityRow.querySelector('select');
        const applyDensity = value => {
          const next = ['compact', 'standard', 'large'].includes(value) ? value : 'standard';
          grid.dataset.density = next;
          if (densitySelect) densitySelect.value = next;
        };
        applyDensity(store ? store.get('density', grid.dataset.density || 'standard') : (grid.dataset.density || 'standard'));
        densitySelect.addEventListener('change', () => {
          applyDensity(densitySelect.value);
          if (store) store.set('density', densitySelect.value);
        });
        const resetButton = panel.querySelector('.theme-palette-reset');
        panel.insertBefore(densityRow, resetButton || null);
      }

      const picker = panel.querySelector('input[type="color"]');
      const fallbackBackground = () => normalizeHex(getComputedStyle(root).getPropertyValue('--bg')) || '#0b0d12';
      const updateState = () => {
        picker.value = fallbackBackground();
      };
      const applyPicker = () => { K.setBackground(picker.value, store); updateState(); };
      picker.addEventListener('input', applyPicker);
      picker.addEventListener('change', applyPicker);
      panel.querySelector('.theme-palette-reset').addEventListener('click', () => { K.setBackground(null, store); updateState(); });
      panel.querySelector('.theme-palette-close').addEventListener('click', () => K.closeThemePalette(true));
      updateState();

      const rect = button.getBoundingClientRect();
      const margin = 10;
      const left = Math.min(Math.max(margin, rect.right - panel.offsetWidth), window.innerWidth - panel.offsetWidth - margin);
      const below = rect.bottom + 8;
      const top = below + panel.offsetHeight <= window.innerHeight - margin ? below : Math.max(margin, rect.top - panel.offsetHeight - 8);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      const outsideHandler = (event) => { if (!panel.contains(event.target) && !button.contains(event.target)) K.closeThemePalette(); };
      const escapeHandler = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); K.closeThemePalette(true); } };
      panel._outsideHandler = outsideHandler;
      panel._escapeHandler = escapeHandler;
      panel._resizeHandler = () => K.closeThemePalette();
      document.addEventListener('pointerdown', outsideHandler, true);
      document.addEventListener('keydown', escapeHandler, true);
      window.addEventListener('resize', panel._resizeHandler);
    });
  };

  // ---------- 快捷键速查浮层 ----------
  // rows: [按键, 说明][]
  K.showShortcuts = (title, rows) => {
    K.closeShortcuts();
    const ov = document.createElement('div');
    ov.className = 'kbd-overlay';
    ov.innerHTML = '<div class="panel"><h3>' + K.esc(title) + '</h3>'
      + rows.map(([k, d]) => `<div class="krow"><span>${K.esc(d)}</span><span class="badge">${K.esc(k)}</span></div>`).join('')
      + '</div>';
    ov.addEventListener('click', () => K.closeShortcuts());
    document.body.appendChild(ov);
  };
  K.closeShortcuts = () => { const o = document.querySelector('.kbd-overlay'); if (o) o.remove(); };

  // ---------- 面板宽度拖拽 ----------
  // handle: 分隔条元素; getTarget/setWidth(w); min/max 像素; key/store 持久化; onDone 调整后回调
  K.makeResizable = (handle, getTarget, setWidth, min, max, key, store, onDone) => {
    let startX = 0, startW = 0;
    const onMove = (e) => {
      const w = Math.max(min, Math.min(max, startW + (e.clientX - startX)));
      setWidth(w);
    };
    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      handle.classList.remove('dragging');
      const target = getTarget();
      if (store && target) store.set(key, target.getBoundingClientRect().width);
      if (onDone) onDone();
    };
    handle.addEventListener('pointerdown', (e) => {
      const target = getTarget();
      if (!target) return;
      startX = e.clientX;
      startW = target.getBoundingClientRect().width;
      handle.classList.add('dragging');
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
      e.preventDefault();
    });
    handle.addEventListener('dblclick', () => {
      setWidth(0); // 0 = 恢复默认
      if (store) store.del(key);
      if (onDone) onDone();
    });
  };

  // ---------- 资源库便携层 ----------
  // 统一增强 Spine 网格和图库搜索，不依赖具体页面的内部变量。
  K.initLibraryUsability = () => {
    if (document.documentElement.dataset.gavLibraryReady) return;
    K.initCleanChrome();
    const gridSearch = document.getElementById('gridSearch');
    const gallerySearch = document.getElementById('searchBox');
    const search = gridSearch || gallerySearch;
    if (!search) return;
    document.documentElement.dataset.gavLibraryReady = '1';

    const isGallery = !!gallerySearch;
    const route = location.pathname.split('/').find(part => ['bd2', 'bd2mod', 'nikke', 'nikki', 'majsoul', 'azurlane-interaction', 'crosscore-interaction', 'crosscore', 'gallery'].includes(part)) || 'viewer';
    const store = K.Store('gav:library:' + route);
    const oldParent = search.parentElement;
    const wrap = document.createElement('div');
    wrap.className = isGallery ? 'kit-search-box kit-gallery-search' : 'kit-search-box kit-grid-search';
    oldParent.insertBefore(wrap, search);
    wrap.appendChild(search);
    const searchCollapsible = !isGallery && !K.inWorkspace;
    const searchToggle = document.createElement('button');
    searchToggle.type = 'button';
    searchToggle.className = 'kit-search-toggle';
    searchToggle.innerHTML = K.uiIcon('search');
    searchToggle.setAttribute('aria-label', '\u5c55\u5f00\u641c\u7d22');
    searchToggle.title = '\u5c55\u5f00\u641c\u7d22';
    if (searchCollapsible) wrap.insertBefore(searchToggle, search);
    const setSearchExpanded = (expanded, focus) => {
      if (searchCollapsible) {
        wrap.classList.toggle('is-collapsed', !expanded && !search.value);
        searchToggle.setAttribute('aria-expanded', String(!!expanded));
        searchToggle.setAttribute('aria-label', expanded ? '\u6536\u8d77\u641c\u7d22' : '\u5c55\u5f00\u641c\u7d22');
        searchToggle.title = expanded ? '\u6536\u8d77\u641c\u7d22' : '\u5c55\u5f00\u641c\u7d22';
      }
      if (focus && expanded) search.focus();
    };
    if (searchCollapsible) {
      searchToggle.addEventListener('click', (event) => {
        event.stopPropagation();
        const expanded = wrap.classList.contains('is-collapsed');
        setSearchExpanded(expanded, expanded);
      });
    }

    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'kit-search-clear';
    clear.innerHTML = K.uiIcon('close', 16);
    clear.title = '清空搜索';
    clear.setAttribute('aria-label', '清空搜索');
    wrap.appendChild(clear);

    const readHash = () => new URLSearchParams(location.hash.replace(/^#/, '')).get('q') || '';
    const syncQuery = () => {
      const value = search.value.trim();
      store.set('query', value);
      clear.hidden = !value;
      if (searchCollapsible) setSearchExpanded(!!value || document.activeElement === search, false);
      if (isGallery && location.hash) {
        const params = new URLSearchParams(location.hash.replace(/^#/, ''));
        if (value) params.set('q', value); else params.delete('q');
        history.replaceState(null, '', '#' + params.toString());
      }
    };
    search.addEventListener('input', syncQuery);
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (search.value) {
          search.value = '';
          search.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (searchCollapsible) {
          setSearchExpanded(false, false);
        }
        e.preventDefault();
      }
    });
    clear.addEventListener('click', () => {
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      setSearchExpanded(true, true);
    });
    if (searchCollapsible) {
      document.addEventListener('click', (event) => {
        if (!wrap.contains(event.target) && !search.value) setSearchExpanded(false, false);
      });
    }


    const url = new URL(location.href);
    const urlQuery = isGallery ? readHash() : (url.searchParams.get('q') || '');
    const savedQuery = store.get('query', '');
    const initialQuery = urlQuery || savedQuery;
    if (!search.value && initialQuery) {
      search.value = initialQuery;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      syncQuery();
    }
    search.setAttribute('title', '输入名称、编号或分类；按 / 或 Ctrl+Shift+F 聚焦');

    const actionHost = isGallery
      ? document.querySelector('.tb-right')
      : document.querySelector('#gridView .grid-head');
    const homePath = (() => {
      const routeNames = new Set(['bd2', 'nikki', 'majsoul', 'azurlane-interaction', 'crosscore-interaction', 'crosscore', 'gallery']);
      const parts = location.pathname.split('/').filter(Boolean);
      const routeIndex = parts.findIndex((part) => routeNames.has(part));
      return routeIndex > 0 ? '/' + parts.slice(0, routeIndex).join('/') + '/' : '/';
    })();
    if (actionHost && !actionHost.querySelector('.kit-home-action')) {
      const home = document.createElement('a');
      home.className = 'kit-action kit-home-action';
      home.href = homePath;
      home.textContent = '⌂ 主界面';
      home.title = '返回 ArtHub 主界面';
      if (isGallery) {
        const actions = document.createElement('div');
        actions.className = 'kit-actions';
        actions.appendChild(home);
        actionHost.insertBefore(actions, actionHost.firstChild);
      } else {
        actionHost.insertBefore(home, actionHost.firstChild);
      }
    }

    const thumbGrid = document.getElementById('thumbGrid');
    if (thumbGrid && thumbGrid.dataset.kitDensityReady !== '1') {
      thumbGrid.dataset.kitDensityReady = '1';
      const density = store.get('density', 'standard');
      thumbGrid.dataset.density = ['compact', 'standard', 'large'].includes(density) ? density : 'standard';
    }

    // Phones keep controls hidden while reading cards; scrolling up reveals them.
    const scrollHost = document.getElementById('gridView');
    if (scrollHost && scrollHost.dataset.kitScrollChrome !== '1') {
      scrollHost.dataset.kitScrollChrome = '1';
      let previousScroll = scrollHost.scrollTop;
      scrollHost.addEventListener('scroll', () => {
        const currentScroll = scrollHost.scrollTop;
        if (window.matchMedia && !window.matchMedia('(max-width: 720px)').matches) {
          scrollHost.classList.remove('kit-grid-scrolling');
          previousScroll = currentScroll;
          return;
        }
        const delta = currentScroll - previousScroll;
        if (currentScroll <= 24 || delta < -4) scrollHost.classList.remove('kit-grid-scrolling');
        else if (delta > 4) scrollHost.classList.add('kit-grid-scrolling');
        previousScroll = currentScroll;
      }, { passive: true });
      window.addEventListener('resize', () => {
        if (!matchMedia('(max-width: 720px)').matches) scrollHost.classList.remove('kit-grid-scrolling');
        previousScroll = scrollHost.scrollTop;
      });
    }

    if (!isGallery && route === 'majsoul' && !document.getElementById('filterChips')) {
      const facet = document.createElement('select');
      facet.className = 'kit-facet-select';
      facet.title = '按分组筛选';
      facet.innerHTML = '<option value="">全部分组</option>';
      facet.addEventListener('change', () => {
        search.value = facet.value;
        search.dispatchEvent(new Event('input', { bubbles: true }));
      });
      wrap.parentElement.insertBefore(facet, wrap);
      fetch('../characters.json').then(r => r.ok ? r.json() : null).then(data => {
        const groups = [...new Set((data && data.characters || []).map(x => String(x.group || '').trim()).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        for (const group of groups) {
          const option = document.createElement('option');
          option.value = group;
          option.textContent = group;
          facet.appendChild(option);
        }
        if (groups.includes(search.value.trim())) facet.value = search.value.trim();
      }).catch(() => { facet.disabled = true; });
    }

    // 第一次打开资源库时使用更适合浏览大量素材的类别排序；
    // 只在用户没有保存过排序偏好时应用，不覆盖已有选择。
    if (!isGallery) {
      const applyGridSortLabels = () => {
        const select = document.querySelector('#filterChips .sort-sel, .sort-sel');
        if (!select) return;
        if (!select.dataset.kitLabels) {
          for (const option of select.options) {
            if (option.value === 'default') option.textContent = '默认顺序';
            else if (option.value === 'name') option.textContent = '名称 A–Z';
            else if (option.value === 'type') option.textContent = '类别 → 名称';
            else if (option.value === 'group') option.textContent = '\u5206\u7ec4 \u2192 \u540d\u79f0';
          }
          select.dataset.kitLabels = '1';
        }
        if (select.dataset.kitDefaultApplied) return;
        select.dataset.kitDefaultApplied = '1';
        const sourceStore = K.Store(route);
        if (sourceStore.get('sortMode', null) !== null || select.value !== 'default') return;
        const typeOption = [...select.options].find(option => option.value === 'type');
        if (!typeOption) return;
        select.value = 'type';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setTimeout(applyGridSortLabels, 0);
      setTimeout(applyGridSortLabels, 260);
    }

    const isEditing = (target) => target && (
      target.tagName === 'INPUT' || target.tagName === 'SELECT' ||
      target.tagName === 'TEXTAREA' || target.isContentEditable
    );
    const focusSearch = () => {
      const gridView = document.getElementById('gridView');
      if (gridView && !gridView.classList.contains('open')) K.navigation.requestLibrary();
      setTimeout(() => { setSearchExpanded(true, false); search.focus(); search.select(); }, 40);
    };
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        focusSearch();
      } else if (e.key === '/' && !e.ctrlKey && !e.altKey && !e.metaKey && !isEditing(e.target)) {
        e.preventDefault();
        focusSearch();
      }
    });
    try { K.initAssetNamingUI(); } catch {}
  };

  const initLibraryUsability = () => {
    try { K.initLibraryUsability(); } catch {}
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(initLibraryUsability, 0), { once: true });
  else setTimeout(initLibraryUsability, 0);

  // Per-resource update dates are generated from the thumbnail history. The
  // fetch is best-effort; readers fall back to 0 for unknown resources.
  let catalogUpdated = {};
  const updatedScript = document.currentScript;
  const updatedURL = updatedScript?.src
    ? new URL('catalog-updated.json', updatedScript.src)
    : new URL('../../common/catalog-updated.json', location.href);
  K.updatedIndexReady = window.ArtHubLibraries ? Promise.resolve(catalogUpdated) : fetch(updatedURL, { cache: 'no-cache' })
    .then(response => response.ok ? response.json() : {})
    .then(index => { catalogUpdated = index && typeof index === 'object' ? index : {}; return catalogUpdated; })
    .catch(() => catalogUpdated);
  K.updatedAt = key => Number(catalogUpdated[key]) || 0;

  window.SpineKit = K;
})();
