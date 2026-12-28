// 多阶段手势互动 · 本地贴图/资源包替换桥接（同源 IndexedDB + sessionStorage）
const DB_NAME = 'arthub-local-fated';
const STORE = 'overrides';
const ACTIVE_KEY = 'arthub.localFatedActive';
const MAX_BYTES = 256 * 1024 * 1024;
const MAX_PACKS = 3;

const isJunk = path => /(^|\/)(__MACOSX\/|\._)/.test(path);
const baseName = path => String(path || '').split(/[\\/]/).pop().toLowerCase();
const datingRe = /dating(\d+)/i;

let memoryDB = new Map();
let dbPromise;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    let req;
    try { req = indexedDB.open(DB_NAME, 1); } catch { return resolve(null); }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

async function idbRead(key) {
  const db = await openDB();
  if (!db) return memoryDB.get(key) ?? null;
  return new Promise(resolve => {
    let req;
    try { req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key); } catch { return resolve(null); }
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => resolve(null);
  });
}

async function idbWrite(key, value) {
  if (value == null) return idbDelete(key);
  const db = await openDB();
  if (!db) { memoryDB.set(key, value); return; }
  await new Promise(resolve => {
    let tx;
    try { tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(value, key); } catch { return resolve(); }
    tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
  });
}

async function idbDelete(key) {
  memoryDB.delete(key);
  const db = await openDB();
  if (!db) return;
  await new Promise(resolve => {
    let tx;
    try { tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(key); } catch { return resolve(); }
    tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
  });
}

function readActive() {
  try {
    const list = JSON.parse(sessionStorage.getItem(ACTIVE_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function writeActive(list) {
  try { sessionStorage.setItem(ACTIVE_KEY, JSON.stringify(list.slice(0, MAX_PACKS))); } catch {}
}

function isActive(modelId) {
  try {
    if (new URLSearchParams(location.search).get('localFated') === '1') return true;
  } catch {}
  return readActive().some(item => item.modelId === modelId);
}

async function loadZip(file) {
  const { unzipSync } = await import('./vendor/fflate-0.8.3.mjs');
  const unzipped = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const entries = [];
  for (const [path, bytes] of Object.entries(unzipped)) {
    if (isJunk(path) || path.endsWith('/') || !bytes?.byteLength) continue;
    const name = path.split(/[\\/]/).pop();
    entries.push({ name, path, blob: new Blob([bytes]) });
  }
  return entries;
}

export async function normalizeLocalFiles(fileList) {
  const files = [...(fileList || [])];
  const total = files.reduce((sum, file) => sum + (file.size || 0), 0);
  if (total > MAX_BYTES) throw new Error('资源总大小超过 256 MB，请精简后再上传');
  const zip = files.length === 1 && /\.zip$/i.test(files[0].name) ? files[0] : null;
  if (zip) {
    const entries = await loadZip(zip);
    const size = entries.reduce((sum, entry) => sum + entry.blob.size, 0);
    if (size > MAX_BYTES) throw new Error('解压后超过 256 MB，请精简后再上传');
    return entries;
  }
  if (files.some(file => /\.zip$/i.test(file.name))) {
    throw new Error('请单独上传一个 ZIP，或一组本地资源文件');
  }
  return files.map(file => {
    const path = (file.webkitRelativePath || file.relativePath || file.name || '').replace(/^\/+/, '');
    if (!path || isJunk(path)) return null;
    return { name: path.split(/[\\/]/).pop(), path, blob: file };
  }).filter(Boolean);
}

export function detectFatedModel(entries, catalogModels = []) {
  let matched = null;
  for (const entry of entries || []) {
    const hit = (entry.path || entry.name || '').match(datingRe);
    if (!hit) continue;
    const num = Number(hit[1]);
    const model = catalogModels.find(candidate => {
      const m = [candidate.id, candidate.dir, candidate.prefab].join(' ').match(datingRe);
      return m && Number(m[1]) === num;
    });
    if (model) { matched = { model, num }; break; }
  }
  if (!matched) return { model: null, matchedCount: 0, hasSkel: false, hasAtlas: false, textureCount: 0 };
  let matchedCount = 0, hasSkel = false, hasAtlas = false, textureCount = 0;
  for (const entry of entries) {
    const hit = (entry.path || entry.name || '').match(datingRe);
    if (!hit || Number(hit[1]) !== matched.num) continue;
    matchedCount++;
    // 骨骼既可能是二进制 .skel（.skel.bytes），也可能是文本 Spine JSON（含 .json.gz）
    if (/\.atlas(?:\.txt)?$/i.test(entry.name)) hasAtlas = true;
    else if (/\.(?:skel(?:\.bytes)?|json(?:\.gz)?)$/i.test(entry.name)) hasSkel = true;
    else if (/\.(png|webp|jpe?g)$/i.test(entry.name)) textureCount++;
  }
  return { model: matched.model, matchedCount, hasSkel, hasAtlas, textureCount };
}

export async function saveLocalFatedOverride(modelId, entries, label = '') {
  if (!modelId) throw new Error('缺少目标角色 ID');
  if (!entries?.length) throw new Error('没有可保存的本地文件');
  const existing = readActive().filter(item => item.modelId !== modelId);
  const keep = existing.slice(0, MAX_PACKS - 1);
  const victims = existing.slice(MAX_PACKS - 1);
  const record = {
    modelId,
    label,
    at: Date.now(),
    entries: entries.map(({ name, path, blob }) => ({ name, path, blob })),
  };
  await idbWrite(modelId, record);
  for (const victim of victims) await idbDelete(victim.modelId);
  writeActive([{ modelId, label, at: record.at }, ...keep].slice(0, MAX_PACKS));
  return record;
}

export async function loadLocalFatedOverride(modelId) {
  if (!modelId || !isActive(modelId)) return null;
  const record = await idbRead(modelId);
  if (!record?.entries?.length) return null;
  return { modelId: record.modelId, label: record.label || '', entries: record.entries };
}

export async function clearLocalFatedOverride(modelId) {
  if (!modelId) return;
  writeActive(readActive().filter(item => item.modelId !== modelId));
  await idbDelete(modelId);
}

export function createLocalFatedResolver(override) {
  const index = new Map();
  let textureCount = 0;
  const skeletonKeys = [];
  const atlasKeys = [];
  for (const entry of override.entries) {
    const key = baseName(entry.path || entry.name || '');
    if (!key) continue;
    index.set(key, entry.blob);
    if (/\.(?:png|webp|jpe?g)$/i.test(key)) textureCount++;
    else if (/\.atlas(?:\.txt)?$/i.test(key)) atlasKeys.push(key);
    else if (/\.(?:skel(?:\.bytes|\.txt)?|json(?:\.gz)?)$/i.test(key)) skeletonKeys.push(key);
  }
  const urls = [];
  // 骨骼/图集允许跨格式回退：导出的资源可能把 .skel 换成 .json（或反过来），
  // 只要该类型只有一个候选就直接用，避免「按扩展名匹配不到 → 骨骼读不出来」。
  const fallback = (name, family) => {
    if (index.has(name)) return index.get(name);
    const pool = family === 'atlas' ? atlasKeys : skeletonKeys;
    if (pool.length === 1) return index.get(pool[0]);
    const stem = name.replace(/\.(?:atlas(?:\.txt)?|skel(?:\.bytes|\.txt)?|json(?:\.gz)?|gz)$/gi, '');
    const sameStem = pool.filter(key => key.replace(/\.(?:atlas(?:\.txt)?|skel(?:\.bytes|\.txt)?|json(?:\.gz)?|gz)$/gi, '') === stem);
    return sameStem.length === 1 ? index.get(sameStem[0]) : null;
  };
  const lookup = name => {
    if (!name) return null;
    let blob = index.get(baseName(name));
    if (!blob) {
      const key = baseName(name);
      if (/\.atlas(?:\.txt)?$/i.test(key)) blob = fallback(key, 'atlas');
      else if (/\.(?:skel(?:\.bytes|\.txt)?|json(?:\.gz)?)$/i.test(key)) blob = fallback(key, 'skeleton');
    }
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  };
  let hitAtlas = false, hitSkeleton = false, hitPages = 0;
  return {
    atlasURL(expectedName) { const u = lookup(expectedName); if (u) hitAtlas = true; return u; },
    skeletonURL(expectedName) { const u = lookup(expectedName); if (u) hitSkeleton = true; return u; },
    atlasPageURL(pageName) { const u = lookup(pageName); if (u) hitPages++; return u; },
    stats() { return { modelId: override.modelId, label: override.label, entries: override.entries.length, textures: textureCount, hitAtlas, hitSkeleton, hitPages }; },
    dispose() { for (const u of urls) URL.revokeObjectURL(u); urls.length = 0; },
  };
}
