// O CD player: portátil quadrado dos anos 80, em plástico translúcido na cor da capa, com as peças de verdade
// por dentro (a mesma cena do mockup aprovado). Medidas em mm, disco no centro (0, 0, 0) e z para fora. O
// aparelho é desenhado (three.js) em duas imagens, corpo e tampa, e elas só se refazem quando a posição, a
// tampa ou a cor mudam; a cada quadro, só o disco é recalculado (cdPlayer.ts). Cada imagem junta 9 quadros
// com um desvio de menos de um pixel: as linhas finas não serrilham nem piscam.
import * as THREE from "three";
import { clean, circle, extrude, fillet, lathe, merge, type Pt, rect, roundPolygon, screw, screwSlot, strip } from "../three/geometry";
import { DIFFUSE, disposeMaterial, GLASS_V, lightAxes, partFragment, partVertex, STUDIO, STUDIO_LIGHTS, type StudioHook, brushed, studioUniforms } from "../three/studio";
import { compileInTurns, cpuOnlyRenderer, mergeStill, type ShadowStandIns, shadowMapTarget, shadowStandIns, warmShadows } from "../three/warm";
import { batteryArt, boardArt, CAPS, CHIPS, font, seeded, stickerArt } from "./deviceArt";

const { Shape, Vector2 } = THREE;
const PI = Math.PI;
const U = <T>(value: T) => ({ value });

/** Medidas do aparelho (mm): meia largura, frente, fundo, base, tampo e o raio do poço do disco. */
export const DEVICE = { X: 74, F: -84, T: 72, BASE: -31.5, TOP: 1.4, WELL: 62.6 } as const;
/** Teclas da frente: largura, altura, x e z. */
export const KEYS = {
  play: [33.4, 19.4, 8.4, -10.5],
  prev: [21.2, 9.4, 37.2, -5.5],
  next: [21.2, 9.4, 59.2, -5.5],
  stop: [43.2, 9.4, 48.2, -15.5],
} as const;
export type DeviceKey = keyof typeof KEYS;
/** Quadros juntados em cada imagem. */
export const ACCUMULATE = 9;
const LASER = 2.62; // para onde aponta o trilho do laser
// camadas: [corpo, tampa]
const GLASS = [1, 2] as const;
const OUTSIDE = [3, 4] as const;
const INSIDE = 5;

const halton = (i: number, b: number) => {
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= b;
    r += f * (i % b);
    i = Math.floor(i / b);
  }
  return r;
};

/* ───────── formas ───────── */
type Outline = (d?: number) => Pt[];
/** Contorno convexo com cantos em arco: cada ponto leva a direção para fora, então dá para engordar ou encolher sem deformar. */
function outline(pts: readonly Pt[], rs: readonly number[], steps = 12): Outline {
  const n = pts.length;
  const out: { c: THREE.Vector2; n: THREE.Vector2; r: number }[] = [];
  pts.forEach((v, i) => {
    const p = new Vector2(...v);
    const a = p.clone().sub(new Vector2(...pts[(i + n - 1) % n])).normalize();
    const b = new Vector2(...pts[(i + 1) % n]).sub(p).normalize();
    const r = rs[i] ?? rs[0];
    const g = Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1));
    const c = p.clone().addScaledVector(b.clone().sub(a).normalize(), r / Math.cos(g / 2));
    const a0 = Math.atan2(-a.x, a.y);
    for (let k = 0; k <= steps; k++) {
      const t = a0 + (g * k) / steps;
      out.push({ c, n: new Vector2(Math.cos(t), Math.sin(t)), r });
    }
  });
  return (d = 0) => out.map(({ c, n: q, r }) => [c.x + q.x * (r + d), c.y + q.y * (r + d)] as Pt);
}
function loose(v: number[], ang: number) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return clean(g, ang);
}
/** Parede que acompanha o contorno: perfil em [distância para fora, z]. */
function wall(con: Outline, profile: readonly Pt[], edge = 0.5) {
  const rings = fillet(profile, edge, 5).map(([d, z]) => con(d).map(([x, y]) => [x, y, z]));
  const v: number[] = [];
  const m = rings[0].length;
  for (let i = 0; i + 1 < rings.length; i++)
    for (let k = 0; k < m; k++) {
      const l = (k + 1) % m;
      const a = rings[i][k];
      const b = rings[i][l];
      const c = rings[i + 1][l];
      const d = rings[i + 1][k];
      v.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  return loose(v, 0.5);
}
/** Chapa plana (só a face), virada para cima ou para baixo. */
function plate(con: Outline, d: number, z: number, hole: number | null, up = true) {
  const s = new Shape();
  con(d).forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  if (hole) s.holes.push(circle(0, 0, hole));
  const g = strip(new THREE.ShapeGeometry(s, 96));
  const p = g.attributes.position;
  if (!up)
    for (let i = 0; i < p.count; i += 3) {
      const a = [p.getX(i), p.getY(i)] as const;
      p.setXY(i, p.getX(i + 1), p.getY(i + 1));
      p.setXY(i + 1, ...a);
    }
  g.translate(0, 0, z);
  g.computeVertexNormals();
  return g;
}
/** Perfis escritos de cima para fora e para baixo; a peça nasce com a face certa para fora. */
const turned = (profile: readonly Pt[], x = 0, y = 0, seg = 96, edge = 0.11) => lathe([...profile].reverse(), x, y, seg, edge);
const round = (profile: readonly Pt[], q = 0.4, seg = 160) => turned(profile, 0, 0, seg, q);
const cylX = (r: number, x0: number, x1: number, y: number, z: number) => {
  const g = new THREE.CylinderGeometry(r, r, x1 - x0, 40, 1).rotateZ(PI / 2);
  g.translate((x0 + x1) / 2, y, z);
  return clean(g, 0.5);
};
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const texture = (c: OffscreenCanvas, srgb: boolean) => {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};

/* ───────── plástico ───────── */
const GLASS_F = /* glsl */ `precision highp float;
#define VIDRO
layout(location = 0) out vec4 oG; layout(location = 1) out vec4 oS;
varying vec3 vP, vN, vO, vNo; uniform vec3 uOlho, uTom; uniform float uReflexo;
${STUDIO}
void main() {
  vec3 v = normalize(uOlho - vP), n = normalize(vN), no = normalize(vNo); bool frente = gl_FrontFacing; vec3 nv = frente ? n : -n; float dist = -dot(vP, normalize(uOlho)), plano = step(.97, abs(no.z));
  float c = clamp(dot(nv, v), 0., 1.), F = min(.048 + .95 * pow(1. - c, 5.), .85), fino = min(length(fwidth(nv)) * 1.6, 1.2);
  vec3 s = estudio(vP, reflect(-v, nv), (frente ? .04 : .12) + fino) * F; s *= plano > .5 ? (frente ? uReflexo : .18) : 1.; if (!frente) s *= uTom; s /= 1. + max(s.r, max(s.g, s.b)) / 2.2;
  oG = vec4(frente ? -dist : dist, (frente ? 1. : .5) * n.xy * (1. - plano), -log(1. - F) * .8); oS = vec4(s, 1.);
}`;
const SCREEN_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
/** Junta tudo: rgb = o que o aparelho mostra; a = quanto do fundo ainda passa. */
const COMPOSE_F = /* glsl */ `precision highp float; varying vec2 vUv; out vec4 o; uniform sampler2D tBase, tG, tS, tZ, tFora; uniform vec3 uTinta, uTom; uniform float uDens, uDif, uAO; uniform vec2 uMM, uPerto;
float zl(vec2 u) { float z = texture(tZ, u).r; return uPerto.x * uPerto.y / (uPerto.y - z * (uPerto.y - uPerto.x)); }
float oclusao(vec2 u) { float z0 = zl(u), a = 0., w = 0., g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832;
  for (int i = 0; i < 28; i++) { float k = (float(i) + .5) / 28., t = float(i) * 2.39996 + g, r = k * (1. + 8. * k), d = z0 - zl(u + vec2(cos(t), sin(t)) * r * uMM); a += smoothstep(.12, 1.6 + r * .5, d) * (1. - smoothstep(8., 20., d)) * (1.25 - k); w += 1.25 - k; }
  return pow(1. - .9 * a / w, 1.5); }
void main() {
  vec4 g = texture(tG, vUv); float e = max(g.x, 0.); vec2 d = -clamp(g.yz, -1.5, 1.5) * uMM * 1.7; vec4 b = texture(tBase, vUv + d); b.r = texture(tBase, vUv + d * .96).r; b.b = texture(tBase, vUv + d * 1.04).b; if (uAO > 0.) b.rgb *= mix(1., oclusao(vUv + d), uAO);
  vec3 T = exp(log(max(uTinta, vec3(.004))) * e * uDens * .5); float dentro = 1. - exp(-e * uDif * .34);
  vec3 c = b.rgb * T * exp(-g.w) + uTom * dentro * .62 + texture(tS, vUv).rgb; float a = (1. - b.a) * dot(T, vec3(.3, .5, .2)) * exp(-g.w); vec4 f = texture(tFora, vUv);
  o = vec4(c * (1. - f.a) + f.rgb, a * (1. - f.a)); }`;

/* ───────── cores ───────── */
type RGB = readonly [number, number, number];

/** As cores do aparelho para uma capa, em luz linear: plástico do corpo e da tampa, placa e luzes. */
export interface DeviceColors {
  /** "color": plástico na cor da capa; "smoke": fumê (capa quase sem cor) */
  plastic: "color" | "smoke";
  bodyTint: RGB;
  bodyTone: RGB;
  bodyDensity: number;
  bodyDiffuse: number;
  lidTint: RGB;
  lidTone: RGB;
  lidDensity: number;
  lidDiffuse: number;
  floor: RGB;
  mask: RGB;
  trace: RGB;
  accent: RGB;
  light: RGB;
  light2: RGB;
}

const rgb = (c: THREE.Color): RGB => [c.r, c.g, c.b];

/** As cores do aparelho: `ink` = a tinta do CD (da capa), `accent` = a cor do centro, ambas lineares. */
export function deviceColors(ink: RGB, accent: RGB): DeviceColors {
  const tint = new THREE.Color(...ink);
  const acc = new THREE.Color(...accent);
  const white = new THREE.Color(1, 1, 1);
  const hsl = { h: 0, s: 0, l: 0 };
  tint.getHSL(hsl, THREE.LinearSRGBColorSpace);
  const hslColor = (a: number, s: number, l: number) => new THREE.Color().setHSL(a, s, l, THREE.LinearSRGBColorSpace);
  const high = Math.max(tint.r, tint.g, tint.b, 0.02);
  const vivid = new THREE.Color(tint.r / high, tint.g / high, tint.b / high);
  // capa quase sem cor: o plástico vira fumê
  const plastic = high < 0.03 || 1 - Math.min(tint.r, tint.g, tint.b) / high < 0.3 ? "smoke" : "color";
  const color = plastic === "color";
  const body = color ? { t: vivid.clone().lerp(white, 0.2), c: vivid.clone().lerp(white, 0.04), dens: 0.52, dif: 0.105 } : { t: new THREE.Color(0.42, 0.44, 0.47), c: new THREE.Color(0.26, 0.27, 0.3), dens: 0.9, dif: 0.1 };
  return {
    plastic,
    bodyTint: rgb(body.t),
    bodyTone: rgb(body.c),
    bodyDensity: body.dens,
    bodyDiffuse: body.dif,
    lidTint: rgb(new THREE.Color(0.95, 0.97, 0.98).lerp(vivid, color ? 0.1 : 0)),
    lidTone: rgb(new THREE.Color(0.8, 0.86, 0.9).lerp(vivid, color ? 0.4 : 0)),
    lidDensity: 0.25,
    lidDiffuse: 0.012,
    floor: rgb(body.c.clone().multiplyScalar(0.16)),
    mask: rgb(color ? hslColor(hsl.h, Math.min(hsl.s, 0.5), 0.03) : hslColor(0.42, 0.55, 0.045)),
    trace: rgb(color ? hslColor(hsl.h, Math.min(hsl.s, 0.45), 0.15) : hslColor(0.4, 0.5, 0.12)),
    accent: rgb(acc),
    light: rgb(vivid.clone().multiplyScalar(0.5)),
    light2: rgb(acc.clone().multiplyScalar(0.5)),
  };
}

const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mixN = (a: number, b: number, t: number) => a + (b - a) * t;

/** Meio caminho entre duas cores do aparelho (a troca de música leva as cores aos poucos). */
export function mixDeviceColors(a: DeviceColors, b: DeviceColors, t: number): DeviceColors {
  if (t >= 1) return b;
  if (t <= 0) return a;
  return {
    plastic: t < 0.5 ? a.plastic : b.plastic,
    bodyTint: mix3(a.bodyTint, b.bodyTint, t),
    bodyTone: mix3(a.bodyTone, b.bodyTone, t),
    bodyDensity: mixN(a.bodyDensity, b.bodyDensity, t),
    bodyDiffuse: mixN(a.bodyDiffuse, b.bodyDiffuse, t),
    lidTint: mix3(a.lidTint, b.lidTint, t),
    lidTone: mix3(a.lidTone, b.lidTone, t),
    lidDensity: mixN(a.lidDensity, b.lidDensity, t),
    lidDiffuse: mixN(a.lidDiffuse, b.lidDiffuse, t),
    floor: mix3(a.floor, b.floor, t),
    mask: mix3(a.mask, b.mask, t),
    trace: mix3(a.trace, b.trace, t),
    accent: mix3(a.accent, b.accent, t),
    light: mix3(a.light, b.light, t),
    light2: mix3(a.light2, b.light2, t),
  };
}

/** Os materiais das peças (nomes dos mockups). */
type Materials = Record<"preto" | "tira" | "brilho" | "lente" | "fosco" | "bandeja" | "chip" | "aco" | "estanho" | "ouro" | "cobre" | "escovado" | "paraf" | "fenda" | "ambar" | "branco" | "laranja" | "luva" | "resist" | "ceramica" | "chao" | "acento" | "pilha" | "flexivel" | "placa", THREE.MeshPhysicalMaterial> & { fios: THREE.MeshPhysicalMaterial[]; soSombra: THREE.MeshBasicMaterial };

type Targets = {
  inside: THREE.WebGLRenderTarget;
  outside: THREE.WebGLRenderTarget;
  glass: THREE.WebGLRenderTarget;
  body: THREE.WebGLRenderTarget;
  lid: THREE.WebGLRenderTarget;
  empty: THREE.WebGLRenderTarget;
};

type ComposeUniforms = {
  tBase: { value: THREE.Texture | null };
  tG: { value: THREE.Texture | null };
  tS: { value: THREE.Texture | null };
  tZ: { value: THREE.Texture | null };
  tFora: { value: THREE.Texture | null };
  uTinta: { value: THREE.Color };
  uTom: { value: THREE.Color };
  uDens: { value: number };
  uDif: { value: number };
  uAO: { value: number };
  uMM: { value: THREE.Vector2 };
  uPerto: { value: THREE.Vector2 };
};

export class Device {
  readonly root = new THREE.Group();
  readonly scene = new THREE.Scene();
  /** a tampa: gira em volta da dobradiça, atrás */
  readonly lid = new THREE.Group();
  /** quanto a tampa está aberta (rad) */
  open = 0;
  /** desenhos do corpo e da tampa: rgb = o que o aparelho mostra, a = quanto do fundo passa */
  targets: Targets | null = null;
  /** onde as imagens caem no canvas, para o shader: x e y do canto (0 a 1) e quantas vezes o canvas cabe nelas */
  where: [number, number, number, number] = [0, 0, 1, 1];
  private dirty = true;
  private bodyDone = 0;
  private lidDone = 0;
  private count = -1;
  /** a amostra pela metade (refino com a imagem já pronta): quantas passadas dela já foram, e se inclui o corpo */
  private step = 0;
  // mexendo, a sombra se refaz a cada dois quadros; o quadro que ficou com a sombra de antes pede uma refeita ao parar
  private shadowTick = 0;
  private shadowStale = false;
  private withBody = false;
  private lastQuat = new THREE.Quaternion(0, 0, 0, 0);
  private lastOpen = Number.NaN;
  private lastDisc = Number.NaN;
  private size = "";
  private crop = new THREE.Matrix4();
  private readonly quad: THREE.Mesh;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.Camera();
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private standIns: ShadowStandIns | null = null;
  private readonly textures = new Set<THREE.Texture>();
  private keys: Partial<Record<DeviceKey | "open", THREE.Object3D[]>> = {};
  private discShadow: THREE.Mesh | null = null;
  private sun: THREE.DirectionalLight | null = null;
  private envTex: THREE.Texture | null = null;
  // preenchidos em materials()
  private studio!: ReturnType<typeof studioUniforms>;
  private view!: { uCentro: { value: THREE.Vector3 }; uS: { value: number }; uOlho: { value: THREE.Vector3 } };
  private glass!: THREE.ShaderMaterial[];
  private compose!: THREE.ShaderMaterial[];
  private board!: { uPl: { value: THREE.Texture }; uMasc: { value: THREE.Color }; uTri: { value: THREE.Color } };
  private m!: Materials;
  private part!: (o: THREE.MeshPhysicalMaterialParameters) => THREE.MeshPhysicalMaterial;

  constructor(private readonly r: THREE.WebGLRenderer) {
    this.scene.add(this.root);
    this.lid.position.set(0, DEVICE.T - 1.5, 3);
    this.root.add(this.lid);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
  }

  /**
   * Só as peças, na CPU e sem placa: monta e joga fora. A geometria fica guardada (three/geometry.ts) e a
   * abertura do CD player a acha pronta (~0,65 s de CPU a menos no celular).
   */
  static async prepareShapes(pause: () => Promise<void>): Promise<void> {
    const d = new Device(cpuOnlyRenderer());
    d.makeMaterials();
    for (const _ of d.assemble()) await pause();
  }

  /**
   * Monta o aparelho aos pedaços: `pause` é chamado entre um pedaço e outro (a seda, no mesmo worker, não
   * pode ficar sem quadro). Os shaders compilam em paralelo quando a placa deixa.
   */
  async build(pause: () => Promise<void>, alive: () => boolean = () => true): Promise<this> {
    this.makeMaterials();
    for (const _ of this.assemble()) {
      await pause();
      if (!alive()) return this;
    }
    // as peças paradas de dentro viram poucas malhas (uma por material); as teclas e a sombra do disco mexem
    const keep = new Set<THREE.Object3D>();
    for (const q of Object.values(this.keys).flat()) q?.traverse((o) => keep.add(o));
    if (this.discShadow) keep.add(this.discShadow);
    mergeStill(this.root, INSIDE, keep, (g) => this.geometries.add(g));
    this.lights();
    await pause();
    const tex = new Set<THREE.Texture>([this.board.uPl.value]);
    this.root.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial | undefined;
      if (mat?.map) tex.add(mat.map);
    });
    for (const x of tex) {
      if (!alive()) return this;
      this.r.initTexture(x);
      await pause();
    }
    const probe = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    const cam = new THREE.PerspectiveCamera();
    cam.layers.enableAll();
    const compile = (scene: THREE.Scene) => compileInTurns(this.r, scene, cam, probe, alive);
    // os materiais de sombra (que o three.js só cria no primeiro desenho) também ficam compilados em segundo plano
    const stand = (this.standIns = shadowStandIns(this.scene));
    if (stand.meshes.length) this.scene.add(...stand.meshes);
    try {
      await compile(this.scene);
      for (const m of this.compose) {
        if (!alive()) break;
        this.quad.material = m;
        await compile(this.quadScene);
      }
      // o mapa de sombra também nasce aqui, e não no primeiro quadro (ver warmShadows)
      if (alive()) await warmShadows(this.r, this.scene, probe);
    } finally {
      probe.dispose();
      if (stand.meshes.length) this.scene.remove(...stand.meshes);
    }
    return this;
  }

  private makeMaterials() {
    this.studio = studioUniforms();
    const view = (this.view = { uCentro: U(new THREE.Vector3()), uS: U(1), uOlho: U(new THREE.Vector3(0, 0, 400)) });
    const add = <T extends THREE.Material>(x: T) => (this.materials.add(x), x);
    const sum = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor };
    this.glass = [0.3, 0.26].map((reflex) =>
      add(
        new THREE.ShaderMaterial({
          vertexShader: GLASS_V,
          fragmentShader: GLASS_F,
          glslVersion: THREE.GLSL3,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          ...sum,
          uniforms: { ...this.studio, ...view, uTom: U(new THREE.Color(1, 1, 1)), uReflexo: U(reflex) },
        }),
      ),
    );
    this.compose = [0, 1].map(() =>
      add(
        new THREE.ShaderMaterial({
          vertexShader: SCREEN_V,
          fragmentShader: COMPOSE_F,
          glslVersion: THREE.GLSL3,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          blending: THREE.CustomBlending,
          blendSrc: THREE.ConstantAlphaFactor,
          blendDst: THREE.OneMinusConstantAlphaFactor,
          blendAlpha: 1,
          uniforms: {
            tBase: U(null),
            tG: U(null),
            tS: U(null),
            tZ: U(null),
            tFora: U(null),
            uTinta: U(new THREE.Color()),
            uTom: U(new THREE.Color()),
            uDens: U(0.5),
            uDif: U(0.1),
            uAO: U(0),
            uMM: U(new Vector2()),
            uPerto: U(new Vector2()),
          } satisfies ComposeUniforms,
        }),
      ),
    );
    const hook: StudioHook = (s) => {
      Object.assign(s.uniforms, this.studio, view);
      s.vertexShader = partVertex(s.vertexShader);
      s.fragmentShader = partFragment(s.fragmentShader);
    };
    const P = (this.part = (o) => {
      const q = add(new THREE.MeshPhysicalMaterial({ envMapIntensity: 1, ...o }));
      q.onBeforeCompile = hook;
      return q;
    });
    const tex = (c: OffscreenCanvas, srgb: boolean) => {
      const t = texture(c, srgb);
      this.textures.add(t);
      return t;
    };
    const m: Materials = {
      preto: P({ color: 0x0c0d0f, roughness: 0.5 }),
      tira: P({ color: 0x101114, roughness: 0.7, side: THREE.DoubleSide }),
      brilho: P({ color: 0x08090b, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04 }),
      lente: P({ color: 0x1b1440, roughness: 0.05, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 1, iridescenceIOR: 1.8 }),
      fosco: P({ color: 0x141518, roughness: 0.78 }),
      bandeja: P({ color: 0x0a0b0d, roughness: 0.62 }),
      chip: P({ color: 0x131417, roughness: 0.5, specularIntensity: 0.6 }),
      aco: P({ color: 0xc9ccd1, metalness: 1, roughness: 0.26 }),
      estanho: P({ color: 0xd9dbdf, metalness: 1, roughness: 0.32 }),
      ouro: P({ color: 0xe2b25a, metalness: 1, roughness: 0.28 }),
      cobre: P({ color: 0xc87845, metalness: 1, roughness: 0.3 }),
      escovado: brushed(P({ color: 0xd9dbdf, metalness: 0.8, roughness: 0.4 }), hook, { open: 0.14, rough: 0.3, lines: 1, fan: 2.3, stroke: 0.06, thread: 9 }),
      paraf: brushed(P({ color: 0xc9ccd1, metalness: 1, roughness: 0.25 }), hook, { open: 0.09, rough: 0.16 }),
      fenda: P({ color: 0x1b1a19, metalness: 0.8, roughness: 0.5 }),
      ambar: P({ color: 0xb8671c, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
      branco: P({ color: 0xe8e6df, roughness: 0.5 }),
      laranja: P({ color: 0xd9752e, roughness: 0.45 }),
      luva: P({ color: 0x23366b, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2 }),
      resist: P({ color: 0x1a1b1e, roughness: 0.6 }),
      ceramica: P({ color: 0xb08f68, roughness: 0.55 }),
      chao: P({ roughness: 0.7 }),
      acento: P({ roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.15 }),
      pilha: P({ map: tex(batteryArt(), true), roughness: 0.25, metalness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.12 }),
      flexivel: P({ color: 0xb8671c, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1, side: THREE.DoubleSide }),
      placa: P({ roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.25 }),
      fios: [0xb3261e, 0x17181b, 0xe0b53a, 0xe9e7e0, 0x2c62b5].map((color) => P({ color, roughness: 0.42 })),
      soSombra: add(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })),
    };
    this.m = m;
    // a fita flexível: faixas de cobre por baixo do âmbar
    m.flexivel.onBeforeCompile = (s) => {
      hook(s);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying float vZf;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvZf = position.z;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vZf;")
        .replace("#include <map_fragment>", "diffuseColor.rgb *= mix(.55, 1.25, smoothstep(.3, .5, abs(fract(vZf * 1.05) - .5)));");
    };
    m.flexivel.customProgramCacheKey = () => "flex";
    this.board = { uPl: U(tex(boardArt(), false)), uMasc: U(new THREE.Color()), uTri: U(new THREE.Color()) };
    m.placa.onBeforeCompile = (s) => {
      hook(s);
      Object.assign(s.uniforms, this.board);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vLo;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLo = position;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vLo; uniform sampler2D uPl; uniform vec3 uMasc, uTri;")
        .replace(
          "#include <map_fragment>",
          "vec3 pl = texture2D(uPl, vec2((vLo.x + 75.) / 150., (vLo.y + 86.) / 160.)).rgb; diffuseColor.rgb = mix(uMasc, uTri, pl.r); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .68, .36), pl.g); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.82), pl.b);",
        )
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = pl.g * .9;");
    };
    m.placa.customProgramCacheKey = () => "board";
  }

  /** Texto ou desenho impresso: um plano fino com a figura recortada. */
  private sticker(w: number, h: number, res: number, f: (g: OffscreenCanvasRenderingContext2D) => void) {
    const t = texture(stickerArt(w, h, res, f), true);
    this.textures.add(t);
    const q = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(w, h)), this.part({ map: t, transparent: true, depthWrite: false, roughness: 0.5, specularIntensity: 0.4 }));
    q.renderOrder = 5;
    return q;
  }

  private geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.add(g);
    return g;
  }

  private *assemble(): Generator<void> {
    const { m, root } = this;
    const { X, F, T, BASE, TOP, WELL } = DEVICE;
    const rnd = seeded(771);
    const node = (g: THREE.BufferGeometry | THREE.Mesh, mat: THREE.Material | null, layer: number, parent: THREE.Object3D = root) => {
      const q = (g as THREE.Mesh).isMesh ? (g as THREE.Mesh) : new THREE.Mesh(this.geo(g as THREE.BufferGeometry), mat!);
      this.geometries.add(q.geometry);
      const solid = layer === INSIDE && !(q.material as THREE.Material).transparent;
      q.layers.set(layer);
      q.castShadow = solid;
      q.receiveShadow = layer === INSIDE;
      q.frustumCulled = false;
      parent.add(q);
      return q;
    };
    const at = <Q extends THREE.Object3D>(q: Q, x: number, y: number, z: number, rz = 0) => {
      q.position.set(x, y, z);
      q.rotation.z = rz;
      return q;
    };
    const inside = (g: THREE.BufferGeometry | THREE.Mesh, mat: THREE.Material | null, parent?: THREE.Object3D) => node(g, mat, INSIDE, parent);
    const P1 = { seg: 1, curve: 5 };
    const many = (g: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], parent?: THREE.Object3D) => {
      const q = new THREE.InstancedMesh(this.geo(g), mat, ms.length);
      ms.forEach((x, i) => q.setMatrixAt(i, x));
      return inside(q, null, parent);
    };
    const shell = outline(
      [
        [-X, F],
        [X, F],
        [X, T],
        [-X, T],
      ],
      [8],
    );
    const cap = outline(
      [
        [-X, -70],
        [30, -70],
        [X, -34],
        [X, T],
        [-X, T],
      ],
      [7, 9, 9, 8, 8],
    );

    /* casca do corpo: parede, tampo com o furo do poço e parede do poço, numa superfície só */
    node(
      merge([
        wall(
          shell,
          [
            [-7.5, -0.9],
            [-2.4, -0.9],
            [-2.4, BASE],
            [0, BASE],
            [0, TOP],
            [-7.5, TOP],
          ],
          1.1,
        ),
        plate(shell, -7.5, TOP, 64.6),
        plate(shell, -7.5, -0.9, 64.6, false),
        round(
          [
            [64.6, -0.9],
            [64.4, -0.9],
            [64.4, -8.2],
            [WELL, -8.2],
            [WELL, TOP],
            [64.6, TOP],
          ],
          0.6,
        ),
      ]),
      this.glass[0],
      GLASS[0],
    );
    const CORNERS = [
      [-67, 65],
      [67, 65],
    ] as const;
    for (const [x, y] of CORNERS)
      node(
        round(
          [
            [1.9, -0.9],
            [3.3, -0.9],
            [3.3, -13.2],
            [1.9, -13.2],
            [1.9, -0.9],
          ],
          0.15,
          40,
        ).translate(x, y, 0),
        this.glass[0],
        GLASS[0],
      );
    for (let i = 0; i < 7; i++) node(extrude(rect(0.9, 5.2, 0.3, -64 + i * 13.5, -79.2), -30.5, -1, 0.12, { seg: 1, curve: 3 }), this.glass[0], GLASS[0]); // nervuras por trás da frente

    yield;
    /* por dentro: chão, placa, bandeja do disco e mecanismo do laser */
    inside(extrude(rect(142, 150, 5, 0, -6), BASE + 0.6, BASE + 2, 0.2), m.chao);
    inside(
      extrude(
        roundPolygon(
          [
            [-71, -62],
            [-13, -62],
            [-13, -80.5],
            [71, -80.5],
            [71, 69],
            [-71, 69],
          ],
          2.5,
        ),
        -15.2,
        -13.6,
        0.1,
        P1,
      ),
      m.placa,
    );
    const tray = circle(0, 0, WELL - 0.1, Shape);
    tray.holes.push(
      roundPolygon(
        [
          [-12, 17],
          [12, 17],
          [12, 50.6],
          [-12, 50.6],
        ],
        3,
        THREE.Path,
      ),
      circle(0, 0, 15),
    );
    inside(extrude(tray, -8.4, -6.9, 0.2, { curve: 64 }), m.bandeja).rotation.z = LASER;
    const mech = new THREE.Group();
    mech.rotation.z = LASER;
    root.add(mech);
    for (const x of [-8.5, 8.5]) inside(clean(new THREE.CylinderGeometry(1.1, 1.1, 50, 20).translate(x, 34, -9.5)), m.aco, mech);
    inside(extrude(rect(21, 17, 2, 0, 33), -12, -6.4, 0.6), m.preto, mech);
    inside(extrude(rect(8, 12, 1, 0, 33), -6.5, -5.9, 0.2), m.ouro, mech);
    inside(
      round(
        [
          [2.5, -4.5],
          [4.1, -4.5],
          [4.5, -5],
          [4.5, -6.2],
          [2.5, -6.2],
          [2.5, -4.5],
        ],
        0.3,
        48,
      ).translate(0, 33, 0),
      m.preto,
      mech,
    );
    inside(
      round(
        Array.from({ length: 13 }, (_, i) => [2.6 * Math.sin((i / 12) * 1.35), -6.1 + 1.9 * Math.cos((i / 12) * 1.35)] as Pt),
        0.01,
        48,
      ).translate(0, 33, 0),
      m.lente,
      mech,
    );
    inside(extrude(rect(26.5, 37, 3.6, 0, 33.8), -14.6, -13.4, 0.1, P1), m.preto, mech);
    many(
      box(1.5, 0.75, 1.2),
      m.branco,
      Array.from({ length: 22 }, (_, i) => new THREE.Matrix4().setPosition(-10.4, 17.6 + i * 1.5, -8.6)),
      mech,
    );
    inside(extrude(rect(1.6, 33.4, 0.3, -11.1, 33.6), -10, -8.2, 0.1, P1), m.branco, mech); // cremalheira que leva o laser
    for (const [x, y] of [
      [-7.6, 27.5],
      [7.6, 38.5],
    ] as const)
      inside(at(new THREE.Mesh(this.geo(screw().scale(0.5, 0.5, 0.5)), m.paraf), x, y, -6.2, x), null, mech);
    inside(extrude(rect(7, 7.4, 0.3, 0, 45.6), -11.4, -11, 0.05, P1), m.ambar, mech);
    inside(extrude(rect(5, 2.4, 0.3, 0, 42), -10, -6.9, 0.2, P1), m.branco, mech);
    inside(
      round(
        [
          [56.6, -6.9],
          [56.9, -6.45],
          [57.6, -6.45],
          [57.9, -6.9],
        ],
        0.15,
      ),
      m.bandeja,
    );
    inside(
      round(
        [
          [15, -6.9],
          [15.2, -6.5],
          [17, -6.5],
          [17.2, -6.9],
        ],
        0.15,
        96,
      ),
      m.bandeja,
    );
    inside(
      at(
        this.sticker(35, 13, 26, (g) => {
          g.fillStyle = "#c9a52c";
          g.beginPath();
          g.roundRect(-17.2, -6.2, 34.4, 12.4, 1);
          g.fill();
          g.fillStyle = "#17160f";
          g.beginPath();
          g.moveTo(-12.4, -4);
          g.lineTo(-8.2, 3.6);
          g.lineTo(-16.6, 3.6);
          g.closePath();
          g.fill();
          g.fillStyle = "#c9a52c";
          g.fillRect(-12.75, -1.6, 0.7, 2.9);
          g.beginPath();
          g.arc(-12.4, 2.3, 0.5, 0, 7);
          g.fill();
          g.fillStyle = "#17160f";
          font(g, 800, 3);
          g.fillText("ATENÇÃO", -6.4, -2);
          font(g, 600, 1.9);
          g.fillText("LASER INVISÍVEL AO ABRIR", -6.4, 0.9);
          g.fillText("NÃO OLHE PARA O FEIXE", -6.4, 3.4);
        }),
        22.5,
        -33,
        -6.84,
        0.6,
      ),
      null,
    );
    inside(
      round(
        [
          [0, -1.1],
          [12.6, -1.1],
          [13.6, -2],
          [13.6, -6.4],
          [0, -6.4],
        ],
        0.4,
        96,
      ),
      m.preto,
    );
    inside(
      round(
        [
          [8.6, -0.72],
          [12.2, -0.72],
          [12.2, -1.4],
          [8.6, -1.4],
          [8.6, -0.72],
        ],
        0.12,
        96,
      ),
      m.fosco,
    );
    inside(
      round(
        [
          [0, 1.6],
          [5.6, 1.6],
          [7.1, 0.2],
          [7.1, -1.2],
          [0, -1.2],
        ],
        0.5,
        64,
      ),
      m.preto,
    );

    yield;
    /* pilha com contatos, mola e fita de puxar */
    const PY = -72.2;
    const PZ = -14.5;
    const cell = new THREE.CylinderGeometry(7.05, 7.05, 48.6, 64, 1, true).rotateZ(-PI / 2);
    const uvp = cell.attributes.uv;
    for (let i = 0; i < uvp.count; i++) uvp.setXY(i, uvp.getY(i), 1 - uvp.getX(i));
    cell.rotateX(1.3);
    cell.translate(-41, PY, PZ);
    inside(cell, m.pilha);
    const tip = (p: Pt[], seg: number) => turned(p, 0, 0, seg, 0.25).rotateY(PI / 2).translate(-16.7, PY, PZ);
    inside(
      tip(
        [
          [0, 0.8],
          [6.4, 0.8],
          [7.05, 0],
          [7.05, -0.5],
        ],
        48,
      ),
      m.aco,
    );
    inside(
      tip(
        [
          [0, 2.2],
          [2.6, 2.2],
          [2.6, 0.6],
        ],
        32,
      ),
      m.aco,
    );
    inside(extrude(rect(1, 13, 0.3, -13.4, PY), -22, -7.5, 0.1, P1), m.estanho);
    const tube = (pts: readonly (readonly [number, number, number])[], n: number, r: number, sides: number) =>
      strip(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q))), n, r, sides));
    inside(
      tube(
        Array.from({ length: 121 }, (_, i) => {
          const t = i / 120;
          const a = t * PI * 9;
          const r = 2.6 + 2.4 * t;
          return [-65.4 - 5 * t, PY + r * Math.cos(a), PZ + r * Math.sin(a)] as const;
        }),
        260,
        0.36,
        8,
      ),
      m.estanho,
    );
    {
      const a = Array.from({ length: 25 }, (_, i) => {
        const t = -0.35 + (i / 24) * 2.5;
        return [PY + 7.3 * Math.cos(t), PZ + 7.3 * Math.sin(t)] as const;
      }).reverse();
      const v: number[] = [];
      for (let i = 0; i + 1 < a.length; i++) {
        const p = a[i];
        const q = a[i + 1];
        v.push(-29.5, ...p, -25, ...p, -25, ...q, -29.5, ...p, -25, ...q, -29.5, ...q);
      }
      inside(loose(v, 0.6), m.tira);
    }

    yield;
    /* chips com pernas */
    const legs: THREE.Matrix4[] = [];
    for (const [x, y, w, h, name, sides] of CHIPS) {
      const z = -13.5;
      const put = (px: number, py: number, rz: number) => legs.push(new THREE.Matrix4().makeRotationZ(rz).setPosition(px, py, z + 0.5));
      const pitch = sides === 4 ? 0.8 : 1.27;
      inside(extrude(rect(w, h, 0.5, x, y), z + 0.4, z + 2.6, 0.18, P1), m.chip);
      inside(
        at(
          this.sticker(w * 0.9, h * 0.6, 24, (g) => {
            g.fillStyle = "#b9bcc2";
            g.textAlign = "center";
            font(g, 700, Math.min(2.2, w * 0.24));
            g.fillText(name, 0, 0.2);
            font(g, 500, Math.min(1.3, w * 0.15));
            g.fillText("8449  BR", 0, 1.9);
          }),
          x,
          y,
          z + 2.65,
        ),
        null,
      );
      if (sides !== 2) for (let i = -h / 2 + 1; i <= h / 2 - 0.9; i += pitch) for (const s of [-1, 1]) put(x + s * (w / 2 + 0.6), y + i, 0);
      if (sides !== 3) for (let i = -w / 2 + 1; i <= w / 2 - 0.9; i += pitch) for (const s of [-1, 1]) put(x + i, y + s * (h / 2 + 0.6), PI / 2);
    }
    many(box(1.5, 0.34, 0.16), m.estanho, legs);
    yield;
    /* capacitores: luva plástica e tampa de alumínio com o corte em cruz */
    for (const [x, y, r, h] of CAPS) {
      const z = -13.4;
      const t = z + h;
      inside(
        turned(
          [
            [r - 0.75, t],
            [r, t - 0.5],
            [r, z],
            [0, z],
          ],
          x,
          y,
          48,
          0.35,
        ),
        m.luva,
      );
      inside(extrude(circle(x, y, r - 0.6, Shape), t - 0.6, t - 0.12, 0.1, { seg: 1, curve: 32 }), m.estanho);
      for (const a of [0.4, 0.4 + PI / 2]) inside(at(new THREE.Mesh(this.geo(box(r * 1.3, 0.16, 0.06)), m.fenda), x, y, t - 0.08, a + x), null);
    }
    yield;
    /* cristal, bobina de cobre, ajustes, conector e tomada do fone */
    inside(extrude(rect(11.5, 4.6, 2.2, -11, 66.3), -13.4, -5.6, 0.5), m.aco);
    inside(
      at(
        this.sticker(9, 3, 30, (g) => {
          g.fillStyle = "#33363b";
          g.textAlign = "center";
          font(g, 700, 1.7);
          g.fillText("16.9344", 0, 0.6);
        }),
        -11,
        66.3,
        -5.55,
      ),
      null,
    );
    inside(merge(Array.from({ length: 30 }, (_, i) => strip(new THREE.TorusGeometry(2.3, 0.36, 7, 20).rotateX(PI / 2).translate(4.6, 0, 0).rotateZ((i / 30) * 2 * PI)))), m.cobre).position.set(64, 38.5, -10.6);
    for (const [x, y, a] of [
      [29.5, -74.5, 0.3],
      [24, 66.5, 1.2],
      [-69, 33, 2],
    ] as const) {
      inside(extrude(rect(5.4, 5.4, 0.5, x, y), -13.5, -10.6, 0.2, P1), m.branco);
      inside(
        turned(
          [
            [0, -9.7],
            [1.9, -9.7],
            [1.9, -10.7],
          ],
          x,
          y,
          28,
          0.2,
        ),
        m.laranja,
      );
      inside(at(new THREE.Mesh(this.geo(box(3, 0.5, 0.1)), m.fenda), x, y, -9.66, a), null);
    }
    inside(extrude(rect(5.6, 21, 0.6, 67.6, 5), -13.5, -9, 0.25, P1), m.branco);
    for (let i = 0; i < 14; i++) inside(at(new THREE.Mesh(this.geo(box(2.4, 0.55, 0.12)), m.ouro), 66.4, -3.4 + i * 1.28, -8.95), null);
    inside(extrude(rect(13, 11, 1, 66, 24.6), -13.5, -2.2, 0.4), m.preto);
    inside(cylX(3.1, 69, 73.4, 24.6, -8), m.aco);
    yield;
    /* peças miúdas, só onde aparecem */
    const free = (x: number, y: number) =>
      Math.hypot(x, y) > 65.5 &&
      (x > -11.5 || y > -60) &&
      !CHIPS.some(([a, b, w, h]) => Math.abs(x - a) < w / 2 + 2.6 && Math.abs(y - b) < h / 2 + 2.6) &&
      !CAPS.some(([a, b, r]) => Math.hypot(x - a, y - b) < r + 1.5) &&
      !(y > 62.5 && x > -18 && x < -4) &&
      !(x > 58 && y > 17 && y < 45) &&
      !(x > 63.5 && y > -7 && y < 17) &&
      !(x > 26 && y < -40);
    const res: THREE.Matrix4[] = [];
    const cer: THREE.Matrix4[] = [];
    const pads: THREE.Matrix4[] = [];
    for (let t = 0; t < 9000 && res.length + cer.length < 230; t++) {
      const x = -70 + 140 * rnd();
      const y = -79.5 + 147 * rnd();
      if (!free(x, y) || [...res, ...cer].some((q) => Math.hypot(q.elements[12] - x, q.elements[13] - y) < 2)) continue;
      const a = rnd() < 0.5 ? 0 : PI / 2;
      const M = (dx: number, z: number) => new THREE.Matrix4().makeRotationZ(a).setPosition(x + dx * Math.cos(a), y + dx * Math.sin(a), z);
      (rnd() < 0.55 ? res : cer).push(M(0, -13.2));
      pads.push(M(-0.82, -13.18), M(0.82, -13.18));
    }
    many(box(1.3, 0.95, 0.62), m.resist, res);
    many(box(1.3, 0.95, 0.85), m.ceramica, cer);
    many(box(0.4, 1, 0.74), m.estanho, pads);
    yield;
    /* fios soltos */
    const wire = (p: (readonly [number, number, number])[], i: number) => inside(tube(p, 90, 0.52, 9), m.fios[i]);
    for (const [i, o] of [
      [0, 0],
      [1, 1.25],
      [2, 2.5],
      [3, 3.6],
    ] as const)
      wire(
        [
          [-70 + o, -61, -12],
          [-70.2 + o, -44, -5.5 - o * 0.4],
          [-68.6 + o * 0.8, -20 + o * 3, -4.6],
          [-70 + o, 2, -6],
          [-70.4 + o, 14 + o * 2, -5 + o * 0.3],
          [-69 + o * 1.1, 33, -7],
          [-70 + o, 40, -11],
        ],
        i,
      );
    wire(
      [
        [38, 67, -12],
        [46, 68.6, -5],
        [52, 66.5, -4.5],
        [62, 68, -5],
        [69, 60, -6],
        [70, 46, -8],
        [69, 43, -11],
      ],
      4,
    );
    wire(
      [
        [40, 65, -12],
        [47, 67.2, -4],
        [55, 65.4, -3.6],
        [64, 66.2, -4.6],
        [67.6, 57, -6],
        [68.5, 46, -9],
      ],
      0,
    );
    inside(extrude(rect(8.4, 4.4, 0.4, -67.2, -59.6), -13.5, -7.4, 0.25, P1), m.branco);
    for (let i = 0; i < 4; i++) inside(at(new THREE.Mesh(this.geo(box(0.9, 1.6, 0.14)), m.fenda), -70 + i * 1.8, -59.2, -7.3), null);
    for (const [x, w, n] of [
      [-30, 15, "SAÍDA"],
      [38, 15, "4,5 V"],
    ] as const) {
      inside(extrude(rect(w, 10.5, 0.8, x, -7.6), 0, 12.5, 0.3, P1).rotateX(PI / 2).translate(0, 71.2, 0), m.preto);
      inside(
        at(
          this.sticker(12, 4, 24, (g) => {
            g.fillStyle = "#c9ccd1";
            g.textAlign = "center";
            font(g, 700, 2.4);
            g.fillText(n, 0, 0.9);
          }),
          x,
          64.6,
          -2.1,
        ),
        null,
      );
    }
    {
      const v: number[] = [];
      const e = Array.from({ length: 41 }, (_, i) => [-19 + i * 1.12, 70.6 - 0.9 * Math.sin(i * 0.5) ** 2] as const);
      for (let i = 0; i < 40; i++) {
        const [a, b] = e[i];
        const [c, d] = e[i + 1];
        v.push(a, b, -15, a, b, -3.2, c, d, -3.2, a, b, -15, c, d, -3.2, c, d, -15);
      }
      inside(loose(v, 0.8), m.flexivel);
    }
    for (const [x, y] of CORNERS) {
      const a = rnd() * 3;
      inside(at(new THREE.Mesh(this.geo(screw()), m.paraf), x, y, -12.4, a), null);
      inside(at(new THREE.Mesh(this.geo(screwSlot()), m.fenda), x, y, -12.4, a), null);
    }
    // o disco só faz sombra aqui; quem o desenha é o outro programa
    this.discShadow = inside(strip(new THREE.CylinderGeometry(60, 60, 1.2, 96).rotateX(PI / 2)), m.soSombra);

    yield;
    /* frente: visor, teclas de metal escovado e controles */
    const front = new THREE.Group();
    front.rotation.x = PI / 2;
    front.position.y = F;
    root.add(front);
    const ft = (shape: THREE.Shape, p0: number, p1: number, mat: THREE.Material, b = 0.3) => node(extrude(shape, p0, p1, b, { seg: 3, curve: 10 }), mat, OUTSIDE[0], front);
    const tx = (w: number, h: number, q: number, f: (g: OffscreenCanvasRenderingContext2D) => void, x: number, y: number, z: number) => node(at(this.sticker(w, h, q, f), x, y, z), null, OUTSIDE[0], front);
    ft(rect(141, 21.4, 1.6, 0, -10.5), -0.4, 0.3, m.preto, 0.15);
    ft(rect(61, 19.4, 1, -39.6, -10.5), 0.1, 1.2, m.brilho, 0.35);
    for (const [x, n] of [
      [-21.5, "RESTA"],
      [-14.2, "MODO"],
    ] as const) {
      ft(rect(5, 4.6, 0.5, x, -14), 1, 2.5, m.fosco, 0.35);
      tx(
        8,
        2.4,
        40,
        (g) => {
          g.fillStyle = "#cfd2d6";
          g.textAlign = "center";
          font(g, 600, 1.65);
          g.fillText(n, 0, 0.6);
        },
        x,
        -7.6,
        1.25,
      );
    }
    const keys: Partial<Record<DeviceKey | "open", THREE.Object3D[]>> = (this.keys = {});
    for (const [n, [w, h, x, y]] of Object.entries(KEYS) as [DeviceKey, readonly [number, number, number, number]][]) keys[n] = [ft(rect(w, h, 0.8, x, y), 0.2, 2.5, m.escovado, 0.4)];
    const engrave = (g: OffscreenCanvasRenderingContext2D, ...fs: (() => void)[]) => {
      g.lineWidth = 0.42;
      g.strokeStyle = "#0d0e10";
      g.fillStyle = "rgba(24,25,28,.82)";
      for (const f of fs) {
        g.beginPath();
        f();
        g.fill();
        g.stroke();
      }
    };
    const tri = (g: OffscreenCanvasRenderingContext2D, x: number, l: number, a: number) => () => {
      g.moveTo(x - l / 2, -a / 2);
      g.lineTo(x + l / 2, 0);
      g.lineTo(x - l / 2, a / 2);
      g.closePath();
    };
    keys.play!.push(
      tx(
        30,
        14,
        28,
        (g) =>
          engrave(
            g,
            tri(g, -6.5, 9, 8.4),
            () => g.rect(5, -4.2, 2.3, 8.4),
            () => g.rect(9, -4.2, 2.3, 8.4),
          ),
        8.4,
        -10.5,
        2.53,
      ),
    );
    keys.stop!.push(tx(8, 7, 32, (g) => engrave(g, () => g.rect(-2, -2, 4, 4)), 48.2, -15.5, 2.53));
    for (const [n, x, s] of [
      ["prev", 37.2, -1],
      ["next", 59.2, 1],
    ] as const)
      keys[n]!.push(
        tx(
          16,
          7,
          32,
          (g) => {
            g.scale(s, 1);
            engrave(g, tri(g, -2.6, 3.6, 4.4), tri(g, 1, 3.6, 4.4), () => g.rect(3.1, -2.2, 0.9, 4.4));
          },
          x,
          -5.5,
          2.53,
        ),
      );
    ft(rect(25, 5.4, 1.2, 8, -26), 0, 0.35, m.preto, 0.12);
    ft(rect(12, 3.6, 0.7, 12.4, -26), 0.2, 2.2, m.acento, 0.35);
    ft(rect(26, 6, 1.2, 52, -26), 0, 0.35, m.preto, 0.12);
    {
      // só o pedaço da roda de volume que sai pela fenda
      const s = new Shape();
      const n = 64;
      const a0 = -PI / 2 - 0.62;
      for (let i = 0; i <= n; i++) {
        const a = a0 + (i / n) * 1.24;
        const q = 16 - (i % 2) * 0.45;
        if (i) s.lineTo(q * Math.cos(a), q * Math.sin(a));
        else s.moveTo(q * Math.cos(a), q * Math.sin(a));
      }
      s.closePath();
      node(extrude(s, -28.2, -23.8, 0.2, { seg: 1, curve: 2, ang: 0.2 }).translate(52, F + 13.2, 0), m.estanho, OUTSIDE[0]);
    }
    tx(
      44,
      5,
      40,
      (g) => {
        g.fillStyle = "#f1f2f4";
        font(g, 800, 4, "Geist Variable");
        g.fillText("TRACKPORT", -21, 1.4);
      },
      -46,
      -26.8,
      0.06,
    );
    for (const [n, x] of [
      ["LIGA", -11.5],
      ["VOL", 33],
    ] as const)
      tx(
        12,
        4,
        40,
        (g) => {
          g.fillStyle = "#e4e6e9";
          g.textAlign = "right";
          font(g, 600, 1.9);
          g.fillText(n, 5, 0.7);
        },
        x,
        -27.4,
        0.06,
      );
    keys.open = [
      node(
        extrude(
          roundPolygon(
            [
              [25.3, -79.5],
              [69.5, -79.5],
              [69.5, -43.4],
            ],
            3,
          ),
          TOP - 0.1,
          TOP + 2,
          0.5,
        ),
        m.fosco,
        OUTSIDE[0],
      ),
    ];
    keys.open.push(
      node(
        at(
          this.sticker(20, 5, 40, (g) => {
            g.fillStyle = "#eceef0";
            g.textAlign = "right";
            font(g, 700, 3, "Geist Variable");
            g.fillText("ABRIR", 8, 1);
          }),
          57,
          -74,
          TOP + 2.04,
        ),
        null,
        OUTSIDE[0],
      ),
    );
    for (const l of Object.values(keys)) for (const q of l!) q.userData.z = q.position.z;

    yield;
    /* tampa: placa transparente com a janela redonda saltada */
    const t = this.lid;
    const ty = -(T - 1.5);
    const tz = -3;
    node(
      merge([
        wall(
          cap,
          [
            [-6.5, 5.4],
            [-2.2, 5.4],
            [-2.2, 2.2],
            [0, 2.2],
            [0, 7.6],
            [-6.5, 7.6],
          ],
          1,
        ),
        plate(cap, -6.5, 7.6, 62.4),
        plate(cap, -6.5, 5.4, 62.4, false),
        round(
          [
            [62.4, 5.4],
            [61.2, 6.5],
            [0, 6.5],
            [0, 8.6],
            [61.2, 8.6],
            [62.4, 7.6],
          ],
          0.35,
        ),
      ]),
      this.glass[1],
      GLASS[1],
      t,
    ).position.set(0, ty, tz);
    const ad = (w: number, h: number, f: (g: OffscreenCanvasRenderingContext2D) => void, x: number, y: number) => node(at(this.sticker(w, h, 30, f), x, y + ty, 7.66 + tz), null, OUTSIDE[1], t);
    ad(
      46,
      8,
      (g) => {
        g.fillStyle = "#f4f5f7";
        font(g, 800, 5.4, "Geist Variable");
        g.fillText("TRACKPORT", -22, 2);
      },
      -45.5,
      65,
    );
    ad(
      26,
      4,
      (g) => {
        g.fillStyle = "#f4f5f7";
        font(g, 600, 1.9);
        g.fillText("LASER 780 nm  ·  16 BITS", -12, 0.6);
      },
      -57,
      -66,
    );
    ad(
      40,
      9,
      (g) => {
        g.fillStyle = "#f4f5f7";
        g.textAlign = "right";
        font(g, 700, 2.7);
        g.fillText("DISCO DIGITAL PORTÁTIL", 18, -0.8);
        font(g, 600, 2.1);
        g.fillText("CD-01  ·  ESTÉREO", 18, 2.4);
      },
      49.5,
      65,
    );
    for (const x of [-13, 13]) node(cylX(2.5, x - 10, x + 10, 0.6, -0.4), m.fosco, OUTSIDE[1], t);
  }

  private lights() {
    const l = (this.sun = new THREE.DirectionalLight(0xfff4e6, 4.4));
    l.position.set(-150, 190, 300);
    l.layers.enableAll();
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    shadowMapTarget(l, this.r);
    l.shadow.radius = 3;
    l.shadow.bias = -0.0008;
    l.shadow.normalBias = 0.12;
    Object.assign(l.shadow.camera, { left: -115, right: 115, top: 115, bottom: -115, near: 100, far: 600 });
    l.shadow.camera.updateProjectionMatrix();
    this.scene.add(l, l.target);
    // o ambiente das peças: a mesma sala do plástico, guardada num mapa (só a luz difusa sai dele)
    const s = new THREE.Scene();
    const g = new THREE.SphereGeometry(900, 32, 16);
    const p = g.attributes.position;
    const color = new Float32Array(p.count * 3);
    const sm = THREE.MathUtils.smoothstep;
    for (let i = 0; i < p.count; i++) color.fill(0.05 + 0.2 * sm(p.getY(i) / 900, -0.5, 1) + 0.08 * sm(p.getZ(i) / 900, 0, 1), i * 3, i * 3 + 3);
    g.setAttribute("color", new THREE.BufferAttribute(color, 3));
    const junk: { dispose(): void }[] = [g];
    const skyMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
    junk.push(skyMat);
    s.add(new THREE.Mesh(g, skyMat));
    for (const q of STUDIO_LIGHTS) {
      const e = lightAxes(q);
      const pg = new THREE.PlaneGeometry(q.m[0] * 2, q.m[1] * 2);
      const pm = new THREE.MeshBasicMaterial({ color: new THREE.Color(...q.c).multiplyScalar(q.f * DIFFUSE), side: THREE.DoubleSide });
      junk.push(pg, pm);
      const me = new THREE.Mesh(pg, pm);
      me.matrixAutoUpdate = false;
      me.matrix.makeBasis(e.u, e.v, e.n).setPosition(e.o);
      s.add(me);
    }
    const pmrem = new THREE.PMREMGenerator(this.r);
    const env = pmrem.fromScene(s, 0, 1, 2000);
    this.envTex = env.texture;
    this.scene.environment = env.texture;
    pmrem.dispose();
    for (const j of junk) j.dispose();
  }

  /** As cores da música (deviceColors). */
  setColors(c: DeviceColors) {
    const [A, B] = this.compose.map((x) => x.uniforms as ComposeUniforms);
    const set = (u: ComposeUniforms, t: RGB, tone: RGB, dens: number, dif: number) => {
      u.uTinta.value.setRGB(...t);
      u.uTom.value.setRGB(...tone);
      u.uDens.value = dens;
      u.uDif.value = dif;
    };
    set(A, c.bodyTint, c.bodyTone, c.bodyDensity, c.bodyDiffuse);
    set(B, c.lidTint, c.lidTone, c.lidDensity, c.lidDiffuse);
    (this.glass[0].uniforms.uTom.value as THREE.Color).setRGB(...c.bodyTone);
    this.m.chao.color.setRGB(...c.floor);
    this.board.uMasc.value.setRGB(...c.mask);
    this.board.uTri.value.setRGB(...c.trace);
    this.m.acento.color.setRGB(...c.accent);
    this.studio.uLuz.value.setRGB(...c.light);
    this.studio.uLuz2.value.setRGB(...c.light2);
    this.dirty = true;
  }

  /** Tecla entra alguns décimos de milímetro (e volta com 0). */
  press(name: DeviceKey | "open", depth: number) {
    for (const q of this.keys[name] ?? []) q.position.z = (q.userData.z as number) - depth;
    this.dirty = true;
  }

  /**
   * Tamanho do canvas (pixels), quantos pixels cabem num milímetro na altura do disco e o pedaço do canvas que o
   * aparelho pode ocupar (`box`: x, y, largura, altura, com y de baixo para cima): as imagens têm só esse pedaço.
   */
  resize(W: number, H: number, pxPerMm: number, box: readonly [number, number, number, number] = [0, 0, W, H]) {
    const [x, y, w, h] = box;
    this.crop.set(W / w, 0, 0, (W - 2 * x) / w - 1, 0, H / h, 0, (H - 2 * y) / h - 1, 0, 0, 1, 0, 0, 0, 0, 1);
    this.where = [x / W, y / H, W / w, H / h];
    if (this.size !== `${w}x${h}`) {
      this.size = `${w}x${h}`;
      this.dropTargets();
      const a = (o: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...o });
      this.targets = {
        inside: a({ depthBuffer: true, samples: 4, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) }),
        outside: a({ depthBuffer: true, samples: 4 }),
        glass: a({ count: 2 }),
        body: a(),
        lid: a(),
        empty: new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }),
      };
    }
    for (const c of this.compose) (c.uniforms as ComposeUniforms).uMM.value.set(pxPerMm / w, pxPerMm / h);
    this.dirty = true;
  }

  /** As imagens ainda estão juntando quadros (o desenho pede mais quadros). */
  get settling() {
    return this.bodyDone < ACCUMULATE || this.lidDone < ACCUMULATE;
  }

  /**
   * Refaz as imagens só se algo mudou. `quat`: a posição do aparelho; `rise` e `turn`: o disco subindo e
   * virando (a sombra dele cai nas peças). `budget`: quantas passadas cabem agora no refino (as amostras que se somam
   * à imagem já pronta e parada); com o aparelho mexendo ou sem imagem ainda, a amostra sai inteira. Devolve se uma
   * das imagens (corpo ou tampa) mudou.
   */
  render(cam: THREE.PerspectiveCamera, quat: THREE.Quaternion, rise = 0, turn = 0, budget = Number.POSITIVE_INFINITY): boolean {
    const { r, root } = this;
    const rt = this.targets;
    if (!rt) return false;
    const pos = rise * 100 + turn;
    const moved = this.dirty || 1 - Math.abs(quat.dot(this.lastQuat)) > 2e-8 || pos !== this.lastDisc;
    const opened = this.open !== this.lastOpen;
    // mexendo, a imagem nova entra inteira. Misturar com o quadro anterior (metade de cada, para as linhas finas não
    // piscarem) deixava o aparelho em dobro com o ponteiro andando: o letreiro e as bordas apareciam duas vezes, um
    // pouco deslocados. As 4 amostras do MSAA já seguram as linhas; parado, o refino junta as amostras de sempre
    if (moved) {
      this.bodyDone = 0;
      this.lidDone = 0;
    }
    if (opened) this.lidDone = 0;
    // a amostra pela metade era de outra pose: recomeça
    if (moved || opened) this.step = 0;
    // parou num quadro que usou a sombra da pose anterior: a imagem parada recomeça com a sombra certa
    const settle = !moved && this.shadowStale;
    if (settle) {
      this.bodyDone = 0;
      this.lidDone = 0;
    }
    if (this.bodyDone >= ACCUMULATE && this.lidDone >= ACCUMULATE) return false;
    this.lastQuat.copy(quat);
    this.lastOpen = this.open;
    this.lastDisc = pos;
    this.dirty = false;
    root.quaternion.copy(quat);
    this.lid.rotation.x = -this.open;
    this.view.uOlho.value.copy(cam.position);
    if (this.discShadow) {
      this.discShadow.position.z = rise;
      this.discShadow.rotation.x = turn * PI;
    }
    const layers = cam.layers.mask;
    const projection = cam.projectionMatrix.clone();
    // amostra nova: o próximo deslocamento do pixel; pela metade, o mesmo da parte que já foi
    if (this.step === 0) {
      this.count = (this.count + 1) % ACCUMULATE;
      this.withBody = this.bodyDone < ACCUMULATE;
    }
    const n = this.count;
    // só o refino espera a vez: com o aparelho mexendo ou sem imagem pronta, a amostra sai inteira neste quadro
    const refine = !moved && !opened && this.bodyDone >= 1 && this.lidDone >= 1;
    let left = refine ? Math.max(1, budget) : Number.POSITIVE_INFINITY;
    const jitter = n ? [halton(n, 2) - 0.5, halton(n, 3) - 0.5] : [0, 0];
    cam.projectionMatrix.premultiply(this.crop).premultiply(new THREE.Matrix4().makeTranslation((jitter[0] * 2) / rt.body.width, (jitter[1] * 2) / rt.body.height, 0));
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    r.setClearColor(0x000000, 0);
    const paint = (target: THREE.WebGLRenderTarget, layer: number) => {
      cam.layers.set(layer);
      r.setRenderTarget(target);
      r.clear(true, true, false);
      r.render(this.scene, cam);
    };
    const join = (i: 0 | 1, base: THREE.WebGLRenderTarget) => {
      const u = this.compose[i].uniforms as ComposeUniforms;
      u.tBase.value = base.texture;
      u.tZ.value = rt.inside.depthTexture;
      u.uAO.value = i ? 0 : 0.85;
      u.uPerto.value.set(cam.near, cam.far);
      u.tG.value = rt.glass.textures[0];
      u.tS.value = rt.glass.textures[1];
      u.tFora.value = rt.outside.texture;
      this.compose[i].blendAlpha = 1 / (1 + (i ? this.lidDone : this.bodyDone));
      this.quad.material = this.compose[i];
      r.autoClear = false;
      r.setRenderTarget(i ? rt.lid : rt.body);
      r.render(this.quadScene, this.quadCam);
      r.autoClear = true;
    };
    // mexendo, a sombra se refaz a cada dois quadros (no celular, ~6 ms a menos por quadro; um quadro de atraso
    // no movimento); parado, ela sai sempre da pose certa
    if (moved) {
      const now = this.shadowTick++ % 2 === 0;
      if (now) r.shadowMap.needsUpdate = true;
      this.shadowStale = !now;
    } else if (settle) {
      r.shadowMap.needsUpdate = true;
      this.shadowStale = false;
    }
    // as passadas de uma amostra, em ordem: as do corpo (se ele ainda junta) e as da tampa
    let changed = false;
    const steps: (() => void)[] = [];
    if (this.withBody) {
      steps.push(
        () => paint(rt.inside, INSIDE),
        () => paint(rt.outside, OUTSIDE[0]),
        () => paint(rt.glass, GLASS[0]),
        () => {
          join(0, rt.inside);
          this.bodyDone++;
          changed = true;
        },
      );
    }
    steps.push(
      () => {
        r.setRenderTarget(rt.empty);
        r.clear();
        paint(rt.outside, OUTSIDE[1]);
      },
      () => paint(rt.glass, GLASS[1]),
      () => {
        join(1, rt.empty);
        this.lidDone++;
        changed = true;
      },
    );
    while (left > 0 && this.step < steps.length) {
      steps[this.step++]();
      left--;
    }
    if (this.step >= steps.length) this.step = 0;
    cam.layers.mask = layers;
    cam.projectionMatrix.copy(projection);
    cam.projectionMatrixInverse.copy(projection).invert();
    r.setRenderTarget(null);
    return changed;
  }

  private dropTargets() {
    if (!this.targets) return;
    for (const t of Object.values(this.targets)) {
      t.depthTexture?.dispose();
      t.dispose();
    }
    this.targets = null;
  }

  /** Solta tudo o que está na placa de vídeo (malhas, materiais, texturas, imagens e sombra). */
  dispose() {
    this.dropTargets();
    // as peças repetidas guardam a posição de cada cópia num buffer próprio, que só sai com o dispose delas
    this.scene.traverse((o) => (o as THREE.InstancedMesh).isInstancedMesh && (o as THREE.InstancedMesh).dispose());
    for (const g of this.geometries) g.dispose();
    this.quad.geometry.dispose();
    for (const m of this.materials) disposeMaterial(m);
    this.standIns?.dispose();
    this.standIns = null;
    for (const t of this.textures) t.dispose();
    this.envTex?.dispose();
    this.sun?.shadow.dispose();
    this.geometries.clear();
    this.materials.clear();
    this.textures.clear();
    this.scene.clear();
  }
}
