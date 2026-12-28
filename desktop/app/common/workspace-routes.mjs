import { byId as $ } from './workspace-controls.mjs?v=20261127-studio-nav1';

const gameCards = [...document.querySelectorAll('.game-card')];
const games = new Map(
  gameCards.map((card) => [
    card.dataset.game,
    {
      key: card.dataset.game,
      title: card.querySelector('h2').textContent,
      route: new URL(card.href),
      icon: card.querySelector('.game-icon').src,
      startPortrait: card.dataset.startPortrait,
    },
  ])
);
games.set('local-mod', {
  key: 'local-mod',
  title: '本地导入',
  route: new URL($('local-entry').href),
});
const routes = new Map([...games.values()].map((g) => [g.route.pathname, g.key]));
const rootUrl = new URL('./', document.baseURI);
const relative = (path) => new URL(path, rootUrl);
const specialRoutes = {
  fated: ['bd2', 'bd2/fated/index.html'],
  interaction: ['crosscore', 'crosscore-interaction/viewer/index.html'],
};
for (const [key, path] of Object.values(specialRoutes)) routes.set(relative(path).pathname, key);
const crossIndex = relative('crosscore/index.html').pathname;
const selectionParams = ['id', 'model', 'character', 'v', 'anim', 'framing', 'pack'];
const catalogParams = ['filter', 'q', 'page'];
function selectId(url, key, id) {
  if (!id) return url;
  if (key === 'majsoul') {
    const hash = new URLSearchParams(url.hash.slice(1));
    hash.set('sel', id);
    url.hash = hash.toString();
  } else url.searchParams.set(url.pathname.includes('crosscore-interaction/') ? 'model' : 'id', id);
  return url;
}
function selectedRoute(key, state) {
  const url = safeRoute(key, state.path);
  if (state.library !== false || key === 'local-mod') return url;
  const previous = url.searchParams.get('id') || url.searchParams.get('model');
  if (state.selected && previous && previous !== state.selected) {
    url.searchParams.delete('v');
    url.searchParams.delete('anim');
  }
  return selectId(url, key, state.selected);
}
function entryPortraitRoute(game) {
  return selectId(new URL(game.route), game.key, game.startPortrait);
}
function shareLink(key, snapshot = {}) {
  const url = new URL(rootUrl);
  url.searchParams.set('game', key);
  const native = selectedRoute(key, snapshot);
  for (const [mode, [owner, p]] of Object.entries(specialRoutes))
    if (key === owner && native.pathname === relative(p).pathname)
      url.searchParams.set('view', mode);
  for (const [k, v] of native.searchParams) {
    if (catalogParams.includes(k) || (key === 'nikki' && k === 'view' && v === 'spine') ||
        (snapshot.library === false && selectionParams.includes(k))) url.searchParams.set(k, v);
  }
  if (snapshot.library === false && native.hash) url.hash = native.hash;
  return url;
}
function canonical(url) {
  const path = url.pathname;
  const aliases = path.endsWith('/') ? [path + 'index.html'] : [path + '.html', path + '/index.html'];
  const viewer = aliases.find((alias) => routes.has(alias) || alias === crossIndex);
  if (viewer) url.pathname = viewer;
  return url;
}
function safeRoute(key, path) {
  const standard = games.get(key).route;
  if (!path) return new URL(standard);
  try {
    const u = canonical(new URL(path, rootUrl));
    if (u.origin === rootUrl.origin && routes.get(u.pathname) === key) return u;
  } catch {}
  return new URL(standard);
}
function targetFromAddress(current, key, saved) {
  const sub = specialRoutes[current.searchParams.get('view')];
  const spineView = key === 'nikki' && current.searchParams.get('view') === 'spine';
  const direct =
    [...selectionParams, ...catalogParams].some((k) => current.searchParams.has(k)) ||
    !!current.hash || spineView;
  let target = null;
  if (direct || sub?.[0] === key) {
    target = sub?.[0] === key ? relative(sub[1]) : new URL(games.get(key).route);
    for (const [k, v] of current.searchParams)
      if (k !== 'game' && (k !== 'view' || spineView)) target.searchParams.set(k, v);
    target.hash = current.hash;
  }
  if (target && saved?.path && safeRoute(key, saved.path).href === target.href) target = null;
  return target;
}

function identifyRoute(url) {
  url = canonical(url);
  if (url.pathname === rootUrl.pathname || url.pathname === relative('index.html').pathname)
    return { home: true };
  if (url.pathname === crossIndex) {
    const target =
      url.searchParams.get('mode') === 'interaction'
        ? relative(specialRoutes.interaction[1])
        : new URL(games.get('crosscore').route);
    for (const [key, value] of url.searchParams) {
      if (key !== 'mode') target.searchParams.set(key, value);
    }
    target.hash = url.hash;
    return { key: 'crosscore', url: target };
  }
  const key = routes.get(url.pathname);
  return key ? { key, url } : null;
}

export { games, rootUrl, shareLink, identifyRoute, safeRoute, targetFromAddress, selectedRoute, entryPortraitRoute };
