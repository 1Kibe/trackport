// O estúdio dos players em 3D, o mesmo dos mockups: cinco painéis de luz que servem exatos ao plástico
// (conta fechada no shader) e às peças (o reflexo do material troca o mapa de ambiente pela mesma conta).
import { Color, type Material, type MeshPhysicalMaterial, type Texture, Vector3, Vector4, type WebGLProgramParametersWithUniforms } from "three";

export interface StudioLight {
  /** centro do painel (mm) */
  o: readonly [number, number, number];
  /** direção do lado comprido */
  u: readonly [number, number, number];
  /** meio comprimento e meia largura */
  m: readonly [number, number];
  /** força */
  f: number;
  /** quanto a borda borra */
  s: number;
  c: readonly [number, number, number];
}

export const STUDIO_LIGHTS: readonly StudioLight[] = [
  { o: [34, 160, 300], u: [0.95, 0.3, 0], m: [112, 44], f: 13, s: 0.42, c: [1, 0.985, 0.96] }, // caixa grande, de cima
  { o: [300, 30, 230], u: [0.16, 0.98, 0], m: [170, 20], f: 17, s: 0.6, c: [0.93, 0.97, 1] }, // faixa da direita
  { o: [10, -240, 170], u: [1, 0, 0], m: [220, 22], f: 9, s: 0.6, c: [1, 0.95, 0.88] }, // rebatedor de baixo
  { o: [-260, 20, 120], u: [0, 1, 0], m: [180, 30], f: 10, s: 0.6, c: [0.95, 0.97, 1] }, // lateral esquerda
  { o: [-40, -30, 430], u: [0.9, -0.42, 0], m: [330, 150], f: 1.15, s: 1, c: [1, 1, 1] }, // difusor largo: dá o degradê nas faces planas
];

/** Quanto dessas luzes entra na iluminação geral (o mapa de ambiente). */
export const DIFFUSE = 0.42;

/** Os eixos de um painel: centro, normal (para o centro da cena) e os dois lados. */
export function lightAxes(l: StudioLight) {
  const o = new Vector3(...l.o);
  const n = o.clone().negate().normalize();
  const u = new Vector3(...l.u);
  u.addScaledVector(n, -u.dot(n)).normalize();
  return { o, n, u, v: new Vector3().crossVectors(n, u) };
}

export const STUDIO = /* glsl */ `
uniform vec3 uO[5], uN[5], uU[5], uV[5], uC[5]; uniform vec4 uM[5]; uniform vec3 uLuz, uLuz2;
vec3 estudio(vec3 p, vec3 r, float borra) {
  float alto = r.y * .5 + .5;
  vec3 c = mix(vec3(.035), vec3(.17), smoothstep(.15, 1., alto)) + uLuz * .13 * smoothstep(-.2, .9, -r.x + r.y * .3) + uLuz2 * .11 * smoothstep(0., 1., r.x - r.y * .2);
  #ifdef VIDRO
  const int N = 4;
  #else
  const int N = 5;
  #endif
  for (int i = 0; i < N; i++) {
    float d = dot(r, uN[i]); if (d > -.02) continue;
    float t = dot(uO[i] - p, uN[i]) / d; if (t < 0.) continue;
    vec3 q = p + r * t - uO[i];
    vec2 e = vec2(dot(q, uU[i]) / uM[i].x, dot(q, uV[i]) / uM[i].y);
    float s = uM[i].z + borra;
    vec2 k = smoothstep(vec2(1. + s * .35), vec2(1. - s), abs(e));
    c += uC[i] * k.x * k.y * (.82 + .18 * e.y);
  }
  return c;
}`;

/** Vértice do plástico: posição em mm a partir do centro da peça, normal no mundo e na peça. */
export const GLASS_V = /* glsl */ `
varying vec3 vP, vN, vO, vNo; uniform vec3 uCentro; uniform float uS;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.);
  vO = position; vNo = normal; vP = (w.xyz - uCentro) / uS; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** Os uniformes do estúdio, divididos por todos os materiais de uma cena. */
export function studioUniforms() {
  const L = STUDIO_LIGHTS.map(lightAxes);
  const V = (x: Vector3[]) => ({ value: x.map((v) => v.clone()) });
  return {
    uO: V(L.map((l) => l.o)),
    uN: V(L.map((l) => l.n)),
    uU: V(L.map((l) => l.u)),
    uV: V(L.map((l) => l.v)),
    uC: { value: STUDIO_LIGHTS.map((l) => new Vector3(...l.c).multiplyScalar(l.f)) },
    uM: { value: STUDIO_LIGHTS.map((l) => new Vector4(l.m[0], l.m[1], l.s, 0)) },
    uLuz: { value: new Color() },
    uLuz2: { value: new Color() },
  };
}

export const partVertex = (s: string) =>
  s
    .replace("#include <common>", "#include <common>\nvarying vec3 vPm; uniform vec3 uCentro; uniform float uS;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvPm = ((modelMatrix * vec4(transformed, 1.)).xyz - uCentro) / uS;");

export const partFragment = (s: string) =>
  s
    .replace(
      "#include <common>",
      `#include <common>\nvarying vec3 vPm; ${STUDIO}
  vec3 reflexo(vec3 vd, vec3 n, float rug) { vec3 r = normalize(mix(reflect(-vd, n), n, rug * rug * rug * rug)); return estudio(vPm, normalize((vec4(r, 0.) * viewMatrix).xyz), rug * 1.9 + .02) / (1. + rug * 1.6); }`,
    )
    .replace(
      "#include <lights_fragment_maps>",
      `#include <lights_fragment_maps>
  #if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
    radiance = reflexo(geometryViewDir, normal, material.roughness);
    #ifdef USE_CLEARCOAT
      clearcoatRadiance = reflexo(geometryViewDir, clearcoatNormal, material.clearcoatRoughness);
    #endif
  #endif`,
    );

/** O que cada material do estúdio faz com o shader: põe as luzes e troca o reflexo. */
export type StudioHook = (s: WebGLProgramParametersWithUniforms) => void;

interface BrushedOptions {
  turns?: Texture | null;
  open?: number;
  rough?: number;
  lines?: number;
  fan?: number;
  stroke?: number;
  thread?: number;
}

/** Escova o metal em círculos (ou em linhas): o reflexo abre em leque. */
export function brushed<M extends MeshPhysicalMaterial>(mat: M, hook: StudioHook, { turns = null, open = 0.11, rough = 0.3, lines = 0, fan = turns ? 1.25 : 0.5, stroke = 0.16, thread = 34 }: BrushedOptions = {}): M {
  mat.userData.uR = { value: 20 };
  mat.onBeforeCompile = (s) => {
    hook(s);
    s.uniforms.uVoltas = { value: turns };
    s.uniforms.uLeque = { value: fan };
    s.uniforms.uR = mat.userData.uR;
    s.uniforms.uF2 = { value: mat.userData.color2 ?? new Color() };
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLo; varying vec3 vRa; varying float vTo;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvLo = position; vRa = normalMatrix * ${lines ? "vec3(.12, 1., 0.)" : "vec3(normalize(position.xy + 1e-5), 0.)"}; vTo = abs(normal.z);`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLo; varying vec3 vRa; varying float vTo; uniform sampler2D uVoltas; uniform float uR; uniform float uLeque; uniform vec3 uF2;")
      .replace(
        "#include <color_fragment>",
        turns
          ? `#include <color_fragment>
        float rr = length(vLo.xy), an = atan(vLo.y, vLo.x);
        vec3 v1 = texture2D(uVoltas, vec2(rr * .021, .5)).rgb, v2 = texture2D(uVoltas, vec2(rr * .0052 + .3, .5)).rgb, v3 = texture2D(uVoltas, vec2(rr * .0021 + .7, .5)).rgb;
        float fina = (v1.g - .5), media = (v2.g - .5), grossa = (v3.r - .5);
        float raio = sin(an * 3. + .7) * sin(an * 5. + 1.3) * smoothstep(11., 20., rr);
        diffuseColor.rgb = mix(uF2, diffuseColor.rgb, clamp(.55 + grossa * .55 + media * .5 + fina * .5 + raio * .05, 0., 1.4));
        diffuseColor.rgb *= 1. - .45 * smoothstep(uR - .35, uR, rr);
        diffuseColor.rgb *= 1. - .3 * smoothstep(.72, .9, v3.b) * .6;
        `
          : "#include <color_fragment>",
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        vec3 ra = normalize(vRa); ${
          turns
            ? "float px = fwidth(rr); normal = normalize(normal + ra * (fina * .07 * (1. - smoothstep(.03, .12, px)) + media * .12 * (1. - smoothstep(.1, .4, px)) + grossa * .2) * step(.8, vTo));"
            : lines
              ? `normal = normalize(normal + ra * (fract(sin(floor(vLo.y * ${thread}.) * 91.7) * 437.5) - .5) * ${stroke.toFixed(3)} * step(.8, vTo));`
              : ""
        }`,
      )
      .replace(
        "#include <lights_fragment_end>",
        `
        #if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
        if (vTo > .5) { vec3 ac = vec3(0.); float pe = 0.;
          for (int i = -3; i <= 3; i++) { float t = float(i) * ${(open * 1.6).toFixed(3)}; float k = exp(-t * t * 5.); ac += reflexo(geometryViewDir, normalize(normal + ra * t), ${rough.toFixed(2)}) * k; pe += k; }
          radiance = ac / pe * uLeque; }
        #endif
        #include <lights_fragment_end>`,
      );
  };
  mat.customProgramCacheKey = () => `brushed${!!turns}${open}${rough}${lines}${stroke}${thread}`;
  return mat;
}

/** Libera um material e as texturas presas nele. */
export function disposeMaterial(m: Material) {
  for (const v of Object.values(m)) if (v && typeof v === "object" && (v as Texture).isTexture) (v as Texture).dispose();
  m.dispose();
}
