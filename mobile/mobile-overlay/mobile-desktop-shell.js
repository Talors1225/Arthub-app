/* ArtHub 手机版 · 桌面壳垫片（mobile-desktop-shell.js）
 *
 * 目的：让 server/offline-ui.js 的 `isDesktop = !!(window.chrome && window.chrome.webview)`
 *       在 Capacitor 原生环境里为真，从而渲染与电脑版 ArtHub.exe 一致的
 *       「我的资源库 + 添加本地资源库」界面。
 *
 * 职责：
 *   1. 在页面任何其它脚本之前（同步脚本、注入在 <head> 最前面）定义
 *      window.chrome.webview 垫片：postMessage / addEventListener / removeEventListener。
 *   2. 窗口类命令（close / drag / maximize / minimize / setDisplayMode / setWindowSize /
 *      setAlwaysOnTop / getState）在手机上安全空操作，并回一条合理状态，绝不抛错。
 *   3. pickFolder 命令：改为手机端真正的文件夹选择，回传前端期望的 { reqId, ok, path }：
 *        a) 若 WebView 暴露真实的 File System Access API（showDirectoryPicker），直接用它
 *           读取目录句柄 + 递归 File 列表（不伪造该 API，只是把真实实现留给自己用）；
 *        b) 否则回退到 <input type="file" webkitdirectory>。
 *      选中的 File 列表登记到本窗口，供 mobile-packs-service.js 导入。
 *      注意：桌面 offline-ui.js 在 showDirectoryPicker 存在时会走「Windows 驱动器反推绝对路径」
 *      的桌面逻辑，在手机上必然失败并弹“请粘贴完整路径”，所以本垫片把 window.showDirectoryPicker
 *      从页面全局隐藏，引导流程走壳原生 pickFolder（隐藏不是伪造：没有提供任何假实现）。
 *   4. mountuserfolder 命令：把已登记的虚拟文件夹映射成 { reqId, ok, host, files[] }。
 *
 * 约束：仅在 Capacitor 原生环境生效；幂等；全部 try/catch 包裹；不改动任何 www 源文件。
 */
(function () {
  'use strict';
  if (window.__arthubDesktopShell) return;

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
  if (!isNative) return; // 普通浏览器保持原样，不做任何垫片

  // 真 WebView2 环境（电脑版）不需要垫片，直接让位
  try {
    if (window.chrome && window.chrome.webview) {
      window.__arthubDesktopShell = 'native-webview';
      return;
    }
  } catch (e) { /* ignore */ }

  window.__arthubDesktopShell = true;

  var listeners = [];                 // chrome.webview 'message' 监听器
  var pickRegistry = Object.create(null); // 虚拟路径 -> { name, at, entries:[{rel,file,size}] }
  var nativeImports = Object.create(null); // 虚拟路径 -> { name, token, rootRel, files:[{rel,size}] }（原生 SAF 导入）
  var lastPickPath = '';
  var pendingPickReqIds = [];         // 等待同一次文件夹选择的 reqId 列表
  var pickInput = null;
  var picking = false;
  var WINDOW_STATE = {
    maximized: false,
    displayMode: 'windowed-borderless',
    alwaysOnTop: false,
    lan: false,
    port: 3212
  };
  var MAX_PICK_FILES = 20000;
  var MAX_PICK_DEPTH = 12;

  function warn() {
    try { console.warn.apply(console, ['[arthub-desktop-shell]'].concat([].slice.call(arguments))); } catch (e) { /* noop */ }
  }

  // 访问原生 Capacitor 插件：优先用自动生成的 JS 代理，缺失时退回 nativePromise 直调
  function nativePlugin(name) {
    try {
      if (Cap.Plugins && Cap.Plugins[name]) return Cap.Plugins[name];
      if (typeof Cap.nativePromise === 'function' && typeof Proxy !== 'undefined') {
        return new Proxy({}, {
          get: function (target, method) {
            if (typeof method !== 'string') return undefined;
            return function (options) {
              return Cap.nativePromise(name, method, options || {});
            };
          }
        });
      }
    } catch (e) {
      warn('获取原生插件失败', name, e);
    }
    return null;
  }
  window.__arthubNativePlugin = nativePlugin;
  // 安卓原生「选择文件夹」插件（在 MainActivity 注册，见 ArthubFolderPickerPlugin.java）
  var folderPicker = nativePlugin('ArthubFolderPicker');

  // 真实的 showDirectoryPicker（如果 WebView 提供）：留给自己用，然后从页面全局隐藏。
  var nativeDirectoryPicker = null;
  try {
    if (typeof window.showDirectoryPicker === 'function') {
      nativeDirectoryPicker = window.showDirectoryPicker.bind(window);
      try { delete window.showDirectoryPicker; } catch (e) { /* noop */ }
      if (typeof window.showDirectoryPicker === 'function') {
        try {
          Object.defineProperty(window, 'showDirectoryPicker', {
            value: undefined, configurable: true, writable: true
          });
        } catch (e) { /* noop */ }
      }
    }
  } catch (e) {
    warn('隐藏 showDirectoryPicker 失败', e);
  }

  /* ---------- 消息回流：模拟 WebView2 的 addEventListener('message') ---------- */

  function emit(data) {
    var ev = { data: data };
    listeners.slice().forEach(function (fn) {
      try { fn(ev); } catch (e) { warn('listener error', e); }
    });
  }

  function reply(payload, reqId, raw) {
    if (!payload || typeof payload !== 'object') return;
    if (reqId && payload.reqId == null) payload.reqId = reqId;
    // WebView2 的 ev.data 可能是字符串也可能是对象；这里直接给对象，前端两种都能处理
    emit(payload);
  }

  /* ---------- 命令分发 ---------- */

  function handleCommand(obj, raw) {
    if (!obj || typeof obj !== 'object' || !obj.cmd) {
      warn('收到无 cmd 的消息，已忽略', raw);
      return;
    }
    var cmd = String(obj.cmd);
    var reqId = obj.reqId ? String(obj.reqId) : '';

    try {
      switch (cmd) {
        case 'getState':
          reply({
            reqId: reqId,
            ok: true,
            maximized: WINDOW_STATE.maximized,
            displayMode: WINDOW_STATE.displayMode,
            alwaysOnTop: WINDOW_STATE.alwaysOnTop,
            lan: WINDOW_STATE.lan,
            port: WINDOW_STATE.port
          }, reqId);
          return;
        case 'close':
        case 'quit':
        case 'exit':
          // 手机端无法真正“退出窗口”，保留页面；前端失败后也会回退 window.close()
          try { window.close(); } catch (e) { /* noop */ }
          return;
        case 'minimize':
        case 'maximize':
        case 'restore':
        case 'drag':
          // 窗口类操作：手机上没有可拖动的宿主窗口，安全空操作
          return;
        case 'setDisplayMode':
          if (typeof obj.mode === 'string') WINDOW_STATE.displayMode = obj.mode;
          reply({ reqId: reqId, ok: true, displayMode: WINDOW_STATE.displayMode }, reqId);
          return;
        case 'setWindowSize':
          reply({ reqId: reqId, ok: true }, reqId);
          return;
        case 'setAlwaysOnTop':
          WINDOW_STATE.alwaysOnTop = !!obj.value;
          reply({ reqId: reqId, ok: true, alwaysOnTop: WINDOW_STATE.alwaysOnTop }, reqId);
          return;
        case 'pickFolder':
          pickFolder(reqId);
          return;
        case 'pickZip':
          pickZip(reqId);
          return;
        case 'mountuserfolder':
          mountUserFolder(obj, reqId);
          return;
        default:
          warn('未实现的原生命令:', cmd);
          if (reqId) reply({ reqId: reqId, ok: false, error: '手机端未实现命令：' + cmd }, reqId);
      }
    } catch (e) {
      warn('处理命令失败:', cmd, e);
      if (reqId) reply({ reqId: reqId, ok: false, error: '手机端处理失败：' + ((e && e.message) || e) }, reqId);
    }
  }

  var webviewShim = {
    postMessage: function (message) {
      var obj = null;
      try {
        obj = typeof message === 'string' ? JSON.parse(message) : message;
      } catch (e) {
        warn('postMessage 不是合法 JSON，已忽略', message);
        return;
      }
      handleCommand(obj, message);
    },
    addEventListener: function (type, fn) {
      if (type !== 'message' || typeof fn !== 'function') return;
      if (listeners.indexOf(fn) === -1) listeners.push(fn);
    },
    removeEventListener: function (type, fn) {
      if (type !== 'message') return;
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    }
  };

  try {
    window.chrome = window.chrome || {};
    window.chrome.webview = webviewShim;
  } catch (e) {
    warn('无法定义 window.chrome.webview', e);
    return;
  }

  /* ---------- 轻量提示条 ---------- */

  function showHint(text) {
    try {
      var id = 'arthub-shell-hint';
      var node = document.getElementById(id);
      if (!node) {
        node = document.createElement('div');
        node.id = id;
        node.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;'
          + 'max-width:86vw;padding:10px 16px;border-radius:10px;background:rgba(20,20,20,.92);color:#fff;'
          + 'font:13px/1.5 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);pointer-events:none;';
        (document.body || document.documentElement).appendChild(node);
      }
      node.textContent = text || '';
      node.hidden = !text;
      if (node.__hideTimer) { clearTimeout(node.__hideTimer); node.__hideTimer = 0; }
      if (text) {
        node.__hideTimer = setTimeout(function () { try { node.hidden = true; } catch (e) { /* noop */ } }, 4000);
      }
    } catch (e) { /* noop */ }
  }

  /* ---------- 取文件夹：真实目录句柄（优先）或 input webkitdirectory（回退） ---------- */

  function safeFolderName(name) {
    var text = String(name || '资源库').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
    return text || '资源库';
  }

  function registerPickedFolder(entries, folderName, virtualPath) {
    var name = safeFolderName(folderName);
    var path = virtualPath || ('C:\\ArtHubMobile\\' + Date.now() + '\\' + name);
    pickRegistry[path] = {
      name: name,
      at: Date.now(),
      entries: (entries || []).map(function (entry) {
        return {
          rel: String(entry.rel || '').replace(/\\/g, '/'),
          file: entry.file,
          size: entry.size || (entry.file && entry.file.size) || 0
        };
      })
    };
    lastPickPath = path;
    return path;
  }

  function registerNativeImport(folderName, token, files, status) {
    var name = safeFolderName(folderName);
    var path = 'C:\\ArtHubMobile\\' + Date.now() + '\\' + name;
    nativeImports[path] = {
      name: name,
      at: Date.now(),
      token: token,
      rootRel: 'arthub-mobile/imports/' + token,
      truncated: !!(status && status.truncated),
      files: (files || []).map(function (item) {
        return {
          rel: String((item && item.rel) || '').replace(/\\/g, '/'),
          size: Number((item && item.size) || 0)
        };
      })
    };
    lastPickPath = path;
    return path;
  }

  // 把 <input webkitdirectory> 的 FileList 转成 { rel, file, size } 列表
  function toEntries(fileList) {
    var out = [];
    var folderName = '';
    var relativeCount = 0;
    var files = Array.prototype.slice.call(fileList || []);
    files.forEach(function (file) {
      var relPath = String((file && (file.webkitRelativePath || file.relativePath)) || '');
      var rel = relPath;
      if (relPath) {
        relativeCount += 1;
        var parts = relPath.split('/').filter(Boolean);
        if (!folderName && parts.length > 1) folderName = parts[0];
        rel = parts.slice(1).join('/') || parts[0];
      }
      if (!rel) rel = String((file && file.name) || 'file');
      out.push({ rel: rel.replace(/\\/g, '/'), file: file, size: (file && file.size) || 0 });
    });
    return { entries: out, folderName: folderName, relativeCount: relativeCount };
  }

  function replyPick(reqIds, payload) {
    reqIds.forEach(function (id) {
      var copy = {};
      Object.keys(payload).forEach(function (k) { copy[k] = payload[k]; });
      if (id) copy.reqId = id;
      emit(copy);
    });
  }

  function finishPick(payload) {
    var ids = pendingPickReqIds.slice();
    pendingPickReqIds = [];
    picking = false;
    replyPick(ids, payload);
  }

  function pickFolder(reqId) {
    if (reqId) pendingPickReqIds.push(reqId);
    if (picking) return; // 同一次选择回给所有等待的 reqId
    picking = true;
    if (folderPicker) {
      // 安卓：原生 SAF 选择文件夹（<input webkitdirectory> 在 WebView 里选不了文件夹）
      pickByNativeFolder();
    } else if (nativeDirectoryPicker) {
      pickByDirectoryHandle();
    } else {
      pickByInput();
    }
  }

  function pickZip(reqId) {
    if (reqId) pendingPickReqIds.push(reqId);
    if (picking) return;
    picking = true;
    if (folderPicker && typeof folderPicker.pickZip === 'function') {
      pickByNativeMethod('pickZip', '压缩包');
    } else {
      finishPick({ ok: false, canceled: false, error: '当前版本不支持直接选择 ZIP 压缩包' });
    }
  }

  // 原生 SAF 两段式：pickFolder / pickZip 先返回 token，后台复制/解压；这里轮询 getStatus 直到完成
  function pickByNativeFolder() {
    pickByNativeMethod('pickFolder', '文件夹');
  }

  function pickByNativeMethod(methodName, label) {
    showHint('正在打开' + label + '选择器…');
    Promise.resolve(folderPicker[methodName]({})).then(function (res) {
      if (!res || res.canceled) {
        finishPick({ ok: false, canceled: true, error: '' });
        return null;
      }
      if (res.ok === false) {
        finishPick({
          ok: false,
          canceled: false,
          error: res.error || ('打开' + label + '选择器失败')
        });
        return null;
      }
      var token = res.token;
      var name = res.name || '资源库';
      if (!token) throw new Error('系统选择器没有返回导入令牌');
      var lastCount = -1;
      function poll() {
        return Promise.resolve(folderPicker.getStatus({ token: token })).then(function (status) {
          if (!status) throw new Error('无法读取导入状态');
          if (status.ok === false) throw new Error(status.error || '无法读取导入状态');
          if (status.state === 'copying') {
            var count = Number(status.copied || 0);
            if (count !== lastCount) {
              lastCount = count;
              showHint('正在处理「' + name + '」… 已准备 ' + count + ' 个文件');
            }
            return new Promise(function (resolve) { setTimeout(resolve, 700); }).then(poll);
          }
          if (status.state === 'error') throw new Error(status.error || ('读取' + label + '失败'));
          var files = Array.isArray(status.files) ? status.files : [];
          if (!files.length) {
            finishPick({
              ok: false,
              canceled: false,
              error: methodName === 'pickZip'
                ? '这个压缩包里没有可用文件'
                : '未能读取到此文件夹里的文件。澎湃OS / 高版本安卓不能直接选根目录、Download 根目录或 Android/data；请新建子文件夹放入资源后再选，或直接用「导入 ZIP 压缩包」。'
            });
            return null;
          }
          var path = registerNativeImport(name, token, files, status);
          showHint('已选择：' + name + '（' + files.length + ' 个文件）');
          finishPick({
            ok: true, canceled: false, path: path, name: name,
            fileCount: files.length, native: true, truncated: !!status.truncated
          });
          try { Promise.resolve(folderPicker.discard({ token: token })).catch(function () { /* noop */ }); } catch (e) { /* noop */ }
          return null;
        });
      }
      return poll();
    }).catch(function (error) {
      warn('原生' + label + '选择失败', error);
      finishPick({
        ok: false, canceled: false,
        error: '导入' + label + '失败：' + ((error && error.message) || error)
      });
    });
  }

  // 浏览器/旧环境回退：真实目录句柄（File System Access API）
  // 递归读取真实目录句柄（File System Access API）里的文件列表
  function collectDirectoryHandle(handle, relPrefix, out, counters, depth) {
    if (!handle || typeof handle.values !== 'function' || counters.truncated) return Promise.resolve();
    var iterator;
    try { iterator = handle.values(); } catch (e) { return Promise.resolve(); }
    function next() {
      if (counters.truncated) return Promise.resolve();
      return iterator.next().then(function (step) {
        if (!step || step.done) return null;
        var entry = step.value;
        if (!entry || !entry.name) return next();
        var rel = relPrefix ? relPrefix + '/' + entry.name : entry.name;
        if (entry.kind === 'directory') {
          if (depth >= MAX_PICK_DEPTH) return next();
          return collectDirectoryHandle(entry, rel, out, counters, depth + 1).then(next);
        }
        return entry.getFile().then(function (file) {
          out.push({ rel: rel.replace(/\\/g, '/'), file: file, size: (file && file.size) || 0 });
          counters.count += 1;
          if (counters.count >= MAX_PICK_FILES) counters.truncated = true;
          return next();
        }, function () { return next(); });
      }, function () { return null; });
    }
    return next();
  }

  function pickByDirectoryHandle() {
    showHint('正在打开文件夹选择器…');
    nativeDirectoryPicker({ id: 'arthub-library', mode: 'read' }).then(function (handle) {
      if (!handle) {
        finishPick({ ok: false, canceled: true });
        return null;
      }
      showHint('正在读取文件夹清单…');
      var out = [];
      var counters = { count: 0, truncated: false };
      return collectDirectoryHandle(handle, '', out, counters, 0).then(function () {
        if (!out.length) {
          finishPick({ ok: false, canceled: true, error: '这个文件夹里没有文件' });
          return;
        }
        var folderName = handle.name || '资源库';
        var path = registerPickedFolder(out, folderName);
        showHint('已选择：' + folderName + '（' + out.length + ' 个文件）');
        finishPick({
          ok: true, canceled: false, path: path, name: folderName,
          fileCount: out.length, truncated: counters.truncated
        });
      });
    }).catch(function (error) {
      var name = error && error.name;
      if (name === 'AbortError') {
        finishPick({ ok: false, canceled: true });
        return;
      }
      warn('目录句柄选择不可用，回退到 <input webkitdirectory>', error);
      pickByInput();
    });
  }

  function pickByInput() {
    try {
      var input = pickInput;
      if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;';
        input.setAttribute('webkitdirectory', '');
        input.setAttribute('directory', '');
        var supported = false;
        try { supported = 'webkitdirectory' in input; } catch (e) { supported = false; }
        if (!supported) {
          finishPick({ ok: false, canceled: true, error: '当前 WebView 不支持文件夹选择，请升级 Android System WebView' });
          return;
        }
        input.addEventListener('change', function () {
          var fileList = input.files;
          var converted = toEntries(fileList);
          try { input.value = ''; } catch (e) { /* noop */ }
          if (!converted.entries.length) {
            finishPick({ ok: false, canceled: true });
            return;
          }
          // Android 旧 WebView 会忽略 webkitdirectory，退化成普通多选文件（没有相对路径）
          if (!converted.relativeCount) {
            warn('webkitdirectory 被忽略：选中的文件没有 webkitRelativePath');
            finishPick({
              ok: false, canceled: true,
              error: '当前 WebView 不支持选择文件夹（webkitdirectory 未生效），请更新 Android System WebView / Chrome'
            });
            return;
          }
          showHint('正在读取文件夹清单…');
          var path = registerPickedFolder(converted.entries, converted.folderName);
          showHint('已选择：' + converted.folderName + '（' + converted.entries.length + ' 个文件）');
          finishPick({
            ok: true, canceled: false, path: path, name: converted.folderName,
            fileCount: converted.entries.length
          });
        });
        input.addEventListener('cancel', function () {
          finishPick({ ok: false, canceled: true });
        });
        pickInput = input;
        (document.body || document.documentElement).appendChild(input);
      }
      input.click();
    } catch (e) {
      warn('打开文件夹选择器失败', e);
      finishPick({ ok: false, canceled: true, error: '打开文件夹选择器失败：' + ((e && e.message) || e) });
    }
  }

  /* ---------- mountuserfolder ---------- */

  function mountUserFolder(obj, reqId) {
    var path = String(obj && obj.path || '');
    var entry = path ? (pickRegistry[path] || nativeImports[path]) : null;
    if (!entry) {
      // 点开资源库时整页跳转会清空本文件的 pickRegistry；
      // 这里回退到 resources 服务，按 folderPath 遍历私有目录拿完整文件清单，
      // 否则 voice-bridge 的「包内音频自动发现」（autoDiscoverPackVoices）永远 mount-failed。
      var service = window.__arthubMobilePacks;
      if (path && service && typeof service.listFilesForPath === 'function') {
        Promise.resolve(service.listFilesForPath(path)).then(function (res) {
          if (res && res.ok && res.files && res.files.length) {
            reply({ reqId: reqId, ok: true, host: '', files: res.files }, reqId);
          } else {
            reply({ reqId: reqId, ok: false, host: '', files: [], error: '手机端无法访问该路径，请在「添加本地资源库」里重新选择文件夹' }, reqId);
          }
        }).catch(function () {
          reply({ reqId: reqId, ok: false, host: '', files: [], error: '手机端读取资源库文件清单失败' }, reqId);
        });
        return;
      }
      reply({ reqId: reqId, ok: false, host: '', files: [], error: '手机端无法访问该路径，请在「添加本地资源库」里重新选择文件夹' }, reqId);
      return;
    }
    var files = entry.rootRel
      ? (entry.files || []).map(function (item) { return item.rel; })
      : (entry.entries || []).map(function (item) { return item.rel; });
    reply({
      reqId: reqId,
      ok: true,
      host: '',
      files: files
    }, reqId);
  }

  /* ---------- 对外暴露（供 mobile-packs-service.js / 单元测试使用） ---------- */

  // Applied in the main document and each viewer, independent of orientation.
  document.documentElement.classList.add('offline-handheld');
  window.__arthubMobileShell = {
    isNative: true,
    webview: webviewShim,
    /** 取某个虚拟路径登记的文件列表（File 选择或原生 SAF 导入）；没有则返回 null */
    resolvePickedFolder: function (path) {
      var key = String(path || '');
      return pickRegistry[key] || nativeImports[key] || null;
    },
    /** 供测试/异常恢复：直接登记一份 File 列表 */
    registerPickedFolder: function (entries, folderName, virtualPath) {
      return registerPickedFolder(entries, folderName, virtualPath);
    },
    /** 供测试/原生导入：登记一次已由原生端复制完成的文件夹 */
    registerNativeImport: function (folderName, token, files, status) {
      return registerNativeImport(folderName, token, files, status);
    },
    /** 测试入口：直接投递一条命令（等价于 chrome.webview.postMessage） */
    handleMessage: function (message) { webviewShim.postMessage(message); },
    clearPick: function (path) {
      if (path) {
        delete pickRegistry[String(path)];
        delete nativeImports[String(path)];
      } else {
        pickRegistry = Object.create(null);
        nativeImports = Object.create(null);
      }
    },
    getLastPickPath: function () { return lastPickPath; },
    hasNativeDirectoryPicker: !!nativeDirectoryPicker,
    hasNativeFolderPicker: !!folderPicker
  };

  try {
    console.info('[arthub-desktop-shell] 已安装 window.chrome.webview 垫片（Capacitor 原生环境），文件夹选择：'
      + (folderPicker ? '原生 SAF 文件夹选择器' : (nativeDirectoryPicker ? '原生目录句柄 API' : 'input webkitdirectory（回退）')));
  } catch (e) { /* noop */ }
})();
