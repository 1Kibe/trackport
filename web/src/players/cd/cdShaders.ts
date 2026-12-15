// O CD novo em GLSL (WebGL2), a mesma conta dos mockups aprovados: o disco é intersectado por raio num
// triângulo que cobre o canvas, com a sala refletida, o arco-íris dos sulcos, a capa impressa na prata e o
// centro de uma cor. Diferença do mockup: a seda não é desenhada aqui. O disco vira uma camada
// transparente por cima da seda de verdade: cada cor do mockup que dependia da seda vira o par
// (luz somada, quanto da seda passa), e o quadro final converte isso em alfa pré-multiplicado.

/** Triângulo que cobre a tela; `vUv` de 0 a 1 com y para cima. */
export const SCREEN_V = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
out vec4 o;
`;

/** As luzes do estúdio (janela com caixilho, tubo comprido e um abajur com a cor da capa): centro, meio comprimento, meia largura, cor e força. */
export const LIGHTS = [
  { c: [-0.42, 0.42, 1], a: [0.06, 0.21, 0], b: 0.115, k: [1.0, 1.05, 1.16], f: 5.2 },
  { c: [0.4, 0.06, 1], a: [-0.1, 0.62, 0], b: 0.018, k: [1.12, 1.02, 0.88], f: 15 },
  { c: [-0.02, -0.52, 1], a: [0.07, 0.02, 0], b: 0.05, k: [1, 0.8, 0.6], f: 7 },
] as const;

/** Comprimento de onda em micrômetros -> cor (a curva das cores do arco-íris). */
function spectrum(w: number): [number, number, number] {
  const g = (x: number) => Math.exp(-0.5 * x * x);
  const ss = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const k = ss(0.375, 0.405, w) * (1 - ss(0.69, 0.75, w));
  return [(g((w - 0.612) / 0.044) + 0.28 * g((w - 0.42) / 0.018)) * k, g((w - 0.546) / 0.04) * 0.86 * k, g((w - 0.458) / 0.029) * k];
}

/** O relevo do plástico moldado em cada raio r (mm), com as marcas borradas pelo tamanho do pixel px (mm). */
function relief(r: number, px: number): number {
  const F = 7.5, R = 60;
  const ss = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const ridge = (a: number, l: number) => {
    const x = (r - a) / l;
    return x * Math.exp(-x * x) * 1.6;
  };
  const l = Math.max(0.16, px);
  return -0.75 * ss(F + 0.7, F, r) + 0.75 * ss(R - 0.55, R, r) + 0.16 * ridge(10.7, l) + 0.34 * ridge(16.9, Math.max(0.42, px)) + 0.22 * ridge(13.1, l) - 0.3 * ridge(18.7, l);
}

/**
 * A tabela do disco (RGBA, LUT_W x LUT_H), feita uma vez: na linha 0, as cores que a rede de sulcos devolve
 * na posição u de 0 a SPECTRUM_SPAN (a primeira ordem e as duas seguintes, mais fracas); nas outras, o relevo
 * do plástico em r de 0 a RELIEF_SPAN (r) e quanto ele varia dentro de um pixel (g), uma linha para cada
 * tamanho de pixel de 0 a RELIEF_PX_SPAN. No shader eram 18 curvas por pixel no arco-íris e 12 no relevo.
 */
export const LUT_W = 2048;
export const LUT_H = 33;
export const SPECTRUM_SPAN = 2.4;
export const RELIEF_SPAN = 64;
export const RELIEF_PX_SPAN = 2;

export function discTable(): Float32Array {
  const out = new Float32Array(LUT_W * LUT_H * 4);
  for (let i = 0; i < LUT_W; i++) {
    const u = ((i + 0.5) / LUT_W) * SPECTRUM_SPAN;
    const [a, b, c] = [spectrum(u), spectrum(u * 0.5), spectrum(u / 3)];
    for (let ch = 0; ch < 3; ch++) out[i * 4 + ch] = a[ch] + 0.42 * b[ch] + 0.22 * c[ch];
    out[i * 4 + 3] = 1;
  }
  for (let row = 1; row < LUT_H; row++) {
    const px = ((row - 1) / (LUT_H - 2)) * RELIEF_PX_SPAN;
    for (let i = 0; i < LUT_W; i++) {
      const r = ((i + 0.5) / LUT_W) * RELIEF_SPAN;
      const at = (row * LUT_W + i) * 4;
      out[at] = relief(r, px);
      out[at + 1] = 0.7 * Math.abs(relief(r + px, px) - relief(r - px, px));
      out[at + 3] = 1;
    }
  }
  return out;
}

/** Onde fica a tabela do disco (as passadas usam as outras unidades até a 14). */
export const LUT_UNIT = 15;

/** As luzes da sala (a passada final só lê estes; as contas ficam em LIGHT). */
const LIGHT_UNIFORMS = /* glsl */ `
uniform vec3 uLC[3], uLA[3], uLB[3], uLK[3], uAmb; uniform mat3 uTurn;
`;

/** A sala que se reflete e o arco-íris dos sulcos. */
export const LIGHT = /* glsl */ `${LIGHT_UNIFORMS}
float box(float x, float m, float s) { return smoothstep(-m - s, -m + s, x) - smoothstep(m - s, m + s, x); }
// onde a direção d cruza o plano de uma luz (u, v), o tamanho dela (a, b) e se ela está na frente (f)
struct Hit { float u, v, a, b, f; };
Hit hitOf(vec3 d, vec3 C, vec3 A, vec3 B) {
  float k = max(dot(d, C), .08); vec3 q = d / k - C; float a = length(A), b = length(B);
  return Hit(dot(q, A) / a, dot(q, B) / b, a, b, step(.081, k));
}
// o brilho da luz com a borda borrada por s; frame: o caixilho da janela
float glow(Hit h, float s, bool frame) {
  float m = box(h.u, h.a, s) * box(h.v, h.b, s) * (h.b / (h.b + s * .6)) * (h.a / (h.a + s * .4));
  if (frame) m *= 1. - .94 * max(box(h.v, .008, s + .002), box(h.u - .03, .007, s + .002)) * (.012 / (.012 + s));
  return m * h.f;
}
// a sala vista numa direção, sem o borrado: uma conta serve para vários borrados. As três luzes vão por
// extenso: no laço (índice variável nas listas de uniformes) o Adreno do celular ficava várias vezes mais lento
struct Sight { vec3 amb; Hit h0, h1, h2; };
Sight sightOf(vec3 d) {
  vec3 g = uTurn * d; float high = g.y * .80 - g.x * .60, ceil = smoothstep(-.28, .46, high);
  return Sight(uAmb * (.05 + 1.05 * ceil * ceil + .30 * smoothstep(-.12, -.42, high)) * (.4 + .6 * smoothstep(-.1, .6, g.z)),
    hitOf(d, uLC[0], uLA[0], uLB[0]), hitOf(d, uLC[1], uLA[1], uLB[1]), hitOf(d, uLC[2], uLA[2], uLB[2]));
}
// o que o espelho vê: a sala escura, com a cor do fundo, e as luzes; ru = quanto a superfície borra
vec3 roomOf(Sight s, float ru) { return s.amb + uLK[0] * glow(s.h0, ru, true) + uLK[1] * glow(s.h1, ru, false) + uLK[2] * glow(s.h2, ru + .03, false); }
vec3 room(vec3 d, float ru) { return roomOf(sightOf(d), ru); }
// as cores da rede de sulcos na posição u (a primeira ordem e as duas seguintes), lidas da tabela (discTable)
vec3 orders(float u) { return texture(tLut, vec2(u * ${(1 / SPECTRUM_SPAN).toFixed(6)}, ${(0.5 / LUT_H).toFixed(6)})).rgb; }
float erfish(float x) { return tanh(1.2 * x); }
// arco-íris de uma luz comprida numa rede de sulcos em círculo: a luz só volta de onde ela cruza a linha do raio
vec3 grating(vec3 C, vec3 A, vec3 V, vec3 t, vec3 e, float sig) {
  float a = dot(C + V, t), b = dot(A, t); b = b < 0. ? min(b, -1e-3) : max(b, 1e-3);
  // s: ponto da luz que manda na cor. Perto de b = 0 a luz inteira conta, e a média fica no meio dela (sem pulo)
  float k = .7071 / sig, f = sig * 1.2533 / b * (erfish((a + b) * k) - erfish((a - b) * k)), s = clamp(-a * b / (b * b + 3. * sig * sig), -1., 1.), u = 1.6 * abs(dot(C + A * s + V, e));
  return f * orders(u);
}
vec3 rainbow(vec3 V, vec3 t, vec3 e, float sig) {
  vec3 c = vec3(0.); vec4 O = vec4(-.78, -.34, .34, .78);
  for (int j = 0; j < 4; j++) c += uLK[0] * .25 * grating(uLC[0] + uLB[0] * O[j], uLA[0], V, t, e, sig);
  return c + uLK[1] * .16 * grating(uLC[1], uLA[1], V, t, e, sig) + uLK[2] * .30 * grating(uLC[2], uLA[2], V, t, e, sig * 1.4);
}
`;

/** As passadas do disco em cada quadro, nesta ordem. */
export type DiscPass = "light" | "sharp" | "under" | "lidroom" | "final" | "lid";

/** Quantas imagens cada passada escreve (as outras escrevem uma só). */
export const DISC_OUTPUTS = { light: 3, sharp: 3 } as const;

/**
 * Onde a passada final lê as imagens das outras: luz nas unidades 8 a 10, reflexos nítidos de 11 a 13 e, no
 * CD player, o aparelho por baixo na 14. A passada de cima do CD player lê o disco pronto na 8 e o reflexo da
 * tampa na 9.
 */
export const LIGHT_UNIT = 8;
export const SHARP_UNIT = 11;
export const UNDER_UNIT = 14;
export const DISC_UNIT = 8;
export const LID_ROOM_UNIT = 9;

/**
 * O disco, em três passadas com o mesmo texto (o que cada uma faz sai dos #define):
 * - light, em meia resolução: o arco-íris dos sulcos e a sala no espelho (borrados, suaves na tela);
 * - sharp, em resolução cheia: os reflexos com detalhe fino (o relevo do plástico, a borda, a tampa e o eixo do aparelho);
 * - final: o disco, lendo as duas primeiras. Saída: rgb = luz que a camada soma, a = quanto da seda passa
 *   (1 = nada aqui). Em linear, sem limite (textura de ponto flutuante; sem ela, dividido por SCALE).
 * Tudo num shader só não cabia em 60 quadros num celular: a placa reserva registradores pelo trecho mais
 * pesado do shader inteiro e roda poucos pixels de cada vez. Pelo mesmo motivo, cada face tem o seu programa
 * (`back`: a de baixo, a dos dados), escolhido pelo lado da câmera. `device`: o disco dentro do CD player,
 * com o corpo e a tampa já desenhados em duas imagens (device.ts) e o visor aceso.
 */
export function discShader(device: boolean, pass: DiscPass, back: boolean): string {
  if (pass === "under" || pass === "lidroom" || pass === "lid") return deviceShader(pass);
  // a luz e os reflexos nítidos do disco são os mesmos dentro e fora do aparelho
  const defs = [device && pass === "final" && "DEVICE", back && "BACK", `PASS_${pass.toUpperCase()}`].filter(Boolean).map((d) => `#define ${d}\n`).join("");
  const outs = pass === "final" ? "out vec4 o;\n" : Array.from({ length: DISC_OUTPUTS[pass] }, (_, i) => `layout(location = ${i}) out vec4 o${i};\n`).join("");
  return /* glsl */ `#version 300 es
${defs}precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
${outs}uniform vec4 uRay; uniform float uCamZ, uScale;
uniform sampler2D tCover, tCoverPrev, tLabel, tLabelPrev, tWear, tLut;
uniform vec3 uSun, uTint, uO, uX, uY, uZ, uInk, uCenter, uLetter, uBackdrop;
uniform float uSpin, uFloor, uProgress, uFade, uRooms;
#ifdef PASS_FINAL
${LIGHT_UNIFORMS}uniform sampler2D tL0, tL1, tL2, tS0, tS1, tS2;
#else
${LIGHT}
#endif
const float R = 60., F = 7.5, E = .6;
#ifdef DEVICE
uniform sampler2D tUnder;
#endif
// inclinação do plástico em cada raio (chanfros, marcas do molde e o anel que separa os discos na pilha) e quanto
// ela varia dentro do pixel, lidas da tabela (discTable)
vec2 reliefAt(float r, float px) { return texture(tLut, vec2(r * ${(1 / RELIEF_SPAN).toFixed(6)}, (1.5 + clamp(px * ${((LUT_H - 2) / RELIEF_PX_SPAN).toFixed(6)}, 0., ${LUT_H - 2}.)) * ${(1 / LUT_H).toFixed(6)})).rg; }
#ifdef PASS_FINAL
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 coverAt(vec2 uv, vec2 gx, vec2 gy) { vec2 u = vec2(uv.x, 1. - uv.y); vec2 dx = vec2(gx.x, -gx.y), dy = vec2(gy.x, -gy.y); return mix(textureGrad(tCoverPrev, u, dx, dy).rgb, textureGrad(tCover, u, dx, dy).rgb, uFade); }
vec3 labelAt(vec2 uv, vec2 gx, vec2 gy) { vec2 u = vec2(uv.x, 1. - uv.y); vec2 dx = vec2(gx.x, -gx.y), dy = vec2(gy.x, -gy.y); return mix(textureGrad(tLabelPrev, u, dx, dy).rgb, textureGrad(tLabel, u, dx, dy).rgb, uFade); }
vec3 wearAt(vec2 uv, vec2 gx, vec2 gy) { return textureGrad(tWear, vec2(uv.x, 1. - uv.y), vec2(gx.x, -gx.y), vec2(gy.x, -gy.y)).rgb; }
// o que as outras passadas deixaram neste pixel (a luz, em meia resolução, com filtro; os reflexos nítidos, o pixel exato)
vec4 lit(sampler2D t) { return texture(t, vUv) * uScale; }
vec4 sharp(sampler2D t) { return texelFetch(t, ivec2(gl_FragCoord.xy), 0) * uScale; }
#endif
void main() {
  vec2 ndc = vUv * 2. - 1.;
  vec3 ro = vec3(0., 0., uCamZ), rd = normalize(vec3((ndc.x + uRay.z) * uRay.x, (ndc.y + uRay.w) * uRay.y, -1.));
#ifdef PASS_FINAL
  // a seda fica atrás, num plano: nela caem a sombra do disco e a luz que a borda junta num fio
  vec3 Q = ro + rd * ((-uFloor - ro.z) / rd.z);
#ifndef DEVICE
  float ks = dot(uO - Q, uZ) / dot(uSun, uZ); vec3 S = Q + uSun * ks - uO; float rs = length(S - uZ * dot(S, uZ)); const float pen = 7.5;
  float shade = ks > 0. ? (1. - smoothstep(R - pen, R + pen, rs)) * mix(.16, 1., smoothstep(17. - pen * .7, 17. + pen * .7, rs)) : 0.;
  float f1a = (rs - R - 1.2) / 1.5, f2a = (rs - 9.5) / 2., focus = exp(-f1a * f1a) * .30 + exp(-f2a * f2a) * .16;
  // (luz somada, quanto da seda passa): a sombra escurece a seda; o fio de luz soma a cor estimada dela
  vec4 col = vec4(uBackdrop * focus * (1. - .5 * shade) * 1.4, 1. - .72 * shade);
  vec4 behind = vec4(0., 0., 0., .85); // a seda vista através do disco, sem a sombra (que cai mais longe)
#else
  // aparelho: o corpo, a sombra dele e o visor já desenhados por baixo (passada under)
  vec4 col = texelFetch(tUnder, ivec2(gl_FragCoord.xy), 0) * vec4(vec3(uScale), 1.);
  vec4 behind = col;
#endif
#endif
#ifdef PASS_LIGHT
  vec3 A = vec3(0.), B = vec3(0.), C = vec3(0.), D = vec3(0.);
#endif
#ifdef PASS_SHARP
  // os reflexos que este pixel pede: direção e borrado (s < 0: não pede)
  vec3 G = vec3(0.), Cn = vec3(0.), W = vec3(0.), dG = vec3(0., 0., 1.), dC = dG, dW = dG;
  float sG = -1., sC = -1., sW = -1.;
#endif

  // disco: raio no espaço dele
  vec3 a = ro - uO, lo = vec3(dot(a, uX), dot(a, uY), dot(a, uZ)), ld = vec3(dot(rd, uX), dot(rd, uY), dot(rd, uZ)); float side = lo.z > 0. ? 1. : -1.; // +1: lado da capa
  float dz = abs(ld.z) < 1e-4 ? 1e-4 * -side : ld.z, t1 = (E * side - lo.z) / dz, t2 = (-E * side - lo.z) / dz;
  vec2 p = lo.xy + ld.xy * t1, p2 = lo.xy + ld.xy * t2; float r = length(p), r2 = length(p2);
  float px = max(length(vec2(dFdx(r), dFdy(r))), 1e-3), px2 = max(length(vec2(dFdx(r2), dFdy(r2))), 1e-3), w = px * .75, w2 = px2 * .75;
  float cg = cos(uSpin), sg = sin(uSpin); vec2 q = vec2(cg * p.x - sg * p.y, sg * p.x + cg * p.y), uv = q / 116.2 + .5, gx = dFdx(uv), gy = dFdy(uv), ut = q / 122. + .5, ux = dFdx(ut), uy = dFdy(ut);
  float qa = dot(ld.xy, ld.xy), qb = dot(lo.xy, ld.xy), qd = qb * qb - qa * (dot(lo.xy, lo.xy) - R * R), tc = (-qb - sqrt(max(qd, 0.))) / max(qa, 1e-6), zc = lo.z + ld.z * tc, pz = max(length(vec2(dFdx(zc), dFdy(zc))), 1e-3), c3 = qd > 0. ? 1. - smoothstep(E - pz * .75, E + pz * .75, abs(zc)) : 0.;
  if (min(r, r2) < R + 3. || c3 > 0.) {
    float c1 = 1. - smoothstep(R - w, R + w, r), c2 = 1. - smoothstep(R - w2, R + w2, r2), f1 = 1. - smoothstep(F - w, F + w, r), f2 = 1. - smoothstep(F - w2, F + w2, r2), cover = max(max(c1, c2) * (1. - f1 * f2), c3);
    vec2 bent = vec2(q.x, -q.y) / R * .0085 + vec2(.0040, .0022); bent = vec2(cg * bent.x + sg * bent.y, cg * bent.y - sg * bent.x);
    vec3 V = -rd, n = normalize(uZ * side + uX * bent.x + uY * bent.y), e = (uX * p.x + uY * p.y) / max(r, 1e-3), t = cross(n, e);
    vec3 re = reflect(rd, n);
#ifdef PASS_LIGHT
    // só onde a prata e os dados aparecem, com folga para o filtro da passada final
    if (r > 16. && r < 61.) {
      Sight see = sightOf(re);
#ifndef BACK
      A = rainbow(V, t, e, .05); B = roomOf(see, .035); C = roomOf(see, .07);
#else
      A = rainbow(V, t, e, .030);
#endif
      D = roomOf(see, .05);
    }
#else
    vec2 rl = reliefAt(r, px); float re1 = rl.x, dre = rl.y, nv = max(dot(n, V), 0.), fr = .04 + .96 * pow(1. - nv, 5.); vec3 nr = normalize(n + e * re1);
    float data = smoothstep(23. - w, 23. + w, r) * (1. - smoothstep(58.1 - w, 58.1 + w, r));
    float metal = smoothstep(18.6 - w, 18.6 + w, r) * (1. - smoothstep(58.6 - w, 58.6 + w, r));
#ifndef BACK
    float m = smoothstep(11. - w, 11. + w, r) * (1. - smoothstep(23.3 - w, 23.3 + w, r)); // centro de uma cor
    bool clearShows = (1. - metal) * (1. - data) > 0. && m < 1.;
#else
    float m = 0.; bool clearShows = true;
#endif
    float inside = c1 * (1. - f1) * (1. - c3 * (1. - smoothstep(R - 2. * w, R, r) < .5 ? 1. : 0.));
#ifdef PASS_SHARP
    // cada reflexo só onde aparece: o brilho do plástico limpo, o centro e a parede da borda
    if (clearShows) { dG = reflect(rd, nr); sG = .012 + min(.5, 1.3 * dre); }
#ifndef BACK
    if (m > 0.) { dC = reflect(rd, normalize(n + e * re1 * .45)); sC = .05 + min(.5, dre); }
#endif
    if (inside < 1.) { vec2 pc = c3 > 0. ? lo.xy + ld.xy * tc : p2; vec3 es = normalize(uX * pc.x + uY * pc.y); dW = reflect(rd, es); sW = .10; }
#endif
#ifdef PASS_FINAL
    vec3 light = vec3(1.02, 1., .97) * (.16 + .86 * max(dot(n, uSun), 0.)); float sun = max(dot(n, uSun), 0.);
    float worn = hash(vec2(floor(r * 9.), 3.));
    vec4 L0 = lit(tL0), L1 = lit(tL1), L2 = lit(tL2), S0 = sharp(tS0), S1 = sharp(tS1), S2b = sharp(tS2);
    vec3 rainbowLit = L0.rgb, room035 = vec3(L0.a, L1.rg), room07 = vec3(L1.ba, L2.r), room05 = L2.gba;
    vec3 gloss = S0.rgb, centerRoom = vec3(S0.a, S1.rg), wallRoom = vec3(S1.ba, S2b.r);
    vec3 tx = labelAt(ut, ux, uy), wear = wearAt(ut, ux, uy);
    vec2 ls = vec2(dot(uSun, uX), dot(uSun, uY)); ls = vec2(cg * ls.x - sg * ls.y, sg * ls.x + cg * ls.y); ls *= .16 / max(length(ls), .05) / 122.; // letras moldadas: claras de um lado, escuras do outro
    float mold = r < 18.2 ? wearAt(ut - ls, ux, uy).r - wearAt(ut + ls, ux, uy).r : 0.;
    // plástico limpo: deixa ver a seda, com dois reflexos e as marcas do molde
    vec4 clear = mix(col, behind, .55) * vec4(.90, .93, .94, .923) + vec4(gloss * (fr * 2.1) + vec3(.74, .86, .92) * (.006 + .016 * sun + .09 * abs(re1) * sun + .085 * max(mold, 0.) + .012 * wear.r * step(r, 18.2)) + uAmb * .03, 0.);
    clear *= 1. - .45 * max(-mold, 0.);
    // alumínio: espelho com a rede de sulcos por cima; na faixa sem dados, espelho puro
    vec3 ar = data > 0. ? rainbowLit * (.92 + .16 * worn) : vec3(0.);
    const vec3 al = vec3(.90, .915, .93); vec4 face;
#ifndef BACK
    face = clear;
    if (metal * (1. - data) > 0. && m < 1.) {
      vec3 silver = al * (room05 * mix(.92, .62, data) + .020 * sun + .008) + ar * data * 1.45 * al;
      face = mix(clear, vec4(silver * (1. - .62 * tx.b * (1. - data)), 0.), metal);
    }
    if (data > 0. && m < 1.) {
      // capa na prata, sem base branca: a prata aparece no que é claro
      vec3 art = coverAt(uv, gx, gy), vz = room035 * (.045 + .9 * pow(1. - nv, 5.));
      vec3 win = room07; win = win / (1. + .9 * max(win.r, max(win.g, win.b))); vec3 met = al * (win * .95 + .30 * sun + .05) + ar * 1.25;
      vec3 ink = met * pow(art, vec3(.8)) + art * light * .16 + vz * .8;
      face = mix(face, vec4(ink, 0.), data);
    }
    // centro de uma cor, com as letras no mesmo tom
    if (m > 0.) {
      vec3 ce = mix(uCenter, uLetter, tx.g);
      face = mix(face, vec4(ce * light + centerRoom * (.05 + .9 * pow(1. - nv, 5.)), 0.), m);
    }
    face *= 1. - .28 * (1. - smoothstep(0., .22 + w, abs(r - 23.15)));
#else
    // por baixo do plástico: 1,2 mm até o metal, com a parte já tocada um tom mais funda
    vec2 pf = p + ld.xy / max(abs(ld.z), .2) * .78, qf = vec2(cg * pf.x - sg * pf.y, sg * pf.x + cg * pf.y); float rr = length(pf), m2 = smoothstep(18.6 - w, 18.6 + w, rr) * (1. - smoothstep(58.6 - w, 58.6 + w, rr)), lim = mix(25., 58., uProgress), played = data * (1. - smoothstep(lim - w, lim + w, rr));
    float sector = sin(atan(qf.y, qf.x) * 5. + rr * .21) * .6 + sin(atan(qf.y, qf.x) * 2. - rr * .085 + 1.) * .4; // setores gravados: raias largas, bem leves, que giram com o disco
    vec3 jd = room05; jd /= 1. + .95 * max(jd.r, max(jd.g, jd.b)); // janela refletida: presente, mas sem apagar o arco-íris nem o giro
    vec3 pr = al * (jd * mix(.92, .70, data) + .020 * sun + .008) * (1. + .10 * sector * data) + ar * data * 1.45 * al * (1. + .16 * sector);
    pr = pr * mix(vec3(1.), vec3(.74, .80, .84), played) * (1. - .72 * tx.b * (1. - data)) + vec3(1., .42, .30) * .16 * (1. - smoothstep(.04, .10 + px, abs(rr - lim))) * data;
    // riscos finos: cada um só acende quando fica de frente para uma das luzes
    if (wear.r > .004 && r > 18.6) { vec2 d2 = (wear.gb - .5) / wear.r * 2.; float an = .5 * atan(d2.y, d2.x) - uSpin; vec3 ri = uX * cos(an) + uY * sin(an); vec3 cl = vec3(0.); for (int i = 0; i < 3; i++) { float z = dot(normalize(normalize(uLC[i]) + V), ri) / (i == 0 ? .075 : .05); cl += uLK[i] * (i == 0 ? .10 : i == 1 ? .034 : .03) * exp(-z * z); } pr += cl * wear.r; }
    // tinta do centro: está do outro lado do plástico transparente, então aparece por aqui também
    float mc = smoothstep(11. - w, 11. + w, rr) * (1. - smoothstep(23.3 - w, 23.3 + w, rr));
    vec4 glass = mix(clear, vec4(uCenter * light * vec3(.86, .90, .91) * (1. + .9 * max(mold, 0.) - .45 * max(-mold, 0.)) + gloss * (fr * 1.5 + .02) + vec3(.10) * abs(re1) * sun, 0.), mc);
    face = mix(glass, vec4(pr * (1. - fr) + gloss * fr, 0.), m2);
#endif
    // borda: parede de plástico que brilha por dentro
    vec4 wall = vec4(0.);
    if (inside < 1.) {
      float film = 1. - smoothstep(.10, .22 + pz, abs(zc * 1. - .42)); // o metal e a tinta são um fio perto da face da capa
      vec2 pc = c3 > 0. ? lo.xy + ld.xy * tc : p2; vec3 es = normalize(uX * pc.x + uY * pc.y);
      wall = vec4(wallRoom * .55 + vec3(.50, .68, .70) * (.10 + .34 * max(dot(es, uSun), 0.)), 0.) + col * .28;
      wall = mix(wall, vec4(uTint * .25, 0.) + wall * .35, film * c3);
    }
    col = mix(col, mix(wall, face, inside), cover);
#endif
#endif
  }
#ifdef PASS_LIGHT
  o0 = vec4(A, B.r) / uScale; o1 = vec4(B.gb, C.rg) / uScale; o2 = vec4(C.b, D) / uScale;
#endif
#ifdef PASS_SHARP
  // uma chamada de room() só, num laço que o compilador não desenrola (o limite vem de um uniforme): com uma
  // chamada por reflexo, a placa reserva registradores para todas e roda menos pixels de cada vez
  int rooms = int(uRooms);
  for (int k = 0; k < rooms; k++) {
    float s = k == 0 ? sG : k == 1 ? sC : sW;
    if (s >= 0.) {
      vec3 x = room(k == 0 ? dG : k == 1 ? dC : dW, s);
      if (k == 0) G = x; else if (k == 1) Cn = x; else W = x;
    }
  }
  o0 = vec4(G, Cn.r) / uScale; o1 = vec4(Cn.gb, W.rg) / uScale; o2 = vec4(W.b, 0., 0., 0.) / uScale;
#endif
#ifdef PASS_FINAL
  o = vec4(max(col.rgb, 0.) / uScale, clamp(col.a, 0., 1.));
#endif
}`;
}

/** O que só o CD player desenha: o aparelho por baixo do disco e a tampa e o eixo por cima. */
const DEVICE_HELPERS = /* glsl */ `
uniform sampler2D tBody, tLid, tScreen; uniform vec4 uBox; uniform vec3 uDx, uDy, uDz, uLidN, uBodyTint, uLit; uniform float uRise;
float frameDist(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
vec4 inBox(sampler2D t) { vec2 u = (vUv - uBox.xy) * uBox.zw; return u.x > 0. && u.x < 1. && u.y > 0. && u.y < 1. ? texture(t, u) : vec4(0., 0., 0., 1.); }
// tampa: um vidro levemente abaulado, com a janela da sala passeando nele
vec3 lidNormal(vec3 q) { return normalize(uLidN + uDx * (dot(q, uDx) * .0016 - .105) + uDy * (dot(q, uDy) * .0012 + .115)); }
// eixo do aparelho: três esferas de aço que seguram o disco e giram com ele (a normal de cada uma, se o pixel cai nela)
float ball(vec2 p, float spin, int i, out vec2 q) { float a = float(i) * 2.0944 - spin; q = (p - vec2(cos(a), sin(a)) * 5.9) / 1.05; return length(q); }
vec3 ballNormal(vec2 q, float k) { return normalize(uX * q.x + uY * q.y + uZ * sqrt(max(1. - k * k, .05))); }
vec4 lidOver(vec4 col, vec3 j) {
  vec4 tp = inBox(tLid); float vd = smoothstep(.995, .97, tp.a) * tp.a;
  return vec4(col.rgb * tp.a + tp.rgb + j / (1. + .35 * max(j.r, max(j.g, j.b))) * .030 * vd, col.a * tp.a);
}
vec4 spindle(vec3 rd, vec2 p, float spin, vec4 col, float px, vec3 j) {
  for (int i = 0; i < 3; i++) { vec2 q; float k = ball(p, spin, i, q); if (k < 1.3) { vec3 n = ballNormal(q, k); vec3 b = vec3(.10) + j * .6 + .5 * pow(max(dot(n, uSun), 0.), 6.); col = mix(col * .55, mix(col, vec4(b, 0.), 1. - smoothstep(.92 - px, .92 + px, k)), 1. - .5 * smoothstep(.9, 1., k) * (1. - smoothstep(1., 1.3, k))); } }
  float r = length(p), f = abs(fract(atan(p.y, p.x) / 6.2832 * 3. + spin / 6.2832 * 3.) - .5); return mix(col, vec4(vec3(.34, .35, .37) * (.6 + .8 * smoothstep(.1, .5, f)), 0.), (1. - smoothstep(2.6 - px, 2.6 + px, r)) * .9);
}
`;

/**
 * As passadas do CD player em volta do disco (o disco no meio é o mesmo do Só o CD, sobre a imagem de baixo):
 * - under: a sombra do aparelho na seda, o corpo translúcido e o visor aceso (e a tampa, quando o disco subiu
 *   acima dela na troca de música);
 * - lidroom: a janela da sala refletida no vidro da tampa;
 * - lid: o disco pronto, com o eixo e a tampa por cima.
 * Separadas, cada passada é pequena: juntas no shader do disco, a placa do celular rodava tudo bem mais devagar.
 * under e lidroom não giram com o disco: ficam guardadas até a câmera, a tampa, as cores ou o visor mudarem
 * (discStage.ts).
 */
function deviceShader(pass: "under" | "lidroom" | "lid"): string {
  return /* glsl */ `#version 300 es
#define PASS_${pass.toUpperCase()}
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
out vec4 o;
uniform vec4 uRay; uniform float uCamZ, uScale, uSpin, uFloor;
uniform vec3 uSun, uO, uX, uY, uZ, uBackdrop;
uniform sampler2D tDisc, tLidRoom, tLut;
${LIGHT}
const float R = 60., F = 7.5, E = .6;
${DEVICE_HELPERS}
// a janela no vidro da tampa, vista no ponto q (só onde há tampa)
vec3 lidRoomAt(vec3 rd, vec3 q) { vec4 tp = inBox(tLid); return smoothstep(.995, .97, tp.a) * tp.a > 0. ? room(reflect(rd, lidNormal(q)), .006) : vec3(0.); }
void main() {
  vec2 ndc = vUv * 2. - 1.;
  vec3 ro = vec3(0., 0., uCamZ), rd = normalize(vec3((ndc.x + uRay.z) * uRay.x, (ndc.y + uRay.w) * uRay.y, -1.));
  // onde o raio cruza a face do disco: com o disco acima da tampa aberta, ela fica atrás dele
  vec3 a = ro - uO, lo = vec3(dot(a, uX), dot(a, uY), dot(a, uZ)), ld = vec3(dot(rd, uX), dot(rd, uY), dot(rd, uZ)); float side = lo.z > 0. ? 1. : -1.;
  float dz = abs(ld.z) < 1e-4 ? 1e-4 * -side : ld.z, t1 = (E * side - lo.z) / dz;
  float tt = dot(uDy * 70.5 + uDz * 3. - ro, uLidN) / dot(rd, uLidN); bool behindLid = tt > t1 && uRise > 4.;
#ifdef PASS_UNDER
  vec3 Q = ro + rd * ((-uFloor - ro.z) / rd.z);
  // aparelho: a sombra dele na seda, o corpo translúcido e o visor aceso na frente
  vec3 bb = -uDz * 31., Qs = Q + uSun * (dot(bb - Q, uDz) / dot(uSun, uDz)); vec2 sp = vec2(dot(Qs, uDx), dot(Qs, uDy) + 6.);
  vec4 col = vec4(0., 0., 0., 1. - .80 * (1. - smoothstep(-16., 30., frameDist(sp, vec2(74., 78.), 10.))));
  // o plástico tinge a seda: o que passa em cada canal vira o alfa do canal mais escuro mais a cor que sobra (sobre a seda estimada)
  vec4 ap = inBox(tBody); vec3 tb = mix(uBodyTint, vec3(1.), ap.a); float tm = min(tb.r, min(tb.g, tb.b));
  col = vec4(ap.rgb + col.rgb * ap.a * tb + uBackdrop * (col.a * ap.a) * (tb - tm), col.a * ap.a * tm);
  vec3 lo0 = vec3(dot(ro, uDx), dot(ro, uDy), dot(ro, uDz)), ld0 = vec3(dot(rd, uDx), dot(rd, uDy), dot(rd, uDz)); float tv = (-85.25 - lo0.y) / ld0.y; vec2 vu = (lo0 + ld0 * tv).xz - vec2(-46.2, -10.7); vu = vu / vec2(38., 10.) + .5;
  vec2 su = vec2(vu.x, 1. - vu.y), sx = dFdx(su), sy = dFdy(su); // derivadas fora do if: valem em todo pixel
  if (tv > 0. && vu.x > 0. && vu.x < 1. && vu.y > 0. && vu.y < 1.) { vec3 x = textureGrad(tScreen, su, sx, sy).rgb; col.rgb += uLit * (x.r * 1.6 + x.g * .010 + x.b * .16); }
  if (behindLid) col = lidOver(col, lidRoomAt(rd, ro + rd * tt));
#endif
#ifdef PASS_LIDROOM
  // a janela no vidro da tampa, onde há tampa à frente do disco (atrás dele, a passada under já pôs)
  vec4 col = vec4(behindLid ? vec3(0.) : lidRoomAt(rd, ro + rd * t1), 0.);
#endif
#ifdef PASS_LID
  vec4 col = texelFetch(tDisc, ivec2(gl_FragCoord.xy), 0) * vec4(vec3(uScale), 1.);
  vec3 jL = texelFetch(tLidRoom, ivec2(gl_FragCoord.xy), 0).rgb * uScale;
  // o eixo: três esferas que giram com o disco, cada uma com o reflexo da sala (só onde aparecem)
  vec3 la = vec3(dot(ro, uDx), dot(ro, uDy), dot(ro, uDz)), lb = vec3(dot(rd, uDx), dot(rd, uDy), dot(rd, uDz)); vec2 pe = la.xy + lb.xy * ((1.5 - la.z) / lb.z);
  vec2 p = lo.xy + ld.xy * t1; float r = length(p), w = max(length(vec2(dFdx(r), dFdy(r))), 1e-3) * .75;
  if (uRise < 3. && length(pe) < 7.4) {
    vec3 dB = vec3(0., 0., 1.); float sB = -1.;
    for (int i = 0; i < 3; i++) { vec2 bq; float k = ball(pe, uSpin, i, bq); if (k < 1.3) { dB = reflect(rd, ballNormal(bq, k)); sB = .10; } }
    vec3 jB = sB >= 0. ? room(dB, sB) : vec3(0.);
    col = mix(col, spindle(rd, pe, uSpin, col, w, jB), 1. - smoothstep(0., 3., uRise));
  }
  if (!behindLid) col = lidOver(col, jL);
#endif
  o = vec4(max(col.rgb, 0.) / uScale, clamp(col.a, 0., 1.));
}`;
}

/** O que passa do limite de claridade, em 1/4 da resolução (o brilho em volta das luzes refletidas). */
export const BRIGHT_F = /* glsl */ `${HEAD}
uniform sampler2D tC; uniform vec2 uP; uniform float uScale;
void main() { vec3 c = vec3(0.); for (int i = 0; i < 4; i++) { vec3 x = min(texture(tC, vUv + (vec2(i & 1, i >> 1) - .5) * uP * 2.).rgb * uScale, vec3(8.)); float m = max(x.r, max(x.g, x.b)); c += x * smoothstep(.75, 2.2, m) * .25; } o = vec4(c / uScale, 1.); }`;

/** Borrão gaussiano de 19 pontos numa direção. */
export const BLUR_F = /* glsl */ `${HEAD}
uniform sampler2D tC; uniform vec2 uP;
void main() { vec3 c = vec3(0.); float w = 0.; for (int i = -9; i <= 9; i++) { float k = exp(-float(i * i) / 30.); c += texture(tC, vUv + uP * float(i) * 1.6).rgb * k; w += k; } o = vec4(c / w, 1.); }`;

/**
 * O quadro na tela: disco + brilho, com o "ombro" que segura as luzes fortes, em sRGB e com dither. Para
 * a camada transparente: a conta é feita sobre a seda estimada (uBackdrop) e a seda estimada sai de novo,
 * então o que sobra é só o que o disco soma; a seda de verdade entra pelo alfa pré-multiplicado.
 */
export const finalShader = (bloom: string) => /* glsl */ `${HEAD}
uniform sampler2D tC, tB; uniform vec3 uBackdrop; uniform float uScale;
vec3 shoulder(vec3 c) { float p = max(c.r, max(c.g, c.b)); const float a = .62; if (p >= a) { float q = 1. - (1. - a) * (1. - a) / (p + 1. - 2. * a); c *= q / p; c = mix(c, vec3(q), 1. - 1. / (.2 * (p - q) + 1.)); } return c; }
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
void main() {
  vec4 d = texture(tC, vUv); vec3 c = (d.rgb + texture(tB, vUv).rgb * ${bloom}) * uScale; float through = d.a;
  // o que o disco soma, medido sobre a seda estimada já escurecida; a sombra só escurece (alfa), então uma
  // estimativa errada não acende nada onde não há luz
  vec3 seen = srgb(shoulder(c + uBackdrop * through)) - srgb(uBackdrop * through);
  float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
  o = vec4(max(seen + g / 255. * step(through, .999), 0.), 1. - through);
}`;

/** O quadro final dos CDs: o brilho entra com 0,14. */
export const FINAL_F = finalShader(".14");
