(() => {
  'use strict';
  const K = window.SpineKit;
  let adapter, editor;
  const cache = new Map();
  const prefix = 'arthub.crop.v1:';
  const finite = b => b && [b.minX,b.minY,b.maxX,b.maxY].every(Number.isFinite) && b.maxX > b.minX && b.maxY > b.minY;
  const key = (action) => {
    const id = adapter?.key(action);
    return id ? prefix + location.pathname.replace(/\/index\.html$/, '/') + ':' + JSON.stringify(id) : null;
  };
  const inactive = new Map();
  function setInactive(id, value) {
    inactive.set(id, value);
    try {
      if (value) localStorage.setItem(id + ':inactive', '1');
      else localStorage.removeItem(id + ':inactive');
    } catch {}
  }
  let hasEntries = true;
  try { hasEntries = Object.keys(localStorage).some(name => name.startsWith(prefix)); } catch {}
  window.addEventListener('storage', event => {
    if (event.key && !event.key.startsWith(prefix)) return;
    cache.clear(); inactive.clear(); hasEntries = true;
  });
  function stageFrame() {
    return !editor && hasEntries ? saved() : null;
  }
  function clipGL(gl, canvas, frame, scale, x, y) {
    const left = Math.floor(canvas.width / 2 + x + frame.minX * scale);
    const bottom = Math.floor(canvas.height / 2 + y + frame.minY * scale);
    const right = Math.ceil(canvas.width / 2 + x + frame.maxX * scale);
    const top = Math.ceil(canvas.height / 2 + y + frame.maxY * scale);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(left, bottom, right - left, top - bottom);
  }
  function saved(action, includeInactive = false) {
    const id = key(action);
    if (!id) return null;
    if (!inactive.has(id)) {
      try { inactive.set(id, localStorage.getItem(id + ':inactive') === '1'); } catch {}
    }
    if (!includeInactive && inactive.get(id)) return null;
    if (!cache.has(id)) {
      try { const b = JSON.parse(localStorage.getItem(id)); cache.set(id, finite(b) ? b : null); }
      catch { cache.set(id, null); }
    }
    return cache.get(id);
  }
  function store(id, bounds) {
    if (bounds) hasEntries = true;
    setInactive(id, false);
    cache.set(id, bounds);
    try { if (bounds) localStorage.setItem(id,JSON.stringify(bounds)); else localStorage.removeItem(id); } catch {}
  }
  function partsId(parts) {
    return prefix + location.pathname.replace(/\/index\.html$/, '/') + ':' + JSON.stringify(parts);
  }
  const cssURL = new URL('./custom-crop.css?v=20261207-crop-size2', document.currentScript.src).href;
  const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));
  function attach(buttonHost, onChange, prepare) {
    if (!adapter || buttonHost.querySelector('[data-custom-crop]')) return;
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.customCrop = '';
    const sync = () => { button.textContent = saved() ? '调整自定义裁切' : '自定义裁切'; };
    sync();
    button.onclick = async () => {
      try { await prepare?.(); await open(() => { sync(); onChange?.(); }); }
      catch (error) { K.toast(error.message,'err'); }
    };
    buttonHost.prepend(button);
  }
  function finish(applied = false) {
    if (!editor) return;
    const e = editor; editor = null;
    cancelAnimationFrame(e.tick);
    try { e.session?.dispose?.(); } finally {
      const win = e.dialog.ownerDocument?.defaultView;
      e.dialog.close(); e.dialog.remove();
      try { win?.scrollTo(0, 0); } catch {}
      if (e.id === key()) {
        if (adapter?.view) K.framing.refresh();
        else if (applied) K.stageFitControl?.()?.click();
        if (applied && K.workspacePhone?.matches) K.closeToolPopup?.();
      }
      e.onChange?.();
    }
  }
  // Convert one displayed source rectangle to the canonical export coordinate system.
  function toWorld(r,b,down) {
    const x = f => b.minX + f * (b.maxX - b.minX);
    const y = f => down ? b.minY + f * (b.maxY-b.minY) : b.maxY - f * (b.maxY-b.minY);
    return {...(b.rotation ? {rotation:b.rotation} : {}),minX:x(r.l),maxX:x(r.r),minY:y(down ? r.t : r.b),maxY:y(down ? r.b : r.t)};
  }
  function toUnit(w,b,down) {
    const x = v => (v-b.minX)/(b.maxX-b.minX);
    const y = v => down ? (v-b.minY)/(b.maxY-b.minY) : (b.maxY-v)/(b.maxY-b.minY);
    return {l:x(w.minX),r:x(w.maxX),t:y(down ? w.minY : w.maxY),b:y(down ? w.maxY : w.minY)};
  }
  function aspectValue(e) {
    if (e.aspect === 'original') return (e.domain.maxX-e.domain.minX)/(e.domain.maxY-e.domain.minY);
    if (e.aspect === 'custom') return e.customRatio > 0 ? e.customRatio : 0;
    const match = String(e.aspect || '').match(/^(\d+):(\d+)$/);
    return match ? Number(match[1]) / Number(match[2]) : 0;
  }
  function unitAspect(e) {
    const a = aspectValue(e);
    if (!a) return 0;
    return a * (e.domain.maxY-e.domain.minY) / (e.domain.maxX-e.domain.minX);
  }
  function applyAspect() {
    const e = editor;
    if (!e || !e.domain || !finite(e.world)) return;
    const ua = unitAspect(e);
    if (!ua) return;
    const r = toUnit(e.world, e.domain, e.down);
    let w = r.r-r.l, h = r.b-r.t;
    if (w/h > ua) w = h*ua; else h = w/ua;
    const minW = Math.min(.15, 30/e.sheet.clientWidth), minH = minW/ua;
    w = Math.max(w, minW); h = Math.max(h, minH);
    if (w > 1) { w = 1; h = w/ua; }
    if (h > 1) { h = 1; w = h*ua; }
    const cx = Math.max(w/2, Math.min(1-w/2, (r.l+r.r)/2));
    const cy = Math.max(h/2, Math.min(1-h/2, (r.t+r.b)/2));
    e.world = toWorld({l:cx-w/2,r:cx+w/2,t:cy-h/2,b:cy+h/2}, e.domain, e.down);
    e.aspectApplied = true;
  }
  function paint(source, sourceRect, domain, down = false) {
    const e = editor;
    if (!e || !finite(domain)) return;
    if (e.id !== key()) { finish(); return; }
    const {x,y,w,h} = sourceRect;
    if (!(w > 0 && h > 0)) return;
    if (!e.world) e.world = toWorld({l:.1,r:.9,t:.1,b:.9},domain,down);
    e.domain = domain; e.down = down;
    if (e.aspect !== 'free' && !e.aspectApplied) applyAspect();
    const r = toUnit(e.world,domain,down);
    const clip = e.preview ? r : {l:0,r:1,t:0,b:1};
    const sw = w*(clip.r-clip.l), sh = h*(clip.b-clip.t);
    const fit = Math.min(e.space.clientWidth/sw,e.space.clientHeight/sh);
    if (!(fit > 0)) return;
    const cw = Math.max(1,Math.round(sw*fit)), ch = Math.max(1,Math.round(sh*fit));
    const density = Math.min(e.dialog.ownerDocument.defaultView.devicePixelRatio || 1, 2);
    const pw=Math.max(1,Math.round(cw*density)), ph=Math.max(1,Math.round(ch*density));
    if (e.canvas.width !== pw || e.canvas.height !== ph) { e.canvas.width=pw; e.canvas.height=ph; }
    e.sheet.style.width=cw+'px'; e.sheet.style.height=ch+'px';
    const ctx=e.canvas.getContext('2d'); ctx.clearRect(0,0,pw,ph);
    ctx.drawImage(source,x+w*clip.l,y+h*clip.t,sw,sh,0,0,pw,ph);
    Object.assign(e.box.style,{left:r.l*100+'%',top:r.t*100+'%',width:(r.r-r.l)*100+'%',height:(r.b-r.t)*100+'%'});
    e.box.hidden=e.preview;
    const cwWorld = Math.round(e.world.maxX-e.world.minX), chWorld = Math.round(e.world.maxY-e.world.minY);
    e.status.textContent = cwWorld+' × '+chWorld+' 原画单位';
    if (e.inputW && e.dialog.ownerDocument.activeElement !== e.inputW) e.inputW.value = String(cwWorld);
    if (e.inputH && e.dialog.ownerDocument.activeElement !== e.inputH) e.inputH.value = String(chWorld);
    e.apply.disabled=false;
  }
  function present(canvas) {
    if (!editor || !adapter.view || !canvas.width) return;
    const v=adapter.view(); if (!v) return;
    const rect=canvas.getBoundingClientRect(), area=K.stageViewArea(canvas);
    const w=area.pixelWidth,h=area.pixelHeight;
    const cx=(area.offsetX-v.x)/v.scale, cy=(area.offsetY-v.y)/v.scale;
    paint(canvas,{x:(area.left-rect.left)*canvas.width/rect.width,y:(area.top-rect.top)*canvas.height/rect.height,w,h},
      {minX:cx-w/(2*v.scale),maxX:cx+w/(2*v.scale),minY:cy-h/(2*v.scale),maxY:cy+h/(2*v.scale)});
  }
  async function open(onChange) {
    if (editor) return;
    adapter?.prepare?.();
    const id=key(); if (!id || (adapter.view && !adapter.view())) throw Error('请先加载立绘和动作');
    const doc=K.inWorkspace ? parent.document : document;
    if (!doc.querySelector('link[data-crop-style]')) {
      const link=doc.createElement('link');link.rel='stylesheet';link.href=cssURL;link.dataset.cropStyle='';doc.head.append(link);
    }
    const dialog=doc.createElement('dialog');
    dialog.className='art-crop-editor';dialog.setAttribute('aria-label','自定义裁切');
    dialog.innerHTML='<header><strong>自定义裁切</strong><select data-aspect aria-label="裁切比例"><option value="free">自由比例</option><option value="16:9">16:9</option><option value="9:16">9:16</option><option value="4:3">4:3</option><option value="3:4">3:4</option><option value="1:1">1:1</option><option value="original">原图比例</option></select><button type="button" data-size-toggle aria-pressed="false">自定义尺寸</button><button type="button" data-close autofocus>取消</button></header><div class="art-crop-size-bar" data-size-bar hidden><label>宽<input type="number" data-w min="1" step="1" inputmode="numeric" enterkeyhint="done" aria-label="裁切宽度"></label><span class="art-crop-x" aria-hidden="true">×</span><label>高<input type="number" data-h min="1" step="1" inputmode="numeric" enterkeyhint="done" aria-label="裁切高度"></label><label class="art-crop-lock"><input type="checkbox" data-lock-ratio> 锁定比例</label><button type="button" data-center>居中</button></div><main><div class="art-crop-sheet"><canvas></canvas><div class="art-crop-box" aria-label="移动裁切框"></div></div></main><footer><small role="status">正在读取画面…</small><label data-all-wrap hidden><input type="checkbox" data-all> 应用到全部立绘</label><button type="button" data-reset>恢复默认</button><button type="button" data-preview>预览成片</button><button type="button" data-apply disabled>应用裁切</button></footer>';
    doc.body.append(dialog);
    const q=s=>dialog.querySelector(s);
    const e=editor={id,dialog,onChange,space:q('main'),canvas:q('canvas'),sheet:q('.art-crop-sheet'),box:q('.art-crop-box'),status:q('small'),apply:q('[data-apply]'),inputW:q('[data-w]'),inputH:q('[data-h]'),lockRatio:q('[data-lock-ratio]'),world:saved(undefined, true),preview:false,aspect:'free',customRatio:0};
    try { e.aspect = localStorage.getItem(id + ':aspect') || 'free'; } catch {}
    if (e.aspect === 'custom') e.aspect = 'free';
    q('[data-aspect]').value = e.aspect;
    const sizeBar = q('[data-size-bar]'), sizeToggle = q('[data-size-toggle]');
    sizeToggle.onclick = () => {
      const openBar = sizeBar.hidden;
      sizeBar.hidden = !openBar;
      sizeToggle.setAttribute('aria-pressed', String(openBar));
      if (openBar && finite(e.world)) {
        e.inputW.value = String(Math.round(e.world.maxX - e.world.minX));
        e.inputH.value = String(Math.round(e.world.maxY - e.world.minY));
      }
    };
    const applyCustomSize = (changed) => {
      if (!e.domain || !finite(e.world)) return;
      const domW = e.domain.maxX - e.domain.minX, domH = e.domain.maxY - e.domain.minY;
      const minWorldW = Math.max(1, domW * Math.min(.15, 30 / Math.max(1, e.sheet.clientWidth || 300)));
      const minWorldH = Math.max(1, domH * Math.min(.15, 30 / Math.max(1, e.sheet.clientHeight || 300)));
      let w = Number(e.inputW.value), h = Number(e.inputH.value);
      const curW = e.world.maxX - e.world.minX, curH = e.world.maxY - e.world.minY;
      if (!(w > 0)) w = curW;
      if (!(h > 0)) h = curH;
      const locked = e.lockRatio.checked || e.aspect !== 'free';
      const ratio = e.aspect !== 'free' ? aspectValue(e) : (e.customRatio > 0 ? e.customRatio : (curW / curH));
      if (locked && ratio > 0) {
        if (changed === 'w') { h = w / ratio; e.inputH.value = String(Math.round(h)); }
        else if (changed === 'h') { w = h * ratio; e.inputW.value = String(Math.round(w)); }
      }
      w = clamp(w, minWorldW, domW);
      h = clamp(h, minWorldH, domH);
      if (locked && ratio > 0) {
        if (w / h > ratio) w = h * ratio; else h = w / ratio;
      }
      const cx = clamp((e.world.minX + e.world.maxX) / 2, e.domain.minX + w / 2, e.domain.maxX - w / 2);
      const cy = clamp((e.world.minY + e.world.maxY) / 2, e.domain.minY + h / 2, e.domain.maxY - h / 2);
      e.world = { ...(e.domain.rotation ? { rotation: e.domain.rotation } : {}), minX: cx - w / 2, maxX: cx + w / 2, minY: cy - h / 2, maxY: cy + h / 2 };
      if (!locked && e.aspect !== 'free') { e.aspect = 'free'; q('[data-aspect]').value = 'free'; }
      if (e.lockRatio.checked && e.aspect === 'free') { e.customRatio = w / h; e.aspect = 'custom'; }
    };
    e.inputW.addEventListener('change', () => applyCustomSize('w'));
    e.inputH.addEventListener('change', () => applyCustomSize('h'));
    for (const inp of [e.inputW, e.inputH]) {
      inp.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); applyCustomSize(inp === e.inputW ? 'w' : 'h'); inp.blur(); }
      });
      inp.addEventListener('blur', () => {
        setTimeout(() => {
          const active = doc.activeElement;
          if (active !== e.inputW && active !== e.inputH) {
            try { doc.defaultView?.scrollTo(0, 0); } catch {}
          }
        }, 60);
      });
    }
    e.lockRatio.onchange = () => {
      if (e.lockRatio.checked && finite(e.world)) {
        if (e.aspect === 'free') {
          e.customRatio = (e.world.maxX - e.world.minX) / (e.world.maxY - e.world.minY);
          e.aspect = 'custom';
        }
      } else if (e.aspect === 'custom') {
        e.aspect = 'free'; e.customRatio = 0;
      }
    };
    q('[data-center]').onclick = () => {
      if (!e.domain || !finite(e.world)) return;
      const w = e.world.maxX - e.world.minX, h = e.world.maxY - e.world.minY;
      const cx = (e.domain.minX + e.domain.maxX) / 2, cy = (e.domain.minY + e.domain.maxY) / 2;
      e.world = { ...(e.domain.rotation ? { rotation: e.domain.rotation } : {}), minX: cx - w / 2, maxX: cx + w / 2, minY: cy - h / 2, maxY: cy + h / 2 };
    };
    if (adapter?.allKeys?.().length > 1) q('[data-all-wrap]').hidden = false;
    const clean=() => finish();
    dialog.addEventListener('cancel',ev=>{ev.preventDefault();clean();});
    q('[data-close]').onclick=clean;
    q('[data-reset]').onclick=()=>{store(id,null);finish(true);};
    e.apply.onclick=()=>{
      if (!finite(e.world)) return;
      if (q('[data-all]').checked && adapter?.allKeys) {
        for (const parts of adapter.allKeys()) store(partsId(parts), {...e.world});
      } else store(id, {...e.world});
      finish(true);
    };
    q('[data-preview]').onclick=ev=>{e.preview=!e.preview;ev.currentTarget.textContent=e.preview?'返回调整':'预览成片';};
    q('[data-aspect]').onchange=ev=>{
      e.aspect=ev.target.value;
      e.customRatio=0;
      if (e.lockRatio) e.lockRatio.checked = e.aspect !== 'free';
      try { localStorage.setItem(id + ':aspect', e.aspect); } catch {}
      applyAspect();
    };
    for(const corner of ['lt','rt','lb','rb','t','b','l','r']){
      const handle=doc.createElement('span');handle.dataset.corner=corner;e.box.append(handle);
    }
    let drag;
    e.box.onpointerdown=ev=>{
      if(drag || ev.button!==0 || !e.domain || e.preview)return;
      ev.preventDefault();
      const rect=e.sheet.getBoundingClientRect();
      drag={id:ev.pointerId,x:ev.clientX,y:ev.clientY,width:rect.width,height:rect.height,corner:ev.target.dataset.corner,box:toUnit(e.world,e.domain,e.down)};
      e.box.setPointerCapture(ev.pointerId);
    };
    e.box.onpointermove=ev=>{
      if (!drag || drag.id!==ev.pointerId)return;
      const r={...drag.box}, dx=(ev.clientX-drag.x)/drag.width,dy=(ev.clientY-drag.y)/drag.height;
      const minW=Math.min(.15,30/drag.width),minH=Math.min(.15,30/drag.height);
      const hasL=drag.corner?.includes('l'),hasR=drag.corner?.includes('r');
      const hasT=drag.corner?.includes('t'),hasB=drag.corner?.includes('b');
      if (!drag.corner) {
        const mx=clamp(dx,-r.l,1-r.r),my=clamp(dy,-r.t,1-r.b);r.l+=mx;r.r+=mx;r.t+=my;r.b+=my;
      } else {
        if (hasL)r.l=clamp(r.l+dx,0,r.r-minW);else if (hasR)r.r=clamp(r.r+dx,r.l+minW,1);
        if (hasT)r.t=clamp(r.t+dy,0,r.b-minH);else if (hasB)r.b=clamp(r.b+dy,r.t+minH,1);
        const ua=unitAspect(e);
        if (ua) {
          const corner=hasL||hasR ? hasT||hasB : false;
          if (corner) {
            const w0=r.r-r.l,h0=r.b-r.t;
            const px=Math.abs(dx)*drag.width,py=Math.abs(dy)*drag.height;
            let w=w0,h=h0;
            if (px>=py) h=w/ua; else w=h*ua;
            if (hasL)r.l=r.r-w;else r.r=r.l+w;
            if (hasT)r.t=r.b-h;else r.b=r.t+h;
          } else if (hasL||hasR) {
            const w=r.r-r.l,h=w/ua,c=(r.t+r.b)/2;
            r.t=c-h/2;r.b=c+h/2;
          } else if (hasT||hasB) {
            const h=r.b-r.t,w=h*ua,c=(r.l+r.r)/2;
            r.l=c-w/2;r.r=c+w/2;
          }
          let w=r.r-r.l,h=r.b-r.t;
          if (w>1){w=1;h=w/ua;} if(h>1){h=1;w=h/ua;}
          if (w<minW){w=minW;h=w/ua;} if(h<minH){h=minH;w=h*ua;}
          const cx=clamp((r.l+r.r)/2,w/2,1-w/2),cy=clamp((r.t+r.b)/2,h/2,1-h/2);
          r.l=cx-w/2;r.r=cx+w/2;r.t=cy-h/2;r.b=cy+h/2;
        }
      }
      e.world=toWorld(r,e.domain,e.down);
    };
    e.box.onlostpointercapture=e.box.onpointerup=e.box.onpointercancel=()=>{drag=null;};
    try {
      dialog.showModal();
      if (adapter.capture) {
        // Let the live renderer restore its uncropped camera before capturing a new editing surface.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (editor !== e) return;
        const session=await adapter.capture(); if(editor!==e){session.dispose();return;} e.session=session;
        const start=performance.now();
        let last=-Infinity;
        const loop=now=>{
          if(editor!==e)return;
          try {
            if(now-last>=50) {
              last=now;
              const {canvas,bounds,down}=session.frame((now-start)/1000);
              paint(canvas,{x:0,y:0,w:canvas.width,h:canvas.height},bounds,down);
            }
            if(editor===e)e.tick=requestAnimationFrame(loop);
          } catch(err){finish();K.toast(err.message,'err');}
        };
        e.tick=requestAnimationFrame(loop);
      } else {
        K.framing.refresh();
      }
    } catch(err){finish();throw err;}
  }
  window.addEventListener('pagehide',() => finish());
  K.crop={configure(config){adapter=config;},saved,stageFrame,clipGL,attach,open,present,useOriginal(){const id=key();if(id)setInactive(id,true);},get originalForCurrent(){return !!adapter?.view && (!!editor || !!stageFrame());},get editing(){return !!editor;},get available(){return !!key() && (!adapter.view || !!adapter.view());}};
})();