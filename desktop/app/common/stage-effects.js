(function () {
  'use strict';

  var K = (window.SpineKit = window.SpineKit || {});

  var DEFAULTS = Object.freeze({ b: 100, c: 100, s: 100, hue: 0, blur: 0, bloom: 0, vignette: 0, gray: false });
  var DEFAULT_LAYERS = Object.freeze({ bg: true, char: true, fg: true, fx: true });

  var PRESETS = [
    { id: 'original', name: '原图', v: { b: 100, c: 100, s: 100, hue: 0, blur: 0, bloom: 0, vignette: 0, gray: false } },
    { id: 'vivid', name: '鲜艳', v: { b: 106, c: 112, s: 135, hue: 0, blur: 0, bloom: 8, vignette: 18, gray: false } },
    { id: 'soft', name: '柔和泛光', v: { b: 108, c: 94, s: 112, hue: 0, blur: 0.6, bloom: 24, vignette: 0, gray: false } },
    { id: 'cinema', name: '电影暗调', v: { b: 92, c: 118, s: 88, hue: -4, blur: 0, bloom: 10, vignette: 46, gray: false } },
    { id: 'dream', name: '梦幻暖调', v: { b: 104, c: 102, s: 118, hue: 6, blur: 0, bloom: 30, vignette: 20, gray: false } },
    { id: 'airy', name: '日系通透', v: { b: 110, c: 96, s: 108, hue: -6, blur: 0.2, bloom: 18, vignette: 6, gray: false } },
    { id: 'cyber', name: '赛博霓虹', v: { b: 98, c: 124, s: 148, hue: -18, blur: 0, bloom: 36, vignette: 32, gray: false } },
    { id: 'vintage', name: '复古胶片', v: { b: 96, c: 108, s: 78, hue: 12, blur: 0.2, bloom: 12, vignette: 38, gray: false } },
    { id: 'moonlight', name: '清冷月光', v: { b: 94, c: 110, s: 84, hue: -16, blur: 0, bloom: 20, vignette: 30, gray: false } },
    { id: 'sunset', name: '落日余晖', v: { b: 105, c: 108, s: 126, hue: 14, blur: 0, bloom: 26, vignette: 24, gray: false } },
    { id: 'blush', name: '柔美粉雾', v: { b: 109, c: 92, s: 116, hue: -8, blur: 0.5, bloom: 28, vignette: 10, gray: false } },
    { id: 'gray', name: '灰度检查', v: { b: 100, c: 100, s: 100, hue: 0, blur: 0, bloom: 0, vignette: 0, gray: true } }
  ];

  var LAYER_BUTTONS = [
    { key: 'bg', label: '背景' },
    { key: 'char', label: '角色' },
    { key: 'fg', label: '前景' },
    { key: 'fx', label: '特效' }
  ];

  var SLIDER_DEFS = [
    { key: 'b', label: '亮度', min: 50, max: 150, step: 1, unit: '%' },
    { key: 'c', label: '对比度', min: 50, max: 150, step: 1, unit: '%' },
    { key: 's', label: '饱和度', min: 0, max: 200, step: 1, unit: '%' },
    { key: 'hue', label: '色相', min: -180, max: 180, step: 1, unit: '°' },
    { key: 'blur', label: '柔光 / 模糊', min: 0, max: 4, step: 0.1, unit: 'px' },
    { key: 'bloom', label: '柔光泛光', min: 0, max: 100, step: 1, unit: '%' },
    { key: 'vignette', label: '暗角', min: 0, max: 80, step: 1, unit: '%' }
  ];

  // 通用视觉配置：资源包里的 filter.json / effects.json / arthub-visual.json / scene.json 均可
  var CONFIG_FILES = ['filter.json', 'effects.json', 'arthub-visual.json', 'visual.json', 'arthub-scene.json', 'scene.json'];
  var CONFIG_AUTO_FILES = { 'filter.json': true, 'effects.json': true, 'arthub-visual.json': true, 'visual.json': true };
  var STYLE_ID = 'arthub-stage-effects-style';

  var DEFAULT_VISUAL = Object.freeze({
    overlay: { enabled: false, opacity: 0.25, blend: 'screen', image: '', url: '' },
    particles: { enabled: false, preset: 'sparkle', density: 0.5, size: 12, speed: 1, color: '#ffd9a0', blend: 'screen' },
    bloom: { enabled: true, radius: 12, threshold: 0.55 }
  });
  var PARTICLE_PRESETS = [
    { id: 'sparkle', label: '星屑', color: '#ffd9a0' },
    { id: 'snow', label: '飘雪', color: '#eef6ff' },
    { id: 'sakura', label: '樱花瓣', color: '#ffb7cf' },
    { id: 'bubble', label: '漂浮气泡', color: '#bce8ff' },
    { id: 'firefly', label: '萤火', color: '#ffe57f' },
    { id: 'ember', label: '余烬火星', color: '#ff8a4c' },
    { id: 'rain', label: '细雨', color: '#cfe4ff' },
    { id: 'leaf', label: '秋日落叶', color: '#f09a4e' },
    { id: 'heart', label: '爱心微光', color: '#ff8fb8' },
    { id: 'dust', label: '尘光', color: '#fff3d6' }
  ];
  var BLEND_MODES = ['screen', 'overlay', 'soft-light', 'lighter', 'multiply', 'color-dodge', 'source-over'];

  // ---- 每模型滤镜模板 & 自定义预设的本地持久化 ----
  var MODEL_STORE_KEY = 'arthub.stageEffects.modelTemplates.v2';
  var PRESET_STORE_KEY = 'arthub.stageEffects.customPresets.v1';
  function readStore(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (e) { return fallback; }
  }
  function writeStore(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function num(v, fallback) { var n = Number(v); return Number.isFinite(n) ? n : fallback; }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function extend(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (!src) continue;
      for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
    }
    return target;
  }

  function normalizeFilter(input) {
    var out = extend({}, DEFAULTS);
    if (!isObj(input)) return out;
    out.b = clamp(num(input.b, DEFAULTS.b), 50, 150);
    out.c = clamp(num(input.c, DEFAULTS.c), 50, 150);
    out.s = clamp(num(input.s, DEFAULTS.s), 0, 200);
    out.hue = clamp(num(input.hue, DEFAULTS.hue), -180, 180);
    out.blur = clamp(num(input.blur, DEFAULTS.blur), 0, 4);
    out.bloom = clamp(num(input.bloom, DEFAULTS.bloom), 0, 100);
    out.vignette = clamp(num(input.vignette, DEFAULTS.vignette), 0, 80);
    out.gray = !!input.gray;
    return out;
  }

  function presetFilter(id) {
    var key = String(id || '').toLowerCase();
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === key) return extend({}, PRESETS[i].v);
    return null;
  }

  function normalizeVisual(input) {
    var out = { overlay: extend({}, DEFAULT_VISUAL.overlay), particles: extend({}, DEFAULT_VISUAL.particles), bloom: extend({}, DEFAULT_VISUAL.bloom) };
    if (!isObj(input)) return out;
    var ov = isObj(input.overlay) ? input.overlay : null;
    var pa = isObj(input.particles) ? input.particles : null;
    var bl = isObj(input.bloom) ? input.bloom : null;
    if (ov) {
      out.overlay.enabled = !!ov.enabled;
      out.overlay.opacity = clamp(num(ov.opacity, DEFAULT_VISUAL.overlay.opacity), 0, 1);
      out.overlay.blend = BLEND_MODES.indexOf(String(ov.blend || '')) >= 0 ? String(ov.blend) : DEFAULT_VISUAL.overlay.blend;
      out.overlay.image = String(ov.image || '');
      out.overlay.url = String(ov.url || '');
    }
    if (pa) {
      out.particles.enabled = !!pa.enabled;
      var preset = String(pa.preset || pa.type || DEFAULT_VISUAL.particles.preset);
      out.particles.preset = PARTICLE_PRESETS.some(function (p) { return p.id === preset; }) ? preset : DEFAULT_VISUAL.particles.preset;
      out.particles.density = clamp(num(pa.density, DEFAULT_VISUAL.particles.density), 0, 1);
      out.particles.size = clamp(num(pa.size, DEFAULT_VISUAL.particles.size), 1, 80);
      out.particles.speed = clamp(num(pa.speed, DEFAULT_VISUAL.particles.speed), 0.1, 4);
      out.particles.color = String(pa.color || DEFAULT_VISUAL.particles.color);
      out.particles.blend = BLEND_MODES.indexOf(String(pa.blend || '')) >= 0 ? String(pa.blend) : DEFAULT_VISUAL.particles.blend;
    }
    if (bl) {
      out.bloom.enabled = bl.enabled === undefined ? DEFAULT_VISUAL.bloom.enabled : !!bl.enabled;
      out.bloom.radius = clamp(num(bl.radius, DEFAULT_VISUAL.bloom.radius), 0, 40);
      out.bloom.threshold = clamp(num(bl.threshold, DEFAULT_VISUAL.bloom.threshold), 0, 1);
    }
    return out;
  }

  function visualEqual(a, b) {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
  }

  function normalizeLayers(input) {
    var out = extend({}, DEFAULT_LAYERS);
    if (isObj(input)) {
      if (typeof input.bg === 'boolean') out.bg = input.bg;
      if (typeof input.char === 'boolean') out.char = input.char;
      if (typeof input.fg === 'boolean') out.fg = input.fg;
      if (typeof input.fx === 'boolean') out.fx = input.fx;
    }
    return out;
  }

  function filterToCss(f) {
    var parts = [
      'brightness(' + f.b + '%)',
      'contrast(' + f.c + '%)',
      'saturate(' + f.s + '%)'
    ];
    if (f.hue) parts.push('hue-rotate(' + f.hue + 'deg)');
    if (f.blur > 0) parts.push('blur(' + f.blur + 'px)');
    if (f.gray) parts.push('grayscale(100%)');
    return parts.join(' ');
  }

  function filtersEqual(a, b) {
    return a.b === b.b && a.c === b.c && a.s === b.s && a.hue === b.hue &&
      a.blur === b.blur && a.bloom === b.bloom && a.vignette === b.vignette && a.gray === b.gray;
  }

  function layersEqual(a, b) {
    return a.bg === b.bg && a.char === b.char && a.fg === b.fg && a.fx === b.fx;
  }

  function hashConfigText(source, cfg) {
    try {
      var str = String(source || '') + '|' + JSON.stringify(cfg || null);
      var h = 2166136261;
      for (var i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(16);
    } catch (e) { return ''; }
  }

  function extractUrpData(cfg) {
    if (!isObj(cfg)) return null;
    if (isObj(cfg.urp)) return JSON.parse(JSON.stringify(cfg.urp));
    if (Array.isArray(cfg.volumes) && cfg.volumes.length) {
      return { volumes: JSON.parse(JSON.stringify(cfg.volumes)) };
    }
    if (Array.isArray(cfg.nodes)) {
      var hasVol = cfg.nodes.some(function (n) {
        return isObj(n) && Array.isArray(n.c) && n.c.some(function (c) { return isObj(c) && c.t === 'Volume'; });
      });
      if (hasVol) return { nodes: JSON.parse(JSON.stringify(cfg.nodes)) };
    }
    return null;
  }

  function safeToast(msg) {
    try { if (typeof K.toast === 'function') K.toast(msg); } catch (e) { /* noop */ }
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var css = ''
      + '.arthub-cinema-mask{position:absolute;inset:0;pointer-events:none;z-index:8;'
      + 'box-shadow:inset 0 var(--cm-tb,0px) 0 0 #000,inset 0 calc(var(--cm-tb,0px) * -1) 0 0 #000,'
      + 'inset var(--cm-lr,0px) 0 0 0 #000,inset calc(var(--cm-lr,0px) * -1) 0 0 #000;}'
      + '.arthub-stage-vignette{position:absolute;inset:0;pointer-events:none;z-index:7;'
      + 'background:radial-gradient(ellipse at center,rgba(0,0,0,0) 40%,rgba(0,0,0,0.85) 100%);'
      + 'opacity:0;transition:opacity .18s ease;}'
      + '.arthub-fx-panel{width:100%;box-sizing:border-box;display:grid;gap:0;}'
      + '.arthub-fx-section{border-top:1px solid var(--border2,var(--ui-edge,#3a3a3a));padding:10px 0 4px;margin-top:8px;'
      + 'font-size:12px;color:var(--text,var(--ui-ink,#efefef));box-sizing:border-box;display:grid;gap:8px;}'
      + '.arthub-fx-title{font-weight:600;margin:0;font-size:12px;letter-spacing:.02em;color:var(--text-dim,var(--ui-muted,#b3b3b3));}'
      + '.arthub-fx-check{display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none;font-size:12px;color:var(--text,var(--ui-ink,#efefef));}'
      + '.arthub-fx-check input{accent-color:var(--accent,var(--ui-accent,#c87b50));margin:0;flex:none;}'
      + '.arthub-fx-layers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;}'
      + '.arthub-fx-layers button{appearance:none;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'background:var(--panel2,var(--ui-field,#202020));color:var(--text,var(--ui-ink,#efefef));border-radius:8px;padding:6px 4px;min-height:32px;'
      + 'font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background .12s ease,border-color .12s ease,color .12s ease;}'
      + '.arthub-fx-layers button.is-on{background:var(--accent-dim-bg,color-mix(in srgb,var(--accent,#c87b50) 16%,transparent));border-color:var(--accent,var(--ui-accent,#c87b50));color:var(--accent,var(--ui-accent,#c87b50));}'
      + '.arthub-fx-presets{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;}'
      + '.arthub-fx-presets button{appearance:none;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'background:var(--panel2,var(--ui-field,#202020));color:var(--text,var(--ui-ink,#efefef));border-radius:8px;padding:7px 8px;min-height:34px;'
      + 'font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background .12s ease,border-color .12s ease,color .12s ease;}'
      + '.arthub-fx-presets button.is-active{background:var(--accent-dim-bg,color-mix(in srgb,var(--accent,#c87b50) 16%,transparent));border-color:var(--accent,var(--ui-accent,#c87b50));color:var(--accent,var(--ui-accent,#c87b50));}'
      + '.arthub-fx-slider-row{margin:0;width:100%;display:grid;gap:4px;}'
      + '.arthub-fx-slider-head{display:flex;justify-content:space-between;align-items:center;'
      + 'font-size:12px;color:var(--text-dim,var(--ui-muted,#b3b3b3));}'
      + '.arthub-fx-slider-head b{font-weight:600;color:var(--text,var(--ui-ink,#efefef));font-variant-numeric:tabular-nums;}'
      + '.arthub-fx-slider-row input[type=range]{display:block;width:100%;margin:0;accent-color:var(--accent,var(--ui-accent,#c87b50));cursor:pointer;}'
      + '.arthub-fx-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:2px;}'
      + '.arthub-fx-actions button{appearance:none;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'background:var(--panel2,var(--ui-field,#202020));color:var(--text,var(--ui-ink,#efefef));border-radius:8px;padding:7px 8px;min-height:34px;'
      + 'font-size:12px;white-space:nowrap;cursor:pointer;}'
      + '.arthub-stage-fx-layer{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6;display:none;}'
      + '#arthubStageBloom{mix-blend-mode:screen;}'
      + '.arthub-fx-select{width:100%;box-sizing:border-box;min-height:32px;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'background:var(--panel2,var(--ui-field,#202020));color:var(--text,var(--ui-ink,#efefef));border-radius:8px;padding:5px 8px;font-size:12px;cursor:pointer;}'
      + '.arthub-fx-row2{display:flex;align-items:center;gap:8px;}'
      + '.arthub-fx-row2 .arthub-fx-select{flex:1 1 auto;min-width:0;}'
      + '.arthub-fx-file{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;}'
      + '.arthub-fx-file button{appearance:none;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'background:var(--panel2,var(--ui-field,#202020));color:var(--text,var(--ui-ink,#efefef));border-radius:8px;padding:7px 8px;min-height:32px;'
      + 'font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;}'
      + '.arthub-fx-file button:hover{border-color:var(--accent,var(--ui-accent,#c87b50));color:var(--accent,var(--ui-accent,#c87b50));}'
      + '.arthub-fx-save-preset{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;align-items:center;margin-top:6px;}'
      + '.arthub-fx-save-preset input{min-width:0;min-height:32px;}'
      + '.arthub-fx-save-preset button{appearance:none;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'background:var(--panel2,var(--ui-field,#202020));color:var(--text,var(--ui-ink,#efefef));border-radius:8px;'
      + 'padding:6px 10px;min-height:32px;font-size:12px;white-space:nowrap;cursor:pointer;}'
      + '.arthub-fx-save-preset button:hover{border-color:var(--accent,var(--ui-accent,#c87b50));color:var(--accent,var(--ui-accent,#c87b50));}'
      + '.arthub-fx-presets button.is-custom{border-style:dashed;}'
      + '.arthub-fx-status{font-size:11px;line-height:1.5;color:var(--text-dim,var(--ui-muted,#b3b3b3));word-break:break-all;}'
      + '.arthub-fx-group{border:1px solid var(--border2,var(--ui-edge,#3a3a3a));border-radius:10px;padding:8px;display:grid;gap:8px;'
      + 'background:color-mix(in srgb,var(--panel2,var(--ui-field,#202020)) 55%,transparent);box-sizing:border-box;}'
      + '.arthub-fx-actions button:hover,.arthub-fx-presets button:hover,.arthub-fx-layers button:hover{'
      + 'border-color:var(--accent,var(--ui-accent,#c87b50));color:var(--accent,var(--ui-accent,#c87b50));}'
      // ---- 面板比例/间距统一（窄侧栏里也保持整齐） ----
      + '.arthub-fx-panel{gap:0;}'
      + '.arthub-fx-section{padding:12px 0 6px;margin-top:10px;gap:10px;}'
      + '.arthub-fx-presets{gap:8px;}'
      + '.arthub-fx-presets button{min-height:36px;padding:8px 10px;}'
      + '.arthub-fx-save-preset{gap:8px;margin-top:8px;}'
      + '.arthub-fx-save-preset input{width:100%;box-sizing:border-box;}'
      + '.arthub-fx-slider-row{gap:6px;padding:2px 0;}'
      + '.arthub-fx-slider-head{min-width:0;gap:10px;}'
      + '.arthub-fx-slider-head span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}'
      + '.arthub-fx-slider-head b{flex:none;margin-left:auto;}'
      + '.arthub-fx-group{padding:10px;gap:10px;}'
      + '.arthub-fx-file{gap:8px;}'
      + '.arthub-fx-file button{min-height:34px;}'
      + '.arthub-fx-actions{gap:8px;}'
      + '.arthub-fx-actions button{min-height:36px;}'
      + '.arthub-fx-check{min-height:30px;}'
      + '.arthub-fx-row2{gap:10px;}'
      + '.arthub-fx-row2 .arthub-fx-title{flex:0 0 68px !important;}'
      + '.arthub-fx-status{line-height:1.6;}';
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
    if (!document.getElementById(STYLE_ID + '-collapse')) {
      var collapseStyle = document.createElement('style');
      collapseStyle.id = STYLE_ID + '-collapse';
      collapseStyle.textContent = '.arthub-fx-section{border-top:1px solid var(--border2,var(--ui-edge,#3a3a3a));padding:0;margin-top:8px;display:block;}'
        + '.arthub-fx-section-summary{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:38px;padding:9px 2px 7px;cursor:pointer;list-style:none;user-select:none;}'
        + '.arthub-fx-section-summary::-webkit-details-marker{display:none;}.arthub-fx-section-summary::marker{content:"";}'
        + '.arthub-fx-section-summary .arthub-fx-title{font-weight:650;font-size:12.5px;color:var(--text,var(--ui-ink,#efefef));}'
        + '.arthub-fx-chevron{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;flex:none;color:var(--text-dim,var(--ui-muted,#b3b3b3));transition:transform .15s ease;transform:rotate(0deg);font-size:16px;line-height:1;}'
        + '.arthub-fx-section[open] .arthub-fx-chevron{transform:rotate(90deg);}'
        + '.arthub-fx-section-body{display:grid;gap:10px;padding:2px 0 8px;}';
      (document.head || document.documentElement).appendChild(collapseStyle);
    }
  }

  /* ---------- 面板分区折叠状态：持久化 + 全局同步 ---------- */
  var SECTION_STATE_KEY = 'arthub.ui.sections.v1';

  function readSectionStates() {
    try {
      var raw = JSON.parse(localStorage.getItem(SECTION_STATE_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (e) { return {}; }
  }

  function persistSectionState(key, open) {
    if (!key) return;
    try {
      var states = readSectionStates();
      states[key] = !!open;
      localStorage.setItem(SECTION_STATE_KEY, JSON.stringify(states));
    } catch (e) { /* noop */ }
  }

  function applySectionStateEverywhere(key, open) {
    if (!key) return;
    var nodes = document.querySelectorAll('details.arthub-fx-section');
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var titleEl = node.querySelector('.arthub-fx-title');
      var nodeKey = titleEl ? String(titleEl.textContent || '').trim() : '';
      if (nodeKey === key && node.open !== !!open) node.open = !!open;
    }
  }

  try {
    window.addEventListener('arthub-section-state', function (event) {
      var detail = event && event.detail;
      if (detail) applySectionStateEverywhere(detail.key, detail.open);
    });
    window.addEventListener('storage', function (event) {
      if (!event || event.key !== SECTION_STATE_KEY) return;
      var states = readSectionStates();
      Object.keys(states).forEach(function (key) { applySectionStateEverywhere(key, states[key]); });
    });
  } catch (e) { /* noop */ }
  function createStageEffects(options) {
    options = options || {};
    var state = {
      cinema: false,
      filter: extend({}, DEFAULTS),
      layers: extend({}, DEFAULT_LAYERS),
      visual: normalizeVisual(null),
      configSource: '',
      configHash: '',
      packConfig: null,
      packEnabled: true,
      urp: null,
      webglPostActive: false,
      modelKey: '',
      modelSavedHint: '',
      saveTimer: 0,
      customPresets: (function () {
        var arr = readStore(PRESET_STORE_KEY, []);
        return Array.isArray(arr) ? arr.filter(function (p) { return isObj(p) && p.name && isObj(p.filter); }).slice(0, 60) : [];
      })()
    };
    var stageEl = options.stageEl || null;
    var mounted = null;
    var activeEngine = null;
    var hooks = [];
    var observer = null;
    var ui = null;
    var destroyed = false;

    function getStageEl() {
      if (!stageEl && typeof options.getStage === 'function') {
        try { stageEl = options.getStage() || null; } catch (e) { stageEl = null; }
      }
      return stageEl;
    }

    function getCanvas() {
      if (typeof options.getCanvas === 'function') {
        try {
          var c = options.getCanvas();
          if (c) return c;
        } catch (e) { /* noop */ }
      }
      var st = getStageEl();
      if (!st) return null;
      try { return st.querySelector('canvas:not(#viewerEditOverlay)'); } catch (e) { return null; }
    }

    function gridVisible() {
      var g = document.getElementById('gridView');
      if (!g) return false;
      return !g.hidden && g.offsetParent !== null;
    }

    function cinemaShouldShow() {
      var st = getStageEl();
      if (!st) return false;
      if (!state.cinema) return false;
      if (st.hidden) return false;
      if (gridVisible()) return false;
      return true;
    }

    function ensureOverlays() {
      var st = getStageEl();
      if (!st) return null;
      var mask = st.querySelector('#arthubCinemaMask');
      if (!mask) {
        mask = document.createElement('div');
        mask.id = 'arthubCinemaMask';
        mask.className = 'arthub-cinema-mask';
        st.appendChild(mask);
      }
      var vig = st.querySelector('#arthubStageVignette');
      if (!vig) {
        vig = document.createElement('div');
        vig.id = 'arthubStageVignette';
        vig.className = 'arthub-stage-vignette';
        st.appendChild(vig);
      }
      return { mask: mask, vignette: vig };
    }

    function updateCinemaLayout() {
      var st = getStageEl();
      var ov = ensureOverlays();
      if (!st || !ov) return;
      var w = Math.max(0, st.clientWidth || 0);
      var h = Math.max(0, st.clientHeight || 0);
      var lr = 0, tb = 0;
      if (w > 0 && h > 0) {
        var target = (w / h) > (16 / 9);
        if (target) {
          var cw = (h * 16) / 9;
          lr = Math.max(0, (w - cw) / 2);
        } else {
          var ch = (w * 9) / 16;
          tb = Math.max(0, (h - ch) / 2);
        }
      }
      ov.mask.style.setProperty('--cm-tb', tb.toFixed(2) + 'px');
      ov.mask.style.setProperty('--cm-lr', lr.toFixed(2) + 'px');
      var show = cinemaShouldShow();
      ov.mask.style.display = show ? 'block' : 'none';
    }

    function updateVignette() {
      var ov = ensureOverlays();
      if (!ov) return;
      if (state.webglPostActive) {
        ov.vignette.style.opacity = '0';
        return;
      }
      var v = clamp(num(state.filter.vignette, 0), 0, 80);
      ov.vignette.style.opacity = String(v / 100);
    }

    function applyCanvasFilter() {
      var canvas = getCanvas();
      if (!canvas) return;
      try { canvas.style.filter = state.webglPostActive ? '' : filterToCss(state.filter); } catch (e) { /* noop */ }
    }

    // ---- 滤镜/特效渲染层：Canvas 粒子 + 叠加图 + 柔光泛光（全游戏通用） ----
    var fxRaf = 0;
    var fxLastTs = 0;
    var fxTime = 0;
    var fxParticles = [];
    var fxOverlayImg = null;
    var fxOverlaySrc = '';

    function ensureFxLayers() {
      var st = getStageEl();
      if (!st) return null;
      var bloom = st.querySelector('#arthubStageBloom');
      if (!bloom) {
        bloom = document.createElement('canvas');
        bloom.id = 'arthubStageBloom';
        bloom.className = 'arthub-stage-fx-layer';
        bloom.setAttribute('aria-hidden', 'true');
        st.appendChild(bloom);
      }
      var fx = st.querySelector('#arthubStageFxOverlay');
      if (!fx) {
        fx = document.createElement('canvas');
        fx.id = 'arthubStageFxOverlay';
        fx.className = 'arthub-stage-fx-layer';
        fx.setAttribute('aria-hidden', 'true');
        st.appendChild(fx);
      }
      return { bloom: bloom, fx: fx };
    }

    function overlayVisible() {
      return !!(state.visual.overlay.enabled && (fxOverlayImg || fxOverlaySrc));
    }

    function fxActive() {
      return state.filter.bloom > 0 || state.visual.particles.enabled || overlayVisible();
    }

    function setOverlayImage(src) {
      var url = String(src || '');
      state.visual.overlay.url = url;
      if (url === fxOverlaySrc) return;
      fxOverlaySrc = url;
      fxOverlayImg = null;
      if (!url) { syncFxLayers(); return; }
      try {
        var img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = function () { fxOverlayImg = img; syncFxLayers(); };
        img.onerror = function () { fxOverlayImg = null; syncFxLayers(); };
        img.src = url;
      } catch (e) { fxOverlayImg = null; }
    }

    function colorWithAlpha(color, alpha) {
      var c = String(color || '').trim();
      var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
      if (m) {
        var hex = m[1];
        if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
        var r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
        return 'rgba(' + r + ',' + g + ',' + b + ',' + clamp(alpha, 0, 1) + ')';
      }
      return c;
    }

    function particleCount() {
      return Math.round(clamp(num(state.visual.particles.density, 0.5), 0, 1) * 90);
    }

    function seedParticles() {
      var n = particleCount();
      fxParticles = [];
      for (var i = 0; i < n; i++) {
        fxParticles.push({
          x: (i * 0.7548776662) % 1,
          y: (i * 0.5698402910) % 1,
          ph: (i * 0.37) % 1,
          r: (i % 7) / 7
        });
      }
    }

    function drawParticles(ctx, w, h) {
      var p = state.visual.particles;
      if (fxParticles.length !== particleCount()) seedParticles();
      var speed = num(p.speed, 1) || 1;
      var size = num(p.size, 12) || 12;
      var t = fxTime * speed;
      ctx.globalCompositeOperation = BLEND_MODES.indexOf(p.blend) >= 0 ? p.blend : 'screen';
      for (var i = 0; i < fxParticles.length; i++) {
        var q = fxParticles[i];
        var x, y, rad, alpha;
        if (p.preset === 'rain') {
          y = (((q.y * 1.1 + t * 0.85) % 1) + 1) % 1 * h;
          x = q.x * w;
          rad = 0.6 + size * 0.02;
          ctx.globalAlpha = 0.22 + 0.18 * q.r;
          ctx.strokeStyle = colorWithAlpha(p.color, 1);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - rad * 3, y + 10 + size * 0.6);
          ctx.stroke();
          continue;
        }
        if (p.preset === 'sakura' || p.preset === 'leaf') {
          y = (((q.y + t * (p.preset === 'sakura' ? 0.055 : 0.068) * (0.6 + q.r)) % 1) + 1) % 1 * h;
          x = (q.x + Math.sin(t * 0.9 + q.ph * 6.283) * 0.045) * w;
          var rx = 2.6 + size * 0.24 * (0.65 + q.r);
          var ry = rx * (p.preset === 'sakura' ? 0.56 : 0.45);
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(t * (0.9 + q.r) + q.ph * 6.283);
          ctx.globalAlpha = 0.52 + 0.32 * Math.sin(t * 1.1 + q.ph * 6.283);
          ctx.fillStyle = colorWithAlpha(p.color, 1);
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, ry, 0, 0, 6.28318);
          ctx.fill();
          ctx.restore();
          continue;
        }
        if (p.preset === 'bubble') {
          y = (((q.y - t * 0.055 * (0.6 + q.r)) % 1) + 1) % 1 * h;
          x = (q.x + Math.sin(t * 0.7 + q.ph * 6.283) * 0.025) * w;
          rad = 2.8 + size * 0.28 * (0.5 + q.r);
          ctx.globalAlpha = 0.34 + 0.22 * q.r;
          ctx.strokeStyle = colorWithAlpha(p.color, 0.9);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, 6.28318);
          ctx.stroke();
          ctx.fillStyle = colorWithAlpha('#ffffff', 0.35);
          ctx.beginPath();
          ctx.arc(x - rad * 0.32, y - rad * 0.32, Math.max(1, rad * 0.24), 0, 6.28318);
          ctx.fill();
          continue;
        }
        if (p.preset === 'heart') {
          y = (((q.y - t * 0.042 * (0.6 + q.r)) % 1) + 1) % 1 * h;
          x = (q.x + Math.sin(t * 0.8 + q.ph * 6.283) * 0.03) * w;
          var hs = 2.4 + size * 0.22 * (0.6 + q.r);
          ctx.save();
          ctx.translate(x, y);
          ctx.globalAlpha = 0.38 + 0.38 * (0.5 + 0.5 * Math.sin(t * 1.4 + q.ph * 6.283));
          ctx.fillStyle = colorWithAlpha(p.color, 1);
          ctx.beginPath();
          ctx.moveTo(0, hs * 0.35);
          ctx.bezierCurveTo(-hs, -hs * 0.35, -hs * 0.5, -hs * 1.15, 0, -hs * 0.45);
          ctx.bezierCurveTo(hs * 0.5, -hs * 1.15, hs, -hs * 0.35, 0, hs * 0.35);
          ctx.fill();
          ctx.restore();
          continue;
        }
        if (p.preset === 'ember') {
          y = (((q.y - t * 0.085 * (0.6 + q.r)) % 1) + 1) % 1 * h;
          x = (q.x + Math.sin(t * 1.6 + q.ph * 6.283) * 0.035) * w;
          rad = 1.0 + size * 0.08 * (0.5 + q.r);
          alpha = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.4 + q.ph * 12.566));
        } else if (p.preset === 'snow') {
          y = (((q.y + t * 0.045 * (0.5 + q.r)) % 1) + 1) % 1 * h;
          x = (q.x + Math.sin(t * 0.5 + q.ph * 6.283) * 0.02) * w;
          rad = 1.4 + size * 0.10 * (0.6 + q.r);
          alpha = 0.45 + 0.35 * Math.sin(t + q.ph * 6.283);
        } else if (p.preset === 'dust') {
          y = (((q.y - t * 0.018) % 1) + 1) % 1 * h;
          x = (q.x + Math.sin(t * 0.25 + q.ph * 6.283) * 0.04) * w;
          rad = 0.8 + size * 0.05;
          alpha = 0.18 + 0.22 * Math.sin(t * 0.7 + q.ph * 6.283);
        } else if (p.preset === 'firefly') {
          y = (q.y + Math.sin(t * 0.3 + q.ph * 6.283) * 0.03) * h;
          x = (q.x + Math.cos(t * 0.22 + q.ph * 6.283) * 0.05) * w;
          rad = 1.2 + size * 0.07;
          alpha = 0.30 + 0.45 * Math.sin(t * 1.2 + q.ph * 12.566);
        } else {
          y = (((q.y - t * 0.03) % 1) + 1) % 1 * h;
          x = (q.x + Math.sin(t * 0.4 + q.ph * 6.283) * 0.03) * w;
          rad = 0.7 + size * 0.05;
          alpha = 0.20 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.6 + q.ph * 12.566));
        }
        if (alpha <= 0.02) continue;
        var grad = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1.2, rad * 2.4));
        grad.addColorStop(0, colorWithAlpha(p.color, Math.min(1, alpha)));
        grad.addColorStop(1, colorWithAlpha(p.color, 0));
        ctx.globalAlpha = 1;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1.2, rad * 2.4), 0, 6.28318);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    function drawFxFrame() {
      var st = getStageEl();
      var layers = ensureFxLayers();
      if (!st || !layers) return;
      var w = Math.max(1, st.clientWidth || 1);
      var h = Math.max(1, st.clientHeight || 1);
      var dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      var bw = Math.max(1, Math.round(w * dpr));
      var bh = Math.max(1, Math.round(h * dpr));

      var showBloom = state.filter.bloom > 0 && state.visual.bloom.enabled !== false;
      if (showBloom) {
        if (layers.bloom.width !== bw || layers.bloom.height !== bh) { layers.bloom.width = bw; layers.bloom.height = bh; }
        layers.bloom.style.display = 'block';
        layers.bloom.style.opacity = String(clamp(state.filter.bloom / 100, 0, 1));
        var ctxB = layers.bloom.getContext('2d');
        var src = getCanvas();
        if (ctxB) {
          ctxB.setTransform(1, 0, 0, 1, 0, 0);
          ctxB.clearRect(0, 0, bw, bh);
          if (src && src.width) {
            try {
              ctxB.filter = 'blur(' + num(state.visual.bloom.radius, 12) + 'px) brightness(1.22) saturate(1.08)';
              ctxB.drawImage(src, 0, 0, bw, bh);
              ctxB.filter = 'none';
            } catch (e) {
              ctxB.filter = 'none';
            }
          }
          var glow = ctxB.createRadialGradient(bw / 2, bh / 2, 0, bw / 2, bh / 2, Math.max(bw, bh) * 0.62);
          glow.addColorStop(0, 'rgba(255,240,214,' + (0.14 * clamp(state.filter.bloom / 100, 0, 1)).toFixed(3) + ')');
          glow.addColorStop(1, 'rgba(255,240,214,0)');
          ctxB.globalCompositeOperation = 'lighter';
          ctxB.fillStyle = glow;
          ctxB.fillRect(0, 0, bw, bh);
          ctxB.globalCompositeOperation = 'source-over';
        }
      } else if (layers.bloom) {
        layers.bloom.style.display = 'none';
      }

      var showFx = state.visual.particles.enabled || overlayVisible();
      if (!showFx) {
        layers.fx.style.display = 'none';
        return;
      }
      if (layers.fx.width !== bw || layers.fx.height !== bh) { layers.fx.width = bw; layers.fx.height = bh; }
      layers.fx.style.display = 'block';
      var ctx = layers.fx.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, bw, bh);
      ctx.save();
      ctx.scale(dpr, dpr);
      if (state.visual.overlay.enabled && fxOverlayImg) {
        var iw = fxOverlayImg.width || w;
        var ih = fxOverlayImg.height || h;
        var scale = Math.max(w / iw, h / ih);
        var dw = iw * scale, dh = ih * scale;
        ctx.globalAlpha = clamp(num(state.visual.overlay.opacity, 0.25), 0, 1);
        ctx.globalCompositeOperation = BLEND_MODES.indexOf(state.visual.overlay.blend) >= 0 ? state.visual.overlay.blend : 'screen';
        try { ctx.drawImage(fxOverlayImg, (w - dw) / 2, (h - dh) / 2, dw, dh); } catch (e) { /* noop */ }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
      if (state.visual.particles.enabled) drawParticles(ctx, w, h);
      ctx.restore();
    }

    function startFxLoop() {
      if (fxRaf) return;
      fxLastTs = 0;
      var tick = function (ts) {
        fxRaf = requestAnimationFrame(tick);
        if (document.hidden) { fxLastTs = ts; return; }
        var st = getStageEl();
        if (!st || st.hidden) { fxLastTs = ts; return; }
        var dt = fxLastTs ? Math.min(0.06, (ts - fxLastTs) / 1000) : 0.016;
        fxLastTs = ts;
        fxTime += Math.max(0, dt);
        try { drawFxFrame(); } catch (e) { /* noop */ }
      };
      fxRaf = requestAnimationFrame(tick);
    }

    function stopFxLoop() {
      if (fxRaf) {
        try { cancelAnimationFrame(fxRaf); } catch (e) { /* noop */ }
        fxRaf = 0;
      }
    }

    function syncFxLayers() {
      var layers = ensureFxLayers();
      if (!layers) return;
      if (state.webglPostActive) {
        layers.bloom.style.display = 'none';
      }
      if (fxActive() && !(state.webglPostActive && !overlayVisible() && !state.visual.particles.enabled)) {
        startFxLoop();
      } else {
        layers.bloom.style.display = 'none';
        layers.fx.style.display = 'none';
        stopFxLoop();
      }
    }

    function setVisual(partial, opts) {
      var next;
      if (isObj(partial) && partial.__replace) next = normalizeVisual(partial);
      else next = normalizeVisual(mergeVisual(isObj(partial) ? partial : {}));
      if (visualEqual(next, state.visual)) {
        syncUi();
        return state.visual;
      }
      state.visual = next;
      if (state.visual.overlay.enabled) setOverlayImage(state.visual.overlay.url || state.visual.overlay.image);
      else setOverlayImage('');
      syncFxLayers();
      syncUi();
      if (!opts || opts.persist !== false) scheduleModelSave();
      if (!opts || opts.silent !== true) emitChange();
      return state.visual;
    }

    function mergeVisual(patch) {
      var out = { overlay: extend({}, state.visual.overlay), particles: extend({}, state.visual.particles), bloom: extend({}, state.visual.bloom) };
      if (isObj(patch.overlay)) out.overlay = extend(out.overlay, patch.overlay);
      if (isObj(patch.particles)) out.particles = extend(out.particles, patch.particles);
      if (isObj(patch.bloom)) out.bloom = extend(out.bloom, patch.bloom);
      return out;
    }

    function syncUi() {
      if (!ui) return;
      if (ui.cinemaCheckbox) ui.cinemaCheckbox.checked = !!state.cinema;
      ui.layerButtons.forEach(function (btn) {
        var on = !!state.layers[btn.key];
        btn.el.classList.toggle('is-on', on);
        btn.el.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      ui.sliderRows.forEach(function (row) {
        var val = state.filter[row.key];
        row.input.value = String(val);
        row.valueEl.textContent = (row.key === 'blur' || row.key === 'b' || row.key === 'c' ? Number(val).toFixed(1) : String(Math.round(val))) + row.unit;
      });
      ui.presetButtons.forEach(function (p) {
        p.el.classList.toggle('is-active', filtersEqual(state.filter, p.def));
      });
      (ui.visualChecks || []).forEach(function (item) {
        try { item.el.checked = !!item.get(); } catch (e) { /* noop */ }
      });
      (ui.visualSelects || []).forEach(function (item) {
        try { item.el.value = String(item.get()); } catch (e) { /* noop */ }
      });
      (ui.visualSliders || []).forEach(function (row) {
        try {
          var val = row.get();
          row.input.value = String(val);
          row.valueEl.textContent = row.format ? row.format(val) : (String(Math.round(val)) + row.unit);
        } catch (e) { /* noop */ }
      });
      if (ui.overlayNameEl) {
        var img = state.visual.overlay.image || '';
        ui.overlayNameEl.textContent = img ? ('叠加图：' + (String(img).split('/').pop() || '已选择')) : '叠加图：未选择';
      }
      if (ui.packToggle) {
        var hasPack = !!state.packConfig;
        ui.packToggle.disabled = !hasPack;
        ui.packToggle.checked = hasPack && !!state.packEnabled;
        if (ui.packToggleLabel) {
          ui.packToggleLabel.textContent = hasPack
            ? ('资源包后期（' + (state.packConfig.source || '自带配置') + '）')
            : '资源包后期（当前包无自带配置）';
        }
        if (ui.packToggleRow) ui.packToggleRow.classList.toggle('is-disabled', !hasPack);
      }
      if (ui.sourceEl) {
        var sourceParts = [];
        if (state.configSource) sourceParts.push('配置来源：' + state.configSource + (state.packConfig && !state.packEnabled ? '（已关闭）' : ''));
        if (state.modelSavedHint) sourceParts.push(state.modelSavedHint);
        ui.sourceEl.textContent = sourceParts.join(' · ');
      }
    }

    function refreshUi() {
      if (mounted) rebuildPanel();
      syncUi();
    }

    function setFilter(partial, opts) {
      var next = normalizeFilter(isObj(partial) ? extend({}, state.filter, partial) : partial);
      if (filtersEqual(next, state.filter)) {
        syncUi();
        return state.filter;
      }
      state.filter = next;
      applyCanvasFilter();
      updateVignette();
      syncFxLayers();
      syncUi();
      if (!opts || opts.persist !== false) scheduleModelSave();
      if (!opts || opts.silent !== true) emitChange();
      return state.filter;
    }

    function setCinema(on) {
      var next = !!on;
      if (next === state.cinema) {
        updateCinemaLayout();
        syncUi();
        return state.cinema;
      }
      state.cinema = next;
      updateCinemaLayout();
      syncUi();
      scheduleModelSave();
      emitChange();
      return state.cinema;
    }

    function setLayers(partial) {
      var next = normalizeLayers(isObj(partial) ? extend({}, state.layers, partial) : partial);
      if (layersEqual(next, state.layers)) {
        syncUi();
        return state.layers;
      }
      state.layers = next;
      if (activeEngine && typeof activeEngine.setLayers === 'function') {
        try { activeEngine.setLayers(extend({}, state.layers)); } catch (e) { /* noop */ }
      }
      syncUi();
      scheduleModelSave();
      emitChange();
      return state.layers;
    }

    function emitChange() {
      if (typeof options.onChange === 'function') {
        try {
          options.onChange({
            cinema: state.cinema,
            filter: extend({}, state.filter),
            layers: extend({}, state.layers),
            visual: JSON.parse(JSON.stringify(state.visual)),
            source: state.configSource
          });
        } catch (e) { /* noop */ }
      }
    }

    function resetForModel() {
      state.cinema = false;
      state.filter = extend({}, DEFAULTS);
      state.layers = extend({}, DEFAULT_LAYERS);
      state.visual = normalizeVisual(null);
      state.configSource = '';
      state.configHash = '';
      state.packConfig = null;
      state.packEnabled = true;
      state.urp = null;
      if (activeEngine && typeof activeEngine.setLayers === 'function') {
        try { activeEngine.setLayers(extend({}, state.layers)); } catch (e) { /* noop */ }
      }
      setOverlayImage('');
      applyCanvasFilter();
      updateVignette();
      updateCinemaLayout();
      syncFxLayers();
      syncUi();
      emitChange();
    }

    function setPackEnabled(on, opts) {
      if (!state.packConfig) return false;
      var next = !!on;
      if (next === state.packEnabled) {
        syncUi();
        return state.packEnabled;
      }
      state.packEnabled = next;
      if (next) {
        state.filter = extend({}, state.packConfig.filter);
        state.visual = normalizeVisual(JSON.parse(JSON.stringify(state.packConfig.visual)));
        state.urp = state.packConfig.urp ? JSON.parse(JSON.stringify(state.packConfig.urp)) : null;
      } else {
        state.filter = extend({}, DEFAULTS);
        state.visual = normalizeVisual(null);
        state.urp = null;
      }
      setOverlayImage(state.visual.overlay.enabled ? (state.visual.overlay.url || state.visual.overlay.image) : '');
      applyCanvasFilter();
      updateVignette();
      syncFxLayers();
      syncUi();
      if (!opts || opts.persist !== false) scheduleModelSave();
      if (!opts || opts.silent !== true) emitChange();
      return state.packEnabled;
    }

    function setWebglPostActive(active) {
      var next = !!active;
      if (state.webglPostActive === next) return next;
      state.webglPostActive = next;
      applyCanvasFilter();
      updateVignette();
      syncFxLayers();
      return next;
    }

    function getPostState() {
      return {
        filter: extend({}, state.filter),
        visual: JSON.parse(JSON.stringify(state.visual)),
        urp: state.packEnabled && state.urp ? JSON.parse(JSON.stringify(state.urp)) : null,
        packEnabled: !!state.packEnabled,
        packFilter: state.packConfig ? extend({}, state.packConfig.filter) : null,
        hasPackUrp: !!(state.packConfig && state.packConfig.urp)
      };
    }

    // ---- 每个模型独立保存/恢复滤镜与特效模板 ----
    function modelTemplates() {
      var map = readStore(MODEL_STORE_KEY, {});
      return isObj(map) ? map : {};
    }

    function snapshotState() {
      var visual = JSON.parse(JSON.stringify(state.visual));
      // blob: 本地临时叠加图跨会话失效，模板里只保留可复用的地址/文件名
      if (visual.overlay && /^blob:/i.test(String(visual.overlay.url || ''))) visual.overlay.url = '';
      return {
        filter: extend({}, state.filter),
        visual: visual,
        cinema: !!state.cinema,
        layers: extend({}, state.layers),
        packEnabled: !!state.packEnabled,
        configHash: state.configHash || '',
        savedAt: Date.now()
      };
    }

    function clearModelTemplate(key) {
      var k = String(key || state.modelKey || '');
      if (!k) return false;
      if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = 0; }
      var map = modelTemplates();
      if (Object.prototype.hasOwnProperty.call(map, k)) {
        delete map[k];
        writeStore(MODEL_STORE_KEY, map);
      }
      state.modelSavedHint = '';
      return true;
    }

    function persistModelTemplate() {
      if (!state.modelKey) return false;
      var map = modelTemplates();
      map[state.modelKey] = snapshotState();
      state.modelSavedHint = '已保存到当前模型；下次打开自动恢复';
      if (writeStore(MODEL_STORE_KEY, map)) {
        syncUi();
        return true;
      }
      return false;
    }

    function scheduleModelSave() {
      if (!state.modelKey) return;
      if (state.saveTimer) clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(function () {
        state.saveTimer = 0;
        persistModelTemplate();
      }, 260);
    }

    // 切换模型前立即落盘，避免「刚调完就切换」丢掉最后几档调节
    function flushModelSave() {
      if (!state.modelKey || !state.saveTimer) return false;
      clearTimeout(state.saveTimer);
      state.saveTimer = 0;
      return persistModelTemplate();
    }

    function setModelKey(key) {
      var next = String(key || '');
      if (state.modelKey === next) return state.modelKey;
      if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = 0; }
      state.modelKey = next;
      state.modelSavedHint = '';
      var saved = next ? modelTemplates()[next] : null;
      if (isObj(saved) && typeof saved.filter === 'object') {
        state.modelSavedHint = '已载入本模型保存的滤镜模板';
      }
      syncUi();
      return state.modelKey;
    }

    function restoreModelState() {
      if (!state.modelKey) return false;
      var saved = modelTemplates()[state.modelKey];
      if (!isObj(saved)) {
        syncUi();
        return false;
      }
      // PF6: 当当前资源包带有视觉配置时，仅当本地模板的 configHash 与当前包配置一致才恢复；
      // 若包内配置新增或更新（或旧模板缺少 configHash），则优先采用包内配置，避免静默覆盖。
      if (state.configHash && String(saved.configHash || '') !== state.configHash) {
        state.modelSavedHint = '';
        syncUi();
        return false;
      }
      if (typeof saved.packEnabled === 'boolean' && state.packConfig) {
        state.packEnabled = saved.packEnabled;
        state.urp = state.packEnabled && state.packConfig.urp ? JSON.parse(JSON.stringify(state.packConfig.urp)) : null;
      }
      if (isObj(saved.filter)) state.filter = normalizeFilter(saved.filter);
      if (isObj(saved.visual)) {
        state.visual = normalizeVisual(saved.visual);
        if (state.visual.overlay.enabled) setOverlayImage(state.visual.overlay.url || state.visual.overlay.image);
        else setOverlayImage('');
      }
      if (typeof saved.cinema === 'boolean') state.cinema = saved.cinema;
      if (isObj(saved.layers)) {
        state.layers = normalizeLayers(saved.layers);
        if (activeEngine && typeof activeEngine.setLayers === 'function') {
          try { activeEngine.setLayers(extend({}, state.layers)); } catch (e) { /* noop */ }
        }
      }
      state.modelSavedHint = '已载入本模型保存的手调滤镜';
      applyCanvasFilter();
      updateVignette();
      updateCinemaLayout();
      syncFxLayers();
      syncUi();
      emitChange();
      return true;
    }

    function saveCustomPresets() {
      var out = state.customPresets.map(function (p) {
        return { id: p.id, name: p.name, filter: extend({}, p.filter), createdAt: p.createdAt || Date.now() };
      });
      writeStore(PRESET_STORE_KEY, out);
    }

    function addCustomPreset(name) {
      var label = String(name || '').trim() || ('自定义预设 ' + (state.customPresets.length + 1));
      state.customPresets.push({ id: 'p' + Date.now(), name: label, filter: extend({}, state.filter), createdAt: Date.now() });
      saveCustomPresets();
      if (mounted) rebuildPanel();
      syncUi();
      safeToast('已保存预设：' + label);
      return label;
    }

    function deleteCustomPreset(id) {
      var idx = state.customPresets.findIndex(function (p) { return p.id === id; });
      if (idx < 0) return false;
      state.customPresets.splice(idx, 1);
      saveCustomPresets();
      if (mounted) rebuildPanel();
      syncUi();
      safeToast('已删除自定义预设');
      return true;
    }

    function customPresets() {
      return state.customPresets.map(function (p) {
        return { id: p.id, name: p.name, v: normalizeFilter(p.filter), custom: true };
      });
    }

    function engineHasLayers() {
      if (!activeEngine) return false;
      return typeof activeEngine.setLayers === 'function' ||
        typeof activeEngine.getLayers === 'function' ||
        'layersEnabled' in activeEngine;
    }

    function setActiveEngine(eng) {
      activeEngine = eng || null;
      if (activeEngine && typeof activeEngine.setLayers === 'function') {
        try { activeEngine.setLayers(extend({}, state.layers)); } catch (e) { /* noop */ }
      }
      refreshUi();
    }

    function registerEffectHook(fn) {
      if (typeof fn !== 'function') return function () {};
      hooks.push(fn);
      return function () {
        var i = hooks.indexOf(fn);
        if (i >= 0) hooks.splice(i, 1);
      };
    }

    function runHooks(cfg, sourceName) {
      hooks.forEach(function (fn) {
        try { fn(cfg, sourceName); } catch (e) { /* noop */ }
      });
    }

    function hasFilterFields(src) {
      if (!isObj(src)) return false;
      return ['b', 'c', 's', 'hue', 'blur', 'bloom', 'vignette', 'gray', 'preset'].some(function (k) { return k in src; });
    }

    // 把 visual / effects / 顶层字段统一归一成 {overlay, particles, bloom} 补丁
    function collectVisualPatch(cfg) {
      var patch = {};
      var visual = isObj(cfg.visual) ? cfg.visual : null;
      var effects = cfg.effects;
      if (visual) {
        if (isObj(visual.overlay)) patch.overlay = extend(patch.overlay || {}, visual.overlay);
        if (isObj(visual.particles)) patch.particles = extend(patch.particles || {}, visual.particles);
        if (isObj(visual.bloom)) patch.bloom = extend(patch.bloom || {}, visual.bloom);
        if (isObj(visual.effects)) effects = visual.effects;
      }
      if (isObj(effects)) {
        if (isObj(effects.overlay)) patch.overlay = extend(patch.overlay || {}, effects.overlay);
        if (isObj(effects.particles)) patch.particles = extend(patch.particles || {}, effects.particles);
        if (isObj(effects.bloom)) patch.bloom = extend(patch.bloom || {}, effects.bloom);
      } else if (Array.isArray(effects)) {
        effects.forEach(function (item) {
          if (!isObj(item) || item.enabled === false) return;
          var type = String(item.type || item.kind || '').toLowerCase();
          if (/overlay|image|texture|blend/.test(type)) {
            patch.overlay = extend(patch.overlay || {}, {
              enabled: true,
              opacity: num(item.opacity, 0.3),
              blend: String(item.blend || item.blendMode || 'screen'),
              image: String(item.image || item.file || item.url || '')
            });
          } else if (/particle|snow|rain|dust|sparkle|fog|smoke|firefly/.test(type) || isObj(item.particles)) {
            patch.particles = extend(patch.particles || {}, {
              enabled: true,
              preset: String(item.preset || (/snow/.test(type) ? 'snow' : /rain/.test(type) ? 'rain' : /dust|fog|smoke/.test(type) ? 'dust' : /firefly/.test(type) ? 'firefly' : 'sparkle')),
              density: num(item.density, 0.5),
              size: num(item.size, 12),
              speed: num(item.speed, 1),
              color: String(item.color || '#ffd9a0'),
              blend: String(item.blend || item.blendMode || 'screen')
            });
          } else if (/bloom|glow/.test(type)) {
            patch.bloom = extend(patch.bloom || {}, { enabled: true, radius: num(item.radius, 12), threshold: num(item.threshold, 0.55) });
            if (item.strength != null) patch.filterBloom = clamp(num(item.strength, 0.2) * 100, 0, 100);
          }
        });
      }
      if (isObj(cfg.overlay)) patch.overlay = extend(patch.overlay || {}, cfg.overlay);
      if (isObj(cfg.particles)) patch.particles = extend(patch.particles || {}, cfg.particles);
      if (isObj(cfg.bloom)) patch.bloom = extend(patch.bloom || {}, cfg.bloom);
      return patch;
    }

    function applyConfig(cfg, sourceName, applyOptions) {
      if (!isObj(cfg)) return false;
      applyOptions = applyOptions || {};
      var applied = false;
      var visualCfg = isObj(cfg.visual) ? cfg.visual : null;

      // 影院遮罩不再随配置自动开启：场景配置里的 cinema 仅代表素材元数据，
      // 默认关闭（用户可在「画面 → 影院画幅」手动开启，选择会按模型记住）。
      var filterSrc = null;
      if (isObj(cfg.filter)) filterSrc = cfg.filter;
      else if (visualCfg && isObj(visualCfg.filter)) filterSrc = visualCfg.filter;
      else if (hasFilterFields(cfg)) filterSrc = cfg;
      var presetId = (filterSrc && filterSrc.preset) || cfg.preset || (visualCfg && visualCfg.preset) || '';
      if (filterSrc || presetId) {
        var presetBase = presetId ? presetFilter(presetId) : null;
        var merged = presetBase ? extend(presetBase, filterSrc || {}) : extend({}, filterSrc || {});
        delete merged.preset;
        state.filter = normalizeFilter(merged);
        applied = true;
      }

      var layersSrc = null;
      if (isObj(cfg.layers)) layersSrc = cfg.layers;
      else if (isObj(cfg.effects) && isObj(cfg.effects.layers)) layersSrc = cfg.effects.layers;
      else if (visualCfg && isObj(visualCfg.layers)) layersSrc = visualCfg.layers;
      if (layersSrc) {
        state.layers = normalizeLayers(layersSrc);
        if (activeEngine && typeof activeEngine.setLayers === 'function') {
          try { activeEngine.setLayers(extend({}, state.layers)); } catch (e) { /* noop */ }
        }
        applied = true;
      }

      var patch = collectVisualPatch(cfg);
      if (Object.keys(patch).length) {
        state.visual = normalizeVisual(mergeVisual(patch));
        if (patch.filterBloom != null) state.filter = normalizeFilter(extend({}, state.filter, { bloom: patch.filterBloom }));
        var imageRel = state.visual.overlay.image;
        if (imageRel) {
          if (/^(?:https?:|blob:|data:|\/)/i.test(imageRel)) state.visual.overlay.url = imageRel;
          else if (applyOptions.baseUrl) state.visual.overlay.url = joinUrl(applyOptions.baseUrl, imageRel);
          else state.visual.overlay.url = imageRel;
        } else {
          state.visual.overlay.url = '';
        }
        setOverlayImage(state.visual.overlay.enabled ? state.visual.overlay.url : '');
        applied = true;
      }

      var urpData = extractUrpData(cfg);
      if (urpData) {
        state.urp = urpData;
        applied = true;
      }

      if (sourceName) state.configSource = String(sourceName);
      if (applied) {
        state.configHash = hashConfigText(sourceName || '', cfg);
        state.packEnabled = true;
        state.packConfig = {
          source: String(sourceName || ''),
          hash: state.configHash,
          filter: extend({}, state.filter),
          visual: normalizeVisual(JSON.parse(JSON.stringify(state.visual))),
          layers: extend({}, state.layers),
          urp: urpData ? JSON.parse(JSON.stringify(urpData)) : null
        };
      }
      applyCanvasFilter();
      updateVignette();
      updateCinemaLayout();
      syncFxLayers();
      syncUi();
      runHooks(cfg, sourceName);
      if (applied) emitChange();
      return applied;
    }

    function exportFilterConfig() {
      var visual = JSON.parse(JSON.stringify(state.visual));
      if (visual.overlay && !visual.overlay.image && visual.overlay.url) visual.overlay.image = visual.overlay.url;
      return {
        schema: 3,
        generator: 'arthub-visual',
        cinema: !!state.cinema,
        filter: extend({}, state.filter),
        visual: visual,
        effects: { layers: extend({}, state.layers) }
      };
    }

    function downloadConfig() {
      var data = exportFilterConfig();
      var txt = '';
      try { txt = JSON.stringify(data, null, 2); } catch (e) { txt = '{}'; }
      var name = (options.packId ? String(options.packId) : 'arthub') + '-visual.json';
      try {
        var blob = new Blob([txt], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          try { URL.revokeObjectURL(url); } catch (e) { /* noop */ }
          if (a.parentNode) a.parentNode.removeChild(a);
        }, 0);
      } catch (e) {
        safeToast('导出失败：' + (e && e.message ? e.message : '未知错误'));
      }
    }

    // ---- UI ----

    function makeSection(title) {
      var sec = document.createElement('details');
      sec.className = 'arthub-fx-section';
      sec.open = true;
      var summary = document.createElement('summary');
      summary.className = 'arthub-fx-section-summary';
      var t = document.createElement('span');
      t.className = 'arthub-fx-title';
      t.textContent = title || '';
      var chevron = document.createElement('span');
      chevron.className = 'arthub-fx-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      chevron.textContent = '›';
      summary.appendChild(t);
      summary.appendChild(chevron);
      var body = document.createElement('div');
      body.className = 'arthub-fx-section-body';
      sec.appendChild(summary);
      sec.appendChild(body);
      sec.body = body;
      var stateKey = String(title || '').trim();
      try {
        var savedStates = readSectionStates();
        if (Object.prototype.hasOwnProperty.call(savedStates, stateKey)) sec.open = !!savedStates[stateKey];
      } catch (e) { /* noop */ }
      sec.addEventListener('toggle', function () {
        persistSectionState(stateKey, sec.open);
        try {
          window.dispatchEvent(new CustomEvent('arthub-section-state', { detail: { key: stateKey, open: sec.open } }));
        } catch (e) { /* noop */ }
      });
      return sec;
    }

    function buildPanel() {
      var root = document.createDocumentFragment();
      var localUi = { layerButtons: [], sliderRows: [], presetButtons: [], cinemaCheckbox: null };

      // Section A: 影院画幅
      var secA = makeSection('影院画幅');

      var label = document.createElement('label');
      label.className = 'arthub-fx-check';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!state.cinema;
      cb.addEventListener('change', function () { setCinema(!!cb.checked); });
      localUi.cinemaCheckbox = cb;
      var cbText = document.createElement('span');
      cbText.textContent = '16:9 影院遮罩（关闭即显示画面外）';
      label.appendChild(cb);
      label.appendChild(cbText);
      secA.body.appendChild(label);

      if (engineHasLayers()) {
        var layerRow = document.createElement('div');
        layerRow.className = 'arthub-fx-layers';
        LAYER_BUTTONS.forEach(function (def) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = def.label;
          btn.setAttribute('aria-pressed', state.layers[def.key] ? 'true' : 'false');
          btn.classList.toggle('is-on', !!state.layers[def.key]);
          btn.addEventListener('click', function () {
            var next = extend({}, state.layers);
            next[def.key] = !next[def.key];
            setLayers(next);
          });
          layerRow.appendChild(btn);
          localUi.layerButtons.push({ key: def.key, el: btn });
        });
        secA.body.appendChild(layerRow);
      }

      root.appendChild(secA);

      // Section B: 画面滤镜
      var secB = makeSection('画面滤镜');

      var packRow = document.createElement('label');
      packRow.className = 'arthub-fx-check arthub-fx-pack-toggle';
      var packCb = document.createElement('input');
      packCb.type = 'checkbox';
      packCb.checked = !!(state.packConfig && state.packEnabled);
      packCb.disabled = !state.packConfig;
      packCb.addEventListener('change', function () { setPackEnabled(!!packCb.checked); });
      var packText = document.createElement('span');
      packText.textContent = state.packConfig
        ? ('资源包后期（' + (state.packConfig.source || '自带配置') + '）')
        : '资源包后期（当前包无自带配置）';
      packRow.classList.toggle('is-disabled', !state.packConfig);
      packRow.appendChild(packCb);
      packRow.appendChild(packText);
      secB.body.appendChild(packRow);
      localUi.packToggle = packCb;
      localUi.packToggleLabel = packText;
      localUi.packToggleRow = packRow;

      var presetGrid = document.createElement('div');
      presetGrid.className = 'arthub-fx-presets';
      var allPresets = PRESETS.map(function (p) { return { id: p.id, name: p.name, v: p.v, custom: false }; })
        .concat(customPresets());
      allPresets.forEach(function (p) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = p.name;
        if (p.custom) {
          btn.classList.add('is-custom');
          btn.title = '自定义预设（Alt+点击删除）';
        }
        btn.classList.toggle('is-active', filtersEqual(state.filter, p.v));
        btn.addEventListener('click', function (event) {
          if (p.custom && event.altKey) { deleteCustomPreset(p.id); return; }
          setFilter(extend({}, p.v));
        });
        presetGrid.appendChild(btn);
        localUi.presetButtons.push({ def: extend({}, p.v), el: btn });
      });
      secB.body.appendChild(presetGrid);

      // 自定义滤镜保存为预设
      var savePresetRow = document.createElement('div');
      savePresetRow.className = 'arthub-fx-save-preset';
      var presetName = document.createElement('input');
      presetName.type = 'text';
      presetName.className = 'arthub-fx-select';
      presetName.placeholder = '新预设名称（例如：冷色战斗）';
      presetName.setAttribute('aria-label', '自定义预设名称');
      var savePresetBtn = document.createElement('button');
      savePresetBtn.type = 'button';
      savePresetBtn.textContent = '保存为预设';
      savePresetBtn.addEventListener('click', function () {
        addCustomPreset(presetName.value);
        presetName.value = '';
      });
      presetName.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') { event.preventDefault(); addCustomPreset(presetName.value); presetName.value = ''; }
      });
      savePresetRow.appendChild(presetName);
      savePresetRow.appendChild(savePresetBtn);
      secB.body.appendChild(savePresetRow);

      SLIDER_DEFS.forEach(function (def) {
        var row = document.createElement('div');
        row.className = 'arthub-fx-slider-row';

        var head = document.createElement('div');
        head.className = 'arthub-fx-slider-head';
        var nameEl = document.createElement('span');
        nameEl.textContent = def.label;
        var valEl = document.createElement('b');
        var input = document.createElement('input');
        input.type = 'range';
        input.min = String(def.min);
        input.max = String(def.max);
        input.step = String(def.step);
        input.value = String(state.filter[def.key]);
        valEl.textContent = (def.key === 'blur'
          ? Number(state.filter[def.key]).toFixed(1)
          : String(Math.round(state.filter[def.key]))) + def.unit;
        input.addEventListener('input', function () {
          var v = Number(input.value);
          var partial = {};
          partial[def.key] = v;
          setFilter(partial);
        });
        head.appendChild(nameEl);
        head.appendChild(valEl);
        row.appendChild(head);
        row.appendChild(input);
        secB.body.appendChild(row);
        localUi.sliderRows.push({ key: def.key, unit: def.unit, input: input, valueEl: valEl });
      });

      root.appendChild(secB);

      // Section C: 特效叠加（叠加图 / Canvas 粒子 / 混合模式 / 开关）
      var secC = makeSection('特效叠加');
      localUi.visualChecks = [];
      localUi.visualSelects = [];
      localUi.visualSliders = [];

      function makeCheckRow(text, get, set) {
        var row = document.createElement('label');
        row.className = 'arthub-fx-check';
        var input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!get();
        input.addEventListener('change', function () { set(!!input.checked); });
        var span = document.createElement('span');
        span.textContent = text;
        row.appendChild(input);
        row.appendChild(span);
        localUi.visualChecks.push({ el: input, get: get, set: set });
        return row;
      }

      function makeVisualRange(text, min, max, step, get, set, fmt) {
        var row = document.createElement('div');
        row.className = 'arthub-fx-slider-row';
        var head = document.createElement('div');
        head.className = 'arthub-fx-slider-head';
        var nameEl = document.createElement('span');
        nameEl.textContent = text;
        var valEl = document.createElement('b');
        valEl.textContent = fmt ? fmt(get()) : String(get());
        var input = document.createElement('input');
        input.type = 'range';
        input.min = String(min);
        input.max = String(max);
        input.step = String(step);
        input.value = String(get());
        input.addEventListener('input', function () {
          var v = Number(input.value);
          set(v);
          valEl.textContent = fmt ? fmt(v) : String(v);
        });
        head.appendChild(nameEl);
        head.appendChild(valEl);
        row.appendChild(head);
        row.appendChild(input);
        localUi.visualSliders.push({ input: input, valueEl: valEl, get: get, format: fmt });
        return row;
      }

      function makeVisualSelect(text, options, get, set) {
        var row = document.createElement('div');
        row.className = 'arthub-fx-row2';
        var labelEl = document.createElement('span');
        labelEl.className = 'arthub-fx-title';
        labelEl.style.flex = '0 0 58px';
        labelEl.textContent = text;
        var sel = document.createElement('select');
        sel.className = 'arthub-fx-select';
        options.forEach(function (o) {
          var opt = document.createElement('option');
          opt.value = String(o.value || o.id || o);
          opt.textContent = String(o.label || o);
          sel.appendChild(opt);
        });
        sel.value = String(get());
        sel.addEventListener('change', function () { set(sel.value); });
        row.appendChild(labelEl);
        row.appendChild(sel);
        localUi.visualSelects.push({ el: sel, get: get, set: set });
        return row;
      }

      var overlayGroup = document.createElement('div');
      overlayGroup.className = 'arthub-fx-group';
      overlayGroup.appendChild(makeCheckRow('叠加图（图片叠加）', function () { return state.visual.overlay.enabled; }, function (v) { setVisual({ overlay: { enabled: v } }); }));

      var fileRow = document.createElement('div');
      fileRow.className = 'arthub-fx-file';
      var pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.textContent = '选择图片';
      var clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.textContent = '清除图片';
      var fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/png,image/webp,image/jpeg,image/gif';
      fileInput.hidden = true;
      pickBtn.addEventListener('click', function () { fileInput.click(); });
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        try {
          var url = URL.createObjectURL(f);
          state.visual.overlay.image = f.name;
          state.visual.overlay.url = url;
          state.visual.overlay.enabled = true;
          setOverlayImage(url);
          syncFxLayers();
          syncUi();
          emitChange();
        } catch (e) { /* noop */ }
        fileInput.value = '';
      });
      clearBtn.addEventListener('click', function () {
        state.visual.overlay.image = '';
        setVisual({ overlay: { enabled: false, image: '', url: '' } });
        fileInput.value = '';
      });
      fileRow.appendChild(pickBtn);
      fileRow.appendChild(clearBtn);
      fileRow.appendChild(fileInput);
      overlayGroup.appendChild(fileRow);
      localUi.overlayNameEl = document.createElement('div');
      localUi.overlayNameEl.className = 'arthub-fx-status';
      localUi.overlayNameEl.textContent = '叠加图：未选择';
      overlayGroup.appendChild(localUi.overlayNameEl);
      overlayGroup.appendChild(makeVisualRange('不透明度', 0, 1, 0.01, function () { return state.visual.overlay.opacity; }, function (v) { setVisual({ overlay: { opacity: v } }); }, function (v) { return Math.round(v * 100) + '%'; }));
      overlayGroup.appendChild(makeVisualSelect('混合模式', BLEND_MODES, function () { return state.visual.overlay.blend; }, function (v) { setVisual({ overlay: { blend: v } }); }));
      secC.body.appendChild(overlayGroup);

      var particleGroup = document.createElement('div');
      particleGroup.className = 'arthub-fx-group';
      var quickGrid = document.createElement('div');
      quickGrid.className = 'arthub-fx-presets';
      var fxBtns = [];
      var syncFxBtns = function () {
        var on = !!state.visual.particles.enabled;
        var cur = state.visual.particles.preset;
        fxBtns.forEach(function (entry) {
          var active = entry.id === '__off__' ? !on : (on && cur === entry.id);
          entry.btn.classList.toggle('is-active', active);
          entry.btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      };
      var offBtn = document.createElement('button');
      offBtn.type = 'button';
      offBtn.textContent = '关闭粒子';
      offBtn.addEventListener('click', function () { setVisual({ particles: { enabled: false } }); syncFxBtns(); });
      quickGrid.appendChild(offBtn);
      fxBtns.push({ id: '__off__', btn: offBtn });
      PARTICLE_PRESETS.forEach(function (pp) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = pp.label;
        b.addEventListener('click', function () {
          setVisual({ particles: { enabled: true, preset: pp.id, color: pp.color || state.visual.particles.color } });
          syncFxBtns();
        });
        quickGrid.appendChild(b);
        fxBtns.push({ id: pp.id, btn: b });
      });
      syncFxBtns();
      particleGroup.appendChild(quickGrid);
      particleGroup.appendChild(makeCheckRow('Canvas 粒子', function () { return state.visual.particles.enabled; }, function (v) { setVisual({ particles: { enabled: v } }); }));
      particleGroup.appendChild(makeVisualSelect('粒子类型', PARTICLE_PRESETS, function () { return state.visual.particles.preset; }, function (v) { setVisual({ particles: { preset: v } }); }));
      particleGroup.appendChild(makeVisualRange('粒子密度', 0, 1, 0.01, function () { return state.visual.particles.density; }, function (v) { setVisual({ particles: { density: v } }); }, function (v) { return Math.round(v * 100) + '%'; }));
      particleGroup.appendChild(makeVisualRange('粒子大小', 1, 40, 1, function () { return state.visual.particles.size; }, function (v) { setVisual({ particles: { size: v } }); }, function (v) { return Math.round(v) + 'px'; }));
      particleGroup.appendChild(makeVisualSelect('混合模式', BLEND_MODES, function () { return state.visual.particles.blend; }, function (v) { setVisual({ particles: { blend: v } }); }));
      secC.body.appendChild(particleGroup);

      function resetAll() {
        clearModelTemplate();
        state.cinema = false;
        if (state.packConfig) {
          state.packEnabled = true;
          state.filter = extend({}, state.packConfig.filter);
          state.visual = normalizeVisual(JSON.parse(JSON.stringify(state.packConfig.visual)));
          state.layers = extend({}, state.packConfig.layers);
          state.urp = state.packConfig.urp ? JSON.parse(JSON.stringify(state.packConfig.urp)) : null;
          state.configSource = state.packConfig.source;
          setOverlayImage(state.visual.overlay.enabled ? (state.visual.overlay.url || state.visual.overlay.image) : '');
          safeToast('已恢复资源包默认后期');
        } else {
          state.filter = extend({}, DEFAULTS);
          state.visual = normalizeVisual(null);
          state.urp = null;
          state.configSource = '';
          setOverlayImage('');
        }
        applyCanvasFilter();
        updateVignette();
        updateCinemaLayout();
        syncFxLayers();
        syncUi();
        emitChange();
      }

      var actions = document.createElement('div');
      actions.className = 'arthub-fx-actions';
      var resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.textContent = '一键重置';
      resetBtn.addEventListener('click', resetAll);
      var exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.textContent = '导出配置 JSON';
      exportBtn.addEventListener('click', downloadConfig);
      actions.appendChild(resetBtn);
      actions.appendChild(exportBtn);
      secC.body.appendChild(actions);

      localUi.sourceEl = document.createElement('div');
      localUi.sourceEl.className = 'arthub-fx-status';
      localUi.sourceEl.textContent = state.configSource ? ('配置来源：' + state.configSource) : '';
      secC.body.appendChild(localUi.sourceEl);

      root.appendChild(secC);

      ui = localUi;
      return root;
    }

    function rebuildPanel() {
      if (!mounted || !mounted.container) return;
      mounted.container.textContent = '';
      mounted.container.appendChild(buildPanel());
      syncUi();
    }

    function mount(containerEl) {
      if (!containerEl) return null;
      ensureStyle();
      var container = document.createElement('div');
      container.className = 'arthub-fx-panel';
      containerEl.appendChild(container);
      mounted = { container: container, host: containerEl };
      rebuildPanel();

      var st = getStageEl();
      if (st) {
        ensureOverlays();
        ensureFxLayers();
        updateCinemaLayout();
        updateVignette();
        applyCanvasFilter();
        syncFxLayers();
        attachObserver(st);
      }

      return {
        el: container,
        update: function () { syncUi(); },
        refresh: function () { rebuildPanel(); },
        destroy: function () {
          if (container && container.parentNode) container.parentNode.removeChild(container);
          if (mounted && mounted.container === container) mounted = null;
        }
      };
    }

    function attachObserver(st) {
      if (observer || !st) return;
      if (typeof ResizeObserver !== 'function') return;
      try {
        observer = new ResizeObserver(function () { updateCinemaLayout(); });
        observer.observe(st);
      } catch (e) { observer = null; }
    }

    function updateLayout() {
      var st = getStageEl();
      if (st) {
        ensureOverlays();
        ensureFxLayers();
        attachObserver(st);
      }
      updateCinemaLayout();
      updateVignette();
      applyCanvasFilter();
      syncFxLayers();
    }

    // ---- config loading ----

    function dirOf(path) {
      if (!path || typeof path !== 'string') return '';
      var p = path.replace(/\\/g, '/');
      var i = p.lastIndexOf('/');
      return i >= 0 ? p.slice(0, i) : '';
    }

    function joinUrl(base, file) {
      if (!base) return '';
      return base.replace(/\/+$/, '') + '/' + file.replace(/^\/+/, '');
    }

    function encodeRelSegments(segs) {
      return segs.map(function (s) {
        try { return encodeURIComponent(s); } catch (e) { return s; }
      }).join('/');
    }

    function buildPrefixes(job) {
      var out = [];
      var seen = {};

      function push(u) {
        if (!u) return;
        var k = u.replace(/\/+$/, '');
        if (seen[k]) return;
        seen[k] = true;
        out.push(k);
      }

      if (Array.isArray(job.baseUrls)) {
        job.baseUrls.forEach(function (b) { if (typeof b === 'string' && b) push(b); });
      }

      var baseRoot = null;
      if (job.packId != null) baseRoot = '/__packs/' + encodeURIComponent(String(job.packId)) + '/files';

      var relDir = null;
      var item = job.item;
      if (item) {
        if (typeof item.entry === 'string' && item.entry) relDir = dirOf(item.entry);
        else if (Array.isArray(item.files) && typeof item.files[0] === 'string' && item.files[0]) relDir = dirOf(item.files[0]);
        else if (typeof item.dir === 'string' && item.dir) relDir = item.dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        else if (typeof item.id === 'string' && item.id) relDir = item.id.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      }

      if (baseRoot) {
        if (relDir != null) {
          var segs = relDir ? relDir.split('/').filter(function (x) { return x !== '' && x !== '.' && x !== '..'; }) : [];
          for (var keepLen = segs.length; keepLen >= 0; keepLen--) {
            var keep = segs.slice(0, keepLen);
            push(baseRoot + (keep.length ? '/' + encodeRelSegments(keep) : ''));
          }
        } else {
          push(baseRoot);
        }
      } else if (relDir != null && Array.isArray(job.baseUrls) && job.baseUrls.length) {
        job.baseUrls.forEach(function (b) {
          if (typeof b === 'string' && b) push(b);
        });
      }

      return out;
    }

    function fetchJson(url, signal) {
      var opts = { credentials: 'same-origin', cache: 'no-cache' };
      if (signal) opts.signal = signal;
      return fetch(url, opts).then(function (res) {
        if (!res || !res.ok) return null;
        return res.text().then(function (txt) {
          if (!txt) return null;
          try { return JSON.parse(txt); } catch (e) { return null; }
        });
      }).catch(function () { return null; });
    }

    var missingConfigUrls = {};
    function loadConfigForPath(job) {
      job = job || {};
      var signal = job.signal;
      var prefixes = buildPrefixes(job);
      if (!prefixes.length) return Promise.resolve(null);

      var preloaded = isObj(job.preloadedSceneData) ? job.preloadedSceneData : null;
      var preloadedConsumed = false;

      function tryFile(prefix, idx, prefixIndex) {
        if (idx >= CONFIG_FILES.length) return Promise.resolve(null);
        var file = CONFIG_FILES[idx];
        var isScene = file === 'scene.json' || file === 'arthub-scene.json';
        if (preloaded && isScene && !preloadedConsumed) {
          // 预加载的 scene.json 只能在最外层（最后一个前缀）兜底使用；
          // 否则会抢占同目录/上层目录里更优先的 filter.json / arthub-visual.json。
          if (prefixIndex === prefixes.length - 1) {
            preloadedConsumed = true;
            return Promise.resolve({ file: file, cfg: preloaded, auto: false, prefix: prefix });
          }
          return tryFile(prefix, idx + 1, prefixIndex);
        }
        var url = joinUrl(prefix, file);
        var urlKey = url.toLowerCase();
        if ((job.configUrls && !job.configUrls.has(urlKey)) || missingConfigUrls[urlKey]) {
          return tryFile(prefix, idx + 1, prefixIndex);
        }
        return fetchJson(url, signal).then(function (cfg) {
          if (isObj(cfg)) {
            return { file: file, cfg: cfg, auto: !!CONFIG_AUTO_FILES[file], prefix: prefix };
          }
          if (!signal || !signal.aborted) missingConfigUrls[urlKey] = true;
          return tryFile(prefix, idx + 1, prefixIndex);
        });
      }

      function tryPrefix(i) {
        if (signal && signal.aborted) return Promise.resolve(null);
        if (i >= prefixes.length) return Promise.resolve(null);
        return tryFile(prefixes[i], 0, i).then(function (hit) {
          if (hit) return hit;
          return tryPrefix(i + 1);
        });
      }

      return tryPrefix(0).then(function (hit) {
        if (!hit) return null;
        if (signal && signal.aborted) return null;
        applyConfig(hit.cfg, hit.file, { baseUrl: hit.prefix ? hit.prefix.replace(/\/+$/, '') + '/' : '' });
        if (hit.auto) safeToast('已自动应用 ' + hit.file);
        return hit.cfg;
      });
    }

    // public API
    var api = {
      mount: mount,
      setFilter: setFilter,
      getFilter: function () { return extend({}, state.filter); },
      setVisual: setVisual,
      getVisual: function () { return JSON.parse(JSON.stringify(state.visual)); },
      setOverlayImage: setOverlayImage,
      getConfigSource: function () { return state.configSource; },
      getConfigHash: function () { return state.configHash; },
      getPostState: getPostState,
      setPackEnabled: setPackEnabled,
      isPackEnabled: function () { return !!(state.packConfig && state.packEnabled); },
      setWebglPostActive: setWebglPostActive,
      clearModelTemplate: clearModelTemplate,
      getPresets: function () { return PRESETS.slice(); },
      setCinema: setCinema,
      getCinema: function () { return !!state.cinema; },
      setLayers: setLayers,
      getLayers: function () { return extend({}, state.layers); },
      applyConfig: applyConfig,
      resetForModel: resetForModel,
      setModelKey: setModelKey,
      getModelKey: function () { return state.modelKey; },
      flushModelSave: flushModelSave,
      restoreModelState: restoreModelState,
      saveModelTemplate: persistModelTemplate,
      savePreset: addCustomPreset,
      deletePreset: deleteCustomPreset,
      getCustomPresets: customPresets,
      loadConfigForPath: loadConfigForPath,
      setActiveEngine: setActiveEngine,
      registerEffectHook: registerEffectHook,
      updateLayout: updateLayout,
      applyCanvasFilter: applyCanvasFilter,
      exportFilterConfig: exportFilterConfig,
      exportConfig: exportFilterConfig,
      downloadConfig: downloadConfig,
      refreshUi: refreshUi
    };

    // eager init
    if (getStageEl()) {
      ensureStyle();
      ensureOverlays();
      ensureFxLayers();
      updateCinemaLayout();
      updateVignette();
      applyCanvasFilter();
      syncFxLayers();
      attachObserver(getStageEl());
    }

    api.__destroy = function () {
      destroyed = true;
      stopFxLoop();
      if (observer) { try { observer.disconnect(); } catch (e) { /* noop */ } observer = null; }
      var st = getStageEl();
      if (st) {
        ['#arthubCinemaMask', '#arthubStageVignette', '#arthubStageBloom', '#arthubStageFxOverlay'].forEach(function (sel) {
          var el = st.querySelector(sel);
          if (el && el.parentNode) el.parentNode.removeChild(el);
        });
      }
      if (mounted && mounted.container && mounted.container.parentNode) {
        mounted.container.parentNode.removeChild(mounted.container);
      }
      mounted = null;
      hooks.length = 0;
    };

    return api;
  }

  K.createStageEffects = function (options) {
    var inst = createStageEffects(options);
    if (!K.stageEffects) {
      try { Object.defineProperty(K, 'stageEffects', { value: inst, writable: true, configurable: true, enumerable: true }); }
      catch (e) { K.stageEffects = inst; }
    }
    return inst;
  };

  K.STAGE_EFFECT_PRESETS = PRESETS;
  K.STAGE_EFFECT_DEFAULTS = DEFAULTS;
  K.STAGE_EFFECT_DEFAULT_LAYERS = DEFAULT_LAYERS;
  K.STAGE_EFFECT_DEFAULT_VISUAL = DEFAULT_VISUAL;
  K.STAGE_EFFECT_PARTICLE_PRESETS = PARTICLE_PRESETS;
})();
