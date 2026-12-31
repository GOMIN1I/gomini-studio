/* Living silk: one tiny fragment shader. It is cheap on purpose — drawn at a few hundred pixels wide,
   ~20 frames a second, upscaled by the compositor, and fully stopped when nobody is looking. */
const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FRAG = `precision mediump float;
uniform vec2 r;uniform float t;uniform float light;
float fold(vec2 p){
  // long diagonal pleats, bent by two slow waves; the power sharpens crests the way cloth creases
  p+=vec2(.55*sin(p.y*.9+t*.16),.42*sin(p.x*.8-t*.12));
  p+=vec2(.22*sin(p.y*2.1-t*.10+p.x),.20*cos(p.x*1.7+t*.14));
  float w=p.x*1.25+p.y*2.6;
  float a=sin(w),b=sin(w*1.9+p.x*1.6+t*.09);
  return a*.62+sign(a)*pow(abs(a),2.6)*.3+b*.24;
}
void main(){
  vec2 uv=gl_FragCoord.xy/r.y;
  vec2 p=uv*vec2(1.35,1.55);
  float e=.02,h=fold(p);
  vec2 g=vec2(fold(p+vec2(e,0.))-h,fold(p+vec2(0.,e))-h)/e;
  vec3 n=normalize(vec3(-g*.55,1.));
  float d=max(dot(n,normalize(vec3(-.45,.65,.62))),0.);
  float s=pow(max(dot(n,normalize(vec3(-.25,.5,.83))),0.),16.);
  float rim=pow(1.-n.z,1.7);
  vec3 dark=mix(vec3(.045,.008,.016),vec3(.47,.026,.075),d*d);
  dark+=vec3(.78,.10,.13)*s*.62+vec3(.55,.05,.16)*rim*.34;
  dark+=vec3(.95,.36,.20)*pow(s,3.)*.22;
  vec3 pale=mix(vec3(.86,.71,.69),vec3(.985,.945,.925),smoothstep(.15,.95,d));
  pale+=vec3(.05,.03,.02)*s;pale=mix(pale,vec3(.80,.45,.46),rim*.26);
  vec3 c=mix(dark,pale,light);
  float k=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;
  gl_FragColor=vec4(c+k*.012,1.);
}`;

export function startSilk(canvas, { light = false, still = false } = {}) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = { r: gl.getUniformLocation(prog, 'r'), t: gl.getUniformLocation(prog, 't'), light: gl.getUniformLocation(prog, 'light') };

  let mode = light ? 1 : 0, shown = mode, clock = 40, last = 0, timer = 0, dead = false;
  const draw = () => {
    gl.uniform2f(U.r, canvas.width, canvas.height);
    gl.uniform1f(U.t, clock);
    gl.uniform1f(U.light, shown);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const size = () => {
    const w = Math.min(480, Math.max(200, Math.round(innerWidth / 3)));
    canvas.width = w; canvas.height = Math.max(120, Math.round(w * innerHeight / Math.max(1, innerWidth)));
    gl.viewport(0, 0, canvas.width, canvas.height);
    draw();
  };
  const awake = () => !dead && !document.hidden && document.hasFocus();
  const tick = (now = performance.now()) => {
    timer = 0;
    clock += Math.min(0.1, (now - last) / 1000); last = now;
    shown += (mode - shown) * 0.18;
    if (Math.abs(mode - shown) < 0.004) shown = mode;
    draw();
    if (awake() && (!still || shown !== mode)) timer = setTimeout(() => requestAnimationFrame(tick), 48);
  };
  const wake = () => { if (awake() && !timer && (!still || shown !== mode)) { last = performance.now(); timer = setTimeout(() => requestAnimationFrame(tick), 0); } };
  size();
  addEventListener('resize', size);
  addEventListener('focus', wake);
  document.addEventListener('visibilitychange', wake);
  wake();
  return {
    setLight(v) { mode = v ? 1 : 0; if (still || !awake()) { shown = mode; draw(); } else wake(); },
    stop() {
      dead = true; clearTimeout(timer);
      removeEventListener('resize', size); removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake);
    },
  };
}
