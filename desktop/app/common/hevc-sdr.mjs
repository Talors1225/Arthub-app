// HEVC SPS syntax (ITU-T H.265 7.3.2.2 and Annex E). Some hardware encoders
// omit or misstate VUI in hvcC even when WebCodecs reports the submitted color space.
function decodeRbsp(src){
  const bytes=[];let zeros=0;
  for(const b of src){if(zeros===2&&b===3){zeros=0;continue;}bytes.push(b);zeros=b===0?zeros+1:0;}
  return bytes;
}
function encodeRbsp(bytes){
  const dst=[];let zeros=0;
  for(const b of bytes){if(zeros>=2&&b<=3){dst.push(3);zeros=0;}dst.push(b);zeros=b===0?zeros+1:0;}
  return dst;
}
function sdrSps(nal){
  const bytes=decodeRbsp(nal.subarray(2));
  let bits=bytes.map(b=>b.toString(2).padStart(8,'0')).join(''),pos=0;
  function read(n){if(pos+n>bits.length)throw Error('不完整的 HEVC SPS');const v=bits.slice(pos,pos+n);pos+=n;return parseInt(v,2);}
  function skip(n){if(n)read(n);}
  function ue(){let n=0;while(!read(1)){if(++n>30)throw Error('无效的 HEVC SPS');}return n?(2**n-1+read(n)):0;}
  skip(4);const layers=read(3);skip(1+96);
  const profile=[],level=[];
  for(let i=0;i<layers;i++){profile.push(read(1));level.push(read(1));}
  if(layers)skip((8-layers)*2);
  for(let i=0;i<layers;i++){if(profile[i])skip(88);if(level[i])skip(8);}
  ue();const chroma=ue();if(chroma===3)skip(1);
  ue();ue();if(read(1)){ue();ue();ue();ue();}
  ue();ue();const pocBits=ue()+4;
  const ordered=read(1);for(let i=ordered?0:layers;i<=layers;i++){ue();ue();ue();}
  for(let i=0;i<6;i++)ue();
  if(read(1)&&read(1)){
    for(let size=0;size<4;size++)for(let m=0;m<6;m+=size===3?3:1){
      if(!read(1)){ue();continue;}if(size>1)ue();
      const count=Math.min(64,1<<(4+size*2));for(let k=0;k<count;k++)ue();
    }
  }
  skip(2);if(read(1)){skip(8);ue();ue();skip(1);}
  const numSets=ue(),counts=[];
  for(let i=0;i<numSets;i++){
    if(i&&read(1)){
      skip(1);ue();let count=0;
      for(let j=0;j<=counts[i-1];j++){const used=read(1);if(used||read(1))count++;}
      counts.push(count);
    }else{
      const neg=ue(),positive=ue();counts.push(neg+positive);
      for(let j=0;j<neg+positive;j++){ue();skip(1);}
    }
  }
  if(read(1)){const n=ue();for(let i=0;i<n;i++)skip(pocBits+1);}
  skip(2);
  // Restore rbsp trailing alignment after inserting optional metadata.
  const pack=()=>{const end=bits.lastIndexOf('1')+1;const aligned=bits.slice(0,end).padEnd(Math.ceil(end/8)*8,'0');
    return Uint8Array.from([nal[0],nal[1],...encodeRbsp(aligned.match(/.{8}/g).map(v=>parseInt(v,2)))]);};
  const vui=pos;
  const tags='0'+'1'+'00000001'+'00001101'+'00000001'; // limited, BT.709 / sRGB / BT.709
  if(!read(1)){
    // aspect_ratio, overscan, video_signal_type, chroma_loc, neutral_chroma,
    // field_seq, frame_field_info, default_display_window, timing, restriction.
    bits=bits.slice(0,vui)+'1001'+'101'+tags+'0000000'+bits.slice(pos);return pack();
  }
  if(read(1)&&read(8)===255)skip(32);
  if(read(1))skip(1);
  const signal=pos;
  if(!read(1)){bits=bits.slice(0,signal)+'1'+'101'+tags+bits.slice(pos);return pack();}
  skip(3);const start=pos;skip(1);if(read(1))skip(24);
  bits=bits.slice(0,start)+tags+bits.slice(pos);return pack();
}

export function writeHevcSdrDescription(desc){
  const src=new Uint8Array(desc.buffer??desc,desc.byteOffset??0,desc.byteLength),out=Array.from(src.subarray(0,23));
  if(src.length<23||src[0]!==1)throw Error('无法校验 HEVC 解码配置');
  let p=23;const u16=()=>{if(p+2>src.length)throw Error('HEVC 参数集截断');const n=src[p]*256+src[p+1];p+=2;return n;};
  for(let i=0;i<src[22];i++){
    const h=src[p++],num=u16();out.push(h,num>>8,num&255);
    for(let j=0;j<num;j++){const n=u16();if(p+n>src.length)throw Error('HEVC 参数集截断');const orig=src.subarray(p,p+n);p+=n;
      const nal=(h&63)===33?sdrSps(orig):orig;
      out.push(nal.length>>8,nal.length&255);for(const b of nal)out.push(b);
    }
  }
  return Uint8Array.from([...out,...src.subarray(p)]);
}
