// The first pack keeps the legacy library id. Extra folders retain their native
// pack ids so model, thumbnail and audio URLs never cross source boundaries.
(function (scope) {
  'use strict';
  const KEY = 'arthub.folders.v1', LAYOUT = 'arthub.catalogLayout.v1';
  const localsKey = 'arthub.localLibs.v1';
  const read = key => JSON.parse(localStorage.getItem(key) || '{}');
  const write = (key, data) => localStorage.setItem(key, JSON.stringify(data));
  function ids(id) { return [...new Set([id, ...(read(KEY)[id] || [])])]; }
  function owner(id) {
    return Object.entries(read(KEY)).find(([, members]) => members.includes(id))?.[0] || id;
  }
  function attach(library, pack) {
    if (ids(library).includes(pack)) return false;
    if (owner(pack) !== pack) throw new Error('这个文件夹已经导入其他资源库');
    const all = read(KEY);
    all[library] = [...(all[library] || []), pack];
    write(KEY, all);
    localStorage.removeItem('arthub.modelCount.v1.' + library);
    return true;
  }
  function bindEmpty(local, dest) {
    const layouts = read(LAYOUT);
    if (!layouts[local]) return;
    layouts[dest] = layouts[local];
    delete layouts[local];
    write(LAYOUT, layouts);
  }
  function dependencies(id, removing) {
    const sources = new Set(ids(id));
    return Object.entries(read(LAYOUT)).filter(([target, layout]) =>
      !removing.has(target) && layout?.moved?.some(entry => sources.has(entry.sourcePackId))
    ).map(([target]) => target);
  }
  function forget(id) {
    const all = read(KEY), layouts = read(LAYOUT);
    delete all[id];
    for (const [ownerId, members] of Object.entries(all)) {
      if (Array.isArray(members) && members.includes(id)) {
        const next = members.filter(m => m !== id);
        if (next.length) all[ownerId] = next;
        else delete all[ownerId];
      }
    }
    delete layouts[id];
    write(KEY, all); write(LAYOUT, layouts);
    localStorage.removeItem('arthub.modelCount.v1.' + id);
    if (localStorage.getItem('arthub.recentLibrary') === id) localStorage.removeItem('arthub.recentLibrary');
  }
  function unhidePack(libraryId, packId) {
    const lid = String(libraryId || '');
    const pid = String(packId || lid);
    if (!lid || !pid) return 0;
    const layouts = read(LAYOUT);
    const layout = layouts[lid];
    if (!layout || !Array.isArray(layout.hidden) || !layout.hidden.length) return 0;
    const prefix = 'folder:' + pid + ':';
    const before = layout.hidden.length;
    layout.hidden = layout.hidden.filter(entry => {
      const s = String(entry || '');
      return pid === lid ? s.startsWith('folder:') : !s.startsWith(prefix);
    });
    const restored = before - layout.hidden.length;
    if (restored > 0) {
      layouts[lid] = layout;
      write(LAYOUT, layouts);
      localStorage.removeItem('arthub.modelCount.v1.' + lid);
    }
    return restored;
  }
  function list(packs) {
    const local = JSON.parse(localStorage.getItem(localsKey) || '[]');
    const rootPacks = packs.filter(p => owner(p.id) === p.id);
    return [...rootPacks, ...local.filter(lib => !lib.memberPackId)
      .map(lib => ({...lib, id: lib.localId, pending: true}))];
  }
  function key(id, pack, model) { return pack === id ? model : 'folder:' + pack + ':' + model; }
  // 只读 ZIP 里的展示信息和可选文件标记。Android 的虚拟文件只能经 fetch 读取。
  // 不接受清单中的外部 URL，也不改动原模型名、动作索引或用户缩略图。
  const previewCache = new Map();
  function safePath(path) {
    return typeof path === 'string' && !/[\\:\x00-\x1f]/.test(path) &&
      path.split('/').every(part => part && part !== '.' && part !== '..');
  }
  function encodePath(path) {
    return path.split('/').map(encodeURIComponent).join('/');
  }
  async function findManifest(base, modelDir) {
    // Prefer the original pack root. A wrapped ZIP must describe this exact
    // model, never a sibling folder or a path supplied by another manifest.
    const roots = [''];
    if (safePath(modelDir)) {
      const parts = modelDir.split('/');
      while (parts.length > 1 && roots.length <= 8) {
        parts.pop();
        roots.push(parts.join('/') + '/');
      }
    }
    for (const root of roots) {
      try {
        const r = await fetch(base + encodePath(root) + 'arthub-pack.json');
        if (!r.ok) continue;
        const m = await r.json();
        if (m?.schema !== 'arthub-raw-pack/v1' || !safePath(m.modelDir)) continue;
        if (modelDir && root + m.modelDir !== modelDir) continue;
        return {root, m};
      } catch { /* 没有该层清单，继续检查模型的父目录 */ }
    }
    return null;
  }
  function readPreview(id) {
    const modelDir = scope.__arthubMobilePacks?.singleModelDir?.(id) || '';
    const cacheKey = JSON.stringify([id, modelDir]);
    if (previewCache.has(cacheKey)) return previewCache.get(cacheKey);
    const base = '/__packs/' + encodeURIComponent(id) + '/files/';
    const task = (async () => {
      const manifest = await findManifest(base, modelDir);
      if (!manifest) return null;
      const {root, m} = manifest;
      const info = {root, dir: root + m.modelDir, name: typeof m.name === 'string' ? m.name.slice(0,128) : '', cover: ''};
      // A voice-less raw export has no index to probe. Loose folders and
      // older manifests without these fields retain normal file discovery.
      if (Number.isInteger(m.voiceCount) && m.voiceCount >= 0) info.voiceCount = m.voiceCount;
      if (Array.isArray(m.interactionFiles)) info.hasHitMap = m.interactionFiles.some(p =>
        typeof p === 'string' && /(?:^|\/)interaction\/(?:model\.json|catalog\/catalog\.json(?:\.gz)?)$/i.test(p));
      if (typeof m.cover !== 'string' || !m.cover.startsWith(m.modelDir + '/') ||
          /[\\:%?#\x00-\x1f]|(?:^|\/)\.{1,2}(?:\/|$)/.test(m.cover) || !/\.(webp|jpe?g|png)$/i.test(m.cover)) return info;
      try {
        const img = await fetch(base + encodePath(root + m.cover));
        if (img.ok) {
          const blob = await img.blob();
          if (blob.size > 0 && blob.size <= 12*1024*1024) info.cover = URL.createObjectURL(blob);
        }
      } catch { /* 缺失的可选封面不影响名称和台词索引 */ }
      return info;
    })().catch(() => null);
    previewCache.set(cacheKey, task);
    return task;
  }
  scope.ArtHubLibraries = { readPreview, ids, owner, attach, bindEmpty, dependencies, forget, unhidePack, list, key };
})(globalThis);
