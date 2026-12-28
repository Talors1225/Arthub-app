import {hasLimitHistory,limitEnvironment,limitRecords,rejectedOutput,saveLimit} from './video-limit-history.mjs';

const pixelBudget=8912896;
const prefs=['avc','hevc','vp9','av1'];

export function recommendedBitrate(size,fps,codec) {
  const pixels=size.width*size.height;
  // Interpolate between 1080p60 and UHD60 targets using the actual frame area.
  const [hd,uhd]=codec==='avc'?[14,60]:[10,32];
  const exponent=Math.log(uhd/hd)/Math.log(4);
  const mbps=hd*Math.pow(pixels/(1920*1080),exponent)*Math.pow(fps/60,.7);
  return Math.round(Math.max(4,Math.min(codec==='avc'?68:35,mbps)))*1e6;
}

export async function measurePlayback(blob,signal,nominalFps,K) {
  const video=document.createElement('video'), url=URL.createObjectURL(blob);
  Object.assign(video,{muted:true,playsInline:true,preload:'auto'});
  video.style.cssText='position:fixed;bottom:4px;left:4px;width:min(80vw,1200px);height:min(64vh,720px);object-fit:contain;background:#111;z-index:2147483647;pointer-events:none';
  document.body.append(video);
  const wasMeasuring = K.measuringVideoPlayback;
  K.measuringVideoPlayback = true;
  let timer,abort;
  try {
    const ended=new Promise((resolve,reject)=>{
      video.onended=resolve;video.onerror=()=>reject(new Error('本机无法解码样片'));
      timer=setTimeout(()=>reject(new Error('样片播放超时')),12000);
      abort=()=>reject(new DOMException('已取消','AbortError'));
      signal?.addEventListener('abort',abort,{once:true});
    });
    ended.catch(()=>{});
    signal?.throwIfAborted();
    video.src=url;
    await Promise.race([ended,video.play()]);
    const start=performance.now(),startTime=video.currentTime;
    await ended;
    const elapsed=(performance.now()-start)/1000;
    const stats=video.getVideoPlaybackQuality?.();
    const frames=stats?.totalVideoFrames ?? 0, dropped=stats?.droppedVideoFrames ?? 0;
    const measured=frames>=Math.max(3,Math.min(15,nominalFps*video.duration*.6));
    const onTime=elapsed<=(video.duration-startTime)*1.35+.3;
    return {measured,frames,dropped,fraction:measured?dropped/frames:null,
      smooth:onTime && (!measured || dropped/frames<=.01)};
  } finally {
    K.measuringVideoPlayback=wasMeasuring;
    clearTimeout(timer);signal?.removeEventListener('abort',abort);
    video.pause();video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(url);
  }
}

export async function findRecommendation(K,{quality,mp4Only,priority='balanced',openVideoTrial,exportSample,sizeFor,job}) {
  const trial=openVideoTrial?await openVideoTrial(job.signal):null;
  const getSize=(p)=>trial?trial.getSize(p):sizeFor(p,job.signal);
  const custom={...quality,id:'custom',videoAdvanced:true,videoCodec:'avc',videoEdge:0,videoSizeMode:'original',videoFps:60,videoBitrate:16e6};
  try {
    const native=await getSize(custom);
    const edge=Math.max(native.width,native.height);
    const renderLimit=Math.min(trial?.limit??Infinity,native.deviceEdge??Infinity);
    const limit=Math.max(4,Math.floor(Math.min(renderLimit,native.nativeLongEdge??edge,edge*Math.sqrt(pixelBudget/(native.width*native.height)))/4)*4);
    const edges=[...new Set([limit,3200,2880,2560,1920,1280,960,640,480,240]
      .filter(edge=>edge>0 && edge<=limit))];
    const sizes=edges.flatMap(edge=>[60,30].map(fps=>({edge,fps})));
    // In balanced mode give up at most 15% of the long edge to retain 60 fps.
    const score=({edge,fps})=>fps===60?edge:edge*.85;
    sizes.sort((a,b)=>{
      if(priority==='motion')return b.fps-a.fps || b.edge-a.edge;
      if(priority==='detail')return b.edge-a.edge || b.fps-a.fps;
      return score(b)-score(a) || b.fps-a.fps;
    });
    const codecs=quality.videoCodec==='auto'?prefs.filter(c=>!mp4Only||['avc','hevc'].includes(c)):[quality.videoCodec];
    for (let i=0;i<sizes.length;i++) {
      const {edge,fps}=sizes[i];
      const p={...custom,videoSizeMode:'edge',videoEdge:edge,videoFps:fps};
      const size=await getSize(p);
      if(size.width*size.height>pixelBudget || Math.max(size.width,size.height)>Math.min(trial?.limit??Infinity,size.deviceEdge??Infinity))continue;
      for(const codec of codecs){
        job.check();
        const choice={...p,videoCodec:codec,videoBitrate:recommendedBitrate(size,fps,codec)};
        const desc=size.width+'×'+size.height+' · '+fps+' 帧/秒 · '+codec.toUpperCase();
        await job.update(i/sizes.length,'试导 '+desc);
        try {
          const result = await encodeSceneSample(K,{trial,exportSample,job},size,choice,1.2);
          await job.update(i/sizes.length,'试播 '+desc);
          const playback=await measurePlayback(result.blob,job.signal,fps,K);
          if(!playback.smooth)break;
          return {quality:choice,size,playback,native,nativeFps:custom.videoFps,valid:trial?.valid};
        }catch(error){if(job.signal.aborted||K.isAbort(error))throw error;}
      }
    }
    throw new Error('当前负载下没有找到试编、试播均通过的组合。可关闭占用较高的程序后重新检测，或展开手动设置。');
  }finally{trial?.dispose();}
}

// Test the actual animation through the viewer that owns its export framing.
export async function encodeSceneSample(K, {trial, exportSample, job}, size, quality, seconds) {
  const encode = options => {
    if (options.canvas.width!==size.width || options.canvas.height!==size.height) throw new Error('试编画幅已变更，请重新检测');
    let updateAt=0;
    return K.encodeCanvasVideo({...options,quality,inspection:true,duration:Math.min(options.duration,seconds),
      onProgress:async fraction=>{
        job.check();
        if (performance.now()<updateAt && fraction<1) return;
        updateAt=performance.now()+500;
        await job.update(fraction,'正在试编 '+size.width+' × '+size.height+' · '+quality.videoFps+' 帧/秒 · '+quality.videoCodec.toUpperCase()+' · '+Math.round(fraction*100)+'%');
      }});

  };
  if (!trial) return exportSample({...quality,videoFramePlan:size}, {job,encode});
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  try {
    const context = canvas.getContext('2d', {willReadFrequently:true});
    if (!context) throw new Error('无法分配样片画布');
    trial.rewind();
    return await encode({canvas, duration:trial.duration, signal:job.signal, draw:t=>trial.draw(context,size,t)});
  } finally {
    canvas.width = canvas.height = 1;
  }
}

// Keep the tested configuration, not just a number inferred from a support flag.
export async function findEncodingLimit(K, {mp4Only,limitCodec='auto',force=false,openVideoTrial,exportSample,sizeFor,job}) {
  if (!window.VideoEncoder || !window.VideoFrame) throw new Error('此浏览器无法检测逐帧编码上限，可手动设置参数。');
  const allowed=prefs.filter(c=>(limitCodec==='auto' || c===limitCodec) && (!mp4Only || c==='avc' || c==='hevc'));
  if (!allowed.length)throw new Error('所选编码与「仅选 MP4」不匹配，请调整后再检测。');
  const policy='native-60-30-v1:'+allowed.join(',');
  const limits = K.advancedVideoLimits;
  let trial;
  const getSize = quality => trial ? trial.getSize(quality) : sizeFor(quality,job.signal);
  const original = {id:'custom',videoAdvanced:true,videoSizeMode:'original',videoEdge:0,
    videoFps:60,videoBitrate:32e6,videoCodec:'auto'};
  try {
    if(openVideoTrial && (force || !hasLimitHistory(K)))trial=await openVideoTrial(job.signal);
    let native=await getSize(original);
    let env=await limitEnvironment(K,native),records=limitRecords(K,env);
    const matching=r=>r.nw===native.width && r.nh===native.height && r.policy===policy;
    const asPreset=(edge,fps,mbps)=>({...original,videoSizeMode:edge===Math.max(native.width,native.height)?'original':'edge',
      videoEdge:edge===Math.max(native.width,native.height)?0:edge,videoFps:fps,videoBitrate:mbps*1e6});
    const exact=records.find(r=>!r.failed && matching(r));
    if(!force && exact) {
      const quality={...asPreset(exact.edge || Math.max(exact.w,exact.h),exact.fps,exact.bitrate/1e6),videoCodec:exact.codec};
      const size=await getSize(quality);
      job.check();
      if(size.width===exact.w && size.height===exact.h && Math.max(size.width,size.height)<=(size.deviceEdge??Infinity)
        && !rejectedOutput(records,exact.codec,exact.fps,exact.bitrate,size)) {
        return {quality,size,native,nativeFps:original.videoFps,valid:size.valid,history:'cached'};
      }
    }
    const media = await import('./vendor/mediabunny-1.61.0.esm.js');
    if(openVideoTrial && !trial){
      trial=await openVideoTrial(job.signal);
      native=await getSize(original);
      env=await limitEnvironment(K,native);
      records=limitRecords(K,env);
    }
    const sourceEdge = Math.max(native.width,native.height);
    const upper = Math.max(4,Math.floor(Math.min(sourceEdge,trial?.limit ?? Infinity,native.deviceEdge ?? Infinity)/4)*4);
    const tried = new Map();
    async function attempt(edge,fps,mbps,onlyCodec) {
      job.check();
      const key = [edge,fps,mbps,onlyCodec].join('/');
      if (tried.has(key)) return tried.get(key);
      const preset = {...asPreset(edge,fps,mbps),videoCodec:onlyCodec||'auto'};
      const size = await getSize(preset);
      if(Math.max(size.width,size.height)>Math.min(trial?.limit??Infinity,size.deviceEdge??Infinity)){
        tried.set(key,null);
        return null;
      }
      const skipped = prefs.filter(codec=>!allowed.includes(codec) || (onlyCodec && codec!==onlyCodec)
        || rejectedOutput(records,codec,fps,mbps*1e6,size));
      const caption = size.width+' × '+size.height+' · '+fps+' 帧/秒 · '+mbps+' Mbps';
      await job.update(Math.min(.93,tried.size/(tried.size+6)), '正在试编 '+caption);
      let result = null;
      while (skipped.length < prefs.length) {
        job.check();
        const encoding = await K.selectCanvasEncoding({size,quality:preset,signal:job.signal,
          latencyMode:size.latencyMode,audioSettings:size.audioSettings,skippedCodecs:skipped},media);
        if (!encoding) break;
        const quality = {...preset,videoCodec:encoding.codec};
        try {
          const sample = await encodeSceneSample(K,{trial,exportSample,job},size,quality,Math.min(.4,8/fps));
          if (!sample?.blob?.size) throw new Error('试编未生成视频');
          job.check();
          result = {quality,size,native,nativeFps:original.videoFps,valid:trial?.valid};
          break;
        } catch (error) {
          if (job.signal.aborted || K.isAbort(error)) throw error;
          skipped.push(encoding.codec);
        }
      }
      tried.set(key,result);
      return result;
    }
    function remember(result){
      job.check();
      if(result.valid && !result.valid())throw new Error('画幅已变化，请重新检测。');
      const {size,quality}=result;
      saveLimit(K,{env,policy,nw:native.width,nh:native.height,w:size.width,h:size.height,
        codec:quality.videoCodec,edge:quality.videoEdge,fps:quality.videoFps,bitrate:quality.videoBitrate});
      return {...result,history:'full'};
    }
    // Rank by output size, then frame rate. Each codec gets a bitrate for this frame area.
    async function testEdge(edge) {
      for (const fps of [60,30]) {
        const size=await getSize(asPreset(edge,fps,32));
        for (const codec of allowed) {
          const base=recommendedBitrate(size,fps,codec)/1e6;
          const scale=Math.max(1,size.width*size.height/(3840*2160));
          const rate=Math.min(limits.videoBitrate,Math.round(base*Math.pow(scale,.75)));
          for (const mbps of new Set([rate,Math.max(4,Math.round(rate*.75))])) {
            const pass=await attempt(edge,fps,mbps,codec);
            if(pass)return pass;
          }
        }
      }
      return null;
    }
    let failedEdge=upper+2;
    for (const edge of [...new Set([upper,7680,5760,4096,3840,3200,2560,1920,1280,720,480,240])].filter(e=>e<=upper)) {
      let best=await testEdge(edge);
      if (best) {
        let low=edge, high=failedEdge;
        while(high-low>128){
          const mid=4*Math.floor((low+high)/8);
          const pass=await testEdge(mid);
          if(pass){low=mid;best=pass;}else high=mid;
        }
        return remember(best);
      }
      failedEdge=edge;
    }
    throw new Error('当前格式未找到可导出的 60 或 30 帧组合，可调整编码格式后重试。');
  } finally {
    trial?.dispose();
  }
}
