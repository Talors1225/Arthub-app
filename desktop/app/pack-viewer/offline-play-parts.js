// Keep the original driver controls, event handlers and playback preferences.
// The workspace creates the playback strip after the viewer has loaded.
(() => {
  const panel = document.getElementById('playbar');
  const filter = document.getElementById('animFilter');
  if (!panel || !filter) return;

  function mount() {
    const rate = panel.querySelector('details.play-rate');
    const body = rate?.querySelector('.play-disclosure-body');
    if (!body) return;
    pending.disconnect();
    const summary = rate.querySelector('summary');
    summary.title = '播放速度与逐帧控制';
    summary.setAttribute('aria-label', summary.title);
    body.id = 'offline-play-fine';
    summary.setAttribute('aria-controls', body.id);
    const steps = panel.querySelector('.play-frames');
    if (steps) body.append(steps);
    // The expanded controls use the full drawer width below the transport.
    rate.parentElement.after(body);
    // The controls now sit outside <details>, so keep native disclosure
    // state and focusability in sync even when :has() is unavailable.
    function syncRate() {
      body.hidden = !rate.open;
      summary.setAttribute('aria-expanded', String(rate.open));
    }
    syncRate();
    const search = document.createElement('button');
    search.type = 'button';
    search.className = 'offline-anim-search';
    search.title = '搜索动画 (Ctrl+F)';
    search.setAttribute('aria-label', '搜索动画');
    search.setAttribute('aria-controls', filter.id);
    search.textContent = '搜索';
    rate.after(search);
    panel.classList.add('offline-play');

    function showSearch(open, focus = false) {
      filter.hidden = !open;
      search.setAttribute('aria-expanded', String(open));
      if (open) rate.open = false;
      if (!focus) return;
      if (open) { filter.focus(); filter.select(); }
      else search.focus();
    }
    showSearch(!!filter.value);
    search.onclick = () => showSearch(filter.hidden || !!filter.value, true);
    rate.addEventListener('toggle', () => {
      syncRate();
      if (rate.open && !filter.value) showSearch(false);
    });
    // Reveal the field before the viewer resolves its Ctrl+F focus target.
    // Leave the catalog, other drawers and all dialogs to their own handlers.
    window.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey) return;
      if (event.key === 'Escape' && event.target === filter && !filter.value) {
        event.preventDefault();
        event.stopPropagation();
        showSearch(false, true);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' &&
          !document.querySelector('#gridView.open, #floatPanel.open .rp-page.on input[type="search"], dialog[open], .export-progress, #kPal.open, .part-confirmation, .ctx-menu, .theme-palette, [data-docked-tool]')) {
        showSearch(true);
      }
    }, true);
    new MutationObserver(() => {
      if (!panel.classList.contains('collapsed')) return;
      rate.open = false;
      if (!filter.value) showSearch(false);
    }).observe(panel, {attributes:true, attributeFilter:['class']});
  }
  const pending = new MutationObserver(mount);
  pending.observe(panel.querySelector('.playbar-controls'), {childList:true});
  mount();
})();
