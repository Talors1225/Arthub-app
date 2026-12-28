// Same control for the Spine and Live2D interaction panels. The mode is
// purely visual: the viewer owns gestures, active state and hit testing.
const choices = [['off', '不提示'], ['dots', '点提示'], ['full', '详细提示']];
const key = 'arthub.interaction.hintMode.v1';
const valid = value => choices.some(([mode]) => mode === value);

export function createHintModes({ target, onChange = () => {} }) {
  let mode = 'dots';
  try {
    const saved = localStorage.getItem(key);
    if (valid(saved)) mode = saved;
  } catch { /* storage unavailable in a private or sandboxed tab */ }

  const field = document.createElement('div');
  field.className = 'hint-mode-field';
  const label = document.createElement('span');
  label.className = 'hint-mode-label';
  label.textContent = '互动提示';
  const group = document.createElement('div');
  group.className = 'hint-mode-group';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label.textContent);
  const buttons = choices.map(([value, name]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.hintMode = value;
    button.setAttribute('role', 'radio');
    button.textContent = name;
    button.onclick = () => setMode(value);
    group.appendChild(button);
    return button;
  });
  field.append(label, group);
  (target.closest('.interaction-actions') || target).before(field);
  target.hidden = true;
  // Keep the legacy ID for the viewer lifecycle, but remove it from the
  // action grid so hidden controls don't affect odd/even row layout.
  field.appendChild(target);

  function render() {
    for (const button of buttons) {
      const checked = button.dataset.hintMode === mode;
      button.setAttribute('aria-checked', String(checked));
      button.tabIndex = checked ? 0 : -1;
    }
  }

  function setMode(value) {
    if (!valid(value) || mode === value) return;
    mode = value;
    try { localStorage.setItem(key, mode); } catch { /* current page only */ }
    render();
    onChange(mode);
  }

  function setDisabled(disabled) {
    const value = Boolean(disabled);
    if (buttons[0].disabled === value) return;
    for (const button of buttons) button.disabled = value;
    group.setAttribute('aria-disabled', String(value));
  }

  group.addEventListener('keydown', event => {
    const i = buttons.indexOf(event.target);
    if (i < 0 || event.altKey || event.metaKey || event.ctrlKey) return;
    const n = buttons.length;
    let next;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = n - 1; break;
      case 'ArrowRight': case 'ArrowDown': next = (i + 1) % n; break;
      case 'ArrowLeft': case 'ArrowUp': next = (i + n - 1) % n; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    setMode(buttons[next].dataset.hintMode);
    buttons[next].focus({ preventScroll: true });
  });
  render();
  return { get mode() { return mode; }, group, setMode, setDisabled };
}
