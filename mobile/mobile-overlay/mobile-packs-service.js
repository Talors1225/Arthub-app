/* ArtHub 手机版 · 虚拟本地服务（mobile-packs-service.js）
 *
 * 电脑版 ArtHub.exe 内置 HTTP 服务提供 /__packs 接口（见 docs/packs-contract.md）。
 * 手机没有 exe，这里在页面里接管 window.fetch 的同名接口，用
 * Capacitor Filesystem（应用私有目录）作为文件后端、localStorage 作为索引，
 * 把「添加本地资源库 → 列表 → catalog → 读取文件 → 缩略图 → 重命名/重扫/删除」
 * 完整实现出来。
 *
 * 设计要点：
 *   - 仅在 Capacitor 原生环境生效；普通浏览器完全惰性。
 *   - 选文件夹由 mobile-desktop-shell.js 的 pickFolder 完成，本文件通过
 *     window.__arthubMobileShell.resolvePickedFolder(path) 取到 File 列表。
 *   - 导入 = 把用户所选文件夹的文件复制到 Directory.Data/packs/<packId>/<相对路径>，
 *     分块 base64 写入并显示进度；索引写 localStorage['arthub.mobile.packs.v1']。
 *   - 文件读取：Filesystem.readFile(base64) → Uint8Array → Response，
 *     带正确 Content-Type；若调用方显式传 Range 头则返回 206 + Content-Range。
 *   - 音频/视频元素直接 src 赋值不会走 fetch（<audio src="/__packs/...">），
 *     因此额外改写 HTMLMediaElement/HTMLSourceElement 的 src 为 Capacitor 的
 *     _capacitor_file_ 本地文件地址（Android 原生支持 Range/206 流式播放）。
 *
 * 约束：幂等；全部 try/catch 包裹；中文注释；不修改任何 www 源文件。
 */
(function () {
  'use strict';
  if (window.__arthubMobilePacksService) return;

  var Cap = window.Capacitor || null;
  // iframe 里必须用【顶层窗口】的 Capacitor：原生桥的插件回调只注册在主 frame，
  // iframe 自带的 Capacitor 对象调用插件会永久挂起（Promise 不返回，实测 readFile/readChunk 均超时）。
  if (window.top && window.top !== window) {
    try {
      if (window.top.Capacitor) Cap = window.top.Capacitor;
    } catch (e) { /* cross-origin iframe */ }
  }
  // 重要：Capacitor 的原生桥通常只注入顶层窗口，iframe 里可能没有 window.Capacitor。
  // 此时回退到同源顶层/父窗口的 Capacitor，否则 iframe 页面（pack-viewer / engines/fated 等）
  // 里的 /__packs 拦截、文件读取都会失效，表现就是「点模型点不进去」。
  if (!Cap) {
    try {
      if (window.top && window.top !== window && window.top.Capacitor) Cap = window.top.Capacitor;
    } catch (e) { /* cross-origin iframe */ }
  }
  if (!Cap) {
    try {
      if (window.parent && window.parent !== window && window.parent.Capacitor) Cap = window.parent.Capacitor;
    } catch (e) { /* cross-origin iframe */ }
  }
  var isNative = false;
  try {
    isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  } catch (e) {
    isNative = false;
  }
  if (!isNative) return;

  var Plugins = (Cap && Cap.Plugins) || {};
  var FS = Plugins.Filesystem || null;
  // 没有 @capacitor/core 的 JS 代理时，直接用 nativePromise 调原生 Filesystem 插件
  if (!FS && typeof window.__arthubNativePlugin === 'function') {
    try { FS = window.__arthubNativePlugin('Filesystem'); } catch (e) { FS = null; }
  }
  if (!FS || typeof FS.readFile !== 'function' || typeof FS.writeFile !== 'function') {
    try { console.warn('[arthub-packs] 未找到 Capacitor Filesystem 插件，虚拟资源库不启用'); } catch (e) { /* noop */ }
    return;
  }

  // 原生分块读取插件：大文件（贴图等）避免一次性 base64 卡死 WebView bridge
  var fileReader = null;
  try {
    if (typeof window.__arthubNativePlugin === 'function') fileReader = window.__arthubNativePlugin('ArthubFileReader');
  } catch (e) { fileReader = null; }

  window.__arthubMobilePacksService = true;

  /* ---------------- 常量 ---------------- */
  var DIR = 'DATA';                       // Directory.Data：应用私有目录，卸载才清除
  var ROOT = 'arthub-mobile';             // 私有目录下的根
  var PACKS_DIR = ROOT + '/packs';        // File 导入的包：packs/<packId>/<相对路径>
  var IMPORTS_DIR = ROOT + '/imports';    // 原生 SAF 导入的暂存目录：imports/<token>/<相对路径>
  var THUMBS_DIR = ROOT + '/thumbs';      // 缩略图：thumbs/<packId>/<modelId>.webp
  var INDEX_KEY = 'arthub.mobile.packs.v1';
  var CHUNK_BYTES = 2 * 1024 * 1024;      // 每个 base64 分块 2MB
  var MAX_RESCAN_FILES = 20000;           // 重扫上限，防止超大目录卡死
  var MAX_WALK_DEPTH = 12;

  var MIME = {
    '.atlas': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.motion3.json': 'application/json; charset=utf-8',
    '.skel': 'application/octet-stream',
    '.bin': 'application/octet-stream',
    '.moc3': 'application/octet-stream',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.wasm': 'application/wasm',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf'
  };

  function warn() {
    try { console.warn.apply(console, ['[arthub-packs]'].concat([].slice.call(arguments))); } catch (e) { /* noop */ }
  }

  /* ---------------- 基础工具 ---------------- */

  function hash12(text) {
    // FNV-1a 双路拼接成 12 位十六进制，仅用于生成稳定 id（非安全哈希）
    var str = String(text || '');
    var h1 = 0x811c9dc5 >>> 0;
    var h2 = 0x01000193 >>> 0;
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      h1 ^= code; h1 = (h1 + ((h1 << 1) + (h1 << 4) + (h1 << 7) + (h1 << 8) + (h1 << 24))) >>> 0;
      h2 = (h2 ^ code) >>> 0; h2 = (h2 * 16777619) >>> 0;
    }
    var a = ('00000000' + (h1 >>> 0).toString(16)).slice(-8);
    var b = ('0000' + (h2 & 0xffff).toString(16)).slice(-4);
    return a + b;
  }

  function nowISO() {
    try { return new Date().toISOString(); } catch (e) { return String(Date.now()); }
  }

  function sanitizeRel(rel) {
    var text = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
    var parts = text.split('/').filter(function (p) { return p && p !== '.' && p !== '..'; });
    return parts.join('/');
  }

  function basename(rel) {
    var text = String(rel || '');
    var cut = text.lastIndexOf('/');
    return cut >= 0 ? text.slice(cut + 1) : text;
  }

  function dirname(rel) {
    var text = String(rel || '');
    var cut = text.lastIndexOf('/');
    return cut >= 0 ? text.slice(0, cut) : '';
  }

  // 把入口文件名还原成模型显示名（去掉 .skel / .json(.gz) / .model3.json / .moc3 后缀）
  function stripSkeletonExt(name) {
    var text = String(name || '');
    var stripped = text
      .replace(/\.model3\.json(\.gz)?$/i, '')
      .replace(/\.moc3$/i, '')
      .replace(/\.skel$/i, '')
      .replace(/\.json(\.gz)?$/i, '');
    return stripped || text;
  }

  function mimeFor(rel) {
    var lower = String(rel || '').toLowerCase();
    var keys = Object.keys(MIME);
    for (var i = 0; i < keys.length; i++) {
      if (lower.slice(-keys[i].length) === keys[i]) return MIME[keys[i]];
    }
    return 'application/octet-stream';
  }

  /* ---------------- base64（不依赖 FileReader，Node 单测也能跑） ---------------- */

  function bytesToBase64(bytes) {
    var out = '';
    // 每块必须是 3 的倍数，否则提前产生 '=' 补位，拼起来就不是合法 base64
    var step = 0x3000;
    for (var i = 0; i < bytes.length; i += step) {
      var sub = bytes.subarray ? bytes.subarray(i, Math.min(bytes.length, i + step)) : bytes.slice(i, i + step);
      var bin = '';
      for (var j = 0; j < sub.length; j++) bin += String.fromCharCode(sub[j]);
      if (typeof btoa === 'function') out += btoa(bin);
      else if (typeof Buffer !== 'undefined') out += Buffer.from(sub).toString('base64');
      else throw new Error('当前环境没有 base64 编码能力');
    }
    return out;
  }

  function base64ToBytes(b64) {
    var text = String(b64 || '');
    var bin;
    if (typeof atob === 'function') bin = atob(text);
    else if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'));
    else throw new Error('当前环境没有 base64 解码能力');
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function arrayBufferToBytes(buffer) {
    if (!buffer) return new Uint8Array(0);
    if (buffer instanceof Uint8Array) return buffer;
    if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
    if (buffer.buffer instanceof ArrayBuffer) return new Uint8Array(buffer.buffer, buffer.byteOffset || 0, buffer.byteLength);
    return new Uint8Array(0);
  }

  /* ---------------- Filesystem 封装 ---------------- */

  function fsWrite(path, dataB64, append) {
    // Capacitor Filesystem v6 的 writeFile/appendFile 不支持 encoding:'base64'
    // （原生报 Unsupported encoding provided: base64，缩略图上传会 500）。
    // 因此优先用原生 ArthubFileReader.writeBase64 写二进制；浏览器 mock 没有该方法时再回退 Filesystem。
    if (fileReader && typeof fileReader.writeBase64 === 'function') {
      return Promise.resolve(fileReader.writeBase64({ path: path, data: dataB64, append: !!append })).then(function (res) {
        if (res && res.ok === false) throw new Error(res.error || '写入文件失败');
        return res;
      });
    }
    var options = { path: path, data: dataB64, directory: DIR, recursive: true };
    return append ? FS.appendFile({ path: path, data: dataB64, directory: DIR }) : FS.writeFile(options);
  }

  function fsReadB64(path) {
    if (fileReader && typeof fileReader.readBase64 === 'function') {
      return Promise.resolve(fileReader.readBase64({ path: path }))
        .then(function (res) { return res && res.ok !== false ? String(res.data || '') : null; })
        .catch(function () { return null; });
    }
    return FS.readFile({ path: path, directory: DIR })
      .then(async function (res) {
        const data = res && res.data;
        if (data == null || typeof data === 'string') return data;
        // Browser Filesystem adapters may return a Blob or typed array.
        // The view can originate in the top frame, so avoid instanceof here.
        if (typeof data.arrayBuffer === 'function') return bytesToBase64(new Uint8Array(await data.arrayBuffer()));
        if (ArrayBuffer.isView(data)) return bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        if (Object.prototype.toString.call(data) === '[object ArrayBuffer]') return bytesToBase64(new Uint8Array(data));
        throw new Error('无法识别文件数据');
      })
      .catch(function () { return null; });
  }

  function fsReaddir(path) {
    return FS.readdir({ path: path, directory: DIR })
      .then(function (res) { return (res && res.files) || []; })
      .catch(function () { return []; });
  }

  function fsRmdir(path) {
    return FS.rmdir({ path: path, directory: DIR, recursive: true }).catch(function () { return null; });
  }

  /* ---------------- 大文件分块读取（原生插件 + 内存缓存） ---------------- */

  var FILE_CHUNK = 512 * 1024;             // 每次向原生要 512KB（base64 约 700KB），降低 WebView renderer 峰值内存
  var FILE_CACHE_MAX = 64 * 1024 * 1024;   // 内存缓存上限 64MB（页面刷新即释放）
  var fileCache = Object.create(null);
  var fileCacheOrder = [];
  var fileCacheBytes = 0;
  // 全局串行队列：模型加载会并发 fetch 多个文件，若同时开多条分块读取，
  // WebView renderer 峰值内存容易过高（实测模拟器上会 renderer crash），这里串行化大文件读取。
  var fileReadQueue = Promise.resolve();

  function enqueueFileRead(task) {
    var run = fileReadQueue.then(task, task);
    fileReadQueue = run.then(function () { return null; }, function () { return null; });
    return run;
  }

  function cacheGetBytes(key) { return fileCache[key] || null; }

  function cachePutBytes(key, bytes) {
    if (!bytes || fileCache[key]) return;
    if (bytes.length > FILE_CACHE_MAX) return;
    while (fileCacheBytes + bytes.length > FILE_CACHE_MAX && fileCacheOrder.length) {
      var oldest = fileCacheOrder.shift();
      var old = fileCache[oldest];
      if (old) {
        fileCacheBytes -= old.length;
        delete fileCache[oldest];
      }
    }
    fileCache[key] = bytes;
    fileCacheOrder.push(key);
    fileCacheBytes += bytes.length;
  }

  function cacheDropPrefix(prefix) {
    fileCacheOrder = fileCacheOrder.filter(function (key) {
      if (key.indexOf(prefix) !== 0) return true;
      var old = fileCache[key];
      if (old) fileCacheBytes -= old.length;
      delete fileCache[key];
      return false;
    });
  }

  function concatUint8(parts, total) {
    var out = new Uint8Array(total);
    var offset = 0;
    for (var i = 0; i < parts.length; i++) {
      out.set(parts[i], offset);
      offset += parts[i].length;
    }
    return out;
  }

  function readNativeChunks(fullPath) {
    var parts = [];
    var offset = 0;
    function step() {
      return Promise.resolve(fileReader.readChunk({ path: fullPath, offset: offset, length: FILE_CHUNK })).then(function (res) {
        if (!res || res.ok === false) throw new Error((res && res.error) || '读取文件失败');
        var chunk = base64ToBytes(res.data || '');
        if (chunk.length) {
          parts.push(chunk);
          offset += chunk.length;
        }
        if (res.eof || chunk.length === 0 || (typeof res.size === 'number' && res.size >= 0 && offset >= res.size)) {
          var total = 0;
          for (var i = 0; i < parts.length; i++) total += parts[i].length;
          return concatUint8(parts, total);
        }
        // 让出主线程一小段时间，避免连续大 base64 解码卡住 renderer
        return new Promise(function (resolve) { setTimeout(resolve, 0); }).then(step);
      });
    }
    return step();
  }

  function readPackFileBytes(pack, rel) {
    var fullPath = packRoot(pack) + '/' + rel;
    var cached = cacheGetBytes(fullPath);
    if (cached) return Promise.resolve(cached);
    var loader;
    if (fileReader && typeof fileReader.readChunk === 'function') {
      // 串行执行大文件读取；原生分块失败时退回整文件 base64，保证不出现 404
      loader = enqueueFileRead(function () {
        return readNativeChunks(fullPath).catch(function (error) {
          warn('原生分块读取失败，回退整文件读取', error);
          return fsReadB64(fullPath).then(function (b64) {
            if (b64 == null) throw new Error('文件不存在');
            return base64ToBytes(b64);
          });
        });
      });
    } else {
      // 浏览器/单测环境：退回 Filesystem 整文件 base64
      loader = enqueueFileRead(function () {
        return fsReadB64(fullPath).then(function (b64) {
          if (b64 == null) throw new Error('文件不存在');
          return base64ToBytes(b64);
        });
      });
    }
    return loader.then(function (bytes) {
      cachePutBytes(fullPath, bytes);
      return bytes;
    });
  }

  var baseUriReady = (function () {
    // 预先取私有目录的 file:// 地址，供媒体元素改写使用（可失败，失败则不改写）
    try {
      if (typeof FS.getUri !== 'function') return Promise.resolve('');
      return FS.getUri({ path: ROOT, directory: DIR })
        .then(function (res) {
          var uri = (res && (res.uri || res.path)) || '';
          return String(uri).replace(/\/+$/, '');
        })
        .catch(function () { return ''; });
    } catch (e) {
      return Promise.resolve('');
    }
  })();

  /* ---------------- 索引（localStorage） ---------------- */

  function emptyIndex() { return { version: 1, packs: [] }; }

  function loadIndex() {
    try {
      var raw = window.localStorage.getItem(INDEX_KEY);
      if (!raw) return emptyIndex();
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.packs)) return emptyIndex();
      return parsed;
    } catch (e) {
      warn('读取本地索引失败，已重置为空', e);
      return emptyIndex();
    }
  }

  var index = loadIndex();

  // 同源 iframe（pack-viewer / engines/fated）与顶栏各持有一份内存索引；
  // 任一侧写入（导入、缩略图回写、改名）后，其它窗口靠 storage 事件刷新，
  // 否则返回首页时资源库卡片上的「缩略图 N」等统计会停留在旧值。
  try {
    window.addEventListener('storage', function (event) {
      if (event && event.key === INDEX_KEY) index = loadIndex();
    });
  } catch (e) { /* noop */ }

  function saveIndex() {
    try {
      window.localStorage.setItem(INDEX_KEY, JSON.stringify(index));
      return true;
    } catch (e) {
      warn('保存本地索引失败（可能 localStorage 空间不足）', e);
      return false;
    }
  }

  function findPack(id) {
    var key = String(id || '');
    for (var i = 0; i < index.packs.length; i++) {
      if (index.packs[i].id === key) return index.packs[i];
    }
    return null;
  }

  // 资源包文件根目录：原生 SAF 导入用 imports/<token>，普通导入用 packs/<packId>
  function packRoot(pack) {
    if (pack && pack.rootRel) return String(pack.rootRel).replace(/\/+$/, '');
    return PACKS_DIR + '/' + (pack && pack.id);
  }

  function thumbCountOf(pack) {
    if (!pack || !Array.isArray(pack.models)) return 0;
    var count = 0;
    pack.models.forEach(function (model) { if (model && model.hasThumb) count += 1; });
    return count;
  }

  function packSummary(pack) {
    return {
      id: pack.id,
      name: pack.name,
      folderPath: pack.folderPath || '',
      engine: pack.engine || 'auto',
      icon: pack.icon || '',
      accent: pack.accent || '',
      source: 'user',
      detectedEngine: pack.detectedEngine || 'auto',
      modelCount: Number(pack.modelCount || (pack.models ? pack.models.length : 0)) || 0,
      fileCount: Number(pack.fileCount || 0) || 0,
      scannedAt: pack.scannedAt || nowISO(),
      customIcon: pack.customIcon || '',
      thumbCount: thumbCountOf(pack),
      bytes: Number(pack.bytes || 0) || 0
    };
  }

  function listSummaries() {
    return index.packs.map(packSummary);
  }

  /* ---------------- 缩略图 blob URL 缓存 ---------------- */

  var thumbUrlCache = Object.create(null); // 'packId\nmodelId' -> blob: 地址

  function thumbKey(packId, modelId) { return String(packId) + '\n' + String(modelId); }

  function revokeThumbUrl(packId, modelId) {
    var key = thumbKey(packId, modelId);
    var url = thumbUrlCache[key];
    if (!url) return;
    try { if (url.indexOf('blob:') === 0 && URL && URL.revokeObjectURL) URL.revokeObjectURL(url); } catch (e) { /* noop */ }
    delete thumbUrlCache[key];
  }

  function revokePackThumbUrls(packId) {
    Object.keys(thumbUrlCache).forEach(function (key) {
      if (key.indexOf(String(packId) + '\n') === 0) {
        var modelId = key.split('\n')[1];
        revokeThumbUrl(packId, modelId);
      }
    });
  }

  function ensureThumbBlobUrl(packId, modelId) {
    var key = thumbKey(packId, modelId);
    if (thumbUrlCache[key]) return Promise.resolve(thumbUrlCache[key]);
    var path = THUMBS_DIR + '/' + packId + '/' + modelId + '.webp';
    return fsReadB64(path).then(function (b64) {
      if (!b64) return '';
      try {
        var bytes = base64ToBytes(b64);
        var blob = new Blob([bytes], { type: 'image/webp' });
        var url = (typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : '';
        if (url) thumbUrlCache[key] = url;
        return url;
      } catch (e) {
        warn('生成缩略图地址失败', e);
        return '';
      }
    });
  }

  /* ---------------- 目录识别：从相对路径列表生成 catalog ---------------- */

  var CONFIG_NAME_RE = /^(filter|arthub-visual|arthub-voices|voices|scene|package|manifest|config|license|readme)/i;

  function buildCatalogFromEntries(entries) {
    var rels = [];
    var seen = Object.create(null);
    (entries || []).forEach(function (entry) {
      var rel = sanitizeRel(entry && entry.rel);
      if (!rel || seen[rel]) return;
      seen[rel] = true;
      rels.push(rel);
    });
    rels.sort(function (a, b) { return a.localeCompare(b); });

    // 每个目录直属文件名（用于识别同名的 .atlas 兄弟文件）
    var directNames = Object.create(null);
    var allUnder = Object.create(null);
    rels.forEach(function (rel) {
      var parts = rel.split('/');
      var dir = '';
      directNames[dir] = directNames[dir] || [];
      if (parts.length === 1) directNames[dir].push(parts[0]);
      for (var i = 0; i < parts.length - 1; i++) {
        dir = dir ? dir + '/' + parts[i] : parts[i];
        directNames[dir] = directNames[dir] || [];
        allUnder[dir] = allUnder[dir] || [];
        allUnder[dir].push(rel);
        if (i === parts.length - 2) directNames[dir].push(parts[parts.length - 1]);
      }
    });

    function isAtlasName(name) {
      var l = String(name || '').toLowerCase();
      return l.endsWith('.atlas') || l.endsWith('.atlas.txt') || l.endsWith('.atlas.gz');
    }

    function hasAtlasSibling(dir, stemLower) {
      var names = directNames[dir] || [];
      var exact = names.some(function (name) {
        var l = name.toLowerCase();
        return l === stemLower + '.atlas' || l === stemLower + '.atlas.txt' || l === stemLower + '.atlas.gz';
      });
      if (exact) return true;
      var atlases = names.filter(isAtlasName);
      return atlases.length === 1;
    }

    var byDir = Object.create(null);
    rels.forEach(function (rel) {
      var name = basename(rel);
      var lower = name.toLowerCase();
      var dir = dirname(rel);
      var entryType = '';
      var priority = 0;
      if (/\.model3\.json(\.gz)?$/.test(lower)) {
        entryType = 'live2d'; priority = 4;
      } else if (/\.moc3$/.test(lower)) {
        entryType = 'live2d'; priority = 3;
      } else if (/\.skel(\.(?:bytes|txt|gz))?$/.test(lower)) {
        entryType = 'spine'; priority = 3;
      } else if (/\.json(\.(?:txt|gz))?$/.test(lower)) {
        var stem = lower.replace(/\.gz$/, '').replace(/\.txt$/, '').replace(/\.json$/, '');
        if (!CONFIG_NAME_RE.test(stem) && hasAtlasSibling(dir, stem)) {
          entryType = 'spine'; priority = 2;
        }
      }
      if (!entryType) return;
      var prev = byDir[dir];
      if (prev && prev.priority >= priority) return;
      byDir[dir] = {
        dir: dir,
        entry: rel,
        type: entryType,
        priority: priority,
        name: dir ? basename(dir) : stripSkeletonExt(name)
      };
    });

    // 根目录存在模型入口时，仅排除「独立子模型目录」（不含仅有 .moc3 的子资产目录或 azurlane-interaction/assets 依赖树）
    var independentSubDirs = Object.keys(byDir).filter(function (d) {
      if (!d) return false;
      var sub = byDir[d];
      var dLow = d.toLowerCase();
      if (/(?:^|\/)(?:azurlane-interaction\/)?assets\/live2d(?:\/|$)/.test(dLow)) return false;
      if (sub.type === 'live2d' && sub.priority < 4) return false;
      return true;
    });

    var models = [];
    var usedIds = Object.create(null);
    Object.keys(byDir).forEach(function (dir) {
      var hit = byDir[dir];
      var files;
      if (dir === '') {
        files = rels.filter(function (rel) {
          for (var i = 0; i < independentSubDirs.length; i++) {
            var sub = independentSubDirs[i];
            if (rel === sub || rel.indexOf(sub + '/') === 0) return false;
          }
          return true;
        });
      } else {
        files = (allUnder[dir] || []).slice();
      }
      files.sort(function (a, b) { return a.localeCompare(b); });
      var id = 'm' + hash12(dir + '|' + hit.entry);
      if (usedIds[id]) {
        var seq = 2;
        while (usedIds[id + '-' + seq]) seq += 1;
        id = id + '-' + seq;
      }
      usedIds[id] = true;
      models.push({
        id: id,
        name: hit.name || basename(hit.entry),
        engine: hit.type,
        type: hit.type,
        dir: dir,
        entry: hit.entry,
        files: files,
        hasThumb: false
      });
    });

    // 同一个资源包可能同时包含「原始模型目录」和「可运行 demo 副本」，按名称去重：
    // 优先保留 01_model/ 等原始目录，避免同一个模型出现重复卡片。
    var modelRank = function (dir) {
      var d = String(dir || '').replace(/\\/g, '/').toLowerCase();
      if (/^01[_-]?model(\/|$)/.test(d)) return 0;
      if (/^02[_-]?/.test(d)) return 1;
      if (/^03[_-]?/.test(d)) return 2;
      if (/runnable[_-]?demo|\/assets\//.test(d)) return 9;
      return 5;
    };
    var bestByKey = Object.create(null);
    models.forEach(function (m) {
      var key = String(m.engine || 'spine') + '|' + String(m.name || m.id || '').toLowerCase();
      var rank = modelRank(m.dir);
      var prev = bestByKey[key];
      if (!prev || rank < prev.rank) bestByKey[key] = { rank: rank, model: m };
    });
    models = models.filter(function (m) {
      var key = String(m.engine || 'spine') + '|' + String(m.name || m.id || '').toLowerCase();
      return bestByKey[key] && bestByKey[key].model === m;
    });
    models.sort(function (a, b) {
      return String(a.name).localeCompare(String(b.name), 'zh-CN') || String(a.dir).localeCompare(String(b.dir));
    });

    var spineCount = models.filter(function (m) { return m.engine === 'spine'; }).length;
    var live2dCount = models.filter(function (m) { return m.engine === 'live2d'; }).length;
    var detectedEngine = 'auto';
    if (live2dCount > 0 && spineCount === 0) detectedEngine = 'live2d-standard';
    else if (spineCount > 0 && live2dCount === 0) detectedEngine = 'spine-standard';

    var visualConfigs = rels.filter(function (rel) {
      return /(?:^|\/)(?:filter|effects|arthub-visual|visual|arthub-scene|scene|audio-timeline|cutscene-audio|arthub-audio-timeline)\.json$/i.test(rel);
    });
    return { models: models, detectedEngine: detectedEngine, fileCount: rels.length, visualConfigs: visualConfigs, truncated: false };
  }

  function applyNameOverrides(models, overrides) {
    if (!overrides) return models;
    return models.map(function (model) {
      if (overrides[model.id]) model.name = overrides[model.id];
      return model;
    });
  }

  /* ---------------- HTTP 响应工具 ---------------- */

  function jsonResponse(data, status) {
    return new Response(JSON.stringify(data), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  function textResponse(text, status, contentType) {
    return new Response(String(text == null ? '' : text), {
      status: status || 200,
      headers: { 'Content-Type': contentType || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  function jsonError(status, message) {
    return jsonResponse({ ok: false, error: String(message == null ? '' : message) }, status);
  }

  function decodePart(value) {
    try { return decodeURIComponent(value); } catch (e) { return String(value || ''); }
  }

  function headerValue(headers, name) {
    if (!headers) return '';
    var lower = String(name).toLowerCase();
    try {
      if (typeof headers.get === 'function') return String(headers.get(lower) || '');
      var keys = Object.keys(headers);
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === lower) return String(headers[keys[i]] || '');
      }
    } catch (e) { /* noop */ }
    return '';
  }

  function readBodyText(init) {
    var body = init && init.body;
    if (body == null) return Promise.resolve('');
    if (typeof body === 'string') return Promise.resolve(body);
    if (typeof body.text === 'function') return body.text().catch(function () { return ''; });
    if (body instanceof ArrayBuffer) {
      try { return Promise.resolve(new TextDecoder().decode(new Uint8Array(body))); } catch (e) { return Promise.resolve(''); }
    }
    return Promise.resolve(String(body));
  }

  function readBodyBytes(init) {
    var body = init && init.body;
    if (body == null) return Promise.resolve(new Uint8Array(0));
    if (body instanceof Uint8Array) return Promise.resolve(body);
    if (body instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(body));
    if (typeof body.arrayBuffer === 'function') {
      return body.arrayBuffer().then(function (buf) { return new Uint8Array(buf); }).catch(function () { return new Uint8Array(0); });
    }
    if (typeof body.getReader === 'function') {
      return new Response(body).arrayBuffer().then(function (buf) { return new Uint8Array(buf); }).catch(function () { return new Uint8Array(0); });
    }
    return Promise.resolve(new Uint8Array(0));
  }

  function parseRange(rangeHeader, total) {
    var match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader || '').trim());
    if (!match) return null;
    var start;
    var end;
    if (match[1] === '' && match[2] !== '') {
      // bytes=-N：最后 N 字节
      var suffix = parseInt(match[2], 10);
      if (!isFinite(suffix) || suffix <= 0) return null;
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = parseInt(match[1], 10);
      end = match[2] === '' ? total - 1 : parseInt(match[2], 10);
    }
    if (!isFinite(start) || start < 0) start = 0;
    if (!isFinite(end) || end >= total) end = total - 1;
    if (start > end || start >= total) return { invalid: true };
    return { start: start, end: end };
  }

  /* ---------------- 进度 UI（导入时顶部提示） ---------------- */

  var progressEl = null;
  var progressTimer = 0;

  function ensureProgressEl() {
    try {
      if (progressEl && progressEl.parentNode) return progressEl;
      if (!document || !document.createElement) return null;
      progressEl = document.createElement('div');
      progressEl.id = 'arthub-import-progress';
      progressEl.style.cssText = 'position:fixed;left:50%;top:calc(18px + env(safe-area-inset-top,0px));transform:translateX(-50%);'
        + 'z-index:2147483647;min-width:220px;max-width:88vw;padding:12px 18px;border-radius:12px;'
        + 'background:rgba(20,20,20,.94);color:#fff;font:13px/1.6 system-ui,sans-serif;'
        + 'box-shadow:0 8px 28px rgba(0,0,0,.4);pointer-events:none;text-align:center;display:none;';
      var bar = document.createElement('div');
      bar.className = 'arthub-import-bar';
      bar.style.cssText = 'height:3px;border-radius:2px;background:linear-gradient(90deg,#d17b49,#e8a06f);'
        + 'margin-top:8px;width:0%;transition:width .2s ease;';
      progressEl.appendChild(bar);
      var label = document.createElement('div');
      label.className = 'arthub-import-label';
      progressEl.appendChild(label);
      (document.body || document.documentElement).appendChild(progressEl);
      return progressEl;
    } catch (e) {
      return null;
    }
  }

  function showProgress(text, ratio, isError) {
    try {
      var node = ensureProgressEl();
      if (node) {
        node.style.display = 'block';
        node.style.background = isError ? 'rgba(120,32,32,.95)' : 'rgba(20,20,20,.94)';
        var label = node.querySelector('.arthub-import-label');
        if (label) label.textContent = text || '';
        var bar = node.querySelector('.arthub-import-bar');
        if (bar) bar.style.width = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100))) + '%';
      }
      if (!isError) {
        try { window.dispatchEvent(new CustomEvent('arthub:import-progress', { detail: { text: text, ratio: ratio || 0 } })); } catch (e) { /* noop */ }
      }
    } catch (e) { /* noop */ }
  }

  function hideProgress(delay, isError) {
    try {
      if (progressTimer) { clearTimeout(progressTimer); progressTimer = 0; }
      var node = progressEl;
      if (!node) return;
      progressTimer = setTimeout(function () {
        try { node.style.display = 'none'; } catch (e) { /* noop */ }
      }, delay == null ? (isError ? 6000 : 400) : delay);
    } catch (e) { /* noop */ }
  }

  /* ---------------- 导入：读取 File / 分块写入私有目录 ---------------- */

  function fileToArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error('文件为空')); return; }
      try {
        if (typeof file.arrayBuffer === 'function') {
          file.arrayBuffer().then(resolve, reject);
          return;
        }
        if (typeof FileReader === 'function') {
          var reader = new FileReader();
          reader.onload = function () { resolve(reader.result); };
          reader.onerror = function () { reject(reader.error || new Error('读取文件失败')); };
          reader.readAsArrayBuffer(file);
          return;
        }
      } catch (e) {
        reject(e);
        return;
      }
      reject(new Error('当前环境无法读取文件内容'));
    });
  }

  function writeBytesChunked(targetPath, bytes, onProgress) {
    var total = bytes.length;
    var chunks = total === 0 ? 1 : Math.ceil(total / CHUNK_BYTES);
    var seq = Promise.resolve();
    for (var c = 0; c < chunks; c++) {
      (function (indexChunk) {
        var start = indexChunk * CHUNK_BYTES;
        var end = Math.min(total, start + CHUNK_BYTES);
        var slice = total === 0 ? new Uint8Array(0) : bytes.subarray(start, end);
        var b64 = bytesToBase64(slice);
        seq = seq.then(function () {
          return fsWrite(targetPath, b64, indexChunk > 0).then(function () {
            if (onProgress) onProgress(end - start);
          });
        });
      })(c);
    }
    return seq;
  }

  function resolvePick(path) {
    var shell = window.__arthubMobileShell;
    if (shell && typeof shell.resolvePickedFolder === 'function') {
      return shell.resolvePickedFolder(path);
    }
    return null;
  }

  function clearPick(path) {
    var shell = window.__arthubMobileShell;
    if (shell && typeof shell.clearPick === 'function') {
      try { shell.clearPick(path); } catch (e) { /* noop */ }
    }
  }

  function mergeMeta(pack, payload) {
    if (payload.name != null) pack.name = String(payload.name).slice(0, 64) || pack.name;
    if (payload.engine != null) pack.engine = String(payload.engine) || 'auto';
    if (payload.icon != null) pack.icon = String(payload.icon || '');
    if (payload.accent != null) pack.accent = String(payload.accent || '');
    if (payload.customIcon != null) pack.customIcon = String(payload.customIcon || '');
  }

  function importPack(payload) {
    var path = String((payload && payload.path) || '').trim();
    var pick = resolvePick(path);
    if (!pick) {
      return Promise.resolve(jsonError(400, '手机端请点「选择文件夹…」重新选择一个本地文件夹'));
    }

    // 两种来源：
    //   a) 原生 SAF 导入（pick.rootRel 指向原生已复制到 imports/<token> 的目录）—— 不需要再复制
    //   b) 浏览器/旧环境 <input webkitdirectory> 的 File 列表 —— 需要 JS 复制到私有目录
    var nativePick = !!(pick && pick.rootRel && Array.isArray(pick.files));
    var folderName = String(pick.name || basename(path) || '资源库');
    var entries = [];
    if (nativePick) {
      entries = pick.files.map(function (item) {
        return { rel: sanitizeRel(item && item.rel), size: Number((item && item.size) || 0) };
      }).filter(function (item) { return !!item.rel; });
    } else if (Array.isArray(pick.entries)) {
      entries = pick.entries.filter(function (item) { return item && item.file; }).map(function (item) {
        return { rel: sanitizeRel(item.rel), size: Number(item.size || (item.file && item.file.size) || 0), file: item.file };
      }).filter(function (item) { return !!item.rel; });
    }
    if (!entries.length) return Promise.resolve(jsonError(400, '这个文件夹里没有可导入的文件'));

    // 去重签名：文件相对路径 + 大小；同一批文件重复添加时更新元数据而不是复制两份
    var signature = hash12(entries.map(function (item) {
      return item.rel + ':' + item.size;
    }).join('\n'));
    var existing = null;
    for (var i = 0; i < index.packs.length; i++) {
      if (index.packs[i].signature === signature) { existing = index.packs[i]; break; }
    }
    if (existing) {
      mergeMeta(existing, payload);
      saveIndex();
      clearPick(path);
      if (nativePick && pick.rootRel) fsRmdir(pick.rootRel); // 清理重复导入的原生暂存副本
      return Promise.resolve(jsonResponse({ ok: true, pack: packSummary(existing), deduped: true }));
    }

    var catalog = buildCatalogFromEntries(entries);
    var packId = 'm' + hash12(folderName + '|' + signature + '|' + Date.now());
    var totalBytes = entries.reduce(function (sum, item) { return sum + Number(item.size || 0); }, 0);

    function storePack(pack) {
      index.packs.push(pack);
      if (!saveIndex()) {
        index.packs.pop();
        return Promise.all([
          pack.rootRel ? fsRmdir(pack.rootRel) : Promise.resolve(),
          fsRmdir(PACKS_DIR + '/' + packId)
        ]).then(function () {
          return jsonError(500, '本地索引保存失败（localStorage 空间不足），已回滚导入');
        });
      }
      clearPick(path);
      showProgress('导入完成：' + pack.models.length + ' 套模型 · ' + pack.fileCount + ' 个文件', 1);
      hideProgress(800);
      try { window.dispatchEvent(new CustomEvent('arthub:import-done', { detail: packSummary(pack) })); } catch (e) { /* noop */ }
      return jsonResponse({ ok: true, pack: packSummary(pack) });
    }

    // ---- a) 原生 SAF 导入：文件已经在私有目录，直接建索引 ----
    if (nativePick) {
      showProgress('正在建立资源库「' + folderName + '」…', 0.9);
      var nativePack = {
        id: packId,
        signature: signature,
        name: String((payload && payload.name) || folderName).slice(0, 64) || folderName,
        engine: String((payload && payload.engine) || 'auto'),
        icon: String((payload && payload.icon) || ''),
        accent: String((payload && payload.accent) || ''),
        customIcon: String((payload && payload.customIcon) || ''),
        folderPath: path,
        source: 'user',
        detectedEngine: catalog.detectedEngine,
        modelCount: catalog.models.length,
        fileCount: catalog.fileCount,
        scannedAt: nowISO(),
        createdAt: Date.now(),
        bytes: totalBytes,
        models: catalog.models,
        visualConfigs: catalog.visualConfigs,
        nameOverrides: {},
        truncated: !!(catalog.truncated || pick.truncated),
        rootRel: pick.rootRel
      };
      return Promise.resolve(storePack(nativePack)).catch(function (error) {
        warn('原生导入索引失败', error);
        hideProgress(3000, true);
        return fsRmdir(pick.rootRel).then(function () {
          return jsonError(500, '导入失败：' + ((error && error.message) || error));
        });
      });
    }

    // ---- b) File 列表导入：分块复制到私有目录 ----
    var doneBytes = 0;
    var doneFiles = 0;

    function updateProgress(fileName) {
      var ratio = totalBytes > 0 ? doneBytes / totalBytes : (doneFiles / entries.length);
      showProgress('正在导入「' + folderName + '」\n' + doneFiles + '/' + entries.length + ' 个文件 · ' + Math.round(ratio * 100) + '%', ratio);
    }

    showProgress('准备导入「' + folderName + '」…', 0);

    var chain = Promise.resolve();
    entries.forEach(function (entry, indexEntry) {
      chain = chain.then(function () {
        var target = PACKS_DIR + '/' + packId + '/' + entry.rel;
        updateProgress(entry.rel);
        return fileToArrayBuffer(entry.file).then(function (buffer) {
          var bytes = arrayBufferToBytes(buffer);
          return writeBytesChunked(target, bytes, function (written) {
            doneBytes += written;
            updateProgress(entry.rel);
          });
        }).then(function () {
          doneFiles += 1;
          updateProgress(entry.rel);
        });
      });
    });

    return chain.then(function () {
      var pack = {
        id: packId,
        signature: signature,
        name: String((payload && payload.name) || folderName).slice(0, 64) || folderName,
        engine: String((payload && payload.engine) || 'auto'),
        icon: String((payload && payload.icon) || ''),
        accent: String((payload && payload.accent) || ''),
        customIcon: String((payload && payload.customIcon) || ''),
        folderPath: path,
        source: 'user',
        detectedEngine: catalog.detectedEngine,
        modelCount: catalog.models.length,
        fileCount: catalog.fileCount,
        scannedAt: nowISO(),
        createdAt: Date.now(),
        bytes: totalBytes,
        models: catalog.models,
        visualConfigs: catalog.visualConfigs,
        nameOverrides: {},
        truncated: !!catalog.truncated,
        rootRel: ''
      };
      return storePack(pack);
    }).catch(function (error) {
      warn('导入失败', error);
      showProgress('导入失败：' + ((error && error.message) || error), 0, true);
      hideProgress(6000, true);
      return fsRmdir(PACKS_DIR + '/' + packId).then(function () {
        return jsonError(500, '导入失败：' + ((error && error.message) || error));
      });
    });
  }

  /* ---------------- catalog 响应（含缩略图 blob 地址） ---------------- */

  function catalogResponse(pack) {
    var models = (pack.models || []).map(function (model) {
      return {
        id: model.id,
        name: model.name,
        engine: model.engine || model.type || 'spine',
        type: model.type || model.engine || 'spine',
        dir: model.dir,
        entry: model.entry,
        files: (model.files || []).slice(),
        hasThumb: !!model.hasThumb,
        thumbUrl: ''
      };
    });
    try {
      lastCatalogByPack[pack.id] = {
        at: Date.now(),
        models: models.map(function (m) { return { id: m.id, name: m.name, dir: m.dir }; })
      };
    } catch (e) { /* noop */ }
    var chain = Promise.resolve();
    models.forEach(function (model) {
      chain = chain.then(function () {
        if (!model.hasThumb) {
          model.thumbUrl = '/__packs/' + encodeURIComponent(pack.id) + '/thumbs/' + encodeURIComponent(model.id) + '.webp';
          return null;
        }
        return ensureThumbBlobUrl(pack.id, model.id).then(function (url) {
          if (url) model.thumbUrl = url;
          else {
            model.hasThumb = false;
            model.thumbUrl = '/__packs/' + encodeURIComponent(pack.id) + '/thumbs/' + encodeURIComponent(model.id) + '.webp';
          }
        });
      });
    });
    return chain.then(function () {
      return jsonResponse({ ok: true, id: pack.id, models: models,
        visualConfigs: pack.truncated ? undefined : pack.visualConfigs });
    });
  }

  /* ---------------- 文件 / 缩略图读取 ---------------- */

  // 拼出 Capacitor 原生文件代理地址（https://localhost/_capacitor_file_/...）：
  // 大文件（贴图/视频）走原生流式读取，避免 base64 经 JS bridge 传输导致卡顿。
  function nativeUrlForPackFile(pack, rel) {
    return baseUriReady.then(function (base) {
      if (!base) return '';
      try {
        var root = packRoot(pack);
        var relRoot = root.indexOf(ROOT + '/') === 0 ? root.slice(ROOT.length + 1) : root;
        var relEncoded = String(rel).split('/').map(function (part) { return encodeURIComponent(part); }).join('/');
        var rootEncoded = relRoot.split('/').map(function (part) { return encodeURIComponent(part); }).join('/');
        var abs = base + '/' + rootEncoded + '/' + relEncoded;
        if (Cap && typeof Cap.convertFileSrc === 'function') return Cap.convertFileSrc(abs);
        return abs;
      } catch (e) {
        return '';
      }
    }).catch(function () { return ''; });
  }

  // 优先让 WebView 原生文件代理直接返回文件（支持 Range、无需 base64）；
  // 失败（浏览器模拟/普通环境）时回退到 Filesystem 读取 + JS Response。
  function tryNativeFileFetch(pack, rel, init) {
    if (!nativeFetch) return Promise.resolve(null);
    return nativeUrlForPackFile(pack, rel).then(function (nativeUrl) {
      if (!nativeUrl) return null;
      var options = { method: 'GET' };
      try {
        var rangeHeader = headerValue(init && init.headers, 'range');
        if (rangeHeader) options.headers = { Range: rangeHeader };
      } catch (e) { /* noop */ }
      return nativeFetch(nativeUrl, options).then(function (response) {
        if (response && (response.status === 200 || response.status === 206)) return response;
        return null;
      }).catch(function () { return null; });
    }).catch(function () { return null; });
  }

  function servePackFileBase64(pack, cleanRel, init) {
    return readPackFileBytes(pack, cleanRel).catch(function () { return null; }).then(function (bytes) {
      if (!bytes) return textResponse('not found', 404);
      var contentType = mimeFor(cleanRel);
      var rangeHeader = headerValue(init && init.headers, 'range');
      if (rangeHeader) {
        var range = parseRange(rangeHeader, bytes.length);
        if (range && !range.invalid) {
          return new Response(bytes.subarray(range.start, range.end + 1), {
            status: 206,
            headers: {
              'Content-Type': contentType,
              'Content-Length': String(range.end - range.start + 1),
              'Content-Range': 'bytes ' + range.start + '-' + range.end + '/' + bytes.length,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-cache'
            }
          });
        }
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(bytes.length),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-cache'
        }
      });
    });
  }

  function servePackFile(pack, rel, init) {
    // 注意：实测 WebView 里对 _capacitor_file_ 地址做 fetch() 可能长时间不返回，
    // 因此 JS 侧读取统一走 Filesystem base64（已验证可用）；原生文件地址仅用于
    // <audio>/<video> 元素（见 installMediaRewrite），那条链路不经过 fetch。
    var cleanRel = sanitizeRel(rel);
    if (!cleanRel) return Promise.resolve(textResponse('not found', 404));
    return servePackFileBase64(pack, cleanRel, init);
  }

  function serveThumb(packId, modelId) {
    var cleanId = String(modelId || '').replace(/\.webp$/i, '').replace(/\.png$/i, '');
    var path = THUMBS_DIR + '/' + packId + '/' + cleanId + '.webp';
    return fsReadB64(path).then(function (b64) {
      if (b64 == null) return textResponse('not found', 404);
      return new Response(base64ToBytes(b64), {
        status: 200,
        headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'no-cache' }
      });
    });
  }

  function saveThumb(pack, modelId, init) {
    return readBodyBytes(init).then(function (bytes) {
      if (!bytes.length) return jsonError(400, '缩略图为空');
      var cleanId = String(modelId || '').replace(/\.webp$/i, '').replace(/\.png$/i, '');
      var path = THUMBS_DIR + '/' + pack.id + '/' + cleanId + '.webp';
      return fsWrite(path, bytesToBase64(bytes), false).then(function () {
        var changed = false;
        (pack.models || []).forEach(function (model) {
          if (model.id === cleanId) { model.hasThumb = true; changed = true; }
        });
        revokeThumbUrl(pack.id, cleanId);
        if (changed) saveIndex();
        return jsonResponse({ ok: true });
      });
    });
  }

  /* ---------------- 重扫：从私有目录重建 catalog ---------------- */

  function walkPrivateFiles(pack) {
    var out = [];
    var truncated = false;

    function walk(relDir, depth) {
      if (truncated || depth > MAX_WALK_DEPTH) return Promise.resolve();
      var abs = packRoot(pack) + (relDir ? '/' + relDir : '');
      return fsReaddir(abs).then(function (items) {
        var chain = Promise.resolve();
        items.forEach(function (item) {
          chain = chain.then(function () {
            if (truncated) return null;
            var name = item && item.name;
            if (!name) return null;
            var rel = relDir ? relDir + '/' + name : name;
            if (item.type === 'directory') return walk(rel, depth + 1);
            out.push({ rel: rel, size: Number(item.size || 0) });
            if (out.length >= MAX_RESCAN_FILES) truncated = true;
            return null;
          });
        });
        return chain;
      });
    }

    return walk('', 0).then(function () {
      return { entries: out, truncated: truncated };
    });
  }

  /**
   * 供「桌面版 chrome.webview mountuserfolder 垫片」使用：
   * 页面刷新后（点开资源库会整页跳转）手机壳内存里登记的文件夹已丢失，
   * 这里按 folderPath 找回资源库，直接遍历私有目录给出完整文件清单，
   * 让 voice-bridge 的 autoDiscoverPackVoices 能继续扫描包内音频并自动匹配模型。
   * 结果按 pack.scannedAt 缓存：同一资源库重复打开不必每次重新遍历。
   */
  var filesByPathCache = Object.create(null);
  var lastCatalogByPack = Object.create(null); // packId -> 最近一次 catalog 模型（语音导入兜底匹配用）

  function listPackFilesByFolderPath(folderPath) {
    var path = String(folderPath || '');
    if (!path) return Promise.resolve(null);
    var pack = null;
    for (var i = 0; i < index.packs.length; i++) {
      var item = index.packs[i];
      if (item && ((item.folderPath && item.folderPath === path) || (item.path && item.path === path))) {
        pack = item;
        break;
      }
    }
    if (!pack) return Promise.resolve(null);
    var cached = filesByPathCache[path];
    if (cached && cached.scannedAt === pack.scannedAt) return Promise.resolve(cached.result);
    return walkPrivateFiles(pack).then(function (result) {
      var payload = {
        ok: true,
        files: (result.entries || []).map(function (entry) { return entry.rel; }),
        truncated: !!result.truncated
      };
      filesByPathCache[path] = { scannedAt: pack.scannedAt, result: payload };
      return payload;
    }).catch(function () { return null; });
  }

  function rescanPack(pack) {
    return walkPrivateFiles(pack).then(function (result) {
      var catalog = buildCatalogFromEntries(result.entries);
      var models = applyNameOverrides(catalog.models, pack.nameOverrides || {});
      // 保留已有缩略图标记（以实际文件为准）
      var thumbIds = Object.create(null);
      return Promise.all(models.map(function (model) {
        var path = THUMBS_DIR + '/' + pack.id + '/' + model.id + '.webp';
        return fsReadB64(path).then(function (b64) {
          model.hasThumb = b64 != null;
          if (b64 != null) thumbIds[model.id] = true;
        });
      })).then(function () {
        pack.models = models;
        pack.detectedEngine = catalog.detectedEngine;
        pack.modelCount = models.length;
        pack.fileCount = catalog.fileCount;
        pack.truncated = !!result.truncated;
        pack.scannedAt = nowISO();
        saveIndex();
        return jsonResponse({ ok: true, pack: packSummary(pack) });
      });
    });
  }

  /* ---------------- /__packs 路由 ---------------- */

  /* ---------------- 存储占用统计 / 清理（原生 ArthubFolderPicker 插件） ---------------- */

  function nativeFolderPickerPlugin() {
    try {
      return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ArthubFolderPicker) || null;
    } catch (e) {
      return null;
    }
  }

  function storageKeepPaths() {
    var keep = [];
    (index.packs || []).forEach(function (pack) {
      if (!pack) return;
      if (pack.rootRel) keep.push(String(pack.rootRel));
      else keep.push(PACKS_DIR + '/' + pack.id);
    });
    return keep;
  }

  function storageNativeRequest(methodName) {
    var plugin = nativeFolderPickerPlugin();
    if (!plugin || typeof plugin[methodName] !== 'function') {
      return Promise.resolve(jsonError(501, '存储统计/清理仅手机原生端可用'));
    }
    try {
      return Promise.resolve(plugin[methodName]({ keep: storageKeepPaths() }))
        .then(function (ret) {
          return jsonResponse(ret || { ok: true });
        })
        .catch(function (err) {
          warn('存储操作失败', err);
          return jsonError(500, (err && err.message) || '存储操作失败');
        });
    } catch (e) {
      return Promise.resolve(jsonError(500, (e && e.message) || '存储操作失败'));
    }
  }

  function handlePacksFetch(url, init) {
    var pathname = url.pathname;
    var method = String((init && init.method) || 'GET').toUpperCase();

    // 1) 列表
    if (pathname === '/__packs' || pathname === '/__packs/') {
      if (method !== 'GET') return Promise.resolve(textResponse('not found', 404));
      return Promise.resolve(jsonResponse({ ok: true, packs: listSummaries() }));
    }

    // 1.5) 存储占用统计 / 清理（原生端和网页模拟端都走这里；原生插件缺失时返回 501）
    if (pathname === '/__packs/storage/stats' && method === 'GET') {
      return storageNativeRequest('storageStats');
    }
    if (pathname === '/__packs/storage/cleanup' && method === 'POST') {
      return storageNativeRequest('cleanupImports');
    }

    // 2) add
    if (pathname === '/__packs/add' && method === 'POST') {
      return readBodyText(init).then(function (text) {
        var payload = {};
        try { payload = JSON.parse(text || '{}') || {}; } catch (e) { payload = {}; }
        if (!payload.path) return jsonError(400, 'path required');
        return importPack(payload);
      });
    }

    // 3) update
    if (pathname === '/__packs/update' && method === 'POST') {
      return readBodyText(init).then(function (text) {
        var payload = {};
        try { payload = JSON.parse(text || '{}') || {}; } catch (e) { payload = {}; }
        var pack = findPack(payload.id);
        if (!pack) return jsonError(404, '资源库不存在');
        mergeMeta(pack, payload);
        saveIndex();
        return jsonResponse({ ok: true, pack: packSummary(pack) });
      });
    }

    // 4) remove
    if (pathname === '/__packs/remove' && method === 'POST') {
      return readBodyText(init).then(function (text) {
        var payload = {};
        try { payload = JSON.parse(text || '{}') || {}; } catch (e) { payload = {}; }
        var pack = findPack(payload.id);
        if (!pack) return jsonResponse({ ok: true });
        index.packs = index.packs.filter(function (item) { return item.id !== pack.id; });
        revokePackThumbUrls(pack.id);
        cacheDropPrefix(packRoot(pack) + '/');
        saveIndex();
        return Promise.all([
          fsRmdir(packRoot(pack)),
          fsRmdir(PACKS_DIR + '/' + pack.id),
          fsRmdir(THUMBS_DIR + '/' + pack.id)
        ]).then(function () { return jsonResponse({ ok: true }); });
      });
    }

    // 5) rescan
    if (pathname === '/__packs/rescan' && method === 'POST') {
      return readBodyText(init).then(function (text) {
        var payload = {};
        try { payload = JSON.parse(text || '{}') || {}; } catch (e) { payload = {}; }
        var pack = findPack(payload.id || payload.packId);
        if (!pack) return jsonError(404, '资源库不存在');
        return rescanPack(pack);
      });
    }

    // 6) rename-model
    if (pathname === '/__packs/rename-model' && method === 'POST') {
      return readBodyText(init).then(function (text) {
        var payload = {};
        try { payload = JSON.parse(text || '{}') || {}; } catch (e) { payload = {}; }
        var pack = findPack(payload.packId);
        if (!pack) return jsonError(404, '资源库不存在');
        var name = String(payload.name == null ? '' : payload.name).slice(0, 64);
        var changed = false;
        (pack.models || []).forEach(function (model) {
          if (model.id === payload.modelId) { model.name = name; changed = true; }
        });
        if (!changed) return jsonError(404, '模型不存在');
        pack.nameOverrides = pack.nameOverrides || {};
        pack.nameOverrides[payload.modelId] = name;
        saveIndex();
        return jsonResponse({ ok: true });
      });
    }

    // 7) catalog
    var match = pathname.match(/^\/__packs\/([^/]+)\/catalog\/?$/);
    if (match && method === 'GET') {
      var catalogPack = findPack(decodePart(match[1]));
      if (!catalogPack) {
        warn('catalog 404: packId=' + decodePart(match[1]) + ' index=[' + index.packs.map(function (p) { return p.id; }).join(',') + '] href=' + location.href);
        return Promise.resolve(jsonError(404, 'pack not found'));
      }
      return catalogResponse(catalogPack);
    }

    // 8) 文件
    match = pathname.match(/^\/__packs\/([^/]+)\/files\/(.+)$/);
    if (match) {
      if (method !== 'GET') return Promise.resolve(textResponse('not found', 404)); // 与桌面版一致：HEAD 405
      var filePack = findPack(decodePart(match[1]));
      if (!filePack) return Promise.resolve(textResponse('not found', 404));
      return servePackFile(filePack, decodePart(match[2]), init);
    }

    // 9) 缩略图
    match = pathname.match(/^\/__packs\/([^/]+)\/thumbs\/(.+)$/);
    if (match) {
      var thumbPack = findPack(decodePart(match[1]));
      if (!thumbPack) return Promise.resolve(textResponse('not found', 404));
      var modelId = decodePart(match[2]);
      if (method === 'GET' || method === 'HEAD') return serveThumb(thumbPack.id, modelId);
      if (method === 'POST') return saveThumb(thumbPack, modelId, init);
      return Promise.resolve(textResponse('not found', 404));
    }

    // 10) 语音接口：1.0 桌面版未实现，保持 404（前端静默兼容）
    if (/^\/__packs\/[^/]+\/voices\//.test(pathname)) {
      return Promise.resolve(textResponse('not found', 404));
    }

    return Promise.resolve(textResponse('not found', 404));
  }

  /* ---------------- fetch 拦截 ---------------- */

  function urlFromInput(input) {
    try {
      if (typeof input === 'string') return new URL(input, window.location.href);
      if (typeof URL !== 'undefined' && input instanceof URL) return input;
      if (input && typeof input.url === 'string') return new URL(input.url, window.location.href);
    } catch (e) { /* noop */ }
    return null;
  }

  var nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;

  function installFetchInterceptor() {
    if (!nativeFetch) { warn('window.fetch 不存在，跳过拦截'); return; }
    window.fetch = function (input, init) {
      var url = urlFromInput(input);
      if (!url) return nativeFetch(input, init);
      var sameOrigin = false;
      try { sameOrigin = url.origin === window.location.origin; } catch (e) { sameOrigin = false; }
      if (!sameOrigin || url.pathname.indexOf('/__packs') !== 0) return nativeFetch(input, init);
      // Request 对象交给原生，避免吞掉 body 流
      if (typeof Request !== 'undefined' && input instanceof Request) return nativeFetch(input, init);
      try {
        return handlePacksFetch(url, init || {}).catch(function (error) {
          warn('处理 /__packs 请求失败', error);
          return jsonError(500, (error && error.message) || String(error));
        });
      } catch (error) {
        warn('处理 /__packs 请求异常', error);
        return Promise.resolve(jsonError(500, (error && error.message) || String(error)));
      }
    };
  }

  /* ---------------- 媒体元素 URL 改写（Range/流式播放） ---------------- */

  function parsePacksFileUrl(value) {
    try {
      if (typeof value !== 'string' || value.indexOf('/__packs/') < 0) return null;
      var url = new URL(value, window.location.href);
      if (url.origin !== window.location.origin) return null;
      var match = /^\/__packs\/([^/]+)\/files\/(.+)$/.exec(url.pathname);
      if (!match) return null;
      return { packId: decodePart(match[1]), rel: match[2].split('/').map(decodePart).join('/') };
    } catch (e) {
      return null;
    }
  }

  function nativeFileUrlFor(parsed) {
    var pack = findPack(parsed && parsed.packId);
    if (!pack) return Promise.resolve('');
    return nativeUrlForPackFile(pack, parsed.rel);
  }

  function patchSrcProperty(proto) {
    if (!proto) return;
    var desc;
    try { desc = Object.getOwnPropertyDescriptor(proto, 'src'); } catch (e) { desc = null; }
    if (!desc || typeof desc.set !== 'function' || desc.set.__arthubPatched) return;
    var newSetter = function (value) {
      var parsed = parsePacksFileUrl(value);
      if (!parsed) {
        try { desc.set.call(this, value); } catch (e) { /* noop */ }
        return;
      }
      var self = this;
      nativeFileUrlFor(parsed).then(function (native) {
        try { desc.set.call(self, native || value); } catch (e) { /* noop */ }
      }).catch(function () {
        try { desc.set.call(self, value); } catch (e) { /* noop */ }
      });
    };
    newSetter.__arthubPatched = true;
    try {
      Object.defineProperty(proto, 'src', { configurable: true, enumerable: desc.enumerable, get: desc.get, set: newSetter });
    } catch (e) {
      warn('改写媒体 src 失败', e);
    }
  }

  function installMediaRewrite() {
    try {
      patchSrcProperty(window.HTMLMediaElement && window.HTMLMediaElement.prototype);
      patchSrcProperty(window.HTMLSourceElement && window.HTMLSourceElement.prototype);
    } catch (e) { warn('媒体 src 改写初始化失败', e); }

    // 兼容 el.setAttribute('src', '/__packs/...') 的写法
    try {
      var proto = window.Element && window.Element.prototype;
      var originalSetAttribute = proto && proto.setAttribute;
      if (originalSetAttribute && !originalSetAttribute.__arthubPatched) {
        var patched = function (name, value) {
          try {
            var attr = String(name || '').toLowerCase();
            var isMedia = (window.HTMLMediaElement && this instanceof window.HTMLMediaElement)
              || (window.HTMLSourceElement && this instanceof window.HTMLSourceElement);
            if (isMedia && (attr === 'src' || attr === 'poster')) {
              var parsed = parsePacksFileUrl(value);
              if (parsed) {
                var self = this;
                nativeFileUrlFor(parsed).then(function (native) {
                  try { originalSetAttribute.call(self, name, native || value); } catch (e) { /* noop */ }
                }).catch(function () {
                  try { originalSetAttribute.call(self, name, value); } catch (e) { /* noop */ }
                });
                return;
              }
            }
          } catch (e) { /* noop */ }
          return originalSetAttribute.apply(this, arguments);
        };
        patched.__arthubPatched = true;
        proto.setAttribute = patched;
      }
    } catch (e) { warn('改写 setAttribute 失败', e); }
  }

  /* ---------------- 初始化 ---------------- */

  try { installFetchInterceptor(); } catch (e) { warn('安装 fetch 拦截失败', e); }
  /* ---------------- 语音文件输入兜底（Android WebView FileList 兼容 + 单模型自动匹配） ---------------- */

  function voiceAliasPrefixForModel(model) {
    if (!model) return '';
    var text = String((model.name || '') + ' ' + (model.dir || '') + ' ' + (model.id || ''));
    var six = text.match(/(\d{6})/);
    if (six) return six[1];
    var ascii = (String(model.name || model.dir || '').match(/[a-z0-9_]{3,}/i) || [])[0];
    return ascii ? String(ascii).replace(/[^a-z0-9_]/gi, '') : '';
  }

  /**
   * 手机端「一键导入语音 / 单角色语音」的文件输入有两个坑：
   * 1) Android WebView 里 input.value='' 会同步清空 files（FileList 是 live 的），
   *    而应用处理器是“先取 files 再清空 value”，于是它拿到空列表直接 return，什么都不发生；
   * 2) 资源库只有一个模型时，用户选来的音频文件名往往没有角色名/编号，桌面规则匹配不到。
   * 这里在捕获阶段给输入框打一个 File 列表快照 getter，并在单模型资源库里给文件名补上
   * 模型编号前缀，让应用原有处理器（smartAutoBindVoices）能正常识别并绑定。
   */
  function installVoiceInputSnapshot() {
    if (typeof document === 'undefined' || !document.addEventListener) return;
    var VOICE_INPUT_IDS = {
      batchVoiceFileInput: 1,
      batchVoiceFolderInput: 1,
      voiceDlgFileInput: 1,
      voiceDlgFolderInput: 1
    };
    document.addEventListener('change', function (event) {
      var input = event.target;
      if (!input || !VOICE_INPUT_IDS[input.id]) return;
      var real = null;
      try { real = input.files; } catch (e) { real = null; }
      if (!real || !real.length) return;
      var snapshot = Array.prototype.slice.call(real);
      try {
        var params = new URLSearchParams(location.search);
        var packId = params.get('pack') || '';
        var cached = lastCatalogByPack[packId];
        if (cached && cached.models && cached.models.length === 1) {
          var prefix = voiceAliasPrefixForModel(cached.models[0]);
          if (prefix) {
            snapshot = snapshot.map(function (file) {
              try {
                var rel = file.webkitRelativePath || file.relativePath || file.name || String(file.name || '');
                var newName = prefix + '_' + String(file.name || 'audio');
                var renamed = new File([file], newName, { type: file.type || '', lastModified: file.lastModified });
                try { Object.defineProperty(renamed, 'relativePath', { value: rel ? prefix + '_' + rel : newName, configurable: true }); } catch (e1) { /* noop */ }
                try { Object.defineProperty(renamed, 'webkitRelativePath', { value: rel ? prefix + '_' + rel : newName, configurable: true }); } catch (e2) { /* noop */ }
                return renamed;
              } catch (e3) { return file; }
            });
          }
        }
      } catch (e) { /* noop */ }
      try {
        Object.defineProperty(input, 'files', { configurable: true, get: function () { return snapshot; } });
        setTimeout(function () {
          try { delete input.files; } catch (e) { /* noop */ }
        }, 15000);
      } catch (e) { /* noop */ }
    }, true);
  }

  try { installMediaRewrite(); } catch (e) { warn('安装媒体改写失败', e); }
  try { installVoiceInputSnapshot(); } catch (e) { warn('安装语音输入兜底失败', e); }

  window.__arthubMobilePacks = {
    DIR: DIR,
    ROOT: ROOT,
    PACKS_DIR: PACKS_DIR,
    THUMBS_DIR: THUMBS_DIR,
    INDEX_KEY: INDEX_KEY,
    listPacks: listSummaries,
    // Android keeps the ZIP name as an enclosing folder. Use the existing
    // catalog to find the manifest without changing any saved paths or ids.
    singleModelDir: function (id) {
      var pack = findPack(id);
      return pack && pack.models && pack.models.length === 1 ? pack.models[0].dir || '' : '';
    },
    /** 按 folderPath 列出一个资源库的全部文件（供 mountuserfolder 垫片跨页面刷新使用） */
    listFilesForPath: listPackFilesByFolderPath,
    getPack: function (id) {
      var pack = findPack(id);
      return pack ? packSummary(pack) : null;
    },
    /** 测试/调试入口：直接处理一个 /__packs 请求（不经过 fetch） */
    handlePacksRequest: handlePacksFetch,
    /** 测试/调试入口：从相对路径列表构建 catalog */
    buildCatalog: buildCatalogFromEntries,
    __test: {
      hash12: hash12,
      sanitizeRel: sanitizeRel,
      mimeFor: mimeFor,
      parseRange: parseRange,
      bytesToBase64: bytesToBase64,
      base64ToBytes: base64ToBytes,
      buildCatalogFromEntries: buildCatalogFromEntries,
      handlePacksFetch: handlePacksFetch,
      reloadIndex: function () { index = loadIndex(); return listSummaries(); }
    }
  };

  try {
    console.info('[arthub-packs] 虚拟 /__packs 服务已启用：' + index.packs.length + ' 个本地资源库');
  } catch (e) { /* noop */ }
})();
