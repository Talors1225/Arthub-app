/* Shared stage geometry and compact controls. Original skeletons remain untouched. */
(() => {
  'use strict';
  const K = window.SpineKit;
  K.workspacePhone = matchMedia('(max-width: 720px) and (orientation: portrait), (max-width: 520px)');
  K.stageZoom = {
    min: 0.1,
    max: 32,
    step: 1.25,
    clamp(scale, fit = 1) {
      const base = Number.isFinite(fit) && fit > 0 ? fit : 1;
      return Math.min(base * this.max, Math.max(base * this.min, scale));
    },
    wheel(delta) {
      return Math.exp(Math.max(-0.35, Math.min(0.35, -delta * 0.0015)));
    },
  };
  const byId = id => document.getElementById(id);
  K.stageFitControl = () => ['fit', 'zFit', 'zPct', 'btnFit', 'zReset'].map(byId).find(Boolean);
  // 工具面板分区收起：统一使用 details.arthub-ui-section，状态写入 arthub.ui.sections.v1
  K.initUiSections = (root = document) => {
    const storeKey = 'arthub.ui.sections.v1';
    let states = {};
    try { states = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch {}
    const titleOf = (details) => {
      if (details.dataset.title) return String(details.dataset.title);
      const node = details.querySelector(':scope > summary');
      return node ? String(node.textContent || '').replace(/[›‹]/g, '').trim() : '';
    };
    const applyEverywhere = (title, open, except) => {
      document.querySelectorAll('details.arthub-ui-section').forEach((item) => {
        if (item === except) return;
        if (titleOf(item) !== title) return;
        if (item.open !== !!open) item.open = !!open;
      });
    };
    (root || document).querySelectorAll('details.arthub-ui-section').forEach((details) => {
      if (details.dataset.uiSectionReady === '1') return;
      details.dataset.uiSectionReady = '1';
      const title = titleOf(details);
      const key = 'ui:' + title;
      if (Object.prototype.hasOwnProperty.call(states, key)) details.open = !!states[key];
      details.addEventListener('toggle', () => {
        try {
          const next = JSON.parse(localStorage.getItem(storeKey) || '{}') || {};
          next[key] = !!details.open;
          localStorage.setItem(storeKey, JSON.stringify(next));
        } catch {}
        try {
          window.dispatchEvent(new CustomEvent('arthub-section-state', { detail: { key, open: !!details.open } }));
        } catch {}
        applyEverywhere(title, details.open, details);
      });
    });
    return (root || document).querySelectorAll('details.arthub-ui-section').length;
  };
  try {
    window.addEventListener('storage', (event) => {
      if (!event || event.key !== 'arthub.ui.sections.v1') return;
      let states = {};
      try { states = JSON.parse(event.newValue || '{}') || {}; } catch { return; }
      document.querySelectorAll('details.arthub-ui-section').forEach((details) => {
        const summary = details.querySelector(':scope > summary');
        const title = details.dataset.title || (summary ? String(summary.textContent || '').replace(/[›‹]/g, '').trim() : '');
        const key = 'ui:' + title;
        if (Object.prototype.hasOwnProperty.call(states, key) && details.open !== !!states[key]) details.open = !!states[key];
      });
    });
  } catch {}
  function mountZoomHud() {
    if (K.inWorkspace) return;
    const source = byId('zPct');
    const actions = [byId('zOut'), byId('zIn'), K.stageFitControl()];
    if (!source || actions.some(button => !button)) return;
    const hud = document.createElement('div');
    hud.className = 'stage-zoom-hud';
    hud.setAttribute('role', 'group');
    hud.setAttribute('aria-label', '舞台缩放');
    const readout = document.createElement('output');
    const buttons = ['−', '+', '复位'].map((label, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = ['缩小', '放大', '复位视图'][i];
      button.setAttribute('aria-label', button.title);
      button.onclick = () => actions[i].click();
      return button;
    });
    hud.append(buttons[0], readout, buttons[1], buttons[2]);
    document.body.append(hud);
    let timer;
    const show = () => {
      hud.classList.add('zoom-active');
      clearTimeout(timer);
      timer = setTimeout(() => hud.classList.remove('zoom-active'), 1800);
    };
    function update() {
      const current = source.textContent.trim();
      const label = /^\d+%$/.test(current) ? current : '100%';
      if (readout.textContent !== label) { readout.textContent = label; show(); }
      buttons.forEach((button, i) => { button.disabled = !!actions[i].disabled; });
      hud.hidden = buttons[0].disabled && buttons[1].disabled;
    }
    document.getElementById('stage')?.addEventListener('pointermove', show, { passive: true });
    const observer = new MutationObserver(update);
    const disabledOnly = { attributes: true, attributeFilter: ['disabled'] };
    observer.observe(source, { ...disabledOnly, childList: true, subtree: true, characterData: true });
    for (const action of actions) if (action !== source) observer.observe(action, disabledOnly);
    update();
  }
  K.stageColor = value => {
    const raw = String(value || '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(raw)) return '#' + [...raw].map(c => c + c).join('').toLowerCase();
    return /^[0-9a-f]{6}$/i.test(raw) ? '#' + raw.toLowerCase() : null;
  };
  // The renderer and exporter continue to read the same per-viewer preference.
  K.createStageBackground = ({ stage, read, write, onChange, sceneBackground } = {}) => {
    const presets = [['深空', '#0f1218'], ['纯黑', '#000000'], ['石墨', '#1f242e'], ['浅灰', '#b9bec7'], ['棋盘(透明)', 'checker']];
    const saved = read?.();
    let value = saved === 'checker' ? saved : K.stageColor(saved) || 'checker';
    const paint = () => {
      stage.classList.toggle('checker', value === 'checker'); stage.dataset.stageBackground = value;
      const [dark, light] = K.checkerColors;
      stage.style.background = value === 'checker' ? `repeating-conic-gradient(${dark} 0% 25%,${light} 0% 50%) 0 0 / 20px 20px` : value;
      onChange?.(value);
    };
    const update = (next, persist) => {
      const normalized = next === 'checker' ? next : K.stageColor(next);
      if (!normalized) return false;
      value = normalized;
      if (persist) write?.(value);
      paint(); return true;
    };
    const set = next => update(next, true);
    let currentPanel;
    function refreshControls() {
      if (!currentPanel) return;
      const original = currentPanel.querySelector('[data-picture-original]');
      const scene = currentPanel.querySelector('[data-picture-scene]');
      if (!original || !scene) return;
      const framing = K.stageFramingMenuItem?.();
      const hasCrop = !!K.crop?.saved();
      const originalOnly = document.documentElement.dataset.framing === 'original';
      original.textContent = framing || originalOnly ? '原始画面（未裁切）' : '恢复默认画幅';
      original.hidden = !framing && !hasCrop && !originalOnly;
      original.disabled = !hasCrop && (framing?.disabled ?? true);
      original.setAttribute('aria-pressed', String(!hasCrop && !!(framing?.checked || originalOnly)));
      const visible = sceneBackground?.visible();
      scene.hidden = visible == null;
      scene.setAttribute('aria-pressed', String(visible === true));
    }

    const fx = K.stageEffects || (typeof K.createStageEffects === 'function' ? K.createStageEffects({ stageEl: stage }) : null);
    const mount = pop => {
      pop.innerHTML = '<div class="col stage-background-options">'
        + '<details class="arthub-ui-section" data-title="画幅与画面" open><summary><span class="arthub-ui-section-title">画幅与画面</span><span class="arthub-ui-chevron" aria-hidden="true">›</span></summary><div class="arthub-ui-section-body">'
        + '<div class="picture-framing"><button type="button" data-picture-original>原始画面（未裁切）</button></div><div class="picture-background"><button type="button" data-picture-scene title="显示或隐藏原始场景背景">原始场景背景</button></div>'
        + '</div></details>'
        + '<details class="arthub-ui-section" data-title="背景颜色" open><summary><span class="arthub-ui-section-title">背景颜色</span><span class="arthub-ui-chevron" aria-hidden="true">›</span></summary><div class="arthub-ui-section-body">'
        + '<div class="stage-background-options-title">背景预设</div><div class="stage-background-presets" role="group" aria-label="背景预设"></div>'
        + '<label for="stage-bg-hex" class="stage-background-label">自定义颜色</label><div class="stage-background-custom"><input type="color" aria-label="选择背景颜色">'
        + '<input id="stage-bg-hex" type="text" class="text-input" aria-label="背景色号" placeholder="#RRGGBB" maxlength="7" spellcheck="false" autocapitalize="off" autocomplete="off">'
        + '<button type="button" class="stage-background-apply">应用</button></div>'
        + '<p class="stage-background-message" role="status">支持 #RGB 或 #RRGGBB。</p><button type="button" class="stage-background-reset">恢复默认背景</button>'
        + '</div></details></div>';
      K.initUiSections(pop);
      const picker = pop.querySelector('input[type=color]'), text = pop.querySelector('input[type=text]'), message = pop.querySelector('.stage-background-message');
      currentPanel = pop.querySelector('.stage-background-options');
      const framingGroup = currentPanel.querySelector('.picture-framing');
      K.crop?.attach(framingGroup, refreshControls);
      currentPanel.querySelector('[data-picture-original]').onclick = () => {
        const item = K.stageFramingMenuItem?.();
        if (K.crop?.saved()) {
          K.crop.useOriginal();
          if (item && !item.checked) item.fn();
          else K.framing.refresh();
        } else if (item && !item.disabled) item.fn();
        refreshControls();
      };
      currentPanel.querySelector('[data-picture-scene]').onclick = () => {
        sceneBackground?.toggle();
        refreshControls();
      };
      refreshControls();
      const row = pop.querySelector('.stage-background-presets'), buttons = [];
      const refresh = () => {
        picker.value = text.value = value === 'checker' ? '#000000' : value;
        text.removeAttribute('aria-invalid');
        for (const [button, color] of buttons) { button.classList.toggle('on', color === value); button.setAttribute('aria-pressed', String(color === value)); }
      };
      for (const [label, color] of presets) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
        if (K.inWorkspace) {
          if (color === 'checker') button.classList.add('checker-swatch');
          else button.style.setProperty('--swatch', color);
        }
        button.onclick = () => { set(color); refresh(); message.textContent = color === 'checker' ? 'PNG 可保留透明背景，视频会显示棋盘格。' : '背景已应用，导出时沿用此颜色。'; };
        buttons.push([button, color]); row.append(button);
      }
      picker.oninput = () => { set(picker.value); refresh(); message.textContent = '背景已应用，导出时沿用此颜色。'; };
      const apply = () => {
        if (!set(text.value)) { text.setAttribute('aria-invalid', 'true'); message.textContent = '请输入有效色号，例如 #3A6EA5。'; return; }
        refresh(); message.textContent = '背景已应用，导出时沿用此颜色。';
      };
      text.oninput = () => { text.removeAttribute('aria-invalid'); };
      text.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); apply(); } };
      pop.querySelector('.stage-background-apply').onclick = apply;
      pop.querySelector('.stage-background-reset').onclick = () => { set('checker'); refresh(); message.textContent = '已恢复默认背景。'; };
      refresh();
      const stageFx = K.stageEffects || fx;
      // 统一挂载入口：优先使用公共模块 interaction-viewer-tools.js 提供的 mountVisualEffects，
      // fated 等未加载该模块的引擎再回退到 stage-effects 的 mount（同样包一层统一容器，保证面板结构一致）。
      if (typeof K.mountVisualEffects === 'function') {
        K.mountVisualEffects(currentPanel);
      } else if (stageFx && typeof stageFx.mount === 'function') {
        const wrap = document.createElement('div');
        wrap.className = 'arthub-visual-panel';
        wrap.dataset.visualPanel = '1';
        currentPanel.appendChild(wrap);
        stageFx.mount(wrap);
      }
      // Keep the mounted controls alive while switching groups. The effects
      // module can rebuild them when importing a preset, so target sections in CSS.
      if (document.body.classList.contains('pack-viewer-body') &&
          currentPanel.querySelectorAll('.arthub-fx-section').length === 3) {
        const options = currentPanel;
        const selector = document.createElement('div');
        selector.setAttribute('role','group');
        selector.setAttribute('aria-label','画面工具');
        selector.className = 'picture-tabs';
        const choose = tab => {
          options.dataset.pictureTab = tab;
          for (const b of selector.children) b.setAttribute('aria-pressed', String(b.dataset.section === tab));
          (options.querySelector('.output-scroll') || pop).scrollTop = 0;
        };
        for (const [key, text] of [['base','画幅与背景'], ['filter','滤镜'], ['overlay','特效']]) {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = text;
          b.dataset.section = key;
          b.onclick = () => choose(key);
          selector.append(b);
        }
        options.prepend(selector);
        choose('base');
      }
    };
    paint();
    const control = { get: () => value, set, mount, refreshControls };
    if (K.inWorkspace) K.stageBackground = {
      applyPreference: next => update(next === 'native' ? read?.() || '#000000' : next, false),
    };
    return control;
  };
  K.bindStageShortcuts = () => {
    const activate = id => { const node = document.getElementById(id); if (!node || node.disabled || node.hidden) return false; node.click(); return true; };
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.isComposing) return;
      if (event.target.closest?.('input,textarea,select,[contenteditable="true"],[role="tab"],.ctx-menu,.arthub-tool-popup,.theme-palette,[role="dialog"]')) return;
      if (document.querySelector('dialog[open],.export-progress,#kPal.open,.part-confirmation,.ctx-menu,.theme-palette') || document.body.dataset.viewerExporting === 'true') return;
      const key = event.key.toLowerCase(), panel = document.getElementById('floatPanel'), library = document.getElementById('gridView');
      // The pack catalog owns its search, selection and move sheet. In
      // particular, Escape must dismiss those before returning to the stage.
      if (library?.matches('.pack-library.open')) return;
      let action;
      if (key === 'escape') {
        if (document.querySelector('.ctx-menu,.theme-palette,.stage-popup.arthub-tool-popup:not([style*="display: none"])')) return;
        if (panel?.classList.contains('open')) action = () => panel.querySelector('[data-panel-close],#panel-close')?.click();
        else if (K.inWorkspace && document.querySelector('#playbar:not(.collapsed)')) action = () => activate('sitePlaybackClose');
        else if (library?.classList.contains('open')) action = () => activate('gridClose') || K.navigation.closeLibrary?.();
        else if (document.body.classList.contains('immersive') || document.body.classList.contains('viewer-immersive')) action = () => activate('immersiveExit');
      } else if (key === 'g') action = () => library?.classList.contains('open') ? (activate('gridClose') || K.navigation.closeLibrary?.()) : K.navigation.requestLibrary();
      else if (!library?.classList.contains('open')) {
        if (key === ' ' && !event.target.closest?.('button,a,summary,[role="button"],[role="tab"]')) action = () => activate('pbPlay');
        else if (key === 'f') action = () => activate(K.stageFitControl()?.id);
        else if (key === 's') action = () => K.navigation.toggleFavorite?.();
        else if (key === 'i') action = () => document.body.classList.contains('immersive') || document.body.classList.contains('viewer-immersive') ? activate('immersiveExit') : activate('btnPresetImmersive');
        else if (key === '+' || key === '=') action = () => activate('zIn');
        else if (key === '-') action = () => activate('zOut');
        else if (key === 'arrowleft' || (key === 'p' && library?.classList.contains('pack-library'))) action = () => K.navigation.step?.(-1);
        else if (key === 'arrowright' || (key === 'n' && library?.classList.contains('pack-library'))) action = () => K.navigation.step?.(1);
      }
      if (action) { event.preventDefault(); event.stopImmediatePropagation(); action(); }
    }, true);
  };
  // Stage movement is separate from game gestures. A short tap still reaches the model.
  K.createStagePan = ({ stage, button, modeSelect, accepts, ready, move, tap, interactiveButton = false, onModeChange }) => {
    let mode = 'pan', pointer = null;
    const consume = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    const cancel = () => {
      const down = pointer; pointer = null; delete stage.dataset.panDragging;
      if (down && stage.hasPointerCapture?.(down.id)) { try { stage.releasePointerCapture(down.id); } catch {} }
    };
    const setMode = value => {
      cancel(); mode = value === 'interact' ? 'interact' : 'pan';
      stage.dataset.panMode = mode;
      if (modeSelect) modeSelect.value = mode;
      button.setAttribute('aria-pressed', String(interactiveButton ? mode === 'interact' : mode === 'pan'));
      button.title = interactiveButton ? (mode === 'pan' ? '开启拖动互动（轻点仍可互动）' : '关闭拖动互动（轻点仍可互动）') : (mode === 'pan' ? '拖动画面：拖动移动，轻点互动；点击切换为模型互动' : '模型互动：拖动触发原有互动；点击切换为拖动画面');
      button.setAttribute('aria-label', button.title);
      button.setAttribute('data-action-label', interactiveButton ? (mode === 'pan' ? '互动' : '互动中') : (mode === 'pan' ? '拖动' : '互动'));
      K.setUiIcon(button, interactiveButton ? 'interact' : 'move');
      onModeChange?.(mode);
    };
    button.addEventListener('click', () => setMode(mode === 'pan' ? 'interact' : 'pan'));
    modeSelect?.addEventListener('change', () => setMode(modeSelect.value));
    stage.addEventListener('pointerdown', event => {
      if (stage.dataset.pinching === 'true' || !accepts(event.target) || mode !== 'pan' || event.button !== 0 || !ready() || ['part-editing', 'pose'].includes(stage.dataset.clickMode)) return;
      consume(event);
      // Pointer capture prevents the browser from blurring the previous field.
      // Return keyboard control to the canvas after leaving drawer controls.
      const focused = document.activeElement;
      if (focused?.closest('#workspace-tools,#toolStrip,#siteMobileDock')) focused.blur();
      if (pointer) {
        if (event.isPrimary) cancel();
        else return;
      }
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, at: performance.now(), moved: false };
      try { stage.setPointerCapture(event.pointerId); } catch {}
    }, true);
    const update = event => {
      if (!pointer || pointer.id !== event.pointerId) return;
      const d = K.normalizeDragPoint
        ? K.normalizeDragPoint(event.clientX - pointer.startX, event.clientY - pointer.startY, stage)
        : { x: event.clientX - pointer.startX, y: event.clientY - pointer.startY };
      if (!pointer.moved && Math.hypot(d.x, d.y) < 10) return;
      pointer.moved = true; stage.dataset.panDragging = 'true';
      if (event.clientX !== pointer.x || event.clientY !== pointer.y) move(event.clientX - pointer.x, event.clientY - pointer.y);
      pointer.x = event.clientX; pointer.y = event.clientY;
    };
    stage.addEventListener('pointermove', event => {
      if (!pointer || pointer.id !== event.pointerId) return;
      if (stage.dataset.pinching === 'true') { cancel(); return; }
      consume(event); if (ready()) update(event); else cancel();
    }, true);
    stage.addEventListener('pointerup', event => {
      if (!pointer || pointer.id !== event.pointerId) return;
      if (stage.dataset.pinching === 'true') { cancel(); return; }
      consume(event); if (ready()) update(event);
      const down = pointer; cancel();
      if (ready() && !down.moved && performance.now() - down.at < 500 && !K.dismissPhoneDrawerOnTap?.()) tap(event);
    }, true);
    stage.addEventListener('pointercancel', event => {
      if (pointer?.id === event.pointerId) { consume(event); cancel(); }
    }, true);
    stage.addEventListener('lostpointercapture', event => { if (pointer?.id === event.pointerId) cancel(); });
    window.addEventListener('blur', cancel);
    setMode('pan');
    return { cancel, setMode };
  };
  const visible = element => {
    if (!element) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  };
  // Authored Live2D canvases can have asymmetric padding or art outside their
  // nominal dimensions. Fit actual visible geometry once, without per-frame jitter.
  K.live2DViewBounds = (internal, natural, hitIds = [], complete = false) => {
    const core = internal.coreModel.getModel(), excluded = new Set(hitIds);
    // Around 1:1, aspect alone cannot separate a portrait from a scene.
    // Look for one visible mesh reaching all four canvas corners. Do not
    // combine unrelated parts of a character or apply this to upright models.
    const checkBackdrop = !complete && natural.width >= natural.height * .95 && natural.height > 0;
    let hasBackdrop = false;
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for (let i=0;i<core.drawables.ids.length;i++) {
      if (excluded.has(core.drawables.ids[i]) || core.drawables.opacities[i]<=.001 || !core.drawables.indices[i].length || !internal.coreModel.getDrawableDynamicFlagIsVisible(i)) continue;
      const vertices=internal.getDrawableVertices(i); let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      let corners = 0;
      for(let j=0;j<vertices.length;j+=2) {
        const p=internal.localTransform.apply({x:vertices[j],y:vertices[j+1]});
        x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);
        if (checkBackdrop && !hasBackdrop) {
          const edge = p.x < natural.width * .04 ? 1 : p.x > natural.width * .96 ? 2 : 0;
          if (p.y < natural.height * .04) corners |= edge;
          if (p.y > natural.height * .96) corners |= edge << 2;
          if (corners === 15) hasBackdrop = true;
        }
      }
      // Oversized backdrop / outer matte meshes (e.g. Azur Lane Live2D surround meshes)
      // must not dwarf the authored Cubism canvas [0, 0, natural.width, natural.height].
      if(!complete && (x1-x0>natural.width*1.4 || y1-y0>natural.height*1.4)) { x0=Math.max(0,x0);y0=Math.max(0,y0);x1=Math.min(natural.width,x1);y1=Math.min(natural.height,y1); }
      if(x1>x0 && y1>y0) { minX=Math.min(minX,x0);minY=Math.min(minY,y0);maxX=Math.max(maxX,x1);maxY=Math.max(maxY,y1); }
    }
    if(!(maxX>minX && maxY>minY))return {width:natural.width,height:natural.height,x:natural.width/2,y:natural.height/2};
    // If off-canvas surround/matte drawables still stretch the combined bounds far beyond
    // the authored Cubism stage canvas, clamp the default framing back to the authored canvas.
    if(!complete && natural.width>0 && natural.height>0 && ((maxX-minX)>natural.width*1.35 || (maxY-minY)>natural.height*1.35)) {
      const cx0=Math.max(0,minX),cy0=Math.max(0,minY),cx1=Math.min(natural.width,maxX),cy1=Math.min(natural.height,maxY);
      if(cx1>cx0 && cy1>cy0) { minX=cx0;minY=cy0;maxX=cx1;maxY=cy1; }
      else { minX=0;minY=0;maxX=natural.width;maxY=natural.height; }
    }
    return {width:maxX-minX,height:maxY-minY,x:(minX+maxX)/2,y:(minY+maxY)/2,hasBackdrop};
  };
  const stageInsetIds = ['toolStrip', 'siteMobileDock', 'status'];
  K.stageViewArea = canvas => {
    const rect = canvas.getBoundingClientRect();
    let left = rect.left + 12, right = rect.right - 12;
    let top = rect.top + 12, bottom = rect.bottom - 12;
    if (!document.body.classList.contains('immersive') && !document.body.classList.contains('viewer-immersive') && !document.documentElement.classList.contains('arthub-embedded')) {
      const phone = K.inWorkspace ? K.workspacePhone.matches : matchMedia('(max-width: 720px)').matches;
      if (phone && K.inWorkspace) {
        const navigation = window.frameElement?.ownerDocument.getElementById('context-nav');
        if (navigation) top = Math.max(top, navigation.getBoundingClientRect().bottom + 8);
      }
      for (const id of stageInsetIds) {
        const node = document.getElementById(id);
        const reserveDock = phone && K.inWorkspace && id === 'siteMobileDock' && node?.offsetHeight > 0;
        if ((!reserveDock && !visible(node)) || node.classList.contains('hide') || node.classList.contains('status-quiet')) continue;
        const r = node.getBoundingClientRect();
        if (!phone && K.inWorkspace && id === 'toolStrip') {
          // Desktop rails float over a full 100vw x 100vh stage canvas.
          continue;
        }
        if (r.width < 1 || r.height < 1 || r.left >= rect.right || r.right <= rect.left || r.top >= rect.bottom || r.bottom <= rect.top) continue;
        if (phone) {
          // Horizontal tools occupy a top row, not a right-hand sidebar.
          // Reserving their left edge as the stage width shrinks and offsets art.
          if (id === 'toolStrip') {
            if (r.width >= r.height && r.top < rect.top + rect.height * .35) top = Math.max(top, r.bottom + 10);
            else right = Math.min(right, r.left - 10);
          } else if (id === 'status') top = Math.max(top, r.bottom + 8);
          else bottom = Math.min(bottom, r.top - 10);
        } else if (r.top < rect.top + rect.height * .3) top = Math.max(top, r.bottom + 10);
      }
      // Portrait drawers resize the stage itself. Landscape keeps a full
      // canvas and uses a measured inset only in the offline pack viewer.
      if (!phone && K.offlineToolInset) right -= K.offlineToolInset;
    }
    const width = Math.max(80, right - left), height = Math.max(100, bottom - top);
    const sx = canvas.width / Math.max(1, rect.width), sy = canvas.height / Math.max(1, rect.height);
    return {
      left, top, width, height,
      pixelWidth: width * sx, pixelHeight: height * sy,
      offsetX: (left + width / 2 - rect.left - rect.width / 2) * sx,
      offsetY: (rect.top + rect.height / 2 - top - height / 2) * sy,
    };
  };
  // Keep each runtime as the state owner while sharing chrome and shortcuts.
  K.initStageUI = ({ canvas, refit } = {}) => {
    const root = document.documentElement;
    if (root.dataset.stageUiReady === '1') return;
    root.dataset.stageUiReady = '1';
    K.bindStageShortcuts();
    const panel = document.getElementById('floatPanel');
    panel?.setAttribute('aria-label', '编辑面板');
    const panelTrigger = document.getElementById('btnAnimTab') || document.getElementById('btnAnimPanel');
    panelTrigger?.addEventListener('click', event => {
      const close = panel?.querySelector('[data-panel-close],#panel-close');
      if (!panel?.classList.contains('open') || panelTrigger._kitSwitchTab || !close) return;
      event.preventDefault(); event.stopImmediatePropagation(); close.click();
    }, true);
    const playbar = document.getElementById('playbar');
    const toggle = document.getElementById('playbarToggle');
    const progress = document.getElementById('pbRange');
    const speed = document.getElementById('pbSpeed');
    const zoom = document.getElementById('zPct');
    playbar?.classList.toggle('playbar-speed-only', !progress);
    progress?.setAttribute('aria-label', '动画播放进度');
    speed?.setAttribute('aria-label', '播放倍速');
    speed?.setAttribute('title', '拖动调节播放倍速');
    if (zoom) {
      zoom.setAttribute('role', 'button');
      zoom.setAttribute('tabindex', '0');
      zoom.title = '适应窗口 (F)';
      const syncZoomLabel = () => {
        const label = '适应窗口，当前 ' + zoom.textContent.trim();
        if (zoom.getAttribute('aria-label') !== label) zoom.setAttribute('aria-label', label);
      };
      syncZoomLabel();
      // A refit can write the zoom text. Keep its observer out of the layout queue.
      new MutationObserver(syncZoomLabel).observe(zoom, { childList: true, subtree: true, characterData: true });
    }
    const stage = document.getElementById('stage');
    const insets = stageInsetIds.map(id => document.getElementById(id)).filter(Boolean);
    let fittedCanvas, fittedArea, observedDock;
    let queued = false;
    const refresh = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const phone = K.inWorkspace ? K.workspacePhone.matches : matchMedia('(max-width: 720px)').matches;
        const dock = document.getElementById('siteMobileDock');
        if (dock && dock !== observedDock) {
          observedDock = dock;
          sizeObserver?.observe(dock);
        }
        const candidates = K.inWorkspace ? (phone ? [dock] : []) : [playbar, ...(phone ? [dock] : [])];
        const bottomControls = candidates.filter(visible);
        let panelBottom = '';
        if (bottomControls.length) {
          const bottom = Math.max(phone ? 72 : 12, ...bottomControls.map(node => document.documentElement.clientHeight - node.getBoundingClientRect().top + 12));
          panelBottom = bottom + 'px';
        }
        if (root.style.getPropertyValue('--stage-panel-bottom') !== panelBottom) {
          if (panelBottom) root.style.setProperty('--stage-panel-bottom', panelBottom);
          else root.style.removeProperty('--stage-panel-bottom');
        }
        if (toggle) {
          const collapsed = playbar?.classList.contains('collapsed');
          K.setUiIcon(toggle, collapsed ? 'controls' : 'chevronDown');
          toggle.dataset.actionLabel = collapsed ? '播放控制' : '';
          toggle.title = collapsed ? '展开播放控制' : '收起播放控制';
          toggle.setAttribute('aria-label', toggle.title);
        }
        for (const [id, icon, label] of [['pbStepB', 'chevL', '后退 1 帧'], ['pbStepF', 'chevR', '前进 1 帧']]) {
          const button = document.getElementById(id); K.setUiIcon(button, icon); if (button) { button.title = label; button.setAttribute('aria-label', label); }
        }
        const loop = document.getElementById('pbLoop');
        if (loop) loop.setAttribute('aria-pressed', String(loop.classList.contains('active') || loop.classList.contains('on')));
        const labels = { anim: '动画', parts: '部件', pose: '姿势', view: '视图', interaction: '互动', voice: '声音' };
        if (!K.inWorkspace) K.setUiIcon(panel?.querySelector('[data-panel-close],#panel-close'), 'close');
        for (const tab of panel?.querySelectorAll('[data-tab],[data-panel-tab]') || []) {
          const name = tab.dataset.panelTab || tab.dataset.tab;
          if (labels[name] && tab.textContent !== labels[name]) tab.textContent = labels[name];
          tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(tab.classList.contains('on'))); tab.tabIndex = tab.classList.contains('on') ? 0 : -1;
          tab.parentElement.setAttribute('role', 'tablist'); tab.parentElement.setAttribute('aria-label', '编辑面板分类');
          if (!tab.dataset.stageTabKeys) {
            tab.dataset.stageTabKeys = '1'; tab.addEventListener('keydown', event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault(); event.stopPropagation(); const items = [...tab.parentElement.querySelectorAll('[role="tab"]')].filter(item => !item.hidden);
              let index = items.indexOf(tab); index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
              items[index]?.click(); items[index]?.focus();
            });
          }
        }
        for (const [id, icon, label] of [['zOut', 'minus'], ['zIn', 'plus'], ['btnAnimTab', 'edit', '编辑'], ['btnAnimPanel', 'edit', '编辑']]) {
          const button = document.getElementById(id);
          K.setUiIcon(button, icon);
          if (button && label) button.dataset.actionLabel = label;
          if (button?.title) button.setAttribute('aria-label', button.title);
        }
        const panelTrigger = document.getElementById('btnAnimTab') || document.getElementById('btnAnimPanel');
        if (panelTrigger) {
          const hasPose = !!panel?.querySelector('[data-tab="pose"], [data-panel-tab="pose"]');
          panelTrigger.title = '编辑面板：动画、部件' + (hasPose ? '与姿势' : '');
          panelTrigger.setAttribute('aria-label', panelTrigger.title);
          panelTrigger.setAttribute('aria-expanded', String(!!panel?.classList.contains('open')));
          panelTrigger.setAttribute('aria-controls', 'floatPanel');
        }
        K.setUiIcon(document.querySelector('.kit-more-tool'), K.inWorkspace ? 'settings' : 'more');
        if (!canvas || !refit) return;
        // Some runtimes replace the canvas when loading another resource.
        const activeCanvas = canvas.isConnected ? canvas : document.getElementById(canvas.id);
        if (!activeCanvas) return;
        const area = K.stageViewArea(activeCanvas);
        if (activeCanvas === fittedCanvas && Object.keys(area).every(key => area[key] === fittedArea[key])) return;
        fittedCanvas = activeCanvas;
        fittedArea = area;
        refit();
      });
    };
    const observer = new MutationObserver(refresh);
    for (const node of [panel, playbar, document.body, stage]) {
      if (node) observer.observe(node, { attributes: true, attributeFilter: ['class'] });
    }
    if (document.getElementById('pbLoop')) observer.observe(document.getElementById('pbLoop'), {attributes:true,attributeFilter:['class']});
    if (panel) observer.observe(panel, {subtree:true,attributes:true,attributeFilter:['class']});
    for (const node of insets) observer.observe(node, { attributes: true, attributeFilter: ['class', 'hidden'] });
    window.addEventListener('resize', refresh);
    window.visualViewport?.addEventListener('resize', refresh);
    const sizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
    for (const node of [stage, panel, playbar, ...insets]) {
      if (node) sizeObserver?.observe(node);
    }
    panel?.addEventListener('transitionend', refresh);
    K.refreshStageUI = refresh;
    refresh();
  };

  // Unified Fullscreen API sync for immersive mode across all viewers (with graceful CSS-only fallback).
  (() => {
    const getTargetDoc = () => {
      try {
        if (window.parent && window.parent !== window && window.parent.document?.documentElement) {
          return window.parent.document;
        }
      } catch {}
      return document;
    };
    const isFs = doc => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
    const isImmersive = () => document.body.classList.contains('immersive') || document.body.classList.contains('viewer-immersive');
    const syncExitLabel = doc => {
      const btn = document.getElementById('immersiveExit');
      if (!btn || btn.hidden) return;
      const text = isFs(doc) ? '退出全屏' : '退出沉浸';
      btn.textContent = text;
      btn.setAttribute('aria-label', text);
    };
    const requestFs = doc => {
      const el = doc.documentElement;
      try {
        const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    };
    const exitFs = doc => {
      if (!isFs(doc)) return;
      try {
        const p = doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    };
    let bound = false;
    K.bindImmersiveFullscreen = () => {
      if (bound) return;
      bound = true;
      const tdoc = getTargetDoc();
      // Capture-phase delegation runs synchronously inside the user's click gesture.
      document.addEventListener('click', event => {
        const target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('#btnPresetImmersive')) {
          if (!isImmersive() && !isFs(tdoc)) requestFs(tdoc);
          setTimeout(() => syncExitLabel(tdoc), 0);
        } else if (target.closest('#immersiveExit')) {
          exitFs(tdoc);
        }
      }, true);
      const onFsChange = () => {
        if (!isFs(tdoc) && isImmersive()) {
          const btn = document.getElementById('immersiveExit');
          if (btn && !btn.hidden) btn.click();
          else {
            document.body.classList.remove('immersive', 'viewer-immersive');
            document.documentElement.classList.remove('immersive', 'viewer-immersive');
          }
        } else {
          syncExitLabel(tdoc);
        }
      };
      tdoc.addEventListener('fullscreenchange', onFsChange);
      tdoc.addEventListener('webkitfullscreenchange', onFsChange);
    };
    K.exitImmersiveFullscreen = () => exitFs(getTargetDoc());
    if (typeof document !== 'undefined') K.bindImmersiveFullscreen();
  })();
})();
