/* One shader for every printed texture: it looks at a picture through a grid of cells and decides, cell by cell, how much ink each gets. */
export type Pattern = "malla" | "bayer" | "puntos" | "lineas" | "ascii" | "grano";
export interface DitherOptions {
  pattern: Pattern;
  /** Side of a cell in CSS pixels. */
  cell: number;
  /** Tones per channel. Under 8 it looks like a poster, over 16 the pattern disappears. */
  levels: number;
  contrast: number;
  brightness: number;
  /** 0 grey, 1 the picture's colours. */
  saturation: number;
  /** Paper colour, seen between the ink. */
  paper: [number, number, number];
  /** One ink for everything, or null for the picture's own colours. */
  ink: [number, number, number] | null;
  /** Swap light and dark: ink on paper instead of light on black. */
  invert: boolean;
  /** Where the picture is held when it is cut, 0 to 1. */
  focus: [number, number];
  zoom: number;
  /** How far the picture wanders, 0 for still. */
  drift: number;
}
export const DITHER: DitherOptions = { pattern: "malla", cell: 3, levels: 6, contrast: 1.1, brightness: 0, saturation: 1, paper: [0, 0, 0], ink: null, invert: false, focus: [0.5, 0.5], zoom: 1, drift: 0 };
export const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

const PATTERNS: Pattern[] = ["malla", "bayer", "puntos", "lineas", "ascii", "grano"];
const GLYPHS = " .:-=+*coO#%@";
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uPic, uGlyphs; uniform vec2 uRes, uPicSize, uFocus; uniform float uCell, uLevels, uContrast, uBright, uSat, uZoom, uDrift, uTime; uniform vec3 uPaper, uInk; uniform int uPattern; uniform bool uMono, uInvert;
out vec4 o;
float bayer(ivec2 p){ int v=0; for(int i=0;i<3;i++){ int m=2-i; int x=(p.x>>i)&1, y=(p.y>>i)&1; v|=((x^y)<<1|y)<<(2*m);} return (float(v)+.5)/64.; }
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 pic(vec2 px){ float s=max(uRes.x/uPicSize.x,uRes.y/uPicSize.y)*uZoom; vec2 size=uPicSize*s; vec2 off=(size-uRes)*uFocus; vec2 wander=vec2(sin(uTime*.05),cos(uTime*.037))*uDrift; vec2 uv=(px+off+wander)/size; vec3 c=texture(uPic,vec2(uv.x,uv.y)).rgb; float l=dot(c,vec3(.299,.587,.114)); c=mix(vec3(l),c,uSat); return clamp((c-.5)*uContrast+.5+uBright,0.,1.); }
void main(){
  vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
  vec2 id=floor(px/uCell); vec2 f=fract(px/uCell); vec3 c=pic((id+.5)*uCell); float l=dot(c,vec3(.299,.587,.114)); float amount=uInvert?1.-l:l;
  vec3 ink=uMono?uInk:c; float on=0.;
  if(uPattern==0){ float t=bayer(ivec2(id)); on=step(t,amount*1.06); vec2 e=step(vec2(.16),f); on*=e.x*e.y; if(!uMono) ink=mix(c,vec3(max(max(c.r,c.g),c.b))*normalize(c+.001)*1.1,.25); }
  else if(uPattern==1){ float t=bayer(ivec2(id))-.5; if(uMono) on=step(t+.5,amount); else { vec3 q=floor(c*(uLevels-1.)+.5+t*.98)/(uLevels-1.); o=vec4(q,1.); return; } }
  else if(uPattern==2){ float r=sqrt(amount)*.62; vec2 g=f; if(mod(id.y,2.)>.5){ vec2 p2=px+vec2(uCell*.5,0.); id=floor(p2/uCell); g=fract(p2/uCell); c=pic((id+.5)*uCell-vec2(uCell*.5,0.)); l=dot(c,vec3(.299,.587,.114)); amount=uInvert?1.-l:l; r=sqrt(amount)*.62; if(!uMono) ink=c; } float d=length(g-.5); on=1.-smoothstep(r-.7/uCell,r+.7/uCell,d); }
  else if(uPattern==3){ vec3 cl=pic(vec2(px.x,(id.y+.5)*uCell)); float ll=dot(cl,vec3(.299,.587,.114)); float a=uInvert?1.-ll:ll; float d=abs(f.y-.5); on=1.-smoothstep(a*.5-.7/uCell,a*.5+.7/uCell,d); if(!uMono) ink=cl; }
  else if(uPattern==4){ float n=float(${GLYPHS.length}); float g=floor(clamp(amount,0.,.999)*n); on=texture(uGlyphs,vec2((g+f.x)/n,f.y)).r; }
  else { vec3 s=pic(px); float g=(hash(floor(px/max(1.,uCell*.4)))-.5)*(.5/uLevels)*2.; o=vec4(clamp((uMono?mix(uPaper,uInk,uInvert?1.-dot(s,vec3(.299,.587,.114)):dot(s,vec3(.299,.587,.114))):s)+g,0.,1.),1.); return; }
  o=vec4(mix(uPaper,ink,clamp(on,0.,1.)),1.);
}`;
const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.,1.); }`;

let glyphs: HTMLCanvasElement | undefined;
function glyphAtlas() {
  if (glyphs) return glyphs;
  const s = 48;
  glyphs = Object.assign(document.createElement("canvas"), { width: s * GLYPHS.length, height: s });
  const g = glyphs.getContext("2d")!;
  g.fillStyle = "#000"; g.fillRect(0, 0, glyphs.width, s);
  g.fillStyle = "#fff"; g.font = `600 ${s * 0.95}px "Geist Mono", monospace`; g.textAlign = "center"; g.textBaseline = "middle";
  [...GLYPHS].forEach((c, i) => g.fillText(c, s * (i + 0.5), s * 0.54));
  return glyphs;
}

export type Picture = HTMLImageElement | HTMLCanvasElement | ImageBitmap;
export function createDither(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  const shader = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog); gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, "p"); gl.vertexAttribPointer(gl.getAttribLocation(prog, "p"), 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  const texture = (unit: number, src: Picture) => { gl.activeTexture(gl.TEXTURE0 + unit); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT], [gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); return t; };
  texture(1, glyphAtlas());
  let pic: WebGLTexture | null = null;
  let size: [number, number] = [1, 1];
  return {
    picture(src: Picture) { if (pic) gl.deleteTexture(pic); pic = texture(0, src); size = [src.width, src.height]; },
    draw(opts: DitherOptions, seconds = 0) {
      if (!pic) return;
      // A canvas in a shrunken preview still draws at its own size, so the pattern keeps its scale.
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(canvas.offsetWidth * dpr)), h = Math.max(1, Math.round(canvas.offsetHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.uniform1i(u("uPic"), 0); gl.uniform1i(u("uGlyphs"), 1); gl.uniform2f(u("uRes"), w, h); gl.uniform2f(u("uPicSize"), ...size); gl.uniform2f(u("uFocus"), ...opts.focus);
      gl.uniform1f(u("uCell"), Math.max(1, Math.round(opts.cell * dpr))); gl.uniform1f(u("uLevels"), opts.levels); gl.uniform1f(u("uContrast"), opts.contrast); gl.uniform1f(u("uBright"), opts.brightness); gl.uniform1f(u("uSat"), opts.saturation); gl.uniform1f(u("uZoom"), opts.zoom); gl.uniform1f(u("uDrift"), opts.drift * dpr); gl.uniform1f(u("uTime"), seconds);
      gl.uniform3f(u("uPaper"), ...opts.paper); gl.uniform3f(u("uInk"), ...(opts.ink ?? [1, 1, 1])); gl.uniform1i(u("uMono"), +!!opts.ink); gl.uniform1i(u("uInvert"), +opts.invert); gl.uniform1i(u("uPattern"), PATTERNS.indexOf(opts.pattern));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

const pictures = new Map<string, Promise<HTMLImageElement>>();
export function loadPicture(src: string) {
  if (!pictures.has(src)) pictures.set(src, new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; }));
  return pictures.get(src)!;
}
