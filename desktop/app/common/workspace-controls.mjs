export const byId = (id) => document.getElementById(id);
export const phone = matchMedia('(max-width: 720px) and (orientation: portrait), (max-width: 520px)');
const $ = byId;
export function readStorage(store, key, defaultValue) {
  try {
    return JSON.parse(store.getItem(key)) ?? defaultValue;
  } catch {
    return defaultValue;
  }
}
export function writeStorage(store, key, value) {
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {}
}
const icons = {
  prev: '<path d="m14 6-6 6 6 6"/>',
  next: '<path d="m10 6 6 6-6 6"/>',
  settings:
    '<path d="M10 3h4l.7 2.1 2 .8 2-.9 2.8 2.8-.9 2 .8 2 2.1.7v4l-2.1.7-.8 2 .9 2-2.8 2.8-2-.9-2 .8-.7 2.1h-4l-.7-2.1-2-.8-2 .9-2.8-2.8.9-2-.8-2-2.1-.7v-4l2.1-.7.8-2-.9-2L5.3 5l2 .9 2-.8.7-2.1z" transform="translate(2 1) scale(.83)"/><circle cx="12" cy="12" r="3"/>',
  cup: '<path d="M4 8h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 9h2a3 3 0 0 1 0 6h-2M3 21h17M8 3v2m4-2v2"/>',
  github:
    '<path fill="currentColor" stroke="none" d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.21.68-.48v-1.87c-2.78.6-3.37-1.18-3.37-1.18-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.99 1.03-2.69-.1-.25-.45-1.28.1-2.66 0 0 .84-.27 2.75 1.03A9.6 9.6 0 0 1 12 6.8c.85 0 1.7.11 2.5.34 1.91-1.3 2.75-1.03 2.75-1.03.55 1.38.2 2.41.1 2.66.64.7 1.03 1.6 1.03 2.69 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.76c0 .27.18.58.69.48A10 10 0 0 0 12 2Z"/>',
};
function icon(target, name) {
  if (!target) return;
  target.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}
icon($('previous-resource'), 'prev');
icon($('next-resource'), 'next');
for (const [control, name, label] of [
  [$('github-link'), 'github', 'GitHub'],
  [$('site-tools')?.querySelector('button'), 'settings', '设置'],
]) {
  if (!control) continue;
  icon(control, name);
  const caption = document.createElement('small');
  caption.textContent = label;
  control.append(caption);
}

function attachRailTooltips(container) {
  if (!container) return;
  const nativeInterest =
    'interestForElement' in HTMLButtonElement.prototype &&
    CSS.supports('position-area', 'inline-start');
  if (nativeInterest) {
    let idx = 0;
    for (const control of container.querySelectorAll(':scope > [title]')) {
      const text = control.getAttribute('title')?.trim();
      if (!text) continue;
      const tip = document.createElement('div');
      tip.id = `shell-rail-tip-${++idx}`;
      tip.className = 'rail-tooltip';
      tip.setAttribute('popover', 'hint');
      tip.textContent = text;
      const name = (control.getAttribute('aria-label') || control.textContent || '').trim();
      if (text !== name) {
        tip.setAttribute('role', 'tooltip');
        if (!control.hasAttribute('aria-describedby')) control.setAttribute('aria-describedby', tip.id);
      }
      control.setAttribute('interestfor', tip.id);
      control.removeAttribute('title');
      document.body.append(tip);
    }
    return;
  }
  const tip = document.createElement('div');
  tip.id = 'shell-rail-tooltip';
  tip.className = 'rail-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let active = null;
  const hide = () => {
    active = null;
    tip.hidden = true;
  };
  const show = (target) => {
    if (phone.matches) return;
    const text = target.dataset.railTip;
    if (!text) return;
    active = target;
    tip.textContent = text;
    tip.hidden = false;
    const rect = target.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const top = Math.max(8, Math.min(window.innerHeight - tipRect.height - 8, rect.top + (rect.height - tipRect.height) / 2));
    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.max(8, Math.round(rect.left - tipRect.width - 8))}px`;
  };
  for (const control of container.querySelectorAll(':scope > [title]')) {
    const text = control.getAttribute('title')?.trim();
    if (!text) continue;
    control.dataset.railTip = text;
    control.removeAttribute('title');
    control.addEventListener('pointerenter', () => show(control));
    control.addEventListener('pointerleave', hide);
    control.addEventListener('focus', () => show(control));
    control.addEventListener('blur', hide);
    control.addEventListener('click', hide);
  }
  window.addEventListener('scroll', hide, { passive: true });
  window.addEventListener('resize', () => active && show(active));
}
attachRailTooltips($('site-tools'));

const SETTINGS_KEY_RE = /^(?:arthub[.:]|gav:|majsoul:|bd2:|bd2mod:|nikke:|nikki:|azurlane|crosscore|riichicity|export-preferences:|viewer-playback:|png-export:|video-export:|color-scheme$)/;
const darkSchemeMedia = matchMedia('(prefers-color-scheme: dark)');

function readColorScheme() {
  try {
    const value = localStorage.getItem('color-scheme');
    if (value === 'light' || value === 'dark' || value === 'custom') return value;
    return (localStorage.getItem('arthub.theme-system') === '1' ? null : 'dark') || 'system';
  } catch {
    return 'dark';
  }
}

function writeColorScheme(value) {
  try {
    if (value === 'light' || value === 'dark' || value === 'custom') {
      localStorage.setItem('color-scheme', value);
      localStorage.removeItem('arthub.theme-system');
    } else {
      localStorage.setItem('arthub.theme-system', '1');
      localStorage.removeItem('color-scheme');
    }
  } catch {}
}

function bindLightDismiss(dialog) {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (event) => {
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (event) => {
    pressedOutside = dialog.matches(':modal') && outside(event);
  });
  dialog.addEventListener('pointerup', (event) => {
    if (pressedOutside && dialog.matches(':modal') && outside(event)) dialog.close();
    pressedOutside = false;
  });
}

export function setupPreferences(onChange, { getViewerActions, onCatalogLayoutChange }) {
  const defaults = {
    minimalMode: false,
    panelGlass: true,
    colorScheme: 'dark',
    lastBaseScheme: 'dark',
    customThemeBg: '',
    customThemeDim: 40,
    customThemeBlur: 4,
    accent: 'amber',
    accentCustom: '#8b5cf6',
    language: 'zh-CN',
    gameEntry: 'play',
    libraryEntry: 'browse',
    stagePanelEntry: 'collapsed',
    directoryView: 'list',
    sidebarView: 'list',
    density: 'standard',
    stageBg: 'checker',
    stageFraming: 'cover',
    defaultSpeed: '1',
    defaultLoop: true,
    autoOpeningMotion: true,
    defaultHintMode: 'dots',
    immersiveHideDots: true,
    wheelZoomSpeed: 'normal',
    fpsLimit: '0',
    pauseInBackground: true,
    autoResumeLast: false,
    muted: false,
    master: 80,
    volBgm: 100,
    volFx: 100,
    volVoice: 100,
    exportQuality: 'high',
    exportPngEdge: 4096,
    exportVideoEdge: 2560,
    exportVideoFps: 60,
    exportVideoBitrate: 16,
    exportTransparent: true,
  };
  const prefsKey = 'arthub.sitePrefs';
  const storedPrefs = readStorage(localStorage, prefsKey, null);
  // Only unversioned profiles used fit as their old default. A later manual
  // choice of fit is intentional and must survive the next launch.
  if (storedPrefs && typeof storedPrefs === 'object' && !Array.isArray(storedPrefs) && !storedPrefs.framingCoverV1) {
    if (storedPrefs.stageFraming === 'fit') storedPrefs.stageFraming = 'cover';
    storedPrefs.framingCoverV1 = true;
    writeStorage(localStorage, prefsKey, storedPrefs);
  }
  const prefs = { ...defaults, ...storedPrefs, framingCoverV1: true, colorScheme: readColorScheme() };
  const settings = $('settings'),
    form = settings.querySelector('form'),
    custom = $('custom-bg'),
    accentCustomInput = $('accent-custom-color'),
    accentCustomLabel = $('accent-custom-label'),
    customThemePanel = $('custom-theme-panel'),
    customThemeBgInput = $('custom-theme-bg'),
    customThemeBgHex = $('custom-theme-bg-hex'),
    customThemeBgClear = $('custom-theme-bg-clear'),
    customThemeImgPick = $('custom-theme-img-pick'),
    customThemeImgClear = $('custom-theme-img-clear'),
    customThemeImgInput = $('custom-theme-img-input'),
    customThemeImgStatus = $('custom-theme-img-status'),
    customThemeImgOpts = $('custom-theme-img-opts'),
    customThemeDimVal = $('custom-theme-dim-val'),
    customThemeBlurVal = $('custom-theme-blur-val'),
    customExportPanel = $('custom-export-panel'),
    backupStatus = $('backup-status'),
    localTexturesStatus = $('local-textures-status'),
    schemeHint = $('color-scheme-hint');
  const catalogTemplate = $('catalog-editor-template');
  const directoryEdit = $('directory-edit-toggle');
  const filtersToggle = $('filters-toggle');
  const viewerActions = $('settings-viewer-actions');
  const actionList = viewerActions.querySelector('.settings-action-list');
  let catalogEditor = null;
  let catalogTrigger = null;
  let settingsTrigger = null;
  let currentActions = [];
  let renderedActions = '';
  function updateSchemeHint() {
    if (!schemeHint) return;
    if (prefs.colorScheme === 'light') schemeHint.textContent = '固定日间浅色';
    else if (prefs.colorScheme === 'dark') schemeHint.textContent = '固定夜间深色';
    else if (prefs.colorScheme === 'custom') schemeHint.textContent = '自定义底色与图片背景';
    else schemeHint.textContent = darkSchemeMedia.matches ? '跟随系统（当前深色）' : '跟随系统（当前浅色）';
  }
  function syncCustomThemeUi() {
    const isCustom = prefs.colorScheme === 'custom';
    if (customThemePanel) customThemePanel.hidden = !isCustom;
    const hasBgColor = /^#[0-9a-f]{6}$/i.test(prefs.customThemeBg || '');
    if (customThemeBgHex) customThemeBgHex.textContent = hasBgColor ? prefs.customThemeBg.toUpperCase() : '未设置';
    if (customThemeBgClear) customThemeBgClear.hidden = !hasBgColor;
    if (customThemeDimVal) customThemeDimVal.textContent = `${Number(prefs.customThemeDim ?? 40)}%`;
    if (customThemeBlurVal) customThemeBlurVal.textContent = `${Number(prefs.customThemeBlur ?? 4)}px`;
    let hasImg = false;
    try { hasImg = !!localStorage.getItem('arthub.customThemeBgImage'); } catch {}
    if (customThemeImgClear) customThemeImgClear.hidden = !hasImg;
    if (customThemeImgOpts) customThemeImgOpts.hidden = !hasImg;
    if (customThemeImgStatus) customThemeImgStatus.textContent = hasImg ? '已设置背景图片' : '未设置图片';
  }
  if (customThemeBgClear) {
    customThemeBgClear.addEventListener('click', () => {
      prefs.customThemeBg = '';
      writeStorage(localStorage, prefsKey, prefs);
      syncCustomThemeUi();
      onChange(new Set(['colorScheme', 'customThemeBg']));
    });
  }
  if (customThemeImgPick && customThemeImgInput) {
    customThemeImgPick.addEventListener('click', () => customThemeImgInput.click());
    customThemeImgInput.addEventListener('change', () => {
      const file = customThemeImgInput.files && customThemeImgInput.files[0];
      customThemeImgInput.value = '';
      if (!file) return;
      if (customThemeImgStatus) customThemeImgStatus.textContent = '正在处理图片…';
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxW = 1920, maxH = 1080;
            const scale = Math.min(1, maxW / img.width, maxH / img.height);
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            cv.getContext('2d').drawImage(img, 0, 0, w, h);
            let dataUrl = cv.toDataURL('image/webp', 0.84);
            if (!dataUrl || !dataUrl.startsWith('data:image/webp')) dataUrl = cv.toDataURL('image/jpeg', 0.84);
            localStorage.setItem('arthub.customThemeBgImage', dataUrl);
            prefs.colorScheme = 'custom';
            const r = form.querySelector('input[name="colorScheme"][value="custom"]');
            if (r) r.checked = true;
            writeStorage(localStorage, prefsKey, prefs);
            writeColorScheme('custom');
            syncDependentFields();
            onChange(new Set(['colorScheme']));
          } catch {
            if (customThemeImgStatus) customThemeImgStatus.textContent = '图片保存失败（体积过大）';
          }
        };
        img.onerror = () => {
          if (customThemeImgStatus) customThemeImgStatus.textContent = '无法读取该图片';
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }
  if (customThemeImgClear) {
    customThemeImgClear.addEventListener('click', () => {
      try { localStorage.removeItem('arthub.customThemeBgImage'); } catch {}
      syncCustomThemeUi();
      onChange(new Set(['colorScheme']));
    });
  }
  function syncDependentFields() {
    const muted = !!form.elements.muted?.checked;
    for (const key of ['master', 'volBgm', 'volFx', 'volVoice']) {
      form.elements[key]?.closest('label')?.classList.toggle('setting-disabled', muted);
    }
    updateSchemeHint();
    syncCustomThemeUi();
    if (customExportPanel) customExportPanel.hidden = prefs.exportQuality !== 'custom';
  }
  function syncSharedStores(changed) {
    if (!changed || changed.has('colorScheme')) {
      writeColorScheme(prefs.colorScheme);
    }
    if (!changed || changed.has('defaultSpeed')) {
      writeStorage(localStorage, 'viewer-playback:speed', Number(prefs.defaultSpeed) || 1);
    }
    if (!changed || changed.has('autoOpeningMotion')) {
      try { localStorage.setItem('arthub.autoOpeningMotion', prefs.autoOpeningMotion ? '1' : '0'); } catch {}
    }
    if (!changed || changed.has('exportQuality') || changed.has('exportPngEdge') || changed.has('exportVideoEdge') || changed.has('exportVideoFps') || changed.has('exportVideoBitrate')) {
      if (prefs.exportQuality === 'custom') {
        const pngEdge = Math.max(256, Math.min(16384, Number(prefs.exportPngEdge) || 4096));
        const vidEdge = Math.max(320, Math.min(7680, Number(prefs.exportVideoEdge) || 2560));
        const vidFps = Math.max(1, Math.min(120, Math.round(Number(prefs.exportVideoFps) || 60)));
        const vidMbps = Math.max(1, Math.min(200, Number(prefs.exportVideoBitrate) || 16));
        writeStorage(localStorage, 'export-preferences:pngQuality', 'high');
        writeStorage(localStorage, 'png-export:sizeMode', 'custom');
        writeStorage(localStorage, 'png-export:edge', pngEdge);
        writeStorage(localStorage, 'export-preferences:animationQuality', 'custom');
        writeStorage(localStorage, 'video-export:videoEdge', vidEdge);
        writeStorage(localStorage, 'video-export:videoFps', vidFps);
        writeStorage(localStorage, 'video-export:videoBitrate', vidMbps);
      } else {
        writeStorage(localStorage, 'png-export:sizeMode', 'preset');
        writeStorage(localStorage, 'export-preferences:pngQuality', prefs.exportQuality);
        writeStorage(localStorage, 'export-preferences:animationQuality', prefs.exportQuality === 'lossless' ? 'ultra' : prefs.exportQuality);
      }
    }
    if (!changed || changed.has('exportTransparent')) {
      writeStorage(localStorage, 'export-preferences:pngTransparent', !!prefs.exportTransparent);
    }
  }
  function fillCatalogEditor() {
    if (!catalogEditor) return;
    const catalogFields = catalogEditor.elements;
    const fullPage = prefs.directoryView === 'legacy';
    const sidebar = fullPage ? prefs.sidebarView : prefs.directoryView;
    catalogFields.catalogLayout.value = fullPage ? 'legacy' : 'sidebar';
    catalogFields.sidebarView.value = sidebar === 'tiles' ? 'tiles' : 'list';
    catalogFields.density.value = prefs.density;
    const isList = !fullPage && sidebar !== 'tiles';
    catalogFields.density.disabled = isList;
    catalogFields.density.closest('label').classList.toggle('setting-disabled', isList);
  }
  function fillSettings() {
    for (const key of Object.keys(defaults)) {
      const el = form.elements[key];
      if (!el) continue;
      if (el instanceof RadioNodeList) {
        el.value = String(prefs[key] ?? defaults[key]);
      } else if (el.type === 'checkbox') {
        el.checked = !!prefs[key];
      } else if (
        key === 'stageBg' &&
        /^#[0-9a-f]{6}$/i.test(prefs[key]) &&
        ![...el.options].some((o) => o.value === prefs[key])
      ) {
        el.value = 'custom';
        custom.value = prefs[key];
      } else {
        el.value = String(prefs[key] ?? defaults[key]);
      }
    }
    $('volume-value').value = prefs.muted ? '已静音' : prefs.master + '%';
    if ($('vol-bgm-value')) $('vol-bgm-value').value = prefs.volBgm + '%';
    if ($('vol-fx-value')) $('vol-fx-value').value = prefs.volFx + '%';
    if ($('vol-voice-value')) $('vol-voice-value').value = prefs.volVoice + '%';
    if (accentCustomInput && /^#[0-9a-f]{6}$/i.test(prefs.accentCustom || '')) {
      accentCustomInput.value = prefs.accentCustom;
      if (accentCustomLabel) accentCustomLabel.style.setProperty('--swatch', prefs.accentCustom);
    }
    custom.hidden = form.elements.stageBg.value !== 'custom';
    syncDependentFields();
    fillCatalogEditor();
  }
  function persistSettings(previous) {
    const changed = new Set(Object.keys(defaults).filter((key) => previous[key] !== prefs[key]));
    writeStorage(localStorage, prefsKey, prefs);
    syncSharedStores(changed);
    onChange(changed);
  }
  function saveSettings(event) {
    const previous = { ...prefs };
    if (event?.target === form.elements.master && form.elements.muted?.checked) {
      form.elements.muted.checked = false;
    }
    if (event?.target === accentCustomInput && accentCustomInput) {
      const customRadio = form.querySelector('input[name="accent"][value="custom"]');
      if (customRadio) customRadio.checked = true;
      if (accentCustomLabel) accentCustomLabel.style.setProperty('--swatch', accentCustomInput.value);
    }
    const prevCustomBg = prefs.customThemeBg;
    for (const key of Object.keys(defaults)) {
      const el = form.elements[key];
      if (!el) continue;
      if (key === 'customThemeBg') continue; // only update customThemeBg when the user actually interacts with the color picker
      if (el instanceof RadioNodeList) prefs[key] = el.value || defaults[key];
      else if (el.type === 'checkbox') prefs[key] = !!el.checked;
      else prefs[key] = el.value;
    }
    if (event?.target === customThemeBgInput && customThemeBgInput && /^#[0-9a-f]{6}$/i.test(customThemeBgInput.value)) {
      prefs.customThemeBg = customThemeBgInput.value;
    } else {
      prefs.customThemeBg = prevCustomBg;
    }
    if (prefs.colorScheme === 'light' || prefs.colorScheme === 'dark' || prefs.colorScheme === 'system') {
      prefs.lastBaseScheme = prefs.colorScheme;
    }
    if (accentCustomInput && /^#[0-9a-f]{6}$/i.test(accentCustomInput.value)) {
      prefs.accentCustom = accentCustomInput.value;
      if (accentCustomLabel) accentCustomLabel.style.setProperty('--swatch', prefs.accentCustom);
    }
    custom.hidden = prefs.stageBg !== 'custom';
    if (!custom.hidden) prefs.stageBg = custom.value;
    prefs.master = Number(prefs.master);
    prefs.volBgm = Number(prefs.volBgm);
    prefs.volFx = Number(prefs.volFx);
    prefs.volVoice = Number(prefs.volVoice);
    prefs.customThemeDim = Number(prefs.customThemeDim ?? 40);
    prefs.customThemeBlur = Number(prefs.customThemeBlur ?? 4);
    prefs.exportPngEdge = Number(prefs.exportPngEdge) || 4096;
    prefs.exportVideoEdge = Number(prefs.exportVideoEdge) || 2560;
    prefs.exportVideoFps = Number(prefs.exportVideoFps) || 60;
    prefs.exportVideoBitrate = Number(prefs.exportVideoBitrate) || 16;
    $('volume-value').value = prefs.muted ? '已静音' : prefs.master + '%';
    if ($('vol-bgm-value')) $('vol-bgm-value').value = prefs.volBgm + '%';
    if ($('vol-fx-value')) $('vol-fx-value').value = prefs.volFx + '%';
    if ($('vol-voice-value')) $('vol-voice-value').value = prefs.volVoice + '%';
    syncDependentFields();
    persistSettings(previous);
  }
  function syncViewerActions() {
    currentActions = settings.open ? getViewerActions().filter((item) => item.label) : [];
    viewerActions.hidden = currentActions.length === 0;
    const signature = JSON.stringify(currentActions.map(({ label, checked, disabled }) =>
      [label, checked, disabled]
    ));
    if (signature === renderedActions) return;
    renderedActions = signature;
    const focused = document.activeElement?.dataset.settingsAction;
    const buttons = document.createDocumentFragment();
    currentActions.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'settings-action';
      button.dataset.settingsAction = String(index);
      button.disabled = !!item.disabled;
      button.textContent = item.label;
      if (typeof item.checked === 'boolean') button.setAttribute('aria-pressed', String(item.checked));
      button.onclick = () => {
        const action = currentActions[index];
        if (!action?.fn || action.disabled) return;
        if (!action.keepOpen) {
          settingsTrigger = null;
          settings.close();
        }
        action.fn();
        if (action.keepOpen) syncViewerActions();
      };
      buttons.append(button);
    });
    actionList.replaceChildren(buttons);
    if (focused !== undefined) actionList.querySelector('[data-settings-action="' + focused + '"]')?.focus({ preventScroll: true });
  }
  function toggleSettings(trigger) {
    if (settings.open) {
      settings.close();
      return;
    }
    closeCatalogEditor();
    settingsTrigger = trigger;
    fillSettings();
    if (backupStatus) backupStatus.textContent = '';
    if (localTexturesStatus) localTexturesStatus.textContent = '';
    const inWorkspace = document.body.classList.contains('in-workspace');
    // Let the toolbar handle its own click before a native light dismiss can run.
    settings.setAttribute('closedby', inWorkspace ? 'closerequest' : 'any');
    if (inWorkspace) settings.show();
    else settings.showModal();
    settings.scrollTop = 0;
    syncViewerActions();
    onChange(new Set(['dialog']));
  }
  function closeCatalogEditor(restoreFocus = false) {
    if (!catalogEditor) return;
    const trigger = catalogTrigger;
    catalogEditor.remove();
    catalogEditor = catalogTrigger = null;
    trigger.removeEventListener('keydown', dismissCatalogEditor);
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-controls');
    if (restoreFocus && trigger.getClientRects().length) trigger.focus({ preventScroll: true });
  }
  function dismissCatalogEditor(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeCatalogEditor(true);
  }
  function saveCatalogEditor(event) {
    const catalogFields = event.currentTarget.elements;
    const previous = { ...prefs };
    prefs.sidebarView = catalogFields.sidebarView.value;
    const fullPage = catalogFields.catalogLayout.value === 'legacy';
    prefs.directoryView = fullPage ? 'legacy' : prefs.sidebarView;
    prefs.density = catalogFields.density.value;
    const layoutChanged = fullPage !== (previous.directoryView === 'legacy');
    if (layoutChanged) closeCatalogEditor();
    else fillCatalogEditor();
    persistSettings(previous);
    if (layoutChanged) onCatalogLayoutChange();
  }
  function toggleCatalogEditor(trigger) {
    const expanded = trigger === catalogTrigger;
    closeCatalogEditor();
    if (expanded) return;
    const heading = trigger.closest('.list-heading, .grid-head');
    if (!heading) return;
    if (settings.open) settings.close();
    if (trigger === directoryEdit && !$('list-options').hidden) filtersToggle.click();
    catalogEditor = trigger.ownerDocument.importNode(catalogTemplate.content.firstElementChild, true);
    catalogTrigger = trigger;
    catalogEditor.setAttribute('aria-labelledby', trigger.id);
    catalogEditor.addEventListener('change', saveCatalogEditor);
    catalogEditor.addEventListener('keydown', dismissCatalogEditor);
    trigger.addEventListener('keydown', dismissCatalogEditor);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', catalogEditor.id);
    fillCatalogEditor();
    heading.after(catalogEditor);
  }
  for (const button of document.querySelectorAll('[data-settings]')) button.onclick = () => toggleSettings(button);
  directoryEdit.onclick = () => toggleCatalogEditor(directoryEdit);
  filtersToggle.addEventListener('click', () => closeCatalogEditor());
  bindLightDismiss(settings);
  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !settings.open || settings.matches(':modal') ||
        event.target.closest('#settings, [data-settings]')) return;
    settingsTrigger = null;
    settings.close();
  }, true);
  settings.addEventListener('close', () => {
    if (settings.open) return;
    settings.returnValue = '';
    syncViewerActions();
    onChange(new Set(['dialog']));
    if (!catalogEditor && settingsTrigger?.getClientRects().length) settingsTrigger.focus({ preventScroll: true });
    settingsTrigger = null;
  });
  for (const key of ['master', 'volBgm', 'volFx', 'volVoice']) {
    form.elements[key]?.addEventListener('input', saveSettings);
  }
  form.addEventListener('change', saveSettings);
  window.addEventListener('storage', event => {
    if (event.key === 'color-scheme' || event.key === 'arthub.theme-system') {
      prefs.colorScheme = readColorScheme();
      fillSettings();
      onChange(new Set(['colorScheme']));
      return;
    }
    if (event.key && event.key !== prefsKey) return;
    Object.assign(prefs, defaults, readStorage(localStorage, prefsKey, {}), { colorScheme: readColorScheme() });
    fillSettings();
    onChange(new Set(Object.keys(defaults)));
  });
  darkSchemeMedia.addEventListener('change', () => {
    updateSchemeHint();
    onChange(new Set(['colorScheme']));
  });
  window.addEventListener('arthub-volume-change', () => {
    const latest = readStorage(localStorage, prefsKey, {});
    const nextMuted = !!latest.muted;
    const nextMaster = Number.isFinite(latest.master) ? latest.master : defaults.master;
    const nextBgm = Number.isFinite(latest.volBgm) ? latest.volBgm : defaults.volBgm;
    const nextFx = Number.isFinite(latest.volFx) ? latest.volFx : defaults.volFx;
    const nextVoice = Number.isFinite(latest.volVoice) ? latest.volVoice : defaults.volVoice;
    if (
      prefs.muted === nextMuted &&
      prefs.master === nextMaster &&
      prefs.volBgm === nextBgm &&
      prefs.volFx === nextFx &&
      prefs.volVoice === nextVoice
    ) return;
    prefs.muted = nextMuted;
    prefs.master = nextMaster;
    prefs.volBgm = nextBgm;
    prefs.volFx = nextFx;
    prefs.volVoice = nextVoice;
    fillSettings();
  });
  const ltCount = $('local-textures-count');
  const ltImport = $('local-textures-import');
  const ltImportDir = $('local-textures-import-dir');
  const ltClear = $('local-textures-clear');
  const ltFile = $('local-textures-file');
  const ltFolder = $('local-textures-folder');
  const ltListWrap = $('local-textures-list-wrap');
  const ltList = $('local-textures-list');
  let ltPromise = null;
  const ensureLocalTextures = () => (ltPromise ||= import('./local-textures.mjs')
    .then(async (mod) => {
      const api = mod.localTextures || mod.default;
      await api.init();
      return api;
    }));
  const renderLocalTexturesList = (items) => {
    if (ltCount) ltCount.textContent = String(items.length);
    if (!ltListWrap || !ltList) return;
    ltListWrap.hidden = items.length === 0;
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const li = document.createElement('li');
      li.textContent = item.name;
      frag.append(li);
    }
    ltList.replaceChildren(frag);
  };
  const refreshOpenViewer = () => {
    const frame = document.querySelector('#frame-host iframe');
    try { frame?.contentWindow?.location.reload(); } catch {}
  };
  const syncLocalTexturesCount = async () => {
    try {
      const api = await ensureLocalTextures();
      renderLocalTexturesList(api.list());
      return api;
    } catch {
      return null;
    }
  };
  void syncLocalTexturesCount().then((api) => {
    api?.watch?.(() => {
      renderLocalTexturesList(api.list());
    });
  });
  const handleLocalImport = async (input) => {
    const files = [...(input?.files || [])];
    if (input) input.value = '';
    if (!files.length) return;
    try {
      if (localTexturesStatus) localTexturesStatus.textContent = '正在导入…';
      const api = await ensureLocalTextures();
      const result = await api.save(files);
      renderLocalTexturesList(api.list());
      if (localTexturesStatus) {
        if (result.unsupportedArchive && !result.saved) {
          localTexturesStatus.textContent = '暂不支持 .rar/.7z，请解压后点「导入文件夹」或打包为 .zip';
        } else {
          const extra = [
            result.skipped ? `忽略 ${result.skipped} 个` : '',
            result.unsupportedArchive ? `不支持 ${result.unsupportedArchive} 个 .rar/.7z` : '',
          ].filter(Boolean).join('，');
          localTexturesStatus.textContent = `已导入 ${result.saved} 个文件${extra ? `（${extra}）` : ''}`;
        }
      }
      if (result.saved > 0) refreshOpenViewer();
    } catch (error) {
      if (localTexturesStatus) localTexturesStatus.textContent = `导入失败：${error.message || '请重试'}`;
    }
  };
  ltImport?.addEventListener('click', () => ltFile?.click());
  ltImportDir?.addEventListener('click', () => ltFolder?.click());
  ltFile?.addEventListener('change', () => handleLocalImport(ltFile));
  ltFolder?.addEventListener('change', () => handleLocalImport(ltFolder));
  ltClear?.addEventListener('click', async () => {
    try {
      if (localTexturesStatus) localTexturesStatus.textContent = '正在清空…';
      const api = await ensureLocalTextures();
      await api.clear();
      renderLocalTexturesList([]);
      if (localTexturesStatus) localTexturesStatus.textContent = '已清除本地替换，已恢复原始贴图';
      refreshOpenViewer();
    } catch (error) {
      if (localTexturesStatus) localTexturesStatus.textContent = `清空失败：${error.message || '请重试'}`;
    }
  });
  $('export-backup')?.addEventListener('click', () => {
    const storage = {};
    let count = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !SETTINGS_KEY_RE.test(key)) continue;
        const value = localStorage.getItem(key);
        if (value == null) continue;
        if (key === 'color-scheme') {
          if (value !== 'light' && value !== 'dark') continue;
        } else {
          try { JSON.parse(value); } catch { continue; }
        }
        storage[key] = value;
        count++;
      }
    } catch {}
    const payload = { version: 1, exportedAt: new Date().toISOString(), storage };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arthub-settings-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (backupStatus) backupStatus.textContent = `已导出 ${count} 项本地数据`;
  });
  const importInput = $('import-backup-file');
  $('import-backup')?.addEventListener('click', () => importInput?.click());
  importInput?.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const storage = data?.storage;
      if (!storage || typeof storage !== 'object' || Array.isArray(storage)) {
        throw new Error('无效的备份文件格式');
      }
      let count = 0;
      for (const [key, value] of Object.entries(storage)) {
        if (!SETTINGS_KEY_RE.test(key) || typeof value !== 'string') continue;
        if (key === 'color-scheme') {
          if (value !== 'light' && value !== 'dark') continue;
        } else {
          try { JSON.parse(value); } catch { continue; }
        }
        localStorage.setItem(key, value);
        count++;
      }
      Object.assign(prefs, defaults, readStorage(localStorage, prefsKey, {}), { colorScheme: readColorScheme() });
      fillSettings();
      onChange(new Set(Object.keys(defaults)));
      if (backupStatus) backupStatus.textContent = `已恢复 ${count} 项本地数据`;
    } catch (error) {
      if (backupStatus) backupStatus.textContent = `导入失败：${error.message || '请检查 JSON 文件'}`;
    }
  });
  $('reset-settings').onclick = () => {
    const previous = { ...prefs };
    Object.assign(prefs, defaults);
    fillSettings();
    persistSettings(previous);
    if (backupStatus) backupStatus.textContent = '已恢复默认设置';
  };
  settings.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    settings.close();
  });
  return { prefs, toggleSettings, toggleCatalogEditor, closeCatalogEditor, syncViewerActions };
}
for (const button of document.querySelectorAll('.feedback [data-copy], .community-bar [data-copy]')) {
  button.onclick = async () => {
    const value = button.querySelector('.community-value, span');
    let copied = false;
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(value.textContent); copied = true; } catch {}
    }
    if (!copied) {
      const field = document.createElement('textarea');
      field.value = value.textContent;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;left:0;top:0;opacity:0;';
      document.body.append(field);
      field.select();
      try { copied = document.execCommand('copy'); } catch {}
      field.remove();
      button.focus({ preventScroll: true });
    }
    if (!copied) {
      const range = document.createRange();
      range.selectNodeContents(value);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    $('feedback-copy-status').textContent = copied ? '已复制' : '已选中，可手动复制';
  };
}
