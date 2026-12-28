// Local-only texture replacements for the Fated Guest viewer.
// Files never leave the browser: they are stored in IndexedDB and exposed as
// blob URLs through the Spine loader's atlasPageURL hook.
const DB_NAME = 'arthub-local-textures';
const STORE = 'pages';
const IMAGE = /\.(png|webp|jpe?g)$/i;

let database;
const records = new Map();
const urls = new Map();

function basename(name) {
  return String(name || '').replace(/\\/g, '/').split('/').pop();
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
      request.onerror = () => reject(request.error || new Error('无法打开本地贴图库'));
    });
  }
  return database;
}

async function allRecords() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error || new Error('读取本地贴图失败'));
  });
}

async function put(record) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('保存本地贴图失败'));
  });
}

async function removeAll() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('清空本地贴图失败'));
  });
}

async function dimensions(blob) {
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
  const { unzipSync } = await import('../../common/vendor/fflate-0.8.3.mjs');
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  return Object.entries(entries)
    .filter(([name]) => IMAGE.test(name))
    .map(([name, bytes]) => ({ name: basename(name), blob: new Blob([bytes]) }));
}

export const localTextures = {
  async init() {
    records.clear();
    for (const record of await allRecords()) records.set(record.name, record);
  },

  has(page) {
    const name = basename(page);
    return records.has(name);
  },

  url(page) {
    const name = basename(page);
    const record = records.get(name);
    if (!record) return null;
    if (!urls.has(name)) urls.set(name, URL.createObjectURL(record.blob));
    return urls.get(name);
  },

  list() {
    return [...records.values()].map(record => ({
      name: record.name, width: record.width || 0, height: record.height || 0,
    }));
  },

  async save(files) {
    const found = [];
    for (const file of files) {
      if (file.type === 'application/zip' || /\.zip$/i.test(file.name)) {
        try { found.push(...await zipEntries(file)); } catch { /* ignore a broken zip */ }
      } else if (IMAGE.test(file.name)) {
        found.push({ name: basename(file.name), blob: file });
      }
    }
    for (const item of found) {
      const size = await dimensions(item.blob);
      const record = {
        name: item.name, blob: item.blob, width: size.width, height: size.height,
        updatedAt: Date.now(),
      };
      await put(record);
      records.set(record.name, record);
      if (urls.has(record.name)) {
        URL.revokeObjectURL(urls.get(record.name));
        urls.delete(record.name);
      }
    }
    return { saved: found.length, skipped: files.length - found.length };
  },

  async clear() {
    await removeAll();
    records.clear();
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  },
};
