(() => {
  'use strict';
  if (!['http:', 'https:'].includes(location.protocol)) return;
  const script = document.currentScript;
  const source = new URL(location.href);
  if (window.frameElement?.dataset.workspace === 'viewer') {
    const root = document.documentElement;
    root.classList.add('studio-viewer');
    const style = document.createElement('link');
    style.id = 'studio-styles';
    style.rel = 'stylesheet';
    style.href = new URL('viewer-workspace.css?v=20261225-scroll4', script.src);
    // Start the workspace layout before parsing any player controls.
    style.setAttribute('blocking', 'render');
    const startup = document.createElement('style');
    startup.id = 'studio-startup-controls';
    startup.textContent = '#toolStrip,#siteMobileDock,#playbar,#floatPanel{visibility:hidden!important}';
    document.head.append(startup);
    style.onload = () => startup.remove();
    style.onerror = () => {
      const showRetry = () => {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.id = 'studio-style-retry';
        retry.textContent = '查看器界面加载失败，点此重试';
        retry.style.cssText = 'position:fixed;right:12px;top:64px;z-index:120';
        retry.onclick = () => {
          retry.remove();
          const url = new URL(style.href);
          url.searchParams.set('retry', Date.now());
          style.href = url.href;
        };
        document.body.append(retry);
      };
      if (document.body) showRetry();
      else document.addEventListener('DOMContentLoaded', showRetry, {once:true});
    };
    document.head.append(style);
    return;
  }
  const { game, view, crosscoreLanding } = script.dataset;
  if (source.searchParams.get('embed') === '1') return;

  const destination = new URL('../', script.src);
  destination.search = source.search;
  destination.searchParams.delete('ui');
  destination.searchParams.set('game', game);
  if (view) destination.searchParams.set('view', view);
  else if (!(game === 'nikki' && source.searchParams.get('view') === 'spine')) destination.searchParams.delete('view');
  if (crosscoreLanding !== undefined) {
    if (source.searchParams.get('mode') === 'interaction') destination.searchParams.set('view', 'interaction');
    destination.searchParams.delete('mode');
  }
  destination.hash = source.hash;

  document.documentElement.hidden = true;
  location.replace(destination.href);
})();
