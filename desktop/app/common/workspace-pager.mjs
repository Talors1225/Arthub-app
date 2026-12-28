export function createPager(host, readPage, onPageChange) {
  const doc = host.ownerDocument;
  const form = doc.createElement('form');
  const page = doc.createElement('input');
  const turns = doc.createElement('div');
  const position = doc.createElement('span');
  function navigate(number) {
    // A filter can replace the catalog before the next paint updates the input.
    const state = readPage();
    if (!state || !Number.isFinite(number)) return;
    state.jump(Math.round(number));
    const current = readPage()?.current ?? 1;
    if (current !== state.current) onPageChange?.();
    update();
  }
  function arrow(label, symbol, offset) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.textContent = symbol;
    button.onclick = () => navigate((readPage()?.current || 1) + offset);
    return button;
  }
  const previous = arrow('上一页', '‹', -1);
  const next = arrow('下一页', '›', 1);
  form.className = 'page-controls';
  turns.className = 'page-turns';
  position.className = 'page-position';
  turns.append(previous, position, next);
  form.noValidate = true;
  page.type = 'number';
  page.inputMode = 'numeric';
  page.enterKeyHint = 'go';
  page.min = '1';
  page.step = '1';
  page.placeholder = '跳页';
  page.setAttribute('aria-label', '跳转到页码');
  page.title = '输入页码后按回车';
  form.onsubmit = (event) => {
    event.preventDefault();
    navigate(page.valueAsNumber);
    page.value = '';
    page.blur();
  };
  page.onblur = (event) => {
    if (!turns.contains(event.relatedTarget)) navigate(page.valueAsNumber);
    page.value = '';
  };
  form.append(turns, page);
  host.replaceChildren(form);
  host.classList.add('workspace-pager');
  function update() {
    const info = readPage();
    const pages = info?.total || 1;
    const current = info?.current || 1;
    if (host.hidden !== !info) host.hidden = !info;
    if (!info) return;
    if (previous.disabled !== (current <= 1)) previous.disabled = current <= 1;
    if (next.disabled !== (current >= pages)) next.disabled = current >= pages;
    const label = current + '/' + pages;
    if (position.textContent !== label) position.textContent = label;
    if (page.max !== String(pages)) {
      page.max = String(pages);
      page.style.setProperty('--page-digits', String(String(pages).length));
    }
  }
  return update;
}
