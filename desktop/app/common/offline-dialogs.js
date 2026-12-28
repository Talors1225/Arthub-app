/* The shell owns dialog creation, data persistence and import. Enhance the
   existing controls only, so both native hosts keep their original handlers. */
(() => {
  'use strict';

  const settings = document.getElementById('settings');
  settings?.addEventListener('keydown', event => {
    const current = event.target.closest('.settings-nav-item');
    if (!current || event.altKey || event.ctrlKey || event.metaKey) return;
    const tabs = Array.from(current.parentElement.querySelectorAll('.settings-nav-item'));
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    let next;
    if (step) next = tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length];
    else if (event.key === 'Home') next = tabs[0];
    else if (event.key === 'End') next = tabs.at(-1);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
    next.click();
  });

  // Avoid clearing a whole set of replacements or saved preferences with one stray tap.
  settings?.addEventListener('click', event => {
    const button = event.target.closest('button');
    const question = button?.id === 'reset-settings'
      ? '恢复默认播放、导出和界面设置？'
      : button?.id === 'local-textures-clear' && Number(document.getElementById('local-textures-count')?.textContent)
        ? '清除所有本地替换并恢复原始贴图？已导入的替换文件需要重新导入。'
        : '';
    if (question && !window.confirm(question)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  function setupLibrary(dialog) {
    const form = dialog.querySelector('form');
    const title = form.querySelector('.lib-dialog-title');
    const name = form.elements.libName;
    const save = form.querySelector('[type="submit"]');
    const picker = form.querySelector('.lib-icon-picker');
    const swatches = form.querySelector('.lib-swatches');
    const icons = { folder: '文件夹', layers: '图层', sparkles: '星光', palette: '调色盘', image: '图片', cube: '立方体' };
    const colors = ['橙色', '蓝色', '青绿', '玫红', '紫色', '金色'];
    title.id = 'offline-lib-title';
    dialog.setAttribute('aria-labelledby', title.id);
    picker.previousElementSibling.textContent = '封面与图标';
    picker.querySelector('.lib-icon-upload-btn span:last-child').textContent = '自定义封面（16∶10）';
    picker.querySelector('.lib-icon-clear').setAttribute('aria-label', '移除自定义封面');
    picker.querySelectorAll('.lib-icon-opt').forEach(button => {
      button.title = icons[button.dataset.icon] || button.dataset.icon;
      button.setAttribute('aria-label', button.title);
    });
    swatches.querySelectorAll('.lib-swatch').forEach((button, index) => {
      if (button.classList.contains('lib-swatch-custom')) {
        button.title = '自定义颜色';
        button.setAttribute('aria-label', '自定义颜色');
        return;
      }
      button.style.setProperty('--swatch', button.dataset.color);
      button.title = colors[index] || button.dataset.color;
      button.setAttribute('aria-label', button.title);
    });
    const count = document.createElement('span');
    count.className = 'lib-name-count';
    count.setAttribute('aria-hidden', 'true');
    name.previousElementSibling.append(count);
    const hint = document.createElement('small');
    hint.className = 'lib-create-hint';
    hint.textContent = '创建空资源库后，可在库内导入资源。';
    name.after(hint);

    function updateName() {
      count.textContent = name.value.length + ' / ' + name.maxLength;
      save.disabled = !name.value.trim();
    }
    function updateOpenState() {
      if (!dialog.open) return;
      const creating = title.textContent.startsWith('创建');
      hint.hidden = !creating;
      save.textContent = creating ? '创建' : '保存';
      form.scrollTop = 0;
      updateName();
      if (!creating) name.select();
    }
    function updateChoices() {
      form.querySelectorAll('.lib-icon-opt, .lib-swatch').forEach(button => {
        button.setAttribute('aria-pressed', String(button.classList.contains('is-active')));
      });
    }
    name.addEventListener('input', updateName);
    new MutationObserver(updateOpenState).observe(dialog, { attributes: true, attributeFilter: ['open'] });
    new MutationObserver(updateChoices).observe(form, { subtree: true, attributes: true, attributeFilter: ['class'] });
    updateChoices();
    updateOpenState();
  }

  // The library dialog is added on first use and reused across subsequent visits.
  const existing = document.getElementById('offline-lib-dialog');
  if (existing) setupLibrary(existing);
  else {
    const watch = new MutationObserver(() => {
      const dialog = document.getElementById('offline-lib-dialog');
      if (!dialog) return;
      watch.disconnect();
      setupLibrary(dialog);
    });
    watch.observe(document.body, { childList: true });
  }
})();
