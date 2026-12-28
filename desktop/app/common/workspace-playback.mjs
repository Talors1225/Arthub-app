/* Present the player's own timeline, transport and collapsible speed controls in the workspace. */
export function connectPlayback(win) {
  const doc = win.document;
  const panel = doc.getElementById('playbar');
  const controls = panel?.querySelector('.playbar-controls');
  const speed = doc.getElementById('pbSpeed');
  if (!controls || !speed) return null;
  const progress = doc.getElementById('pbRange');
  const time = doc.getElementById('pbTime');
  const speedValue = doc.getElementById('pbSpeedVal');
  function element(tag, cls, text) {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  function fill(range) {
    const min = Number(range.min);
    const span = Number(range.max || 100) - min;
    const fraction = span > 0 ? (range.valueAsNumber - min) / span : 0;
    const value = (Math.min(1, Math.max(0, fraction)) * 100).toFixed(1) + '%';
    if (range.style.getPropertyValue('--played') !== value)
      range.style.setProperty('--played', value);
  }
  const bottom = element('div', 'play-bottom');
  const transport = element('div', 'play-transport');
  const nativePlay = doc.getElementById('pbPlay');
  const isPhone = !!win.SpineKit?.workspacePhone?.matches;
  if (progress) {
    const timeline = element('section', 'play-section play-timeline');
    const header = element('div', 'play-field');
    const label = element('label', 'play-label', '播放进度');
    label.htmlFor = progress.id;
    header.append(label);
    if (time) header.append(time);
    timeline.append(header, progress);
    controls.append(timeline);
  }
  const steps = element('div', 'play-frames');
  for (const [id, name] of [
    ['pbStepB', '上一帧'],
    ['pbStepF', '下一帧'],
    ['pbLoop', '循环'],
  ]) {
    const button = doc.getElementById(id);
    if (!button) continue;
    // The runtime owns each button's icon and may replace its contents.
    button.dataset.workspaceLabel = name;
    if (id === 'pbLoop') transport.append(button);
    else if (progress) steps.append(button);
  }
  if (steps.childElementCount) transport.prepend(steps);
  if (nativePlay) transport.prepend(nativePlay);
  if (transport.childElementCount || nativePlay) bottom.append(transport);

  // Unified collapsible disclosure matching viewer-effect-timeline (default collapsed)
  const rate = doc.createElement('details');
  rate.className = 'play-disclosure play-rate';
  const summary = doc.createElement('summary');
  const chevron = element('span', 'play-disclosure-chevron');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.innerHTML = win.SpineKit?.uiIcon?.('chevronDown', 14) || '▾';
  const title = element('span', 'play-disclosure-title', '播放速度');
  const status = element('span', 'play-disclosure-status');
  if (speedValue) status.append(speedValue);
  summary.append(chevron, title, status);

  const body = element('div', 'play-disclosure-body');
  const presets = element('div', 'play-presets');
  presets.setAttribute('role', 'group');
  presets.setAttribute('aria-label', '播放倍速');
  for (const value of [0.5, 1, 1.5, 2]) {
    if (value < Number(speed.min) || value > Number(speed.max)) continue;
    const choice = element('button', 'rate-preset', value + '×');
    choice.type = 'button';
    choice.value = String(value);
    choice.onclick = () => {
      speed.value = choice.value;
      speed.dispatchEvent(new win.Event('input', { bubbles: true }));
      speed.dispatchEvent(new win.Event('change', { bubbles: true }));
    };
    presets.append(choice);
  }
  const fineField = element('div', 'play-fine-field');
  const fineLabel = element('label', 'play-fine-label', '微调');
  fineLabel.htmlFor = speed.id;
  fineField.append(fineLabel, speed);
  body.append(presets, fineField);
  rate.append(summary, body);
  bottom.append(rate);
  controls.append(bottom);

  function syncRate() {
    fill(speed);
    if (speedValue && /x$/i.test(speedValue.textContent || '')) {
      speedValue.textContent = speedValue.textContent.replace(/x$/i, '×');
    }
    for (const button of presets.children) {
      const pressed = Number(button.value) === speed.valueAsNumber;
      if (button.getAttribute('aria-pressed') !== String(pressed))
        button.setAttribute('aria-pressed', String(pressed));
      button.disabled = speed.disabled;
    }
  }
  function syncProgress() {
    if (progress) fill(progress);
  }
  const timeObserver = new win.MutationObserver(syncProgress);
  const speedObserver = new win.MutationObserver(syncRate);
  function syncPanel() {
    timeObserver.disconnect();
    speedObserver.disconnect();
    if (panel.classList.contains('collapsed')) return;
    if (time) timeObserver.observe(time, { childList: true, characterData: true, subtree: true });
    if (speedValue)
      speedObserver.observe(speedValue, { childList: true, characterData: true, subtree: true });
    speedObserver.observe(speed, {
      attributes: true,
      attributeFilter: ['disabled', 'min', 'max', 'step'],
    });
    syncProgress();
    syncRate();
  }
  const observer = new win.MutationObserver(syncPanel);
  observer.observe(panel, { attributes: true, attributeFilter: ['class'] });
  speed.addEventListener('input', syncRate);
  progress?.addEventListener('input', syncProgress);
  syncPanel();
  return {
    dispose() {
      observer.disconnect();
      timeObserver.disconnect();
      speedObserver.disconnect();
      speed.removeEventListener('input', syncRate);
      progress?.removeEventListener('input', syncProgress);
    },
  };
}
