// Os shaders da fita, os do mockup aprovado (fita.js), com uma mudança: o fundo é a seda de verdade, que o player
// não lê. Cada imagem guarda a luz que a fita soma (rgb, pré-multiplicada) e o quanto ela cobre a seda (a); a cor
// que o plástico dá à seda atrás dele entra como luz somada sobre a seda estimada (uBackdrop), como no CD player.
import { STUDIO } from "../three/studio";
import { TAPE } from "./tapeGeometry";

/** Quadro inteiro (o vértice das passadas de tela). */
export const SCREEN_V = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

/**
 * O plástico (as duas metades e as janelas): a espessura atravessada, o desvio das quinas e o reflexo do estúdio,
 * somados em duas imagens (o: espessura, desvio e quanto a quina devolve; s: o reflexo). O relevo moldado vem
 * de cabeça para baixo na textura (subida sem virar): o v se vira aqui.
 */
export const GLASS_F = /* glsl */ `
precision highp float;
#define VIDRO
layout(location = 0) out vec4 oG; layout(location = 1) out vec4 oS;
varying vec3 vP, vN, vO, vNo; uniform vec3 uOlho; uniform sampler2D uRelevo; uniform float uForca, uReflexo, uLado, uS; uniform vec3 uTom, uCorte; uniform sampler2D uZ; uniform vec2 uPerto;
float zl(float z) { return uPerto.x * uPerto.y / (uPerto.y - z * (uPerto.y - uPerto.x)); }
${STUDIO}
float h(vec2 u) { return texture(uRelevo, vec2(u.x, 1. - u.y)).r; }
void main() {
  if (uLado < 0. && dot(vP, uCorte) > 0.) discard;
  if (uLado > 0.) { // onde há peça, vale o que está antes dela; onde não há, vale o plano do meio
    float z = texelFetch(uZ, ivec2(gl_FragCoord.xy), 0).r, d = (zl(gl_FragCoord.z) - zl(z)) / uS;
    if (z > .99999 ? dot(vP, uCorte) < 0. : d > .15) discard;
  }
  vec3 v = normalize(uOlho - vP), no = normalize(vNo);
  vec3 n = normalize(vN), lisa = n;
  float topo = step(.96, no.z) * step(4.15, vO.z);
  if (topo > .5) { // relevo moldado e riscos finos na face de fora
    vec2 u = vO.xy / vec2(${TAPE.W.toFixed(2)}, ${TAPE.H.toFixed(2)}) + .5, e = vec2(.00055, .00087);
    vec2 d = vec2(h(u + vec2(e.x, 0.)) - h(u - vec2(e.x, 0.)), h(u + vec2(0., e.y)) - h(u - vec2(0., e.y)));
    d = clamp(d, -.6, .6);
    vec3 tx = normalize(dFdx(vP) * dFdy(vO.y) - dFdy(vP) * dFdx(vO.y)), ty = cross(n, tx);
    if (dot(tx, n) * dot(tx, n) < .5) n = normalize(n - (tx * d.x * sign(dot(cross(tx, ty), n)) + ty * d.y) * uForca);
  }
  float dist = -dot(vP, normalize(uOlho)); // profundidade relativa ao centro, em mm
  if (uLado != 0.) dist = -dot(vP, uCorte) / dot(v, uCorte) * dot(v, normalize(uOlho));
  bool frente = gl_FrontFacing;
  vec3 nv = frente ? n : -n;
  float c = clamp(dot(nv, v), 0., 1.), F = .051 + .949 * pow(1. - c, 5.);
  F = min(F, .85);
  vec3 r = reflect(-v, nv);
  float fino = min(length(fwidth(nv)) * 1.6, 1.2); // quina menor que um pixel: borra em vez de serrilhar
  vec3 s = estudio(vP, r, (frente ? .03 : .1) + fino) * F;
  s *= topo > .5 ? (frente ? uReflexo : .22) : (abs(lisa.z) > .9 ? .22 : 1.); if (!frente) s *= uTom;
  s /= 1. + max(s.r, max(s.g, s.b)) / 2.4;
  oG = vec4(frente ? -dist : dist, (lisa.xy + (n.xy - lisa.xy) * .06) * (1. - .55 * smoothstep(.75, 1., length(lisa.xy))), -log(1. - F) * .8);
  oS = vec4(s, 1.);
}`;

/**
 * Junta o plástico com o que está atrás dele (tBase: luz e cobertura): a cor pela espessura (lei de Beer), o
 * desvio das quinas, a luz espalhada dentro e o reflexo; na segunda metade, a sombra de contato das peças
 * (uAO) e a frente pronta (tFrente). A seda atrás passa tingida: o mínimo dos três canais vira transparência,
 * o resto entra como luz sobre a seda estimada.
 */
export const COMPOSE_F = /* glsl */ `
precision highp float; varying vec2 vUv; out vec4 o;
uniform sampler2D tBase, tG, tS, tZ, tFrente; uniform vec3 uTinta, uTom, uBackdrop; uniform float uDens, uDif, uAO, uSemente, uFrente; uniform vec2 uMM, uPerto;
float zl(vec2 u) { float z = texture(tZ, u).r; return uPerto.x * uPerto.y / (uPerto.y - z * (uPerto.y - uPerto.x)); }
float oclusao(vec2 u) {
  float z0 = zl(u), a = 0., w = 0.; float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uSemente) * 6.2832;
  for (int i = 0; i < 20; i++) {
    float k = (float(i) + .5) / 20., t = float(i) * 2.39996 + g, r = k * (1.2 + 6.2 * k);
    float d = (z0 - zl(u + vec2(cos(t), sin(t)) * r * uMM)) / uAO; // mm à frente
    a += smoothstep(.12, 1.6 + r * .5, d) * (1. - smoothstep(5., 14., d)) * (1.25 - k); w += 1.25 - k;
  }
  return pow(1. - .9 * a / w, 1.5);
}
void main() {
  vec4 g = texture(tG, vUv); float e = max(g.x, 0.); vec3 s = texture(tS, vUv).rgb;
  vec2 n = clamp(g.yz, -1.6, 1.6); vec2 d = -n * uMM * 1.9;
  vec4 b = texture(tBase, vUv + d); b.r = texture(tBase, vUv + d * .965).r; b.b = texture(tBase, vUv + d * 1.045).b;
  float passa = 1. - b.a;
  if (uAO > 0.) { float ao = oclusao(vUv + d); b.rgb *= ao; passa *= ao; }
  float vela = exp(-g.w);
  vec3 T = exp(log(max(uTinta, vec3(.004))) * e * uDens * .5) * vela;
  float luzDentro = 1. - exp(-e * uDif * .34);
  vec3 c = b.rgb * T + uTom * luzDentro * .62 * (1. - vela * .2) + s;
  vec3 tb = passa * T; float tm = min(tb.r, min(tb.g, tb.b));
  c += uBackdrop * (tb - tm);
  if (uFrente > 0.) { vec4 f = texture(tFrente, vUv); c = c * (1. - f.a) + f.rgb; tm *= 1. - f.a; }
  o = vec4(c, 1. - tm);
}`;

/** Copia um pedaço de uma imagem (a imagem guardada para o esmaecimento). */
export const COPY_F = /* glsl */ `precision highp float; varying vec2 vUv; out vec4 o; uniform sampler2D tC; uniform vec4 uR; void main() { o = texture(tC, uR.xy + vUv * uR.zw); }`;

/** Copia cor e profundidade pixel a pixel (alvos do mesmo tamanho): a parte de dentro que não gira, guardada e de volta. */
export const KEEP_F = /* glsl */ `precision highp float; out vec4 o; uniform sampler2D tC; uniform highp sampler2D tZ;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); o = texelFetch(tC, p, 0); gl_FragDepth = texelFetch(tZ, p, 0).r; }`;

/** O que passa do limite de claridade, a 1/4 (o brilho em volta dos reflexos fortes). */
export const BRIGHT_F = /* glsl */ `precision highp float; varying vec2 vUv; out vec4 o; uniform sampler2D tC; uniform vec2 uP;
void main() { vec3 c = vec3(0.); for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec3 a = min(texture(tC, vUv + vec2(x, y) * uP * 1.3).rgb, vec3(9.)); float l = max(a.r, max(a.g, a.b)); c += a * smoothstep(.85, 2.2, l); } o = vec4(c / 9., 1.); }`;

/** Borrão gaussiano de 17 pontos numa direção. */
export const BLUR_F = /* glsl */ `precision highp float; varying vec2 vUv; out vec4 o; uniform sampler2D tC; uniform vec2 uP;
void main() { vec3 c = vec3(0.); float w = 0.; for (int i = -8; i <= 8; i++) { float k = exp(-float(i * i) / 22.); c += texture(tC, vUv + uP * float(i) * 1.4).rgb * k; w += k; } o = vec4(c / w, 1.); }`;

/** Soma uma amostra da fita parada (a média entra pela mistura com alfa constante). */
export const SUM_F = /* glsl */ `precision highp float; varying vec2 vUv; out vec4 o; uniform sampler2D tC; void main() { vec4 c = texture(tC, vUv); o = vec4(min(c.rgb, vec3(6.)), c.a); }`;

/**
 * O quadro na tela, só no recorte: a fita e o brilho (que some perto da borda do recorte). O "ombro" do mockup
 * (0,68) segura as luzes fortes; a conta é feita sobre a seda estimada e a seda estimada sai de novo, então o que
 * sobra é o que a fita soma, e a seda de verdade entra pelo alfa. Com movimento reduzido, a troca de música
 * esmaece da imagem guardada (tAntes) para a nova.
 */
export const FINAL_F = /* glsl */ `
precision highp float; varying vec2 vUv; out vec4 o;
uniform sampler2D tC, tB, tAntes; uniform vec3 uBackdrop; uniform float uBrilho, uMix;
vec3 ombro(vec3 c) { float p = max(c.r, max(c.g, c.b)); const float a = .68; if (p < a) return c; float q = 1. - (1. - a) * (1. - a) / (p + 1. - 2. * a); c *= q / p; return mix(c, vec3(q), 1. - 1. / (.16 * (p - q) + 1.)); }
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
void main() {
  vec4 d = texture(tC, vUv);
  if (uMix < 1.) d = mix(texture(tAntes, vUv), d, uMix);
  vec2 m = smoothstep(vec2(0.), vec2(.06), vUv) * smoothstep(vec2(0.), vec2(.06), 1. - vUv);
  vec3 c = d.rgb + texture(tB, vUv).rgb * uBrilho * m.x * m.y;
  float passa = clamp(1. - d.a, 0., 1.);
  vec3 visto = srgb(ombro(c + uBackdrop * passa)) - srgb(uBackdrop * passa);
  float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
  o = vec4(max(visto + g / 255. * step(passa, .999), 0.), 1. - passa);
}`;
