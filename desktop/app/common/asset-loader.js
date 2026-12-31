/* Shared, cancellable resource loading and viewport handling for the viewers. */
(() => {
  'use strict';
  const K = window.SpineKit;
  if (!K) return;

  K.thumbnailURL = path => path ? path + (path.includes('?') ? '&' : '?') + 'art=20261122-q10-full' : null;

  K.siteRoot = () => {
    const parts = location.pathname.split('/').filter(Boolean);
    const at = parts.findIndex(p => ['bd2', 'bd2mod', 'nikki', 'nikke', 'majsoul', 'azurlane-interaction', 'crosscore-interaction', 'crosscore', 'riichicity', 'local-mod', 'gallery'].includes(p));
    return '/' + (at > 0 ? parts.slice(0, at).join('/') + '/' : '');
  };
  let localTexturesPromise;
  const getLocalTextures = () => (localTexturesPromise ||= import(new URL(K.siteRoot() + 'common/local-textures.mjs', location.origin).href)
    .then(m => (m.localTextures || m.default).init())
    .catch(() => null));
  const assetFileName = url => {
    if (!url) return '';
    try { return decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() || ''); }
    catch { return String(url).split('?')[0].split('/').pop() || ''; }
  };
  K.resolveTextureURL = async (pageName, atlasURL, options = {}) => {
    const custom = options.atlasPageURL?.(pageName);
    if (custom) return custom;
    const lt = await getLocalTextures();
    const local = lt?.url(pageName);
    if (local) return local;
    return new URL(pageName, new URL(atlasURL, location.href)).href;
  };
  K.detectLocalSpineVersion = async (skeletonURL) => {
    try {
      const lt = await getLocalTextures();
      const blob = lt?.blob(assetFileName(skeletonURL));
      if (blob) {
        const head = new TextDecoder('latin1').decode(await blob.slice(0, 512).arrayBuffer());
        const m = head.match(/\b(4\.[0123])\.\d+/);
        return m ? m[1] : null;
      }
      // 本地导入的骨骼现在可能以 blob: URL 传进来（含 .skel→.json 跨格式回退），
      // 这种地址在本地贴图表里查不到，直接读前几百字节嗅探版本。
      if (typeof skeletonURL === 'string' && skeletonURL.startsWith('blob:')) {
        const res = await fetch(skeletonURL);
        if (!res.ok) return null;
        const head = new TextDecoder('latin1').decode(await (await res.blob()).slice(0, 512).arrayBuffer());
        const m = head.match(/\b(4\.[0123])\.\d+/);
        return m ? m[1] : null;
      }
      return null;
    } catch { return null; }
  };
  K.isJsonSkeletonBytes = (bytes) => {
    if (!bytes || !bytes.length) return false;
    let i = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
    return bytes[i] === 0x7b;
  };
  K.sanitizeSpineJson = (raw) => {
    if (!raw || typeof raw !== 'object' || !raw.animations || !raw.skins) return raw;
    const skinMap = new Map();
    const skins = Array.isArray(raw.skins)
      ? raw.skins
      : Object.entries(raw.skins).map(([name, attachments]) => ({ name, attachments }));
    for (const s of skins) {
      if (!s?.name || !s.attachments) continue;
      const slotMap = new Map();
      for (const [slotName, atts] of Object.entries(s.attachments)) {
        if (atts && typeof atts === 'object') slotMap.set(slotName, new Set(Object.keys(atts)));
      }
      skinMap.set(s.name, slotMap);
    }
    const cleanSkinTimelines = (timelines) => {
      if (!timelines || typeof timelines !== 'object') return;
      for (const [skinName, slots] of Object.entries(timelines)) {
        const validSlots = skinMap.get(skinName);
        if (!validSlots) { delete timelines[skinName]; continue; }
        for (const [slotName, atts] of Object.entries(slots || {})) {
          const validAtts = validSlots.get(slotName);
          if (!validAtts) { delete slots[slotName]; continue; }
          for (const attName of Object.keys(atts || {})) {
            if (!validAtts.has(attName)) delete atts[attName];
          }
        }
      }
    };
    for (const [animName, anim] of Object.entries(raw.animations)) {
      if (!anim || typeof anim !== 'object') { delete raw.animations[animName]; continue; }
      cleanSkinTimelines(anim.attachments);
      cleanSkinTimelines(anim.deform);
    }
    return raw;
  };
  K.readSpineSkeletonData = (SP, atlas, bytes, preferJson = false) => {
    const loader = new SP.AtlasAttachmentLoader(atlas);
    if (preferJson || K.isJsonSkeletonBytes(bytes)) {
      const parsed = K.sanitizeSpineJson(JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')));
      return new SP.SkeletonJson(loader).readSkeletonData(parsed);
    }
    return new SP.SkeletonBinary(loader).readSkeletonData(bytes);
  };
  K.libraryPageSize = () => window.matchMedia('(max-width: 720px)').matches ? 36 : 120;
  K.paginationHosts = grid => {
    const bottom = grid.querySelector('#gridPagination');
    let top = grid.querySelector('#gridPaginationTop');
    if (!top) {
      top = document.createElement('nav');
      top.id = 'gridPaginationTop';
      top.className = 'grid-pagination grid-pagination-top';
      top.setAttribute('aria-label', '资源库上方分页');
      grid.insertBefore(top, grid.querySelector('#thumbGrid'));
    }
    return [top, bottom].filter(Boolean);
  };
  const statusTimers = new WeakMap();
  K.setStatus = (element, message) => {
    clearTimeout(statusTimers.get(element));
    element.textContent = message;
    element.classList.remove('status-quiet');
    const failed = /失败|错误|超时|不可用/.test(message);
    element.classList.toggle('load-error', failed);
    if (!/加载|读取|渲染/.test(message) && !failed) {
      statusTimers.set(element, setTimeout(() => element.classList.add('status-quiet'), 4000));
    }
    element.onclick = failed ? () => document.getElementById('btnRetry')?.click() : null;
  };
  // Dedicated transparent posters share a predictable URL with the offline
  // generator. A stage preview never waits for the library thumbnail manifest.
  K.stagePosterPath = (game, id, variant = '0') => {
    if (!['nikki', 'bd2', 'majsoul'].includes(game) || !id) return null;
    return K.thumbnailURL(K.siteRoot() + 'posters/' + game + '/' + encodeURIComponent(String(id) + '--' + String(variant)) + '.webp');
  };
  // A transparent poster stays visible until the current model submits
  // its first draw. Old loads and image callbacks cannot replace a newer one.
  K.createLoadingPreview = stage => {
    const root = document.createElement('div');
    root.className = 'stage-loading-preview';
    root.hidden = true;
    const picture = document.createElement('div');
    picture.className = 'stage-loading-picture';
    const notice = document.createElement('div');
    notice.className = 'stage-loading-notice';
    const title = document.createElement('div');
    title.className = 'stage-loading-title';
    const state = document.createElement('div');
    state.className = 'stage-loading-state';
    state.setAttribute('role', 'status');
    state.setAttribute('aria-live', 'polite');
    const spinner = document.createElement('span');
    spinner.className = 'stage-loading-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    const message = document.createElement('span');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'ctl stage-loading-retry';
    retry.textContent = '重试';
    retry.hidden = true;
    for (const name of ['pointerdown', 'pointerup']) retry.addEventListener(name, event => event.stopPropagation());
    retry.addEventListener('click', event => {
      event.stopPropagation();
      document.getElementById('btnRetry')?.click();
    });
    state.append(spinner, message);
    notice.append(title, state, retry);
    root.append(picture, notice);
    stage.appendChild(root);
    let current = null, image = null, imagePath = null;
    const owns = seq => current && current.seq === seq;
    const setImage = (seq, path) => {
      if (!owns(seq) || !path || imagePath === path) return;
      imagePath = path;
      const img = image = document.createElement('img');
      img.className = 'stage-loading-image';
      img.alt = current.label + ' · 静态预览';
      img.loading = 'eager';
      img.decoding = 'async';
      img.fetchPriority = 'high';
      root.classList.remove('has-preview');
      img.addEventListener('load', () => {
        if (!owns(seq) || image !== img) return;
        if (current.trimImage) {
          try {
            const source = document.createElement('canvas');
            source.width = img.naturalWidth; source.height = img.naturalHeight;
            const context = source.getContext('2d'); context.drawImage(img, 0, 0);
            const pixels = context.getImageData(0, 0, source.width, source.height).data;
            let left = source.width, top = source.height, right = -1, bottom = -1;
            for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
              if (pixels[(y * source.width + x) * 4 + 3] > 8) {
                left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
              }
            }
            if (right >= left && bottom >= top) {
              const cropped = document.createElement('canvas');
              cropped.width = right - left + 1; cropped.height = bottom - top + 1;
              cropped.getContext('2d').drawImage(source, left, top, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height);
              img.src = cropped.toDataURL('image/png');
            }
          } catch (_) { /* Keep the original preview when pixel access is unavailable. */ }
        }
        root.classList.add('has-preview');
      }, { once: true });
      img.addEventListener('error', () => {
        if (owns(seq) && image === img) { root.classList.remove('has-preview'); picture.replaceChildren(); image = null; imagePath = null; }
      }, { once: true });
      picture.replaceChildren(img);
      img.src = path;
    };
    return {
      begin(seq, options = {}) {
        current = { seq, label: String(options.label || '当前资源'), state: 'loading', trimImage: !!options.trimImage };
        root.dataset.state = 'loading';
        root.dataset.load = String(seq);
        root.dataset.fit = String(options.fit || .92);
        root.hidden = false;
        stage.classList.add('loading-preview-active');
        stage.setAttribute('aria-busy', 'true');
        title.textContent = current.label;
        message.textContent = '动态加载中';
        retry.hidden = true;
        picture.replaceChildren(); image = null; imagePath = null;
        root.classList.remove('has-preview');
        setImage(seq, options.path);
      },
      setImage,
      progress(seq, text) {
        if (!owns(seq) || current.state !== 'loading') return;
        message.textContent = String(text || '动态加载中');
      },
      ready(seq) {
        if (!owns(seq) || current.state !== 'loading') return;
        this.cancel();
      },
      fail(seq, reason) {
        if (!owns(seq) || current.state !== 'loading') return;
        current.state = 'error';
        root.dataset.state = 'error';
        message.textContent = '动态加载失败';
        message.title = String(reason || '请重试');
        retry.hidden = false;
        stage.setAttribute('aria-busy', 'false');
      },
      cancel() {
        current = null;
        root.hidden = true;
        stage.classList.remove('loading-preview-active');
        stage.setAttribute('aria-busy', 'false');
        picture.replaceChildren(); image = null; imagePath = null;
        root.classList.remove('has-preview');
      },
    };
  };

  const abortError = () => new DOMException('加载已取消', 'AbortError');
  K.isAbort = error => error && error.name === 'AbortError';
  const scope = (parent, timeout) => {
    const controller = new AbortController();
    const cancel = () => controller.abort(parent.reason || abortError());
    if (parent) {
      if (parent.aborted) cancel();
      else parent.addEventListener('abort', cancel, { once: true });
    }
    let timer;
    const touch = () => {
      clearTimeout(timer);
      if (!controller.signal.aborted) {
        timer = setTimeout(() => controller.abort(new Error('加载超时，请检查网络后重试')), timeout);
      }
    };
    touch();
    return { controller, signal: controller.signal, touch, close() {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', cancel);
    } };
  };
  const readResponse = async (url, signal, method, transfer) => {
    const response = await (window.ArtHubStartup?.fetch || fetch)(url, transfer ? { signal, cache: transfer.cache, priority: transfer.priority } : { signal });
    if (!response.ok) {
      const kind = response.status === 404 ? '资源不存在' : response.status === 403 ? '资源访问被拒绝' : '资源请求失败';
      const error = new Error(kind + ' (HTTP ' + response.status + ')');
      error.status = response.status;
      throw error;
    }
    if (!transfer?.touch || !response.body || typeof TransformStream !== 'function') return response[method]();
    transfer.touch();
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk, stream) {
        transfer.touch();
        stream.enqueue(chunk);
      },
    }), { signal });
    return new Response(body, { headers: response.headers })[method]();
  };
  const retryDelay = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || abortError()); return; }
    const onAbort = () => { clearTimeout(timer); reject(signal.reason || abortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const normalizeNetworkError = error => {
    if (error instanceof TypeError && /failed to fetch|load failed|networkerror|network request failed/i.test(error.message || '')) {
      return new Error('网络连接中断（Failed to fetch），请切换网络或稍后重试', { cause: error });
    }
    return error;
  };
  const readSpineResponse = async (url, signal, method, options = {}) => {
    const maxRetries = Number.isInteger(options.retries) ? Math.max(0, options.retries) : 2;
    const retryIdleMs = options.retryIdleMs || 0;
    for (let attempt = 0; ; attempt++) {
      const transfer = retryIdleMs ? scope(signal, retryIdleMs) : null;
      const attemptSignal = transfer ? transfer.signal : signal;
      try {
        return await readResponse(url, attemptSignal, method, transfer
          ? { cache: attempt > 0 ? 'reload' : 'default', touch: transfer.touch }
          : (attempt > 0 ? { cache: 'reload' } : null));
      } catch (cause) {
        const error = (transfer?.signal.aborted && !signal?.aborted && transfer.signal.reason) || cause;
        const temporaryHTTP = options.retryHTTP && (error.status === 408 || error.status === 429 || error.status >= 500);
        const transientNetwork = error instanceof TypeError || (transfer?.signal.aborted && !signal?.aborted);
        if (attempt >= maxRetries || signal?.aborted || (!transientNetwork && !temporaryHTTP)) {
          throw normalizeNetworkError(error);
        }
        options.onProgress?.('资源传输中断，正在第 ' + (attempt + 1) + ' 次重试…');
        await retryDelay(attempt === 0 ? 500 : 1200, signal);
      } finally {
        transfer?.close();
      }
    }
  };
  K.fetchJSON = async (url, options = {}) => {
    const request = scope(options.signal, options.timeout || 15000);
    try {
      return await readSpineResponse(url, request.signal, 'json', {
        retries: options.retries ?? 2, retryHTTP: true,
      });
    } finally { request.close(); }
  };
  K.fetchAssetBlob = async (url, options = {}) => {
    const request = scope(options.signal, options.timeout || 60000);
    try { return await readSpineResponse(url, request.signal, 'blob', options); }
    finally { request.close(); }
  };
  const textureUpgrades = new WeakMap();
  function forgetPreviews(owner) {
    const group = textureUpgrades.get(owner);
    if (!group) return;
    clearTimeout(group.timer);
    group.controller.abort();
    for (const state of group.pages) state.bitmap.close();
    group.pages.clear();
    textureUpgrades.delete(owner);
  }
  function rememberPreview(owner, state) {
    let group = textureUpgrades.get(owner);
    if (!group) {
      group = {pages: new Set(), controller: new AbortController(), work: null, queued: false};
      textureUpgrades.set(owner, group);
    }
    group.pages.add(state);
  }
  K.disposeAtlas = atlas => {
    if (!atlas) return;
    forgetPreviews(atlas);
    for (const page of atlas.pages || []) {
      if (page.texture) {
        try { K.disposeSceneTexture(page.texture); } catch {}
        page.texture = null;
      }
    }
  };
  const decodeImage = (blob, signal) => new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      img.onload = img.onerror = null;
      URL.revokeObjectURL(url);
      if (error) { img.src = ''; reject(error); } else resolve(img);
    };
    const onAbort = () => finish(signal.reason || abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    img.onload = () => finish();
    img.onerror = () => finish(new Error('贴图无法解码'));
    if (signal.aborted) onAbort(); else img.src = url;
  });

  const transferBlob = async (url, signal, timeout, priority) => {
    const transfer = scope(signal, timeout);
    try {
      return await readResponse(url, transfer.signal, 'blob', {
        priority, cache: 'default', touch: transfer.touch,
      });
    } finally { transfer.close(); }
  };

  function previewBlob(entry, signal) {
    return window.ArtHubStartup && new URL(entry.url).origin === location.origin
      ? window.ArtHubStartup.imageBlob(entry, signal) : transferBlob(entry.url, signal, 15000, 'high');
  }
  K.prepareTexturePreview = async (url, signal, allowReduced = false) => {
    if (typeof createImageBitmap !== 'function') return null;
    const preview = await K.texturePreviewFor?.(url);
    const entry = (allowReduced && preview?.reduced) || preview;
    if (!entry || signal.aborted || (navigator.deviceMemory <= 2 && entry.width * entry.height >= 4096 * 4096)) return null;
    return {texture: entry.url, image: await previewBlob(entry, signal)};
  };
  async function loadTexturePreview(url, page, SP, context, signal, allowReduced = false, opening) {
    if (typeof createImageBitmap !== 'function' || !K.texturePreviewFor) return null;
    const raw = context.gl;
    if (!raw || raw.isContextLost()) return null;
    const preview = await K.texturePreviewFor(url);
    if (!preview || (typeof page.pma === 'boolean' && preview.pma !== page.pma) || signal.aborted) return null;
    const reduced = allowReduced && preview.reduced;
    if (reduced) {
      const prefetched = opening?.texture === reduced.url ? await opening.image : null;
      const first = await loadPreviewTexture(url, reduced, page, SP, context, signal, prefetched);
      if (first || signal.aborted) return first;
    }
    const sameSize = await loadPreviewTexture(url, preview, page, SP, context, signal, opening?.texture === preview.url ? await opening.image : null);
    if (sameSize || !preview.backup || signal.aborted) return sameSize;
    return loadPreviewTexture(url, {...preview,url:preview.backup,backup:null},page,SP,context,signal);
  }

  async function loadPreviewTexture(url, entry, page, SP, context, signal, prefetched) {
    const raw = context.gl;
    // The original and preview can both be decoded during the swap.
    const size = entry.originalSize || entry;
    if (!entry.originalSize && size.width * size.height >= 4096 * 4096 && navigator.deviceMemory <= 2) return null;
    let bitmap, texture;
    const premultiply = page.premultiplyAlpha ?? (!SP.GLTexture.DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL &&
      raw.getParameter(raw.UNPACK_PREMULTIPLY_ALPHA_WEBGL));
    try {
      const preview = prefetched || await previewBlob(entry, signal);
      bitmap = await createImageBitmap(preview, {premultiplyAlpha: entry.pma || premultiply ? 'premultiply' : 'none'});
      if (signal.aborted || bitmap.width !== entry.width || bitmap.height !== entry.height) return null;
      texture = new SP.GLTexture(context, bitmap);
      if (!texture.texture || texture.getImage() !== bitmap || !('_image' in texture) || raw.isContextLost() || raw.getError() !== raw.NO_ERROR) {
        texture.dispose();
        texture = null;
        return null;
      }
      return {url, raw, premultiply, bitmap, texture, originalSize: entry.originalSize,
        explicitAlpha: typeof page.premultiplyAlpha === 'boolean'};
    } catch {
      try { texture?.dispose(); } catch {}
      texture = null;
      return null;
    } finally {
      if (!texture) bitmap?.close();
    }
  }

  function commitTextureUpgrade(state, image, staged = null) {
    const {raw, texture, bitmap, premultiply, originalSize} = state;
    const size = originalSize || bitmap;
    const oldTexture = texture.texture;
    if (raw.isContextLost() || !oldTexture || (image.naturalWidth || image.width) !== size.width ||
        (image.naturalHeight || image.height) !== size.height) return false;
    const binding = raw.getParameter(raw.TEXTURE_BINDING_2D);
    const unpack = raw.getParameter(raw.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    const replacement = staged || (originalSize ? raw.createTexture() : null);
    if (originalSize && !replacement) return false;
    try {
      raw.bindTexture(raw.TEXTURE_2D, oldTexture);
      raw.pixelStorei(raw.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!premultiply);
      if (replacement) {
        const parameters = [raw.TEXTURE_MIN_FILTER, raw.TEXTURE_MAG_FILTER, raw.TEXTURE_WRAP_S, raw.TEXTURE_WRAP_T];
        const values = parameters.map(parameter => raw.getTexParameter(raw.TEXTURE_2D, parameter));
        raw.bindTexture(raw.TEXTURE_2D, replacement);
        if (!staged) raw.texImage2D(raw.TEXTURE_2D, 0, raw.RGBA, raw.RGBA, raw.UNSIGNED_BYTE, image);
        parameters.forEach((parameter, index) => raw.texParameteri(raw.TEXTURE_2D, parameter, values[index]));
      } else {
        raw.texSubImage2D(raw.TEXTURE_2D, 0, 0, 0, raw.RGBA, raw.UNSIGNED_BYTE, image);
      }
      if (texture.useMipMaps) raw.generateMipmap(raw.TEXTURE_2D);
      if (raw.isContextLost() || raw.getError() !== raw.NO_ERROR) return false;
      // Keep the runtime texture and atlas references. A resized preview only
      // replaces its GPU allocation after the original has uploaded correctly.
      if (replacement) texture.texture = replacement;
      texture._image = image;
      bitmap.close();
      return true;
    } finally {
      raw.pixelStorei(raw.UNPACK_PREMULTIPLY_ALPHA_WEBGL, unpack);
      if (replacement && texture.texture === replacement) {
        raw.bindTexture(raw.TEXTURE_2D, binding === oldTexture ? replacement : binding);
        raw.deleteTexture(oldTexture);
      } else {
        raw.bindTexture(raw.TEXTURE_2D, binding);
        if (replacement) raw.deleteTexture(replacement);
      }
    }
  }

  K.hasTexturePreview = atlas => textureUpgrades.has(atlas);

  // Share decode slots across the character, backdrop and particle atlases.
  const originalQueue = [];
  let originalTransfers = 0;
  function pumpOriginalQueue() {
    while (originalTransfers < 3 && originalQueue.length) {
      const next = originalQueue.findIndex(job => job.group.priority === 'high');
      const [job] = originalQueue.splice(Math.max(0, next), 1);
      if (job.group.controller.signal.aborted) { job.resolve(); continue; }
      originalTransfers++;
      job.run().then(job.resolve, job.reject).finally(() => {
        originalTransfers--;
        pumpOriginalQueue();
      });
    }
  }
  function scheduleOriginal(group, run) {
    return new Promise((resolve, reject) => {
      originalQueue.push({group, run, resolve, reject});
      pumpOriginalQueue();
    });
  }

  K.finishTextureQuality = async (owner, priority = 'high') => {
    const group = textureUpgrades.get(owner);
    if (!group) return true;
    if (!group.priority || priority === 'high') group.priority = priority;
    clearTimeout(group.timer);
    if (group.work) {
      const completed = await group.work;
      if (completed || priority !== 'high' || group.controller.signal.aborted) return completed;
    }
    if (group.work) return group.work;
    const pending = Array.from(group.pages);
    const {signal} = group.controller;
    const upgrade = async page => {
      let replacement, staged;
      try {
        const size = page.originalSize || page.bitmap;
        const gradual = group.priority === 'low' && size.width * size.height >= 2048 * 2048 &&
          typeof createImageBitmap === 'function' && window.ArtHubStartup?.stageLargeTexture;
        const blob = await transferBlob(page.url, signal, 60000, group.priority);
        const alpha = page.premultiply ? 'premultiply' : 'none';
        let image;
        if ((gradual || (page.originalSize && !page.explicitAlpha)) && !signal.aborted) {
          // Decode the full-size original before uploading it to the replacement GPU texture.
          // ImageBitmap ignores the WebGL unpack flags, so apply them while decoding.
          const gl = page.raw;
          try {
            replacement = await createImageBitmap(blob, {
              premultiplyAlpha: alpha,
              imageOrientation: !page.explicitAlpha && gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) ? 'flipY' : 'from-image',
              colorSpaceConversion: gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL) === gl.NONE ? 'none' : 'default',
            });
          } catch { /* Older browsers can still upgrade through the image element. */ }
        }
        if (!replacement && !signal.aborted) {
          image = await decodeImage(blob, signal);
          if (page.explicitAlpha) replacement = await createImageBitmap(image, {premultiplyAlpha: alpha});
        }
        if (gradual && replacement && !signal.aborted) {
          staged = await gradual(page.raw, replacement, alpha, signal);
          if (signal.aborted || page.raw.isContextLost()) return;
        }
        if (group.priority === 'low') await window.ArtHubStartup?.waitForQuiet(signal, () => group.priority === 'high');
        if (!signal.aborted && commitTextureUpgrade(page, replacement || image, staged)) {
          staged = null;
          if (replacement) { textureBitmaps.set(page.texture, replacement); replacement = null; }
          group.pages.delete(page);
        }
      } catch { /* Keep this preview available for a later export retry. */ }
      finally { if (staged) page.raw.deleteTexture(staged); replacement?.close(); }
    };
    const releaseHD=window.ArtHubStartup?.holdHD();
    group.work = Promise.all(pending.map(page => scheduleOriginal(group, () => upgrade(page)))).then(() => {
      const completed = !signal.aborted && group.pages.size === 0;
      if (completed) forgetPreviews(owner);
      return completed;
    }).finally(() => { releaseHD?.(); group.work = null; });
    return group.work;
  };

  K.queueTextureUpgrade = atlas => {
    const state = textureUpgrades.get(atlas);
    if (!state || state.queued) return;
    if (window.ArtHubStartup?.manualHD(state.controller.signal,()=>K.finishTextureQuality(atlas)) || navigator.connection?.saveData) {state.queued=true;return;}
    state.queued = true;
    const start = () => {
      if (!state.controller.signal.aborted && document.visibilityState === 'visible') K.finishTextureQuality(atlas, 'low');
    };
    state.timer = setTimeout(() => {
      if (document.visibilityState === 'visible') start();
      else document.addEventListener('visibilitychange', start, {signal:state.controller.signal});
    }, 2600);
  };

  K.requireTextureQuality = async owners => {
    const pending = [...new Set(owners)].filter(K.hasTexturePreview);
    const results = await Promise.all(pending.map(owner => K.finishTextureQuality(owner)));
    if (results.includes(false)) throw new Error('原始贴图加载失败，请重试');
  };

  K.loadSceneTexture = async (SP, context, url, options = {}) => {
    const request = scope(options.signal, options.timeout || 60000);
    let fast;
    try {
      const signal = request.signal;
      const lt = await getLocalTextures();
      const localURL = lt?.url(assetFileName(url));
      const effectiveURL = localURL || url;
      const allowProgressive = options.progressiveTexture !== false && !localURL && !(typeof effectiveURL === 'string' && effectiveURL.startsWith('blob:'));
      fast = allowProgressive && await loadTexturePreview(effectiveURL, options, SP, context, signal, false, await options.preparedTextures?.get(effectiveURL));
      const image = fast?.bitmap || await decodeImage(await readSpineResponse(effectiveURL, signal, 'blob', options), signal);
      if (signal.aborted) throw signal.reason || abortError();
      let texture = fast?.texture;
      if (!texture && typeof options.premultiplyAlpha === 'boolean' && typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(image, {premultiplyAlpha: options.premultiplyAlpha ? 'premultiply' : 'none'});
        try {
          if (signal.aborted) throw signal.reason || abortError();
          texture = new SP.GLTexture(context, bitmap);
          // The runtime retains its backing image for WebGL context restoration.
          textureBitmaps.set(texture, bitmap);
        } catch (error) { bitmap.close(); throw error; }
      }
      texture ||= new SP.GLTexture(context, image);
      if (fast) {
        rememberPreview(texture, fast);
        if (options.autoUpgrade !== false) K.queueTextureUpgrade(texture);
      }
      return {texture, width: image.naturalWidth || image.width, height: image.naturalHeight || image.height};
    } catch (error) {
      if (fast) { fast.texture.dispose(); fast.bitmap.close(); }
      throw error;
    } finally { request.close(); }
  };
  const textureBitmaps = new WeakMap();
  K.disposeSceneTexture = texture => {
    if (texture) { forgetPreviews(texture); texture.dispose(); textureBitmaps.get(texture)?.close(); textureBitmaps.delete(texture); }
  };

  function fitSpineAtlasPage(atlas, page, image) {
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    if (!page.width || !page.height || !width || !height || (page.width === width && page.height === height)) return;
    // Extracted textures can be resampled to a different resolution. Mesh UVs
    // use the decoded image size, so the region offsets must use that scale too.
    const scaleX = width / page.width, scaleY = height / page.height;
    for (const region of atlas.regions) {
      if (region.page !== page) continue;
      const rotated = region.degrees === 90 || region.degrees === 270;
      const localX = rotated ? scaleY : scaleX, localY = rotated ? scaleX : scaleY;
      region.x *= scaleX;
      region.y *= scaleY;
      region.width *= localX;
      region.height *= localY;
      region.offsetX *= localX;
      region.offsetY *= localY;
      region.originalWidth *= localX;
      region.originalHeight *= localY;
      region.u2 = (region.x + (rotated ? region.height : region.width)) / width;
      region.v2 = (region.y + (rotated ? region.width : region.height)) / height;
    }
    page.width = width;
    page.height = height;
  }

  // Skeleton and atlas download together; texture concurrency is capped at three.
  // All workers settle before disposing an incomplete atlas, including on cancellation.
  K.loadSpineFiles = async (SP, gl, options) => {
    const request = scope(options.signal, options.timeout || 60000);
    const { signal, controller } = request;
    let atlas = null;
    try {
      options.onProgress?.('正在读取骨骼与图集');
      if (options.progressiveTexture && !options.opening) void window.ArtHubStartup?.prime(options.atlasURL,signal,'high',options.fitAtlasPage !== false).catch(()=>{});
      const lt = await getLocalTextures();
      const atlasLocal = lt?.blob(assetFileName(options.atlasURL));
      const skelLocal = lt?.blob(assetFileName(options.skeletonURL));
      const opening = (atlasLocal || skelLocal) ? null : await options.opening?.packet;
      if (signal.aborted) throw signal.reason || abortError();
      const [text, buffer] = opening || await Promise.all([
        atlasLocal ? atlasLocal.text() : readSpineResponse(options.atlasURL, signal, 'text', options),
        skelLocal ? skelLocal.arrayBuffer() : readSpineResponse(options.skeletonURL, signal, 'arrayBuffer', options),
      ]);
      if (signal.aborted) throw signal.reason || abortError();
      atlas = new SP.TextureAtlas(text);
      let next = 0, done = 0;
      const workers = Array.from({ length: Math.min(3, atlas.pages.length) }, async () => {
        try {
          while (next < atlas.pages.length) {
            if (signal.aborted) throw signal.reason || abortError();
            const page = atlas.pages[next++];
            const customURL = options.atlasPageURL?.(page.name);
            const localURL = customURL ? null : lt?.url(page.name);
            const url = customURL || localURL || new URL(page.name, new URL(options.atlasURL, location.href)).href;
            const skipPreview = Boolean(localURL || (typeof url === 'string' && url.startsWith('blob:')));
            const fast = (options.progressiveTexture && !skipPreview)
              ? await loadTexturePreview(url, page, SP, gl, signal, options.fitAtlasPage !== false, options.opening || await options.preparedTextures?.get(url)) : null;
            if (fast) { page.texture = fast.texture; rememberPreview(atlas, fast); }
            const img = fast?.bitmap || await decodeImage(await readSpineResponse(url, signal, 'blob', options), signal);
            if (signal.aborted) throw signal.reason || abortError();
            if (options.fitAtlasPage !== false) fitSpineAtlasPage(atlas, page, fast?.originalSize || img);
            const texture = fast?.texture || new SP.GLTexture(gl, img);
            page.texture = texture;
            page.setTexture(texture);
            options.onProgress?.('正在读取贴图 ' + (++done) + '/' + atlas.pages.length);
          }
        } catch (error) { controller.abort(error); throw error; }
      });
      const settled = await Promise.allSettled(workers);
      const failed = settled.find(r => r.status === 'rejected');
      if (failed) throw failed.reason;
      if (signal.aborted) throw signal.reason || abortError();
      if (options.progressiveTexture && options.autoUpgrade !== false) K.queueTextureUpgrade(atlas);
      return { atlas, bytes: new Uint8Array(buffer), usedOpening: Boolean(opening) };
    } catch (error) {
      controller.abort(error);
      K.disposeAtlas(atlas);
      throw error;
    } finally { request.close(); }
  };

  let runtimeQueue = Promise.resolve();
  const runtimeRequests = new Map();
  K.ensureSpine = (version, vendor = 'vendor/') => {
    const key = String(version || '4.1').match(/^\d+\.\d+/)?.[0] || '4.1';
    if (K.spineNS[key]) return Promise.resolve(K.spineNS[key]);
    if (!['4.0', '4.1', '4.2'].includes(key)) return Promise.reject(new Error('暂不支持 Spine ' + key));
    if (!runtimeRequests.has(key)) {
      const load = runtimeQueue.then(async () => {
        const file = key === '4.1' ? 'spine-webgl.js' : 'spine-webgl-' + key + '.js';
        const release = window.ARTHUB_COS_CONFIG?.release;
        const url = vendor + file + (release ? '?v=' + encodeURIComponent(release) : '');
        if (!(await K.loadSpineVersion(key, [url]))) throw new Error('Spine ' + key + ' 运行库加载失败，请重试');
        return K.spineNS[key];
      });
      runtimeQueue = load.catch(() => {});
      runtimeRequests.set(key, load);
      load.catch(() => runtimeRequests.delete(key));
    }
    return runtimeRequests.get(key);
  };

  K.observeCanvas = (canvas, resize) => {
    let queued = false;
    const schedule = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
        const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (w !== canvas.width || h !== canvas.height) resize();
      });
    };
    const observer = window.ResizeObserver ? new ResizeObserver(schedule) : null;
    observer?.observe(canvas);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    schedule();
    return () => { observer?.disconnect(); window.removeEventListener('resize', schedule); window.visualViewport?.removeEventListener('resize', schedule); };
  };

  K.setPreview = (host, path) => {
    if (!host) return;
    host.replaceChildren();
    if (!path) { host.textContent = '预览暂缺'; return; }
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      if (img.parentElement === host) { host.replaceChildren(); host.textContent = '预览加载失败'; }
    }, { once: true });
    img.src = path;
    host.appendChild(img);
  };

  // A second touch cancels single-pointer editing/panning. Lifting either finger ends
  // zooming without turning the release into a pan drag or model tap.
  K.bindPinch = (stage, options) => {
    const MIN_SPAN = 12;
    const MAX_FRAME_RATIO = 1.35;
    const touches = new Map();
    let pair = [], previous = 0, prevMid = null, pinching = false, suppressed = false, lastTap = null, suppressClick = false, notifying = false;
    const consume = event => { if (event.cancelable) event.preventDefault(); event.stopImmediatePropagation(); };
    const inStage = target => target === stage || stage.contains(target);
    const ready = () => options.ready?.() !== false && !stage.classList.contains('loading-preview-active');
    const measurePair = () => {
      if (pair.length !== 2) return null;
      const a = touches.get(pair[0]), b = touches.get(pair[1]);
      if (!a || !b) return null;
      return {
        span: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    };
    const rebase = () => {
      const ids = [...touches.keys()];
      if (ids.length < 2) { pair = []; previous = 0; prevMid = null; return false; }
      pair = [ids[0], ids[1]];
      const m = measurePair();
      if (!m) return false;
      previous = Math.max(m.span, MIN_SPAN);
      prevMid = m.mid;
      return true;
    };
    const cancelOriginalPointers = points => {
      if (!window.PointerEvent) return;
      notifying = true;
      try {
        for (const [id, point] of points) point.target.dispatchEvent(new window.PointerEvent('pointercancel', {
          bubbles: true, pointerId: id, pointerType: 'touch', clientX: point.x, clientY: point.y,
        }));
      } finally { notifying = false; }
    };
    const reset = (keepSuppressed = false) => {
      touches.clear(); pair = []; previous = 0; prevMid = null; pinching = false; lastTap = null;
      if (!keepSuppressed) { suppressed = false; delete stage.dataset.pinching; }
    };
    const cancel = () => {
      const points = [...touches];
      reset(false);
      options.cancelDrag?.();
      cancelOriginalPointers(points);
    };
    const down = event => {
      if (event.pointerType !== 'touch') { if (!touches.size) suppressClick = false; return; }
      if (!inStage(event.target) || options.isChrome(event.target) || !ready()) return;
      // A new primary touch starts a clean sequence if a prior pointerup was missed (e.g. DevTools emulation).
      if (event.isPrimary && !pinching && touches.size) reset(false);
      if (!touches.size) { suppressClick = false; suppressed = false; delete stage.dataset.pinching; }
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY, target: event.target });
      if (touches.size >= 2 && !pinching) {
        pinching = true; suppressed = true; lastTap = null; suppressClick = true;
        stage.dataset.pinching = 'true';
        rebase();
        options.cancelDrag?.();
        cancelOriginalPointers([...touches]);
      } else if (touches.size === 2 && pinching) {
        rebase();
      }
      if (pinching || suppressed) consume(event);
    };
    const move = event => {
      if (!touches.has(event.pointerId)) return;
      Object.assign(touches.get(event.pointerId), { x: event.clientX, y: event.clientY });
      if (!pinching && !suppressed) return;
      consume(event);
      if (!ready()) { cancel(); return; }
      if (!pinching || touches.size < 2) return;
      if (event.pointerId !== pair[0] && event.pointerId !== pair[1]) return;
      const m = measurePair();
      if (!m) return;
      const from = prevMid || m.mid;
      const dx = m.mid.x - from.x, dy = m.mid.y - from.y;
      let ratio = 1;
      if (m.span >= MIN_SPAN && previous >= MIN_SPAN && previous > 0) {
        ratio = Math.max(1 / MAX_FRAME_RATIO, Math.min(MAX_FRAME_RATIO, m.span / previous));
      }
      if (Math.abs(ratio - 1) > 1e-4) options.zoom(ratio, from.x, from.y);
      if ((dx || dy) && options.pan) options.pan(dx, dy);
      prevMid = m.mid;
      previous = Math.max(m.span, MIN_SPAN);
    };
    const up = event => {
      if (notifying) return;
      const known = touches.has(event.pointerId);
      if (!known) {
        if (!touches.size && !pinching && suppressed) { suppressed = false; delete stage.dataset.pinching; }
        return;
      }
      touches.delete(event.pointerId);
      if (pinching || suppressed) {
        options.cancelDrag?.(); consume(event);
        if (touches.size >= 2) {
          rebase();
        } else {
          pinching = false; pair = []; previous = 0; prevMid = null;
        }
        if (!touches.size) { suppressed = false; delete stage.dataset.pinching; }
        return;
      }
      if (event.type !== 'pointerup' || !options.isTap?.() || !options.fit) { lastTap = null; return; }
      const now = Date.now();
      if (lastTap && now - lastTap.time < 320 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 24) {
        lastTap = null; options.cancelDrag?.(); options.fit(); consume(event);
      } else lastTap = { time: now, x: event.clientX, y: event.clientY };
    };
    const click = event => { if (suppressClick && inStage(event.target) && !options.isChrome(event.target)) consume(event); };
    const onVis = () => { if (document.hidden) cancel(); };
    // Window capture runs before single-pointer panning and part/bone editors,
    // including viewers whose stage handlers stop immediate propagation.
    const handlers = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up, click };
    for (const [name, handler] of Object.entries(handlers)) window.addEventListener(name, handler, { capture: true, passive: false });
    window.addEventListener('blur', cancel); window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', onVis);
    return { cancel, dispose() {
      cancel(); for (const [name, handler] of Object.entries(handlers)) window.removeEventListener(name, handler, true);
      window.removeEventListener('blur', cancel); window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', onVis);
    } };
  };
})();

// Fallback for mobile/low-limit GPUs: downscale only when an uploaded image exceeds gl.MAX_TEXTURE_SIZE
// (otherwise texImage2D fails with GL_INVALID_VALUE and WebGL samples solid black).
// Normal textures (w <= maxTex && h <= maxTex) pass straight through untouched.
(() => {
  'use strict';
  const maxCache = new WeakMap();
  const isImageSource = v => v && typeof v === 'object' && !ArrayBuffer.isView(v) && (
    (typeof HTMLImageElement !== 'undefined' && v instanceof HTMLImageElement) ||
    (typeof HTMLCanvasElement !== 'undefined' && v instanceof HTMLCanvasElement) ||
    (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) ||
    (typeof OffscreenCanvas !== 'undefined' && v instanceof OffscreenCanvas)
  );
  const wrap = Ctor => {
    const proto = Ctor?.prototype;
    if (!proto || typeof proto.texImage2D !== 'function' || proto.texImage2D._artHubMaxTex) return;
    const orig = proto.texImage2D;
    function texImage2DSafe() {
      const len = arguments.length;
      const srcIdx = len === 6 ? 5 : (len === 9 ? 8 : -1);
      if (srcIdx >= 0) {
        const src = arguments[srcIdx];
        if (isImageSource(src)) {
          const w = src.naturalWidth || src.width || 0;
          const h = src.naturalHeight || src.height || 0;
          if (w > 0 && h > 0) {
            let maxTex = maxCache.get(this);
            if (!maxTex) {
              maxTex = this.getParameter(this.MAX_TEXTURE_SIZE) || 4096;
              maxCache.set(this, maxTex);
            }
            if (w > maxTex || h > maxTex) {
              const scale = maxTex / Math.max(w, h);
              const tw = Math.max(1, Math.floor(w * scale));
              const th = Math.max(1, Math.floor(h * scale));
              const c = document.createElement('canvas');
              c.width = tw; c.height = th;
              const ctx = c.getContext('2d');
              if (ctx) {
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(src, 0, 0, tw, th);
                try {
                  if (len === 6) return orig.call(this, arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], c);
                  return orig.call(this, arguments[0], arguments[1], arguments[2], tw, th, arguments[5], arguments[6], arguments[7], c);
                } finally {
                  c.width = c.height = 1;
                }
              }
            }
          }
        }
      }
      return orig.apply(this, arguments);
    }
    texImage2DSafe._artHubMaxTex = true;
    proto.texImage2D = texImage2DSafe;
  };
  wrap(window.WebGLRenderingContext);
  wrap(window.WebGL2RenderingContext);
})();
