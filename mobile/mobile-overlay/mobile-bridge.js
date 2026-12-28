/* ArtHub mobile overlay bridge — native back navigation and downloads in Capacitor.
 * Desktop already feature-detects pickers; no picker polyfills here.
 * Inert in ordinary browsers. Idempotent, fully try/catch-guarded. */
(function () {
  'use strict';
  if (window.__arthubMobileBridge) return;

  // MainActivity needs a synchronous boolean. Use each UI's original cancel
  // action so closing a sheet never also navigates, saves or removes a file.
  function cancelDialog(doc) {
    const dialog = doc.activeElement?.closest?.('dialog[open]') || Array.from(doc.querySelectorAll('dialog[open]')).pop();
    if (!dialog) return false;
    const cancel = dialog.querySelector('#renameCancel, .lib-dialog-footer button[type="button"], [data-close]');
    if (cancel) cancel.click();
    else if (typeof dialog.requestClose === 'function') dialog.requestClose();
    else if (dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) dialog.close();
    return true;
  }

  function androidBack() {
    const find = selector => document.querySelector(selector);
    const chooser = find('#arthub-mobile-import-dialog');
    if (chooser) { chooser.click(); return true; }
    if (find('#arthub-import-progress')?.getClientRects().length) return true;
    // First-run terms cannot be dismissed into the app without consent.
    if (find('.arthub-terms-dialog[open] #arthubTermsAgree:not([hidden])')) return false;
    if (cancelDialog(document)) return true;
    const guide = find('.onboarding-close');
    if (guide?.getClientRects().length) { guide.click(); return true; }
    const scrim = find('#library-scrim:not([hidden])');
    if (scrim?.getClientRects().length) { scrim.click(); return true; }

    if (!find('#workspace:not([hidden])')) {
      if (find('.ah-ctx-menu')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return true;
      }
      if (window.__arthubCloseHomeTools?.()) return true;
      const done = find('#offline-lib-section.is-editing #offline-home-edit-done');
      if (done) { done.click(); return true; }
      const search = find('.ah-library-search');
      if (search?.value) {
        search.value = '';
        search.dispatchEvent(new Event('input', {bubbles:true}));
        search.blur();
        return true;
      }
      const all = find('#ah-history-nav:not([hidden]) [data-tab="all"][aria-pressed="false"]');
      if (all) { all.click(); return true; }
      return false;
    }

    const frame = find('#frame-host iframe:not(.catalog-preload)');
    const doc = frame?.contentDocument;
    if (doc?.body) {
      const kit = frame.contentWindow.SpineKit;
      const q = selector => doc.querySelector(selector);
      if (doc.body.dataset.viewerExporting === 'true' || q('.export-progress')) return true;
      if (cancelDialog(doc)) return true;
      if (q('.part-confirmation')) {
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return true;
      }
      if (q('.ctx-menu')) { kit?.hideMenu?.(); return true; }
      if (q('.theme-palette')) { kit?.closeThemePalette?.(true); return true; }
      const move = q('#catalogMoveSheet:not([hidden]) #catalogMoveCancel');
      if (move) { move.click(); return true; }
      if (q('#gridView.open')) {
        if (q('#catalogMore[aria-expanded=true]')) { q('#catalogMore').click(); return true; }
        if (q('#gridView.is-selecting')) { q('#btnCatalogEdit')?.click(); return true; }
        if (q('.pack-head-right.search-open') || q('#modSearch')?.value) {
          q('#btnSearchClose')?.click();
          q('#modSearch')?.blur();
          return true;
        }
      } else {
        const pick = q('#exitPartEdit[aria-pressed="true"]');
        if (pick) { pick.click(); return true; }
        const filters = [
          ['#playbar.offline-play:not(.collapsed) #animFilter:not([hidden])','.offline-anim-search'],
          ['#floatPanel.open .rp-page.on .parts-search-row:not([hidden]) #partFilter','.parts-search-toggle'],
          ['#floatPanel.open .rp-page.on #voiceFilter',null],
        ];
        for (const [selector, toggle] of filters) {
          const input = q(selector);
          if (!input?.getClientRects().length) continue;
          if (input.value) {
            input.value = '';
            input.dispatchEvent(new Event('input',{bubbles:true}));
          } else if (toggle) q(toggle)?.click();
          else continue;
          input.blur();
          return true;
        }
        const disclosure = q('#floatPanel.open .rp-page.on details[open], #playbar:not(.collapsed) .play-rate[open]');
        if (disclosure) { disclosure.open = false; return true; }
        const close = q('[data-docked-tool] .arthub-popup-close, #floatPanel.open #panel-close, #playbar:not(.collapsed) #sitePlaybackClose');
        if (close) { close.click(); return true; }
        if (doc.body.matches('.immersive,.viewer-immersive')) { q('#immersiveExit')?.click(); return true; }
        if (q('#gridView') && kit?.navigation?.openLibrary) { kit.navigation.openLibrary(); return true; }
      }
    }
    // Finish the WebView callback before the home action replaces the document.
    setTimeout(() => find('#game-switch')?.click(), 0);
    return true;
  }
  try {
    var Cap = window.Capacitor || null;
  // iframe 里必须用【顶层窗口】的 Capacitor：原生桥的插件回调只注册在主 frame，
  // iframe 自带的 Capacitor 对象调用插件会永久挂起（Promise 不返回，实测 readFile/readChunk 均超时）。
  if (window.top && window.top !== window) {
    try {
      if (window.top.Capacitor) Cap = window.top.Capacitor;
    } catch (e) { /* cross-origin iframe */ }
  }
  // 重要：Capacitor 的原生桥通常只注入顶层窗口，iframe 里可能没有 window.Capacitor。
  // 此时回退到同源顶层/父窗口的 Capacitor，否则 iframe 页面（pack-viewer / engines/fated 等）
  // 里的 /__packs 拦截、文件读取都会失效，表现就是「点模型点不进去」。
  if (!Cap) {
    try {
      if (window.top && window.top !== window && window.top.Capacitor) Cap = window.top.Capacitor;
    } catch (e) { /* cross-origin iframe */ }
  }
  if (!Cap) {
    try {
      if (window.parent && window.parent !== window && window.parent.Capacitor) Cap = window.parent.Capacitor;
    } catch (e) { /* cross-origin iframe */ }
  }
    var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
    if (isNative && window === window.top) window.__arthubAndroidBack = androidBack;
    var Plugins = (Cap && Cap.Plugins) || {};
    var Filesystem = Plugins.Filesystem || null;
    var Share = Plugins.Share || null;
    // 没有 @capacitor/core 的 JS 代理时，用 nativePromise 兜底调用原生插件
    if ((!Filesystem || !Share) && typeof window.__arthubNativePlugin === 'function') {
      try {
        if (!Filesystem) Filesystem = window.__arthubNativePlugin('Filesystem');
        if (!Share) Share = window.__arthubNativePlugin('Share');
      } catch (e) { /* noop */ }
    }
    var canFS = !!(isNative && Filesystem && typeof Filesystem.writeFile === 'function');
    if (!isNative || !canFS) return; // ordinary browser / unsupported: stay inert

    window.__arthubMobileBridge = true;

    var CHUNK = 4 * 1024 * 1024; // 4MB base64 chunked appends
    var clickHooked = false;

    function toDataURL(blob) {
      return new Promise(function (res, rej) {
        var r = new FileReader();
        r.onload = function () { res(String(r.result || '')); };
        r.onerror = function () { rej(r.error || new Error('read failed')); };
        r.readAsDataURL(blob);
      });
    }
    function stripDataURL(d) { var i = d.indexOf(','); return i >= 0 ? d.slice(i + 1) : ''; }

    function safeName(name) {
      name = String(name || 'download').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
      return name || 'download';
    }

    // Capacitor 6 expects binary data with the encoding option omitted.
    // Read only one slice at a time and keep the URI returned by writeFile.
    async function saveBlob(blob, name) {
      if (!blob || !blob.size) throw new Error('生成的文件为空');
      const filename = safeName(name);
      const suffix = Date.now().toString(36);
      const filenameWithId = filename.replace(/(\.[^.]+)?$/, '-' + suffix + '$1');
      const directories = Share && typeof Share.share === 'function' ? ['DOCUMENTS', 'CACHE'] : ['DOCUMENTS'];
      let last;
      for (const directory of directories) {
        const path = 'ArtHub/' + filenameWithId;
        let uri;
        try {
          for (let offset = 0; offset < blob.size; offset += CHUNK) {
            const data = stripDataURL(await toDataURL(blob.slice(offset, offset + CHUNK)));
            if (!offset) {
              const result = await Filesystem.writeFile({ path, data, directory, recursive:true });
              uri = result?.uri;
            } else await Filesystem.appendFile({ path, data, directory });
          }
          if (!uri) throw new Error('没有取得文件路径');
          if (typeof Filesystem.stat === 'function') {
            const stat = await Filesystem.stat({path,directory});
            if (Number(stat?.size) !== blob.size) throw new Error('写入文件大小不完整');
          }
        } catch (err) {
          last = err;
          if (uri && typeof Filesystem.deleteFile === 'function')
            await Filesystem.deleteFile({path,directory}).catch(function(){});
          continue;
        }
        if (directory === 'CACHE') {
          await Share.share({title:filenameWithId,url:uri,dialogTitle:'选择保存或分享位置'});
          return { name:filenameWithId, shared:true, uri };
        }
        return {name:filenameWithId, path:'Documents/' + path, uri };
      }
      throw last || new Error('写入失败，请检查剩余空间');
    }
    window.arthubSaveBlob = saveBlob;
    var exportFolders = Plugins.ArthubFolderPicker || window.__arthubNativePlugin?.('ArthubFolderPicker');
    if (typeof exportFolders?.openExportFolder === 'function') {
      window.arthubOpenExportFolder = () => exportFolders.openExportFolder();
    }
    window.arthubShareSaved = result => Share.share({title:result.name,url:result.uri,dialogTitle:'分享文件'});
    async function handleDownload(url, name) {
      const response = await fetch(url);
      const result = await saveBlob(await response.blob(), name);
      window.alert(result.path ? '已保存到 ' + result.path : '已交给系统分享，请在所选应用中确认保存。');
    }

    function installClickIntercept() {
      if (clickHooked) return;
      clickHooked = true;
      var origClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        try {
          var a = this;
          var href = a && a.href;
          var dl = a && a.download;
          var isBlob = typeof href === 'string' && (href.indexOf('blob:') === 0 || href.indexOf('data:') === 0);
          if (dl && isBlob) {
            handleDownload(href, dl).catch(function (e) {
              window.alert('保存未完成：' + (e?.message || '请重试'));
            });
            return;
          }
        } catch (e) { /* fall through */ }
        return origClick.apply(this, arguments);
      };
    }

    try { installClickIntercept(); } catch (e) { /* keep app alive */ }

    try {
      window.arthubMobile = {
        isNative: true,
        capabilities: {
          nativeFilesystem: true,
          nativeShare: !!(Share && typeof Share.share === 'function')
        },
        versions: { capacitor: (Cap && Cap.version) || null }
      };
      window.dispatchEvent(new CustomEvent('arthub-mobile-ready', { detail: window.arthubMobile }));
    } catch (e) {}

    try {
      console.info('[arthub-mobile-bridge] active: intercepting anchor downloads via Capacitor Filesystem+Share');
    } catch (e) {}
  } catch (e) {
    try { console.warn('[arthub-mobile-bridge] init failed', e); } catch (_) {}
  }
})();
