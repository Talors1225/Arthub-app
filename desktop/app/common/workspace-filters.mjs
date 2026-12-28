export function chipLabel(node) {
  if (node.matches('.library-favorites,[data-group="favorite"]')) return '收藏';
  return (
    [...node.childNodes]
      .filter(
        (child) =>
          child.nodeType === 3 ||
          (child.nodeType === 1 && !child.matches('.n,.pv-filter-pill > span,svg,[aria-hidden=true]'))
      )
      .map((child) => child.textContent.trim())
      .filter(Boolean)
      .join(' ') ||
    node.getAttribute('aria-label') ||
    ''
  );
}

export function createFilters(host, sort, { onRoute, onCategory, onCharacterMode }) {
  let api,
    chips = [],
    selects = [],
    signature;
  function group(title, type) {
    const field = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    const body = document.createElement('div');
    body.className = 'filter-' + type;
    field.append(legend, body);
    host.append(field);
    return body;
  }
  function update(viewer, { characterMode = false, canBrowseCharacters = false, characterCount = 0 } = {}) {
    api = viewer;
    chips = api.filters();
    selects = api.sorts();
    const direction = api.doc.querySelector('#filterChips .sort-dir-toggle');
    const info = chips.map((n, i) => ({
      i,
      label: chipLabel(n),
      count: n.querySelector('.n,.pv-filter-pill > span')?.textContent.trim(),
      href: n.getAttribute('href') ? n.href : '',
      active: n.matches('.on,.pv-filter-pill.is-active'),
      disabled: n.disabled === true,
    }));
    const sortInfo = selects.map((s) => [
      s.value,
      s.innerHTML,
      s.disabled,
      s.getAttribute('aria-label'),
    ]);
    const desc = /^↓|降序|倒序/.test(direction?.textContent.trim() || '');
    const next = JSON.stringify([info, sortInfo, !!direction, desc, !!characterMode, !!canBrowseCharacters, characterCount || 0]);
    if (next === signature) return;
    signature = next;
    host.replaceChildren();
    sort.replaceChildren();
    const choices = document.createElement('div');
    choices.className = 'filter-choices';
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', '资源分类');
    for (const row of info) {
      const control = document.createElement(row.href ? 'a' : 'button');
      const isSelected = !characterMode && row.active;
      if (row.href) {
        control.href = row.href;
        if (isSelected) control.setAttribute('aria-current', 'page');
      } else {
        control.type = 'button';
        control.disabled = row.disabled;
        control.setAttribute('aria-pressed', String(isSelected));
      }
      const label = document.createElement('span');
      label.textContent = row.label;
      control.append(label);
      control.title = row.label;
      if (row.count) {
        const count = document.createElement('small');
        count.textContent = row.count;
        control.append(count);
      }
      control.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (!row.href) chips[row.i]?.click();
        else if (!row.active && !onRoute(new URL(row.href))) chips[row.i]?.click();
        onCategory();
      };
      choices.append(control);
    }
    if (canBrowseCharacters) {
      const charBtn = document.createElement('button');
      charBtn.type = 'button';
      charBtn.dataset.filterKind = 'characters';
      charBtn.setAttribute('aria-pressed', String(!!characterMode));
      charBtn.title = '按角色分组浏览目录';
      const label = document.createElement('span');
      label.textContent = '按角色';
      charBtn.append(label);
      if (characterCount > 0) {
        const count = document.createElement('small');
        count.textContent = String(characterCount);
        charBtn.append(count);
      }
      charBtn.onclick = () => {
        onCharacterMode?.();
      };
      choices.append(charBtn);
    }
    if (choices.childElementCount) host.append(choices);
    selects.forEach((native, i) => {
      const body = native.matches('.sort-sel,#packSort')
        ? sort
        : group(native.getAttribute('aria-label') || '分组', 'select');
      const select = document.createElement('select');
      select.setAttribute('aria-label', native.getAttribute('aria-label') || '排序方式');
      for (const child of native.children) select.append(document.importNode(child, true));
      select.value = native.value;
      select.disabled = native.disabled;
      select.onchange = () => api.setSort(selects[i], select.value);
      body.append(select);
    });
    if (direction) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = desc ? '↓ 降序' : '↑ 升序';
      button.title = '切换排序方向';
      button.onclick = () => api.doc.querySelector('#filterChips .sort-dir-toggle')?.click();
      sort.append(button);
    }
  }
  return {
    update,
    reset() {
      signature = '';
      chips = [];
      selects = [];
      api = null;
      host.replaceChildren();
      sort.replaceChildren();
    },
  };
}
