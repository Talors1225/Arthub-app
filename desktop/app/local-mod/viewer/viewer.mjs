import {importBundle,discoverModels} from './bundle.mjs?v=20261227-release1';
import {loadSpine,loadLive2D} from './runtimes.mjs?v=20261227-replay1';
import {normalizeLocalFiles,detectFatedModel,saveLocalFatedOverride} from '../../common/local-fated-bridge.mjs';
let fatedCatalogPromise=null;
const loadFatedCatalog=()=>fatedCatalogPromise||=fetch('../../bd2/fated/catalog.json').then(r=>r.ok?r.json():null).then(d=>d?.models||[]).catch(()=>[]);
function renderFatedBridge(match,entries){
  const host=$('importIssues')||$('importStatus');
  document.querySelector('.fated-bridge-btn')?.remove();
  if(!match?.model||!host)return;
  const btn=document.createElement('button');
  btn.type='button';btn.className='ctl fated-bridge-btn';
  btn.style.marginTop='8px';
  btn.textContent='带入互动 · '+match.model.name+'（'+match.matchedCount+' 个文件）';
  btn.onclick=async()=>{
    btn.disabled=true;
    try{
      await saveLocalFatedOverride(match.model.id,entries,match.model.name);
      const target=K.inWorkspace
        ? '../../?game=bd2&view=fated&id='+encodeURIComponent(match.model.id)
        : '../../bd2/fated/index.html?id='+encodeURIComponent(match.model.id)+'&localFated=1';
      if(K.inWorkspace)window.top.location.href=target;
      else window.location.href=target;
    }catch(error){status(error.message,true);btn.disabled=false;}
  };
  host.after(btn);
}
const K=window.SpineKit,$=id=>document.getElementById(id),stage=$('stage');
let canvas=$('canvas'),engine=null,activeBundle=null,bundle=null,models=[],selected=null,identity='',epoch=0,pending=null,exporting=false,renderFailed=false,gridPlaying=true;
const view={zoom:1,x:0,y:0,playing:true,speed:1},store=K.Store('local-mod-ui');
K.initTheme(store);K.bindThemePalette($('btnTheme'),store);
K.setUiIcon($('localSponsor'),'heart','支持');
const status=(text,error=false)=>{$('importStatus').textContent=text;$('importStatus').classList.toggle('error',error);};
function busy(value){$('importBusy').hidden=!value;}
function issues(messages){$('issuesList').replaceChildren(...messages.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));$('issuesBox').hidden=!messages.length;}
function showLibrary(open){
  if(open&&!$('gridView').classList.contains('open')){gridPlaying=view.playing;view.playing=false;K.closeToolPopup();openPanel(false);}
  if(!open&&!engine)return;
  $('gridView').classList.toggle('open',open);
  for(const id of ['stage','toolStrip','playbar','floatPanel'])$(id).inert=open;
  if(!open)view.playing=gridPlaying;
}
function openPanel(value){$('floatPanel').classList.toggle('open',value);K.refreshStageUI?.();}
function zoom(next){view.zoom=K.stageZoom.clamp(next);$('zPct').textContent=Math.round(view.zoom*100)+'%';}
function zoomAt(factor,x,y){
  const old=view.zoom,next=K.stageZoom.clamp(old*factor);
  if(next===old)return;
  const rect=canvas.getBoundingClientRect(),cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
  const ax=Number.isFinite(x)?x:cx,ay=Number.isFinite(y)?y:cy;
  const wx=(ax-cx-view.x)/old,wy=(ay-cy-view.y)/old;
  view.x=ax-cx-wx*next;view.y=ay-cy-wy*next;
  view.zoom=next;$('zPct').textContent=Math.round(next*100)+'%';
}
$('zIn').onclick=()=>zoomAt(K.stageZoom.step);$('zOut').onclick=()=>zoomAt(1/K.stageZoom.step);$('zPct').onclick=$('fit').onclick=()=>{view.x=view.y=0;zoom(1);};
$('gridClose').onclick=()=>showLibrary(false);
$('btnAnimTab').onclick=()=>openPanel(!$('floatPanel').classList.contains('open'));$('panel-close').onclick=()=>openPanel(false);
const ui=window.createInteractionViewerUI({
  animations:()=>engine?.animations||[],playback:()=>({ready:!!engine&&!renderFailed,key:identity,name:'',duration:0,time:0,loop:true,...engine?.playback(),playing:view.playing,speed:view.speed,canSeek:true}),
  setPlaying:playing=>{view.playing=playing;},setSpeed:speed=>{view.speed=speed;},setLoop:loop=>engine?.loop(loop),
  selectAnimation:async name=>{await engine.play(name,$('pbLoop').getAttribute('aria-pressed')!=='false');view.playing=true;},seek:time=>engine?.seek(time),canvas:()=>canvas,
  onError:error=>{K.toast(error.message||String(error),'err');},
  tools:{identity:()=>identity,editor:()=>engine?.editor||null,name:()=>selected?.name||'local-mod',reload:()=>selected&&loadModel(selected,activeBundle),openPanel,
    setExporting:value=>{exporting=value;},capture:state=>engine.capture(state),setBackground:()=>{},soundEnabled:()=>false,setSoundEnabled:()=>{},volume:()=>0,setVolume:()=>{},
    // A crop belongs to the imported model, not to one animation: switching
    // animations must keep the same framing.
    cropKey:({variant,name})=>[selected?.path || 'local-mod',variant,name,''],
    allKeys:()=>{
      const variant=new URLSearchParams(location.search).get('v')||'';
      return models.map(model=>[model.path,variant,model.name,'']);
    },
    drawableOrder:part=>part.index||0,
  },
});
// Game voice mappings and cloud catalog search do not describe local MOD files.
$('btnVoiceSettings').remove();$('btnGlobalSearch').remove();
K.initStageUI({canvas,refit:()=>{}});
$('btnStagePan').hidden=true;
stage.addEventListener('wheel',event=>{if(event.target!==canvas||exporting)return;event.preventDefault();zoomAt(K.stageZoom.wheel(event.deltaY),event.clientX,event.clientY);},{passive:false});
const pan=K.createStagePan({stage,button:$('btnStagePan'),accepts:target=>target===canvas,ready:()=>!!engine&&!exporting,move:(x,y)=>{view.x+=x;view.y+=y;},tap:()=>{}});
// Use the shared touch state machine instead of a second ad-hoc pinch handler.
K.bindPinch(stage,{
  ready:()=>!!engine&&!exporting,
  isChrome:target=>target!==canvas,
  isTap:()=>false,
  cancelDrag:()=>pan.cancel(),
  zoom:(factor,x,y)=>zoomAt(factor,x,y),
  pan:(dx,dy)=>{view.x+=dx;view.y+=dy;},
  fit:()=>{view.x=view.y=0;zoom(1);},
});
for(const name of ['gesturestart','gesturechange'])stage.addEventListener(name,event=>event.preventDefault(),{passive:false});
function renderModels(){
  const q=$('modSearch').value.toLocaleLowerCase(),fragment=document.createDocumentFragment();
  for(const model of models.filter(m=>(m.path+' '+m.name).toLocaleLowerCase().includes(q))){
    const button=document.createElement('button');button.dataset.model=model.path;button.className='mod-model'+(selected===model?' active':'');button.type='button';
    const name=document.createElement('strong'),type=document.createElement('span'),path=document.createElement('small');name.textContent=model.name;type.textContent=model.type==='spine'?'Spine '+model.version:'Live2D · Cubism 4';path.textContent=model.path;button.append(name,type,path);button.onclick=()=>loadModel(model);fragment.append(button);
  }
  $('modelList').replaceChildren(fragment);$('modelSection').hidden=!models.length;
}
$('modSearch').oninput=renderModels;
// 本地导入包里的通用视觉配置（filter.json / effects.json / arthub-visual.json / scene.json）自动识别
async function applyLocalVisualConfig(targetBundle,model){
  if(!targetBundle||!K.stageEffects)return;
  const names=['filter.json','effects.json','arthub-visual.json','visual.json','scene.json'];
  const dir=(model.path||'').split('/').slice(0,-1).join('/');
  const keys=[...targetBundle.files.keys()];
  const seen=new Set();
  const candidates=[];
  for(const n of names){if(dir)candidates.push(dir+'/'+n);candidates.push(n);}
  for(const cand of candidates){
    const hit=keys.find(k=>k.toLowerCase()===cand.toLowerCase());
    if(!hit||seen.has(hit))continue;
    seen.add(hit);
    try{
      const data=await targetBundle.json(hit);
      if(!data||typeof data!=='object')continue;
      const cfg=JSON.parse(JSON.stringify(data));
      const pickOverlay=o=>o&&typeof o==='object'&&!Array.isArray(o)?o:null;
      const ov=pickOverlay(cfg.overlay)||pickOverlay(cfg.visual&&cfg.visual.overlay)||pickOverlay(cfg.effects&&cfg.effects.overlay);
      if(ov&&ov.image){try{const rel=targetBundle.resolve(hit,ov.image);ov.url=targetBundle.url(rel);}catch{}}
      K.stageEffects.applyConfig(cfg,hit.split('/').pop());
      return;
    }catch{}
  }
}
async function loadModel(model,targetBundle=bundle){
  if(exporting){K.toast('请先结束导出');return;}
  pending?.abort();const sequence=++epoch,controller=pending=new AbortController();let candidate;
  busy(true);status('正在加载 '+model.name+'…');
  try{
    const nextCanvas=canvas.cloneNode(false);candidate=await (model.type==='spine'?loadSpine:loadLive2D)(targetBundle,model,nextCanvas,controller.signal,text=>{if(sequence===epoch)status(text);});
    if(sequence!==epoch){candidate.dispose();return;}
    const key=await K.contentKey(targetBundle.files.get(model.path));
    if(sequence!==epoch){candidate.dispose();return;}
    ui.tools.prepareLoad();pan.cancel();openPanel(false);const previous=engine,oldBundle=activeBundle;
    canvas.replaceWith(nextCanvas);canvas=nextCanvas;engine=candidate;candidate=null;activeBundle=targetBundle;selected=model;renderFailed=false;
    K.setWorkspaceSelection(model.path);
    identity=key;
    previous?.dispose();if(oldBundle&&oldBundle!==activeBundle&&oldBundle!==bundle)oldBundle.dispose();
    Object.assign(view,{zoom:1,x:0,y:0,playing:true,speed:1});gridPlaying=true;engine.setTools(ui.tools);ui.tools.sync();
    $('skinSelect').replaceChildren(...engine.skins.map(name=>new Option(name,name)));$('skinRow').hidden=engine.skins.length<2;
    $('skinSelect').onchange=()=>{engine.skin($('skinSelect').value);};
    $('gridClose').hidden=false;for(const id of ['zIn','zOut','zPct'])$(id).disabled=false;K.navigation.changed();zoom(1);
    $('status').textContent=model.name+' · '+(model.type==='spine'?'Spine '+model.version:'Live2D')+' · '+engine.animations.length+' 个动作';
    K.stageEffects?.flushModelSave?.();
    K.stageEffects?.resetForModel?.();
    K.stageEffects?.setModelKey?.('local::' + identity);
    K.stageEffects?.setActiveEngine?.(engine);
    K.stageEffects?.updateLayout?.();
    void applyLocalVisualConfig(targetBundle,model).then(()=>{ try{K.stageEffects?.restoreModelState?.();}catch(e){} });
    renderModels();showLibrary(false);engine.render(0,view);ui.refreshAnimations();issues(engine.warnings||[]);status('已加载 '+model.name+'，文件仅保留在本次页面会话。');
  }catch(error){candidate?.dispose();if(sequence===epoch){status(error.name==='AbortError'?'已取消加载':error.message,true);showLibrary(true);}}
  finally{if(sequence===epoch){pending=null;busy(false);}}
}
let sessionFiles = null;
async function importFiles(files, restore=null){
  if(!files.length)return;if(exporting){K.toast('请先结束导出');return;}
  pending?.abort();const sequence=++epoch;busy(true);status('正在识别本地文件…');let candidate;
  const isZip=list=>list.some(f=>/\.zip$/i.test(f.name));
  const incoming=[...files];
  // Importing a second unpacked folder appends to the current library instead
  // of silently replacing everything. A ZIP remains a single complete import.
  const prior=!restore&&sessionFiles&&!isZip(sessionFiles)&&!isZip(incoming)?sessionFiles:[];
  const selectedFiles=[...prior,...incoming];
  try{
    if(selectedFiles.length>1&&isZip(selectedFiles))throw Error('请选择一个完整 ZIP，或一组本地资源文件');
    const [fatedEntries,fatedCatalog]=await Promise.all([normalizeLocalFiles(selectedFiles).catch(()=>[]),loadFatedCatalog()]);
    const fatedMatch=detectFatedModel(fatedEntries,fatedCatalog);
    renderFatedBridge(fatedMatch,fatedEntries);
    candidate=await importBundle(selectedFiles);const result=await discoverModels(candidate);
    if(sequence!==epoch){candidate.dispose();return;}
    if(!result.models.length){
      if(fatedMatch.model){
        candidate.dispose();candidate=null;
        status('已识别到 '+fatedMatch.model.name+' 的 '+fatedMatch.matchedCount+' 个本地替换文件，点击下方按钮即可带入互动。');
        showLibrary(true);
        return;
      }
      throw Error(result.issues.join('\n')||'没有找到可用模型。请包含 .skel / Spine JSON、.atlas 和贴图，或完整的 .model3.json 资源。');
    }
    // The old model must not stay behind the newly opened library. This is
    // especially visible when the workspace restores the previous import.
    pan.cancel();ui.tools.prepareLoad();openPanel(false);
    engine?.dispose();engine=null;
    if(activeBundle&&activeBundle!==bundle)activeBundle.dispose();
    bundle?.dispose();bundle=null;activeBundle=null;selected=null;identity='';renderFailed=false;
    K.setWorkspaceSelection(null);$('status').textContent='请先导入本地立绘';
    for(const id of ['zIn','zOut','zPct'])$(id).disabled=true;$('gridClose').hidden=true;
    bundle=candidate;candidate=null;models=result.models;sessionFiles=Array.from(selectedFiles);issues(result.issues);renderModels();K.navigation.changed();status('识别到 '+models.length+' 套立绘，'+bundle.files.size+' 个文件。');
    if(!restore && models.length){
      await loadModel(models[0], bundle);
    }else{
      showLibrary(true);
    }
  }catch(error){candidate?.dispose();if(sequence===epoch)status(error.message,true);}
  finally{if(sequence===epoch)busy(false);}
}
if (K.inWorkspace) {
  K.localImportSession = () => sessionFiles && ({files:sessionFiles, model:selected?.path, library:$('gridView').classList.contains('open')});
  K.restoreLocalImport = saved => importFiles(saved.files,saved);
  window.frameElement.dispatchEvent(new Event('arthub-local-ready'));
}
window.__arthubConsumePendingFiles = () => {
  try {
    const pendingFiles = window.top && window.top.__arthubPendingLocalFiles;
    if (pendingFiles && pendingFiles.length) {
      window.top.__arthubPendingLocalFiles = null;
      importFiles(pendingFiles);
      return true;
    }
    const pendingDir = window.top && window.top.__arthubPendingVirtualFolder;
    if (pendingDir && pendingDir.host && Array.isArray(pendingDir.files) && pendingDir.files.length) {
      window.top.__arthubPendingVirtualFolder = null;
      loadVirtualFolder(pendingDir);
      return true;
    }
  } catch {}
  return false;
};
async function loadVirtualFolder(info) {
  busy(true);
  status('正在加载本地库：' + (info.name || '本地目录') + '（' + info.files.length + ' 个文件）…');
  try {
    const loaded = [];
    const base = info.host.replace(/\/$/, '');
    const concurrency = 12;
    let idx = 0;
    const worker = async () => {
      while (idx < info.files.length) {
        const rel = info.files[idx++];
        const encoded = rel.split('/').map(encodeURIComponent).join('/');
        const res = await fetch(base + '/' + encoded);
        if (!res.ok) continue;
        const blob = await res.blob();
        const fileName = rel.split('/').pop() || rel;
        const file = new File([blob], fileName, { type: blob.type });
        Object.defineProperty(file, 'relativePath', { value: rel });
        loaded.push(file);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, info.files.length) }, worker));
    if (!loaded.length) throw new Error('未能从该文件夹读取到可用资源文件');
    await importFiles(loaded);
  } catch (error) {
    status('加载本地文件夹失败：' + (error.message || String(error)), true);
    showLibrary(true);
  } finally {
    busy(false);
  }
}
window.__arthubConsumePendingFiles();
$('chooseFolder').onclick=()=>$('folderInput').click();$('chooseFiles').onclick=()=>$('filesInput').click();
for(const id of ['folderInput','filesInput'])$(id).onchange=event=>{const files=[...event.target.files];event.target.value='';importFiles(files);};
$('cancelLoad').onclick=()=>{pending?.abort();pending=null;++epoch;busy(false);status('已取消加载');};
Object.assign(K.navigation, {
  step(direction) {
    const index = models.indexOf(selected);
    if (models.length) loadModel(models[(index + direction + models.length) % models.length]);
  },
  canStep: () => models.length > 1,
  openLibrary: () => showLibrary(true),
});
$('clearFiles').onclick=()=>{pending?.abort();pending=null;++epoch;ui.tools.prepareLoad();openPanel(false);engine?.dispose();engine=null;if(activeBundle&&activeBundle!==bundle)activeBundle.dispose();bundle?.dispose();bundle=activeBundle=null;models=[];sessionFiles=null;selected=null;K.setWorkspaceSelection(null);identity='';busy(false);issues([]);renderModels();K.navigation.changed();for(const id of ['zIn','zOut','zPct'])$(id).disabled=true;$('gridClose').hidden=true;$('status').textContent='请先导入本地立绘';showLibrary(true);status('本地资源已关闭。');};
const drop=$('dropZone');drop.ondragover=event=>{event.preventDefault();drop.classList.add('drag-over');};drop.ondragleave=()=>drop.classList.remove('drag-over');
async function droppedEntries(items,fallback){
  const entries=[...items].map(item=>item.webkitGetAsEntry?.()).filter(Boolean);if(!entries.length)return [...fallback];const files=[];
  async function read(entry){if(files.length>=4096)throw Error('文件过多，请仅选择当前立绘');if(entry.isFile){const file=await new Promise((resolve,reject)=>entry.file(resolve,reject));Object.defineProperty(file,'relativePath',{value:entry.fullPath.replace(/^\//,'')});files.push(file);}else if(entry.isDirectory){const reader=entry.createReader();while(true){const children=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));if(!children.length)break;for(const child of children)await read(child);}}}
  for(const entry of entries)await read(entry);return files;
}
drop.ondrop=async event=>{event.preventDefault();drop.classList.remove('drag-over');try{await importFiles(await droppedEntries(event.dataTransfer.items,event.dataTransfer.files));}catch(error){status(error.message,true);}};
K.bindKeys({' ':()=>{if(engine)view.playing=!view.playing;},'f':()=>$('fit').click(),'F':()=>$('fit').click(),'g':()=>showLibrary(!$('gridView').classList.contains('open')),'G':()=>showLibrary(!$('gridView').classList.contains('open')),'Escape':()=>{K.closeToolPopup();openPanel(false);},'+':()=>zoom(view.zoom*K.stageZoom.step),'-':()=>zoom(view.zoom/K.stageZoom.step)});
showLibrary(true);
let last=performance.now();function frame(now){requestAnimationFrame(frame);const dt=Math.min(.1,(now-last)/1000);last=now;if(engine&&!exporting&&!document.hidden&&!renderFailed&&!$('gridView').classList.contains('open'))try{engine.render(dt,view);}catch(error){renderFailed=true;status('绘制失败：'+error.message,true);showLibrary(true);}ui.update();ui.tools.update();}requestAnimationFrame(frame);
window.addEventListener('pagehide',()=>{pending?.abort();engine?.dispose();if(activeBundle&&activeBundle!==bundle)activeBundle.dispose();bundle?.dispose();});
