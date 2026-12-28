// Desktop owns its drag handle and saved width. The phone drawer and
// landscape framing share the active tools' measured bounds.
(() => {
  const root = document.documentElement;
  const phone = window.SpineKit?.workspacePhone || matchMedia('(orientation: portrait) and (max-width: 720px), (max-width: 520px)');
  const tools = document.getElementById('workspace-tools');
  if (!tools) return;
  const stage = document.getElementById('stage');
  const grid = document.getElementById('gridView');
  const panel = document.getElementById('floatPanel');
  const playback = document.getElementById('playbar');
  const dock = document.getElementById('siteMobileDock');
  const nav = window.frameElement?.ownerDocument.getElementById('context-nav');
  const directory = window.frameElement?.ownerDocument.getElementById('resources');
  const rail = document.getElementById('toolStrip');
  let wide = false;
  let lastTool = '';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'offline-drawer-width';
  toggle.setAttribute('aria-controls', tools.id);
  toggle.addEventListener('click', e => {
    e.stopPropagation();
    wide = !wide;
    sync();
  });

  function sync() {
    // On narrow windows opening the directory hides the tool drawer without
    // changing its layout width. Its old box must not reserve caption space.
    const visible = node => node?.offsetWidth && getComputedStyle(node).visibility === 'visible';
    const toolsVisible = !phone.matches && visible(tools);
    // The floating directory does not resize the canvas. Reserve its visible
    // edge for captions only, without touching hit tests, pan or export.
    if (!phone.matches && !grid.classList.contains('open')) {
      const left = visible(directory) ? directory.offsetLeft + directory.offsetWidth : 0;
      const firstTool = toolsVisible ? tools : visible(rail) ? rail : null;
      const right = firstTool ? innerWidth - firstTool.offsetLeft : 0;
      stage.style.setProperty('--offline-caption-left', Math.max(0, left) + 'px');
      stage.style.setProperty('--offline-caption-right', Math.max(0, right) + 'px');
    }
    // Keep the drawing surface at full width for the glass backdrop. Adapt
    // only the model's framing area if the tools cover the center of a small
    // landscape screen. Leave pan, zoom and export dimensions untouched.
    const kit = window.SpineKit;
    if (kit) {
      const width = window.innerWidth;
      let inset = 0;
      if (toolsVisible && width < 1200 && tools.classList.contains('has-open-tool') &&
          !document.body.matches('.immersive,.viewer-immersive') && !grid.classList.contains('open')) {
        const covered = width - tools.getBoundingClientRect().left;
        inset = Math.max(0, Math.min(covered, width - 240, (1200 - width) * 1.2));
      }
      kit.offlineToolInset = Math.round(inset);
    }
    const active = phone.matches && !grid.classList.contains('open') &&
      !document.body.matches('.immersive,.viewer-immersive') &&
      tools.querySelector(':scope > :is(#floatPanel.open, #playbar:not(.collapsed), [data-docked-tool], .site-more-menu)');
    const picking = active === panel && stage.dataset.clickMode === 'part-editing';
    if (kit) {
      // Match the 12px margins on each side in stageViewArea.
      kit.offlinePortraitWidth = active && !picking && window.innerHeight > window.innerWidth
        ? window.innerWidth - 24 : 0;
    }
    if (!active) {
      delete root.dataset.offlineDrawer;
      toggle.remove();
      lastTool = '';
      wide = false;
      return;
    }
    root.dataset.offlineDrawer = picking ? 'picking' : wide ? 'wide' : 'normal';
    const tool = active === panel ? panel.dataset.tab : active.dataset.dockedTool || active.id;
    if (tool !== lastTool) {
      tools.scrollTop = 0;
      lastTool = tool;
    }

    // WebView toolbars may have different insets (cutout or a larger UI font).
    const top = Math.max(0, (nav?.getBoundingClientRect().bottom || 0) - (window.frameElement?.getBoundingClientRect().top || 0));
    if (top) tools.style.setProperty('--drawer-top', Math.ceil(top) + 'px');
    tools.style.setProperty('--drawer-bottom', dock.offsetHeight + 'px');
    const close = active.querySelector('.rp-panel-close,#sitePlaybackClose,.arthub-popup-close');
    if (close && toggle.nextElementSibling !== close) close.before(toggle);
    const name = wide ? '收窄工具栏' : '加宽工具栏';
    toggle.setAttribute('aria-label', name);
    toggle.setAttribute('aria-pressed', String(wide));
    const label = wide ? '收窄' : '加宽';
    if (toggle.textContent !== label) toggle.textContent = label;
  }

  // Observe the containers, not the animation and parts rows updated each frame.
  const changes = new MutationObserver(sync);
  changes.observe(root, {attributes: true, attributeFilter: ['class']});
  for (const node of [tools, document.body, grid, panel, playback, stage]) {
    changes.observe(node, {childList: node === tools, attributes: true, attributeFilter: ['class', 'data-tab', 'data-click-mode']});
  }
  const size = new ResizeObserver(sync);
  if (nav) size.observe(nav);
  if (directory) size.observe(directory);
  if (rail) size.observe(rail);
  size.observe(dock);
  size.observe(tools);
  window.addEventListener('resize', sync);
  sync();
})();
