// Local encoder history. Store only codec settings and dimensions, never scene framing or video data.
const key='encoding-limit-history-v1';
const maxAge=30*24*60*60*1000;
const failAge=24*60*60*1000;
const codecs=['avc','hevc','vp9','av1'];

let browserVersion;
function browserKey() {
  if (!browserVersion) browserVersion=(async()=>{
    const nav=globalThis.navigator;
    let precise;
    try { precise=await nav?.userAgentData?.getHighEntropyValues(['fullVersionList','platformVersion','architecture']); } catch {}
    return JSON.stringify([nav?.userAgent,precise?.fullVersionList?.map(b=>b.brand+'/'+b.version).sort(),
      precise?.platformVersion,precise?.architecture,nav?.hardwareConcurrency]);
  })();
  return browserVersion;
}

function history(K) {
  const saved=K.Store?.('video-export').get(key,[]);
  return Array.isArray(saved)?saved.filter(r=>r && typeof r.env==='string' && codecs.includes(r.codec) &&
    [r.nw,r.nh,r.w,r.h,r.fps,r.bitrate].every(n=>Number.isSafeInteger(n)&&n>0) &&
    r.fps<=K.advancedVideoLimits.videoFps && r.bitrate<=K.advancedVideoLimits.videoBitrate*1e6 &&
    Date.now()-r.time<(r.failed?failAge:maxAge)): [];
}

export async function limitEnvironment(K,size) {
  const audio=size.audioSettings;
  return JSON.stringify([await browserKey(),K.videoRendererId,size.deviceEdge,size.latencyMode||'quality',
    audio?[audio.channelCount||2,audio.sampleRate||48000]:null,K.advancedVideoLimits.videoFps,K.advancedVideoLimits.videoBitrate]);
}

export function hasLimitHistory(K) { return history(K).length>0; }
export function limitRecords(K,env) { return history(K).filter(r=>r.env===env); }

function sameOutput(r,codec,fps,bitrate,size) {
  return r.codec===codec && r.fps===fps && r.bitrate===bitrate && r.w===size.width && r.h===size.height;
}

export function saveLimit(K,entry) {
  const remaining=history(K).filter(r=>!(r.env===entry.env && r.policy===entry.policy && r.nw===entry.nw && r.nh===entry.nh && !r.failed));
  K.Store?.('video-export').set(key,[{...entry,time:Date.now()},...remaining].slice(0,64));
}

export async function invalidateLimit(K,preset,size) {
  const env=await limitEnvironment(K,size);
  const records=history(K);
  const matches=r=>r.env===env && sameOutput(r,preset.videoCodec,preset.videoFps,preset.videoBitrate,size);
  const bad=records.filter(r=>!r.failed && matches(r));
  if(!bad.length)return false;
  K.Store?.('video-export').set(key,[...bad.map(r=>({...r,time:Date.now(),failed:true})),...records.filter(r=>!matches(r))].slice(0,64));
  return true;
}

export function rejectedOutput(records,codec,fps,bitrate,size) {
  return records.some(r=>r.failed && sameOutput(r,codec,fps,bitrate,size));
}
