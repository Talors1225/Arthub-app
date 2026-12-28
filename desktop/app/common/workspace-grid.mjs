import { createPager } from './workspace-pager.mjs?v=20261125-studio1';

export function resourceId(card) {
  const id = card.dataset.id || card.dataset.model || card.dataset.role;
  if (id) return id;
  const link = card.querySelector('.fated-card-link');
  return link ? new URL(link.href).searchParams.get('id') : '';
}

export function connectGrid(win, grid, cards) {
  const kit = win.SpineKit;
  const pager = grid.querySelector('#gridPagination');
  if (!cards || !pager) return null;
  const updatePager = createPager(pager, () => kit.catalogPage);
  const abort = new AbortController();
  let layoutFrame = 0;
  let profiles = {};
  let selected = '';
  let restoreAnchor = null;
  function layout() {
    if (layoutFrame) return;
    layoutFrame = win.requestAnimationFrame(() => {
      layoutFrame = 0;
      if (
        !grid.classList.contains('open') ||
        !kit.catalogPage ||
        win.document.documentElement.classList.contains('directory-catalog') ||
        win.frameElement?.classList.contains('catalog-preload')
      ) return;
      const style = win.getComputedStyle(cards);
      const minWidth = parseFloat(style.getPropertyValue('--tile-min'));
      const targetHeight = parseFloat(style.getPropertyValue('--tile-target-height'));
      if (!minWidth || !targetHeight || !cards.clientHeight) return;
      const gap = parseFloat(style.rowGap) || 0;
      const width =
        cards.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height =
        cards.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const columns = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
      const cardWidth = (width - (columns - 1) * gap) / columns;
      const idealHeight = Math.min(targetHeight, cardWidth * 0.82 + 52);
      const rows = Math.max(1, Math.round((height + gap) / (idealHeight + gap)));
      const cardHeight = Math.max(95, Math.floor((height - (rows - 1) * gap) / rows));
      cards.style.setProperty('--tile-columns', columns);
      cards.style.setProperty('--tile-height', cardHeight + 'px');
      const state = kit.catalogPage;
      // The grid can measure more than once as fonts and panels settle. Keep the
      // restored item through each resize until the user navigates away from it.
      if (restoreAnchor && !state.item(restoreAnchor)) restoreAnchor = null;
      const anchor = restoreAnchor ?? (selected && state.item(selected) ? selected : state.anchor);
      state.resize(columns * rows, anchor);
    });
  }
  function detail(id, item, card) {
    const name = card.querySelector('.tn')?.textContent.trim();
    const profile = profiles[item?.characterCode];
    const profileName =
      profile?.profileType === 'variant' ? profile.profileName?.split(/[:：]/).pop()?.trim() : '';
    const raw = item?.skinName || item?.costumeName || item?.skin || profileName || item?.title;
    const label = typeof raw === 'string' && raw !== name && !name?.includes(raw) ? raw : '';
    const short = id.replace(/^catalog-/, '').replace(/_skillcut$/i, '');
    return label ? label + ' · ' + short : short;
  }
  function decorate() {
    const state = kit.catalogPage;
    updatePager();
    if (!state) return;
    for (const card of cards.querySelectorAll('.thumb-card')) {
      const id = resourceId(card);
      const meta = card.querySelector('.tm');
      if (!id || !meta) continue;
      let caption = meta.querySelector('.resource-detail');
      if (!caption) {
        caption = win.document.createElement('small');
        caption.className = 'resource-detail';
        meta.append(caption);
      }
      const value = detail(id, state.item(id), card);
      if (caption.textContent !== value) {
        caption.textContent = value;
        caption.title = value;
      }
      card.classList.toggle('workspace-current', selected === id);
    }
    layout();
  }
  const observer = new win.ResizeObserver(layout);
  observer.observe(cards);
  if (win.location.pathname.includes('/nikki/')) {
    win
      .fetch(new URL('../character-names.json', win.location.href), { signal: abort.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && !abort.signal.aborted) {
          profiles = data.entries || {};
          decorate();
        }
      })
      .catch(() => {});
  }
  return {
    layout,
    decorate,
    select(id) {
      selected = id || '';
    },
    restore(id) {
      if (!id || !kit.catalogPage?.reveal(id)) return false;
      restoreAnchor = id;
      layout();
      return true;
    },
    dispose() {
      abort.abort();
      observer.disconnect();
      win.cancelAnimationFrame(layoutFrame);
    },
  };
}
