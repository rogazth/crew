/* One wall and the light that falls on it. Everything the agents have to say is said by moving, warming or dimming that light. */
export type RGB = [number, number, number];
/** The light of a window on the wall, in CSS pixels. */
export interface Patch {
  x: number;
  y: number;
  /** Half width and half height. */
  w: number;
  h: number;
  /** How wide the edge of the light is: a far window is soft. */
  soft: number;
  color: RGB;
  amount: number;
}
export interface Scene {
  wall: RGB;
  /** Turn and slant of both patches, in radians and as a ratio. One sun, one angle. */
  turn: number;
  slant: number;
  day: Patch;
  call: Patch;
  /** The light that travels along the edge of the window. */
  edge: { color: RGB; amount: number; x: number; y: number };
  dusk: { color: RGB; amount: number };
}

const FRAG = `precision highp float;
uniform vec2 uRes; uniform vec3 uWall; uniform vec2 uAng;
uniform vec4 uDay; uniform vec4 uDayC; uniform float uDayS;
uniform vec4 uCall; uniform vec4 uCallC; uniform float uCallS;
uniform vec4 uEdge; uniform vec2 uEdgeP; uniform vec4 uDusk;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float box(float x, float a, float s) { return smoothstep(-a - s, -a + s, x) * (1. - smoothstep(a - s, a + s, x)); }
/* Two panes across and three down. The bars are thin and the light is wide, so they arrive blurred, like a real shadow. */
float window(vec2 p, vec4 w, float s, float bars) {
  p -= w.xy;
  float c = cos(uAng.x), n = sin(uAng.x);
  p = vec2(c * p.x + n * p.y, -n * p.x + c * p.y);
  p.x += p.y * uAng.y;
  /* The far end of the light is softer than the near one. */
  s *= 1. + .9 * smoothstep(-w.w, w.w, p.y);
  float lit = box(p.x, w.z, s) * box(p.y, w.w, s);
  float bar = max(box(p.x, 5., s * .34), max(box(p.y - w.w * .34, 5., s * .34), box(p.y + w.w * .34, 5., s * .34)));
  return lit * (1. - bars * bar) * (1. - .35 * smoothstep(-w.w, w.w * 1.3, p.y));
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec3 col = uWall;
  /* Plaster: two slow noises, one percent. Without it the light looks like a gradient and not like a wall. */
  vec2 q = mat2(.8, .6, -.6, .8) * p;
  col *= 1. + (noise(q * .011) - .5) * .022 + (noise(q.yx * .05 + 7.) - .5) * .008;
  col = mix(col, uDayC.rgb, uDayC.a * window(p, uDay, uDayS, .5));
  col = mix(col, uDusk.rgb, uDusk.a * exp(-(uRes.y - p.y) / (uRes.y * .17)) * (.62 + .38 * smoothstep(0., uRes.x, p.x)));
  col = mix(col, uCallC.rgb, uCallC.a * window(p, uCall, uCallS, .5));
  float d = min(min(p.x, uRes.x - p.x), min(p.y, uRes.y - p.y));
  float near = exp(-pow(distance(p, uEdgeP) / 400., 2.));
  col = mix(col, uEdge.rgb, uEdge.a * near * min(1., .85 * exp(-d / 28.) + .7 * exp(-d / 5.)));
  /* Half a level of noise each way: enough to break the bands, too little to be seen. */
  col += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 17.) - 1.) / 255.;
  gl_FragColor = vec4(col, 1.);
}`;

/** One WebGL context for every place where the light is drawn: browsers keep about sixteen and the lab shows more. */
let shared: ReturnType<typeof engine> | undefined;
function engine() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, "attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }"], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(program, 0, "a");
  gl.vertexAttribPointer(gl.getAttribLocation(program, "a"), 2, gl.FLOAT, false, 0, 0);
  const at = (n: string) => gl.getUniformLocation(program, n);
  const u = Object.fromEntries(["uRes", "uWall", "uAng", "uDay", "uDayC", "uDayS", "uCall", "uCallC", "uCallS", "uEdge", "uEdgeP", "uDusk"].map((n) => [n, at(n)]));
  return { canvas, gl, u };
}

export function paint(out: HTMLCanvasElement, w: number, h: number, s: Scene) {
  if (!shared || shared.gl.isContextLost()) shared = engine();
  const pen = out.getContext("2d");
  if (!shared || !pen || w < 2 || h < 2) return;
  const { canvas, gl, u } = shared;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
  gl.viewport(0, 0, w, h);
  gl.uniform2f(u.uRes!, w, h);
  gl.uniform3f(u.uWall!, ...s.wall);
  gl.uniform2f(u.uAng!, s.turn, s.slant);
  const patch = (name: "uDay" | "uCall", p: Patch) => {
    gl.uniform4f(u[name]!, p.x, p.y, p.w, p.h);
    gl.uniform4f(u[`${name}C`]!, ...p.color, p.amount);
    gl.uniform1f(u[`${name}S`]!, p.soft);
  };
  patch("uDay", s.day);
  patch("uCall", s.call);
  gl.uniform4f(u.uEdge!, ...s.edge.color, s.edge.amount);
  gl.uniform2f(u.uEdgeP!, s.edge.x, s.edge.y);
  gl.uniform4f(u.uDusk!, ...s.dusk.color, s.dusk.amount);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  pen.drawImage(canvas, 0, 0);
}
