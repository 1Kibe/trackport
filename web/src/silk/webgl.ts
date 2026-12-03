// Reserva em WebGL para navegadores sem WebGPU, com a mesma conta e as mesmas duas passadas do
// WebGPU: a seda (silk.wgsl) vai para uma textura num framebuffer e o vidro (glass.wgsl) lê dela.
// A lente segue a do liquidGL (https://github.com/naughtyduk/liquidGL, MIT © NaughtyDuk).
import { MAX_PANES, type Renderer, type Scene } from "./scene";

const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
const PRECISION = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

// px de CSS a partir do topo, como no WebGPU (gl_FragCoord começa embaixo)
const SILK = `${PRECISION}
uniform vec2 R;
uniform vec2 S;
uniform float T;
uniform float L;
uniform vec4 DK[4];
uniform vec4 LT[4];
uniform vec2 K;
uniform vec4 CV;
uniform sampler2D CA;
uniform sampler2D CB;
vec2 mirror(vec2 t) { return abs(mod(t, 2.0) - 1.0); }
// Capa quase pura (a mesma conta de silk.wgsl): de 80% da intensidade da capa para cima, a seda pesa cada vez menos nela.
float pureness(float q) { return smoothstep(0.8, 1.0, q); }
vec2 coverUv(vec2 uv, vec2 w, vec2 q, float f) {
  return mirror(vec2(uv.x * S.x / S.y, uv.y) * 0.55 + (1.0 - 0.65 * f) * (0.95 * w + 0.35 * q) + vec2(0.13, 0.27));
}
float coverLight(float shade, float f) { return mix(0.22 + 1.25 * shade, 0.85 + 0.3 * shade, f); }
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
  vec3 c0 = mix(DK[0].rgb, LT[0].rgb, L);
  vec3 c1 = mix(DK[1].rgb, LT[1].rgb, L);
  vec3 c2 = mix(DK[2].rgb, LT[2].rgb, L);
  vec3 c3 = mix(DK[3].rgb, LT[3].rgb, L);
  vec3 c = mix(c0, c1, smoothstep(0.04, 0.4, b));
  c = mix(c, c2, smoothstep(0.38, 0.72, b));
  c = mix(c, c3, smoothstep(0.68, 0.98, b));
  float k = smoothstep(0.45, 0.95, length(w));
  c += 0.05 * (1.0 - L) * K.x * vec3(0.9, 0.7, 0.35) * k;
  c = mix(c, vec3(1.0), L * 0.62 * k);
  c = mix(c, c * vec3(0.86, 0.85, 0.98), L * K.y * (1.0 - smoothstep(0.0, 0.3, b)));
  // Capa na seda, a mesma conta de silk.wgsl: as dobras (q, w) deformam a capa e a luz e a sombra da seda a iluminam.
  float qa = CV.x;
  float qb = CV.y;
  if (qa > 0.0 || qb > 0.0) {
    float shade = clamp(dot(c, vec3(0.299, 0.587, 0.114)) / max(dot(c3, vec3(0.299, 0.587, 0.114)), 0.001), 0.0, 1.0);
    vec3 ca = c;
    vec3 cb = c;
    if (qa > 0.0) {
      float fa = pureness(qa);
      ca = mix(c, texture2D(CA, coverUv(uv, w, q, fa)).rgb * coverLight(shade, fa) + 0.10 * k * (1.0 - fa), qa);
    }
    if (qb > 0.0) {
      float fb = pureness(qb);
      cb = mix(c, texture2D(CB, coverUv(uv, w, q, fb)).rgb * coverLight(shade, fb) + 0.10 * k * (1.0 - fb), qb);
    }
    c = mix(ca, cb, CV.z);
  }
  return c;
}
void main() {
  gl_FragColor = vec4(silk(vec2(gl_FragCoord.x, R.y - gl_FragCoord.y) * (S / R), 5.0), 1.0);
}`;

// GLSL ES 1.0 só garante índice de array uniform com o contador do laço: por isso o painel
// mais próximo e o pai são copiados dentro do laço em vez de guardar o índice.
const GLASS = `${PRECISION}
#define MAX ${MAX_PANES}
uniform vec2 R;
uniform vec2 S;
uniform float T;
uniform float L;
uniform float N;
uniform float V;
uniform vec4 F;
uniform vec4 P[MAX];
uniform vec4 M[MAX];
uniform vec4 C[MAX];
uniform vec4 G[MAX];
uniform sampler2D B;

// Meia largura da rampa de antialias da borda, em px de CSS: o mesmo valor e o mesmo motivo de EDGE em
// glass.wgsl (a rampa, o corte do vidro em outerGlass e a seleção do painel precisam concordar).
const float EDGE = 1.0;
// Quanto a rampa vai para dentro do card, em px de CSS: o mesmo valor e o mesmo motivo de INSET em glass.wgsl.
const float INSET = 0.5;
// Meia largura da faixa do canto da lente: o mesmo valor e o mesmo motivo de FAN em glass.wgsl.
const float FAN = 0.35;

vec3 back(vec2 px) {
  return texture2D(B, vec2(px.x / S.x, 1.0 - px.y / S.y)).rgb;
}float roundedSd(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
float paneSd(vec2 px, vec4 rect, float radius) {
  vec2 hs = rect.zw * 0.5; // "half" é palavra reservada no GLSL ES
  return roundedSd(px - rect.xy - hs, hs, radius);
}
vec3 corner(vec2 p, vec2 b, float r, float bevel) {
  vec2 q = abs(p) - b + vec2(r);
  float k = max(min(max(r, FAN * bevel), min(b.x, b.y) - bevel), 0.001);
  float t = clamp((q.x - q.y) / k, -1.0, 1.0);
  float len = length(max(q, vec2(0.0)));
  float side = max(q.x, q.y) + 0.25 * k * (1.0 - abs(t)) * (1.0 - abs(t));
  float depth = r - mix(side, len, smoothstep(0.0, max(r, 0.001), len));
  float h = sqrt(2.0 - t * t);
  vec2 n = 0.5 * vec2(h + t, h - t);
  return vec3(sign(p) * normalize(n * smoothstep(vec2(0.0), vec2(0.5), n)), depth);
}
vec4 visible(vec4 rect) {
  vec2 lo = max(rect.xy, vec2(0.0));
  vec2 hi = max(min(rect.xy + rect.zw, S), lo + vec2(1.0));
  return vec4(lo, hi - lo);
}
vec2 still(vec2 px, vec4 rect, bool inner) {
  vec4 vis = visible(rect);
  vec2 focus = vis.xy + vis.zw * 0.5;
  return focus + (px - focus) / (inner ? 1.05 : 1.12);
}
vec4 lens(vec2 px, vec4 rect, float radius, bool inner) {
  vec2 b = rect.zw * 0.5;
  vec2 center = rect.xy + b;
  float shortSide = min(rect.z, rect.w);
  float influence = 1.0 - smoothstep(0.0, 0.45 * shortSide, length(px - F.xy));
  vec2 pd = px - F.zw * influence;
  vec2 p = pd - center;
  float bevel = (inner ? 0.137 : 0.22) * shortSide;
  vec3 c = corner(p, b, radius, bevel);
  float edge = 1.0 - smoothstep(0.0, bevel, c.z);
  float amount = (edge * 0.022 + pow(edge, 10.0) * (inner ? 0.07 : 0.13)) * S.x;
  float centreBlend = smoothstep(0.15, 0.45, length(p / shortSide));
  return vec4(still(pd, rect, inner), c.xy * amount * centreBlend);
}
vec4 room(vec4 rect, vec4 area, bool inner) {
  vec4 vis = visible(rect);
  vec2 slack = vis.zw * 0.5 * (1.0 - 1.0 / (inner ? 1.05 : 1.12));
  return max(vec4(vis.xy - area.xy, area.xy + area.zw - vis.xy - vis.zw) + slack.xyxy, vec4(1.0));
}
vec2 reach(vec2 start, vec2 to, vec4 space) {
  vec2 d = to - start;
  vec2 knee = 0.5 * vec2(d.x > 0.0 ? space.z : space.x, d.y > 0.0 ? space.w : space.y);
  vec2 over = max(abs(d) - knee, vec2(0.0));
  return start + sign(d) * (min(abs(d), knee) + over * knee / (over + knee));
}
vec3 finish(vec3 seen, vec2 px, vec4 rect, bool inner) {
  // camada de leitura do fundo conforme a música (a mesma conta de glass.wgsl): só no vidro de primeiro nível
  vec3 c0 = seen * (1.0 - (inner ? 0.0 : V));
  vec4 dye = inner ? vec4(0.0, 0.0, 0.0, 0.2) : vec4(0.1, 0.11, 0.26, 0.3);
  vec3 c = mix(c0, c0 * dye.rgb, dye.a * (1.0 - L));
  c = mix(c, vec3(1.0), (inner ? 0.18 : 0.12) * L);
  vec4 vis = visible(rect);
  vec2 uv = (px - vis.xy) / vis.zw;
  vec2 lp1 = vec2(sin(T * 0.2), cos(T * 0.3)) * 0.6 + 0.5;
  vec2 lp2 = vec2(sin(-T * 0.4 + 1.5), cos(T * 0.25 - 0.5)) * 0.6 + 0.5;
  float h = smoothstep(0.4, 0.0, distance(uv, lp1)) * 0.05 + smoothstep(0.5, 0.0, distance(uv, lp2)) * 0.04;
  return c + vec3(h);
}
vec3 glassAt(vec2 px, vec4 rect, vec4 style, bool aberration) {
  vec4 o = lens(px, rect, style.x, false);
  vec2 start = still(px, rect, false);
  vec4 space = room(rect, vec4(vec2(0.0), S), false);
  vec2 s = o.xy + o.zw;
  vec3 c;
  if (aberration && dot(o.zw, o.zw) > 0.25) {
    vec2 ch = o.zw * 0.75 * smoothstep(0.5, 1.0, length(o.zw));
    c = vec3(back(reach(start, s - ch, space)).r, back(reach(start, s, space)).g, back(reach(start, s + ch, space)).b);
  } else {
    c = back(reach(start, s, space));
  }
  return finish(c, px, rect, false);
}
// Largura, em px de CSS, em que o vidro some perto do topo e da base da área que rola. É a mesma
// distância da máscara do DOM (--scroll-fade em styles.css) e de FADE em scene.ts.
const float FADE = 28.0;
// Quanto do vidro de um painel aparece neste pixel (ver clip_fade em glass.wgsl).
float clipFade(vec2 px, vec4 clip, vec2 fl) {
  float top = fl.x > 0.5 ? clamp((px.y - clip.y) / FADE, 0.0, 1.0) : clamp(px.y - clip.y + 0.5, 0.0, 1.0);
  float bottom = fl.y > 0.5 ? clamp((clip.w - px.y) / FADE, 0.0, 1.0) : clamp(clip.w - px.y + 0.5, 0.0, 1.0);
  float h = clamp(px.x - clip.x + 0.5, 0.0, 1.0) * clamp(clip.z - px.x + 0.5, 0.0, 1.0);
  return top * bottom * h;
}
vec3 outerGlass(vec2 px, vec4 rect, vec4 style, bool aberration) {
  if (paneSd(px, rect, style.x) + INSET > EDGE) return back(px);
  return glassAt(px, rect, style, aberration);
}
vec3 innerGlass(vec2 px, vec4 rect, vec4 style, vec4 prect, vec4 pstyle) {
  vec4 o = lens(px, rect, style.x, true);
  vec2 start = still(px, rect, true);
  vec4 space = room(rect, visible(prect), true);
  vec2 s = o.xy + o.zw;
  vec3 c;
  if (dot(o.zw, o.zw) > 0.25) {
    vec2 ch = o.zw * 0.24 * smoothstep(0.5, 1.0, length(o.zw));
    c = vec3(glassAt(reach(start, s - ch, space), prect, pstyle, false).r, glassAt(reach(start, s, space), prect, pstyle, false).g,
             glassAt(reach(start, s + ch, space), prect, pstyle, false).b);
  } else {
    c = glassAt(reach(start, s, space), prect, pstyle, false);
  }
  return finish(c, px, rect, true);
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, R.y - gl_FragCoord.y) * (S / R);
  float shadowK = mix(0.24, 0.09, L);
  float inner = -1.0;
  float dIn = 1e6;
  float level = -1.0;
  vec4 rect = vec4(0.0);
  vec4 style = vec4(0.0);
  vec4 clip = vec4(0.0);
  vec2 fl = vec2(0.0);
  float shadeTop = 0.0;
  for (int i = 0; i < MAX; i++) {
    if (float(i) >= N) break;
    vec4 r = P[i];
    vec4 m = M[i];
    float di = paneSd(px, r, m.x);
    // um painel cortado neste pixel não o toma de outro: senão abre um buraco no vidro de quem está atrás
    if (di + INSET < EDGE && clipFade(px, C[i], G[i].xy) > 0.0 && (m.w > level || (m.w == level && di < dIn))) {
      inner = float(i); dIn = di; level = m.w; rect = r; style = m; clip = C[i]; fl = G[i].xy;
    }
    if (m.w < 0.5) shadeTop = max(shadeTop, m.y * clipFade(px, C[i], G[i].xy) * exp(-max(paneSd(px - vec2(0.0, 8.0), r, m.x), 0.0) / 16.0));
  }
  if (inner < 0.0) { gl_FragColor = vec4(back(px) * (1.0 - shadeTop * shadowK), 1.0); return; }

  vec4 prect = vec4(0.0);
  vec4 pstyle = vec4(0.0);
  float shadeKids = 0.0;
  for (int k = 0; k < MAX; k++) {
    if (float(k) >= N) break;
    vec4 r = P[k];
    vec4 m = M[k];
    if (abs(style.z - float(k)) < 0.5) { prect = r; pstyle = m; }
    if (abs(m.z - inner) < 0.5) shadeKids = max(shadeKids, m.y * clipFade(px, C[k], G[k].xy) * exp(-max(paneSd(px - vec2(0.0, 5.0), r, m.x), 0.0) / 10.0));
  }
  bool nested = style.z > -0.5;
  vec3 glass = nested ? innerGlass(px, rect, style, prect, pstyle) : outerGlass(px, rect, style, true);
  glass *= 1.0 - shadeKids * shadowK;

  float coverage = clamp(0.5 - (dIn + INSET) / (2.0 * EDGE), 0.0, 1.0) * style.y * clipFade(px, clip, fl);
  if (coverage >= 0.999) { gl_FragColor = vec4(glass, 1.0); return; }
  vec3 base;
  if (nested) {
    float own = style.y * clipFade(px, clip, fl) * exp(-max(paneSd(px - vec2(0.0, 5.0), rect, style.x), 0.0) / 10.0);
    base = outerGlass(px, prect, pstyle, false) * (1.0 - own * shadowK);
  } else {
    base = back(px) * (1.0 - shadeTop * shadowK);
  }
  gl_FragColor = vec4(mix(base, glass, coverage), 1.0);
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
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const link = (fragment: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, vertex);
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(p);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  };
  const silk = link(SILK);
  const glass = link(GLASS);
  if (!silk || !glass) return null;

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  for (const p of [silk, glass]) {
    const loc = gl.getAttribLocation(p, "a");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }

  // as duas capas (a que sai e a que entra), 512×512 cada uma, nas unidades 1 e 2
  const covers = [gl.createTexture(), gl.createTexture()];
  covers.forEach((t, i) => {
    gl.activeTexture(gl.TEXTURE1 + i);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  });
  let toSlot = 0; // a textura da capa que entra; a outra é a que sai
  gl.activeTexture(gl.TEXTURE0);

  // textura da seda, do tamanho do canvas
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const su = (name: string) => gl.getUniformLocation(silk, name);
  const gu = (name: string) => gl.getUniformLocation(glass, name);
  const s = { R: su("R"), S: su("S"), T: su("T"), L: su("L"), DK: su("DK[0]"), LT: su("LT[0]"), K: su("K"), CV: su("CV"), CA: su("CA"), CB: su("CB") };
  const g = { R: gu("R"), S: gu("S"), T: gu("T"), L: gu("L"), N: gu("N"), V: gu("V"), F: gu("F"), P: gu("P"), M: gu("M"), C: gu("C"), G: gu("G"), B: gu("B") };

  return {
    setCover(canvas) {
      toSlot = 1 - toSlot;
      if (!canvas) return;
      gl.activeTexture(gl.TEXTURE1 + toSlot);
      gl.bindTexture(gl.TEXTURE_2D, covers[toSlot]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.activeTexture(gl.TEXTURE0);
    },
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.viewport(0, 0, width, height);
    },
    draw(scene: Scene) {
      const w = canvas.width;
      const h = canvas.height;
      // 1) seda na textura
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.useProgram(silk);
      gl.uniform2f(s.R, w, h);
      gl.uniform2f(s.S, scene.width, scene.height);
      gl.uniform1f(s.T, scene.time);
      gl.uniform1f(s.L, scene.light);
      gl.uniform4fv(s.DK, scene.palette.dark);
      gl.uniform4fv(s.LT, scene.palette.light);
      gl.uniform2fv(s.K, scene.palette.tint);
      // a textura 0 é a da seda (lida pelo vidro); as capas ficam nas unidades 1 (A) e 2 (B)
      const cover = scene.cover;
      const aIsTo = toSlot === 0;
      gl.uniform4f(s.CV, aIsTo ? cover.to : cover.from, aIsTo ? cover.from : cover.to, aIsTo ? 1 - cover.t : cover.t, 0);
      gl.uniform1i(s.CA, 1);
      gl.uniform1i(s.CB, 2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // 2) vidro no canvas, lendo a seda
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.useProgram(glass);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(g.B, 0);
      gl.uniform2f(g.R, w, h);
      gl.uniform2f(g.S, scene.width, scene.height);
      gl.uniform1f(g.T, scene.time);
      gl.uniform1f(g.L, scene.light);
      gl.uniform1f(g.N, scene.count);
      gl.uniform1f(g.V, scene.cover.veil);
      gl.uniform4fv(g.F, scene.pointer);
      gl.uniform4fv(g.P, scene.panes);
      gl.uniform4fv(g.M, scene.style);
      gl.uniform4fv(g.C, scene.clip);
      gl.uniform4fv(g.G, scene.fade);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      covers.forEach((t) => gl.deleteTexture(t));
      gl.deleteBuffer(buf);
      gl.deleteProgram(silk);
      gl.deleteProgram(glass);
      gl.deleteShader(vertex);
    },
  };
}