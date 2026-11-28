// Reserva em WebGL para navegadores sem WebGPU. Mesma conta do silk.wgsl (seda + vidro).
import { MAX_PANES, type Renderer, type Scene } from "./scene";

const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";

// GLSL ES 1.0 só garante índice de array uniform com o contador do laço: por isso o painel
// mais próximo é copiado dentro do laço em vez de guardar o índice.
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
#define MAX ${MAX_PANES}
uniform vec2 R;
uniform vec2 S;
uniform float T;
uniform float L;
uniform float N;
uniform vec4 P[MAX];
uniform vec4 M[MAX];

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dot(hash2(i), f), dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
             mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p, float octaves) {
  float v = 0.0, amp = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) {
    if (float(i) >= octaves) break;
    v += amp * noise(p);
    p = m * p;
    amp *= 0.5;
  }
  return v;
}
vec3 silk(vec2 px, float o) {
  vec2 uv = vec2(px.x / S.x, 1.0 - px.y / S.y);
  vec2 p = uv * vec2(S.x / S.y, 1.0) * 1.25;
  float s = T * 0.03;
  vec2 q = vec2(fbm(p + vec2(0.0, s), o), fbm(p + vec2(5.2, 1.3) - s, o));
  vec2 w = vec2(fbm(p + 1.7 * q + vec2(1.7, 9.2) + 0.5 * s, o), fbm(p + 1.7 * q + vec2(8.3, 2.8) - 0.4 * s, o));
  float f = fbm(p + 1.6 * w, o);
  float b = clamp(0.48 + 1.3 * f + 0.8 * (uv.y - 0.45) + 0.35 * (uv.x - 0.5), 0.0, 1.0);
  vec3 c0 = mix(vec3(0.008, 0.01, 0.06), vec3(0.74, 0.77, 0.97), L);
  vec3 c1 = mix(vec3(0.05, 0.06, 0.31), vec3(0.85, 0.81, 0.99), L);
  vec3 c2 = mix(vec3(0.36, 0.15, 0.54), vec3(0.91, 0.84, 0.96), L);
  vec3 c3 = mix(vec3(0.92, 0.70, 0.22), vec3(1.0, 0.89, 0.58), L);
  vec3 c = mix(c0, c1, smoothstep(0.04, 0.4, b));
  c = mix(c, c2, smoothstep(0.38, 0.72, b));
  c = mix(c, c3, smoothstep(0.68, 0.98, b));
  float k = smoothstep(0.45, 0.95, length(w));
  c += 0.05 * (1.0 - L) * vec3(0.9, 0.7, 0.35) * k;
  c = mix(c, vec3(1.0), L * 0.62 * k);
  c = mix(c, c * vec3(0.86, 0.85, 0.98), L * (1.0 - smoothstep(0.0, 0.3, b)));
  return c;
}
float paneSd(vec2 px, vec4 rect, float radius) {
  vec2 hs = rect.zw * 0.5; // "half" é palavra reservada no GLSL ES
  vec2 q = abs(px - rect.xy - hs) - hs + vec2(radius);
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, R.y - gl_FragCoord.y) * (S / R);
  float d = 1e6;
  vec4 rect = vec4(0.0);
  vec4 info = vec4(0.0);
  float shade = 0.0;
  for (int i = 0; i < MAX; i++) {
    if (float(i) >= N) break;
    vec4 r = P[i];
    vec4 m = M[i];
    float di = paneSd(px, r, m.x);
    if (di < d) { d = di; rect = r; info = m; }
    float ds = paneSd(px - vec2(0.0, 10.0), r, m.x);
    shade = max(shade, m.y * exp(-max(ds, 0.0) / 20.0));
  }
  float coverage = (1.0 - smoothstep(-1.0, 1.0, d)) * info.y;
  vec3 bg = vec3(0.0);
  if (coverage < 0.999) bg = silk(px, 5.0) * (1.0 - shade * mix(0.42, 0.16, L));
  if (coverage <= 0.001) { gl_FragColor = vec4(bg, 1.0); return; }

  float e = max(-d, 0.0);
  float bevel = clamp(min(rect.z, rect.w) * 0.14, 18.0, 44.0);
  float t = clamp(1.0 - e / bevel, 0.0, 1.0);
  float profile = t * t;
  vec2 g = vec2(paneSd(px + vec2(1.0, 0.0), rect, info.x) - paneSd(px - vec2(1.0, 0.0), rect, info.x),
                paneSd(px + vec2(0.0, 1.0), rect, info.x) - paneSd(px - vec2(0.0, 1.0), rect, info.x));
  vec2 nrm = dot(g, g) > 1e-6 ? normalize(g) : vec2(0.0);
  vec2 disp = nrm * (profile * 70.0 + pow(t, 6.0) * 80.0);

  vec3 glass;
  if (t > 0.0) {
    glass = vec3(silk(px + disp * 1.35, 3.0).r, silk(px + disp, 3.0).g, silk(px + disp * 0.65, 3.0).b);
  } else {
    glass = silk(px, 3.0);
  }
  float lum = dot(glass, vec3(0.299, 0.587, 0.114));
  glass = mix(vec3(lum), glass, 1.25 + 0.75 * t);
  glass *= 1.0 + mix(0.35, 0.08, L) * t;
  vec4 tint = mix(vec4(0.02, 0.025, 0.08, 0.68), vec4(1.0, 1.0, 1.0, 0.5), L);
  glass = mix(glass, tint.rgb, tint.a * (1.0 - 0.85 * smoothstep(0.0, 0.9, t)));

  vec2 lightDir = normalize(vec2(-0.55, -0.85));
  float facing = 0.5 + 0.5 * dot(nrm, lightDir);
  float rim = exp(-e / 1.6);
  float sheen = 0.5 + 0.5 * sin(T * 0.25 + (px.x - px.y) * 0.006);
  glass += vec3(rim * facing * mix(0.34, 0.5, L) * (0.75 + 0.25 * sheen));
  glass += vec3(profile * pow(facing, 3.0) * mix(0.1, 0.16, L));
  glass -= vec3(profile * max(nrm.y, 0.0) * mix(0.05, 0.025, L));
  gl_FragColor = vec4(mix(bg, glass, coverage), 1.0);
}`;

export function createWebGLRenderer(canvas: HTMLCanvasElement): Renderer | null {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "a");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = (name: string) => gl.getUniformLocation(prog, name);
  const uR = u("R");
  const uS = u("S");
  const uT = u("T");
  const uL = u("L");
  const uN = u("N");
  const uP = u("P");
  const uM = u("M");
  return {
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    },
    draw(s: Scene) {
      gl.uniform2f(uR, canvas.width, canvas.height);
      gl.uniform2f(uS, s.width, s.height);
      gl.uniform1f(uT, s.time);
      gl.uniform1f(uL, s.light);
      gl.uniform1f(uN, s.count);
      gl.uniform4fv(uP, s.panes);
      gl.uniform4fv(uM, s.style);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    },
  };
}
