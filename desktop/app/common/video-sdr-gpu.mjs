export function createGpuReader(canvas){
  const {width:w,height:h}=canvas, ySize=w*h, n=ySize*1.5, pw=Math.ceil(w/4), ph=Math.ceil(n/(pw*4));
  const surface=document.createElement('canvas');surface.width=pw;surface.height=ph;
  const gl=surface.getContext('webgl2',{alpha:true,premultipliedAlpha:false,antialias:false,depth:false,stencil:false});
  if(!gl)throw Error('WebGL2 unavailable');
  const close=()=>{gl.getExtension('WEBGL_lose_context')?.loseContext();surface.width=surface.height=1;};
  try {
    if(w%2 || h%2 || Math.max(w,h)>gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
       gl.drawingBufferWidth!==pw || gl.drawingBufferHeight!==ph)throw Error('GPU surface unavailable');
  const vertex='#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(2.*p-1.,0,1);}';
  const fragment=`#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D src;layout(location=0)out vec4 color;
const int W=${w}, Y=${ySize}, C=${ySize/4}, PW=${pw};
ivec3 pixel(ivec2 p){return ivec3(floor(texelFetch(src,p,0).rgb*255.+0.5));}
int packedByte(int i){
 if(i<Y){ivec3 p=pixel(ivec2(i%W,i/W));return 16+((11966*p.r+40254*p.g+4064*p.b+32768)>>16);}
 int j=(i-Y)%C;ivec2 xy=2*ivec2(j%(W/2),j/(W/2));
 ivec3 s=pixel(xy)+pixel(xy+ivec2(1,0))+pixel(xy+ivec2(0,1))+pixel(xy+ivec2(1,1));
 return 128+((i<Y+C?(-6596*s.r-22189*s.g+28785*s.b+131072):(28785*s.r-26145*s.g-2640*s.b+131072))>>18);
}
void main(){int i=4*(int(gl_FragCoord.y)*PW+int(gl_FragCoord.x));color=vec4(packedByte(i),packedByte(i+1),packedByte(i+2),packedByte(i+3))/255.;}`;
  const prog=gl.createProgram();
  for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const sh=gl.createShader(type);gl.shaderSource(sh,code);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));gl.attachShader(prog,sh);
  }
  gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));gl.useProgram(prog);
  const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);gl.disable(gl.DITHER);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);
  const buffer=new Uint8Array(pw*ph*4),planes=buffer.subarray(0,n);
  return {close,read(){
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.readPixels(0,0,pw,ph,gl.RGBA,gl.UNSIGNED_BYTE,buffer);
    if(gl.isContextLost() || gl.getError()!==gl.NO_ERROR)throw Error('GPU readback unavailable');
    return planes;
  }};
  } catch(error){close();throw error;}
}
