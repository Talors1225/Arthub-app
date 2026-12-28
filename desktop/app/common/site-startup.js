/* First-frame assets are immutable. A failed site transfer returns to the original R2 URL. */
(() => {
  'use strict';
  if (!['arthub.skin','localhost','127.0.0.1'].includes(location.hostname)) return;
  const root = new URL('../startup-r1/', document.currentScript.src);
  const config = window.ARTHUB_COS_CONFIG || {};
  const origins = [...new Set([config.root, config.bd2AssetsRoot, config.crosscoreAssetsRoot,
    config.gameAssetsRoot, config.majsoulAssetsRoot, config.riichicityAssetsRoot].filter(Boolean))]
    .map(value => new URL(value.replace(/\/+$/, '')+'/',location.href).href)
    .sort((a,b) => b.length-a.length);
  const maps = new Map(), packets = new Map(), warmImages = new Map();
  const direct = window.fetch.bind(window);
  function assetKey(url) {
    const remote = window.ARTHUB_COS_RESOLVE?.(url) || String(url);
    const base = origins.find(prefix => remote.startsWith(prefix));
    if (!base) return null;
    try { return decodeURIComponent(remote.slice(base.length).split(/[?#]/)[0]); } catch { return null; }
  }
  async function checked(url, options, timeout) {
    const ctl = new AbortController(), parent = options.signal;
    const abort = () => ctl.abort();
    if (parent?.aborted) abort();
    parent?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,timeout);
    try {
      const request={...options,signal:ctl.signal};
      let res=await direct(url,request);
      // A previous deployment served the homepage at immutable startup asset URLs.
      if(res.ok && String(url).startsWith(root.href) && res.headers.get('content-type')?.includes('text/html')){
        await res.body?.cancel();
        const restored=new URL(url);
        restored.searchParams.set('restored','1');
        res=await direct(restored,request);
        if(res.headers.get('content-type')?.includes('text/html'))throw Error('Invalid startup asset');
      }
      if (!res.ok) throw Error('HTTP '+res.status);
      return {status:res.status, blob:await res.blob()};
    } finally {clearTimeout(timer);parent?.removeEventListener('abort',abort);}
  }
  async function lookup(key) {
    if (!key) return;
    const game=key.split('/')[0];
    if (!['azurlane-interaction','bd2','crosscore','crosscore-interaction','majsoul','nikki','riichicity'].includes(game)) return;
    if (!maps.has(game)) maps.set(game,checked(new URL(game+'.json',root),{},3000)
      .then(async r=>JSON.parse(await r.blob.text())).catch(()=>{setTimeout(()=>maps.delete(game),30000);return {}; }));
    return (await maps.get(game))[key];
  }
  function localURL(name) {return new URL(name,root).href;}
  function imageEntry(row, url) {
    if (!Array.isArray(row) || typeof row[0]!=='string') return;
    const [file,width,height,pma,r2,small,w,h]=row;
    const resolved=window.ARTHUB_COS_RESOLVE?.(url)||String(url);
    const base=origins.find(prefix=>resolved.startsWith(prefix));
    const entry={url:localURL(file),width,height,pma:Boolean(pma),backup:base&&new URL(r2,base).href};
    if(small) entry.reduced={url:localURL(small),width:w,height:h,pma:Boolean(pma),originalSize:{width,height}};
    return entry;
  }
  async function texture(url) {return imageEntry(await lookup(assetKey(url)),url);}
  function removeJob(map,id,job) {
    if(map.get(id)===job)map.delete(id);
    clearTimeout(job.timer);
  }
  // Subscribers share a transfer. Cancel the transfer as soon as its last viewer leaves.
  function shared(map,id,signal,make,retain=false) {
    if(signal?.aborted)return Promise.reject(new DOMException('Aborted','AbortError'));
    let job=map.get(id);
    if(!job){
      const ctl=new AbortController();
      job={ctl,users:0,done:false};map.set(id,job);
      job.work=Promise.resolve().then(()=>make(ctl.signal)).then(value=>{
        job.done=true;
        const keep=(retain || value.size<20*1024*1024) && value.size<48*1024*1024;
        if(keep){job.timer=setTimeout(()=>removeJob(map,id,job),retain?20000:1500);}
        else removeJob(map,id,job);
        return value;
      },error=>{removeJob(map,id,job);throw error;});
    }
    job.users++;
    return new Promise((resolve,reject)=>{
      let closed=false;
      const finish=()=>{if(closed)return;closed=true;signal?.removeEventListener('abort',abort);
        if(--job.users===0&&!job.done){removeJob(map,id,job);job.ctl.abort();}};
      const abort=()=>{finish();reject(new DOMException('Aborted','AbortError'));};
      signal?.addEventListener('abort',abort,{once:true});
      job.work.then(v=>{finish();resolve(v);},e=>{finish();reject(e);});
    });
  }
  async function bytes(row,signal,priority,retain) {
    const [parts,start,size]=row;
    const id=JSON.stringify(parts);
    const bundle=await shared(packets,id,signal,async active=>{
      const chunks=await Promise.all(parts.map(async part=>{
        const ranged=Array.isArray(part), [file,offset,length]=ranged?part:[part];
        const options={signal:active,priority};
        if(ranged) options.headers={Range:'bytes='+offset+'-'+(offset+length-1)};
        const res=await checked(localURL(file),options,20000);
        let body=res.blob;
        if(ranged && res.status===200) body=body.slice(offset,offset+length);
        if(ranged && body.size!==length)throw Error('Incomplete startup range');
        return body;
      }));
      return new Response(new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'))).blob();
    },retain);
    if(start+size>bundle.size)throw Error('Incomplete startup model');
    return bundle.slice(start,start+size);
  }
  async function fetchAsset(url, options={}) {
    const key=assetKey(url);
    if(key && /(?:\.json|\.moc3|\.atlas|\.skel|\.bytes|\.txt)$/i.test(key) && typeof DecompressionStream==='function'){
      try {
        const row=await lookup(key);
        if(Array.isArray(row?.[0]))return new Response(await bytes(row,options.signal,options.priority||'high',false));
      } catch(error){if(options.signal?.aborted)throw error;}
    }
    return direct(url,options);
  }
  const imageBlob=(entry,signal,priority='high',retain=false)=>shared(warmImages,entry.url,signal,
    async active=>(await checked(entry.url,{signal:active,priority},15000)).blob,retain);
  async function prime(url,signal,priority='high',allowReduced=true,imagesOnly=false){
    if(typeof DecompressionStream!=='function')return;
    const row=await lookup(assetKey(url));
    if(!Array.isArray(row?.[0])||signal?.aborted)return;
    const items=(row[3]||[]).slice(0,8);
    const core=imagesOnly?null:bytes(row,signal,priority,priority==='low').catch(()=>{});
    // Only the pages needed by this atlas/model are requested. Keep mobile fan-out bounded.
    let i=0;
    await Promise.all([core,...Array.from({length:Math.min(2,items.length)},async()=>{
      while(i<items.length&&!signal?.aborted){
        const key=items[i++], data=await lookup(key), entry=imageEntry(data,url);
        const first=(allowReduced&&entry?.reduced)||entry;
        if(first && !(navigator.deviceMemory<=2 && first.width*first.height>=4096*4096))await imageBlob(first,signal,priority,priority==='low').catch(()=>{});
      }
    })]);
  }
  const canPrefetch=()=>!document.hidden&&!navigator.connection?.saveData&&!/(^|-)2g$/.test(navigator.connection?.effectiveType||'')&&!(navigator.deviceMemory<=2);
  let lastInput=0;
  for(const event of ['pointerdown','keydown'])window.addEventListener(event,()=>{lastInput=performance.now();},{capture:true,passive:true});
  const busy=()=>document.hidden||performance.now()-lastInput<850;
  async function waitForQuiet(signal, urgent) {
    while (!signal.aborted && busy() && !urgent?.()) await new Promise(resolve=>setTimeout(resolve,180));
  }
  let upgrades=0;
  function holdHD(){upgrades++;return ()=>{upgrades--;};}
  function afterIdle(signal,run) {
    if(!signal || !canPrefetch())return;
    const check=()=>{
      if(signal.aborted || !canPrefetch())return;
      if(upgrades || busy()){setTimeout(check,900);return;}
      run();
    };
    setTimeout(check,3400);
  }
  function scheduleNext(getURL,signal,allowReduced=true) {
    afterIdle(signal,()=>{
      const url=getURL();
      if(url)void prime(url,signal,'low',allowReduced).catch(()=>{});
    });
  }
  const manualRequests=new Map();
  let hdButton;
  function manualHD(signal,upgrade) {
    if(!navigator.connection?.saveData && !(navigator.deviceMemory<=4) && !/(^|-)2g$/.test(navigator.connection?.effectiveType||''))return false;
    if(signal.aborted)return true;
    if(!hdButton){
      hdButton=document.createElement('button');
      hdButton.type='button';hdButton.textContent='加载高清';hdButton.title='加载当前画面的原始贴图';
      hdButton.style.cssText=`
        position:fixed;
        right:calc(var(--studio-right-safe,var(--stage-inset,0px)) + max(12px,env(safe-area-inset-right)));
        bottom:max(4.5rem,calc(var(--mobile-dock-size,0px) + 12px),calc(env(safe-area-inset-bottom) + 12px));
        z-index:12;padding:6px 12px;border-radius:8px;color:#fff;background:#252a32;border:1px solid #69717d;
      `;
      document.body.append(hdButton);
      hdButton.onclick=async()=>{
        hdButton.disabled=true;
        const currentView = location.href;
        const attempted = new Set();
        try {
          // A scene can register its effect textures while the main atlas is loading.
          while (location.href === currentView) {
            const pending = [...manualRequests].filter(([signal]) => !attempted.has(signal));
            if (!pending.length) break;
            await Promise.allSettled(pending.map(async ([signal,upgrade]) => {
              attempted.add(signal);
              if (await upgrade() !== false && manualRequests.get(signal) === upgrade) manualRequests.delete(signal);
            }));
          }
        } finally {hdButton.disabled=false;hdButton.hidden=!manualRequests.size;}
      };
    }
    manualRequests.set(signal,upgrade);hdButton.hidden=false;
    signal.addEventListener('abort',()=>{manualRequests.delete(signal);hdButton.hidden=!manualRequests.size;},{once:true});
    return true;
  }
  // Upload into a spare GPU texture so the current frame can keep using its preview.
  async function stageLargeTexture(gl, source, alpha, signal, flipY = false, decodedBitmap = false) {
    const {width, height} = source;
    const rows = Math.max(1, Math.floor(512 * 1024 / width));
    const tileCanvas = decodedBitmap ? document.createElement('canvas') : null;
    let paint;
    if (tileCanvas) {
      tileCanvas.width = width;
      tileCanvas.height = Math.min(rows, height);
      paint = tileCanvas.getContext('2d');
      if (!paint) return null;
    }
    const staged = gl.createTexture();
    if (!staged) return null;
    function bind(work) {
      if (signal.aborted || gl.isContextLost()) throw new DOMException('Aborted','AbortError');
      const binding = gl.getParameter(gl.TEXTURE_BINDING_2D);
      try { gl.bindTexture(gl.TEXTURE_2D, staged); work(); }
      finally { gl.bindTexture(gl.TEXTURE_2D, binding); }
    }
    try {
      bind(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null));
      for (let y = 0; y < height; y += rows) {
        if (signal.aborted) throw new DOMException('Aborted','AbortError');
        const tileHeight = Math.min(rows, height - y);
        if (tileCanvas) {
          // Copy decoded pixels without asking the browser to premultiply the bitmap again.
          if (tileCanvas.height !== tileHeight) tileCanvas.height = tileHeight;
          paint.globalCompositeOperation = 'copy';
          paint.drawImage(source, 0, y, width, tileHeight, 0, 0, width, tileHeight);
          bind(() => {
            const premultiplied = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
            const upsideDown = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
            try {
              gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, alpha === 'premultiply');
              gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, tileCanvas);
            }
            finally {
              gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiplied);
              gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, upsideDown);
            }
          });
        } else {
          const sourceY = flipY ? height - y - tileHeight : y;
          const tile = await createImageBitmap(source, 0, sourceY, width, tileHeight, {
            premultiplyAlpha: alpha, colorSpaceConversion: 'none', imageOrientation: flipY ? 'flipY' : 'from-image'
          });
          try { bind(() => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, tile)); }
          finally { tile.close(); }
        }
        // A hidden or just-closed tab must also release its incomplete allocation.
        await new Promise(resolve => setTimeout(resolve, 12));
      }
      if (gl.getError() !== gl.NO_ERROR) throw Error('Texture upload failed');
      return staged;
    } catch {
      gl.deleteTexture(staged);
      return null;
    } finally {
      if (tileCanvas) tileCanvas.width = tileCanvas.height = 0;
    }
  }
  window.ArtHubStartup={stageLargeTexture,texture,fetch:fetchAsset,prime,imageBlob,canPrefetch,scheduleNext,afterIdle,holdHD,waitForQuiet,manualHD};
})();

