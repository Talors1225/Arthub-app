import { connectPlayback } from './workspace-playback.mjs?v=20261125-studio1';
import { connectGrid, resourceId } from './workspace-grid.mjs?v=20261126-gallery2';
import { bindLanguage } from './workspace-language.mjs?v=20261128-picture-crop';

const text = (node) => node?.textContent.trim() || '';
function rawLabel(node) {
  if (!node) return '';
  const label = (node.firstChild?.textContent || node.textContent || '').trim();
  if (node.matches('.library-favorites') || /^[★☆]/.test(label)) return 'favorites';
  return node.dataset.catalogTab || node.id || label;
}
function sortDirection(label) {
  return /^(desc|↓|降序|倒序)/.test(label?.trim()) ? 'desc' : 'asc';
}
const selectedId = (url) =>
  url.searchParams.get('id') ||
  url.searchParams.get('model') ||
  new URLSearchParams(url.hash.slice(1)).get('sel') ||
  '';

function connectViewer(frame, { onChange, onRoute, onPick, onOpenPicker, onOpenSettings, onToggleCatalogEditor, sidebarCatalog }, saved = {}) {
  const win = frame.contentWindow;
  const doc = win.document;
  const grid = doc.getElementById('gridView');
  if (!grid) return null;
  const language = bindLanguage(doc, 'viewer');
  const byId = (id) => doc.getElementById(id);
  const cards = byId('thumbGrid') || byId('modList') || byId('modelList');
  const search = byId('gridSearch') || byId('modSearch');
  const chips = byId('filterChips');
  const local = grid.classList.contains('mod-library');
  const brandNav = document.getElementById('brand-nav');
  const headerSize = new ResizeObserver(() => {
    doc.documentElement.style.setProperty(
      '--context-space',
      Math.ceil(brandNav.getBoundingClientRect().right) + 4 + 'px'
    );
  });
  headerSize.observe(brandNav);
  const workspace = frame.closest('#workspace');
  const frameHost = frame.parentElement;
  function syncNavigation() {
    doc.documentElement.classList.toggle('navigation-open', frameHost.inert);
  }
  const navState = new MutationObserver(syncNavigation);
  navState.observe(frameHost, {attributes: true, attributeFilter: ['inert']});
  syncNavigation();
  // 某些 WebView 在切换页面后会残留 navigation-open，导致工具面板 visibility:hidden。
  // 用户交互/页面恢复时重新按真实 inert 状态同步一次。
  const repairNavigation = () => { try { syncNavigation(); } catch { /* noop */ } };
  window.addEventListener('pageshow', repairNavigation);
  window.addEventListener('focus', repairNavigation);
  document.addEventListener('pointerdown', repairNavigation, true);
  setTimeout(repairNavigation, 300);
  setTimeout(repairNavigation, 1200);
  const sidebar = byId('workspace-tools');
  let sidebarFrame = 0;
  const sidebarSize = new win.ResizeObserver(([entry]) => {
    if (frame.classList.contains('catalog-preload')) return;
    win.cancelAnimationFrame(sidebarFrame);
    sidebarFrame = win.requestAnimationFrame(() => {
      workspace.classList.toggle('tools-expanded', entry.contentRect.width > 0);
    });
  });
  if (sidebar) sidebarSize.observe(sidebar);
  const catalog = connectGrid(win, grid, cards);
  const playback = connectPlayback(win);
  let libraryWasOpen = grid.classList.contains('open');
  let restoringLibrary = saved.library && !!saved.anchor && !selectedId(new URL(win.location.href));
  const abort = new AbortController();
  const options = { signal: abort.signal };
  const usesDirectory = () => doc.documentElement.classList.contains('directory-catalog');
  function setSidebarCatalog(enabled) {
    const next = enabled && !local;
    if (usesDirectory() === next) return;
    doc.documentElement.classList.toggle('directory-catalog', next);
    schedule();
  }
  let scheduled = 0,
    changed = true,
    restored = false,
    picked = '',
    routeAtPick = '';
  let restoreRequest = null;

  function filters() {
    const localFilters = byId('packTypeFilter');
    if (localFilters && !localFilters.hidden) return [...localFilters.querySelectorAll('button[data-type-filter]:not([hidden])')];
    return [...(chips?.querySelectorAll('button.filter-chip, a.filter-chip') || [])].filter(
      (el) => !el.hidden
    );
  }
  function sorts() {
    const localSort = byId('packSort');
    if (localSort) return [localSort];
    return [...(chips?.querySelectorAll('select') || [])].filter((el) => !el.hidden);
  }
  function pageInfo() {
    return win.SpineKit?.catalogPage;
  }
  function setInput(node, value, event) {
    if (!node) return;
    node.value = value;
    node.dispatchEvent(new win.Event(event, { bubbles: true }));
  }
  function cardData(node, i) {
    const link = node.querySelector('.fated-card-link');
    const id = resourceId(node) || String(i);
    const image = node.querySelector('.ph img,img');
    const favorite = node.querySelector('.tstar,[data-favorite]');
    return {
      node,
      id,
      group: !!node.dataset.role,
      title:
        node.dataset.displayName ||
        text(node.querySelector('.tn,.mod-name,strong')) ||
        node.getAttribute('aria-label') ||
        text(node).split('\n')[0],
      sub:
        text(node.querySelector('.resource-detail')) ||
        [text(node.querySelector('.tt,.mod-type,.mod-model > span')), id]
          .filter(Boolean)
          .join(' · '),
      image: image?.currentSrc || image?.src || '',
      favorite,
      starred: !!favorite?.matches('.on,[aria-pressed="true"]'),
      link,
    };
  }
  function rows() {
    return cards ? [...cards.querySelectorAll('.thumb-card,.mod-model')].map(cardData) : [];
  }
  function markPicked(row) {
    if (row.group) return;
    picked = row.id;
    routeAtPick = win.location.href;
    onPick(row.id);
    schedule(false);
  }
  function choose(row) {
    if (!row.node.isConnected) return;
    (row.link || row.node).click();
  }
  function snapshot() {
    const url = new URL(win.location.href);
    const direction = chips?.querySelector('.sort-dir-toggle');
    const nativeSelected = win.SpineKit?.workspaceSelection || selectedId(url);
    if (nativeSelected && (nativeSelected === picked || win.location.href !== routeAtPick))
      picked = '';
    return {
      path: url.pathname + url.search + url.hash,
      library: grid.classList.contains('open'),
      search: search?.value || '',
      category: rawLabel(
        filters().find((b) => b.classList.contains('on') && !b.dataset.crosscoreMode)
      ),
      sorts: sorts().map((s) => s.value),
      direction: direction ? sortDirection(text(direction)) : null,
      role: byId('characterSelect')?.value || '',
      page: pageInfo()?.current || 1,
      anchor: pageInfo()?.anchor,
      gridScroll: grid.scrollTop,
      selected:
        picked ||
        nativeSelected ||
        (local ? cards?.querySelector('.active')?.dataset.model : '') ||
        (grid.classList.contains('open') ? saved.selected : ''),
    };
  }
  function restore() {
    if (restored) return;
    const hasResources = !!cards?.querySelector('.thumb-card,.mod-model') ||
      (pageInfo() && filters().some((button) => Number(text(button.querySelector('.n'))) > 0));
    // An initial loading/empty placeholder cannot restore a previously populated page.
    const catalogReady = hasResources || (!saved.anchor && cards?.children.length);
    if (local ? !win.SpineKit?.restoreLocalImport : !catalogReady) return;
    restored = true;
    const category = filters().find(
      (b) => !b.dataset.crosscoreMode && rawLabel(b) === saved.category
    );
    if (category && !category.matches('.on,a')) category.click();
    if (saved.role && byId('characterSelect')?.value !== saved.role)
      setInput(byId('characterSelect'), saved.role, 'change');
    sorts().forEach((s, i) => {
      const value = saved.sorts?.[i];
      if (value !== undefined && s.value !== value && [...s.options].some((o) => o.value === value))
        setInput(s, value, 'change');
    });
    const direction = chips?.querySelector('.sort-dir-toggle');
    if (
      direction &&
      saved.direction &&
      sortDirection(text(direction)) !== sortDirection(saved.direction)
    )
      direction.click();
    if (typeof saved.search === 'string' && search && search.value !== saved.search)
      setInput(search, saved.search, 'input');
    if (!catalog?.restore(saved.anchor) && saved.page > 1) pageInfo()?.jump(saved.page);
    if (saved.gridScroll)
      win.requestAnimationFrame(() => {
        grid.scrollTop = saved.gridScroll;
      });
    if (restoreRequest) {
      const callback = restoreRequest;
      restoreRequest = null;
      callback();
    }
  }
  function schedule(listChanged = true) {
    changed ||= listChanged;
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      restore();
      const dirty = changed;
      changed = false;
      const state = snapshot();
      const selected = state.selected || (state.library ? saved.selected : '');
      catalog?.select(selected);
      const reopened = state.library && !libraryWasOpen;
      libraryWasOpen = state.library;
      if (reopened && selected && !restoringLibrary) catalog?.restore(selected);
      if (state.library && restored) restoringLibrary = false;
      if (dirty || reopened) catalog?.decorate();
      onChange(api, dirty || reopened);
    });
  }
  const observer = new MutationObserver((records) =>
    schedule(
      records.some(
        (r) =>
          r.target !== doc.body &&
          r.target !== grid &&
          r.target !== byId('status') &&
          r.target !== byId('playbar')
      )
    )
  );
  observer.observe(grid, { attributes: true, attributeFilter: ['class'] });
  observer.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
  if (cards) observer.observe(cards, { childList: true, attributes: true, attributeFilter: ['data-density'] });
  for (const node of [chips])
    if (node)
      observer.observe(node, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'aria-current', 'class'],
      });
  win.addEventListener('arthub-viewer-navigation', () => schedule(local && !document.getElementById('resources')?.hidden), options);
  win.addEventListener('arthub-open-directory', event => {
    if (usesDirectory()) {
      event.preventDefault();
      onOpenPicker();
    }
  }, options);
  win.addEventListener('arthub-catalog-page', () => schedule(), options);
  win.addEventListener('arthub-resource-selected', () => schedule(false), options);
  win.addEventListener('arthub-resource-route', (event) => {
    const url = new URL(event.detail, win.location.href);
    if (url.origin === win.location.origin && onRoute(url)) event.preventDefault();
  }, options);
  win.addEventListener('arthub-settings-request', (event) => onOpenSettings(event.detail), options);
  win.addEventListener('arthub-catalog-edit-request', (event) => onToggleCatalogEditor(event.detail), options);
  const status = byId('status');
  if (status) observer.observe(status, { childList: true });
  function catalogInput(event) {
    if (event.target === search || event.target.closest('#filterChips,#characterSelect'))
      schedule();
  }
  doc.addEventListener(
    'keydown',
    (event) => {
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        event.target.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (grid.classList.contains('open') && !usesDirectory()) api.focusSearch();
      else onOpenPicker(true);
    },
    { ...options, capture: true }
  );
  doc.addEventListener('input', catalogInput, options);
  doc.addEventListener('change', catalogInput, options);
  doc.addEventListener(
    'click',
    (event) => {
      const target = event.target.closest?.('a,button,.thumb-card,.mod-model');
      if (
        !target ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.button !== 0
      )
        return;
      const anchor = target.closest('a[href]');
      if (anchor && anchor.target !== '_blank' && !anchor.hasAttribute('download')) {
        const dest = new URL(anchor.href);
        if (
          dest.origin === win.location.origin &&
          (dest.pathname !== win.location.pathname ||
            (anchor.matches('.kpal-item') && anchor.getAttribute('href') !== '#')) &&
          onRoute(dest)
        ) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      const card = target.closest('.thumb-card,.mod-model');
      if (card && !target.closest('.tstar,[data-favorite]')) markPicked(cardData(card, 0));
      if (target.closest('#gridClose')) {
        picked = '';
        schedule(false);
      }
    },
    { ...options, capture: true }
  );
  win.addEventListener(
    'popstate',
    () => {
      picked = '';
      schedule();
    },
    options
  );
  win.addEventListener('hashchange', () => schedule(false), options);
  const api = {
    frame,
    win,
    doc,
    grid,
    setLanguage: language.set,
    setSidebarCatalog,
    local,
    snapshot,
    rows,
    filters,
    sorts,
    pageInfo,
    choose,
    openItem(id) {
      const wanted = String(id);
      const findCard = () =>
        [...(cards?.querySelectorAll('.thumb-card,.mod-model') || [])].find(
          (node) => resourceId(node) === wanted
        );
      const clickCard = (card) => {
        if (!card?.isConnected) return false;
        (card.querySelector('.fated-card-link') || card).click();
        return true;
      };
      if (clickCard(findCard())) return true;
      if (!pageInfo()?.reveal?.(wanted)) return false;
      let tries = 0;
      const attempt = () => {
        if (clickCard(findCard()) || ++tries >= 6) return;
        win.requestAnimationFrame(attempt);
      };
      win.requestAnimationFrame(attempt);
      return true;
    },
    starredIds() {
      const ids = new Set();
      for (const r of rows()) if (r.starred) ids.add(String(r.id));
      const p = String(win.location?.pathname || '');
      const crosscore = p.includes('/crosscore/') || p.includes('/crosscore-interaction/');
      const storeKey = p.includes('/nikki/')
        ? 'nikki:stars'
        : p.includes('/bd2/fated/')
          ? ''
          : p.includes('/bd2/')
            ? 'bd2:stars'
            : crosscore
              ? 'crosscore:stars'
              : p.includes('/majsoul/')
                ? 'majsoul:stars'
                : '';
      if (storeKey) {
        try {
          const arr = JSON.parse(win.localStorage.getItem(storeKey) || '[]');
          if (Array.isArray(arr)) for (const id of arr) ids.add(String(id));
        } catch {}
      }
      const favPrefix = p.includes('/azurlane-interaction/')
        ? 'azurlane:'
        : p.includes('/riichicity/')
          ? 'riichicity:'
          : p.includes('/crosscore-interaction/')
            ? 'crosscore-interaction:'
            : p.includes('/bd2/fated/')
              ? 'fated:'
              : '';
      if (favPrefix && win.SpineKit?.favs?.list) {
        try {
          for (const entry of win.SpineKit.favs.list()) {
            const k = String(entry?.k || '');
            if (k.startsWith(favPrefix)) ids.add(k.slice(favPrefix.length));
          }
        } catch {}
      }
      return ids;
    },
    toggleItemFavorite(id) {
      const wanted = String(id);
      const findStar = () => {
        const card = [...(cards?.querySelectorAll('.thumb-card,.mod-model') || [])].find(
          (node) => resourceId(node) === wanted
        );
        return card?.querySelector('.tstar,[data-favorite]') || null;
      };
      const clickStar = (star) => {
        if (!star?.isConnected) return false;
        star.click();
        schedule(true);
        return true;
      };
      if (clickStar(findStar())) return true;
      if (!pageInfo()?.reveal?.(wanted)) return false;
      let tries = 0;
      const attempt = () => {
        if (clickStar(findStar()) || ++tries >= 6) return;
        win.requestAnimationFrame(attempt);
      };
      win.requestAnimationFrame(attempt);
      return true;
    },
    schedule,
    get ready() {
      return restored;
    },
    get query() {
      return search?.value || '';
    },
    get summary() {
      return text(byId('gridSub') || byId('catalogSummary') || grid.querySelector('.grid-sub'));
    },
    get immersive() {
      return doc.body.matches('.immersive,.viewer-immersive');
    },
    layoutCatalog() {
      catalog?.layout();
    },
    canStep(direction, selected) {
      if (!win.SpineKit?.navigation.canStep?.(direction)) return false;
      const catalog = pageInfo();
      if (!catalog || local) return true;
      return !!catalog.neighbor(selected, direction);
    },
    stepResource(direction) {
      picked = '';
      win.SpineKit?.navigation.step?.(direction);
      schedule(false);
    },
    currentResource(selected) {
      const row = selected ? rows().find((r) => r.id === selected) : null;
      const item = !row && selected ? pageInfo()?.items?.find((x) => String(x?.id) === String(selected)) : null;
      const itemTitle = item ? String(item.displayName || item.name || item.title || '').trim() : '';
      const rawStatus = text(byId('status'));
      const cleanStatus =
        rawStatus && !/^(请先|正在|加载|点击|选择|错误|失败)/.test(rawStatus)
          ? rawStatus.split(/\s+·\s+(?:\d+\s*动画|\d+\s*骨骼|\d+\s*层|技能合播)/)[0].trim()
          : '';
      const navigation = win.SpineKit?.navigation;
      return {
        title: row?.title || itemTitle || cleanStatus || '',
        canFavorite: !!navigation?.canFavorite?.(),
        starred: !!navigation?.isFavorite?.(),
      };
    },
    toggleFavorite() {
      win.SpineKit?.navigation.toggleFavorite?.();
      schedule(false);
    },
    focusSearch() {
      if (!search?.getClientRects().length) doc.querySelector('.kit-grid-search button')?.click();
      search?.focus();
    },
    setQuery(value) {
      setInput(search, value, 'input');
    },
    setSort(node, value) {
      setInput(node, value, 'change');
    },
    showGrid() {
      if (!grid.classList.contains('open')) win.SpineKit?.navigation.openLibrary?.();
    },
    onReady(fn) {
      if (restored) fn();
      else restoreRequest = fn;
    },
    dispose() {
      language.dispose();
      headerSize.disconnect();
      sidebarSize.disconnect();
      win.cancelAnimationFrame(sidebarFrame);
      navState.disconnect();
      if (!frame.classList.contains('catalog-preload')) workspace.classList.remove('tools-expanded');
      playback?.dispose();
      catalog?.dispose();
      observer.disconnect();
      abort.abort();
      cancelAnimationFrame(scheduled);
    },
  };
  if (!local && !cards?.children.length && !grid.classList.contains('open'))
    setInput(search, search?.value || '', 'input');
  setSidebarCatalog(sidebarCatalog);
  schedule();
  return api;
}
// File readers created in a discarded iframe can stop resolving. Clone the
// handles into the persistent page and retain folder paths supplied by drag/drop.
function retainLocalImport(session) {
  if (!session) return null;
  const files = Array.from(session.files, (original) => {
    const file = structuredClone(original);
    const path = original.relativePath || original.webkitRelativePath;
    if (path) Object.defineProperty(file, 'relativePath', { value: path });
    return file;
  });
  return { files, model: session.model, library: session.library };
}
export { connectViewer, retainLocalImport };
