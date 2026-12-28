// Unified local texture/resource replacements for every ArtHub viewer.
// Files never leave the browser: stored in IndexedDB, exposed as blob URLs.
// Compatible with bd2/fated/local-textures.mjs (same DB_NAME/STORE/keyPath).
const DB_NAME = 'arthub-local-textures';
const STORE = 'pages';
const ALLOWED = /\.(png|webp|jpe?g|atlas|skel|txt|bytes|moc3|json)$/i;
const IMAGE = /\.(png|webp|jpe?g)$/i;
const SILENT_IGNORE = /(?:^|\/)(?:\._.*|\.ds_store|thumbs\.db|desktop\.ini|(?:readme|license|changelog)\.txt)$|\.(?:modfile|ini|md|meta|manifest|url|lnk|bak)$/i;
const UNSUPPORTED_ARCHIVE = /\.(?:rar|7z)$/i;
const CHANNEL = 'arthub-local-textures';

let database;
const records = new Map();
const urls = new Map();
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
const listeners = new Set();

const lower = name => String(name || '').replace(/\\/g, '/').split('/').pop().toLowerCase();

function aliasKeys(name) {
  const key = lower(name);
  if (!key) return [];
  const list = [key];
  if (key.endsWith('.atlas.txt')) list.push(key.slice(0, -4));
  else if (key.endsWith('.atlas')) list.push(key + '.txt');
  else if (key.endsWith('.skel.bytes')) {
    const base = key.slice(0, -11);
    list.push(base + '.skel', base + '.skel.txt', base + '.json', base + '.json.txt');
  } else if (key.endsWith('.skel')) {
    const base = key.slice(0, -5);
    list.push(base + '.skel.bytes', base + '.skel.txt', base + '.json', base + '.json.txt');
  } else if (key.endsWith('.json.txt')) list.push(key.slice(0, -4));
  else if (key.endsWith('.json')) list.push(key + '.txt');
  else if (IMAGE.test(key)) {
    const stem = key.replace(IMAGE, '');
    for (const ext of ['.png', '.webp', '.jpg', '.jpeg']) {
      if (stem + ext !== key) list.push(stem + ext);
    }
  }
  return list;
}

function findKey(name) {
  for (const key of aliasKeys(name)) {
    if (records.has(key)) return key;
  }
  return null;
}

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE, { keyPath: 'name' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('无法打开本地资源库'));
    });
  }
  return database;
}

async function allRecords() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error || new Error('读取本地资源失败'));
  });
}

async function putRecord(record) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('保存本地资源失败'));
  });
}

async function removeAll() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('清空本地资源失败'));
  });
}

async function dimensions(blob, name) {
  if (!IMAGE.test(name || '') || typeof createImageBitmap !== 'function') return { width: 0, height: 0 };
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return { width: 0, height: 0 };
  }
}

async function zipEntries(file) {
  const { unzipSync } = await import('./vendor/fflate-0.8.3.mjs');
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const out = [];
  for (const [entryPath, bytes] of Object.entries(entries)) {
    const normalized = String(entryPath || '').replace(/\\/g, '/');
    if (!bytes || !bytes.length) continue;
    if (normalized.startsWith('__MACOSX/') || normalized.includes('/__MACOSX/')) continue;
    const base = normalized.split('/').pop();
    if (!base || base.startsWith('._') || !ALLOWED.test(base)) continue;
    out.push({ name: base.toLowerCase(), blob: new Blob([bytes]) });
  }
  return out;
}

function revoke(name) {
  if (urls.has(name)) {
    URL.revokeObjectURL(urls.get(name));
    urls.delete(name);
  }
}

function emitSync() {
  for (const cb of listeners) {
    try { cb(); } catch {}
  }
}

async function loadRecords() {
  records.clear();
  for (const record of await allRecords()) {
    const key = lower(record.name);
    if (!key) continue;
    records.set(key, { ...record, name: key });
  }
}

async function notify(reason) {
  try { channel?.postMessage({ type: 'changed', reason, at: Date.now() }); } catch {}
  await loadRecords();
  emitSync();
}

channel?.addEventListener('message', async event => {
  if (event.data?.type !== 'changed') return;
  for (const key of [...urls.keys()]) revoke(key);
  await loadRecords();
  emitSync();
});

export const localTextures = {
  async init() {
    await loadRecords();
    return this;
  },

  watch(callback) {
    if (typeof callback === 'function') listeners.add(callback);
    return () => listeners.delete(callback);
  },

  has(name) {
    return findKey(name) !== null;
  },

  url(name) {
    const key = findKey(name);
    if (!key) return null;
    const record = records.get(key);
    if (!record) return null;
    if (!urls.has(key)) urls.set(key, URL.createObjectURL(record.blob));
    return urls.get(key);
  },

  blob(name) {
    const key = findKey(name);
    return key ? (records.get(key)?.blob || null) : null;
  },

  list() {
    return [...records.values()].map(r => ({
      name: r.name,
      size: r.blob?.size || 0,
      width: r.width || 0,
      height: r.height || 0,
    }));
  },

  async save(files) {
    const found = [];
    let skipped = 0;
    let unsupportedArchive = 0;
    for (const file of files) {
      const rel = String(file.webkitRelativePath || file.name || '').replace(/\\/g, '/');
      const base = rel.split('/').pop() || '';
      if (!base || rel.startsWith('__MACOSX/') || rel.includes('/__MACOSX/') || SILENT_IGNORE.test(rel)) continue;
      if (UNSUPPORTED_ARCHIVE.test(base)) {
        unsupportedArchive++;
      } else if (/\.zip$/i.test(base) || file.type === 'application/zip') {
        try {
          const items = await zipEntries(file);
          if (items.length) found.push(...items);
          else skipped++;
        } catch {
          skipped++;
        }
      } else if (ALLOWED.test(base)) {
        found.push({ name: base.toLowerCase(), blob: file });
      } else {
        skipped++;
      }
    }
    for (const item of found) {
      const size = await dimensions(item.blob, item.name);
      const record = {
        name: item.name,
        blob: item.blob,
        width: size.width,
        height: size.height,
        updatedAt: Date.now(),
      };
      await putRecord(record);
      records.set(record.name, record);
      revoke(record.name);
    }
    await notify('save');
    return { saved: found.length, skipped, unsupportedArchive };
  },

  async clear() {
    await removeAll();
    records.clear();
    for (const key of [...urls.keys()]) revoke(key);
    await notify('clear');
  },
};

export default localTextures;
