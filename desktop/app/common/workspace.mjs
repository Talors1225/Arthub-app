import {
  games,
  rootUrl,
  shareLink,
  identifyRoute,
  safeRoute,
  targetFromAddress,
  selectedRoute,
  entryPortraitRoute,
} from './workspace-routes.mjs?v=20261126-directory1';
import { connectViewer, retainLocalImport } from './viewer-bridge.mjs?v=20261212-navrepair1';

import { byId as $, phone, readStorage, writeStorage, setupPreferences } from './workspace-controls.mjs?v=20261227-ui163';
import { createDirectory } from './workspace-directory.mjs?v=20261227-ui163';
import { createNavigation } from './workspace-navigation.mjs?v=20261126-gallery2';
import { bindLanguage, translateLabel } from './workspace-language.mjs?v=20261128-picture-crop';
import { createOnboarding } from './workspace-onboarding.mjs?v=20261227-consent20';

function versionedViewerUrl(target) {
  const url = new URL(target, rootUrl);
  url.searchParams.set('ui', '20261127-studio-nav1');
  return url.href;
}

const workspace = $('workspace');
const frameHost = $('frame-host');
const language = bindLanguage(document, 'shell');
const memoryKey = 'arthub.workspace.navigation.v1';
const visits = readStorage(sessionStorage, memoryKey, {});
const { prefs: preferences, toggleSettings, toggleCatalogEditor, closeCatalogEditor, syncViewerActions } = setupPreferences(applyPrefs, {
  getViewerActions: () => workspace.classList.contains('in-library')
    ? []
    : viewer?.win.SpineKit?.getWorkspaceActions?.() || [],
  onCatalogLayoutChange: () => requestCatalog(),
});
const directory = createDirectory({ onRoute: browseRoute });
const navigation = createNavigation({
  step: (direction) => viewer?.stepResource(direction),
  onDirectoryOpen: () => updateDirectory(true),
  onDirectoryRequest: () => requestCatalog(),
  onDirectoryChange: () => viewer?.win.SpineKit?.fitWorkspaceStage?.(),
});
const stageBadge = $('stage-badge');
const stageTitle = $('stage-title');
const stageStar = $('stage-star');
stageStar.onclick = () => viewer?.toggleFavorite();
const panelWidthsKey = 'arthub.panelWidths';
const panelWidths = readStorage(localStorage, panelWidthsKey, {});
function applySavedWidths(doc = null) {
  if (Number.isFinite(panelWidths.left)) {
    workspace.style.setProperty('--drawer-width', Math.round(panelWidths.left) + 'px');
  }
  if (Number.isFinite(panelWidths.right)) {
    const val = Math.round(panelWidths.right) + 'px';
    document.documentElement.style.setProperty('--workspace-tool-width', val);
    doc?.documentElement?.style.setProperty('--workspace-tool-width', val);
  }
}
function attachEdgeResize(host, side, { min, max, onResize, onReset }) {
  if (!host) return;
  const handle = document.createElement('div');
  handle.className = 'panel-resize-handle panel-resize-' + side;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', side === 'left' ? '调整左侧目录宽度' : '调整右侧面板宽度');
  handle.title = '拖动调整宽度，双击恢复默认';
  host.append(handle);
  let startX = 0, startW = 0, activeId = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || phone.matches) return;
    e.preventDefault();
    activeId = e.pointerId;
    startX = e.clientX;
    startW = host.getBoundingClientRect().width;
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('dragging');
    document.body.classList.add('resizing-panels');
  });
  handle.addEventListener('pointermove', (e) => {
    if (activeId !== e.pointerId) return;
    const delta = side === 'left' ? e.clientX - startX : startX - e.clientX;
    const limit = Math.min(max, Math.max(min, window.innerWidth - 320));
    const next = Math.round(Math.max(min, Math.min(limit, startW + delta)));
    onResize(next);
  });
  // The viewer writes the other width independently. Merge at the end of a drag.
  const persistWidth = () => {
    const latest = readStorage(localStorage, panelWidthsKey, {}) || {};
    if (Number.isFinite(panelWidths[side])) latest[side] = panelWidths[side];
    else delete latest[side];
    writeStorage(localStorage, panelWidthsKey, latest);
  };
  const finish = (e) => {
    if (activeId !== e.pointerId) return;
    activeId = null;
    handle.classList.remove('dragging');
    document.body.classList.remove('resizing-panels');
    persistWidth();
  };
  handle.addEventListener('lostpointercapture', finish);
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  handle.addEventListener('dblclick', () => {
    onReset();
    persistWidth();
  });
}
applySavedWidths();
attachEdgeResize($('resources'), 'left', {
  min: 196,
  max: 640,
  onResize(w) {
    panelWidths.left = w;
    workspace.style.setProperty('--drawer-width', w + 'px');
    viewer?.win.SpineKit?.fitWorkspaceStage?.();
  },
  onReset() {
    delete panelWidths.left;
    workspace.style.removeProperty('--drawer-width');
    viewer?.win.SpineKit?.fitWorkspaceStage?.();
  },
});
attachEdgeResize($('settings'), 'right', {
  min: 220,
  max: 460,
  onResize(w) {
    panelWidths.right = w;
    const val = w + 'px';
    document.documentElement.style.setProperty('--workspace-tool-width', val);
    viewer?.doc?.documentElement?.style.setProperty('--workspace-tool-width', val);
    viewer?.win.SpineKit?.fitWorkspaceStage?.();
  },
  onReset() {
    delete panelWidths.right;
    document.documentElement.style.removeProperty('--workspace-tool-width');
    viewer?.doc?.documentElement?.style.removeProperty('--workspace-tool-width');
    viewer?.win.SpineKit?.fitWorkspaceStage?.();
  },
});
let activeGame = null,
  viewer = null,
  generation = 0,
  bootTimer = 0;
let pendingCatalog = null;
let lastSelected = '',
  scrollPending = 0,
  previousRoute = '',
  imported = null;
const usesSidebarCatalog = () => preferences.directoryView !== 'legacy' && activeGame !== 'pack-viewer';
const onboarding = createOnboarding({
  getViewer: () => viewer,
  getActiveGame: () => activeGame,
  isInLibrary: () => workspace.classList.contains('in-library'),
  isHome: () => !$('home').hidden,
  navigation,
  getLanguage: () => preferences.language,
  onBeforeStart() {
    if ($('settings').open) $('settings').close();
    if (workspace.classList.contains('games-open')) navigation.dismiss();
    closeViewerToolPanel(viewer, false);
  },
});
for (const button of document.querySelectorAll('[data-onboarding]')) {
  button.addEventListener('click', () => {
    const trigger = document.querySelector('#offline-top-controls button') || button;
    onboarding.start({ manual: true, trigger });
  });
}
$('replay-onboarding')?.addEventListener('click', () => {
  const trigger = document.body.classList.contains('in-workspace')
    ? $('site-tools')?.querySelector('[data-settings]')
    : document.querySelector('.home-bar [data-onboarding]');
  if ($('settings').open) $('settings').close();
  requestAnimationFrame(() => {
    onboarding.start({ manual: true, trigger });
  });
});

function requestCatalog(focusSearch = false) {
  if (!usesSidebarCatalog() && viewer && !viewer.local && (!pendingCatalog || pendingCatalog.api)) {
    if (pendingCatalog) promoteCatalog();
    navigation.dismiss();
    viewer.showGrid();
    if (focusSearch) viewer.focusSearch();
    return;
  }
  navigation.showDirectory();
  if (focusSearch) directory.focusSearch();
}

function updateDirectory(dirty) {
  const catalog = pendingCatalog ? pendingCatalog.api : viewer;
  if (!catalog || !navigation.directoryVisible) return;
  directory.update(catalog, dirty);
  directory.markSelection(pendingCatalog ? '' : lastSelected);
  if (catalog.ready && scrollPending !== null) {
    directory.scrollTop = scrollPending;
    scrollPending = null;
  }
}
function remember() {
  if (!activeGame || !viewer?.ready) return;
  const state = viewer.snapshot();
  if (!state.library && state.selected && activeGame !== 'local-mod') {
    const url = selectedRoute(activeGame, state);
    state.path = url.pathname + url.search + url.hash;
  }
  visits[activeGame] = {
    ...state,
    listScroll: pendingCatalog ? visits[activeGame]?.listScroll || 0 : directory.scrollTop,
  };
  if (activeGame === 'local-mod' && viewer.win.SpineKit?.localImportSession)
    imported = retainLocalImport(viewer.win.SpineKit.localImportSession());
  writeStorage(sessionStorage, memoryKey, visits);
}
function updateTitle() {
  document.title = activeGame
    ? translateLabel(games.get(activeGame).title, preferences.language) + ' · ArtHub'
    : 'ArtHub · ' + translateLabel('游戏立绘库', preferences.language);
}
function syncColorSchemeMeta(doc, scheme) {
  const head = doc?.head;
  if (!head) return;
  let meta = head.querySelector('meta[name="color-scheme"]');
  if (!meta) {
    meta = doc.createElement('meta');
    meta.name = 'color-scheme';
    head.prepend(meta);
  }
  meta.content = scheme === 'light' || scheme === 'dark' ? scheme : 'light dark';
}
function applyThemeSurface(doc) {
  const root = doc?.documentElement;
  if (!root) return;
  const scheme = preferences.colorScheme === 'light' || preferences.colorScheme === 'dark' || preferences.colorScheme === 'custom'
    ? preferences.colorScheme
    : 'system';
  if (!root.dataset.userBackground) root.style.removeProperty('color-scheme');
  const surfaceVars = [
    '--ui-canvas-light', '--ui-canvas-dark',
    '--ui-panel-light', '--ui-panel-dark',
    '--ui-field-light', '--ui-field-dark',
    '--ui-selected-light', '--ui-selected-dark',
    '--ui-line-light', '--ui-line-dark',
    '--ui-edge-light', '--ui-edge-dark',
    '--home-canvas', '--home-card-bg', '--home-card-bg-hover',
  ];
  let effectiveDark = scheme === 'dark' || (scheme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  const hasCustomBgHex = scheme === 'custom' && /^#[0-9a-f]{6}$/i.test(preferences.customThemeBg || '');
  if (hasCustomBgHex) {
    const hex = preferences.customThemeBg;
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    const toHex = (rr, gg, bb) => '#' + [rr, gg, bb].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    const mix = (tr, tg, tb, t) => toHex(r + (tr - r) * t, g + (tg - g) * t, b + (tb - b) * t);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    effectiveDark = lum < 0.52;
    const mode = effectiveDark ? 'dark' : 'light';
    syncColorSchemeMeta(doc, mode);
    root.dataset.siteTheme = mode;
    root.dataset.siteCustomTheme = '1';
    const panel = effectiveDark ? mix(255, 255, 255, 0.06) : mix(255, 255, 255, 0.55);
    const field = effectiveDark ? mix(255, 255, 255, 0.11) : mix(0, 0, 0, 0.05);
    const selected = effectiveDark ? mix(255, 255, 255, 0.16) : mix(0, 0, 0, 0.09);
    const line = effectiveDark ? mix(255, 255, 255, 0.14) : mix(0, 0, 0, 0.13);
    const edge = effectiveDark ? mix(255, 255, 255, 0.22) : mix(0, 0, 0, 0.22);
    root.style.setProperty(`--ui-canvas-${mode}`, hex);
    root.style.setProperty(`--ui-panel-${mode}`, panel);
    root.style.setProperty(`--ui-field-${mode}`, field);
    root.style.setProperty(`--ui-selected-${mode}`, selected);
    root.style.setProperty(`--ui-line-${mode}`, line);
    root.style.setProperty(`--ui-edge-${mode}`, edge);
    root.style.setProperty('--home-canvas', hex);
    root.style.setProperty('--home-card-bg', panel);
    root.style.setProperty('--home-card-bg-hover', field);
  } else {
    surfaceVars.forEach(v => root.style.removeProperty(v));
    delete root.dataset.siteCustomTheme;
    const baseScheme = scheme === 'custom'
      ? (preferences.lastBaseScheme === 'light' || preferences.lastBaseScheme === 'dark' ? preferences.lastBaseScheme : 'system')
      : scheme;
    effectiveDark = baseScheme === 'dark' || (baseScheme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    syncColorSchemeMeta(doc, baseScheme);
    if (baseScheme === 'light' || baseScheme === 'dark') {
      root.dataset.siteTheme = baseScheme;
    } else {
      delete root.dataset.siteTheme;
    }
  }
  if (doc === document) {
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = scheme === 'custom' ? (preferences.customThemeBg || '#1a1625') : (effectiveDark ? '#141414' : '#f3f4f6');
    let bgImg = '';
    try { bgImg = scheme === 'custom' ? (localStorage.getItem('arthub.customThemeBgImage') || '') : ''; } catch {}
    let bgLayer = document.getElementById('arthub-custom-bg-layer');
    if (bgImg) {
      if (!bgLayer) {
        bgLayer = document.createElement('div');
        bgLayer.id = 'arthub-custom-bg-layer';
        bgLayer.setAttribute('aria-hidden', 'true');
        bgLayer.innerHTML = '<div class="arthub-custom-bg-img"></div><div class="arthub-custom-bg-dim"></div>';
        document.body.prepend(bgLayer);
      }
      const imgEl = bgLayer.querySelector('.arthub-custom-bg-img');
      const dimEl = bgLayer.querySelector('.arthub-custom-bg-dim');
      const blurPx = Math.max(0, Math.min(24, Number(preferences.customThemeBlur ?? 4)));
      const dimAlpha = Math.max(0, Math.min(0.85, Number(preferences.customThemeDim ?? 40) / 100));
      if (imgEl) {
        imgEl.style.backgroundImage = `url("${bgImg}")`;
        imgEl.style.filter = blurPx > 0 ? `blur(${blurPx}px)` : 'none';
      }
      if (dimEl) {
        dimEl.style.background = effectiveDark ? `rgba(10, 10, 14, ${dimAlpha})` : `rgba(248, 250, 252, ${dimAlpha})`;
      }
      root.classList.add('has-custom-bg-image');
    } else {
      if (bgLayer) bgLayer.remove();
      root.classList.remove('has-custom-bg-image');
    }
  }
  root.classList.toggle('minimal-mode', !!preferences.minimalMode);
  root.classList.toggle('solid-tools', preferences.panelGlass === false);
  const customVars = ['--ui-accent-light', '--ui-accent-dark', '--ui-accent-text-light', '--ui-accent-text-dark', '--ui-accent-ink-light', '--ui-accent-ink-dark'];
  if (preferences.accent === 'custom' && /^#[0-9a-f]{6}$/i.test(preferences.accentCustom || '')) {
    const hex = preferences.accentCustom;
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    const toHex = (rr, gg, bb) => '#' + [rr, gg, bb].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    const mix = (tr, tg, tb, t) => toHex(r + (tr - r) * t, g + (tg - g) * t, b + (tb - b) * t);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const darkAccent = lum < 0.32 ? mix(255, 255, 255, 0.30) : hex;
    const lightAccent = lum > 0.72 ? mix(0, 0, 0, 0.34) : hex;
    const lightText = mix(0, 0, 0, 0.22);
    const darkText = mix(255, 255, 255, 0.36);
    root.dataset.siteAccent = 'custom';
    root.style.setProperty('--ui-accent-light', lightAccent);
    root.style.setProperty('--ui-accent-dark', darkAccent);
    root.style.setProperty('--ui-accent-text-light', lightText);
    root.style.setProperty('--ui-accent-text-dark', darkText);
    root.style.setProperty('--ui-accent-ink-light', '#ffffff');
    root.style.setProperty('--ui-accent-ink-dark', lum > 0.55 ? '#111111' : '#ffffff');
  } else {
    customVars.forEach(v => root.style.removeProperty(v));
    if (preferences.accent && preferences.accent !== 'amber') {
      root.dataset.siteAccent = preferences.accent;
    } else {
      delete root.dataset.siteAccent;
    }
  }
  const latestWidths = readStorage(localStorage, panelWidthsKey, {});
  if (Number.isFinite(latestWidths.right)) {
    panelWidths.right = latestWidths.right;
    root.style.setProperty('--workspace-tool-width', Math.round(latestWidths.right) + 'px');
  } else if (doc !== document) {
    root.style.removeProperty('--workspace-tool-width');
  }
}
function closeViewerToolPanel(api, onlyNonEssential = false) {
  const doc = api?.doc;
  if (!doc) return;
  const sidebar = doc.getElementById('workspace-tools');
  if (!sidebar) return;
  const active = sidebar.querySelector(':scope > :is(#floatPanel.open,#playbar:not(.collapsed),[data-docked-tool],.site-more-menu)');
  if (!active) return;
  if (onlyNonEssential) {
    if (active.id === 'playbar') return;
    if (active.id === 'floatPanel' && (active.dataset.tab === 'anim' || active.dataset.tab === 'voice')) return;
    if (active.dataset.dockedTool === 'siteVoice') return;
  }
  active.querySelector('#sitePlaybackClose,[data-panel-close],#panel-close,.arthub-popup-close')?.click();
  api.win.SpineKit?.hideMenu?.();
  api.win.SpineKit?.closeToolPopup?.();
}
function applyPrefs(changed = null) {
  applyThemeSurface(document);
  language.set(preferences.language);
  updateTitle();
  navigation.setSidebarMode(usesSidebarCatalog());
  directory.setView(preferences.directoryView);
  directory.setDensity(preferences.density);
  const showing = $('settings').open;
  workspace.classList.toggle('settings-open', showing);
  if (showing) onboarding.close({ markDone: false, restoreFocus: false });
  onboarding.refreshLanguage();
  for (const button of document.querySelectorAll('[data-settings]'))
    button.setAttribute('aria-expanded', String(showing));
  const volumeChanged = !changed || ['master', 'muted', 'volBgm', 'volFx', 'volVoice'].some((k) => changed.has(k));
  if (volumeChanged) {
    window.dispatchEvent(new Event('arthub-volume-change'));
  }
  if (!viewer) return;
  applyThemeSurface(viewer.doc);
  applyThemeSurface(pendingCatalog?.api?.doc);
  viewer.setLanguage(preferences.language);
  pendingCatalog?.api?.setLanguage(preferences.language);
  viewer.setSidebarCatalog(usesSidebarCatalog());
  pendingCatalog?.api?.setSidebarCatalog(usesSidebarCatalog());
  viewer.doc.body.classList.toggle('site-settings-open', showing);
  viewer.doc.querySelector('.workspace-settings-trigger')?.setAttribute('aria-expanded', String(showing));
  if (showing) {
    // On phones this menu contains a settings button, which can close the drawer again.
    if (!phone.matches && workspace.classList.contains('games-open')) navigation.dismiss();
    closeViewerToolPanel(viewer, false);
  } else if (preferences.minimalMode && (!changed || changed.has('minimalMode'))) {
    closeViewerToolPanel(viewer, true);
  }
  if (volumeChanged) {
    viewer.win.dispatchEvent(new viewer.win.Event('arthub-volume-change'));
  }
  const catalogGrid = pendingCatalog?.api?.doc.getElementById('thumbGrid');
  if (catalogGrid) catalogGrid.dataset.density = preferences.density;
  const doc = viewer.doc,
    grid = doc.getElementById('thumbGrid');
  if (grid) grid.dataset.density = preferences.density;
  viewer.layoutCatalog();
  if (doc.documentElement.dataset.workspaceBackground !== preferences.stageBg) {
    const background = viewer.win.SpineKit?.stageBackground;
    if (background) {
      background.applyPreference(preferences.stageBg);
      doc.documentElement.dataset.workspaceBackground = preferences.stageBg;
    }
  }
  const explicitFraming = ['fit','cover','original'].includes(new URL(viewer.win.location.href).searchParams.get('framing'));
  if (changed?.has('stageFraming') || (!changed && !explicitFraming)) {
    if (viewer.win.SpineKit?.framing?.setMode) viewer.win.SpineKit.framing.setMode(preferences.stageFraming);
    else viewer.win.SpineKit?.framing?.setOriginal?.(preferences.stageFraming === 'original');
  }
  if (changed?.has('defaultSpeed')) {
    const speed = doc.getElementById('pbSpeed');
    if (speed) {
      speed.value = String(Number(preferences.defaultSpeed) || 1);
      speed.dispatchEvent(new viewer.win.Event('input', { bubbles: true }));
      speed.dispatchEvent(new viewer.win.Event('change', { bubbles: true }));
    }
  }
  if (changed?.has('defaultLoop') || (!changed && preferences.defaultLoop === false)) {
    const loop = doc.getElementById('pbLoop');
    if (loop && !loop.disabled) {
      const pressed = loop.classList.contains('active') || loop.classList.contains('on') || loop.getAttribute('aria-pressed') === 'true';
      if (pressed !== !!preferences.defaultLoop) loop.click();
    }
  }
}
function updateView(api, dirty) {
  if (api !== viewer) return;
  const state = api.snapshot();
  if (state.selected) lastSelected = state.selected;
  const library = state.library || !lastSelected;
  const enteringStage = !library && workspace.classList.contains('in-library');
  workspace.classList.toggle('in-library', library);
  syncViewerActions();
  workspace.classList.toggle('immersive', api.immersive);
  if (!api.immersive && (document.fullscreenElement || document.webkitFullscreenElement)) {
    try { (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {}); } catch {}
  }
  if (api.immersive) onboarding.close({ markDone: false, restoreFocus: false });
  navigation.setLibrary(library);
  if (enteringStage) {
    if (api.doc.getElementById('catalog-editor')) closeCatalogEditor();
    api.win.SpineKit?.fitWorkspaceStage?.();
  }
  navigation.setSteps(api.canStep(-1, lastSelected), api.canStep(1, lastSelected));
  const current = !library ? api.currentResource(lastSelected) : null;
  if (current?.title) {
    stageBadge.hidden = false;
    stageTitle.textContent = current.title;
    stageTitle.title = current.title;
    stageStar.hidden = !current.canFavorite;
    stageStar.setAttribute('aria-pressed', String(current.starred));
    stageStar.textContent = current.starred ? '★' : '☆';
    stageStar.title = current.starred ? '取消收藏 (S)' : '收藏当前资源 (S)';
    stageStar.setAttribute('aria-label', stageStar.title);
  } else {
    stageBadge.hidden = true;
  }
  if (!pendingCatalog) updateDirectory(dirty);
  api.doc.documentElement.classList.toggle(
    'has-art',
    !state.library &&
      !!lastSelected &&
      !/正在|加载失败|重试|错误/.test(api.doc.getElementById('status')?.textContent || '')
  );
  if (api.ready || (!api.local && state.library)) {
    $('loading').hidden = true;
    clearTimeout(bootTimer);
  }
  if (api.ready) {
    const link = shareLink(activeGame, state);
    if (link.href !== previousRoute) {
      previousRoute = link.href;
      history.replaceState({ game: activeGame }, '', link);
    }
    if (!library) onboarding.maybeAutoStart();
  }
}
function handleRoute(url) {
  const route = identifyRoute(url);
  if (!route) return false;
  if (route.home) home();
  else openGame(route.key, { url: route.url });
  return true;
}
function browseRoute(url) {
  const route = identifyRoute(url);
  if (!route?.key || url.hash || ['id', 'model', 'character'].some((key) => url.searchParams.has(key)))
    return false;
  const catalog = pendingCatalog?.api || viewer;
  if (route.key !== (pendingCatalog?.key || activeGame) || catalog?.win.location.pathname !== route.url.pathname)
    browseGame(route.key, route.url);
  return true;
}
function detach() {
  onboarding.close({ markDone: false, restoreFocus: false });
  discardCatalog();
  if ($('settings').open) $('settings').close();
  closeCatalogEditor();
  clearTimeout(bootTimer);
  viewer?.dispose();
  viewer = null;
  frameHost.replaceChildren();
  lastSelected = '';
}
function discardCatalog() {
  if (!pendingCatalog) return;
  pendingCatalog.api?.dispose();
  pendingCatalog.frame.remove();
  pendingCatalog = null;
}
function promoteCatalog() {
  const next = pendingCatalog;
  if (!next?.api) return;
  remember();
  viewer.dispose();
  for (const node of [...frameHost.children]) if (node !== next.frame) node.remove();
  activeGame = next.key;
  viewer = next.api;
  pendingCatalog = null;
  next.frame.title = games.get(activeGame).title + ' 资源库与播放器';
  next.frame.removeAttribute('aria-hidden');
  next.frame.removeAttribute('inert');
  next.frame.classList.remove('catalog-preload');
  workspace.classList.toggle('tools-expanded', !!viewer.doc.getElementById('workspace-tools')?.offsetWidth);
  lastSelected = '';
  navigation.start(games.get(activeGame), false);
  updateTitle();
  history.pushState({game:activeGame}, '', shareLink(activeGame));
  applyPrefs();
  viewer.schedule();
}
function browseGame(key, route = null) {
  if (workspace.classList.contains('in-library') || !viewer)
    return openGame(key, { url: route, catalogOnly: true });
  if (!route && pendingCatalog?.key === key) return navigation.showDirectory();
  if (!pendingCatalog && key !== activeGame) remember();
  discardCatalog();
  const game = games.get(key);
  const saved = visits[key] || {};
  directory.reset(game, saved);
  navigation.setCatalogGame(game.key);
  scrollPending = saved.listScroll || 0;
  if (!route && key === activeGame) {
    navigation.showDirectory();
    return;
  }
  const frame = document.createElement('iframe');
  frame.className = 'catalog-preload';
  frame.dataset.workspace = 'viewer';
  frame.inert = true;
  frame.setAttribute('aria-hidden', 'true');
  frame.title = game.title + ' 资源目录';
  frame.allow = 'autoplay; fullscreen; clipboard-write';
  const next = pendingCatalog = {key, frame, api:null};
  navigation.showDirectory();
  const mount = () => {
    if (pendingCatalog !== next || next.api) return;
    next.api = connectViewer(frame, {
      sidebarCatalog: usesSidebarCatalog(),
      onChange(api, dirty) {
        if (api === viewer) updateView(api, dirty);
        else if (pendingCatalog === next) updateDirectory(dirty);
      },
      onRoute(url) {
        if (pendingCatalog === next && browseRoute(url)) return true;
        return handleRoute(url);
      },
      onOpenPicker: requestCatalog,
      onOpenSettings: toggleSettings,
      onToggleCatalogEditor: toggleCatalogEditor,
      onPick(id) {
        if (pendingCatalog === next) promoteCatalog();
        lastSelected = id;
        navigation.picked();
        directory.markSelection(id);
      },
    }, {...saved, selected:''});
    next.api?.setLanguage(preferences.language);
    if (next.api) next.api.onReady(() => {
      const grid = next.api.doc.getElementById('thumbGrid');
      if (grid) grid.dataset.density = preferences.density;
      next.api.layoutCatalog();
    });
  };
  frame.addEventListener('load', mount);
  frame.addEventListener('arthub-viewer-ready', mount);
  frame.src = versionedViewerUrl(route || game.route);
  frameHost.append(frame);
}
function openGame(key, { url = null, push = true, catalogOnly = false, startPortrait = false } = {}) {
  const game = games.get(key);
  if (!game) return;
  if (activeGame === key && !url) {
    navigation.dismiss();
    return;
  }
  remember();
  const crosscoreVisit = key === 'crosscore' && activeGame === key ? visits[key] : null;
  detach();
  const frameGeneration = ++generation;
  activeGame = key;
  const saved = url ? (crosscoreVisit ? { ...crosscoreVisit, selected: '' } : {}) : visits[key] || {};
  const target = startPortrait ? entryPortraitRoute(game) : safeRoute(key, url?.href || saved.path);
  if (!startPortrait && (catalogOnly || (!url && saved.library))) {
    for (const field of ['id', 'model', 'character', 'anim', 'v', 'framing']) target.searchParams.delete(field);
    target.hash = '';
  }
  document.body.classList.add('in-workspace');
  $('home').hidden = true;
  workspace.hidden = false;
  workspace.classList.remove('immersive');
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    try { (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {}); } catch {}
  }
  workspace.classList.add('in-library');
  directory.reset(game, saved);
  const opensStage = ['id', 'model', 'character'].some((name) => target.searchParams.has(name)) ||
    new URLSearchParams(target.hash.slice(1)).has('sel');
  navigation.start(game, !opensStage);
  scrollPending = saved.listScroll || 0;
  updateTitle();
  const next = shareLink(key, { path: target.href, library: false });
  previousRoute = next.href;
  if (push && location.href !== next.href) history.pushState({ game: key }, '', next);
  const node = document.createElement('iframe');
  node.title = game.title + ' 资源库与播放器';
  node.dataset.workspace = 'viewer';
  node.allow = 'autoplay; fullscreen; clipboard-write';
  let localRestored = false;
  const restoreImport = () => {
    if (
      key === 'local-mod' &&
      imported &&
      !localRestored &&
      node.contentWindow.SpineKit?.restoreLocalImport
    ) {
      localRestored = true;
      node.contentWindow.SpineKit.restoreLocalImport(imported);
    }
  };
  const mount = () => {
    if (frameGeneration !== generation || (viewer && viewer.doc === node.contentDocument)) return;
    viewer?.dispose();
    viewer = connectViewer(
      node,
      {
        sidebarCatalog: usesSidebarCatalog(),
        onChange: updateView,
        onRoute: handleRoute,
        onOpenPicker: requestCatalog,
        onOpenSettings: toggleSettings,
        onToggleCatalogEditor: toggleCatalogEditor,
        onPick: (id) => {
          lastSelected = id;
          navigation.picked();
          if (!pendingCatalog) directory.markSelection(id);
        },
      },
      saved
    );
    if (!viewer) return;
    viewer.setLanguage(preferences.language);
    viewer.onReady(applyPrefs);
    restoreImport();
  };
  $('load-retry').hidden = true;
  $('load-retry').onclick = () => openGame(key, { url: target, push: false });
  $('loading').hidden = false;
  $('loading').querySelector('strong').textContent = '正在打开' + game.title + '…';
  node.addEventListener('arthub-local-ready', () => {
    viewer?.schedule();
    restoreImport();
  });
  node.addEventListener('arthub-viewer-ready', mount);
  node.addEventListener('load', mount);
  node.src = versionedViewerUrl(target);
  frameHost.append(node);
  bootTimer = setTimeout(() => {
    if (frameGeneration === generation && !$('loading').hidden) {
      $('loading').querySelector('strong').textContent = '目录仍在加载';
      $('load-retry').hidden = false;
    }
  }, 10000);
}
function home(push = true) {
  remember();
  generation++;
  detach();
  activeGame = null;
  updateTitle();
  workspace.hidden = true;
  $('home').hidden = false;
  document.body.classList.remove('in-workspace');
  navigation.dismiss();
  if (push) history.pushState({}, '', rootUrl);
}
function fromAddress() {
  const current = new URL(location.href),
    key = current.searchParams.get('game');
  if (!games.has(key)) {
    home(false);
    return;
  }
  const target = targetFromAddress(current, key, visits[key]);
  openGame(key, { url: target, push: false });
}
document.addEventListener('click', (e) => {
  if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a');
  if (!a) return;
  if (a.matches('.rail-home')) {
    e.preventDefault();
    home();
    return;
  }
  if (!a.matches('[data-game],[data-open-local]')) return;
  const key = a.dataset.game || 'local-mod';
  const gameEntry = a.matches('.game-card');
  const startPortrait = gameEntry && preferences.gameEntry !== 'browse';
  const entry = { startPortrait, catalogOnly: gameEntry && !startPortrait };
  e.preventDefault();
  if (
    !activeGame &&
    document.startViewTransition &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    const transition = document.startViewTransition(() => openGame(key, entry));
    transition.ready.catch(() => {});
  } else if (a.closest('#game-nav')) browseGame(key);
  else openGame(key, entry);
});
window.addEventListener('pagehide', remember);
window.addEventListener('popstate', fromAddress);
document.addEventListener('keydown', (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === 'k' &&
    viewer?.win.SpineKit?.openSearchPalette
  ) {
    e.preventDefault();
    navigation.dismiss();
    viewer.win.focus();
    viewer.win.SpineKit.openSearchPalette();
    return;
  }
  if (e.key === '/' && activeGame && !e.target.closest('input,textarea,select,dialog')) {
    e.preventDefault();
    if (workspace.classList.contains('in-library') && !workspace.classList.contains('sidebar-catalog'))
      viewer?.focusSearch();
    else requestCatalog(true);
  }
});
applyPrefs();
if (new URL(location.href).searchParams.has('game')) fromAddress();
