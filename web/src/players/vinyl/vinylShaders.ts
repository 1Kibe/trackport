// O vinil em GLSL (WebGL2), a mesma conta do mockup aprovado (disco.js), só com a combinação escolhida: arte da
// capa no disco inteiro, centro de uma cor e mesa de seda. Medidas em mm, centro do disco em (0, 0, 0), z para
// cima. Duas partes:
// - a cena parada (SCENE_F): disco, prato, anel e mesa, traçados ponto a ponto com um desvio diferente a cada
//   amostra (luz macia e bordas lisas) e somados em três imagens até 72 amostras. Só se refaz com tamanho ou
//   música nova;
// - a cada quadro (COMPOSE_F): só o que anda. O rótulo e a arte giram, os pontinhos do prato piscam na luz da
//   lâmpada, a sombra do braço acompanha o braço, e o braço (desenhado à parte, numa imagem que só se refaz
//   quando ele se mexe) entra por cima.
// Diferença do mockup: a mesa não é desenhada. O toca-discos é uma camada transparente por cima da seda de
// verdade; na mesa, sai só quanto da seda passa (sombras e o escuro em volta do prato). A faixa de sol da janela
// fica no disco e no prato: na seda, ela acabaria na borda do canvas.
import { HEAD } from "../cd/cdShaders";

// a cena escreve em três imagens: sem a saída única `o` do cabeçalho comum
const SCENE_HEAD = HEAD.replace("out vec4 o;\n", "");

/** Medidas do disco (mm): raio, rótulo, furo, espessura e onde os sulcos começam e acabam. */
export const VINYL = { R: 150.8, LABEL: 50, HOLE: 3.62, THICK: 1.9, GROOVES: [60.5, 146.4] } as const;
/** O prato: onde a rampa dos pontinhos começa e acaba, o anel do rebaixo e a borda dele na mesa. */
export const PLATTER = { P0: 155.4, P1: 165.8, GAP: 167.4, RING: 170.2 } as const;
/** As faixas entre as músicas (mm), como no mockup. */
export const BANDS = [132.6, 116.2, 101.8, 88.5, 74.1, 61.2] as const;
/** O rótulo e o número riscado: a textura cobre 122 mm. */
export const LABEL_SPAN = 122;

const COMMON = /* glsl */ `
uniform mat4 uInv; uniform vec3 uCam;
const float R = ${VINYL.R}, RL = ${VINYL.LABEL.toFixed(1)}, RF = ${VINYL.HOLE};
const float P0 = ${PLATTER.P0}, P1 = ${PLATTER.P1}, INC = .56; // rampa do prato: onde começa, onde acaba, quanto desce
vec3 ramp(vec3 ro, vec3 rd) { vec3 Q = ro + rd * ((-5.8 - ro.z) / rd.z); for (int i = 0; i < 3; i++) Q = ro + rd * ((-2.9 - (length(Q.xy) - P0) * INC - ro.z) / rd.z); return Q; }
void ray(vec2 uv, out vec3 ro, out vec3 rd) { vec4 a = uInv * vec4(uv * 2. - 1., 1., 1.); ro = uCam; rd = normalize(a.xyz / a.w - ro); }
`;

/**
 * A cena parada, uma amostra. Saídas (somadas com peso 1/(n+1)): A = luz pronta e, no alfa, quanto da seda
 * passa; B = a luz que a arte e o rótulo recebem (alfa: onde há arte); C = o brilho dos sulcos (alfa: quanto ele
 * treme ao girar). Luz em linear, dividida por uScale (alvo de 8 bits).
 */
export const SCENE_F = /* glsl */ `${SCENE_HEAD}${COMMON}
layout(location = 0) out vec4 oA; layout(location = 1) out vec4 oB; layout(location = 2) out vec4 oC;
uniform sampler2D tGroove; uniform vec3 uTint, uMat, uKey, uKeyC, uAmb, uWin; uniform vec2 uSize; uniform float uSample, uScale, uBands[6];
// o sol fora da faixa da janela (a média do vidro antigo): é a luz da mesa aberta, onde a seda passa inteira
const float OPEN = .16 * .91; const vec3 LUM = vec3(.2126, .7152, .0722);
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec2 jitter(float k) { float a = ign(gl_FragCoord.xy + k * 17.3); return fract(vec2(a, hash(gl_FragCoord.xy + k * 7.7)) + (uSample + 1.) * vec2(.7548777, .5698403)); }
vec2 disk(vec2 q) { float a = q.x * 6.2831853, r = sqrt(q.y); return vec2(cos(a), sin(a)) * r; }
// janela: faixa de sol com caixilho, e o resto na luz do quarto
float sun(vec3 p) {
  vec2 q = p.xy - uKey.xy / uKey.z * p.z; float a = .62; q = mat2(cos(a), sin(a), -sin(a), cos(a)) * (q - uWin.xy);
  float m = smoothstep(-uWin.z, -uWin.z + 16., q.y) * (1. - smoothstep(uWin.z - 16., uWin.z, q.y));
  float c = smoothstep(3., 10., abs(q.y + uWin.z * .12)); // caixilho
  float f = .82 + .18 * noise(q * .018 + 3.); // vidro antigo
  return mix(.16, 1., m * c) * f;
}
// quanto do sol (s) chega a um ponto: o disco e o prato fazem sombra
vec3 reach(vec3 p, float s) {
  vec3 l = normalize(uKey + vec3(disk(jitter(3.)) * .075, 0.));
  vec3 T = vec3(1.); float t = -p.z / l.z;
  if (t > .01) { float r = length(p.xy + l.xy * t); if (r < R) T = r < RL ? vec3(0.) : vec3(.03); else if (r < R + 1.) T = vec3(1.25); }
  if (p.z < -2.5) { float k = (-2.5 - p.z) / l.z; if (length(p.xy + l.xy * k) < 157.5) T = vec3(0.); }
  if (p.z < -9.5) { float k = (-8.6 - p.z) / l.z; if (length(p.xy + l.xy * k) < P1) T = vec3(0.); }
  return T * s;
}
vec3 sky(vec3 d) { // reflexo do quarto
  float k = dot(d, uKey); vec3 c = uAmb * (.35 + .9 * smoothstep(-.1, 1., d.z)); c += uKeyC * .55 * smoothstep(.80, .97, k); return c + uAmb * 2.2 * smoothstep(.55, .9, d.y) * smoothstep(.9, .5, abs(d.x)); }
// mesa de seda: a seda passa na proporção da luz que a mesa recebe (a da mesa aberta passa inteira). A camada
// escurece a seda no sRGB da página: a raiz põe a sombra no mesmo tom do mockup
void table(vec3 P, vec3 rd, inout vec3 A, inout vec3 B, inout float T) {
  float m = length(P.xy), d = max(m - ${PLATTER.RING}, 0.), f = 1. - .6 * exp(-d * 1.2);
  vec3 E = (uKeyC * uKey.z * reach(P, OPEN) + uAmb * 1.4) * (1. - .62 * exp(-d * .10)) * f;
  T = pow(clamp(dot(E, LUM) / dot(uKeyC * uKey.z * OPEN + uAmb * 1.4, LUM), 0., 1.), 1. / 2.2);
  float q = (m - 168.9) / 1.3; if (m < ${PLATTER.RING}) { vec3 n = normalize(vec3(P.xy / m * -(1. - q) * .8, 1.)); T = 0.; B = vec3(0.); A = vec3(.62, .61, .59) * (sky(reflect(rd, n)) * .8 + uKeyC * sun(P) * pow(max(dot(normalize(uKey - rd), n), 0.), 40.) * 1.6) * smoothstep(${PLATTER.GAP}, 168.6, m); } // anel do rebaixo
}
vec3 anis(vec3 V, vec3 L, vec3 rh, vec3 th, float st, float tilt, float slick) {
  vec3 H = normalize(L + V); float a = dot(H, th) / H.z, b = dot(H, rh) / H.z + tilt; float w = st * st;
  return vec3(mix(exp(-a * a / w) * (.6 * exp(-b * b / .010) + .34 / (1. + b * b * 11.)), 1.6 * exp(-(a * a + b * b) / (w * .55)), slick));
}
void main() {
  vec2 j = jitter(1.) - .5; vec3 ro, rd; ray((gl_FragCoord.xy + (uSample > 0. ? j * 1.15 : vec2(0.))) / uSize, ro, rd);
  vec3 A = vec3(0.), B = A, C = A; float art = 0., gloss = 0., T = 0.;
  vec3 P = ro + rd * (-ro.z / rd.z), V = -rd; float r = length(P.xy);
  vec3 Pb = ro + rd * ((-${VINYL.THICK} - ro.z) / rd.z);
  if (r < R && r > RF) {
    vec3 rh = vec3(P.xy / r, 0.), th = vec3(-rh.y, rh.x, 0.); gloss = 1.;
    vec3 sl = uKeyC * sun(P);
    if (r < RL) { // rótulo: papel de uma cor, com as letras
      float press = exp(-pow((r - 17.2) / .5, 2.)) * sign(r - 17.2) + .7 * exp(-pow((r - 36.) / .35, 2.)) * sign(r - 36.); vec3 n = normalize(vec3(rh.xy * press * .10 + (vec2(noise(P.xy * 4.), noise(P.yx * 4. + 7.)) - .5) * .03, 1.));
      B = (sl * max(dot(n, uKey), 0.) + uAmb * 1.5) * (1. - .55 * exp(-(RL - r) * 2.2)) * (1. - .5 * exp(-(r - RF) * .8)); art = 1.;
      C = sl * anis(V, uKey, rh, th, .34, press * .2, .55) * .07 + sky(reflect(rd, n)) * .03; gloss = .35;
    } else { // a arte da capa impressa no vinil, sob os sulcos
      float g = smoothstep(${VINYL.GROOVES[0]}, ${VINYL.GROOVES[0]} + .8, r) * (1. - smoothstep(${VINYL.GROOVES[1]} - .5, ${VINYL.GROOVES[1]}, r)), gap = 0.;
      for (int i = 0; i < 6; i++) gap += exp(-pow((r - uBands[i]) / .62, 2.)); gap = min(gap, 1.) * g;
      float fine = texture(tGroove, vec2(r * .021, .5)).r - .5, mid = texture(tGroove, vec2(r * .0052 + .3, .5)).g - .5, coarse = texture(tGroove, vec2(r * .0021 + .7, .5)).b - .5;
      float ang = atan(P.y, P.x) / 6.2831853, pitch = r < 100. ? 2.3 : 1.15, e = (fract(r / pitch - ang) - .5) * pitch, lead = exp(-e * e / .016) * sign(e) * (1. - g) * step(52.6, r) * step(r, 149.2); // espiral de entrada e de saída
      float end = (r - 52.3) / .16; lead += exp(-end * end) * sign(end) * 1.2;
      float sound = texture(tGroove, vec2(r * .00062 + .13, .5)).g - .5; float rim = smoothstep(146.6, R, r), tilt = (fine * .42 + mid * .30 + coarse * .22) * g + rim * rim * .55 - exp(-pow((r - 146.9) / .6, 2.)) * .16 + lead * .34 - exp(-pow((r - 50.5) / .5, 2.)) * .5;
      float slick = (1. - g) * .9 + gap * .55; vec3 n = normalize(vec3(rh.xy * tilt * .5, 1.));
      float lin = 1. + (fine * .30 + mid * .42 + coarse * .46 + sound * .50) * g;
      vec3 E = sl * uKey.z + uAmb * 1.3;
      B = E * mix(.33, .86 * lin, g) * (1. - .4 * gap); art = 1.;
      float F = .045 + .7 * pow(1. - max(dot(n, V), 0.), 5.);
      float peak = max(.12, 1. + (fine * .9 + mid * 1.5 + coarse * 1.7 + sound * 1.1) * g);
      vec3 iris = 1. + g * vec3(texture(tGroove, vec2(r * .0093 + .02, .5)).r - .5, texture(tGroove, vec2(r * .0093 + .055, .5)).r - .5, texture(tGroove, vec2(r * .0093 + .09, .5)).r - .5) * 1.5; // a luz se abre em cores nos sulcos finos
      C = sl * (anis(V, uKey, rh, th, .085, tilt, slick) * 2.3 * iris + anis(V, uKey, rh, th, .24, tilt, 0.) * .33) * peak;
      C += uAmb * 5.5 * anis(V, normalize(vec3(.75, .35, .8)), rh, th, .17, tilt, slick) * .8 * peak;
      C += uAmb * 4. * anis(V, normalize(vec3(-.2, -.9, .7)), rh, th, .13, tilt, slick) * .75 * peak;
      C += sky(reflect(rd, n)) * F * mix(1., .55, g); C *= 1. - .5 * gap * (1. - slick);
      C += (sl * 1.1 + uAmb * 1.6) * mix(uTint, vec3(1.), .28) * pow(rim, 3.) * .8; // a borda conduz a luz
    }
  } else if (r >= R && length(Pb.xy) < R) { // espessura da borda
    A = mix(uTint, vec3(1.), .12) * (uKeyC * sun(P) * 1.1 + uAmb * 2.4) + sky(reflect(rd, vec3(P.xy / r, 0.))) * .2; gloss = .2; C = A * .15;
  } else {
    vec3 Q = ro + rd * ((-2.6 - ro.z) / rd.z), S = ramp(ro, rd); float q = length(Q.xy), m = length(S.xy), scratch = texture(tGroove, vec2(q * .09, .5)).r;
    if (r < RF || q < 152.) A = uMat * .25 * uAmb;
    if (q >= R - 2. && q < P0 && r >= RF) { // anel torneado do prato
      float k = smoothstep(151.8, 152.3, q) * (q - 153.6) / 1.9; vec3 n = normalize(vec3(Q.xy / q * k * .7, 1.)); float an = pow(max(dot(normalize(uKey + V), n), 0.), 60.);
      vec3 rq = vec3(Q.xy / q, 0.), tq = vec3(-rq.y, rq.x, 0.); A = vec3(.80, .79, .77) * (sky(reflect(rd, n)) * .8 + uKeyC * sun(Q) * (an * 1.2 + .07 + anis(V, uKey, rq, tq, .16, k * .35, 0.) * 1.5) + uAmb * 3. * anis(V, normalize(vec3(.75, .35, .8)), rq, tq, .2, k * .35, 0.)) * (.72 + .56 * scratch) * (1. - .75 * smoothstep(152.4, 151.6, q));
    } else if (r >= RF && m < P1 && q >= P0) { // rampa: fundo escuro fosco; os pontinhos giram e entram depois
      vec3 n = normalize(vec3(S.xy / m * INC, 1.)), rr = reflect(rd, n); float an = pow(max(dot(normalize(uKey + V), n), 0.), 14.), bright = smoothstep(P1 - 1., P1 - .35, m) + smoothstep(P0 + .5, P0 + .1, m);
      vec3 L = sky(rr) + uKeyC * sun(S) * (.22 * max(dot(n, uKey), 0.) + an * .9); A = mix(vec3(.030, .030, .032), vec3(.72, .71, .69), min(bright, 1.)) * (L * 1.1 + uAmb * .4); B = L;
    } else if (r >= RF) { vec3 M = ro + rd * ((-14. - ro.z) / rd.z); float w = length(M.xy); if (w < ${PLATTER.GAP}) A = vec3(.003); else table(M, rd, A, B, T); }
  }
  oA = vec4(A / uScale, T); oB = vec4(B / uScale, art); oC = vec4(min(C, vec3(30.)) / uScale, gloss);
}`;

/**
 * O quadro: a cena parada mais o que anda. Saída: rgb = luz que a camada soma (dividida por uScale), a = quanto
 * da seda passa. `uArmFirst` = 1 (movimento reduzido): o braço entra antes do esmaecimento da troca de música
 * (ele não anda, esmaece junto); senão, o braço é um só e fica por cima do esmaecimento. `uBare` = 1: o retrato
 * guardado para a troca, sem o braço e a sombra dele.
 */
export const COMPOSE_F = /* glsl */ `${HEAD}${COMMON}
uniform sampler2D tA, tB, tC, tLabel, tCover, tBefore, tArm;
uniform float uTurn, uMix, uVel, uGlow, uScale, uArmFirst, uBare, uTexel;
uniform vec2 uNeedle, uPivot, uShade, uLamp; uniform vec3 uTint; uniform vec4 uPhase, uArmBox;
float seg(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0., 1.)); }
float shadow(vec2 p, float z) { // braço e base
  vec2 u = normalize(uNeedle - uPivot), v = vec2(-u.y, u.x), k = uShade; float s = 0.;
  vec2 q = p + k * (19. - z) - uPivot; q = vec2(dot(q, u), dot(q, v)); float d = min(min(seg(q, vec2(0), vec2(74., 1.6)), seg(q, vec2(74., 1.6), vec2(126., 18.))), min(seg(q, vec2(126., 18.), vec2(160., 24.6)), seg(q, vec2(160., 24.6), vec2(186., 17.6)))); s = max(s, 1. - smoothstep(2.6, 9., d));
  q = p + k * (12. - z) - uPivot; q = vec2(dot(q, u), dot(q, v)); s = max(s, 1. - smoothstep(7., 12.5, seg(q, vec2(194., 14.2), vec2(233., -1.2))));
  if (z < -5.) { q = p + k * (4. - z); s = max(s, 1. - smoothstep(40., 49., length(q - uPivot))); q = p + k * (17. - z); s = max(s, 1. - smoothstep(13., 22., seg(q, uPivot, uPivot - u * 44.))); q = p + k * (-5. - z) - uLamp; s = max(s, .8 - smoothstep(6., 11., length(q))); }
  return s;
}
float spot(float ang, float t, float row, float n, float rad, float px) { float a = (fract(ang * n / 6.2831853) - .5) * 1005. / n; return 1. - smoothstep(rad - px, rad + px, length(vec2(a, t - row))); }
float chance(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// quatro fileiras de pontinhos, cada uma com sua conta: 180 por volta fica parada na luz da rede a 33⅓
vec2 dots(vec4 f, float an, float t, float px) { vec4 N = vec4(191., 186., 180., 174.), l = vec4(1.75, 4.05, 6.6, 9.05), R4 = vec4(.88, .95, 1.25, .95); vec2 s = vec2(0.); for (int i = 0; i < 4; i++) { s.x += spot(an + f[i], t, l[i], N[i], R4[i], px); s.y += spot(an + f[i] + .0035, t + .22, l[i], N[i], R4[i] * .5, px * 2.2); } return s; }
// as imagens vêm de cabeça para baixo (ImageBitmap e canvas sobem sem virar)
vec2 up(vec2 t) { return vec2(t.x, 1. - t.y); }
vec4 armAt(vec2 uv) { vec2 t = (uv - uArmBox.xy) * uArmBox.zw; return t.x < 0. || t.y < 0. || t.x > 1. || t.y > 1. ? vec4(0.) : texture(tArm, t); }
void main() {
  vec4 a = texture(tA, vUv), b = texture(tB, vUv), c = texture(tC, vUv); a.rgb *= uScale; b.rgb *= uScale; c.rgb *= uScale;
  float pk = max(c.r, max(c.g, c.b)), over = max(pk - .8, 0.); c.rgb *= (min(pk, .8) + over / (1. + over * 1.2)) / max(pk, 1e-4); // teto suave no reflexo: de lado, o sol não apaga o disco
  vec3 ro, rd; ray(vUv, ro, rd); vec3 P = ro + rd * (-ro.z / rd.z); float r = length(P.xy), an = atan(P.y, P.x) + uTurn;
  vec2 q = vec2(cos(an), sin(an)) * r; vec3 col = a.rgb; float T = a.a;
  float lod = max(0., log2(length(fwidth(P.xy)) * uTexel));
  vec3 label = textureLod(tLabel, up(q * min(1., 49.8 / r) / ${LABEL_SPAN}. + .5), lod).rgb, art = texture(tCover, up(q / ${(2 * VINYL.R).toFixed(1)} + .5)).rgb;
  if (b.a > .002) col += b.rgb * (r < 50.15 ? label : art);
  float wave = .10 * sin(an * 2. + .6) + .07 * sin(an * 5. + r * .03) + .05 * sin(an * 11. - r * .09); // empeno e poeira: o brilho treme ao girar
  col += c.rgb * (1. + wave * c.a);
  float still = 1. - smoothstep(.02, .3, uVel);
  if (r > 52.6 && r < 60.4) { float et = textureLod(tLabel, up(q / ${LABEL_SPAN}. + .5), max(0., lod - .4)).a; col += et * (c.rgb * .7 + mix(uTint, vec3(1.), .5) * .09) * mix(.35, 1., still); } // número riscado no vinil
  if (r > 50. && r < R && still > 0.) { vec2 ce = floor(q / 5.), po = (ce + .5 + (vec2(chance(ce), chance(ce + 31.)) - .5) * .8) * 5.; float k = chance(ce + 77.), px = length(fwidth(P.xy)) * .5; col += step(.93, k) * (1. - smoothstep(.07 + .13 * k * k, .12 + .16 * k * k + px, length(q - po))) * .16 * still * (.4 + c.rgb * .6); } // poeira, só com o disco parado
  vec3 Q = ro + rd * ((-14. - ro.z) / rd.z);
  if (r > R) { // pontinhos do prato: girando viram um borrão claro; na luz vermelha ficam parados
    vec3 S = ramp(ro, rd); float m = length(S.xy), t = m - P0, px = length(fwidth(S.xy)) * .5, as = atan(S.y, S.x);
    if (t > 0. && m < P1) { vec2 g = vec2(0.), h = vec2(0.); if (still > 0.) g = dots(vec4(uTurn), as, t, px); if (still < 1.) h = dots(uPhase, as, t, px); /* tocando, só a luz da rede; parado, só o prato */ float band = smoothstep(.5, 1.6, t) * smoothstep(10.4, 9.3, t), d2 = dot(S.xy - uLamp, S.xy - uLamp), lum = uGlow * 900. / (d2 + 190.);
      vec3 silver = mix(vec3(.26) * band, vec3(.70) * g.x + vec3(.9) * g.y, still); col += b.rgb * silver; col += vec3(1., .20, .05) * lum * (mix(.10, .02, still) * band + .62 * mix(h.x, g.x, still) * mix(smoothstep(.8, .99, uVel), 1., still)); }
    else if (m > 170.) { vec2 l = Q.xy - uLamp; col += vec3(1., .22, .05) * uGlow * .05 * exp(-dot(l, l) / 420.); } }
  // a sombra do braço e o braço por cima; a troca de música esmaece o resto (no movimento reduzido, também o braço)
  float z = r < R + .5 ? 0. : r < 167. ? -5. : -14.; vec3 M = z < 0. ? ro + rd * ((z - ro.z) / rd.z) : P;
  float shade = 1. - .66 * shadow(M.xy, z); vec4 arm = armAt(vUv), cur = vec4(col, T);
  vec4 before = uMix < 1. ? texture(tBefore, vUv) : vec4(0.); before.rgb *= uScale;
  if (uBare > .5) { if (uMix < 1.) cur = mix(before, cur, uMix); } // o retrato da troca, sem o braço
  else if (uArmFirst > .5) { cur *= shade; cur = vec4(arm.rgb + cur.rgb * (1. - arm.a), cur.a * (1. - arm.a)); if (uMix < 1.) cur = mix(before, cur, uMix); }
  else { if (uMix < 1.) cur = mix(before, cur, uMix); cur *= shade; cur = vec4(arm.rgb + cur.rgb * (1. - arm.a), cur.a * (1. - arm.a)); }
  o = vec4(cur.rgb / uScale, cur.a);
}`;

