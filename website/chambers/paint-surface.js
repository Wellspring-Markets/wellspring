// The mural is a shallow relief. Local deformations keep the frame and seal in register.
const vertex = `
attribute vec2 pos;
varying vec2 uv;
void main(){uv=vec2(.5+.5*pos.x,.5-.5*pos.y);gl_Position=vec4(pos,0.,1.);}
`;
const fragment = `
precision mediump float;
uniform sampler2D painting;
uniform float clock, pouring, impact;
uniform vec2 gaze;
varying vec2 uv;
float patch(vec2 p,vec2 center,vec2 radius){vec2 d=(p-center)/radius;return exp(-dot(d,d)*2.);}
void main(){
  vec2 p=uv;
  float olive=patch(p,vec2(.31,.105),vec2(.38,.18));
  float silk=patch(p,vec2(.85,.50),vec2(.19,.22));
  float hand=patch(p,vec2(.49,.36),vec2(.14,.13));
  p.y += olive*.0032*sin(1.65*clock+12.*p.x) + silk*.0018*sin(clock+8.*p.x);
  p.x += silk*.0014*cos(clock+10.*p.y);
  p += gaze*(olive*.0028+silk*.0016);
  p.y -= hand*(.0028*pouring+.0014*sin(1.5*clock));
  float bowl=patch(p,vec2(.39,.55),vec2(.31,.13));
  p.y += bowl*impact*.0027;
  vec3 c=texture2D(painting,p).rgb;
  float edge=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
  gl_FragColor=vec4(c,smoothstep(.0,.012,edge));
}
`;
export function paintSurface(canvas,art){
  let gl;
  try{gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:false,antialias:false,powerPreference:'low-power'})}catch{}
  if(!gl)return null;
  function shader(type,source){
    const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;
  }
  const program=gl.createProgram();
  gl.attachShader(program,shader(gl.VERTEX_SHADER,vertex));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const position=gl.getAttribLocation(program,'pos');gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
  const texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
  for(const wrap of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,wrap,gl.CLAMP_TO_EDGE);
  for(const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,art);
  const u=Object.fromEntries(['clock','pouring','impact','gaze'].map(n=>[n,gl.getUniformLocation(program,n)]));
  return (time,flow,impact,x,y)=>{
    gl.viewport(0,0,canvas.width,canvas.height);gl.uniform1f(u.clock,time%3600);gl.uniform1f(u.pouring,flow);gl.uniform1f(u.impact,impact);gl.uniform2f(u.gaze,x,y);gl.drawArrays(gl.TRIANGLES,0,3);
  };
}
