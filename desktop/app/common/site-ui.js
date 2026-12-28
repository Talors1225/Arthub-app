/* Shared presentation and capability-aware view controls; runtime handlers
   remain the owners of animation, editing, audio, and export state. */
(() => {
  'use strict';
  document.documentElement.dataset.siteUi = '1';
  const applyStoredColorScheme = () => {
    try {
      const scheme = localStorage.getItem('color-scheme') || (localStorage.getItem('arthub.theme-system') === '1' ? null : 'dark');
      const value = scheme === 'light' || scheme === 'dark' ? scheme : 'light dark';
      let meta = document.head?.querySelector('meta[name="color-scheme"]');
      if (!meta && document.head) {
        meta = document.createElement('meta');
        meta.name = 'color-scheme';
        document.head.prepend(meta);
      }
      if (meta) meta.content = value;
      if (!document.documentElement.dataset.userBackground) document.documentElement.style.removeProperty('color-scheme');
      if (scheme === 'light' || scheme === 'dark') {
        document.documentElement.dataset.siteTheme = scheme;
      } else if (scheme === 'custom') {
        const sp = JSON.parse(localStorage.getItem('arthub.sitePrefs') || '{}');
        if (/^#[0-9a-f]{6}$/i.test(sp.customThemeBg || '')) {
          const hex = sp.customThemeBg;
          const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
          const toHex = (rr, gg, bb) => '#' + [rr, gg, bb].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
          const mix = (tr, tg, tb, t) => toHex(r + (tr - r) * t, g + (tg - g) * t, b + (tb - b) * t);
          const isDark = (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.52;
          const mode = isDark ? 'dark' : 'light';
          const rt = document.documentElement;
          rt.dataset.siteTheme = mode;
          rt.dataset.siteCustomTheme = '1';
          rt.style.setProperty(`--ui-canvas-${mode}`, hex);
          rt.style.setProperty(`--ui-panel-${mode}`, isDark ? mix(255, 255, 255, 0.06) : mix(255, 255, 255, 0.55));
          rt.style.setProperty(`--ui-field-${mode}`, isDark ? mix(255, 255, 255, 0.11) : mix(0, 0, 0, 0.05));
          rt.style.setProperty(`--ui-selected-${mode}`, isDark ? mix(255, 255, 255, 0.16) : mix(0, 0, 0, 0.09));
          rt.style.setProperty(`--ui-line-${mode}`, isDark ? mix(255, 255, 255, 0.14) : mix(0, 0, 0, 0.13));
          rt.style.setProperty(`--ui-edge-${mode}`, isDark ? mix(255, 255, 255, 0.22) : mix(0, 0, 0, 0.22));
        } else if (sp.lastBaseScheme === 'light' || sp.lastBaseScheme === 'dark') {
          document.documentElement.dataset.siteTheme = sp.lastBaseScheme;
        } else {
          delete document.documentElement.dataset.siteTheme;
        }
      } else {
        delete document.documentElement.dataset.siteTheme;
      }
    } catch {}
  };
  applyStoredColorScheme();
  window.addEventListener('storage', event => {
    if (!event.key || event.key === 'color-scheme' || event.key === 'arthub.theme-system') applyStoredColorScheme();
  });
  try {
    const savedPrefs = JSON.parse(localStorage.getItem('arthub.sitePrefs') || '{}');
    if (savedPrefs?.minimalMode) document.documentElement.classList.add('minimal-mode');
    if (savedPrefs?.panelGlass === false) document.documentElement.classList.add('solid-tools');
    if (savedPrefs?.accent === 'custom' && /^#[0-9a-f]{6}$/i.test(savedPrefs.accentCustom || '')) {
      const hex = savedPrefs.accentCustom;
      const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
      const toHex = (rr, gg, bb) => '#' + [rr, gg, bb].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
      const mix = (tr, tg, tb, t) => toHex(r + (tr - r) * t, g + (tg - g) * t, b + (tb - b) * t);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const rt = document.documentElement;
      rt.dataset.siteAccent = 'custom';
      rt.style.setProperty('--ui-accent-light', lum > 0.72 ? mix(0, 0, 0, 0.34) : hex);
      rt.style.setProperty('--ui-accent-dark', lum < 0.32 ? mix(255, 255, 255, 0.30) : hex);
      rt.style.setProperty('--ui-accent-text-light', mix(0, 0, 0, 0.22));
      rt.style.setProperty('--ui-accent-text-dark', mix(255, 255, 255, 0.36));
      rt.style.setProperty('--ui-accent-ink-light', '#ffffff');
      rt.style.setProperty('--ui-accent-ink-dark', lum > 0.55 ? '#111111' : '#ffffff');
    } else if (savedPrefs?.accent && savedPrefs.accent !== 'amber') {
      document.documentElement.dataset.siteAccent = savedPrefs.accent;
    }
    if (window.parent && window.parent !== window) {
      const pDoc = window.parent.document;
      if (pDoc?.documentElement?.classList?.contains('has-desktop-exit') || pDoc?.getElementById?.('workspace-exit-btn')) {
        document.documentElement.classList.add('has-desktop-exit');
      }
    }
  } catch {}
  function init() {
    const K = window.SpineKit;
    const panel = document.getElementById('floatPanel');
    if (K && !panel) K.initTheme(K.Store('site'));
    if (!K || !panel) return;
    const tabs = panel.querySelector('.rp-tabs');
    if (!tabs) return;
    const animFilter = document.getElementById('animFilter');
    if (animFilter) { animFilter.placeholder = '搜索动画'; animFilter.setAttribute('aria-label','搜索动画'); }
    const chips = document.getElementById('animChips');
    if (chips && !animFilter) {
      const search = document.createElement('input'); search.type = 'search'; search.className = 'site-animation-search';
      search.placeholder = '搜索动画'; search.setAttribute('aria-label','搜索动画');
      chips.parentElement.prepend(search);
      const filter = () => { const query = search.value.trim().toLowerCase(); for (const button of chips.querySelectorAll('button')) button.hidden = !((button.textContent+' '+button.title).toLowerCase().includes(query)); };
      search.addEventListener('input',filter);
      new MutationObserver(filter).observe(chips,{childList:true});
    }
    const key = node => node.dataset.panelTab || node.dataset.tab;
    const pageKey = node => node.dataset.panelPage || node.dataset.page;
    const labels = {anim:'动画',parts:'部件',pose:'姿势',view:'视图',voice:'声音',interact:'互动',interaction:'互动'};
    const toolbar = document.getElementById('toolStrip');
    const stageActions = toolbar ? [...toolbar.querySelectorAll('button[data-stage-primary]')] : [];
    const trigger = document.getElementById('btnAnimTab') || document.getElementById('btnAnimPanel');
    const close = panel.querySelector('[data-panel-close],#panel-close');
    const library = document.getElementById('gridView');
    const playbar = document.getElementById('playbar');
    const playbackToggle = document.getElementById('playbarToggle');
    const phoneLayout = (K.inWorkspace && K.workspacePhone) || matchMedia('(max-width: 720px) and (orientation: portrait), (max-width: 520px)');
    // 旧版 Android WebView 不支持 CSS :has()，用类名同步工具面板是否可见。
    function syncWorkspaceToolVisibility() {
      const aside = document.getElementById('workspace-tools');
      if (!aside) return;
      const catalogOpen = !!document.querySelector('#gridView.open');
      const active = catalogOpen ? null : [...aside.children].find((el) => {
        if (!el) return false;
        if (el.classList.contains('panel-resize-handle') || el.classList.contains('site-picking-bar')) return false;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (el.id === 'playbar') return !el.classList.contains('collapsed');
        if (el.id === 'floatPanel' || el.classList.contains('stage-popup') || el.classList.contains('arthub-tool-popup') || el.classList.contains('export-popup')) {
          if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
          if (el.classList.contains('stage-popup')) {
            return !!el.textContent.trim();
          }
          return true;
        }
        if (el.classList.contains('site-more-menu')) return true;
        return el.hasAttribute('data-docked-tool');
      }) || null;
      const show = !!active;
      aside.classList.toggle('has-open-tool', show);
      const display = show ? 'flex' : 'none';
      if (aside.style.display !== display) aside.style.display = display;
      // Viewport rules own positioning. Inline !important left the portrait drawer
      // over the landscape toolbar after rotating an open panel.
      aside.classList.toggle('ah-export-open', active?.classList.contains('export-popup'));
    }
    if (K.inWorkspace) {
      const sidebar = document.createElement('aside');
      sidebar.id = 'workspace-tools';
      sidebar.setAttribute('aria-label', '舞台工具栏');
      document.body.append(sidebar);
      // Only direct children can activate a tool. Do not force style/layout
      // on animation highlighting, playhead updates or voice list changes.
      const watchTools = new MutationObserver(records => {
        const relevant = records.some(({target, type}) =>
          target === library || (target === sidebar && type === 'childList') ||
          target.parentElement === sidebar || (type === 'childList' && target.closest?.('.stage-popup')));
        if (relevant) syncWorkspaceToolVisibility();
      });
      watchTools.observe(sidebar, {childList:true,subtree:true,attributes:true,
        attributeFilter:['class','hidden','data-docked-tool','aria-hidden']});
      if (library) watchTools.observe(library, {attributes:true, attributeFilter:['class']});
      setTimeout(syncWorkspaceToolVisibility, 0);
      // .export-popup.has-kind-tabs .export-formats is hidden in kit.css.
      try {
        const savedWidths = JSON.parse(localStorage.getItem('arthub.panelWidths') || '{}');
        if (Number.isFinite(savedWidths?.right)) {
          const clamped = Math.max(220, Math.min(460, Math.round(savedWidths.right)));
          document.documentElement.style.setProperty('--workspace-tool-width', clamped + 'px');
        }
      } catch {}
      const resizeHandle = document.createElement('div');
      resizeHandle.className = 'panel-resize-handle';
      resizeHandle.setAttribute('role', 'separator');
      resizeHandle.setAttribute('aria-orientation', 'vertical');
      resizeHandle.setAttribute('aria-label', '调整右侧面板宽度');
      resizeHandle.title = '拖动调整宽度，双击恢复默认';
      sidebar.append(resizeHandle);
      let dragStartX = 0, dragStartW = 0, dragPointerId = null;
      let lastDragWidth = null;
      const writeToolWidth = (val, persist = false) => {
        if (val == null) {
          document.documentElement.style.removeProperty('--workspace-tool-width');
          try { parent.document.documentElement.style.removeProperty('--workspace-tool-width'); } catch {}
        } else {
          const css = Math.round(val) + 'px';
          document.documentElement.style.setProperty('--workspace-tool-width', css);
          try { parent.document.documentElement.style.setProperty('--workspace-tool-width', css); } catch {}
        }
        if (!persist) return;
        try {
          const widths = JSON.parse(localStorage.getItem('arthub.panelWidths') || '{}') || {};
          if (val == null) delete widths.right;
          else widths.right = Math.round(val);
          localStorage.setItem('arthub.panelWidths', JSON.stringify(widths));
        } catch {}
      };
      resizeHandle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || phoneLayout.matches) return;
        e.preventDefault();
        e.stopPropagation();
        dragPointerId = e.pointerId;
        lastDragWidth = null;
        dragStartX = e.clientX;
        dragStartW = sidebar.getBoundingClientRect().width;
        resizeHandle.setPointerCapture(e.pointerId);
        resizeHandle.classList.add('dragging');
        document.body.classList.add('resizing-panels');
      });
      resizeHandle.addEventListener('pointermove', (e) => {
        if (dragPointerId !== e.pointerId) return;
        const limit = Math.min(460, Math.max(220, window.innerWidth - 280));
        const next = Math.round(Math.max(220, Math.min(limit, dragStartW + (dragStartX - e.clientX))));
        if (next === lastDragWidth) return;
        lastDragWidth = next;
        writeToolWidth(next);
      });
      const finishResize = (e) => {
        if (dragPointerId !== e.pointerId) return;
        dragPointerId = null;
        if (lastDragWidth !== null) writeToolWidth(lastDragWidth, true);
        resizeHandle.classList.remove('dragging');
        document.body.classList.remove('resizing-panels');
      };
      resizeHandle.addEventListener('pointerup', finishResize);
      resizeHandle.addEventListener('pointercancel', finishResize);
      resizeHandle.addEventListener('lostpointercapture', finishResize);
      resizeHandle.addEventListener('dblclick', () => writeToolWidth(null, true));
      const pickingBar = document.createElement('div');
      pickingBar.className = 'site-picking-bar';
      const hint = document.createElement('span');
      hint.textContent = '点选中 · 点击画面选择部件';
      const finish = document.createElement('button');
      finish.type = 'button';
      finish.textContent = '结束点选';
      finish.onclick = () => {
        const pick = document.getElementById('exitPartEdit');
        pick?.click();
        pick?.focus({preventScroll:true});
      };
      pickingBar.append(hint, finish);
      sidebar.append(pickingBar);
      sidebar.addEventListener('click', event => {
        if (event.isTrusted && phoneLayout.matches && event.target.closest('#exitPartEdit[aria-pressed="true"]')) finish.focus({preventScroll:true});
      });

      let swipe = null;
      sidebar.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'touch' || !phoneLayout.matches || event.target.closest('button,input,select')) return;
        const header = event.target.closest('.site-playback-head,.rp-panel-head,.arthub-popup-head');
        if (!header) return;
        swipe = {header, id:event.pointerId, x:event.clientX, y:event.clientY};
        header.setPointerCapture(event.pointerId);
      });
      sidebar.addEventListener('pointercancel', () => { swipe = null; });
      // A drawer drag is handled here. Keep the browser from interpreting
      // its release as a fling and consuming the next tap on the dock.
      sidebar.addEventListener('touchstart', event => {
        if (swipe && event.cancelable) event.preventDefault();
      }, {passive: false});
      sidebar.addEventListener('pointerup', event => {
        if (!swipe || event.pointerId !== swipe.id) return;
        const {header,x,y} = swipe;
        swipe = null;
        const dx = event.clientX - x;
        const dy = event.clientY - y;
        if (dx >= 38 && Math.abs(dx) > Math.abs(dy)) {
          header.querySelector('#sitePlaybackClose,.rp-panel-close,.arthub-popup-close')?.click();
        }
      });
      if (playbar) sidebar.append(playbar);
      sidebar.append(panel);
      const siteSettings = parent.document.getElementById('settings');
      let lastSidebarWidth = -1;
      new ResizeObserver(() => {
        const w = Math.ceil(sidebar.getBoundingClientRect().width);
        if (w !== lastSidebarWidth) {
          lastSidebarWidth = w;
          requestAnimationFrame(fitToVisibleStage);
        }
      }).observe(sidebar);
      const fitToVisibleStage = () => {
        if (library?.classList.contains('open')) return;
        const root = document.documentElement;
        if (!phoneLayout.matches) {
          const shell = window.frameElement?.closest('#workspace');
          const directory = shell?.querySelector('#resources');
          const left = shell?.classList.contains('directory-pinned') && directory ? directory.offsetWidth : 0;
          root.style.setProperty('--stage-left', left + 'px');
          const railWidth = toolbar?.getBoundingClientRect().width || 58;
          root.style.setProperty('--stage-inset', Math.ceil(railWidth + sidebar.getBoundingClientRect().width) + 'px');
        } else {
          root.style.setProperty('--stage-left', '0px');
          root.style.setProperty('--stage-inset', '0px');
        }
        K.refreshStageUI?.();
      };
      document.addEventListener('click', event => {
        if (event.target.closest('#btnFit,#fit,#zFit,#zPct')) fitToVisibleStage();
      }, true);
      K.fitWorkspaceStage = fitToVisibleStage;
      window.addEventListener('arthub-resource-selected', () => requestAnimationFrame(fitToVisibleStage));
      window.addEventListener('resize', () => requestAnimationFrame(fitToVisibleStage));
      document.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !siteSettings?.open || event.target.closest('.workspace-settings-trigger')) return;
        if (phoneLayout.matches || event.target.closest('#toolStrip,#siteMobileDock')) siteSettings.close();
      }, true);
      if (close) {
        close.title = '收起工具栏';
        close.setAttribute('aria-label', close.title);
        close.textContent = '收起';
        close.addEventListener('click', event => {
          if (!event.isTrusted) return;
          const owner = {parts:'#siteParts', anim:'#siteAnim', voice:'#btnVoiceTab,#siteVoice', interact:'#btnInteractTab'}[panel.dataset.tab] || '.kit-more-tool';
          document.querySelector(owner)?.focus({preventScroll:true});
        });
      }
      toolbar?.addEventListener('click', event => {
        const button = event.target.closest('button');
        const active = sidebar.querySelector('[data-docked-tool]');
        if (button?.id && active?.dataset.dockedTool === button.id) {
          event.stopImmediatePropagation();
          K.closeToolPopup();
          button.focus({preventScroll:true});
        }
      }, true);
    }
    const closePanel = () => { if (panel.classList.contains('open')) close?.click(); };
    const collapsePlayback = () => {
      if (playbar && !playbar.classList.contains('collapsed')) playbackToggle?.click();
    };
    let playAnimCount = null;
    if (playbar && playbackToggle) {
      const head = document.createElement('div'); head.className = 'site-playback-head';
      const caption = document.createElement('span'); caption.textContent = K.inWorkspace ? '播放' : '播放控制';
      if (K.inWorkspace) {
        playAnimCount = document.createElement('span');
        playAnimCount.className = 'action-count play-anim-count';
        playAnimCount.hidden = true;
      }
      const dismiss = document.createElement('button'); dismiss.id = 'sitePlaybackClose'; dismiss.type = 'button';
      dismiss.title = K.inWorkspace ? '收起工具栏' : '关闭播放控制';
      dismiss.setAttribute('aria-label',dismiss.title);
      if (K.inWorkspace) dismiss.textContent = '收起';
      else K.setUiIcon(dismiss,'close');
      dismiss.addEventListener('click', event => {
        collapsePlayback();
        if (event.isTrusted && K.inWorkspace) document.getElementById('sitePlayback')?.focus({preventScroll:true});
      });
      head.append(caption, ...(playAnimCount ? [playAnimCount] : []), dismiss); playbar.prepend(head);
    }
    // Returning by button, shortcut, or runtime navigation must release edit
    // state as well as its surface. Native close handlers own that cleanup.
    let libraryOpen;
    function syncLibrary() {
      const opened = !!library?.classList.contains('open');
      if (opened === libraryOpen) return;
      libraryOpen = opened;
      if (!opened) {
        let panelEntry = 'collapsed';
        try { panelEntry = JSON.parse(localStorage.getItem('arthub.sitePrefs'))?.stagePanelEntry || 'collapsed'; } catch {}
        if (K.inWorkspace && panelEntry !== 'playback') collapsePlayback();
        else if (K.inWorkspace && playbar?.classList.contains('collapsed') &&
            !panel.classList.contains('open')) playbackToggle?.click();
        return;
      }
      // Some phone runtimes hide the panel before this observer runs. Dispatch
      // native close even then so parts picking and pose editing are released.
      close?.click(); collapsePlayback();
      K.hideMenu?.(); K.closeToolPopup?.(); K.closeThemePalette?.();
      K.refreshStageUI?.();
    }
    if (library) new MutationObserver(syncLibrary).observe(library,{attributes:true,attributeFilter:['class']});
    const playbackOptions = playbackToggle && document.createElement('button');
    if (playbackOptions) {
      playbackOptions.id = 'sitePlayback';
      playbackOptions.type = 'button';
      playbackOptions.title = '播放控制';
      playbackOptions.addEventListener('click', () => {
        closePanel();
        K.hideMenu?.();
        K.closeToolPopup?.();
        playbackToggle.click();
      });
      toolbar?.append(playbackOptions);
    }
    // Keep native tab nodes/listeners as adapters; only the two frequent actions
    // are visible in the toolbar. Closing first releases the runtime edit mode.
    tabs.hidden = true;
    tabs.style.setProperty('display','none','important');
    const title = document.createElement('strong'); title.className = 'site-panel-title';
    title.id = 'site-panel-title'; tabs.before(title);
    panel.setAttribute('aria-labelledby',title.id);
    const actionList = K.inWorkspace ? panel.querySelector('#animList,#animChips') : null;
    const actionCount = K.inWorkspace ? document.createElement('span') : null;
    const animPage = panel.querySelector('[data-panel-page="anim"],[data-page="anim"]');
    const animHome = animPage ? document.createComment('anim-page-home') : null;
    animPage?.before(animHome);
    const isAnimMerged = () => !!(K.inWorkspace && playbar && animPage);
    function updateActionCount() {
      if (actionList && playAnimCount) {
        const count = actionList.querySelectorAll('button:not([hidden])').length;
        const label = count + ' 项';
        playAnimCount.hidden = !isAnimMerged() || count === 0;
        if (playAnimCount.textContent !== label) playAnimCount.textContent = label;
      }
      if (!actionCount) return;
      const currentPage = activePage();
      const tabKey = currentPage ? pageKey(currentPage) : '';
      if (tabKey === 'anim' && actionList) {
        const count = actionList.querySelectorAll('button:not([hidden])').length;
        const label = count + ' 项';
        actionCount.hidden = count === 0;
        if (actionCount.textContent !== label) actionCount.textContent = label;
        return;
      }
      if (tabKey === 'voice') {
        const count = currentPage.querySelectorAll('.site-voice-list > .site-voice-item:not([hidden]), #voiceClipList button[data-clip-id]').length;
        const label = count + ' 条';
        actionCount.hidden = count === 0;
        if (actionCount.textContent !== label) actionCount.textContent = label;
        return;
      }
      actionCount.hidden = true;
    }
    if (actionCount) {
      actionCount.className = 'action-count';
      title.after(actionCount);
      if (actionList) new MutationObserver(updateActionCount).observe(actionList,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      const voiceList = document.getElementById('voiceClipList');
      if (voiceList) new MutationObserver(updateActionCount).observe(voiceList, {childList:true});
    }
    function activePage() {
      return [...panel.querySelectorAll('.rp-page')].find(page => page.classList.contains('on'));
    }
    function activate(name) {
      if (name === 'anim' && isAnimMerged()) {
        K.hideMenu?.(); K.closeToolPopup?.();
        closePanel();
        if (playbar.classList.contains('collapsed')) playbackToggle?.click();
        refresh();
        return;
      }
      const tab = [...tabs.querySelectorAll('button')].find(node => key(node) === name);
      if (!tab || tab.hidden || tab.disabled) return;
      K.hideMenu?.(); K.closeToolPopup?.();
      if (K.inWorkspace || phoneLayout.matches) collapsePlayback();
      const same = panel.classList.contains('open') && pageKey(activePage() || {dataset:{}}) === name;
      close?.click();
      if (same) { refresh(); return; }
      trigger?.click();
      tab.click();
      panel.dataset.tab = name;
      panel.classList.add('open');
      K.refreshStageUI?.(); refresh();
    }
    const primary = [];
    for (const [name,id] of [['anim','siteAnim'],['parts','siteParts']]) {
      const button = document.createElement('button'); button.type = 'button';
      button.id = id; button.className = 'site-primary-action'; button.dataset.actionLabel = labels[name];
      if (K.inWorkspace) K.setUiIcon(button, name === 'parts' ? 'layers' : 'animFrame');
      else button.textContent = labels[name];
      button.title = labels[name];
      button.setAttribute('aria-label',labels[name]); button.setAttribute('aria-controls','floatPanel');
      button.addEventListener('click', () => activate(name));
      toolbar?.insertBefore(button,toolbar.querySelector('.kit-more-tool'));
      primary.push({name,button});
    }
    let siteVoice = null;
    function resolveVoiceSource() {
      const tab = [...tabs.querySelectorAll('button')].find(node => key(node) === 'voice');
      if (tab && !tab.hidden) return { kind: 'tab', node: tab };
      const btn = document.getElementById('btnVoice') || document.getElementById('btnVoiceSettings');
      if (btn && !btn.hidden) return { kind: 'popup', node: btn };
      return null;
    }
    // 页面自身已有「声音」按钮（如 pack-viewer 的 #btnVoiceTab）时，不再额外创建 siteVoice，
    // 否则工作区右侧会同时出现两个「声音」入口。
    const nativeVoiceTab = document.getElementById('btnVoiceTab');
    if (K.inWorkspace && toolbar && !nativeVoiceTab) {
      siteVoice = document.createElement('button');
      siteVoice.type = 'button';
      siteVoice.id = 'siteVoice';
      siteVoice.className = 'site-primary-action';
      siteVoice.dataset.actionLabel = '声音';
      siteVoice.title = '声音与台词';
      siteVoice.setAttribute('aria-label', '声音');
      siteVoice.setAttribute('aria-controls', 'floatPanel');
      siteVoice.setAttribute('aria-expanded', 'false');
      K.setUiIcon(siteVoice, 'volume');
      siteVoice.addEventListener('click', event => {
        event.stopPropagation();
        const src = resolveVoiceSource();
        if (!src || src.node.disabled) return;
        if (src.kind === 'tab') {
          activate('voice');
          return;
        }
        const activeDocked = document.querySelector('#workspace-tools [data-docked-tool="siteVoice"]');
        if (activeDocked) {
          K.closeToolPopup?.();
          return;
        }
        K.hideMenu?.();
        closePanel();
        collapsePlayback();
        src.node.click();
      });
      toolbar.insertBefore(siteVoice, toolbar.querySelector('.kit-more-tool'));
    }
    // Upgrade tab-based Sound panels (Azur Lane, CrossCore Interaction, RiichiCity, BD2, BD2 Fated)
    const voicePage = panel.querySelector('[data-panel-page="voice"],[data-page="voice"]');
    if (K.inWorkspace && voicePage && !voicePage.dataset.voiceEnhanced) {
      voicePage.dataset.voiceEnhanced = '1';
      const voiceHost = voicePage.querySelector(':scope > .interaction-content, :scope > .riichi-voice-panel') || voicePage;
      window.ArtHubAudio?.mountSoundHeader?.(voiceHost);
      const soundBtn = voicePage.querySelector('#sound');
      const select = voicePage.querySelector('#voice, #voiceSelect');
      const playBtn = voicePage.querySelector('#voice-play, #voicePlay');
      const stopBtn = voicePage.querySelector('#voice-stop, #voiceStop');
      const dialogue = voicePage.querySelector('#dialogue');
      if (soundBtn) {
        soundBtn.classList.add('site-voice-native-hidden');
        const syncNativeMute = () => {
          const wantMuted = !!window.ArtHubAudio?.isMuted?.();
          const nativeMuted = /关/.test(soundBtn.textContent || '') || soundBtn.getAttribute('aria-pressed') === 'false';
          if (wantMuted && !nativeMuted) soundBtn.click();
          else if (!wantMuted && nativeMuted) soundBtn.click();
        };
        window.ArtHubAudio?.subscribe?.(syncNativeMute);
      }
      if (dialogue) dialogue.classList.add('site-dialogue-card');
      if (select && playBtn && stopBtn) {
        voicePage.classList.add('site-voice-enhanced');
        voiceHost.querySelector(':scope > h2')?.classList.add('site-voice-native-hidden');
        voiceHost.querySelector(`label[for="${select.id}"]`)?.classList.add('site-voice-native-hidden');
        select.classList.add('site-voice-native-hidden');
        playBtn.classList.add('site-voice-native-hidden');
        stopBtn.classList.add('site-voice-native-hidden');
        const nativeActions = playBtn.closest('.voice-actions');
        if (nativeActions) nativeActions.classList.add('site-voice-native-hidden');

        const quick = document.createElement('div');
        quick.className = 'sound-quick-actions';
        const btnRandom = document.createElement('button');
        btnRandom.type = 'button';
        btnRandom.className = 'sound-btn-random';
        btnRandom.textContent = '▶ 随机台词';
        const btnStop = document.createElement('button');
        btnStop.type = 'button';
        btnStop.className = 'sound-btn-stop';
        btnStop.textContent = '■ 停止';
        quick.append(btnRandom, btnStop);

        const existingSearch = voicePage.querySelector('#voiceSearch');
        let searchInput = existingSearch;
        if (!searchInput) {
          searchInput = document.createElement('input');
          searchInput.type = 'search';
          searchInput.className = 'site-voice-search';
          searchInput.placeholder = '搜索台词名称…';
          searchInput.setAttribute('aria-label', '搜索台词');
          searchInput.hidden = true;
        }
        const list = document.createElement('div');
        list.className = 'site-voice-list';
        list.setAttribute('role', 'list');

        const soundHeader = voiceHost.querySelector('[data-sound-header]');
        if (existingSearch) {
          existingSearch.after(quick, list);
        } else {
          const anchor = soundHeader || voiceHost.firstChild;
          if (soundHeader) {
            soundHeader.after(quick);
            if (dialogue) { quick.after(dialogue); dialogue.after(searchInput, list); }
            else quick.after(searchInput, list);
          } else {
            voiceHost.prepend(quick, ...(dialogue ? [dialogue] : []), searchInput, list);
          }
        }

        let lastPlayedVal = null;
        const playOption = (val) => {
          if (window.ArtHubAudio?.isMuted?.()) window.ArtHubAudio.setMuted(false);
          if (soundBtn && (/关/.test(soundBtn.textContent || '') || soundBtn.getAttribute('aria-pressed') === 'false')) {
            soundBtn.click();
          }
          select.value = val;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          if (!playBtn.disabled) playBtn.click();
          lastPlayedVal = val;
          syncVoiceActive();
        };

        const syncVoiceActive = () => {
          const cur = select.value;
          for (const row of list.querySelectorAll('.site-voice-item')) {
            const active = lastPlayedVal !== null && row.dataset.voiceVal === cur && row.dataset.voiceVal === lastPlayedVal;
            row.classList.toggle('on', active);
            row.setAttribute('aria-pressed', String(active));
          }
          btnStop.disabled = !!stopBtn.disabled && lastPlayedVal === null;
        };

        const rebuildVoiceList = () => {
          const opts = [...select.options].filter(opt => opt.value !== '' || opt.textContent.trim());
          const query = existingSearch ? '' : searchInput.value.trim().toLowerCase();
          if (!existingSearch) searchInput.hidden = opts.length <= 6;
          list.replaceChildren();
          let visibleCount = 0;
          for (const opt of opts) {
            const label = opt.textContent.trim() || opt.value;
            if (query && !(label + ' ' + opt.value).toLowerCase().includes(query)) continue;
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'site-voice-item';
            row.dataset.voiceVal = opt.value;
            row.title = opt.value && opt.value !== label ? label + ' · ' + opt.value : label;
            row.textContent = label;
            row.disabled = opt.disabled;
            row.addEventListener('click', () => playOption(opt.value));
            list.append(row);
            visibleCount++;
          }
          if (!visibleCount) {
            const empty = document.createElement('p');
            empty.className = 'sound-empty';
            empty.textContent = opts.length ? '没有匹配的台词' : '当前立绘暂无台词';
            list.append(empty);
          }
          btnRandom.disabled = visibleCount === 0 || (!!playBtn.disabled && !opts.length);
          syncVoiceActive();
          updateActionCount();
        };

        btnRandom.addEventListener('click', () => {
          const rows = [...list.querySelectorAll('.site-voice-item:not(:disabled)')];
          if (!rows.length) return;
          const pool = rows.length > 1 ? rows.filter(r => r.dataset.voiceVal !== lastPlayedVal) : rows;
          const pick = pool[Math.floor(Math.random() * pool.length)];
          if (pick) {
            playOption(pick.dataset.voiceVal);
            pick.scrollIntoView({ block: 'nearest' });
          }
        });
        btnStop.addEventListener('click', () => {
          stopBtn.click();
          lastPlayedVal = null;
          syncVoiceActive();
        });
        if (!existingSearch) searchInput.addEventListener('input', rebuildVoiceList);
        select.addEventListener('change', syncVoiceActive);
        new MutationObserver(rebuildVoiceList).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
        new MutationObserver(syncVoiceActive).observe(stopBtn, { attributes: true, attributeFilter: ['disabled'] });
        new MutationObserver(rebuildVoiceList).observe(playBtn, { attributes: true, attributeFilter: ['disabled'] });
        rebuildVoiceList();
      }
    }
    const dock = document.createElement('nav'); dock.id = 'siteMobileDock';
    dock.setAttribute('aria-label','常用功能'); dock.hidden = true; document.body.append(dock);
    dock.addEventListener('click', () => { setTimeout(syncWorkspaceToolVisibility, 0); setTimeout(syncWorkspaceToolVisibility, 80); });
    // Only a completed tap may dismiss a phone drawer. Dragging, pinching and
    // canvas picking must keep their tool, and a dismissal must not play a cue.
    K.dismissPhoneDrawerOnTap = () => {
      if (!phoneLayout.matches) return false;
      const aside = document.getElementById('workspace-tools');
      if (!aside?.classList.contains('has-open-tool')) return false;
      const popup = aside.querySelector('[data-docked-tool]');
      if (popup) {
        if (popup.dataset.dockedTool !== 'siteExport' && !popup.classList.contains('export-popup')) K.closeToolPopup?.();
      } else if (panel.classList.contains('open')) {
        if (['interact', 'interaction'].includes(panel.dataset.tab)) return false;
        closePanel();
      } else if (playbar && !playbar.classList.contains('collapsed')) collapsePlayback();
      else return false;
      return true;
    };
    // The toolbar owns toggling. An outside press must not dismiss its panel
    // before the same button receives click (mouse, pen or touch).
    document.addEventListener('click', event => {
      const button = event.target.closest('#toolStrip button,#siteMobileDock button');
      if (!button || button.disabled || !K.inWorkspace) return;
      const aside = document.getElementById('workspace-tools');
      if (!aside) return;
      const tab = {siteParts:'parts',siteVoice:'voice',btnVoiceTab:'voice',btnInteractTab:'interact',btnStagePan:'interaction',siteAnim:'anim'}[button.id];
      const popup = aside.querySelector('[data-docked-tool]');
      let dismiss;
      if (popup && popup.dataset.dockedTool === button.id) dismiss = () => K.closeToolPopup?.();
      else if (button.id === 'sitePlayback' && playbar && !playbar.classList.contains('collapsed')) dismiss = collapsePlayback;
      else if (tab && panel.classList.contains('open') && (panel.dataset.tab || activePage()?.dataset.panelPage) === tab) dismiss = closePanel;
      if (!dismiss) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dismiss();
      requestAnimationFrame(syncWorkspaceToolVisibility);
    }, true);
    const nativePlay = document.getElementById('pbPlay');
    // Move actual controls, retaining their native handlers and popup anchors.
    // Placeholders restore desktop order when rotating/resizing past the breakpoint.
    const dockHomes = new Map();
    const workspaceDock = K.inWorkspace && !!playbar;
    const playGroup = workspaceDock ? document.createElement('div') : null;
    if (workspaceDock) {
      const keepsPlayback = new Set(['zIn', 'zOut', 'btnFit', 'fit', 'zFit', 'zReset', 'btn100']);
      toolbar?.addEventListener('click', event => {
        const tool = event.target.closest('button');
        if (tool && !keepsPlayback.has(tool.id) && tool !== trigger && tool !== nativePlay && tool !== playbackOptions) collapsePlayback();
      },true);
      if (playbackOptions) {
        playbackOptions.dataset.actionLabel = '播放';
        playbackOptions.title = '播放控制 (Space 播放/暂停)';
        playbackOptions.setAttribute('aria-label', '播放控制');
        playbackOptions.setAttribute('aria-controls','playbar');
      }
      if (nativePlay) {
        const syncPlayLabel = () => {
          const action = nativePlay.classList.contains('active') ? '暂停' : '播放';
          nativePlay.dataset.actionLabel = action;
          nativePlay.setAttribute('aria-label', action);
        };
        syncPlayLabel();
        new MutationObserver(syncPlayLabel).observe(nativePlay, {attributes:true, attributeFilter:['class']});
      }
      playGroup.id = 'sitePlaybackGroup';
      playGroup.setAttribute('role','group');
      playGroup.setAttribute('aria-label','播放控制');
      const variants = document.getElementById('variantSel');
      const animationPage = panel.querySelector('[data-panel-page="anim"],[data-page="anim"]');
      if (variants && animationPage && variants.closest('[data-viewer-fields]')) {
        const row = document.createElement('label');
        row.className = 'workspace-variants';
        row.append('资源版本',variants);
        animationPage.prepend(row);
        const syncVariants = () => { row.hidden = variants.hidden || variants.style.display === 'none' || variants.options.length < 2; };
        new MutationObserver(syncVariants).observe(variants,{childList:true,attributes:true,attributeFilter:['style','hidden']});
        syncVariants();
      }
    }
    function place(node, parent) {
      if (node && parent && node.parentElement !== parent) parent.append(node);
    }
    function syncWorkspaceDock(mobile, more) {
      dock.hidden = !mobile;
      const parent = mobile ? dock : toolbar;
      K.setUiIcon(playbackOptions, 'play');
      if (more && !more.dataset.actionLabel) more.dataset.actionLabel = '更多';
      if (animPage && playbar && animPage.parentElement !== playbar) {
        animPage.classList.add('play-merged-anim');
        playbar.append(animPage);
      }
      const transport = playbar?.querySelector('.play-transport');
      if (nativePlay) {
        if (transport) {
          if (nativePlay.parentElement !== transport) transport.prepend(nativePlay);
        } else {
          const controls = playbar?.querySelector('.playbar-controls') || playbar;
          if (controls && nativePlay.parentElement !== controls) controls.prepend(nativePlay);
        }
      }
      const pictureButton = document.getElementById('btnBg');
      if (pictureButton) {
        K.setUiIcon(pictureButton, 'palette');
        pictureButton.dataset.actionLabel = '画面';
        pictureButton.setAttribute('aria-label', '画面');
      }
      const exportBtn = document.getElementById('siteExport');
      const items = [
        playbackOptions,
        ...primary.map(item => item.button),
        ...stageActions,
        siteVoice,
        pictureButton,
        exportBtn,
        more,
      ].filter(Boolean);
      for (const node of items) place(node, parent);
    }
    function syncDock() {
      const mobile = !!phoneLayout?.matches;
      const more = document.querySelector('.kit-more-tool');
      if (workspaceDock) { syncWorkspaceDock(mobile,more); return; }
      if (more && !more.dataset.sitePlaybackBound) {
        more.dataset.sitePlaybackBound = '1'; more.addEventListener('click',collapsePlayback);
      }
      const nodes = [nativePlay,...primary.map(item=>item.button),...stageActions,document.querySelector('.kit-more-tool')].filter(Boolean);
      dock.hidden = !mobile;
      if (mobile) {
        let cursor = dock.firstElementChild;
        for (const node of nodes) {
          if (!dockHomes.has(node)) {
            const anchor = document.createComment('desktop control'); node.before(anchor); dockHomes.set(node,anchor);
          }
          if (node !== cursor) dock.insertBefore(node,cursor); else cursor = cursor.nextElementSibling;
        }
      } else {
        for (const [node,anchor] of dockHomes) if (node.parentElement === dock) anchor.after(node);
      }
    }
    phoneLayout?.addEventListener?.('change',() => { K.hideMenu?.(); syncDock(); K.refreshStageUI?.(); });
    for (const id of ['btnParts','btnAnimTab','btnAnimPanel','btnLayerPanel','btnPanel','btnPartEdit','btnBoneEdit']) {
      const node = document.getElementById(id); if (node) node.hidden = true;
    }
    // MaJsoul's old view page mixed playback, view and resource controls.
    // Retain only useful controls at their functional homes; toolbar zoom and
    // More > background already own the view actions.
    const nativeView = panel.querySelector('[data-page="view"],[data-panel-page="view"]');
    if (nativeView) {
      nativeView.hidden = true;
      const anim = panel.querySelector('[data-page="anim"]');
      const parts = panel.querySelector('[data-page="parts"]');
      const idle = document.getElementById('autoIdle')?.closest('label');
      if (idle && anim) anim.append(idle);
      const link = document.getElementById('browseLink2')?.closest('.row');
      if (link && parts) parts.append(link);
      const layers = document.getElementById('layerPanel');
      if (layers && parts) {
        const details = document.createElement('details'); details.className = 'site-layer-details';
        const summary = document.createElement('summary'); summary.textContent = '图层';
        details.append(summary,layers); parts.prepend(details);
      }
    }
    K.getSiteMoreItems = () => {
      const items = [];
      const interactionLink = document.getElementById('stageInteractionLink');
      if (interactionLink?.hasAttribute('href')) {
        items.push({group:'互动',label:interactionLink.textContent,fn:()=>interactionLink.click()});
      }
      if (K.inWorkspace) {
        if (K.navigation.canCompare?.()) items.push({group:'资源',label:'原版对比',fn:K.navigation.compare});
      }
      if (K.inWorkspace && !phoneLayout?.matches) {
        const fitButton = document.getElementById(K.stageFitControl()?.id);
        if (fitButton) items.push({group:'画面',label:'适应窗口',shortcut:'F',disabled:fitButton.disabled,keepOpen:true,fn:()=>fitButton.click()});
      }
      if (phoneLayout?.matches) {
        if (workspaceDock) for (const tool of stageActions.filter(button => !button.hidden)) {
          items.push({group:'互动', label:tool.title || tool.getAttribute('aria-label'), disabled:tool.disabled, fn:() => tool.click()});
        }
        for (const [id,label] of [['zOut','缩小'],['zPct','适应窗口'],['zIn','放大'],['sitePlayback','播放进度与速度']]) {
          const button = document.getElementById(id);
          if (button && !(K.inWorkspace && id === 'sitePlayback')) {
            const zoom = id === 'zOut' || id === 'zPct' || id === 'zIn';
            items.push({group:id === 'sitePlayback' ? '播放' : '画面',label:label,disabled:button.disabled,keepOpen:zoom,fn:() => button.click()});
          }
        }
      }
      const hasRailVoice = !!(K.inWorkspace && siteVoice && !siteVoice.hidden);
      for (const name of ['pose','voice','interaction']) {
        if (name === 'voice' && hasRailVoice) continue;
        const tab = [...tabs.querySelectorAll('button')].find(node => key(node) === name);
        const menuLabel = name === 'interaction' ? '互动设置' : name === 'pose' ? '姿势编辑' : name === 'voice' ? '声音设置' : labels[name];
        if (tab && !tab.hidden) items.push({group:name === 'pose' ? '工具' : labels[name],label:menuLabel,replaces:name === 'voice' ? ['btnVoiceSettings','btnVoice'] : [],disabled:tab.disabled,fn:() => activate(name)});
      }
      const reset = document.getElementById('btnReset2');
      if (reset) items.push({group:'画面',label:'重置画面',disabled:reset.disabled,keepOpen:true,fn:() => reset.click()});
      return items;
    };
    const pose = panel.querySelector('[data-page="pose"],[data-panel-page="pose"]');
    if (pose) {
      // Advanced naming and snapshot actions should not crowd the editor.
      const save = pose.querySelector('#poseSave'), name = pose.querySelector('#poseName');
      if (save) save.textContent = '保存姿势';
      if (name) { name.placeholder = '姿势名称（可选）'; name.setAttribute('aria-label','姿势名称'); }
      const toggle = pose.querySelector('#poseEditToggle');
      if (toggle) toggle.classList.add('site-pose-toggle');
      if (name && save) {
        const row = document.createElement('div'); row.className = 'site-pose-save';
        row.append(name,save); (toggle || pose.firstElementChild)?.after(row);
      }
      const reset = pose.querySelector('#poseReset'), lock = pose.querySelector('#poseLock');
      if (reset && lock) {
        const row = document.createElement('div'); row.className = 'site-pose-actions';
        row.append(reset,lock); pose.querySelector('.site-pose-save')?.after(row);
      }
      const help = pose.querySelector('#poseHint,.lbl');
      if (help) {
        const details = document.createElement('details'); details.className = 'site-pose-help';
        const summary = document.createElement('summary'); summary.textContent = '编辑说明';
        help.before(details); details.append(summary,help);
      }
    }
    function refresh() {
      syncDock();
      updateActionCount();
      const order = Object.keys(labels);
      const buttons = [...tabs.querySelectorAll('button')].filter(item => labels[key(item)]);
      buttons.sort((a,b) => order.indexOf(key(a)) - order.indexOf(key(b)));
      let cursor = tabs.firstElementChild;
      for (const button of buttons) {
        if (button !== cursor) tabs.insertBefore(button,cursor); else cursor = cursor.nextElementSibling;
        const name = key(button);
        if (button.textContent !== labels[name]) button.textContent = labels[name];
        button.setAttribute('role','tab');
        button.setAttribute('aria-selected',String(button.classList.contains('on')));
        button.id ||= 'site-tab-' + name;
        const page = [...panel.querySelectorAll('.rp-page')].find(item => pageKey(item) === name);
        if (page) {
          page.id ||= 'site-page-' + name; page.setAttribute('role','tabpanel');
          page.setAttribute('aria-labelledby',button.id); button.setAttribute('aria-controls',page.id);
        }
      }
      tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','编辑面板分类');
      const poseLock = document.getElementById('poseLock');
      if (poseLock) {
        const locked = poseLock.classList.contains('on') || poseLock.getAttribute('aria-pressed') === 'true';
        const label = locked ? '解除锁定' : '锁定姿势';
        if (poseLock.textContent !== label) poseLock.textContent = label;
      }
      const current = pageKey(activePage() || {dataset:{}});
      const opened = panel.classList.contains('open');
      const label = labels[current] || '工具';
      if (title.textContent !== label) title.textContent = label;
      for (const button of stageActions) {
        const name = {btnInteractTab:'interact',btnVoiceTab:'voice'}[button.id];
        if (!name) continue;
        const selected = opened && current === name;
        button.classList.toggle('on', selected);
        button.setAttribute('aria-expanded', String(selected));
        button.setAttribute('aria-controls', 'floatPanel');
      }
      const animMerged = isAnimMerged();
      for (const {name,button} of primary) {
        const tab = [...tabs.querySelectorAll('button')].find(node => key(node) === name);
        const unavailable = !tab || tab.disabled;
        button.hidden = !tab || tab.hidden || (name === 'anim' && animMerged);
        if (button.disabled !== unavailable) button.disabled = unavailable;
        const selected = opened && current === name;
        button.classList.toggle('on',selected);
        button.setAttribute('aria-expanded',String(selected));
      }
      if (siteVoice) {
        const src = resolveVoiceSource();
        const hidden = !src;
        siteVoice.hidden = hidden;
        siteVoice.disabled = !src || !!src.node.disabled;
        const openedTab = opened && current === 'voice';
        const openedPopup = !!document.querySelector('#workspace-tools [data-docked-tool="siteVoice"]');
        const active = !hidden && (openedTab || openedPopup);
        siteVoice.classList.toggle('on', active);
        siteVoice.setAttribute('aria-expanded', String(active));
        const globalMuted = !!window.ArtHubAudio?.isMuted?.() || Math.round((window.ArtHubAudio?.rawLevel?.() ?? 0.8) * 100) === 0;
        const soundBtn = document.getElementById('sound');
        const localMuted = (soundBtn && (/关/.test(soundBtn.textContent || '') || soundBtn.getAttribute('aria-pressed') === 'false'))
          || (src?.kind === 'popup' && src.node.id === 'btnVoice' && !src.node.classList.contains('on'));
        const muted = globalMuted || localMuted;
        siteVoice.classList.toggle('is-muted', muted);
        K.setUiIcon(siteVoice, muted ? 'volumeOff' : 'volume');
        for (const id of ['btnVoice', 'btnVoiceSettings']) {
          const nativeBtn = document.getElementById(id);
          if (nativeBtn && nativeBtn.parentElement === toolbar && !nativeBtn.classList.contains('kit-secondary-tool')) {
            nativeBtn.classList.add('kit-secondary-tool');
          }
        }
      }
    }
    let queued = false;
    const queue = () => {
      if (queued) return; queued = true;
      requestAnimationFrame(() => { queued = false; refresh(); });
    };
    new MutationObserver(queue).observe(tabs,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden','disabled']});
    if (toolbar) new MutationObserver(queue).observe(toolbar,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','class','hidden']});
    const wsTools = document.getElementById('workspace-tools');
    if (wsTools) new MutationObserver(queue).observe(wsTools,{childList:true,subtree:true,attributes:true,attributeFilter:['data-docked-tool']});
    window.ArtHubAudio?.subscribe?.(queue);
    let panelWasOpen = panel.classList.contains('open');
    let playbarWasExpanded = !!(playbar && !playbar.classList.contains('collapsed'));
    new MutationObserver(() => {
      const isOpen = panel.classList.contains('open');
      if (isOpen) {
        if (isAnimMerged() && panel.dataset.tab === 'anim' && animPage?.parentElement === playbar) {
          close?.click();
          panel.classList.remove('open');
          panelWasOpen = false;
          if (playbar.classList.contains('collapsed')) playbackToggle?.click();
          queue();
          return;
        }
        if (!panelWasOpen) {
          if (K.inWorkspace) {
            K.closeToolPopup?.();
            K.hideMenu?.();
          }
          if (K.inWorkspace || phoneLayout.matches) collapsePlayback();
        }
      }
      panelWasOpen = isOpen;
      queue();
    }).observe(panel,{attributes:true,attributeFilter:['class','data-tab']});
    new MutationObserver(queue).observe(panel,{subtree:true,attributes:true,attributeFilter:['class']});
    panel.addEventListener('click',queue);
    if (playbar) new MutationObserver(() => {
      const expanded = !playbar.classList.contains('collapsed');
      if (expanded && !playbarWasExpanded) {
        if (panel.classList.contains('open')) close?.click();
        panel.classList.remove('open');
        panelWasOpen = false;
        if (K.inWorkspace) {
          K.closeToolPopup?.();
          K.hideMenu?.();
        }
      }
      playbarWasExpanded = expanded;
      const button = playbackOptions;
      button?.setAttribute('aria-expanded',String(expanded));
      button?.classList.toggle('on',expanded);
      K.refreshStageUI?.();
    }).observe(playbar,{attributes:true,attributeFilter:['class']});
    syncLibrary();
    refresh();
    if (K.inWorkspace && toolbar) {
      const nativeInterest =
        'interestForElement' in HTMLButtonElement.prototype &&
        CSS.supports('position-area', 'inline-start');
      if (nativeInterest) {
        let tipSeq = 0;
        const bindNativeTip = (button) => {
          const text = button.getAttribute('title')?.trim();
          if (!text) return;
          button.dataset.railTip = text;
          if (!button.hasAttribute('aria-label')) button.setAttribute('aria-label', text);
          let tip = button.dataset.railTipId ? document.getElementById(button.dataset.railTipId) : null;
          if (!tip) {
            tip = document.createElement('div');
            tip.id = `viewer-rail-tip-${++tipSeq}`;
            tip.className = 'rail-tooltip';
            tip.setAttribute('popover', 'hint');
            button.dataset.railTipId = tip.id;
            button.setAttribute('interestfor', tip.id);
            document.body.append(tip);
          }
          tip.textContent = text;
          const name = (button.getAttribute('aria-label') || button.dataset.actionLabel || '').trim();
          if (text !== name) {
            tip.setAttribute('role', 'tooltip');
            if (!button.hasAttribute('aria-describedby')) button.setAttribute('aria-describedby', tip.id);
          } else {
            tip.removeAttribute('role');
          }
          button.removeAttribute('title');
        };
        const scanTips = () => {
          for (const btn of toolbar.querySelectorAll('button[title]')) bindNativeTip(btn);
        };
        scanTips();
        new MutationObserver(scanTips).observe(toolbar, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['title'],
        });
      } else {
        const tip = document.createElement('div');
        tip.className = 'rail-tooltip';
        tip.setAttribute('role', 'tooltip');
        tip.hidden = true;
        document.body.append(tip);
        let activeBtn = null;
        const hideTip = () => { activeBtn = null; tip.hidden = true; };
        const showTip = (btn) => {
          if (phoneLayout.matches) return;
          const text = btn.dataset.railTip?.trim();
          if (!text) { hideTip(); return; }
          activeBtn = btn;
          tip.textContent = text;
          tip.hidden = false;
          const rect = btn.getBoundingClientRect();
          const tipRect = tip.getBoundingClientRect();
          const top = Math.max(8, Math.min(window.innerHeight - tipRect.height - 8, rect.top + (rect.height - tipRect.height) / 2));
          tip.style.top = `${Math.round(top)}px`;
          tip.style.left = `${Math.max(8, Math.round(rect.left - tipRect.width - 8))}px`;
        };
        const harvestTitles = () => {
          for (const btn of toolbar.querySelectorAll('button[title]')) {
            const text = btn.getAttribute('title')?.trim();
            if (text) {
              btn.dataset.railTip = text;
              if (!btn.hasAttribute('aria-label')) btn.setAttribute('aria-label', text);
            }
            btn.removeAttribute('title');
            if (btn === activeBtn) showTip(btn);
          }
        };
        harvestTitles();
        new MutationObserver(harvestTitles).observe(toolbar, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['title'],
        });
        toolbar.addEventListener('pointerover', (e) => {
          const btn = e.target.closest('button');
          if (btn && toolbar.contains(btn)) showTip(btn);
        });
        toolbar.addEventListener('pointerleave', hideTip);
        toolbar.addEventListener('focusin', (e) => {
          const btn = e.target.closest('button');
          if (btn && toolbar.contains(btn)) showTip(btn);
        });
        toolbar.addEventListener('focusout', hideTip);
        toolbar.addEventListener('click', hideTip);
        toolbar.addEventListener('scroll', hideTip, { passive: true });
        window.addEventListener('resize', () => activeBtn && showTip(activeBtn));
      }
    }
    if (K.inWorkspace) window.frameElement.dispatchEvent(new Event('arthub-viewer-ready'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true}); else init();
})();
