const DEFAULTS = { cw: 1920, ch: 1080 };

function enc(s) {
  try { return encodeURIComponent(String(s)); } catch (e) { return String(s); }
}

function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function pick(...vals) {
  for (const v of vals) if (v != null) return v;
  return undefined;
}

function minorOf(spineVer) {
  const s = String(spineVer || '').trim();
  const m = s.match(/^4\.(\d+)/);
  if (m) return `4.${m[1]}`;
  if (/^3\.8/.test(s)) return '3.8';
  return '4.1';
}

async function resolveVendorScript(K, spineVer) {
  const minor = minorOf(spineVer);
  if (minor === '4.1') return { minor, url: '/common/vendor/spine-webgl.js' };
  if (minor === '4.0' || minor === '4.2') return { minor, url: `/common/vendor/spine-webgl-${minor}.js` };
  return { minor: '3.8', url: '/common/vendor/spine-player.js' };
}

function loadingText(sig) {
  return !!sig && sig.aborted;
}

function fetchText(url, signal) {
  return fetch(url, { signal }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.text();
  });
}

function loadImageSafe(url, signal) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => finish({ ok: true, img });
      img.onerror = () => finish({ ok: false, img: null });
      if (signal) signal.addEventListener('abort', () => finish({ ok: false, img: null }), { once: true });
      img.src = url;
    } catch (e) {
      finish({ ok: false, img: null });
    }
  });
}

function disposeImageHooks(store) {
  try { store.clear(); } catch (e) { /* noop */ }
}

function clampNum(v, lo, hi) {
  return Math.min(hi, Math.max(lo, num(v, lo)));
}

function isCutsceneVoiceFile(name) {
  const hay = String(name || '').toLowerCase();
  return /cut_?scene/i.test(hay) || /(?:^|[_\-\s/])(?:story|scenario)(?:[_\-\s./\d]|$)/i.test(hay);
}

/**
 * 构建技能过场音频时间轴：
 *  1. 优先读取 scene.json 的 audioTimeline（{phase,time,file,type,volume} 或 {events:[...]}）；
 *  2. 没有显式时间轴时，用 timeline.audioEvents / spineClips 的 cut_* 起始时间推导：
 *     - 语音取 audioFiles 中 Cutscene 类文件，按 cut 阶段起点排序；
 *     - 音效取 sfxFiles，按 audioEvents.start 排序。
 * 返回值 exact=true 表示时间轴由资源包显式提供（精确触发），false 为推导（近似）。
 */
function buildCutsceneAudioTimeline(sceneData) {
  const sd = sceneData || {};
  const fallbackDuration = Math.max(0.5, num(sd?.timeline?.duration, 0) || 8);
  const out = [];
  const normFile = (f) => String(f || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const push = (entry) => {
    const file = normFile(entry && entry.file);
    if (!file) return;
    const time = Math.max(0, num(entry.time, 0));
    if (out.some((x) => x.file === file && Math.abs(x.time - time) < 0.02)) return;
    out.push({
      time,
      file,
      type: entry.type === 'sfx' ? 'sfx' : 'voice',
      volume: clampNum(entry.volume, 0, 1),
      phase: String(entry.phase || ''),
    });
  };

  const explicitRaw = Array.isArray(sd.audioTimeline) ? sd.audioTimeline
    : (sd.audioTimeline && Array.isArray(sd.audioTimeline.events) ? sd.audioTimeline.events : null);
  if (explicitRaw) {
    for (const e of explicitRaw) {
      if (!e) continue;
      push({
        file: e.file || e.path || e.src || e.audio,
        time: e.time != null ? e.time : e.start,
        type: e.type || e.kind,
        volume: e.volume != null ? e.volume : (String(e.type || '').toLowerCase() === 'sfx' ? 0.9 : 1),
        phase: e.phase || e.name || '',
      });
    }
    if (out.length) {
      out.sort((a, b) => a.time - b.time);
      const maxExplicit = out.reduce((m, e) => Math.max(m, e.time), 0);
      return { duration: Math.max(fallbackDuration, maxExplicit + 0.5), events: out, exact: true };
    }
  }

  const audioFiles = (Array.isArray(sd.audioFiles) ? sd.audioFiles : []).map(normFile);
  const sfxFiles = (Array.isArray(sd.sfxFiles) ? sd.sfxFiles : []).map(normFile);
  const allSounds = audioFiles.concat(sfxFiles);
  const voices = audioFiles.filter(isCutsceneVoiceFile);
  const cutsceneSfx = allSounds.filter((f) => /(?:^|[_\-\s/])(sfx|se|sound|hit|slash|magic|explosion|impact)(?:[_\-\s./\d]|$)/i.test(f));
  const events = (Array.isArray(sd?.timeline?.audioEvents) ? sd.timeline.audioEvents : [])
    .filter((e) => e && Number.isFinite(Number(e.start)))
    .sort((a, b) => num(a.start, 0) - num(b.start, 0));
  const cutClips = (Array.isArray(sd?.timeline?.spineClips) ? sd.timeline.spineClips : [])
    .filter((c) => c && /^(?:cut_|cut\d|cut$)/i.test(String(c.name || '').trim()))
    .sort((a, b) => num(a.start, 0) - num(b.start, 0));
  const phaseTimes = cutClips.length
    ? cutClips.map((c) => num(c.start, 0))
    : events.map((e) => num(e.start, 0)).filter((t) => t > 0);

  voices.forEach((file, i) => {
    const t = i === 0 ? 0.15 : (phaseTimes[i] != null ? phaseTimes[i] : (fallbackDuration * (i + 1)) / (voices.length + 1));
    push({ file, time: Math.min(Math.max(0.05, t), fallbackDuration - 0.1), type: 'voice', volume: 1, phase: 'voice_' + (i + 1) });
  });
  cutsceneSfx.forEach((file, i) => {
    const t = events[i] != null ? num(events[i].start, 0) : 0;
    push({ file, time: t, type: 'sfx', volume: 0.9, phase: 'sfx_' + (i + 1) });
  });
  // 若资源包只有 audioFiles 但一个 Cutscene 语音都没有，则不做任何自动播放，避免乱播立绘语音
  out.sort((a, b) => a.time - b.time);
  return { duration: fallbackDuration, events: out, exact: false };
}

function createCutsceneAudio(ctx) {
  const sceneData = (ctx && ctx.sceneData) || {};
  const sceneBaseUrl = String((ctx && ctx.sceneBaseUrl) || '');
  const timeline = buildCutsceneAudioTimeline(sceneData);
  const events = timeline.events;
  const masterVolume = () => {
    try {
      return (typeof window !== 'undefined' && window.ArtHubAudio && typeof window.ArtHubAudio.getVolume === 'function')
        ? clampNum(window.ArtHubAudio.getVolume(), 0, 1) : 0.85;
    } catch (e) { return 0.85; }
  };
  const fileUrl = (file) => {
    const clean = String(file || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!sceneBaseUrl) return clean;
    return sceneBaseUrl + clean.split('/').map(enc).join('/');
  };
  let started = false;
  let playing = false;
  let muted = false;
  let lastTime = 0;
  let pausedByVisibility = false;

  function ensureEl(ev) {
    if (ev._el) return ev._el;
    try {
      const a = new Audio(fileUrl(ev.file));
      a.preload = 'auto';
      a.volume = clampNum(masterVolume() * ev.volume, 0, 1);
      a.muted = muted;
      ev._el = a;
    } catch (e) { ev._el = null; }
    return ev._el;
  }

  function playEvent(ev, offset) {
    const el = ensureEl(ev);
    if (!el) return false;
    try {
      el.currentTime = Math.max(0, num(offset, 0));
      el.volume = clampNum(masterVolume() * ev.volume, 0, 1);
      el.muted = muted;
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      ev.played = true;
      return true;
    } catch (e) { return false; }
  }

  function stopAll(resetPlayed) {
    for (const ev of events) {
      const el = ev._el;
      if (!el) continue;
      try { el.pause(); el.currentTime = 0; } catch (e) { /* noop */ }
      if (resetPlayed) ev.played = false;
    }
  }

  function activeEls() {
    return events.map((ev) => ev._el).filter(Boolean).filter((el) => !el.paused && !el.ended && el.readyState > 0);
  }

  function pauseAll() {
    for (const el of activeEls()) { try { el.pause(); } catch (e) { /* noop */ } }
  }

  function resumeAll() {
    for (const ev of events) {
      const el = ev._el;
      if (!el || el.ended) continue;
      try {
        if (el.currentTime > 0 || ev.played) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
      } catch (e) { /* noop */ }
    }
  }

  function start() {
    stopAll(true);
    started = true;
    playing = true;
    lastTime = 0;
    // 时间轴 0 秒处的事件立即触发
    for (const ev of events) if (ev.time <= 0.05) playEvent(ev, 0);
  }

  function tick(t, shouldPlay) {
    if (!started) return;
    if (!shouldPlay) {
      if (playing) { playing = false; pauseAll(); }
      return;
    }
    if (!playing) { playing = true; resumeAll(); }
    const time = Math.max(0, num(t, 0));
    if (time < lastTime - 0.05) {
      // 进度回退（拖动进度条）：重同步
      seekInternal(time);
      return;
    }
    for (const ev of events) {
      if (ev.played) continue;
      if (time + 0.02 >= ev.time) playEvent(ev, Math.max(0, time - ev.time));
    }
    lastTime = time;
    // 主音量联动（用户拖动全站音量时实时生效）
    for (const ev of events) {
      const el = ev._el;
      if (!el) continue;
      try { el.volume = clampNum(masterVolume() * ev.volume, 0, 1); el.muted = muted; } catch (e) { /* noop */ }
    }
  }

  function seekInternal(t) {
    const time = Math.max(0, num(t, 0));
    stopAll(true);
    lastTime = time;
    // 已经过去的事件标记为已触发；仍在播放窗口内的事件从对应偏移继续
    for (const ev of events) {
      if (ev.time > time + 0.02) continue;
      const offset = time - ev.time;
      const withinWindow = offset <= 6;
      if (withinWindow && playing) playEvent(ev, offset);
      else ev.played = true;
    }
  }

  function seek(t, shouldPlay) {
    if (!started) started = true;
    playing = shouldPlay !== false;
    seekInternal(t);
  }

  function setMuted(value) {
    muted = !!value;
    for (const ev of events) {
      if (ev._el) { try { ev._el.muted = muted; } catch (e) { /* noop */ } }
    }
  }

  function setPageHidden(hidden) {
    if (hidden) {
      if (playing) { pausedByVisibility = true; pauseAll(); }
    } else if (pausedByVisibility) {
      pausedByVisibility = false;
      if (playing) resumeAll();
    }
  }

  function dispose() {
    stopAll(false);
    for (const ev of events) {
      if (ev._el) { try { ev._el.src = ''; } catch (e) { /* noop */ } ev._el = null; }
    }
  }

  function snapshot() {
    return {
      exact: timeline.exact,
      duration: timeline.duration,
      timeline: events.map((ev) => ({ time: ev.time, file: ev.file, type: ev.type, volume: ev.volume, phase: ev.phase })),
      played: events.filter((ev) => ev.played).map((ev) => ev.file),
      active: events.filter((ev) => ev._el && !ev._el.paused && !ev._el.ended && ev._el.readyState > 0).map((ev) => ev.file),
      muted,
      playing,
      started,
    };
  }

  return { start, stop() { stopAll(true); playing = false; started = false; }, tick, seek, setMuted, setPageHidden, dispose, snapshot, timeline };
}


function normalizeColor(c) {
  if (!c) return null;
  if (Array.isArray(c)) {
    return { r: num(c[0], 0), g: num(c[1], 0), b: num(c[2], 0), a: num(c[3], 1) };
  }
  if (typeof c === 'object') {
    return { r: num(c.r, 0), g: num(c.g, 0), b: num(c.b, 0), a: num(c.a, 1) };
  }
  return null;
}

function detectVersion(model) {
  const v = model && model.version;
  if (v) return String(v);
  const sd = model && model.skeleton;
  if (sd && sd.version) return String(sd.version);
  return '3.8';
}

export async function loadCutsceneScene({ bundle, model, sceneData, sceneBaseUrl, canvas, signal, onProgress }) {
  const sd = sceneData || {};
  const size = Array.isArray(sd.canvasSize) && sd.canvasSize.length >= 2 ? sd.canvasSize : DEFAULTS_SIZE();
  const cw = Math.max(1, num(size[0], 1920));
  const ch = Math.max(1, num(size[1], 1080));

  function DEFAULTS_SIZE() { return [DEFAULTS.cw, DEFAULTS.ch]; }

  const progress = (p) => { try { if (typeof onProgress === 'function') onProgress(p); } catch (e) {} };

  const warnings = [];
  const K = (typeof window !== 'undefined') ? window.SpineKit : null;
  if (!K) throw new Error('SpineKit (window.SpineKit) not available');

  const spineVer = detectVersion(model);
  const vendor = await resolveVendorScript(K, spineVer);
  const minor = vendor.minor;
  const legacy = minor === '3.8';

  progress('正在加载 Spine ' + minor + ' 运行库');
  const loaded = await K.loadSpineVersion(minor, [vendor.url]);
  if (!loaded) throw new Error('Failed to load Spine ' + minor + ' runtime');
  const ns = K.spineNS[minor];
  if (!ns) throw new Error('Spine ' + minor + ' namespace unavailable');
  if (ns.webgl) Object.assign(ns, ns.webgl);
  if (loadingText(signal)) throw new DOMException('已取消加载', 'AbortError');

  function getAnimationModule() { return ns.spine && ns.spine.AnimationState ? ns.spine : ns; }
  function getSkeletonClass() { const am = getAnimationModule(); return pick(am.Skeleton, ns.Skeleton); }
  function getStateClass() { const am = getAnimationModule(); return pick(am.AnimationState, ns.AnimationState); }
  function getStateDataClass() { const am = getAnimationModule(); return pick(am.AnimationStateData, ns.AnimationStateData); }

  const glCanvas = document.createElement('canvas');
  glCanvas.width = cw;
  glCanvas.height = ch;
  const glCtx = K.createGL(glCanvas, ns);
  if (!glCtx) throw new Error('无法创建 WebGL 上下文');
  const mgl = glCtx.mgl;
  const glRenderer = glCtx.renderer;
  const gl = mgl.gl;

  let atlasText = '';
  if (bundle && bundle.files && model && model.atlas) {
    atlasText = await bundle.files.get(model.atlas).text();
  } else if (model && typeof model.atlasText === 'string') {
    atlasText = model.atlasText;
  } else {
    throw new Error('无法读取 atlas');
  }
  if (loadingText(signal)) throw new DOMException('已取消加载', 'AbortError');

  const pageTextures = new Map();
  const glTextures = [];
  let atlas = legacy
    ? new ns.TextureAtlas(atlasText, () => ({ setFilters() {}, setWraps() {}, getImage: () => ({ width: 1, height: 1 }) }))
    : new ns.TextureAtlas(atlasText);

  for (let i = 0; i < atlas.pages.length; i++) {
    const page = atlas.pages[i];
    progress('正在读取贴图 ' + (i + 1) + ' / ' + atlas.pages.length);
    let imgUrl;
    if (bundle && bundle.files && model && model.atlas) {
      const file = bundle.resolve ? bundle.resolve(model.atlas, page.name) : page.name;
      imgUrl = bundle.url ? bundle.url(file) : (sceneBaseUrl || '') + enc(page.name);
    } else {
      imgUrl = (sceneBaseUrl || '') + enc(page.name);
    }
    const res = await loadImageSafe(imgUrl, signal);
    if (loadingText(signal)) throw new DOMException('已取消加载', 'AbortError');
    if (!res.ok || !res.img) throw new Error('贴图无法解码: ' + page.name);
    const texture = new ns.GLTexture(mgl, res.img);
    glTextures.push(texture);
    pageTextures.set(page.name, texture);
    if (!legacy) {
      try { page.texture = texture; page.setTexture && page.setTexture(texture); } catch (e) { /* noop */ }
    }
  }
  if (legacy) {
    atlas = new ns.TextureAtlas(atlasText, (name) => pageTextures.get(name));
    for (const page of atlas.pages) page.pma = true;
  }

  const loader = new ns.AtlasAttachmentLoader(atlas);
  const isJson = model && model.format === 'json';
  const reader = isJson ? new ns.SkeletonJson(loader) : new ns.SkeletonBinary(loader);
  let payload;
  if (isJson) {
    payload = (bundle && bundle.files && model.path)
      ? JSON.parse(await bundle.files.get(model.path).text())
      : model.json;
  } else {
    payload = (bundle && bundle.files && model.path)
      ? new Uint8Array(await bundle.files.get(model.path).arrayBuffer())
      : model.binary;
  }
  if (loadingText(signal)) throw new DOMException('已取消加载', 'AbortError');
  const skeletonData = reader.readSkeletonData(payload);
  if (!skeletonData) throw new Error('Failed to parse SkeletonData');

  const imageCache = new Map();
  const layersForPreload = [];
  const prefabValues = sd.prefabs && typeof sd.prefabs === 'object'
    ? (Array.isArray(sd.prefabs) ? sd.prefabs : Object.values(sd.prefabs))
    : [];
  for (const pref of prefabValues) {
    if (!Array.isArray(pref)) continue;
    for (const layer of pref) {
      if (!layer || layer.kind !== 'image' || !layer.tex) continue;
      if (layersForPreload.indexOf(layer.tex) < 0) layersForPreload.push(layer.tex);
    }
  }
  const baseUrlForTex = (sceneBaseUrl ? String(sceneBaseUrl) : '') + 'tex/';
  for (let i = 0; i < layersForPreload.length; i++) {
    const tex = layersForPreload[i];
    if (loadingText(signal)) throw new DOMException('已取消加载', 'AbortError');
    progress('正在读取场景贴图 ' + (i + 1) + ' / ' + layersForPreload.length);
    const url = baseUrlForTex + enc(tex);
    const res = await loadImageSafe(url, signal);
    if (res.ok) imageCache.set(tex, res.img);
    else warnings.push('image: ' + tex);
  }

  const activePrefabKey = pick(Array.isArray(sd.prefabs) && Object.keys(sd.prefabs)[0], null);
  const prefabOrder = [];
  if (sd.prefabs && typeof sd.prefabs === 'object') {
    if (Array.isArray(sd.prefabs)) {
      sd.prefabs.forEach((p, i) => prefabOrder.push(String(i)));
    } else {
      Object.keys(sd.prefabs).forEach((k) => prefabOrder.push(k));
    }
  }

  function prefabArray(key) {
    if (!sd.prefabs) return [];
    if (Array.isArray(sd.prefabs)) return sd.prefabs[num(key, 0)] || [];
    return sd.prefabs[key] || [];
  }

  function firstPrefabKey() {
    return prefabOrder.length ? prefabOrder[0] : null;
  }

  const loop2Key = prefabOrder.find((k) => /_loop_2$/i.test(k));
  const loopKey = prefabOrder.find((k) => /_loop$/i.test(k));
  // 注意：不能用 /_loop_2?$/ 判断主 prefab——它会漏掉以 "_loop" 结尾的 key，
  // 导致 000206 的「完整演出」实际复用循环 prefab（旧版问题之一）。
  const mainKey = prefabOrder.find((k) => !/_loop(?:_2)?$/i.test(k)) || firstPrefabKey();

  // 选取「打开就正常显示」的初始 prefab：
  // 提取工具对完整演出 prefab 只做了 t=0 快照，经常全部 inactive 或人物在画外；
  // 循环 prefab 才是可直接观看的稳定舞台，因此按可见层数 + 环形 prefab 加分来选。
  function prefabScore(key) {
    const arr = prefabArray(key);
    let score = 0;
    let activeSpine = 0;
    for (const layer of arr) {
      if (!layer || layer.active === false) continue;
      if (layer.kind === 'spine') {
        activeSpine += 1;
        score += 30;
        if (layer.startingAnimation) score += 12;
        const ax = Math.abs(num(layer.x, 0));
        const ay = Math.abs(num(layer.y, 0));
        const sc = Math.max(Math.abs(num(layer.scaleX, 1)), Math.abs(num(layer.scaleY, 1)));
        if (ax < cw * 1.1 && ay < ch * 1.5 && sc <= 3.5) score += 15;
        else score -= 25;
      } else if (layer.kind === 'image') {
        score += 8;
        if (Math.abs(num(layer.scaleX, 1)) > 4) score -= 6;
      }
    }
    if (activeSpine === 0) score -= 120;
    // 仅作同分微调：000206 两个循环 prefab 布局完全一致时优先第一个 _loop（正面吃东西的构图），
    // 067801 因 _loop_2 的骨骼实例更多会自然胜出（多骨骼同屏构图）。
    if (/_loop_2$/i.test(key)) score += 6;
    else if (/_loop$/i.test(key)) score += 8;
    return score;
  }

  const initialPrefabKey = prefabOrder.slice().sort((a, b) => prefabScore(b) - prefabScore(a))[0] || firstPrefabKey() || mainKey;
  const initialMode = initialPrefabKey === loop2Key ? '2' : (initialPrefabKey === loopKey ? '1' : 'full');

  const state = {
    mode: initialMode,
    prefabKey: initialPrefabKey || firstPrefabKey(),
    layerVis: { bg: true, char: true, fg: true, fx: true },
    paused: false,
    speed: 1,
    time: 0,
    duration: 1,
    baseDuration: 1,
    seqSegments: [],
    seqIndex: -1,
    seqDuration: 0,
    zoom: 1,
    view: { x: 0, y: 0 },
    postEffects: [],
    skeletons: [],
    prefabLayers: [],
    seqActive: false,
    seqNames: null,
  };

  const audio = createCutsceneAudio({ sceneData: sd, sceneBaseUrl });
  state.baseDuration = Math.max(
    0.5,
    num(sd?.timeline?.duration, 0) || 0,
    num(audio.timeline?.duration, 0) || 0,
    ...((skeletonData && Array.isArray(skeletonData.animations) ? skeletonData.animations : []).map((a) => num(a && a.duration, 0))),
    1,
  );
  state.duration = state.baseDuration;

  // 完整演出 prefab 若只有 t=0 快照（全部 inactive / 跑到画外），用可见性最好的循环 prefab 舞台布局来承载 cut 动画，
  // 避免按「完整演出」时开屏黑屏或人物缺失。普通 prefab 保持 scene.json 的真实层级不动。
  const layoutKey = (loop2Key || loopKey)
    ? [loop2Key, loopKey].filter(Boolean).sort((a, b) => prefabScore(b) - prefabScore(a))[0]
    : null;
  function composeLayers(key) {
    const own = prefabArray(key);
    if (!layoutKey || String(key) !== String(mainKey) || String(key) === String(layoutKey)) return own;
    const layout = prefabArray(layoutKey);
    if (!layout.length) return own;
    const out = [];
    for (const layoutLayer of layout) {
      if (!layoutLayer) continue;
      const clone = Object.assign({}, layoutLayer);
      const same = own.find((l) => l && l.name === layoutLayer.name);
      if (same) {
        if (same.startingAnimation) clone.startingAnimation = same.startingAnimation;
        // 不继承完整演出快照的 active=false（那会让整个舞台变黑）；可见性以循环 prefab 为准。
        if (same.kind === 'spine' && same.alpha != null) clone.alpha = same.alpha;
      }
      out.push(clone);
    }
    return out;
  }

  function instantiatePrefab(key) {
    const layers = composeLayers(key);
    const out = [];
    for (const layer of layers) {
      if (!layer) continue;
      const clone = Object.assign({}, layer);
      if (clone.kind === 'spine') {
        const Skel = getSkeletonClass();
        const AnimState = getStateClass();
        const AnimStateData = getStateDataClass();
        if (!Skel || !AnimState || !AnimStateData) {
          warnings.push('spine-classes-missing');
          continue;
        }
        const sk = new Skel(skeletonData);
        const stateData = new AnimStateData(skeletonData);
        const animState = new AnimState(stateData);
        clone._sk = sk;
        clone._animState = animState;
        clone._stateData = stateData;
        clone._current = null;
      } else if (clone.kind === 'image') {
        clone._img = imageCache.get(clone.tex) || null;
      }
      out.push(clone);
    }
    return out;
  }

  function findAnimationName(name) {
    if (!name) return '';
    try { return skeletonData.findAnimation(name) ? name : ''; } catch (e) { return ''; }
  }

  function defaultAnimationForLayer(layer) {
    const wanted = String((layer && layer.startingAnimation) || '');
    if (wanted && findAnimationName(wanted)) return wanted;
    if (/\(skeleton\)/i.test(String(layer && layer.name || '')) && findAnimationName('skeleton')) return 'skeleton';
    return '';
  }

  function setAnimationForLayer(layer, name, repeat) {
    if (!layer || layer.kind !== 'spine' || !layer._animState) return;
    try {
      const anim = skeletonData.findAnimation(name);
      if (anim) {
        layer._animState.setAnimation(0, name, !!repeat);
        layer._current = name;
      }
    } catch (e) {
      warnings.push('anim:' + name);
    }
  }

  // 区分「主角骨骼」与「同骨架的复制层」（如 067801 的 (skeleton) 骷髅兵层）：
  // cut 序列只允许套在主角骨骼上，否则同一套动作会被复制多份 → 重影。
  function isCharacterLayer(layer) {
    return !!layer && layer.kind === 'spine' && !/\(skeleton\)/i.test(String(layer.name || ''));
  }

  function characterLayers() {
    const list = state.skeletons.filter(isCharacterLayer);
    return list.length ? list : state.skeletons.slice();
  }

  function setAnimationOnCharacters(name, repeat) {
    for (const layer of characterLayers()) setAnimationForLayer(layer, name, !!repeat);
  }

  function applySkeletonTransform(layer, stepDt, playing) {
    const sk = layer._sk;
    if (!sk) return;
    sk.x = num(layer.x, 0);
    sk.y = num(layer.y, 0);
    sk.scaleX = num(layer.scaleX, 1);
    sk.scaleY = num(layer.scaleY, 1);
    if (playing && stepDt > 0) {
      try { layer._animState.update(stepDt); } catch (e) { /* noop */ }
    }
    try { layer._animState.apply(sk); } catch (e) { /* noop */ }
    // rotZ 必须在 apply 之后写入根骨，否则会被动画轨道覆盖（067801 的镜像/旋转层需要）
    const rot = num(layer.rotZ, 0);
    if (rot !== 0) {
      const rootBone = sk.getRootBone ? sk.getRootBone() : null;
      if (rootBone) {
        try { rootBone.rotation = rot; } catch (e) { /* noop */ }
      }
    }
    try { sk.updateWorldTransform(ns.Physics ? ns.Physics.update : undefined); } catch (e) {
      try { sk.updateWorldTransform(); } catch (_) { /* noop */ }
    }
  }

  function renderSkeletonLayer(layer, ctx2d, stepDt, playing) {
    const sk = layer._sk;
    if (!sk) return;
    applySkeletonTransform(layer, stepDt, playing);
    try {
      if (glRenderer && glRenderer.camera) {
        if (glRenderer.camera.position) {
          glRenderer.camera.position.x = 0;
          glRenderer.camera.position.y = 0;
        }
        glRenderer.camera.viewportWidth = cw;
        glRenderer.camera.viewportHeight = ch;
        glRenderer.camera.zoom = 1;
        if (typeof glRenderer.camera.update === 'function') glRenderer.camera.update();
      }
      if (typeof gl !== 'undefined' && gl) {
        gl.viewport(0, 0, cw, ch);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      if (glRenderer && typeof glRenderer.begin === 'function') glRenderer.begin();
      const pma = !!(atlas && atlas.pages && atlas.pages[0] && atlas.pages[0].pma);
      if (glRenderer && typeof glRenderer.drawSkeleton === 'function') glRenderer.drawSkeleton(sk, pma);
      if (glRenderer && typeof glRenderer.end === 'function') glRenderer.end();
      if (ctx2d && glCanvas) {
        ctx2d.save();
        ctx2d.globalAlpha = clampNum(num(layer.alpha, 1), 0, 1);
        ctx2d.drawImage(glCanvas, -cw / 2, -ch / 2, cw, ch);
        ctx2d.restore();
      }
    } catch (e) {
      warnings.push('render:' + (e && e.message ? e.message : String(e)));
    }
  }

  function drawParticles(ctx2d) {
    const parts = sd.particles;
    if (!Array.isArray(parts) || !parts.length) return;
    const count = Math.min(12, parts.length);
    const t = state.time;
    for (let i = 0; i < count; i++) {
      const p = parts[i];
      if (!p) continue;
      const col = normalizeColor(p.startColor);
      const a = col ? Math.max(0, Math.min(1, col.a)) : 0.35;
      const r = col ? col.r : 255;
      const g = col ? col.g : 255;
      const b = col ? col.b : 255;
      const cx = ((i * 0.37) % 1) * cw / 2 - cw / 4 + Math.sin(t * 0.5 + i) * 40;
      const cy = ((i * 0.61 + t * 0.02) % 1) * ch / 2 - ch / 4;
      const rad = 40 + (i % 5) * 12;
      try {
        const grad = ctx2d.createRadialGradient(cx, cy, 0, cx, cy, rad);
        grad.addColorStop(0, `rgba(${r},${g},${b},${a * 0.5})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx2d.globalCompositeOperation = 'lighter';
        ctx2d.fillStyle = grad;
        ctx2d.beginPath();
        ctx2d.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx2d.fill();
      } catch (e) { /* noop */ }
    }
    ctx2d.globalCompositeOperation = 'source-over';
  }

  // 按 1920×1080 舞台坐标系绘制全部图层（供实时舞台与导出/裁切共用）
  function drawLayerList(ctx2d, stepDt, playing) {
    const layers = state.prefabLayers;
    for (const layer of layers) {
      if (!layer || layer.active === false) continue;
      if (layer.kind === 'image') {
        const slot = layer.slot;
        if (slot === 'fg' && !state.layerVis.fg) continue;
        if (slot !== 'fg' && !state.layerVis.bg) continue;
        const img = layer._img;
        if (!img) continue;
        ctx2d.save();
        ctx2d.globalAlpha = Math.max(0, Math.min(1, num(layer.alpha, 1)));
        ctx2d.translate(num(layer.x, 0), -num(layer.y, 0));
        if (num(layer.rotZ, 0) !== 0) ctx2d.rotate(-num(layer.rotZ, 0) * Math.PI / 180);
        ctx2d.scale(num(layer.scaleX, 1), num(layer.scaleY, 1));
        const lw = num(layer.w, img.width || cw);
        const lh = num(layer.h, img.height || ch);
        try { ctx2d.drawImage(img, -lw / 2, -lh / 2, lw, lh); } catch (e) { /* noop */ }
        ctx2d.restore();
      } else if (layer.kind === 'spine') {
        if (!state.layerVis.char) continue;
        renderSkeletonLayer(layer, ctx2d, stepDt, playing);
      }
    }
  }

  // 离屏整舞台渲染：1:1 世界单位绘制到 1920×1080 画布，供 capture.draw 裁切/缩放导出使用
  var captureStageCanvas = null;
  var captureTargetCanvas = null;
  function renderFullStageCanvas() {
    if (!captureStageCanvas) captureStageCanvas = document.createElement('canvas');
    if (captureStageCanvas.width !== cw) captureStageCanvas.width = cw;
    if (captureStageCanvas.height !== ch) captureStageCanvas.height = ch;
    const ctx2d = captureStageCanvas.getContext('2d');
    if (!ctx2d) return captureStageCanvas;
    ctx2d.setTransform(1, 0, 0, 1, 0, 0);
    ctx2d.clearRect(0, 0, cw, ch);
    ctx2d.save();
    ctx2d.translate(cw / 2, ch / 2);
    drawLayerList(ctx2d, 0, false);
    if (state.layerVis.fx && Array.isArray(sd.particles) && sd.particles.length) {
      try { drawParticles(ctx2d); } catch (e) { /* noop */ }
    }
    for (const fn of state.postEffects) {
      try { fn({ ctx2d, cw, ch, dt: 0, view: { x: 0, y: 0, zoom: 1, playing: false, speed: 1 }, sceneData: sd }); } catch (e) { /* noop */ }
    }
    ctx2d.restore();
    return captureStageCanvas;
  }

  function render(dt, view) {
    if (!canvas) return;
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const cwClient = canvas.clientWidth || cw;
    const chClient = canvas.clientHeight || ch;
    const w = Math.max(1, Math.floor(cwClient * dpr));
    const h = Math.max(1, Math.floor(chClient * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    ctx2d.setTransform(1, 0, 0, 1, 0, 0);
    ctx2d.clearRect(0, 0, w, h);

    const v = view || {};
    const playing = v.playing !== false && !state.paused;
    state.lastPlaying = playing;
    const speed = Number.isFinite(v.speed) ? v.speed : state.speed;
    const zoom = Number.isFinite(v.zoom) && v.zoom > 0 ? v.zoom : state.zoom;
    const vx = Number.isFinite(v.x) ? v.x : (state.view.x || 0);
    const vy = Number.isFinite(v.y) ? v.y : (state.view.y || 0);
    const stepDt = (Number.isFinite(dt) ? Math.max(0, dt) : 0) * (playing ? speed : 0);

    const baseScale = Math.min(cwClient / cw, chClient / ch);
    const scale = baseScale * zoom;
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2d.translate(cwClient / 2 + vx, chClient / 2 + vy);
    ctx2d.scale(scale, scale);

    drawLayerList(ctx2d, stepDt, playing);

    if (state.layerVis.fx && Array.isArray(sd.particles) && sd.particles.length) {
      drawParticles(ctx2d);
    }

    for (const fn of state.postEffects) {
      try { fn({ ctx2d, cw, ch, dt: stepDt, view: { x: vx, y: vy, zoom, playing, speed }, sceneData: sd }); } catch (e) { /* noop */ }
    }

    // 音频时间轴：按当前播放时间触发语音/音效，暂停时同步暂停，拖动进度条时由 seek 重同步
    audio.tick(state.time, playing);

    state.time += stepDt;
    if (state.seqActive) {
      const total = state.seqDuration || state.duration;
      if (state.time >= total - 0.001) {
        // 序列自然播放完：回到循环舞台（不 loop 回序列，避免“跳跃/重复”）
        state.seqActive = false;
        state.seqIndex = -1;
        const target = loopKey ? '1' : (loop2Key ? '2' : null);
        if (target) setMode(target, { keepTime: false });
        else state.time = 0;
      } else {
        applySequenceAt(state.time, false);
      }
    } else if (state.duration > 0.2 && state.time > state.duration * 1.5) {
      state.time = state.time % state.duration;
    }
  }

  function setPrefab(key) {
    if (!prefabOrder.includes(String(key))) return;
    state.prefabKey = String(key);
    state.prefabLayers = instantiatePrefab(state.prefabKey);
    state.skeletons = state.prefabLayers.filter((l) => l.kind === 'spine');
    for (const layer of state.skeletons) {
      const anim = defaultAnimationForLayer(layer);
      if (anim) {
        const repeat = /(?:^|[_-])(?:loop|idle|stand|skeleton)(?:[_-]?\d+)?$/i.test(anim) || anim === 'skeleton';
        setAnimationForLayer(layer, anim, repeat);
        layer._baseAnim = anim;
      }
    }
  }

  setPrefab(state.prefabKey);

  function resetLayerTracks(time, loopMode) {
    for (const layer of state.skeletons) {
      const tr = layer._animState && layer._animState.getCurrent && layer._animState.getCurrent(0);
      if (!tr) continue;
      const d = (tr.animation && tr.animation.duration) || 0;
      let target = Math.max(0, num(time, 0));
      if (loopMode && d > 0) target = target % d;
      else if (d > 0) target = Math.min(d, target);
      tr.trackTime = target;
      tr.animationLast = tr.nextAnimationLast = target;
    }
  }

  function setMode(mode, opts) {
    const m = String(mode);
    let key = null;
    if (m === 'full') key = mainKey;
    else if (m === '1') key = loopKey;
    else if (m === '2') key = loop2Key;
    if (key == null) return;
    const keepTime = !!(opts && opts.keepTime);
    state.mode = m;
    state.seqActive = false;
    state.seqNames = null;
    state.seqSegments = [];
    state.seqIndex = -1;
    state.duration = state.baseDuration;
    setPrefab(key);
    if (!keepTime) {
      state.time = 0;
      resetLayerTracks(0, m !== 'full');
      audio.start();
    } else {
      resetLayerTracks(state.time, m !== 'full');
      audio.seek(state.time, true);
    }
  }

  function getMode() { return state.mode; }

  function getPrefabKeys() { return prefabOrder.slice(); }

  function setLayers(patch) {
    if (!patch || typeof patch !== 'object') return;
    for (const k of ['bg', 'char', 'fg', 'fx']) {
      if (typeof patch[k] === 'boolean') state.layerVis[k] = patch[k];
    }
  }

  function getLayers() { return Object.assign({}, state.layerVis); }

  function play(name, repeat = true) {
    const n = String(name || '');
    if (n === 'loop_2') { setMode('2'); return { name: n, repeat: true }; }
    if (n === 'loop' || n === 'loop_1') { setMode('1'); return { name: n, repeat: true }; }
    if (/cut/i.test(n) && n !== 'skeleton') {
      // 完整演出里的单个 cut：只驱动主角骨骼，复制层（骷髅兵等）保持自己的待机动画
      if (state.mode !== 'full' || state.seqActive) setMode('full');
      state.seqActive = false;
      state.seqNames = null;
      state.seqSegments = [];
      state.seqIndex = -1;
      state.duration = state.baseDuration;
      setAnimationOnCharacters(n, !!repeat);
      state.time = 0;
      resetLayerTracks(0, false);
      audio.start();
    } else {
      setAnimationOnCharacters(n, !!repeat);
    }
    state.animName = n;
    return { name: n, repeat: !!repeat };
  }

  // ---------- 完整演出序列：按“时间→动画段”确定性驱动 ----------
  // 旧实现依赖 Spine 的 addAnimation 队列自然衔接，遇到多骨骼/多动画时容易与进度条脱节、
  // 出现 1_cut → 3_cut 跳播。这里改成：先按顺序生成段表，再按 state.time 选段并设置动画与轨道时间。
  function buildSequence(names) {
    const segs = [];
    let cursor = 0;
    for (const raw of (Array.isArray(names) ? names : [])) {
      const name = String(raw || '');
      let anim = null;
      try { anim = skeletonData.findAnimation(name); } catch (e) { anim = null; }
      if (!anim) continue;
      const dur = Math.max(0.05, num(anim.duration, 0.05));
      segs.push({ name, start: cursor, duration: dur });
      cursor += dur;
    }
    return segs;
  }

  function sequenceIndexAt(t) {
    const segs = state.seqSegments;
    if (!segs.length) return -1;
    const time = Math.max(0, num(t, 0));
    for (let i = 0; i < segs.length; i += 1) {
      if (time < segs[i].start + segs[i].duration) return i;
    }
    return segs.length - 1;
  }

  function applySequenceAt(t, force) {
    const segs = state.seqSegments;
    if (!segs.length) return;
    const time = Math.max(0, num(t, 0));
    const idx = sequenceIndexAt(time);
    const seg = segs[idx];
    if (!seg) return;
    const local = Math.max(0, Math.min(seg.duration - 0.001, time - seg.start));
    if (force || idx !== state.seqIndex) {
      state.seqIndex = idx;
      for (const layer of characterLayers()) {
        setAnimationForLayer(layer, seg.name, false);
        const tr = layer._animState && layer._animState.getCurrent && layer._animState.getCurrent(0);
        if (tr) {
          const animDur = num(tr.animation && tr.animation.duration, local);
          tr.trackTime = Math.min(local, Math.max(0, animDur));
          tr.animationLast = tr.nextAnimationLast = tr.trackTime;
        }
        applySkeletonTransform(layer, 0, false);
      }
    }
  }

  function getLayerDebug() {
    return state.prefabLayers.map((layer) => {
      const tr = layer._animState && layer._animState.getCurrent && layer._animState.getCurrent(0);
      let bounds = null;
      try {
        if (layer._sk && typeof layer._sk.getBounds === 'function') {
          const offset = { x: 0, y: 0 };
          const size = { x: 0, y: 0 };
          layer._sk.getBounds(offset, size, []);
          bounds = { x: Math.round(offset.x), y: Math.round(offset.y), w: Math.round(size.x), h: Math.round(size.y) };
        }
      } catch (e) { /* noop */ }
      return {
        name: layer.name,
        kind: layer.kind,
        slot: layer.slot,
        active: layer.active !== false,
        startingAnimation: layer.startingAnimation || '',
        current: (tr && tr.animation && tr.animation.name) || '',
        x: layer.x,
        y: layer.y,
        scaleX: layer.scaleX,
        scaleY: layer.scaleY,
        rotZ: layer.rotZ,
        alpha: layer.alpha,
        tex: layer.tex || '',
        bounds,
      };
    });
  }

  function getAnimationsDebug() {
    return (skeletonData && Array.isArray(skeletonData.animations) ? skeletonData.animations : [])
      .filter(Boolean)
      .map((a) => ({ name: a.name, duration: Math.round((a.duration || 0) * 1000) / 1000 }));
  }

  function debugGetAnimationDetail(name) {
    try {
      const anim = skeletonData.findAnimation(String(name || ''));
      if (!anim) return null;
      const out = { name: anim.name, duration: anim.duration, timelines: [] };
      for (const tl of (anim.timelines || [])) {
        const item = { type: (tl && tl.constructor && tl.constructor.name) || '', target: '', frames: [] };
        if (tl && tl.boneIndex != null) {
          item.target = 'bone:' + ((skeletonData.bones[tl.boneIndex] || {}).name || tl.boneIndex);
        } else if (tl && tl.slotIndex != null) {
          item.target = 'slot:' + ((skeletonData.slots[tl.slotIndex] || {}).name || tl.slotIndex);
        } else if (tl && tl.attachment) {
          item.target = 'attachment';
        }
        if (tl && tl.frames && typeof tl.frames.length === 'number') {
          item.frames = Array.from(tl.frames).slice(0, 60).map((v) => Math.round(Number(v) * 1000) / 1000);
        }
        out.timelines.push(item);
      }
      return out;
    } catch (e) { return null; }
  }

  function debugGetRootBones() {
    return state.skeletons.map((layer) => {
      const sk = layer._sk;
      const root = sk && sk.getRootBone ? sk.getRootBone() : null;
      return {
        name: layer.name,
        current: (layer._animState && layer._animState.getCurrent && layer._animState.getCurrent(0) && layer._animState.getCurrent(0).animation && layer._animState.getCurrent(0).animation.name) || '',
        sk: sk ? { x: Math.round(sk.x * 1000) / 1000, y: Math.round(sk.y * 1000) / 1000, scaleX: Math.round(sk.scaleX * 1000) / 1000, scaleY: Math.round(sk.scaleY * 1000) / 1000 } : null,
        root: root ? { x: Math.round(root.x * 1000) / 1000, y: Math.round(root.y * 1000) / 1000, scaleX: Math.round(root.scaleX * 1000) / 1000, scaleY: Math.round(root.scaleY * 1000) / 1000, rotation: Math.round(root.rotation * 1000) / 1000 } : null,
      };
    });
  }

  function debugSlotAttachments(filter) {
    const layer = characterLayers()[0] || state.skeletons[0];
    const sk = layer && layer._sk;
    if (!sk) return [];
    const re = filter ? new RegExp(String(filter), 'i') : null;
    return (sk.slots || [])
      .filter((slot) => !re || re.test(String((slot.data && slot.data.name) || slot.data.name || '')))
      .map((slot) => {
        let att = null;
        try { att = slot.getAttachment && slot.getAttachment(); } catch (e) { att = null; }
        const page = att && att.region && att.region.page ? att.region.page : null;
        return {
          name: (slot.data && slot.data.name) || '',
          attachment: (att && att.name) || '',
          page: page ? String(page.name || '') : '',
          pageTexture: page ? !!page.texture : false,
          region: att && att.region ? { u: att.region.u, v: att.region.v, w: att.region.width, h: att.region.height } : null,
          color: slot.color ? { r: Math.round(slot.color.r * 100) / 100, g: Math.round(slot.color.g * 100) / 100, b: Math.round(slot.color.b * 100) / 100, a: Math.round(slot.color.a * 100) / 100 } : null,
          bone: (slot.bone && slot.bone.data && slot.bone.data.name) || '',
        };
      });
  }

  function debugGetBounds() {
    return state.skeletons.map((layer) => {
      const sk = layer._sk;
      const out = { name: layer.name, ok: false, error: '', bounds: null };
      if (!sk) { out.error = 'no-skeleton'; return out; }
      if (typeof sk.getBounds !== 'function') { out.error = 'no-getBounds'; return out; }
      try {
        const Vec = ns.Vector2 || (getAnimationModule() && getAnimationModule().Vector2) || null;
        const offset = Vec ? new Vec() : { x: 0, y: 0, set(a, b) { this.x = a; this.y = b; } };
        const size = Vec ? new Vec() : { x: 0, y: 0, set(a, b) { this.x = a; this.y = b; } };
        sk.getBounds(offset, size, []);
        out.ok = true;
        out.bounds = {
          x: Math.round(offset.x * 100) / 100,
          y: Math.round(offset.y * 100) / 100,
          w: Math.round(size.x * 100) / 100,
          h: Math.round(size.y * 100) / 100,
          skScale: [Math.round(sk.scaleX * 1000) / 1000, Math.round(sk.scaleY * 1000) / 1000],
          skXY: [Math.round(sk.x * 100) / 100, Math.round(sk.y * 100) / 100],
        };
      } catch (e) {
        out.error = String(e && e.message || e);
      }
      return out;
    });
  }

  function debugAttachmentBounds(filter) {
    const layer = characterLayers()[0] || state.skeletons[0];
    const sk = layer && layer._sk;
    if (!sk) return [];
    const re = new RegExp(String(filter || '.'), 'i');
    const out = [];
    for (const slot of (sk.slots || [])) {
      let att = null;
      try { att = slot.getAttachment && slot.getAttachment(); } catch (e) { att = null; }
      if (!att) continue;
      const name = String((slot.data && slot.data.name) || '');
      if (!re.test(name)) continue;
      try {
        const count = att.worldVerticesLength ? att.worldVerticesLength / 2 : (att.region ? 4 : 0);
        if (!count) continue;
        const verts = new Array(count * 2).fill(0);
        att.computeWorldVertices(slot, 0, count, verts, 0, 2);
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let i = 0; i < verts.length; i += 2) {
          const x = verts[i], y = verts[i + 1];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        out.push({ slot: name, x: Math.round(minX * 10) / 10, y: Math.round(minY * 10) / 10, w: Math.round((maxX - minX) * 10) / 10, h: Math.round((maxY - minY) * 10) / 10 });
      } catch (e) {
        out.push({ slot: name, error: String(e && e.message || e) });
      }
    }
    return out;
  }

  function debugSetSkin(name) {
    const layer = characterLayers()[0] || state.skeletons[0];
    if (!layer || !layer._sk) return null;
    try {
      layer._sk.setSkinByName(String(name));
      layer._sk.setSlotsToSetupPose();
      layer._animState.apply(layer._sk);
      layer._sk.updateWorldTransform(ns.Physics ? (ns.Physics.pose || ns.Physics.update) : undefined);
      return layer._sk.getSkin && layer._sk.getSkin() ? layer._sk.getSkin().name : null;
    } catch (e) { return null; }
  }

  function debugGetSkinNames() {
    try { return (skeletonData.skins || []).map((s) => s.name); } catch (e) { return []; }
  }

  // 仅调试/自检用：按索引显示或隐藏某个舞台层，便于确认每套 SkeletonGraphic 到底画的是什么
  function debugSetLayer(index, patch) {
    const layer = state.prefabLayers[index];
    if (!layer || !patch) return null;
    if (typeof patch.active === 'boolean') layer.active = patch.active;
    if (patch.alpha != null) layer.alpha = clampNum(patch.alpha, 0, 1);
    return { index, name: layer.name, kind: layer.kind, active: layer.active !== false };
  }

  function debugSetOnlySpine(index) {
    let target = -1;
    state.prefabLayers.forEach((layer, i) => {
      if (layer.kind === 'spine') { layer.active = target < 0 ? i === index : false; if (i === index) target = i; }
    });
    return target;
  }

  function debugResetLayers() {
    const source = prefabArray(state.prefabKey) || [];
    state.prefabLayers.forEach((layer, i) => {
      const raw = source[i];
      layer.active = raw ? raw.active !== false : layer.kind === 'spine';
    });
  }

  function playSequence(names, loopLast = true) {
    const segs = buildSequence(names);
    if (!segs.length) return;
    state.mode = 'full';
    state.seqNames = segs.map((s) => s.name);
    state.seqSegments = segs;
    state.seqIndex = -1;
    state.seqLoopLast = !!loopLast;
    state.time = 0;
    setPrefab(mainKey || state.prefabKey);
    if (segs.length === 1) {
      state.seqActive = false;
      state.duration = state.baseDuration;
      setAnimationOnCharacters(segs[0].name, !!loopLast);
      resetLayerTracks(0, false);
      audio.start();
      return { names: state.seqNames, segments: segs, duration: state.duration };
    }
    state.seqActive = true;
    state.seqDuration = segs[segs.length - 1].start + segs[segs.length - 1].duration;
    state.duration = state.seqDuration;
    applySequenceAt(0, true);
    resetCharacterTracks(0);
    audio.start();
    return { names: state.seqNames, segments: segs, duration: state.seqDuration };
  }

  // 只回设“主角骨骼”的轨道时间，复制层继续各自循环，不参与 cut 序列
  function resetCharacterTracks(time) {
    for (const layer of characterLayers()) {
      const tr = layer._animState && layer._animState.getCurrent && layer._animState.getCurrent(0);
      if (!tr) continue;
      tr.trackTime = Math.max(0, num(time, 0));
      tr.animationLast = tr.nextAnimationLast = tr.trackTime;
    }
  }

  function setTools() {}

  function loop(value) {
    for (const layer of state.skeletons) {
      const tr = layer._animState && layer._animState.getCurrent && layer._animState.getCurrent(0);
      if (tr) tr.loop = !!value;
    }
  }

  function seek(t) {
    const duration = Math.max(0.1, state.duration || 0);
    const target = Math.max(0, Math.min(num(t, duration), duration));
    state.time = target;
    if (state.seqActive) {
      // 序列模式下按时间重新定位到对应 cut 段，避免“拖到哪里都在播第一段/跳段”
      state.seqIndex = -1;
      applySequenceAt(target, true);
      for (const layer of state.skeletons) {
        if (!layer._animState) continue;
        try { layer._animState.apply(layer._sk); } catch (e) { /* noop */ }
      }
    } else {
      resetLayerTracks(target, state.mode !== 'full');
      for (const layer of state.skeletons) {
        if (!layer._animState) continue;
        try { layer._animState.apply(layer._sk); } catch (e) { /* noop */ }
        try { layer._sk.updateWorldTransform(ns.Physics ? (ns.Physics.pose || ns.Physics.update) : undefined); } catch (e) {
          try { layer._sk.updateWorldTransform(); } catch (_) { /* noop */ }
        }
      }
    }
    // 拖动进度条时音频时间轴重同步（暂停状态下保持暂停，播放状态从对应偏移继续）
    audio.seek(target, false);
  }

  function playback() {
    const primary = state.skeletons.find((s) => !/\(skeleton\)/i.test(String(s.name || ''))) || state.skeletons[0];
    const tr = primary && primary._animState && primary._animState.getCurrent ? primary._animState.getCurrent(0) : null;
    const animDuration = (tr && tr.animation && tr.animation.duration) || 0;
    const duration = Math.max(0.1, state.duration || animDuration);
    return {
      name: (tr && tr.animation && tr.animation.name) || (state.seqActive ? (state.seqNames && state.seqNames[0]) || '' : ''),
      duration,
      time: state.mode === 'full' ? Math.min(duration, state.time) : (state.time % duration),
      loop: state.mode !== 'full',
      mode: state.mode,
      seqActive: !!state.seqActive,
      seqIndex: state.seqActive ? state.seqIndex : -1,
      seqCount: state.seqSegments.length,
      playing: state.lastPlaying !== false,
    };
  }

  function skin(name) {
    for (const layer of state.skeletons) {
      if (!layer._sk) continue;
      try {
        layer._sk.setSkinByName(name);
        layer._sk.setSlotsToSetupPose();
        layer._animState.apply(layer._sk);
        layer._sk.updateWorldTransform(ns.Physics ? (ns.Physics.pose || ns.Physics.update) : undefined);
      } catch (e) { /* noop */ }
    }
  }

  function capture() {
    return {
      isCutsceneScene: true,
      size: { width: cw, height: ch },
      pixelYUp: false,
      cropPreviewSize() { return { width: cw, height: ch, scale: 1, centerX: cw / 2, centerY: ch / 2, fullFrame: true }; },
      pngSize() { return { width: cw, height: ch, scale: 1, centerX: cw / 2, centerY: ch / 2, fullFrame: true }; },
      // 按请求的画幅/裁切框从 1920×1080 完整舞台中裁切输出：
      // size = {width,height,scale,centerX,centerY}（导出与自定义裁切编辑器共用同一坐标系）
      draw(time, size) {
        if (time != null) seek(time);
        const full = renderFullStageCanvas();
        const target = size && size.width > 0 && size.height > 0 ? size : { width: cw, height: ch, scale: 1, centerX: cw / 2, centerY: ch / 2 };
        const W = Math.max(1, Math.round(num(target.width, cw)));
        const H = Math.max(1, Math.round(num(target.height, ch)));
        const scale = Math.max(0.0001, num(target.scale, 1));
        const centerX = num(target.centerX, cw / 2);
        const centerY = num(target.centerY, ch / 2);
        const halfW = W / (2 * scale);
        const halfH = H / (2 * scale);
        // size 使用 0 基舞台坐标（centerX/centerY 以 1920×1080 左上角为原点），
        // 而完整舞台画布以画布中心为世界原点、Y 轴向上：
        //   pixelX = centerX - halfW
        //   pixelY = ch - centerY - halfH
        const sx = centerX - halfW;
        const sy = ch - centerY - halfH;
        const sw = halfW * 2;
        const sh = halfH * 2;
        if (!captureTargetCanvas) captureTargetCanvas = document.createElement('canvas');
        if (captureTargetCanvas.width !== W) captureTargetCanvas.width = W;
        if (captureTargetCanvas.height !== H) captureTargetCanvas.height = H;
        const ctx2d = captureTargetCanvas.getContext('2d');
        if (ctx2d) {
          ctx2d.setTransform(1, 0, 0, 1, 0, 0);
          ctx2d.clearRect(0, 0, W, H);
          try { ctx2d.drawImage(full, sx, sy, sw, sh, 0, 0, W, H); } catch (e) { /* noop */ }
        }
        return captureTargetCanvas;
      },
      measure() { return { minX: 0, minY: 0, maxX: cw, maxY: ch }; },
      rewind() {},
      dispose() {},
    };
  }

  const animations = (skeletonData && Array.isArray(skeletonData.animations) ? skeletonData.animations : [])
    .filter(Boolean)
    .map((a) => ({ name: a.name, duration: a.duration || 0 }));
  const skins = (skeletonData && Array.isArray(skeletonData.skins) ? skeletonData.skins : [])
    .filter(Boolean)
    .map((s) => s.name);

  const primaryInit = state.skeletons.find((s) => !/\(skeleton\)/i.test(String(s.name || ''))) || state.skeletons[0];
  const editorLayers = primaryInit
    ? [{ skeleton: primaryInit._sk, data: skeletonData, state: primaryInit._animState, atlas }]
    : [];
  let editor = null;
  try {
    if (typeof window !== 'undefined' && typeof window.createInteractionSpineEditor === 'function' && editorLayers.length) {
      editor = window.createInteractionSpineEditor({
        layers: editorLayers,
        ns,
        project: (x, y) => ({ x, y }),
        unproject: (x, y) => ({ x, y }),
      });
    }
  } catch (e) { editor = null; }
  if (!editor) {
    editor = {
      type: 'spine',
      parts: () => [],
      bones: () => [],
      before() {},
      after() {},
      isHidden: () => false,
      setVisible() {},
      setHidden() {},
      showAll() {},
      resetPose() {},
      capturePose: () => ({}),
      restorePose() {},
      apply() {},
      dispose() {},
      getState() { return {}; },
      setState() {},
      hidden: new Set(),
    };
  }

  function registerPostEffect(fn) {
    if (typeof fn === 'function') state.postEffects.push(fn);
    return () => {
      const i = state.postEffects.indexOf(fn);
      if (i >= 0) state.postEffects.splice(i, 1);
    };
  }

  function dispose() {
    audio.dispose();
    state.postEffects.length = 0;
    state.prefabLayers.length = 0;
    state.skeletons.length = 0;
    disposeImageHooks(imageCache);
    for (const t of glTextures) { try { t.dispose(); } catch (e) { /* noop */ } }
    try {
      if (glRenderer && glRenderer.dispose) glRenderer.dispose();
    } catch (e) { /* noop */ }
    try {
      if (gl && gl.getExtension) gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (e) { /* noop */ }
    if (canvas) {
      try {
        const ctx2d = canvas.getContext('2d');
        ctx2d && ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      } catch (e) { /* noop */ }
    }
  }

  function playSceneAudio() { audio.start(); return true; }
  function stopSceneAudio() { audio.stop(); }
  function setMuted(value) { audio.setMuted(value); }
  function getAudioState() { return audio.snapshot(); }
  function getAudioTimeline() { return audio.timeline.events.map((e) => ({ time: e.time, file: e.file, type: e.type, volume: e.volume, phase: e.phase })); }
  function seekAudio(t, shouldPlay) { audio.seek(t, shouldPlay !== false); }
  function getDuration() { return state.duration; }
  function getTime() { return state.time; }

  // 页面隐藏时暂停过场音频，回到页面再恢复（与播放器暂停/静音联动）
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      try { audio.setPageHidden(document.hidden); } catch (e) { /* noop */ }
    });
  }
  // 初始循环舞台一出现就启动音频时间轴（0 秒附近的语音/音效会按时间触发）
  try { audio.start(); } catch (e) { /* noop */ }

  progress({ stage: 'ready' });

  return {
    type: 'spine',
    isCutsceneScene: true,
    canvas,
    editor,
    animations,
    skins,
    warnings,
    setTools,
    dispose,
    play,
    playSequence,
    loop,
    seek,
    playback,
    skin,
    render,
    capture,
    setMode,
    getMode,
    getPrefabKey: () => state.prefabKey,
    getDuration,
    getTime,
    getLayerDebug,
    getAnimationsDebug,
    debugSetLayer,
    debugSetOnlySpine,
    debugResetLayers,
    debugGetAnimationDetail,
    debugGetRootBones,
    debugSlotAttachments,
    debugSetSkin,
    debugGetSkinNames,
    debugGetBounds,
    debugAttachmentBounds,
    setLayers,
    getLayers,
    getPrefabKeys,
    setPrefab,
    playSceneAudio,
    stopSceneAudio,
    setMuted,
    getAudioState,
    getAudioTimeline,
    seekAudio,
    getDuration,
    getTime,
    registerPostEffect,
    sceneData: sd,
    sceneBaseUrl,
  };
}
