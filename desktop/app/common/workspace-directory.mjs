import { chipLabel, createFilters } from './workspace-filters.mjs?v=20261125-studio1';
import { createPager } from './workspace-pager.mjs?v=20261125-studio1';
import { byId as $ } from './workspace-controls.mjs?v=20261127-studio-nav1';

function resolveThumbRel(rel) {
  const s = String(rel || '');
  if (/^https?:\/\//i.test(s)) return s;
  return new URL('../thumbs/' + s, import.meta.url).href;
}

let thumbIndexPromise = null;
let thumbIndexMap = null;
function loadThumbIndex() {
  // Offline libraries already resolve their own covers and thumbnails.
  if (window.ArtHubLibraries) return Promise.resolve(null);
  if (thumbIndexMap) return Promise.resolve(thumbIndexMap);
  if (!thumbIndexPromise) {
    thumbIndexPromise = fetch(new URL('../thumbs/index.json?v=20261203-bd2-thumbs2', import.meta.url))
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const items = data?.items || {};
        const byFull = new Map();
        const byPrefixId = new Map();
        const byBare = new Map();
        for (const [key, rel] of Object.entries(items)) {
          const url = resolveThumbRel(rel);
          byFull.set(key, url);
          const parts = key.split(':');
          if (parts.length >= 2) {
            const pKey = parts[0] + ':' + parts[1];
            if (!byPrefixId.has(pKey)) byPrefixId.set(pKey, url);
            if (!byBare.has(parts[1])) byBare.set(parts[1], url);
          }
        }
        thumbIndexMap = { byFull, byPrefixId, byBare };
        return thumbIndexMap;
      })
      .catch(() => null);
  }
  return thumbIndexPromise;
}

function gamePrefixes(pathname) {
  const p = String(pathname || '');
  if (p.includes('/bd2/fated/')) return ['fated', 'bd2'];
  if (p.includes('/bd2/')) return ['bd2'];
  if (p.includes('/nikki/')) return ['nikki'];
  if (p.includes('/azurlane-interaction/')) return ['azurlane'];
  if (p.includes('/crosscore-interaction/')) return ['crosscore-interaction', 'crosscore'];
  if (p.includes('/crosscore/')) return ['crosscore'];
  if (p.includes('/riichicity/')) return ['riichicity'];
  if (p.includes('/majsoul/')) return ['majsoul'];
  return [];
}

export function extractCharacterName(item) {
  const direct = String(
    item?.characterName || item?.roleName || item?.character || ''
  ).trim();
  if (direct) return direct;
  const raw = String(
    item?.displayName || item?.name || item?.label || item?.title || ''
  ).trim();
  if (raw) {
    const dotIdx = raw.search(/\s*·\s*/);
    if (dotIdx > 0) {
      const head = raw
        .slice(0, dotIdx)
        .replace(/\s*[([（【].*$/, '')
        .trim();
      if (head && !/^(?:Chapter\d|EventScene|cg_|mvg)/i.test(head)) return head;
    }
  }
  return '剧情 / 场景';
}

export function extractItemLabel(item, charName) {
  const skin = String(item?.skinName || item?.costumeName || '').trim();
  if (skin && skin !== charName) return skin;
  const raw = String(
    item?.displayName || item?.name || item?.label || item?.title || item?.id || ''
  ).trim();
  if (charName && charName !== '剧情 / 场景') {
    const escaped = charName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stripped = raw.replace(new RegExp('^' + escaped + '\\s*·\\s*'), '').trim();
    if (stripped) return stripped;
  }
  return raw || String(item?.id || '');
}

export function createDirectory({ onRoute }) {
  const list = $('resource-list');
  const pager = $('list-pager');
  const options = $('list-options');
  const toggle = $('filters-toggle');
  const search = $('resource-search');
  const sort = $('list-sort');
  const sortToggle = $('sort-toggle');

  let viewer = null;
  let rows = [];
  let renderedCount = 0;
  let lastListKey = '';
  let currentSelectedId = '';
  let lastScroll = 0;
  let charListScroll = 0;
  let restoreAnchor;
  let characterMode = false;
  let selectedCharacter = null;
  let characterQuery = '';
  let charBarEl = null;
  let charCountCacheRef = null;
  let charCountCacheLen = -1;
  let charCountCacheValue = 0;
  let pagerRaf = 0;
  let pendingJumpPage = 0;
  let pendingJumpTimer = 0;
  const SCROLL_BATCH = 72;
  const FOLD_EAGER_COUNT = 24;

  function countCharacters(api) {
    const allItems = api?.pageInfo?.()?.items;
    if (!Array.isArray(allItems) || !allItems.length) return 0;
    if (allItems === charCountCacheRef && allItems.length === charCountCacheLen) {
      return charCountCacheValue;
    }
    const names = new Set();
    for (const item of allItems) {
      if (item.available === false || item.auxiliary) continue;
      names.add(extractCharacterName(item));
    }
    charCountCacheRef = allItems;
    charCountCacheLen = allItems.length;
    charCountCacheValue = names.size;
    return names.size;
  }

  // Eagerly load thumbnail manifest so continuous scroll rows resolve all thumbnails immediately.
  loadThumbIndex().then(() => {
    if (!viewer) return;
    if (characterMode) paintCharacters(viewer);
    else {
      lastListKey = '';
      paintRows(viewer);
    }
  });

  function toggleSort(open) {
    if (open && options.hidden) toggleOptions(true);
    sort.hidden = !open;
    sortToggle.setAttribute('aria-expanded', String(open));
  }
  function toggleOptions(open) {
    options.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) toggleSort(false);
  }
  function setCharacterMode(enabled) {
    const next = !!enabled && !viewer?.local;
    if (characterMode === next) return;
    characterMode = next;
    selectedCharacter = null;
    characterQuery = '';
    charListScroll = 0;
    if (characterMode) toggleOptions(false);
    if (toggle) toggle.dataset.modeActive = characterMode ? 'characters' : '';
    list.dataset.browse = characterMode ? 'characters' : 'items';
    if (pager) pager.hidden = characterMode;
    syncCharBar();
    if (characterMode) {
      list.style.removeProperty('--directory-columns');
      list.style.removeProperty('--directory-tile-height');
      list.style.removeProperty('--directory-row-gap');
      loadThumbIndex().then(() => {
        if (characterMode && viewer) paintCharacters(viewer);
      });
      if (viewer) paintCharacters(viewer);
    } else if (viewer) {
      rows = [];
      renderedCount = 0;
      lastListKey = '';
      paintRows(viewer);
      fitLayout();
      updatePager();
    }
    if (viewer) {
      filters.update(viewer, {
        characterMode,
        canBrowseCharacters: !viewer.local,
        characterCount: countCharacters(viewer),
      });
    }
  }
  function syncCharBar() {
    if (!characterMode) {
      charBarEl?.remove();
      charBarEl = null;
      return;
    }
    if (!charBarEl) {
      charBarEl = document.createElement('div');
      charBarEl.className = 'char-browse-bar';
      list.before(charBarEl);
    }
    charBarEl.replaceChildren();
    if (selectedCharacter) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'char-back-btn';
      back.textContent = '← 角色';
      back.title = '返回全部角色列表';
      back.onclick = () => {
        selectedCharacter = null;
        syncCharBar();
        if (viewer) paintCharacters(viewer);
        list.scrollTop = charListScroll;
      };
      const name = document.createElement('strong');
      name.className = 'char-bar-title';
      name.textContent = selectedCharacter;
      name.title = selectedCharacter;
      const badge = document.createElement('span');
      badge.className = 'char-bar-count';
      badge.dataset.charBarCount = '';
      charBarEl.append(back, name, badge);
    } else {
      const input = document.createElement('input');
      input.type = 'search';
      input.className = 'char-search-input';
      input.placeholder = '搜索角色名…';
      input.setAttribute('aria-label', '搜索角色');
      input.value = characterQuery;
      input.oninput = () => {
        characterQuery = input.value;
        if (viewer) paintCharacters(viewer);
      };
      const badge = document.createElement('span');
      badge.className = 'char-bar-count';
      badge.dataset.charBarCount = '';
      charBarEl.append(input, badge);
    }
  }
  function setView(mode) {
    const value = mode === 'tiles' ? 'tiles' : 'list';
    if (list.dataset.view === value) return;
    restoreAnchor ??= viewer?.pageInfo()?.anchor;
    list.dataset.view = value;
    if (value !== 'tiles') {
      list.style.removeProperty('--directory-columns');
      list.style.removeProperty('--directory-tile-height');
      list.style.removeProperty('--directory-tile-align');
      list.style.removeProperty('--directory-row-gap');
    }
    if (viewer && !characterMode) {
      lastListKey = '';
      paintRows(viewer);
      fitLayout();
    }
  }
  toggle.onclick = () => toggleOptions(toggle.getAttribute('aria-expanded') !== 'true');
  sortToggle.onclick = () => toggleSort(sort.hidden);

  const filters = createFilters($('list-filters'), sort, {
    onRoute,
    onCategory() {
      toggleOptions(false);
      lastScroll = list.scrollTop = 0;
      renderedCount = 0;
      lastListKey = '';
      pendingJumpPage = 0;
      clearTimeout(pendingJumpTimer);
      if (characterMode) {
        setCharacterMode(false);
      }
    },
    onCharacterMode() {
      toggleOptions(false);
      setCharacterMode(true);
    },
  });
  function ensureRenderedUpTo(targetCount) {
    if (characterMode || renderedCount >= rows.length) return;
    const end = Math.min(rows.length, Math.max(renderedCount, targetCount));
    if (end <= renderedCount) return;
    const fragment = document.createDocumentFragment();
    for (let i = renderedCount; i < end; i++) {
      fragment.append(buildRowNode(rows[i], i));
    }
    renderedCount = end;
    list.append(fragment);
    if (currentSelectedId) markSelection(currentSelectedId, false);
  }
  function appendMoreIfNeeded() {
    if (characterMode || renderedCount >= rows.length || !list.clientHeight) return;
    if (list.scrollTop + list.clientHeight < list.scrollHeight - 480) return;
    ensureRenderedUpTo(renderedCount + SCROLL_BATCH);
  }
  function computeScrollMetrics() {
    const style = getComputedStyle(list);
    const padTop = parseFloat(style.paddingTop) || 0;
    const padBottom = parseFloat(style.paddingBottom) || 0;
    const innerH = Math.max(60, (list.clientHeight || 600) - padTop - padBottom);
    const isTiles = list.dataset.view === 'tiles';
    const columns = isTiles ? Math.max(2, parseInt(list.style.getPropertyValue('--directory-columns'), 10) || 2) : 1;
    const gap = parseFloat(style.getPropertyValue('--directory-gap')) || (isTiles ? 6 : 3);
    const rowHeight = isTiles
      ? (parseFloat(list.style.getPropertyValue('--directory-tile-height')) || 128)
      : (list.firstElementChild?.offsetHeight || 60);
    const pitch = rowHeight + gap;
    const visibleRows = Math.max(1, Math.floor((innerH + gap) / pitch));
    const itemsPerPage = columns * visibleRows;
    const pageHeight = visibleRows * pitch;
    const totalPages = Math.max(1, Math.ceil(rows.length / itemsPerPage));
    let currentPage = Math.max(
      1,
      Math.min(totalPages, Math.floor((Math.max(0, list.scrollTop) + pitch * 0.4) / pageHeight) + 1)
    );
    if (
      renderedCount >= rows.length &&
      list.clientHeight > 0 &&
      list.scrollHeight > list.clientHeight + 4 &&
      list.scrollTop + list.clientHeight >= list.scrollHeight - 8
    ) {
      currentPage = totalPages;
    }
    if (pendingJumpPage > 0) {
      currentPage = Math.max(1, Math.min(totalPages, pendingJumpPage));
    }
    return { padTop, columns, pitch, visibleRows, itemsPerPage, pageHeight, totalPages, currentPage };
  }
  function jumpToScrollPage(pageNum) {
    if (characterMode || !rows.length) return;
    const m = computeScrollMetrics();
    const target = Math.max(1, Math.min(m.totalPages, Math.round(pageNum)));
    const startIdx = (target - 1) * m.itemsPerPage;
    ensureRenderedUpTo(startIdx + m.itemsPerPage + SCROLL_BATCH);
    const targetNode = list.children[startIdx];
    const targetTop =
      targetNode && Number.isFinite(targetNode.offsetTop)
        ? Math.max(0, targetNode.offsetTop - m.padTop)
        : Math.max(0, (target - 1) * m.pageHeight);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const smooth = !reduced && Math.abs(target - m.currentPage) === 1;
    clearTimeout(pendingJumpTimer);
    pendingJumpPage = target;
    pendingJumpTimer = setTimeout(() => {
      pendingJumpPage = 0;
      updatePager();
    }, smooth ? 420 : 80);
    if (typeof list.scrollTo === 'function') {
      list.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'auto' });
    } else {
      list.scrollTop = targetTop;
    }
    lastScroll = targetTop;
    updatePager();
  }
  function readScrollPageState() {
    if (characterMode || !rows.length) return null;
    const m = computeScrollMetrics();
    if (m.totalPages <= 1) return null;
    return {
      current: m.currentPage,
      total: m.totalPages,
      jump: jumpToScrollPage,
    };
  }
  const updatePager = createPager(pager, readScrollPageState);
  function queuePagerSync() {
    if (pagerRaf) return;
    pagerRaf = requestAnimationFrame(() => {
      pagerRaf = 0;
      updatePager();
    });
  }
  list.addEventListener(
    'scroll',
    () => {
      if (!list.clientHeight) return;
      if (characterMode && !selectedCharacter) charListScroll = list.scrollTop;
      else if (!characterMode) {
        lastScroll = list.scrollTop;
        appendMoreIfNeeded();
        queuePagerSync();
      }
    },
    { passive: true }
  );

  function resolveThumb(item, prefixes, visibleThumbs) {
    const id = String(item?.id || '');
    if (visibleThumbs.has(id)) return visibleThumbs.get(id);
    if (item?.burst?.cover) {
      try {
        return new URL(item.burst.cover, viewer?.win?.location?.href || location.href).href;
      } catch {
        return item.burst.cover;
      }
    }
    if (thumbIndexMap && item?.thumbKey) {
      const hit = thumbIndexMap.byFull.get(String(item.thumbKey));
      if (hit) return hit;
    }
    const direct = item?.thumb || item?.thumbnail || item?.cover || item?.preview;
    if (typeof direct === 'string' && direct) {
      if (!/^(?:https?:|\/|\.\.|data:)/.test(direct)) {
        return resolveThumbRel(direct);
      }
      try {
        return new URL(direct, viewer?.win?.location?.href || location.href).href;
      } catch {
        return direct;
      }
    }
    if (thumbIndexMap) {
      const variant = String(item?.cutscenes?.[0]?.variant || '0');
      const strippedId = id.replace(/^portrait-/, '');
      for (const prefix of prefixes) {
        const hit =
          thumbIndexMap.byFull.get(prefix + ':' + id + ':' + variant) ||
          thumbIndexMap.byFull.get(prefix + ':' + id) ||
          thumbIndexMap.byPrefixId.get(prefix + ':' + id) ||
          thumbIndexMap.byFull.get(prefix + ':' + strippedId + ':0') ||
          thumbIndexMap.byPrefixId.get(prefix + ':' + strippedId);
        if (hit) return hit;
      }
      const bare = thumbIndexMap.byBare.get(id) || thumbIndexMap.byBare.get(strippedId);
      if (bare) return bare;
    }
    if (prefixes[0] === 'azurlane' && id) {
      return new URL('../thumbs/azurlane/' + encodeURIComponent(id) + '.webp', import.meta.url).href;
    }
    return '';
  }

  function pickGroupThumb(items, prefixes, visibleThumbs) {
    // Prefer lobby/portrait/standing thumbnails over skillcuts for clearer character faces
    const preferred = items.find(
      (x) => !/skillcut|skill|burst|aim|cover/i.test(String(x.id || ''))
    );
    if (preferred) {
      const hit = resolveThumb(preferred, prefixes, visibleThumbs);
      if (hit) return hit;
    }
    for (const item of items) {
      const hit = resolveThumb(item, prefixes, visibleThumbs);
      if (hit) return hit;
    }
    return '';
  }

  function paintCharacters(api) {
    const allItems = api.pageInfo()?.items || [];
    const prefixes = gamePrefixes(api.win?.location?.pathname);
    const visibleThumbs = new Map();
    for (const r of api.rows()) {
      if (r.image) visibleThumbs.set(String(r.id), r.image);
    }
    if (!allItems.length) {
      const note = document.createElement('p');
      note.className = 'list-message';
      note.textContent = api.ready ? '没有匹配的资源' : '正在读取资源目录…';
      list.replaceChildren(note);
      return;
    }

    const groupsMap = new Map();
    for (const item of allItems) {
      if (item.available === false || item.auxiliary) continue;
      const charName = extractCharacterName(item);
      if (!groupsMap.has(charName)) groupsMap.set(charName, []);
      groupsMap.get(charName).push(item);
    }

    const groups = [...groupsMap.entries()].sort(([a], [b]) => {
      if (a === '剧情 / 场景') return 1;
      if (b === '剧情 / 场景') return -1;
      return a.localeCompare(b, 'zh-CN', { numeric: true });
    });

    if (selectedCharacter && !groupsMap.has(selectedCharacter)) {
      selectedCharacter = null;
      syncCharBar();
    }

    const countEl = charBarEl?.querySelector('[data-char-bar-count]');

    if (selectedCharacter) {
      const items = groupsMap.get(selectedCharacter) || [];
      if (countEl) countEl.textContent = items.length + ' 项';
      const fragment = document.createDocumentFragment();
      for (const item of items) {
        const id = String(item.id);
        const tile = document.createElement('div');
        tile.className = 'resource-tile';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'resource-row char-item-row';
        button.dataset.resourceId = id;
        const label = extractItemLabel(item, selectedCharacter);
        button.title = label + ' (' + id + ')';
        if (currentSelectedId && id === currentSelectedId) {
          button.setAttribute('aria-current', 'true');
        }
        const imgSrc = resolveThumb(item, prefixes, visibleThumbs);
        const image = imgSrc ? new Image(38, 38) : document.createElement('i');
        if (imgSrc) {
          image.alt = '';
          image.loading = 'lazy';
          image.decoding = 'async';
          image.src = imgSrc;
        } else {
          image.className = 'thumb-empty char-monogram';
          image.textContent = selectedCharacter.slice(0, 1);
        }
        const names = document.createElement('span');
        const title = document.createElement('b');
        title.textContent = label;
        names.append(title);
        const subText = [item.typeLabel || item.category, id].filter(Boolean).join(' · ');
        if (subText && subText !== label) {
          const sub = document.createElement('small');
          sub.textContent = subText;
          names.append(sub);
        }
        button.append(image, names);
        button.onclick = () => {
          currentSelectedId = id;
          viewer?.openItem(id);
          markSelection(id);
        };
        tile.append(button);
        fragment.append(tile);
      }
      list.replaceChildren(fragment);
      return;
    }

    const q = characterQuery.trim().toLowerCase();
    const matched = q
      ? groups.filter(
          ([name, items]) =>
            name.toLowerCase().includes(q) ||
            items.some((x) => String(x.id || '').toLowerCase().includes(q))
        )
      : groups;
    if (countEl) countEl.textContent = matched.length + ' 位';

    if (!matched.length) {
      const note = document.createElement('p');
      note.className = 'list-message';
      note.textContent = '没有匹配的角色';
      list.replaceChildren(note);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const [charName, items] of matched) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'resource-row char-group-row';
      button.title = charName + ' · ' + items.length + ' 项';
      const hasCurrent =
        !!currentSelectedId && items.some((x) => String(x.id) === currentSelectedId);
      if (hasCurrent) button.setAttribute('aria-current', 'true');
      const imgSrc = pickGroupThumb(items, prefixes, visibleThumbs);
      const image = imgSrc ? new Image(38, 38) : document.createElement('i');
      if (imgSrc) {
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.src = imgSrc;
      } else {
        image.className = 'thumb-empty char-monogram';
        image.textContent = charName.slice(0, 1);
      }
      const names = document.createElement('span');
      const title = document.createElement('b');
      title.textContent = charName;
      const sub = document.createElement('small');
      sub.textContent = items.length + ' 项资源';
      names.append(title, sub);
      const chevron = document.createElement('em');
      chevron.className = 'char-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      chevron.textContent = '›';
      button.append(image, names, chevron);
      button.onclick = () => {
        charListScroll = list.scrollTop;
        selectedCharacter = charName;
        syncCharBar();
        paintCharacters(api);
        list.scrollTop = 0;
      };
      fragment.append(button);
    }
    list.replaceChildren(fragment);
  }

  function buildRowNode(row, i) {
    const tile = document.createElement('div');
    tile.className = 'resource-tile' + (i >= FOLD_EAGER_COUNT ? ' is-deferred' : '');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'resource-row';
    button.dataset.index = i;
    button.dataset.resourceId = row.id;
    button.title = row.title;
    if (currentSelectedId && row.id === currentSelectedId) {
      button.setAttribute('aria-current', 'true');
    }
    const image = row.image ? new Image(38, 38) : document.createElement('i');
    if (row.image) {
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.src = row.image;
      image.onerror = () => {
        image.hidden = true;
      };
    } else {
      image.className = 'thumb-empty';
    }
    const names = document.createElement('span');
    const title = document.createElement('b');
    title.textContent = row.label;
    names.append(title);
    if (row.sub && row.sub !== row.title) {
      const sub = document.createElement('small');
      sub.textContent = row.sub;
      names.append(sub);
    }
    button.append(image, names);
    tile.append(button);
    if (row.hasFavorite) {
      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'directory-star';
      star.setAttribute('aria-pressed', String(row.starred));
      star.setAttribute('aria-label', '收藏 ' + row.title);
      star.title = row.starred ? '取消收藏' : '收藏';
      star.textContent = row.starred ? '★' : '☆';
      star.onclick = (event) => {
        event.stopPropagation();
        const nextStar = !row.starred;
        row.starred = nextStar;
        star.setAttribute('aria-pressed', String(nextStar));
        star.textContent = nextStar ? '★' : '☆';
        star.title = nextStar ? '取消收藏' : '收藏';
        const native = row.nativeRow?.favorite;
        if (native?.isConnected) {
          native.click();
          viewer?.schedule();
        } else {
          viewer?.toggleItemFavorite(row.id);
        }
      };
      tile.append(star);
    }
    return tile;
  }

  function itemRowFromCatalog(item, suffix, prefixes, visibleById, visibleThumbs, starredSet, canFavorite) {
    const id = String(item?.id || '');
    const nativeRow = visibleById.get(id) || null;
    const rawTitle =
      nativeRow?.title ||
      String(item?.displayName || item?.name || item?.label || item?.title || id).trim();
    const label = suffix && rawTitle.endsWith(suffix) ? rawTitle.slice(0, -suffix.length) : rawTitle;
    const sub =
      nativeRow?.sub ||
      [item?.skin && item.skin !== rawTitle ? item.skin : '', item?.typeLabel || item?.group || '', id]
        .filter((v, idx, arr) => v && arr.indexOf(v) === idx)
        .slice(0, 2)
        .join(' · ');
    const image = nativeRow?.image || resolveThumb(item, prefixes, visibleThumbs);
    return {
      id,
      title: rawTitle,
      label,
      sub,
      image,
      starred: nativeRow ? !!nativeRow.starred : starredSet.has(id),
      hasFavorite: nativeRow ? !!nativeRow.favorite : canFavorite,
      nativeRow,
    };
  }

  function paintRows(api) {
    const active = api.filters().find((control) => control.matches('button.on'));
    const suffix = list.dataset.view === 'tiles' && active ? ' · ' + chipLabel(active) : '';
    const visibleRows = api.rows();
    const visibleById = new Map();
    const visibleThumbs = new Map();
    for (const r of visibleRows) {
      const id = String(r.id);
      visibleById.set(id, r);
      if (r.image) visibleThumbs.set(id, r.image);
    }
    const localItems = api.local && api.win?.SpineKit?.navigation?.localDirectory?.();
    const pageItems = !api.local ? api.pageInfo()?.items : null;
    const prefixes = gamePrefixes(api.win?.location?.pathname);
    list.classList.toggle('clean-thumbnails', prefixes.includes('crosscore'));
    const starredSet = !localItems && api.starredIds ? api.starredIds() : new Set();
    const canFavorite = !api.local && (visibleRows.some((r) => !!r.favorite) || !!api.doc.defaultView.SpineKit?.navigation.toggleFavorite);

    const incoming = localItems
      ? localItems.map(row => ({...row, label:row.title, nativeRow:visibleById.get(row.id)}))
      : Array.isArray(pageItems)
      ? pageItems.map((item) =>
          itemRowFromCatalog(item, suffix, prefixes, visibleById, visibleThumbs, starredSet, canFavorite)
        )
      : visibleRows.map((row) => ({
          id: String(row.id),
          title: row.title,
          label: suffix && row.title.endsWith(suffix) ? row.title.slice(0, -suffix.length) : row.title,
          sub: row.sub,
          image: row.image,
          starred: !!row.starred,
          hasFavorite: !!row.favorite,
          nativeRow: row,
        }));

    // Reflect changes in the middle of a long list as well as its first and last pages.
    const nextKey = list.dataset.view || 'list';
    const unchanged = rows.length === incoming.length && incoming.every((row, i) => {
      const old = rows[i];
      return row.id === old.id && row.label === old.label && row.title === old.title &&
        row.image === old.image && row.sub === old.sub && row.hasFavorite === old.hasFavorite;
    });
    const prevCount = rows.length;
    const prevFirstId = rows[0]?.id || '';
    rows = incoming;
    if (unchanged && nextKey === lastListKey && list.children.length && rows.length) {
      // Sync live star states on already rendered items without re-rendering DOM.
      for (const btn of list.querySelectorAll('.directory-star')) {
        const idx = Number(btn.parentElement?.querySelector('.resource-row')?.dataset.index);
        const row = rows[idx];
        if (!row) continue;
        const pressed = btn.getAttribute('aria-pressed') === 'true';
        if (pressed !== row.starred) {
          btn.setAttribute('aria-pressed', String(row.starred));
          btn.textContent = row.starred ? '★' : '☆';
          btn.title = row.starred ? '取消收藏' : '收藏';
        }
      }
      return;
    }
    lastListKey = nextKey;

    if (!rows.length) {
      renderedCount = 0;
      const note = document.createElement('p');
      note.className = 'list-message';
      note.textContent = api.ready ? '没有匹配的资源' : '正在读取资源目录…';
      if (api.local && !api.query) note.textContent = '选择文件夹或压缩包来导入立绘。';
      list.replaceChildren(note);
      updatePager();
      return;
    }

    const sameCollection = prevCount === rows.length && prevFirstId === (rows[0]?.id || '');
    const keepScroll = sameCollection ? list.scrollTop : 0;
    const initialCount = Math.min(
      rows.length,
      Math.max(SCROLL_BATCH, sameCollection ? renderedCount : SCROLL_BATCH)
    );
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < initialCount; i++) {
      fragment.append(buildRowNode(rows[i], i));
    }
    renderedCount = initialCount;
    list.replaceChildren(fragment);
    if (keepScroll > 0) list.scrollTop = keepScroll;
    updatePager();
    requestAnimationFrame(() => {
      appendMoreIfNeeded();
      updatePager();
    });
  }
  list.addEventListener('click', (e) => {
    if (characterMode) return;
    if (e.target.closest('.directory-star')) return;
    const button = e.target.closest('.resource-row');
    if (!button) return;
    const row = rows[Number(button.dataset.index)];
    if (!row) return;
    currentSelectedId = row.id;
    markSelection(row.id, false);
    if (row.nativeRow?.node?.isConnected) viewer?.choose(row.nativeRow);
    else viewer?.openItem(row.id);
  });
  search.oninput = (e) => {
    lastScroll = list.scrollTop = 0;
    renderedCount = 0;
    lastListKey = '';
    viewer?.setQuery(e.target.value);
  };
  search.onkeydown = (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    toggleOptions(false);
    toggle.focus({ preventScroll: true });
  };
  function markSelection(id, reveal = false) {
    currentSelectedId = id || '';
    if (characterMode) {
      if (selectedCharacter) {
        for (const btn of list.querySelectorAll('.char-item-row')) {
          if (btn.dataset.resourceId === currentSelectedId) btn.setAttribute('aria-current', 'true');
          else btn.removeAttribute('aria-current');
        }
      }
      return;
    }
    const old = list.querySelector('[aria-current]');
    if (old?.dataset.resourceId === id) return;
    old?.removeAttribute('aria-current');
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) return;
    if (i >= renderedCount && reveal) {
      const end = Math.min(rows.length, i + SCROLL_BATCH);
      const fragment = document.createDocumentFragment();
      for (let k = renderedCount; k < end; k++) fragment.append(buildRowNode(rows[k], k));
      renderedCount = end;
      list.append(fragment);
    }
    list.querySelector(`[data-index="${i}"]`)?.setAttribute('aria-current', 'true');
  }

  function reset(game, saved) {
    viewer = null;
    rows = [];
    renderedCount = 0;
    lastListKey = '';
    pendingJumpPage = 0;
    clearTimeout(pendingJumpTimer);
    selectedCharacter = null;
    characterQuery = '';
    charListScroll = 0;
    if (game.key === 'local-mod' && characterMode) setCharacterMode(false);
    else syncCharBar();
    toggleOptions(false);
    filters.reset();
    sortToggle.hidden = true;
    $('directory-game').textContent = game.title;
    $('list-count').textContent = '';
    search.value = saved.search || '';
    search.disabled = true;
    lastScroll = saved.listScroll || 0;
    restoreAnchor = saved.anchor;
    updatePager();
    const loading = document.createElement('p');
    loading.className = 'list-message';
    loading.textContent = '正在读取资源目录…';
    list.replaceChildren(loading);
  }
  function fitTiles(style, width, gap) {
    const density = list.dataset.density || 'standard';
    const targetColW = density === 'compact' ? 88 : density === 'large' ? 132 : 108;
    const columns = Math.max(2, Math.floor((width + gap) / (targetColW + gap)));
    list.style.setProperty('--directory-columns', String(columns));
    const caption = parseFloat(style.getPropertyValue('--directory-caption-height')) || 34;
    const ratio = parseFloat(style.getPropertyValue('--directory-thumb-ratio')) || 1.2;
    const tileWidth = (width - gap * (columns - 1)) / columns;
    const effectiveImgW = Math.min(tileWidth, targetColW * 1.12);
    const tileHeight = Math.ceil(effectiveImgW / ratio + caption + 2);
    list.style.setProperty('--directory-tile-height', tileHeight + 'px');
    list.style.setProperty('--directory-row-gap', gap + 'px');
    list.style.setProperty('--directory-tile-align', 'start');
    return columns;
  }
  function fitLayout() {
    if (characterMode) return;
    if (!list.clientWidth || !list.clientHeight) return;
    const isTiles = list.dataset.view === 'tiles';
    if (isTiles) {
      const style = getComputedStyle(list);
      const width = list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const gap = parseFloat(style.getPropertyValue('--directory-gap')) || 6;
      fitTiles(style, width, gap);
    } else {
      list.style.removeProperty('--directory-list-row-height');
      list.style.removeProperty('--directory-row-gap');
    }
    appendMoreIfNeeded();
    updatePager();
  }
  new ResizeObserver(fitLayout).observe(list);
  function update(api, dirty) {
    viewer = api;
    if (api.local && characterMode) setCharacterMode(false);
    if (dirty) {
      if (characterMode) {
        paintCharacters(api);
        if (pager) pager.hidden = true;
      } else {
        paintRows(api);
        fitLayout();
        updatePager();
      }
      filters.update(api, {
        characterMode,
        canBrowseCharacters: !api.local,
        characterCount: countCharacters(api),
      });
      sortToggle.hidden = !sort.childElementCount;
      if (sortToggle.hidden) toggleSort(false);
    }
    if (document.activeElement !== search) search.value = api.query;
    search.disabled = api.local && !api.doc.getElementById('modSearch');
    const localTitle = api.doc.getElementById('packTitle')?.textContent?.trim();
    if (localTitle && $('directory-game').textContent !== localTitle) {
      $('directory-game').textContent = localTitle;
      $('directory-game').title = localTitle;
    }
    const count = api.pageInfo()?.count;
    const label = Number.isFinite(count)
      ? count.toLocaleString('zh-CN') + ' 项'
      : api.summary.split('·')[0].trim() || '本地文件';
    if ($('list-count').textContent !== label) $('list-count').textContent = label;
  }
  return {
    reset,
    update,
    markSelection,
    setView,
    focusSearch() {
      if (characterMode && !selectedCharacter) {
        charBarEl?.querySelector('.char-search-input')?.focus();
        return;
      }
      search.focus();
    },
    setDensity(value) {
      list.dataset.density = value;
      fitLayout();
    },
    get scrollTop() {
      return list.clientHeight ? list.scrollTop : lastScroll;
    },
    set scrollTop(value) {
      lastScroll = list.scrollTop = value;
      appendMoreIfNeeded();
    },
  };
}
