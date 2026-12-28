import {createGpuReader} from './video-sdr-gpu.mjs';
import {writeHevcSdrDescription} from './hevc-sdr.mjs';
// Convert the composited sRGB artwork to limited-range BT.709 Y′CbCr before encoding.
export const colorSpace = Object.freeze({
  primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false
});

// Encoder callbacks are asynchronous. Surface metadata failures through the job promise.
export function createSdrPacketPolicy() {
  let failure;
  return {
    handle(packet, metadata) {
      const config = metadata?.decoderConfig;
      if (!config || failure) return;
      try {
        for (const [field, expected] of Object.entries(colorSpace)) {
          const actual = config.colorSpace?.[field];
          if (actual != null && actual !== expected) {
            throw new Error('编码器输出的色彩参数与标准 SDR 不一致：' + field);
          }
        }
        if (/^(hvc1|hev1)/.test(config.codec) && config.description) {
          config.description = writeHevcSdrDescription(config.description);
        }
        config.colorSpace = {...colorSpace};
      } catch (error) {
        failure = error;
      }
    },
    check() { if (failure) throw failure; }
  };
}

function makeCpuReader(canvas, VideoSample) {
  let surface = canvas;
  let ctx = canvas.getContext('2d', {colorSpace:'srgb'});
  if (!ctx || ctx.getContextAttributes?.().colorSpace === 'display-p3') {
    surface = document.createElement('canvas');
    surface.width = canvas.width;
    surface.height = canvas.height;
    ctx = surface.getContext('2d', {colorSpace:'srgb', willReadFrequently:true});
  }
  const {width,height} = canvas;
  if (width % 2 || height % 2) throw new Error('视频编码需要偶数宽高');
  const pixels=width*height, planes=new Uint8Array(pixels*1.5);
  return (timestamp,duration) => {
    if (surface !== canvas) ctx.drawImage(canvas,0,0);
    const rgb=ctx.getImageData(0,0,width,height,{colorSpace:'srgb'}).data;
    convertRgba(rgb,width,height,planes);
    return new VideoSample(planes,{format:'I420',codedWidth:width,codedHeight:height,timestamp,duration,colorSpace});
  };
}


// Validate a few rows of the first real frame against the same SDR conversion as the CPU path.
function verifyRows(canvas, planes) {
  const {width,height}=canvas;
  const context=canvas.getContext('2d');
  const reference=new Uint8Array(width*3);
  for(const row of new Set([0,2*Math.floor(height/4),height-2])){
    const rgba=context.getImageData(0,row,width,2,{colorSpace:'srgb'}).data;
    convertRgba(rgba,width,2,reference);
    const pixels=width*height;
    for(let i=0;i<reference.length;i++){
      const offset=i<2*width ? row*width+i :
        pixels+(row/2)*(width/2)+(i<2.5*width ? i-2*width : pixels/4+i-2.5*width);
      if(reference[i]!==planes[offset])throw new Error('GPU SDR verification failed');
    }
  }
}

export function makeSdrReader(canvas, VideoSample, useGpu=true) {
  let gpu,cpu;
  let verified=false;
  const ctx=canvas.getContext('2d');
  if(useGpu && ctx && ctx.getContextAttributes?.().colorSpace!=='display-p3'){
    try { gpu=createGpuReader(canvas); } catch { /* An optional GPU context may be unavailable. */ }
  }
  const read=(timestamp,duration)=>{
    if(gpu){
      let planes;
      try {
        planes=gpu.read();
        if(!verified){verifyRows(canvas,planes);verified=true;}
      } catch {
        gpu.close();
        gpu=null;
      }
      if(gpu)return new VideoSample(planes,{format:'I420',codedWidth:canvas.width,codedHeight:canvas.height,timestamp,duration,colorSpace});
    }
    cpu??=makeCpuReader(canvas,VideoSample);
    return cpu(timestamp,duration);
  };
  read.close=()=>{gpu?.close();gpu=null;cpu=null;};
  return read;
}

function convertRgba(rgb,width,height,planes) {
  const pixels=width*height;
  let u=pixels,v=pixels+pixels/4;
  for(let y=0;y<height;y+=2){
    let top=y*width,bottom=top+width;
    for(const end=bottom;top<end;top+=2,bottom+=2){
      const a=top*4,b=bottom*4;
      const r0=rgb[a],g0=rgb[a+1],b0=rgb[a+2];
      const r1=rgb[a+4],g1=rgb[a+5],b1=rgb[a+6];
      const r2=rgb[b],g2=rgb[b+1],b2=rgb[b+2];
      const r3=rgb[b+4],g3=rgb[b+5],b3=rgb[b+6];
      planes[top]=16+((11966*r0+40254*g0+4064*b0+32768)>>16);
      planes[top+1]=16+((11966*r1+40254*g1+4064*b1+32768)>>16);
      planes[bottom]=16+((11966*r2+40254*g2+4064*b2+32768)>>16);
      planes[bottom+1]=16+((11966*r3+40254*g3+4064*b3+32768)>>16);
      const r=r0+r1+r2+r3,g=g0+g1+g2+g3,blue=b0+b1+b2+b3;
      planes[u++]=128+((-6596*r-22189*g+28785*blue+131072)>>18);
      planes[v++]=128+((28785*r-26145*g-2640*blue+131072)>>18);
    }
  }
}
