// The effect editor rebuilds its controls after a preset is saved. Keep the
// original nodes and their callbacks; only regroup secondary controls.
(() => {
  const tools = document.getElementById('workspace-tools');
  if (!tools) return;
  function fold(title, nodes) {
    const items = [...nodes].filter(Boolean);
    if (!items.length) return;
    const box = document.createElement('details');
    box.className = 'output-fold';
    const summary = document.createElement('summary');
    summary.textContent = title;
    const body = document.createElement('div');
    body.className = 'output-fold-content';
    items[0].before(box);
    body.append(...items);
    box.append(summary, body);
    return box;
  }

  function enhanceEffects(section) {
    if (section.classList.contains('output-section')) return;
    section.classList.add('output-section');
    section.open = true;
    const body = section.querySelector('.arthub-fx-section-body');
    if (!body) return;
    const presets = body.querySelector('.arthub-fx-presets');
    const actions = body.querySelector('.arthub-fx-actions');
    if (presets) {
      body.prepend(presets);
      const save = body.querySelector('.arthub-fx-save-preset');
      if (save) {
        save.querySelector('input').placeholder = '预设名称';
        save.querySelector('button').textContent = '保存';
        body.append(save);
      }
      fold('手动调整', body.querySelectorAll('.arthub-fx-slider-row'));
      fold('保存为预设', [save]);
    } else if (actions) {
      for (const group of body.querySelectorAll('.arthub-fx-group')) {
        const file = group.querySelector('.arthub-fx-file');
        const title = group.querySelector('.arthub-fx-check span');
        title.textContent = file ? '图片叠加' : '粒子特效';
        const first = group.querySelector('.arthub-fx-slider-row');
        if (first) {
          const rows = [...group.children];
          fold(file ? '透明度与混合' : '粒子参数', rows.slice(rows.indexOf(first)));
        }
      }
      actions.querySelector('button').textContent = '重置全部画面效果';
      fold('管理效果配置', [actions, actions.nextElementSibling]);
    } else {
      const label = body.querySelector('.arthub-fx-check span');
      if (label) label.textContent = '16:9 影院遮罩';
    }
    for (const field of body.querySelectorAll('.arthub-fx-slider-row input, .arthub-fx-row2 select')) {
      const caption = field.parentElement.querySelector('span');
      if (caption) field.setAttribute('aria-label', caption.textContent);
    }
  }

  // A real scroll region keeps the footer off the form, even on short phones.
  // Move the original controls so their listeners and form state survive.
  function splitPanel(options, fixed) {
    const body = document.createElement('div');
    body.className = 'output-scroll';
    const children = [...options.children].filter(node => !node.matches(fixed));
    children[0].before(body);
    body.append(...children);
  }

  function enhancePicture(options) {
    if (options.classList.contains('output-picture')) return;
    options.classList.add('output-picture');
    for (const section of options.querySelectorAll('.arthub-ui-section')) {
      section.open = true;
      section.classList.add('output-section');
    }
    options.querySelectorAll('.arthub-fx-section').forEach(enhanceEffects);
    splitPanel(options, '.picture-tabs');
    const effects = options.querySelector('.arthub-fx-panel');
    if (effects) new MutationObserver(() => {
      effects.querySelectorAll('.arthub-fx-section').forEach(enhanceEffects);
    }).observe(effects, { childList: true });
  }

  function enhanceExport(options) {
    if (options.classList.contains('output-export')) return;
    options.classList.add('output-export');
    splitPanel(options, '.export-actions');
    const size = options.querySelector('details.png-size-settings');
    if (size) size.querySelector('summary').textContent = '尺寸设置';
    const advanced = options.querySelector('.video-advanced');
    const bitrate = options.querySelector('[data-video-row="videoBitrate"]');
    if (advanced && bitrate) {
      const summary = advanced.querySelector('summary');
      summary.textContent = '码率设置';
      // PNG video hides bitrate settings. Keep the codec outside this fold.
      summary.after(bitrate);
      // Keep a field with a validation error reachable after collapsing.
      advanced.addEventListener('invalid', () => { advanced.open = true; }, true);
    }
  }

  tools.addEventListener('toggle', event => {
    const group = event.target;
    if (!group.open || !group.matches('.output-fold,details.png-size-settings,.video-advanced,#interaction-more,#action-browser,.voice-settings')) return;
    // The action list is populated lazily by the same toggle event.
    requestAnimationFrame(() => {
      if (!group.open || !group.isConnected) return;
      let scroller = group.parentElement;
      while (scroller && scroller !== tools && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
        scroller = scroller.parentElement;
      if (!scroller) return;
      const view = scroller.getBoundingClientRect();
      const bounds = group.getBoundingClientRect();
      const delta = Math.min(bounds.bottom - view.bottom + 6, bounds.top - view.top);
      if (delta > 0) scroller.scrollTop += delta;
    });
  }, true);

  function enhancePopup(popup) {
    const picture = popup.querySelector('.stage-background-options[data-picture-tab]');
    const output = popup.querySelector('.export-options');
    if (picture) enhancePicture(picture);
    if (output) enhanceExport(output);
    else if (popup.classList.contains('export-popup') && !popup.querySelector('.export-result')) {
      // Export forms are mounted asynchronously after the asset check.
      const ready = new MutationObserver(() => {
        const form = popup.querySelector('.export-options');
        if (!form) return;
        ready.disconnect();
        enhanceExport(form);
      });
      ready.observe(popup, {childList:true,subtree:true});
    }
  }
  tools.querySelectorAll('.stage-popup').forEach(enhancePopup);
  new MutationObserver(changes => {
    for (const change of changes) for (const node of change.addedNodes) {
      if (node.nodeType === 1 && node.matches('.stage-popup')) enhancePopup(node);
    }
  }).observe(tools, { childList: true });
})();
