/* Shared workspace playback volume and its controls. */
(() => {
  const ICON_ON = '<svg class="arthub-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
  const ICON_OFF = '<svg class="arthub-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m22 9-6 6m0-6 6 6"/></svg>';

  function readPrefs() {
    try {
      const prefs = JSON.parse(localStorage.getItem('arthub.sitePrefs'));
      return prefs && typeof prefs === 'object' ? prefs : {};
    } catch {
      return {};
    }
  }
  function rawLevel() {
    const level = readPrefs().master;
    return Number.isFinite(level) ? Math.min(100, Math.max(0, level)) / 100 : 0.8;
  }
  function isMuted() {
    return !!readPrefs().muted;
  }
  const CHANNEL_KEYS = { bgm: 'volBgm', fx: 'volFx', voice: 'volVoice' };
  const CHANNEL_LABELS = { bgm: '背景音乐', fx: '互动音效', voice: '角色人声' };
  function rawChannel(name) {
    const key = CHANNEL_KEYS[name];
    if (!key) return 1;
    const level = readPrefs()[key];
    return Number.isFinite(level) ? Math.min(100, Math.max(0, level)) / 100 : 1;
  }
  function channels() {
    return {
      master: master(),
      bgm: rawChannel('bgm'),
      fx: rawChannel('fx'),
      voice: rawChannel('voice'),
    };
  }
  function setChannel(name, value) {
    const key = CHANNEL_KEYS[name];
    if (!key) return;
    const prefs = readPrefs();
    const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
    prefs[key] = pct;
    try { localStorage.setItem('arthub.sitePrefs', JSON.stringify(prefs)); } catch {}
    notifyChange();
  }
  function master() {
    return isMuted() ? 0 : rawLevel();
  }
  function notifyChange() {
    window.dispatchEvent(new Event('arthub-volume-change'));
    try {
      if (window.parent && window.parent !== window) {
        window.parent.dispatchEvent(new window.parent.Event('arthub-volume-change'));
      }
    } catch {}
  }
  function subscribe(update) {
    const changed = event => {
      if (!event.key || event.key === 'arthub.sitePrefs') update();
    };
    window.addEventListener('arthub-volume-change', update);
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('arthub-volume-change', update);
      window.removeEventListener('storage', changed);
    };
  }
  function setMaster(value) {
    const prefs = readPrefs();
    const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
    prefs.master = pct;
    if (pct > 0 && prefs.muted) prefs.muted = false;
    try { localStorage.setItem('arthub.sitePrefs', JSON.stringify(prefs)); } catch {}
    notifyChange();
  }
  function setMuted(muted) {
    const prefs = readPrefs();
    prefs.muted = !!muted;
    try { localStorage.setItem('arthub.sitePrefs', JSON.stringify(prefs)); } catch {}
    notifyChange();
  }
  function mountSoundHeader(host) {
    if (!host) return null;
    const existing = host.querySelector('[data-sound-header]');
    if (existing) return existing;
    const bar = document.createElement('div');
    bar.className = 'site-sound-header';
    bar.dataset.soundHeader = '1';
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'site-sound-mute';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'site-sound-slider';
    slider.min = '0';
    slider.max = '100';
    slider.step = '1';
    slider.dataset.masterVolume = '';
    slider.setAttribute('aria-label', '全站音量');
    const readout = document.createElement('span');
    readout.className = 'site-sound-pct';

    const sync = () => {
      const muted = isMuted();
      const pct = Math.round(rawLevel() * 100);
      const effectiveOff = muted || pct === 0;
      muteBtn.innerHTML = effectiveOff ? ICON_OFF : ICON_ON;
      muteBtn.classList.toggle('is-muted', effectiveOff);
      muteBtn.setAttribute('aria-pressed', String(effectiveOff));
      muteBtn.title = effectiveOff ? '取消静音' : '全站静音';
      muteBtn.setAttribute('aria-label', muteBtn.title);
      slider.value = String(pct);
      slider.classList.toggle('is-muted', muted);
      readout.textContent = muted ? '静音' : pct + '%';
    };

    muteBtn.addEventListener('click', () => {
      if (isMuted()) {
        setMuted(false);
        if (Math.round(rawLevel() * 100) === 0) setMaster(0.8);
      } else if (Math.round(rawLevel() * 100) === 0) {
        setMaster(0.8);
      } else {
        setMuted(true);
      }
    });
    slider.addEventListener('input', () => setMaster(slider.valueAsNumber / 100));

    bar.append(muteBtn, slider, readout);
    host.prepend(bar);
    sync();
    const unsub = subscribe(() => {
      if (!bar.isConnected) { unsub(); return; }
      sync();
    });
    return bar;
  }
  function mountVolume(host) {
    // The workspace provides its persistent settings pane and sound header.
    // Standalone viewer links expose the same preference alongside their voice controls.
    if (!host || window.SpineKit?.inWorkspace || host.querySelector('[data-sound-header]')) return;
    const label = document.createElement('label');
    label.className = 'viewer-sound-volume';
    const input = document.createElement('input');
    input.type = 'range'; input.min = 0; input.max = 100;
    input.dataset.masterVolume = '';
    input.value = Math.round(master() * 100);
    input.oninput = () => setMaster(input.valueAsNumber / 100);
    label.append('全站音量 ', input);
    host.append(label);
  }
  function mountChannelMixers(host) {
    if (!host || host.querySelector('[data-channel-mixers]')) return null;
    const box = document.createElement('div');
    box.className = 'ah-channel-mixers';
    box.dataset.channelMixers = '1';
    const rows = [];
    for (const name of ['bgm', 'fx', 'voice']) {
      const label = document.createElement('label');
      label.className = 'ah-channel-row';
      const title = document.createElement('span');
      title.textContent = CHANNEL_LABELS[name];
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.step = '1';
      input.dataset.channelVolume = name;
      input.setAttribute('aria-label', CHANNEL_LABELS[name] + '音量');
      const readout = document.createElement('output');
      input.addEventListener('input', () => setChannel(name, input.valueAsNumber / 100));
      label.append(title, input, readout);
      box.append(label);
      rows.push({ name, input, readout });
    }
    const sync = () => {
      const muted = isMuted();
      box.classList.toggle('is-muted', muted);
      for (const { name, input, readout } of rows) {
        const pct = Math.round(rawChannel(name) * 100);
        input.value = String(pct);
        readout.textContent = pct + '%';
      }
    };
    host.append(box);
    sync();
    const unsub = subscribe(() => {
      if (!box.isConnected) { unsub(); return; }
      sync();
    });
    return box;
  }
  subscribe(() => {
    const pct = Math.round(rawLevel() * 100);
    for (const input of document.querySelectorAll('[data-master-volume]')) {
      if (input.classList.contains('site-sound-slider')) input.value = String(pct);
      else input.value = String(Math.round(master() * 100));
    }
  });
  window.ArtHubAudio = {
    master, rawLevel, isMuted, setMaster, setMuted,
    channel: rawChannel, channels, setChannel,
    mountVolume, mountSoundHeader, mountChannelMixers, subscribe,
  };
})();
