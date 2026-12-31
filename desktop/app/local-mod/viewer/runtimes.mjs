import {liveDefinition} from './bundle.mjs?v=20261227-release1';
const K=window.SpineKit;
let runtimeQueue=Promise.resolve();
async function spineRuntime(version){
  const minor=version.split('.').slice(0,2).join('.');
  runtimeQueue=runtimeQueue.catch(()=>{}).then(async()=>{
    const file=minor==='4.1'?'spine-webgl.js':'spine-webgl-'+minor+'.js',url=minor==='3.8'?'../../common/vendor/spine-player.js':'../../common/vendor/'+file;
    if(!await K.loadSpineVersion(minor,[url]))throw Error('Spine '+minor+' 运行库无法加载');
    const ns=K.spineNS[minor];if(ns.webgl)Object.assign(ns,ns.webgl);return ns;
  });return runtimeQueue;
}
function image(url,signal){return new Promise((resolve,reject)=>{
  const img=new Image();const cancel=()=>{img.src='';reject(new DOMException('已取消加载','AbortError'));};
  if(signal.aborted)return cancel();signal.addEventListener('abort',cancel,{once:true});
  img.onload=()=>{signal.removeEventListener('abort',cancel);resolve(img);};img.onerror=()=>{signal.removeEventListener('abort',cancel);reject(Error('贴图无法解码'));};img.src=url;
});}
const check=signal=>{if(signal.aborted)throw new DOMException('已取消加载','AbortError');};
function resize(canvas,maxBuffer=4096){const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight),cap=Math.max(2048,Number(maxBuffer)||4096),density=Math.min(Math.max(2,devicePixelRatio||1),cap/Math.max(w,h)),pw=Math.round(w*density),ph=Math.round(h*density);if(canvas.width!==pw)canvas.width=pw;if(canvas.height!==ph)canvas.height=ph;return {w,h,density};}
function stageFrame(canvas){
  const area=K.stageViewArea(canvas),rect=canvas.getBoundingClientRect(),pill=document.getElementById('status'),info=pill?.getBoundingClientRect(),bottom=area.top+area.height;
  const top=info?.height&&info.top<rect.top+rect.height*.3&&getComputedStyle(pill).opacity!=='0'?Math.max(area.top,info.bottom+10):area.top;
  return {left:area.left-rect.left,top:top-rect.top,width:area.width,height:Math.max(100,bottom-top)};
}
import {interactionTransform} from './interaction-transforms.mjs';
export async function loadSpine(bundle,model,canvas,signal,onProgress){
  const hitTransform=interactionTransform(model.path);
  const ns=await spineRuntime(model.version);check(signal);
  const context=K.createGL(canvas,ns);if(!context)throw Error('无法创建 WebGL，请开启浏览器硬件加速');
  const {mgl,renderer}=context,gl=mgl.gl,maxBuffer=Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)||4096,gl.getParameter(gl.MAX_TEXTURE_SIZE)||4096,8192),atlasText=await bundle.files.get(model.atlas).text(),legacy=model.version.startsWith('3.8.'),is43=model.version.startsWith('4.3.');
  let atlas=legacy?new ns.TextureAtlas(atlasText,()=>({setFilters(){},setWraps(){},getImage:()=>({width:1,height:1})})):new ns.TextureAtlas(atlasText);
  let disposed=false,tools,lastView,lastFrame;const textures=[];
  const dispose=()=>{if(disposed)return;disposed=true;for(const texture of textures)texture.dispose();renderer.dispose();try{gl.getExtension('WEBGL_lose_context')?.loseContext();}catch{}};
  try{
    const linearFilter=ns.TextureFilter?.Linear??9729;
    const pageTextures=new Map();for(let i=0;i<atlas.pages.length;i++){
      const page=atlas.pages[i],file=bundle.resolve(model.atlas,page.name);onProgress('正在读取贴图 '+(i+1)+' / '+atlas.pages.length);
      const img=await image(bundle.url(file),signal);check(signal);
      const texture=new ns.GLTexture(mgl,img,false);textures.push(texture);pageTextures.set(page.name,texture);if(!legacy){page.texture=texture;page.setTexture(texture);}
      try{texture.setFilters(linearFilter,linearFilter);}catch{}
    }
    if(legacy){atlas=new ns.TextureAtlas(atlasText,name=>pageTextures.get(name));for(const page of atlas.pages){page.pma=true;try{page.texture?.setFilters(linearFilter,linearFilter);}catch{}}}
    const loader=new ns.AtlasAttachmentLoader(atlas),reader=model.format==='json'?new ns.SkeletonJson(loader):new ns.SkeletonBinary(loader);
    const skeletonInput=model.format==='json'?(K.sanitizeSpineJson?K.sanitizeSpineJson(structuredClone(model.json)):model.json):new Uint8Array(await bundle.files.get(model.path).arrayBuffer());
    const data=reader.readSkeletonData(skeletonInput);check(signal);
    const skeleton=new ns.Skeleton(data);
    if(typeof skeleton.setToSetupPose==='function')skeleton.setToSetupPose();else skeleton.setupPose?.();
    // 若存在非 default 皮肤（如默认表情皮肤），自动应用以免角色无脸
    const nonDefaultSkins=data.skins.filter(s=>s.name&&s.name!=='default');
    if(nonDefaultSkins.length){
      const initSkin=nonDefaultSkins.find(s=>/^(normal|default_?1|idle|face_?0?1|0?1|a|happy|smile|stand)/i.test(s.name))||nonDefaultSkins[0];
      try{skeleton.setSkinByName(initSkin.name);if(typeof skeleton.setSlotsToSetupPose==='function')skeleton.setSlotsToSetupPose();else skeleton.setupPose?.();}catch{}
    }
    const state=new ns.AnimationState(new ns.AnimationStateData(data));state.data.defaultMix=.15;
    const animations=data.animations.map(a=>({name:a.name,duration:a.duration}));
    const first=animations.find(a=>/^(idle|normal|loop|default)$/i.test(a.name))||animations.find(a=>/^idle/i.test(a.name))||animations[0];if(first)state.setAnimation(0,first.name,true);
    state.apply(skeleton);skeleton.updateWorldTransform(ns.Physics?.update);
    // 自动隐藏外围纯黑大遮罩框（如 BK/FR/Black 等），防止撑大取景边界导致立绘缩成中间一小块
    const matteRe=/^(bk\d*|bk_side\d*|bk_ud\d*|fr|fr\s*\(1013\)|black|black_blur|b_bg_black\d*|heikuang|id1_fr.*)$/i;
    const matteSaved=[];
    for(const slot of skeleton.slots){
      const sname=slot?.data?.name||'';
      const spose=slot.appliedPose||slot.pose||slot;
      const satt=spose.attachment??slot.attachment;
      if(matteRe.test(sname)&&satt){
        const sc=spose.color||slot.color;
        matteSaved.push([slot,satt,sc?sc.a:1]);
        if(typeof slot.setAttachment==='function')slot.setAttachment(null);
        else if(slot.pose)slot.pose.attachment=null;
      }
    }
    let bounds=K.measureBounds(skeleton,ns);
    if(!bounds||![bounds.minX,bounds.minY,bounds.maxX,bounds.maxY].every(Number.isFinite)||bounds.maxX-bounds.minX<1||bounds.maxY-bounds.minY<1){
      for(const [slot,att,a] of matteSaved){
        if(typeof slot.setAttachment==='function')slot.setAttachment(att);
        else if(slot.pose)slot.pose.attachment=att;
        const sc=(slot.appliedPose||slot.pose||slot).color;
        if(sc)sc.a=a;
      }
      bounds=K.measureBounds(skeleton,ns);
    }
    if(!bounds||![bounds.minX,bounds.minY,bounds.maxX,bounds.maxY].every(Number.isFinite))throw Error('模型没有可显示的部件');
    if(bounds.maxX-bounds.minX<1||bounds.maxY-bounds.minY<1)throw Error('模型的显示范围为空');
    const layer={skeleton,data,state,atlas},layers=[layer];
    // The CrossCore camera is animated inside the skeleton, separately
    // from stage pan/zoom. Apply the same pose delta in both directions.
    const joint=skeleton.findBone('jt'),actor=skeleton.findBone('all2');
    const camera=joint?.parent?.data?.name==='jt1' ? (actor?.parent===joint?actor:joint) : null;
    const camPose=camera&&(camera.appliedPose||camera);
    const reference=camPose && {a:camPose.a,b:camPose.b,c:camPose.c,d:camPose.d,
      worldX:camPose.worldX,worldY:camPose.worldY};
    function transformPoint(point,from,to){
      const f=from&&(from.appliedPose||from),t=to&&(to.appliedPose||to);
      if(!f||!t)return point;
      const det=f.a*f.d-f.b*f.c;
      if(!Number.isFinite(det)||Math.abs(det)<1e-8)return null;
      const x=point.x-f.worldX,y=point.y-f.worldY;
      const u=(f.d*x-f.b*y)/det,v=(f.a*y-f.c*x)/det;
      return {x:t.a*u+t.b*v+t.worldX,y:t.c*u+t.d*v+t.worldY};
    }
    function projectCamera(x,y){
      const p=transformPoint({x,y},reference,camera);
      return p&&project(p.x,p.y);
    }
    function world(x,y){const frame=K.crop.stageFrame() || bounds;const f=lastFrame||stageFrame(canvas),cw=frame.maxX-frame.minX,ch=frame.maxY-frame.minY,unit=(K.stageFitUnits?K.stageFitUnits(f.width,f.height,cw,ch,{containPadding:1/1.06,coverMinAspect:1.15}):Math.max(cw/f.width,ch/f.height)*1.06)/lastView.zoom;return {x:(frame.minX+frame.maxX)/2+(x-(f.left+f.width/2)-lastView.x)*unit,y:(frame.minY+frame.maxY)/2-(y-(f.top+f.height/2)-lastView.y)*unit};}
    function project(x,y){const a=world(0,0),b=world(canvas.clientWidth,canvas.clientHeight);return {x:(x-a.x)/(b.x-a.x)*canvas.clientWidth,y:(y-a.y)/(b.y-a.y)*canvas.clientHeight};}
    const editor=window.createInteractionSpineEditor({layers,ns,project,unproject:world});
    const api={type:'spine',canvas,editor,animations,skins:data.skins.map(s=>s.name),warnings:[],
      // 互动点位：若外部未提供 prefab.render 变换（如网站原文件 ZIP），
      // 场景矩形点位位于 Unity 1920x1080 画布中心坐标系 [-960..960]x[-540..540]，
      // 自动按当前骨架包围盒中心与 16:9 比例映射；若提供了 render 变换则做精确逆变换。
      projectHit(x,y,render=hitTransform){
        if(disposed||!lastView)return null;
        if(render&&Number.isFinite(render.scaleX)&&render.scaleX!==0){
          const rx=Number(render.x||0),ry=Number(render.y||0),sy=Number(render.scaleY||render.scaleX);
          return projectCamera((x-rx)/render.scaleX,(y-ry)/sy);
        }
        const bx=(bounds.minX+bounds.maxX)/2,by=(bounds.minY+bounds.maxY)/2;
        const bw=bounds.maxX-bounds.minX,bh=bounds.maxY-bounds.minY;
        const scale=Math.min(bw/1920,bh/1080);
        return projectCamera(bx+x*scale,by+y*scale);
      },
      projectHitScale(render){
        if(disposed||!lastView)return 1;
        const a=this.projectHit(0,0,render),b=this.projectHit(1,0,render);
        return a&&b?Math.hypot(b.x-a.x,b.y-a.y):1;
      },
      hitAt(clientX,clientY,render=hitTransform){
        if(disposed||!lastView)return null;
        const rect=canvas.getBoundingClientRect();
        if(rect.width<=0||rect.height<=0)return null;
        try{
          const p=transformPoint(world((clientX-rect.left)*canvas.clientWidth/rect.width,
            (clientY-rect.top)*canvas.clientHeight/rect.height),camera,reference);
          if(!p)return null;
          if(render&&Number.isFinite(render.scaleX)&&render.scaleX!==0){
            const rx=Number(render.x||0),ry=Number(render.y||0),sy=Number(render.scaleY||render.scaleX);
            return {x:p.x*render.scaleX+rx,y:p.y*sy+ry};
          }
          const bx=(bounds.minX+bounds.maxX)/2,by=(bounds.minY+bounds.maxY)/2;
          const bw=bounds.maxX-bounds.minX,bh=bounds.maxY-bounds.minY;
          const scale=Math.min(bw/1920,bh/1080)||1;
          return {x:(p.x-bx)/scale,y:(p.y-by)/scale};
        }catch{return null;}
      },
      setTools(value){tools=value;},dispose,
      play(name,loop=true){if(!data.findAnimation(name))throw Error('动画不存在');state.setAnimation(0,name,loop);if(!loop&&first?.name&&first.name!==name)state.addAnimation(0,first.name,true,0);},
      loop(value){const track=typeof state.getCurrent==='function'?state.getCurrent(0):state.tracks?.[0];if(track)track.loop=value;},
      seek(time){const track=typeof state.getCurrent==='function'?state.getCurrent(0):state.tracks?.[0];if(track){track.trackTime=Math.max(0,Math.min(track.animation.duration,time));track.animationLast=track.nextAnimationLast=track.trackTime;state.apply(skeleton);skeleton.updateWorldTransform(ns.Physics?.pose);}},
      skin(name){skeleton.setSkinByName(name);if(typeof skeleton.setSlotsToSetupPose==='function')skeleton.setSlotsToSetupPose();else skeleton.setupPose?.();state.apply(skeleton);skeleton.updateWorldTransform(ns.Physics?.pose);const next=K.measureBounds(skeleton,ns);if(next&&next.maxX>next.minX&&next.maxY>next.minY)bounds=next;},
      playback(){const t=typeof state.getCurrent==='function'?state.getCurrent(0):state.tracks?.[0],d=t?.animation.duration||0;return {name:t?.animation.name||'',duration:d,time:d?(t.loop?t.trackTime%d:Math.min(d,t.trackTime)):0,loop:t?.loop??true};},
      render(dt,view){if(disposed)return;lastView=view;const {w,h,density}=resize(canvas,maxBuffer);lastFrame=stageFrame(canvas);gl.viewport(0,0,canvas.width,canvas.height);tools?.before();if(view.playing){state.update(dt*view.speed);skeleton.update?.(dt*view.speed);}state.apply(skeleton);skeleton.updateWorldTransform(ns.Physics?.update);tools?.after();
        const a=world(w/2,h/2),b=world(w/2+1,h/2);renderer.camera.setViewport(canvas.width,canvas.height);renderer.camera.zoom=(b.x-a.x)/density;renderer.camera.position.set(a.x,a.y,0);renderer.camera.update();gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
            const custom=K.crop.stageFrame();
            if(custom){const scale=density/(b.x-a.x);K.crop.clipGL(gl,canvas,custom,scale,-a.x*scale,-a.y*scale);}
            try{renderer.begin();if(is43)renderer.drawSkeleton(skeleton);else renderer.drawSkeleton(skeleton,!!atlas.pages[0]?.pma);renderer.end();}finally{if(custom)gl.disable(gl.SCISSOR_TEST);}},
      capture(animation){return window.createInteractionSpineCapture({layers,ns,canvas,renderer,gl,editor,animation,restore:()=>api.render(0,lastView)});},
    };return api;
  }catch(error){dispose();throw error;}
}

function preserveSimulation(root){const saved=[],seen=new WeakSet();function visit(value){if(!value||typeof value!=='object'||seen.has(value))return;seen.add(value);if(ArrayBuffer.isView(value)){const copy=value.slice();saved.push(()=>value.set(copy));return;}const entries=Object.entries(Object.getOwnPropertyDescriptors(value)).filter(([key,d])=>d.writable&&key!=='_model').map(([key,d])=>[key,d.value]);saved.push(()=>{for(const [key,original]of entries)value[key]=original;});for(const [,child]of entries)visit(child);}visit(root);return ()=>saved.forEach(fn=>fn());}
let liveScripts;
async function loadLiveScripts(){
  return liveScripts ||= (async()=>{for(const file of ['live2dcubismcore.min.js','pixi-6.5.10.min.js','cubism4-0.4.0.min.js'])await K.loadScript('/engines/live2d-interactive/vendor/live2d/'+file);
  })().catch(error=>{liveScripts=null;throw error;});
}
export async function loadLive2D(bundle,model,canvas,signal,onProgress){
  await loadLiveScripts();check(signal);onProgress('正在读取 Live2D 模型与贴图');
  const {data,warnings}=await liveDefinition(bundle,model);
  // Local imports do not infer game voice rules or start sound on their own.
  for(const motions of Object.values(data.FileReferences.Motions||{}))for(const motion of motions)delete motion.Sound;
  const app=new PIXI.Application({view:canvas,width:1,height:1,autoStart:false,antialias:true,backgroundAlpha:0,resolution:1,autoDensity:false,preserveDrawingBuffer:true});
  let live,disposed=false,tools,lastView,current='',loop=true,fittingBounds,idleName='',returningIdle=false,capturing=false;
  const liveMaxBuffer=(()=>{const gl=app.renderer?.gl;return gl?Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)||4096,gl.getParameter(gl.MAX_TEXTURE_SIZE)||4096,8192):4096;})();
  // The bundled Cubism adapter releases its native Moc on internalModel destroy.
  const dispose=()=>{if(disposed)return;disposed=true;const gl=app.renderer?.gl;try{live?.destroy({children:true,texture:true,baseTexture:true});app.destroy(false,{children:true,texture:true,baseTexture:true});}catch{}try{gl?.getExtension('WEBGL_lose_context')?.loseContext();}catch{}};
  try{
    const settings=new PIXI.live2d.Cubism4ModelSettings(data);
    // pixi-live2d's legacy URL resolver strips the colon from blob:http URLs.
    // Use an instance-scoped resolver, and only allow files selected locally.
    settings.resolveURL=reference=>{if(typeof reference!=='string'||!reference.startsWith('blob:'))throw Error('模型引用了未选择的文件：'+reference);return reference;};
    live=await PIXI.live2d.Live2DModel.from(settings,{autoInteract:false,autoUpdate:false,motionPreload:PIXI.live2d.MotionPreloadStrategy.NONE});check(signal);
    app.stage.addChild(live);live.anchor.set(.5,.5);
    const internal=live.internalModel,core=internal.coreModel.getModel(),natural={width:internal.width,height:internal.height};
    const editor=window.createInteractionLive2DEditor({live,core,hitAreas:data.HitAreas?.map(a=>({id:a.Id}))||[]});
    internal.on('beforeModelUpdate',()=>editor.applyParameters());
    const nativeDraw=internal.draw.bind(internal);internal.draw=gl=>{tools?.after();nativeDraw(gl);};
    const manager=internal.motionManager,queue=manager.queueManager||manager.motionManager;
    const animations=[],mapping=new Map();
    for(const [group,motions]of Object.entries(data.FileReferences.Motions||{}))for(let i=0;i<motions.length;i++){
      const name=group+(motions.length>1?' / '+(i+1):'');let duration=0;
      // Read durations only for requested motions so the idle pose can appear first.
      animations.push({name,duration,lazy:true});mapping.set(name,{group,index:i});
    }
    let playSerial=0, selectedMotion=null;
    let tapIdx=0;
    const findMotion=(pats)=>{for(const p of pats){const found=animations.find(a=>p.test(a.name));if(found)return found.name;}return null;};
    const hitAreaDefs=(Array.isArray(data.HitAreas)?data.HitAreas:[]).map(a=>({
      id:String(a?.Id||''),
      name:String(a?.Name||a?.Id||''),
      index:core.drawables.ids.indexOf(a?.Id)
    })).filter(a=>a.id&&a.index>=0);
    const pointInPoly=(px,py,pts)=>{
      let inside=false;
      for(let i=0,j=pts.length-1;i<pts.length;j=i++){
        const xi=pts[i][0],yi=pts[i][1],xj=pts[j][0],yj=pts[j][1];
        if(((yi>py)!==(yj>py))&&(px<(xj-xi)*(py-yi)/((yj-yi)||1e-9)+xi))inside=!inside;
      }
      return inside;
    };
    const projectLiveHitPolygons=()=>{
      if(disposed||!hitAreaDefs.length)return [];
      try{live.updateTransform();}catch{}
      const out=[];
      for(const def of hitAreaDefs){
        if(core.drawables.opacities[def.index]<=.001||!internal.coreModel.getDrawableDynamicFlagIsVisible(def.index))continue;
        let vertices;try{vertices=internal.getDrawableVertices(def.index);}catch{continue;}
        if(!vertices||vertices.length<6)continue;
        let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity,sx=0,sy=0,n=0;
        const pts=[];
        for(let j=0;j<vertices.length;j+=2){
          const p=new PIXI.Point(vertices[j],vertices[j+1]);
          internal.localTransform.apply(p,p);
          live.worldTransform.apply(p,p);
          if(!Number.isFinite(p.x)||!Number.isFinite(p.y))continue;
          pts.push([p.x,p.y]);
          sx+=p.x;sy+=p.y;n+=1;
          if(p.x<minX)minX=p.x;if(p.x>maxX)maxX=p.x;
          if(p.y<minY)minY=p.y;if(p.y>maxY)maxY=p.y;
        }
        if(n<3||(maxX-minX<2&&maxY-minY<2))continue;
        const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
        out.push({id:def.name||def.id,rawId:def.id,x:cx,y:cy,meanX:sx/n,meanY:sy/n,minX,minY,maxX,maxY,pts});
      }
      return out;
    };
    const api={type:'live2d',canvas,editor,animations,skins:[],warnings,setTools(value){tools=value;},dispose,
      // 直接从 Cubism HitArea 网格顶点经 localTransform + live.worldTransform 实时投影，
      // 随画布缩放、平移、窗口尺寸与动作实时跟随，零漂移。
      projectHitAreas(){
        const hasIdleMotion=animations.some(a=>/^idle\d*(?:\s*\/\s*\d+)?$/i.test(a.name));
        if(hasIdleMotion&&current&&!/^idle\d*(?:\s*\/\s*\d+)?$/i.test(current))return [];
        const all=projectLiveHitPolygons();
        // 复杂 Live2D 模型常带几十个 TouchDrag/TouchIdle 子阶段热区；
        // 仅保留默认核心互动区（TouchHead/TouchBody/TouchSpecial 等），避免满屏几十个圆点。
        const coreAreas=all.filter(a=>!/^touch_?(?:idle|drag)\d+$/i.test(a.id)&&!/^touch_?(?:idle|drag)\d+$/i.test(a.rawId));
        const list=coreAreas.length?coreAreas:all;
        return list.map(a=>({id:a.id,rawId:a.rawId,x:a.x,y:a.y}));
      },
      probeHitAreas(){
        const projected=this.projectHitAreas();
        if(projected.length)return projected;
        if(disposed)return [];
        const rect=canvas.getBoundingClientRect();
        if(rect.width<=0||rect.height<=0)return [];
        const step=Math.max(8,Math.round(Math.min(rect.width,rect.height)/44));
        const acc=new Map();
        for(let y=step/2;y<rect.height;y+=step){
          for(let x=step/2;x<rect.width;x+=step){
            let hits=[];try{hits=live.hitTest(x,y)||[];}catch{continue;}
            for(const id of hits){
              const item=acc.get(id)||{sx:0,sy:0,n:0};item.sx+=x;item.sy+=y;item.n+=1;acc.set(id,item);
            }
          }
        }
        return [...acc.entries()].map(([id,value])=>({id,x:value.sx/value.n,y:value.sy/value.n,count:value.n}));
      },
      focus(clientX,clientY){if(disposed)return;const r=canvas.getBoundingClientRect();if(r.width<=0||r.height<=0)return;try{live.focus(clientX-r.left,clientY-r.top);}catch{}},
      async tap(clientX,clientY){
        if(disposed||!animations.length)return null;
        const r=canvas.getBoundingClientRect();
        if(r.width<=0||r.height<=0)return null;
        const lx=clientX-r.left,ly=clientY-r.top;
        let hits=[];
        try{
          const polys=projectLiveHitPolygons();
          const matched=polys.filter(a=>lx>=a.minX-6&&lx<=a.maxX+6&&ly>=a.minY-6&&ly<=a.maxY+6&&(pointInPoly(lx,ly,a.pts)||Math.hypot(lx-a.x,ly-a.y)<=18));
          if(matched.length){
            matched.sort((a,b)=>((a.maxX-a.minX)*(a.maxY-a.minY))-((b.maxX-b.minX)*(b.maxY-b.minY)));
            hits=matched.map(a=>a.id);
          }
        }catch{}
        if(!hits.length){try{hits=live.hitTest(lx,ly)||[];}catch{}}
        const hitStr=hits.join(' ').toLowerCase();
        const relY=ly/r.height;
        let target=null,label='互动';
        if(/head|face|hair|ear/.test(hitStr)){target=findMotion([/touch_?head/i,/head/i]);label='触摸头部';}
        else if(/special|breast|chest|leg|foot|skirt|hip/.test(hitStr)){target=findMotion([/touch_?special/i,/special/i,/wedding/i]);label='特殊互动';}
        else if(/body|arm|hand|belly/.test(hitStr)){target=findMotion([/touch_?body/i,/body/i]);label='触摸身体';}
        if(!target){
          if(relY<0.36){target=findMotion([/touch_?head/i,/head/i]);label='触摸头部';}
          else if(relY>0.62){target=findMotion([/touch_?special/i,/special/i]);label='特殊互动';}
          else{target=findMotion([/touch_?body/i,/body/i]);label='触摸身体';}
        }
        if(!target){
          const pool=animations.filter(a=>!/^idle/i.test(a.name));
          const list=pool.length?pool:animations;
          target=list[(tapIdx++)%list.length]?.name;
          label='互动动作';
        }
        if(!target)return null;
        await api.play(target,false);
        return {area:hits[0]||label,label,motion:target};
      },
      async play(name,repeat=true){const item=mapping.get(name);if(!item)throw Error('动作不存在');const serial=++playSerial,motion=await manager.loadMotion(item.group,item.index);check(signal);if(serial!==playSerial)return;motion.setIsLoop(repeat);const listed=animations.find(a=>a.name===name);if(listed){listed.duration=motion.getLoopDuration?.()||0;listed.lazy=false;}await live.motion(item.group,item.index,3);if(serial!==playSerial)return;selectedMotion=motion;current=name;loop=repeat;},
      loop(value){loop=value;for(const item of queue?._motions||[])item._motion?.setIsLoop(value);},
      playback(){const item=[...(queue?._motions||[])].reverse().find(i=>!i.isFinished()&&i._motion),duration=animations.find(a=>a.name===current)?.duration||item?._motion?.getLoopDuration?.()||0,elapsed=item?.isStarted()?Math.max(0,item.getStateTime()-item.getStartTime()):0;return {name:current,duration,time:duration?(loop?elapsed%duration:Math.min(duration,elapsed)):0,loop};},
      seek(seconds,delta=0){const item=[...(queue?._motions||[])].reverse().find(i=>!i.isFinished()&&i._motion);if(!item)return;const time=Math.max(0,Math.min(api.playback().duration-.0001,seconds)),clock=live.elapsedTime/1000;item.setStartTime(clock-time);item.setFadeInStartTime(clock-time);item.setEndTime(loop?-1:clock-time+api.playback().duration);item.setIsFinished(false);item.setLastCheckEventSeconds(clock);internal.update(delta*1000,live.elapsedTime);live.deltaTime=0;app.render();},
      render(dt,view){if(disposed)return;lastView=view;tools?.before();const {w,h,density}=resize(canvas,liveMaxBuffer);if(app.renderer.resolution!==density){app.renderer.resolution=density;app.renderer.resize(w,h);}else if(app.renderer.screen.width!==w||app.renderer.screen.height!==h){app.renderer.resize(w,h);}const f=stageFrame(canvas),custom=K.crop.stageFrame(),fit=custom ? {width:custom.maxX-custom.minX,height:custom.maxY-custom.minY,x:(custom.minX+custom.maxX)/2,y:(custom.minY+custom.maxY)/2} : fittingBounds||=K.live2DViewBounds(internal,natural,data.HitAreas?.map(a=>a.Id)||[]),scale=(K.stageFitScale?K.stageFitScale(f.width,f.height,fit.width,fit.height,{containPadding:.92,coverMinAspect:1.15,hasBackdrop:fit.hasBackdrop===true}):Math.min(f.width/fit.width,f.height/fit.height)*.92)*view.zoom;if(custom){const left=f.left+f.width/2+view.x-fit.width*scale/2,top=f.top+f.height/2+view.y-fit.height*scale/2;
          const clip=`inset(${top}px ${w-left-fit.width*scale}px ${h-top-fit.height*scale}px ${left}px)`;
          if(canvas.style.clipPath!==clip)canvas.style.clipPath=clip;
        }else if(canvas.style.clipPath)canvas.style.removeProperty('clip-path');
        live.scale.set(scale);live.position.set(f.left+f.width/2+view.x+(natural.width/2-fit.x)*scale,f.top+f.height/2+view.y+(natural.height/2-fit.y)*scale);editor.applyParameters();if(view.playing)live.update(dt*1000*view.speed);app.render();
        if(view.playing&&!capturing&&!loop&&idleName&&current!==idleName&&!returningIdle){const active=(queue?._motions||[]).some(i=>i&&!i.isFinished());if(!active){returningIdle=true;const curSerial=playSerial;Promise.resolve(api.play(idleName,true)).catch(()=>{}).finally(()=>{if(playSerial===curSerial||current===idleName)returningIdle=false;});}}},
      capture(){
        capturing=true;
        const hit=new Set(data.HitAreas?.map(a=>a.Id)||[]);
        const measure=()=>{const bounds={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
        for(let i=0;i<core.drawables.ids.length;i++){
          if(hit.has(core.drawables.ids[i])||!internal.coreModel.getDrawableDynamicFlagIsVisible(i)||core.drawables.opacities[i]<=.001||editor.hidden.has(core.drawables.ids[i])||!core.drawables.indices[i].length)continue;
          const vertices=internal.getDrawableVertices(i),b={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};for(let j=0;j<vertices.length;j+=2){const p=internal.localTransform.apply(new PIXI.Point(vertices[j],vertices[j+1]));b.minX=Math.min(b.minX,p.x);b.maxX=Math.max(b.maxX,p.x);b.minY=Math.min(b.minY,p.y);b.maxY=Math.max(b.maxY,p.y);}
          if(b.maxX-b.minX>natural.width*4||b.maxY-b.minY>natural.height*4){b.minX=Math.max(0,b.minX);b.maxX=Math.min(natural.width,b.maxX);b.minY=Math.max(0,b.minY);b.maxY=Math.min(natural.height,b.maxY);}
          if(b.maxX>b.minX&&b.maxY>b.minY)for(const key of Object.keys(bounds))bounds[key]=key.startsWith('min')?Math.min(bounds[key],b[key]):Math.max(bounds[key],b[key]);
        }
        return bounds;};
        const bounds=measure(),transform={x:live.x,y:live.y,sx:live.scale.x,sy:live.scale.y,px:live.pivot.x,py:live.pivot.y},parameters=core.parameters.values.slice(),parts=core.parts.opacities.slice(),saved=internal.coreModel._savedParameters.slice(),restorePhysics=preserveSimulation(internal.physics),entries=[...(queue?._motions||[])].map(item=>({item,values:{...item}})),elapsed=live.elapsedTime,delta=live.deltaTime,resolution=app.renderer.resolution;
        // A finished, non-looping clip is removed from Cubism's playback queue.
        // Scrub the selected motion on a temporary queue so export neither reads
        // an empty framebuffer nor consumes the viewer's active motion.
        const clip=selectedMotion;
        let lastTime=0,exportQueue=null;
        const rewind=()=>{exportQueue=null;restorePhysics();entries.forEach(({item,values})=>Object.assign(item,values));live.elapsedTime=elapsed;live.deltaTime=delta;core.parameters.values.set(parameters);core.parts.opacities.set(parts);internal.coreModel._savedParameters=saved.slice();internal.coreModel.update();lastTime=0;};
        const advance=time=>{
          if(!clip||!queue?.startMotion){app.render();return;}
          const viewing=queue._motions;
          try{
            if(!exportQueue?.length){
              queue._motions=exportQueue=[];
              queue.startMotion(clip,false,elapsed/1000);
              exportQueue[0]?.setIsStarted(true);
            }else queue._motions=exportQueue;
            live.elapsedTime=elapsed+time*1000;
            api.seek(time,Math.max(0,time-lastTime));
            lastTime=time;
          }finally{queue._motions=viewing;}
        };
        return {pixelYUp:false, insetScene:true, cropPreviewSize() {
          const f=stageFrame(canvas);
          const viewWidth=f.width/transform.sx,viewHeight=f.height/transform.sy;
          if (viewWidth>natural.width*2 || viewHeight>natural.height*2) {
            return K.exportDimensions({minX:0,minY:0,maxX:natural.width,maxY:natural.height},'medium','png',0);
          }
          const minX=transform.px+(f.left-transform.x)/transform.sx;
          const minY=transform.py+(f.top-transform.y)/transform.sy;
          return K.exportDimensions({minX,minY,maxX:minX+f.width/transform.sx,maxY:minY+f.height/transform.sy},'medium','png',0);
        },pngSize:quality=>({...K.exportDimensions(bounds,quality),fullFrame:true}),draw(time,size,background){tools?.before();
          if(size.fullFrame&&size.tiled!==false)return K.renderTiledPNG(size,tile=>{app.renderer.resolution=1;app.renderer.resize(tile.width,tile.height);live.pivot.set(0,0);live.scale.set(size.scale);live.position.set(size.width/2-size.centerX*size.scale-tile.x,size.height/2-size.centerY*size.scale-tile.y);live.deltaTime=0;app.render();return canvas;},background);
          if(size.fullFrame){app.renderer.resolution=1;app.renderer.resize(size.width,size.height);live.pivot.set(0,0);live.scale.set(size.scale);live.position.set(size.width/2-size.centerX*size.scale,size.height/2-size.centerY*size.scale);}
          else{app.renderer.resolution=size.width/Math.max(1,canvas.clientWidth);app.renderer.resize(canvas.clientWidth,canvas.clientHeight);}
          if(time!==null)advance(time);else app.render();return canvas;
        },measure(time){tools?.before();advance(time);return measure();},rewind,dispose(){capturing=false;rewind();live.pivot.set(transform.px,transform.py);live.scale.set(transform.sx,transform.sy);live.position.set(transform.x,transform.y);app.renderer.resolution=resolution;app.renderer.resize(canvas.clientWidth,canvas.clientHeight);api.render(0,lastView);}};
      },
    };
    // Export order can place an alternate state (idle13) before the base pose.
    const first=animations.find(a=>/^idle$/i.test(a.name))||animations.find(a=>/^idle/i.test(a.name))||animations[0];
    idleName=first?.name||'';
    if(first)await api.play(first.name,true);
    return api;
  }catch(error){dispose();throw error;}
}
