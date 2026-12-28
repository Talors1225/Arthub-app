export class FatedSound {
  constructor(model, manifest, root, mode, debug = false) {
    this.model = model;
    this.files = {...manifest.files};
    this.voiceFiles = new Map();
    this.lastVoice = new Map();
    this.locales = new Set();
    this.voiceOrder = 'cycle';
    this.bgm = true;
    this.background = model.bgm || model.ambient;
    // Second-layer ambience: only treat model.ambient as an extra loop when a primary bgm exists.
    // Legacy packs with only model.ambient (no bgm fields) keep single-layer playback.
    const hasPrimary = Boolean(model.bgm || model.bgmIntro || model.bgmLoop);
    this.ambienceKey = hasPrimary && typeof model.ambient === 'string' && model.ambient ? model.ambient : null;
    this.ambienceSource = null;
    this.language = String(manifest.voiceLanguage || '').toUpperCase();
    const register = (key, paths) => {
      const variants = [...new Set((Array.isArray(paths) ? paths : [paths]).filter(p => typeof p === 'string' && p))];
      if (!variants.length) return;
      const ids = variants.map((file, index) => {
        const id = key + '#take-' + index;
        this.files[id] = file;
        return id;
      });
      this.voiceFiles.set(key, ids);
    };
    // Restrict the language menu to voices that belong to this character.
    const used = new Set();
    JSON.stringify(model, (k,value) => {
      if (k === 'voice' || k === 'voices') for (const event of [].concat(value || []))
        if (typeof event === 'string') used.add(event);
      return value;
    });
    for (const event of used) {
      const stem = event.replace(/_(KR|JP|KO|JA)$/i,'');
      for (const id of new Set([event, stem+'_KR',stem+'_JP',stem+'_JA',stem+'_KO'])) {
        if (!this.files[id] && !manifest.variants?.[id]) continue;
        const lang = /_(KR|JP|KO|JA)$/i.exec(id)?.[1]?.toUpperCase() || this.language || 'default';
        this.locales.add(lang === 'KO' ? 'KR' : lang === 'JA' ? 'JP' : lang);
        register(id, manifest.variants?.[id] || []);
      }
    }
    this.language = this.locales.has(this.language) ? this.language : [...this.locales][0] || 'default';
    this.fallbacks = new Map();
    for (const [id,takes] of this.voiceFiles)
      for (const take of takes) if (this.files[id]) this.fallbacks.set(take,id);
    this.loops = new Set(manifest.loops || []);
    this.root = root;
    this.mode = mode;
    this.volume = 1;
    this.channels = { bgm: 1, fx: 1, voice: 1 };
    this.debug = debug;
    this.controller = new AbortController();
    this.buffers = new Map();
    this.decoded = new Map();
    this.history = [];
    this.fxSources = [];
    this.voiceSources = [];
    this.fxHoldSources = new Set();
    this.fxSerial = 0;
    this.voiceSerial = 0;
    this.activeLoopEvent = null;
  }

  setBgm(enabled) {
    this.bgm = enabled;
    if (!enabled) this.stopAmbient();
    else this.unlock();
  }

  selectVoice(cue, key) {
    const input = cue.voices || cue.voice;
    const options = [];
    for (const event of [].concat(input || [])) {
      if (typeof event !== 'string') continue;
      const stem = event.replace(/_(KR|JP|JA|KO)$/i,'');
      const languages = this.language === 'JP' ? ['JP','JA'] : this.language === 'KR' ? ['KR','KO'] : [];
      const voice = languages.map(lang => stem + '_' + lang).find(id => this.files[id] || this.voiceFiles.has(id)) || event;
      const takes = this.voiceFiles.get(voice);
      if (takes) options.push(...takes);
      else if (this.files[voice]) options.push(voice);
    }
    if (!options.length) return null;
    const choices = [...new Map(options.map(id => [this.files[id],id])).values()];
    const previous = this.lastVoice.get(key);
    const prior = choices.findIndex(id => this.files[id] === previous);
    let index = 0;
    if (choices.length > 1 && this.voiceOrder === 'shuffle') {
      index = Math.floor(Math.random() * (choices.length - Number(prior >= 0)));
      if (prior >= 0 && index >= prior) index++;
    } else if (this.voiceOrder === 'cycle') index = (prior + 1) % choices.length;
    return choices[index];
  }

  contextReady() {
    if (this.context) return true;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return false;
    this.context = new Audio();
    this.masterGain = this.context.createGain();
    this.masterGain.gain.value = this.volume;
    this.bgmGain = this.context.createGain();
    this.bgmGain.gain.value = this.channels.bgm;
    this.fxGain = this.context.createGain();
    this.fxGain.gain.value = this.channels.fx;
    this.voiceGain = this.context.createGain();
    this.voiceGain.gain.value = this.channels.voice;
    this.bgmGain.connect(this.masterGain);
    this.fxGain.connect(this.masterGain);
    this.voiceGain.connect(this.masterGain);
    if (typeof this.context.createDynamicsCompressor === 'function') {
      const limiter = this.context.createDynamicsCompressor();
      limiter.threshold.value = -6;
      limiter.knee.value = 12;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;
      this.masterGain.connect(limiter);
      limiter.connect(this.context.destination);
      this.limiter = limiter;
      this.output = limiter;
    } else {
      this.masterGain.connect(this.context.destination);
      this.output = this.masterGain;
    }
    return true;
  }

  // Decode the current model's cues while the viewer is idle. This is safe
  // before the first gesture: an AudioContext starts suspended, but fetch and
  // decodeAudioData still work, so the first tap no longer waits for network.
  prime() {
    if (this.mode === 'off' || this.controller.signal.aborted) return;
    try {
      if (!this.contextReady()) return;
      if (!this.preloadJob) this.preloadJob = this.preload();
      return this.preloadJob;
    } catch (error) {
      this.note({ kind: 'error', message: error.message });
    }
  }

  // Prioritize ambient and group 1 ("1/*") cues with low concurrency (2) so
  // background warming does not stall the user's first interactive tap.
  preload() {
    const events = new Set();
    const collect = cue => {
      if (!cue) return;
      if (cue.fx) events.add(cue.fx);
      for (const id of [].concat(cue.voices || cue.voice || [])) if (typeof id === 'string') events.add(id);
    };
    const points = this.model.points || {};
    const orderedKeys = Object.keys(points).sort((a, b) => Number(!a.startsWith('1/')) - Number(!b.startsWith('1/')));
    for (const key of orderedKeys) {
      for (const list of Object.values(points[key] || {})) if (Array.isArray(list)) list.forEach(collect); else collect(list);
    }
    for (const cue of Object.values(this.model.scores || {})) collect(cue);
    const queue = [];
    const seen = new Set();
    const enqueue = event => {
      if (event && this.files[event] && !seen.has(event) && !this.decoded.has(event)) {
        seen.add(event);
        queue.push(event);
      }
    };
    if (this.bgm) {
      enqueue(this.background);
      if (this.ambienceKey) enqueue(this.ambienceKey);
    }
    for (const ids of this.voiceFiles.values()) enqueue(ids[0]);
    for (const event of events) enqueue(event);
    let next = 0;
    const worker = async () => {
      while (next < queue.length && !this.controller.signal.aborted) {
        const event = queue[next++];
        if (!this.decoded.has(event)) await this.buffer(event);
      }
    };
    return Promise.all(Array.from({ length: Math.min(2, queue.length) }, worker));
  }

  unlock() {
    if (this.mode === 'off' || this.controller.signal.aborted) return;
    try {
      if (!this.contextReady()) return;
      this.ready = (this.context.state === 'running' ? Promise.resolve() : this.context.resume())
        .then(() => {
          this.startAmbient();
          this.prime();
        })
        .catch(error => this.note({ kind: 'error', message: error.message }));
    } catch (error) {
      this.note({ kind: 'error', message: error.message });
    }
  }

  setMode(mode, unlock = true) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.stopReaction();
    if (mode === 'off') this.stopAmbient();
    else if (unlock) this.unlock();
  }

  _applyGain(node, value) {
    if (!node) return;
    const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
    if (this.context && typeof node.gain.setTargetAtTime === 'function' && this.context.state === 'running') {
      try {
        node.gain.setTargetAtTime(clamped, this.context.currentTime, 0.015);
        return;
      } catch {}
    }
    node.gain.value = clamped;
  }

  setVolume(value) {
    const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
    this.volume = clamped;
    this._applyGain(this.masterGain || this.output, clamped);
  }

  setVolumes(levels = {}) {
    if (Number.isFinite(levels.master)) this.setVolume(levels.master);
    for (const key of ['bgm', 'fx', 'voice']) {
      if (!Number.isFinite(levels[key])) continue;
      const clamped = Math.max(0, Math.min(1, levels[key]));
      this.channels[key] = clamped;
      this._applyGain(this[key + 'Gain'], clamped);
    }
  }

  buffer(event) {
    const file = this.files[event];
    if (!file || !this.context) return Promise.resolve(null);
    const cached = this.decoded.get(event);
    if (cached) return Promise.resolve(cached);
    if (!this.buffers.has(event)) {
      const path = file.split('/').map(encodeURIComponent).join('/');
      const url = new URL(path, this.root);
      const job = fetch(url, { signal: this.controller.signal }).then(response => {
        if (!response.ok) throw new Error('音频请求失败 HTTP ' + response.status);
        return response.arrayBuffer();
      }).then(bytes => this.context.decodeAudioData(bytes)).then(buffer => {
        if (buffer && !this.controller.signal.aborted) this.decoded.set(event, buffer);
        return buffer;
      }).catch(error => {
        this.buffers.delete(event);
        this.decoded.delete(event);
        if (!this.controller.signal.aborted) this.note({ kind: 'error', event, message: error.message });
        return null;
      });
      this.buffers.set(event, job);
    }
    return this.buffers.get(event);
  }

  source(buffer, time, loop = false, lane = 'fx') {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    const bus = (lane === 'bgm' ? this.bgmGain : lane === 'voice' ? this.voiceGain : this.fxGain) || this.output;
    const env = typeof this.context.createGain === 'function' ? this.context.createGain() : null;
    if (env) {
      env.gain.value = 1;
      source.connect(env);
      env.connect(bus);
      source._env = env;
    } else {
      source.connect(bus);
    }
    source.start(time);
    return source;
  }

  _fadeStop(source, fadeSec = 0.025) {
    if (!source || source._stopping) return;
    source._stopping = true;
    const ctx = this.context;
    const env = source._env;
    if (ctx && env?.gain?.linearRampToValueAtTime && ctx.state === 'running') {
      const now = ctx.currentTime;
      try {
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
        source.stop(now + fadeSec + 0.004);
        return;
      } catch {}
    }
    try { source.stop(); } catch {}
  }

  resolveBackgroundPair() {
    const raw = this.background;
    if (raw && typeof raw === 'object') {
      const intro = raw.intro && this.files[raw.intro] ? raw.intro : null;
      const loop = raw.loop && this.files[raw.loop] ? raw.loop : null;
      if (intro || loop) return { intro, loop };
    }
    const introField = this.model?.bgmIntro || this.model?.ambientIntro;
    const loopField = this.model?.bgmLoop || this.model?.ambientLoop;
    if (introField || loopField) {
      const intro = introField && this.files[introField] ? introField : null;
      const loop = loopField && this.files[loopField] ? loopField : null;
      if (intro || loop) return { intro, loop };
    }
    if (typeof raw === 'string' && this.files[raw]) {
      const m = /(.*[_-])intro((?:\.[^./]+)?)$/i.exec(raw);
      if (m) {
        const candidate = Object.keys(this.files).find(
          k => k.toLowerCase() === (m[1] + 'loop' + m[2]).toLowerCase()
        );
        if (candidate) return { intro: raw, loop: candidate };
      }
      return { intro: null, loop: raw };
    }
    return { intro: null, loop: null };
  }

  hasBackground() {
    const { intro, loop } = this.resolveBackgroundPair();
    if (intro || loop) return true;
    return Boolean(this.ambienceKey && this.files[this.ambienceKey]);
  }

  startAmbient() {
    if (!this.bgm) return;
    if (this.ambientJob || this.mode === 'off' || this.controller.signal.aborted) return;
    const { intro, loop } = this.resolveBackgroundPair();
    const ambKey = this.ambienceKey && this.files[this.ambienceKey] ? this.ambienceKey : null;
    if (!intro && !loop && !ambKey) return;
    const job = Promise.all([
      intro ? this.buffer(intro) : Promise.resolve(null),
      loop ? this.buffer(loop) : Promise.resolve(null),
      ambKey ? this.buffer(ambKey) : Promise.resolve(null),
    ]).then(([introBuf, loopBuf, ambBuf]) => {
      if (job !== this.ambientJob || this.controller.signal.aborted) return;
      if (!introBuf && !loopBuf && !ambBuf) { this.ambientJob = null; return; }
      const t0 = this.context.currentTime + 0.01;
      const cleanup = src => () => {
        try { src.disconnect(); } catch {}
        try { src._env?.disconnect(); } catch {}
        if (this.ambientIntroSource === src) this.ambientIntroSource = null;
        if (this.ambientSource === src) this.ambientSource = null;
        if (this.ambienceSource === src) this.ambienceSource = null;
      };
      if (ambBuf) {
        const ambSrc = this.source(ambBuf, t0, true, 'bgm');
        ambSrc.onended = cleanup(ambSrc);
        this.ambienceSource = ambSrc;
      }
      if (introBuf && loopBuf) {
        const introSrc = this.source(introBuf, t0, false, 'bgm');
        const loopSrc = this.source(loopBuf, t0 + introBuf.duration, true, 'bgm');
        introSrc.onended = cleanup(introSrc);
        loopSrc.onended = cleanup(loopSrc);
        this.ambientIntroSource = introSrc;
        this.ambientSource = loopSrc;
      } else if (introBuf || loopBuf) {
        const onlyBuf = loopBuf || introBuf;
        const src = this.source(onlyBuf, t0, true, 'bgm');
        src.onended = cleanup(src);
        this.ambientSource = src;
      }
      this.note({
        kind: 'ambient',
        events: [ambKey, intro, loop].filter(Boolean),
        duration: (introBuf?.duration || 0) + (loopBuf?.duration || 0) + (ambBuf?.duration || 0),
      });
    });
    this.ambientJob = job;
  }

  captureAudio() {
    this.unlock();
    const output = this.output;
    const destination = this.context?.createMediaStreamDestination?.();
    const track = destination?.stream.getAudioTracks()[0];
    if (!output || !track) return null;
    output.connect(destination);
    return {
      track,
      release() {
        track.stop();
        try { output.disconnect(destination); } catch {}
      },
    };
  }

  hasMotion(point) {
    const motion = this.model.points[point.group + '/' + point.id]?.motion;
    const cue = Array.isArray(motion) ? motion[0] : motion;
    return !!(cue?.fx || cue?.voice || cue?.voices);
  }

  point(point, kind, index) {
    const key = point.group + '/' + point.id;
    const row = this.model.points[key];
    const raw = row?.[kind];
    const list = raw && !Array.isArray(raw) ? [raw] : raw;
    if (!Array.isArray(list) || !list.length) return;
    // Some interaction rules pass a reaction count (1-based) while the cue
    // table is a 0-based array. Clamp instead of silently dropping the sound.
    const at = Math.max(0, Math.min(Number.isFinite(index) ? index : 0, list.length - 1));
    // A string voice belongs to this exact motion. Arrays and variants
    // rotate independently inside selectVoice, without changing fx.
    const cue = list[at];
    this.play(cue, kind, key, at);
  }

  hasReset(point) {
    const row = this.model?.points?.[point.group + '/' + point.id];
    if (!row) return false;
    const own = row.reset || row.stop;
    if (own) {
      const cue = Array.isArray(own) ? own[0] : own;
      const fx = typeof cue === 'string' ? cue : cue?.fx;
      const voice = typeof cue === 'string' ? null : (cue?.voice || cue?.voices);
      return Boolean((fx && this.files[fx]) || voice);
    }
    return Boolean(row.mix && row.mix.length > point.reactions.length);
  }

  resetPoint(point) {
    const key = point.group + '/' + point.id;
    const row = this.model.points[key];
    const own = row?.reset || row?.stop;
    if (own) {
      const cue = Array.isArray(own) ? own[0] : own;
      this.play(typeof cue === 'string' ? {fx:cue} : cue, 'reset', key, 0);
    } else if (row?.mix?.length) {
      // Packages predating reset either append a reset cue after the
      // reactions, or reuse the final reaction slot (1.0 behaviour).
      const n = point.reactions.length;
      this.point(point,'mix',row.mix.length > n ? n : Math.max(0,n-1));
    }
  }

  score(group, effect) {
    const anim = String(effect.animation || '').replace(/_v[23]$/i, '');
    const key = group + '/' + effect.score + '/' + anim;
    this.play(this.model.scores?.[key], 'score', key, 0);
  }

  _stopFxSources() {
    for (const source of this.fxSources) {
      this._fadeStop(source);
    }
    this.fxSources = [];
    this.fxHoldSources.clear();
    this.activeLoopEvent = null;
  }

  _stopVoiceSources() {
    for (const source of this.voiceSources) {
      this._fadeStop(source);
    }
    this.voiceSources = [];
  }

  _hookEnd(source, lane, loopEvent = null) {
    source.onended = () => {
      try { source.disconnect(); } catch {}
      try { source._env?.disconnect(); } catch {}
      if (lane === 'fx') {
        this.fxSources = this.fxSources.filter(item => item !== source);
        this.fxHoldSources.delete(source);
        if (loopEvent && this.activeLoopEvent === loopEvent) this.activeLoopEvent = null;
      } else {
        this.voiceSources = this.voiceSources.filter(item => item !== source);
      }
    };
  }

  _startLanes({ fxEvent, fxBuf, voiceEvent, voiceBuf, keepLoop, isHold, start, kind, key, index, cached }) {
    const started = [];
    if (fxEvent && fxBuf && !keepLoop) {
      this._stopFxSources();
      const loop = this.loops.has(fxEvent);
      const source = this.source(fxBuf, start, loop, 'fx');
      this.fxSources.push(source);
      if (isHold) this.fxHoldSources.add(source);
      if (loop) this.activeLoopEvent = fxEvent;
      this._hookEnd(source, 'fx', loop ? fxEvent : null);
      started.push(fxEvent);
    }
    if (voiceEvent && voiceBuf) {
      this._stopVoiceSources();
      const source = this.source(voiceBuf, start, this.loops.has(voiceEvent), 'voice');
      this.voiceSources.push(source);
      this.lastVoice.set(key, this.files[voiceEvent]);
      this._hookEnd(source, 'voice');
      started.push(voiceEvent);
    }
    if (started.length) this.note({ kind, key, index, events: started, startedAt: start, cached });
  }

  async play(cue, kind, key, index) {
    if (!cue || this.mode === 'off' || !this.context) return;
    const fxEvent = cue.fx && this.files[cue.fx] ? cue.fx : null;
    let voiceEvent = this.mode === 'all' ? this.selectVoice(cue, key) : null;
    const isHold = kind === 'hold-enter' || kind === 'hold-repeat';
    const keepLoop = kind === 'hold-repeat' && fxEvent && this.loops.has(fxEvent) && this.activeLoopEvent === fxEvent;
    const needFx = Boolean(fxEvent && !keepLoop);
    const needVoice = Boolean(voiceEvent);
    if (!needFx && !needVoice) return;

    const fxSerial = needFx ? ++this.fxSerial : this.fxSerial;
    const voiceSerial = needVoice ? ++this.voiceSerial : this.voiceSerial;
    const fxReady = needFx ? this.decoded.get(fxEvent) : null;
    const voiceReady = needVoice ? this.decoded.get(voiceEvent) : null;

    // Fast synchronous path: when AudioContext is running and all needed buffers
    // are decoded, schedule immediately with zero microtask / await latency.
    if (this.context.state === 'running' && (!needFx || fxReady) && (!needVoice || voiceReady)) {
      this._startLanes({
        fxEvent, fxBuf: fxReady, voiceEvent, voiceBuf: voiceReady,
        keepLoop, isHold, start: this.context.currentTime, kind, key, index, cached: true,
      });
      return;
    }

    // Slow path: decode first without cutting off current playback mid-fetch.
    let [fxBuf, voiceBuf] = await Promise.all([
      needFx ? (fxReady || this.buffer(fxEvent)) : null,
      needVoice ? (voiceReady || this.buffer(voiceEvent)) : null,
    ]);
    if (needVoice && !voiceBuf && this.fallbacks.has(voiceEvent)) {
      voiceEvent = this.fallbacks.get(voiceEvent);
      voiceBuf = await this.buffer(voiceEvent);
    }
    if ((needVoice && !voiceBuf) || (needFx && !fxBuf)) this.onUnavailable?.();
    await this.ready;
    if (this.controller.signal.aborted || this.context.state !== 'running') return;
    const playFx = needFx && fxSerial === this.fxSerial && fxBuf;
    const playVoice = needVoice && voiceSerial === this.voiceSerial && voiceBuf;
    if (!playFx && !playVoice) return;

    this._startLanes({
      fxEvent: playFx ? fxEvent : null, fxBuf: playFx ? fxBuf : null,
      voiceEvent: playVoice ? voiceEvent : null, voiceBuf: playVoice ? voiceBuf : null,
      keepLoop: false, isHold, start: this.context.currentTime + 0.003, kind, key, index, cached: false,
    });
  }

  stopReaction() {
    this.fxSerial++;
    this.voiceSerial++;
    this._stopFxSources();
    this._stopVoiceSources();
  }

  stopHold() {
    if (!this.fxHoldSources.size) return;
    this.fxSerial++;
    const held = this.fxHoldSources;
    for (const source of held) {
      this._fadeStop(source);
    }
    this.fxSources = this.fxSources.filter(source => !held.has(source));
    this.fxHoldSources.clear();
    if (!this.fxSources.length) this.activeLoopEvent = null;
  }

  stopAmbient() {
    this.ambientJob = null;
    const sources = [this.ambientIntroSource, this.ambientSource, this.ambienceSource];
    this.ambientIntroSource = null;
    this.ambientSource = null;
    this.ambienceSource = null;
    for (const src of sources) if (src) this._fadeStop(src);
  }

  note(item) {
    if (!this.debug) return;
    this.history.push(item);
    if (this.history.length > 40) this.history.shift();
  }

  snapshot() {
    return { state: this.context?.state || 'locked', mode: this.mode, history: this.history.slice() };
  }

  dispose() {
    this.controller.abort();
    this.stopReaction();
    this.stopAmbient();
    this.buffers.clear();
    this.decoded.clear();
    this.context?.close().catch(() => {});
  }
}
