/* Personal metadata stays in this installation. A model's original pack + id
   survive renames, merged folders and moves between libraries. */
(() => {
  'use strict';
  const INDEX = 'arthub.offline.history.v1';
  const HOME = 'arthub.offline.historyTab.v1';
  const MAX_RECENT = 36;
  const $ = id => document.getElementById(id);
  const key = (source, model) => JSON.stringify([String(source), String(model)]);
  const byDate = (a,b) => (b.viewed || 0) - (a.viewed || 0);
  function read(store, name, fallback) {
    try { return JSON.parse(window[store].getItem(name)) ?? fallback; } catch { return fallback; }
  }
  function save(store, name, data) {
    try { window[store].setItem(name, JSON.stringify(data)); return true; }
    catch { return false; }
  }
  function records() {
    const list = read('localStorage', INDEX, []);
    return new Map((Array.isArray(list) ? list : []).filter(x => x?.source && x.model)
      .map(x => [key(x.source, x.model), x]));
  }
  function update(row, changes) {
    const map = records();
    const id = key(row.source, row.model);
    map.set(id, {...map.get(id), ...row, ...changes});
    const sorted = [...map.values()].sort(byDate);
    let recent = 0;
    for (const entry of sorted) {
      if (entry.viewed && ++recent > MAX_RECENT) entry.viewed = 0;
    }
    return save('localStorage', INDEX, sorted.filter(entry => entry.viewed || entry.starred));
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function setStar(button, active, title) {
    const action = active ? '取消收藏' : '收藏';
    button.title = action + ' · ' + title;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(active));
  }
  function star(active, title, toggle) {
    const button = el('button', 'ah-history-star');
    button.type = 'button';
    button.dataset.favorite = '';
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.7 15 9l7 1-5 4.8 1.2 7-6.2-3.4-6.2 3.4 1.2-7L2 10l7-1z"/></svg>';
    setStar(button, active, title);
    button.onclick = e => { e.stopPropagation(); toggle(button); };
    return button;
  }

  function catalog(state, {modelLabel, renderGrid, syncPackTypeFilterBar, flashTouchHint, navigation}) {
    const grid = $('gridView');
    const viewKey = 'arthub.offline.catalog.v1.' + state.packId;
    const saved = read('sessionStorage', viewKey, {});
    const sort = $('packSort'), search = $('modSearch');
    if ([...sort.options].some(o => o.value === saved.sort)) sort.value = state.sort = saved.sort;
    if (['all','spine','live2d','voice','favorite'].includes(saved.filter)) state.typeFilter = saved.filter;
    if (Number.isSafeInteger(saved.page)) state.page = Math.max(0, saved.page);
    if (typeof saved.keyword === 'string' && saved.keyword) {
      search.value = state.keyword = saved.keyword;
      search.closest('.pv-search-wrap')?.classList.add('has-query');
      search.closest('.pack-head-right')?.classList.add('search-open');
      $('btnSearchToggle')?.setAttribute('aria-expanded', 'true');
    }
    let restoreY = Number(saved.scroll) || 0;
    function leave() {
      if (!grid.classList.contains('open')) return;
      restoreY = grid.scrollTop;
      save('sessionStorage', viewKey, {keyword: search.value, filter: state.typeFilter,
        sort: state.sort, page: state.page, scroll: restoreY});
    }
    window.addEventListener('pagehide', leave);

    const id = item => key(item.__packId || state.packId, item.__sourceModelId || item.id);
    const record = item => ({
      source: String(item.__packId || state.packId), model: String(item.__sourceModelId || item.id),
      name: String(modelLabel(item)), type: item.type, preview: !!item.packTitle, thumb: !!item.hasThumb
    });
    let index = records();
    const starred = item => !!item && !!index.get(id(item))?.starred;
    function toggle(item, button) {
      if (!item) return;
      const next = !starred(item);
      if (!update(record(item), {starred: next ? Date.now() : 0})) {
        flashTouchHint('无法保存收藏，请检查设备存储空间');
        return;
      }
      index = records();
      if (state.typeFilter === 'favorite') renderGrid();
      else {
        syncPackTypeFilterBar();
        if (button) setStar(button, next, modelLabel(item));
      }
      if (!button) flashTouchHint(next ? '已收藏' : '已取消收藏');
      navigation.changed?.();
    }
    // Reuse the viewer's S shortcut and workspace star instead of binding the key twice.
    Object.assign(navigation, {
      canFavorite: () => !!state.current,
      isFavorite: () => starred(state.current),
      toggleFavorite: () => toggle(state.current)
    });

    function rendered(slice) {
      const cards = $('modList').querySelectorAll('.pack-card');
      if (!state.catalogEdit) cards.forEach((card, i) => {
        const item = slice[i];
        const row = index.get(id(item));
        if (row && row.name !== modelLabel(item)) {
          row.name = modelLabel(item);
          update(record(item), {});
        }
        const button = star(starred(item), modelLabel(item), btn => toggle(item, btn));
        button.classList.add('pack-card-tool');
        card.append(button);
      });
      if (restoreY !== null && grid.classList.contains('open')) {
        grid.scrollTop = restoreY;
        restoreY = null;
      }
    }
    return {starred, rendered, leave, viewed: item => update(record(item), {viewed: Date.now()})};
  }

  // Resolve current ownership at display time. A hidden item has no shortcut
  // unless another library references it, and missing libraries are skipped.
  function shortcuts(libraries) {
    const byId = new Map(libraries.map(lib => [String(lib.id), lib]));
    const layouts = read('localStorage', 'arthub.catalogLayout.v1', {});
    const moved = new Map();
    for (const [pack, layout] of Object.entries(layouts)) {
      if (!byId.has(pack) || !Array.isArray(layout?.moved)) continue;
      for (const ref of layout.moved) {
        if (ref?.refId) moved.set(key(ref.sourcePackId, ref.sourceModelId), {pack, id: ref.refId});
      }
    }
    const entries = [];
    for (const [ref, row] of records()) {
      let pack = window.ArtHubLibraries.owner(row.source);
      let id = window.ArtHubLibraries.key(pack, row.source, row.model);
      if (!byId.has(pack) || layouts[pack]?.hidden?.includes(id)) {
        const dest = moved.get(ref);
        if (!dest) continue;
        ({pack,id} = dest);
      }
      entries.push({row, pack, id, library: byId.get(pack).name});
    }
    return entries;
  }
  function launch(entry) {
    const query = new URLSearchParams({game: 'pack-viewer', pack: entry.pack, id: entry.id});
    location.assign('./?' + query);
  }

  // Only request thumbnails for visible history rows. Never persist blob URLs,
  // external URLs, original folders or image data in the history.
  const catalogs = new Map();
  async function thumbnail(row) {
    if (row.preview) {
      const source = await window.ArtHubLibraries.readPreview(row.source);
      if (source?.cover) return source.cover;
    }
    if (!row.thumb) return '';
    if (!catalogs.has(row.source)) {
      const endpoint = '/__packs/' + encodeURIComponent(row.source) + '/catalog';
      catalogs.set(row.source, fetch(endpoint).then(r => r.json()).then(data =>
        new Map((data.models || data.items || data).map(it => [String(it.id), it.thumbUrl]))
      ).catch(() => new Map()));
    }
    return (await catalogs.get(row.source)).get(row.model) || '';
  }
  let observer;
  function cover(row) {
    const holder = el('span', 'ah-history-preview', row.type === 'live2d' ? 'Live2D' : 'Spine');
    holder.setAttribute('aria-hidden', 'true');
    holder.load = async () => {
      const url = await thumbnail(row);
      if (!holder.isConnected || !/^(blob:|\/__packs\/)/.test(url)) return;
      const img = new Image();
      img.alt = '';
      img.onload = () => holder.replaceChildren(img);
      img.src = url;
    };
    observer.observe(holder);
    return holder;
  }

  function home(section, libraries, editing) {
    const grid = $('offline-lib-grid');
    let bar = $('ah-history-nav'), list = $('ah-history-list');
    if (!bar) {
      bar = el('nav', 'ah-history-nav');
      bar.id = 'ah-history-nav';
      bar.setAttribute('aria-label', '浏览资源');
      list = el('div', 'ah-history-list');
      list.id = 'ah-history-list';
      grid.before(bar, list);
      observer = new IntersectionObserver(entries => {
        for (const {target, isIntersecting} of entries) if (isIntersecting) {
          observer.unobserve(target);
          void target.load().catch(() => {});
        }
      }, {rootMargin: '100px'});
    }
    const search = section.querySelector('.ah-library-search');
    const count = $('offline-lib-count');
    const originalSearch = search.oninput;
    let homeTab = read('sessionStorage', HOME, 'all');
    if (!['all','recent','favorite'].includes(homeTab)) homeTab = 'all';

    function draw() {
      observer.disconnect();
      list.replaceChildren();
      bar.replaceChildren();
      const active = !editing && libraries.length > 0;
      section.classList.toggle('ah-show-models', active && homeTab !== 'all');
      bar.hidden = !active;
      list.hidden = !active || homeTab === 'all';
      if (!active) return;
      const items = shortcuts(libraries);
      const recent = items.filter(item => item.row.viewed).sort((a,b) => byDate(a.row,b.row));
      const favorites = items.filter(item => item.row.starred).sort((a,b) => b.row.starred - a.row.starred);
      for (const [tab,label] of [['all','全部'],['favorite','收藏'],['recent','最近']]) {
        const btn = el('button', 'ah-history-tab', label);
        btn.type = 'button';
        btn.dataset.tab = tab;
        btn.setAttribute('aria-pressed', String(homeTab === tab));
        btn.onclick = () => {
          if (homeTab === tab) return;
          if (tab === 'all') search.value = libraryQuery;
          else if (homeTab === 'all') { libraryQuery = search.value; search.value = ''; }
          homeTab = tab;
          search.closest('.ah-library-tools').setSearchOpen(!!search.value);
          save('sessionStorage', HOME, tab);
          draw();
          bar.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        };
        bar.append(btn);
      }
      if (recent.length) {
        const resume = el('button', 'ah-history-resume');
        resume.type = 'button';
        resume.title = '继续上次预览 · ' + recent[0].row.name;
        resume.setAttribute('aria-label', resume.title);
        resume.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.4v11.2L13 8z"/></svg>继续上次';
        resume.append(el('span', '', recent[0].row.name));
        resume.onclick = () => launch(recent[0]);
        bar.append(resume);
      }
      const label = homeTab === 'all' ? '搜索资源库' : '搜索角色或资源库';
      search.placeholder = homeTab === 'all' ? label : '搜索角色';
      search.setAttribute('aria-label', label);
      search.title = label + ' (Ctrl+F)';
      if (homeTab === 'all') { originalSearch(); return; }
      const results = homeTab === 'favorite' ? favorites : recent;
      const term = search.value.trim().toLowerCase();
      const matches = results.filter(entry => (entry.row.name + ' ' + entry.library).toLowerCase().includes(term));
      count.textContent = matches.length + (term ? ' 个匹配' : ' 个角色');
      if (!matches.length) {
        const empty = el('div', 'ah-no-results');
        empty.append(el('strong', '', term ? '没有匹配的角色' :
          homeTab === 'favorite' ? '点击角色名称旁的星标即可收藏' : '预览过的角色会显示在这里'));
        const back = el('button', '', term ? '清空搜索' : '查看全部资源库');
        back.onclick = () => {
          if (term) { search.value = ''; draw(); search.focus(); }
          else bar.querySelector('[data-tab=all]').click();
        };
        empty.append(back);
        list.append(empty);
      }
      for (const entry of matches) {
        const {row, library} = entry;
        const card = el('article', 'ah-history-card');
        const open = el('button', 'ah-history-open');
        open.type = 'button';
        open.title = row.name + ' · ' + library;
        open.append(cover(row), el('strong','',row.name), el('small','',library));
        open.onclick = () => launch(entry);
        const toggle = star(!!row.starred, row.name, button => {
          if (!update(row, {starred: row.starred ? 0 : Date.now()})) {
            button.title = '无法保存收藏，请检查设备存储空间';
            return;
          }
          draw();
        });
        card.append(open,toggle);
        list.append(card);
      }
    }

    let libraryQuery = search.value;
    if (!editing && libraries.length) {
      if (homeTab !== 'all') search.value = '';
      search.closest('.ah-library-tools').setSearchOpen(!!search.value);
      search.oninput = () => homeTab === 'all' ? originalSearch() : draw();
    }
    draw();
  }
  window.ArtHubHistory = {home, catalog};
})();

