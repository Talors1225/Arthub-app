import { byId as $, phone } from './workspace-controls.mjs?v=20261127-studio-nav1';
import { games } from './workspace-routes.mjs?v=20261125-studio1';

export function createNavigation({ step, onDirectoryOpen, onDirectoryRequest, onDirectoryChange }) {
  const host = $('workspace');
  const narrow = matchMedia('(max-width: 960px)');
  const gameButton = $('game-switch');
  const pickerButton = $('reveal-list');
  let panel = null;
  let library = true;
  let sidebarMode = true;
  let collapsed = false;
  let wasDocked = false;
  let game;
  const utilities = $('site-tools');
  const utilitiesHome = document.createComment('网站工具');
  utilities.before(utilitiesHome);
  function placeUtilities() {
    if (phone.matches) $('game-extra').append(utilities);
    else utilitiesHome.after(utilities);
  }
  placeUtilities();

  for (const item of games.values()) {
    if (!item.icon) continue;
    const link = document.createElement('a');
    link.href = item.route;
    link.dataset.game = item.key;
    const image = new Image(34, 34);
    image.src = item.icon;
    image.alt = '';
    link.append(image, document.createTextNode(item.title));
    $('game-nav').append(link);
  }

  const sidebarCatalog = () => sidebarMode && !!game?.icon;
  const canDock = () => !narrow.matches && !phone.matches && (sidebarMode || !game?.icon);
  function setCatalogGame(key) {
    gameButton.setAttribute('aria-label', '切换游戏，当前目录为' + games.get(key).title);
    for (const link of $('game-nav').children) {
      if (link.dataset.game === key) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }

  function paint() {
    const integrated = sidebarCatalog();
    const available = !library || integrated;
    const docked = !collapsed && available && canDock();
    const directoryOpen = available && (panel === 'resources' || docked);
    // On a roomy desktop, the local catalog is a companion to the stage.
    const companion = game?.key === 'pack-viewer' && !phone.matches && !narrow.matches;
    const modal = panel === 'games' || (directoryOpen && !docked && !companion);
    $('game-rail').hidden = panel !== 'games';
    $('resources').hidden = !directoryOpen;
    $('resources').inert = panel === 'games';
    host.classList.toggle('directory-catalog', phone.matches && !!game?.icon && available);
    host.classList.toggle('sidebar-catalog', integrated);
    host.classList.toggle('directory-visible', directoryOpen);
    $('resource-nav').hidden = library && !integrated;
    pickerButton.hidden = library && !integrated;
    $('catalog-hint').hidden = !library || !integrated || !directoryOpen;
    $('catalog-start').hidden = !library || !integrated || directoryOpen;
    $('library-scrim').hidden = !modal;
    $('frame-host').inert = modal;
    host.classList.toggle('directory-pinned', docked);
    host.classList.toggle('games-open', panel === 'games');
    gameButton.setAttribute('aria-expanded', String(panel === 'games'));
    pickerButton.setAttribute('aria-expanded', String(directoryOpen));
    pickerButton.textContent = directoryOpen ? '收起' : '目录';
    pickerButton.title = directoryOpen ? '收起资源目录' : '展开资源目录';
    pickerButton.setAttribute('aria-label', pickerButton.title);
    if (directoryOpen && panel !== 'games') onDirectoryOpen();
    if (docked !== wasDocked) {
      wasDocked = docked;
      onDirectoryChange?.(docked);
    }
  }

  function showDirectory() {
    if (library && !sidebarCatalog()) return;
    collapsed = false;
    panel = canDock() ? null : 'resources';
    paint();
  }
  function dismiss(restoreFocus = false) {
    const wasGames = panel === 'games';
    panel = null;
    paint();
    if (restoreFocus) (wasGames ? gameButton : pickerButton).focus({ preventScroll: true });
  }
  function closeDirectory() {
    collapsed = true;
    dismiss(true);
  }
  gameButton.onclick = () => {
    panel = panel === 'games' ? null : 'games';
    paint();
  };
  pickerButton.onclick = () => ($('resources').hidden ? onDirectoryRequest() : closeDirectory());
  $('catalog-start').onclick = onDirectoryRequest;

  $('previous-resource').onclick = () => step(-1);
  $('next-resource').onclick = () => step(1);
  $('library-scrim').onclick = () => dismiss(true);
  narrow.addEventListener('change', paint);
  phone.addEventListener('change', () => {
    placeUtilities();
    paint();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel) {
      event.preventDefault();
      dismiss(true);
    }
  });
  return {
    get directoryVisible() {
      return !$('resources').hidden;
    },
    showDirectory,
    closeDirectory,
    dismiss,
    setCatalogGame,
    setSidebarMode(value) {
      if (sidebarMode === value) return;
      sidebarMode = value;
      if (panel !== 'games') panel = library && sidebarCatalog() && !canDock() ? 'resources' : null;
      paint();
    },
    start(current, inLibrary = true) {
      game = current;
      library = inLibrary;
      collapsed = false;
      setCatalogGame(game.key);
      panel = library && sidebarCatalog() && !canDock() ? 'resources' : null;
      paint();
    },
    setLibrary(value) {
      if (library === value) return;
      library = value;
      if (panel !== 'games') panel = value && sidebarCatalog() && !canDock() ? 'resources' : null;
      paint();
    },
    picked() {
      if (panel === 'resources') dismiss();
    },
    setSteps(previous, next) {
      $('previous-resource').disabled = !previous;
      $('next-resource').disabled = !next;
    },
  };
}
