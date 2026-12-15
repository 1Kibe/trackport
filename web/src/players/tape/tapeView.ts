// A fita em 3D, o porto do mockup aprovado (fita.js) para a camada transparente por cima da seda de verdade. O
// plástico é somado à parte: a espessura atravessada dá a cor (lei de Beer), as quinas desviam o que está atrás
// e cada superfície devolve um pouco do estúdio.
//
// Só gira o que gira. A carcaça fica em textura: o plástico de trás e o da frente (g0, g1) e as peças de fora de
// trás (etiqueta, parafusos e serigrafia, em `back`) e da frente (`front`) só se refazem quando a fita se mexe
// (inclinação, virada, troca de cor) ou numa amostra da fita parada. Tocando, cada quadro é:
// a primeira metade do plástico (a carcaça de trás pronta), as peças de dentro (carretéis, rolos, fita), a segunda
// metade (com a frente pronta), o brilho (1/4: claro e dois borrões) e o quadro final, só no recorte da fita.
//
// Sem sombra na seda: o mockup tem a conta dela, mas ela só sai no primeiro quadro (depois a câmera fica na
// camada das peças) e as fotos aprovadas não a têm.
import * as THREE from "three";
import type { RGB, TapeTheme } from "../palette";
import { brushed, DIFFUSE, disposeMaterial, GLASS_V, lightAxes, partFragment, partVertex, STUDIO_LIGHTS, type StudioHook, studioUniforms } from "../three/studio";
import { compileInTurns, cpuOnlyRenderer, type ShadowStandIns, shadowMapTarget, shadowStandIns, warmShadows } from "../three/warm";
import * as G from "./tapeGeometry";
import { TAPE } from "./tapeGeometry";
import { TURNS_SIZE, turnsData } from "./tapePrints";
import { BLUR_F, BRIGHT_F, COMPOSE_F, COPY_F, FINAL_F, GLASS_F, KEEP_F, SCREEN_V, SUM_F } from "./tapeShaders";

/** Camadas: o plástico e as peças de fora de cada lado ([lado A, lado B]) e as peças de dentro. */
export const GLASS = [1, 2] as const;
export const OUTSIDE = [3, 4] as const;
export const INSIDE = 5;
/**
 * As peças de dentro que giram tocando (os carretéis com o bolo de fita e os rolos, com a fita que corre e os eixos,
 * que encostam neles), numa camada à parte: com a fita
 * parada no lugar, o resto de dentro vem pronto e só elas se desenham de novo. Desenhar `INSIDE` inclui esta camada.
 */
export const TURNING = 6;

/** Amostras da fita parada (luz macia e bordas lisas), como no mockup: depois disso ela dorme. */
export const STILL_SAMPLES = 27;
/** O lado da sombra de cada luz (o sol, que anda um pouco a cada amostra parada). */
export const SHADOW_MAP = 2048;

/**
 * Onde fica o olho (mm, a partir do centro da fita): o do mockup aprovado em cada tela. No computador, a fita
 * deitada à esquerda do meio da tela (o olho fica 50,8 mm à direita, a 343 mm); no celular, em pé, acima do meio.
 */
export const EYE = { lying: [50.84, 2.07, 343], standing: [0, -39.25, 664] } as const;

/** Onde a fita fica no canvas: tamanho (px), centro (px, y para baixo), pixels por mm e se está em pé. */
export interface TapePlace {
  w: number;
  h: number;
  cx: number;
  cy: number;
  k: number;
  standing: boolean;
}

/** A pose: inclinação (rad, rx e ry já com a virada e a volta da troca) e se está em pé. */
export interface TapePose {
  rx: number;
  ry: number;
}

/**
 * O pedaço do canvas que a fita pode ocupar, em comprimentos dela: o do mockup (1,3 x 0,98), com a fita deitada
 * 1,0 de altura. No mockup, com o ponteiro no alto da fita e a volta da troca de perfil, a ponta que vem para a
 * câmera passa 1% da borda (2 px cortados); com 1,0, sobra 1% (tape.test.ts confere todas as poses).
 */
export const REGION = { lying: [1.3, 1.0], standing: [0.98, 1.3] } as const;

/** O recorte da fita no canvas (px, y para baixo). */
export function tapeRegion(p: TapePlace) {
  const [rw, rh] = (p.standing ? REGION.standing : REGION.lying).map((v) => TAPE.W * p.k * v);
  const x0 = Math.max(0, Math.round(p.cx - rw / 2));
  const y0 = Math.max(0, Math.round(p.cy - rh / 2));
  const x1 = Math.min(p.w, Math.round(p.cx + rw / 2));
  const y1 = Math.min(p.h, Math.round(p.cy + rh / 2));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** O tamanho das imagens do recorte: o do recorte, até 2600 px de largura (o limite do mockup). */
export function regionSize(reg: { w: number; h: number }) {
  const w = Math.min(2600, reg.w);
  return { w, h: Math.max(1, Math.round((w * reg.h) / reg.w)) };
}

/** Halton (base b) centrado em 0: o deslocamento de cada amostra parada. */
export function halton(i: number, b: number) {
  let f = 1;
  let v = 0;
  for (i++; i; i = Math.floor(i / b)) {
    f /= b;
    v += f * (i % b);
  }
  return v - 0.5;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};
const U = <T>(value: T) => ({ value });
export const lin = (c: readonly number[]) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);

/** O que muda de uma música para outra, já na placa: cores, etiquetas, serigrafia e o mapa de ambiente. */
export interface TapeLook {
  theme: TapeTheme;
  sides: { paper: { map: THREE.ExternalTexture; geo: THREE.BufferGeometry; rough: number } | null; print: THREE.ExternalTexture }[];
  env: THREE.WebGLRenderTarget;
  /** a luz do estúdio nas cores da capa (linear) */
  light: THREE.Color;
  light2: THREE.Color;
  dispose(): void;
}

type Targets = {
  g0: THREE.WebGLRenderTarget;
  g1: THREE.WebGLRenderTarget;
  back: THREE.WebGLRenderTarget;
  inside: THREE.WebGLRenderTarget;
  /** as peças de dentro que não giram, prontas (cor e profundidade, sem multiamostragem: já vêm resolvidas) */
  still: THREE.WebGLRenderTarget;
  front: THREE.WebGLRenderTarget;
  out: THREE.WebGLRenderTarget;
  b1: THREE.WebGLRenderTarget;
  b2: THREE.WebGLRenderTarget;
};

/** Cor sem transparência (o reflexo do plástico e o brilho): metade da memória, como no mockup. */
const RGB_ONLY = { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat } as const;
const target = (w: number, h: number, o: THREE.RenderTargetOptions = {}) =>
  new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...o });

type Reel = { g: THREE.Group; pack: THREE.Mesh; mat: THREE.MeshPhysicalMaterial; R: number };

export class TapeView {
  readonly scene = new THREE.Scene();
  readonly root = new THREE.Group();
  readonly cam = new THREE.PerspectiveCamera();
  /** o pedaço do canvas desenhado (px, y para baixo) */
  reg = { x: 0, y: 0, w: 1, h: 1 };
  /** quanto já andou cada carretel e os rolos (rad) e o andamento que o bolo de fita mostra (0 a 1) */
  turn = [0, 0];
  turnRoller = 0;
  progress = 0.3;
  /** quantas passadas o último quadro desenhou (para os testes e a conta de custo) */
  passes = 0;
  private place: TapePlace = { w: 1, h: 1, cx: 0.5, cy: 0.5, k: 1, standing: false };
  private eye = new THREE.Vector3().fromArray(EYE.lying);
  private rt: Targets | null = null;
  private sum: THREE.WebGLRenderTarget | null = null;
  private before: THREE.WebGLRenderTarget | null = null;
  private mix = 1;
  private look: TapeLook | null = null;
  private dirty = true;
  /** `rt.still` vale para a pose, o bolo de fita e o mapa de sombra de agora */
  private stillOk = false;
  /** uma câmera que não vê nada (fica longe de tudo): faz o mapa de sombra sem desenhar peça nenhuma */
  private readonly away = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1);
  private count = 0;
  private lastPose = "";
  private size = "";
  private readonly quad: THREE.Mesh;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.Camera();
  private readonly env = new THREE.Scene();
  private readonly sky: THREE.Mesh;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly sun: THREE.DirectionalLight;
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private standIns: ShadowStandIns | null = null;
  private readonly textures = new Set<THREE.Texture>();
  private readonly raw: WebGLTexture[] = [];
  /** A base vazia do plástico de trás de perfil (1 px transparente): ali as peças de trás entram com as de dentro. */
  private readonly none = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  private readonly reels: Reel[] = [];
  private readonly rollers: THREE.Mesh[] = [];
  private readonly foils: { a: THREE.Mesh; b: THREE.Mesh }[] = [];
  private readonly halves: THREE.Group[] = [];
  private readonly papers: THREE.Mesh[] = [];
  private readonly shades: THREE.Mesh[] = [];
  private strip!: THREE.Mesh;
  private readonly empty = new THREE.BufferGeometry();
  private packModel!: THREE.BufferGeometry;
  private packRadii!: Float32Array;
  private readonly tmp = { q: new THREE.Quaternion(), z: new THREE.Quaternion(), e: new THREE.Euler(), v: new THREE.Vector3(), n: new THREE.Vector3() };
  // preenchidos em makeMaterials()
  private studio!: ReturnType<typeof studioUniforms>;
  private view!: {
    uCentro: { value: THREE.Vector3 };
    uS: { value: number };
    uOlho: { value: THREE.Vector3 };
    uForca: { value: number };
    uReflexo: { value: number };
    uLado: { value: number };
    uZ: { value: THREE.Texture | null };
    uPerto: { value: THREE.Vector2 };
    uCorte: { value: THREE.Vector3 };
    uTom: { value: THREE.Color };
  };
  private shared!: {
    uTinta: { value: THREE.Color };
    uTom: { value: THREE.Color };
    uDens: { value: number };
    uDif: { value: number };
    uMM: { value: THREE.Vector2 };
    uPerto: { value: THREE.Vector2 };
    uSemente: { value: number };
    uBackdrop: { value: THREE.Vector3 };
  };
  private glass!: THREE.ShaderMaterial[];
  private compose!: THREE.ShaderMaterial[];
  private screen!: Record<"final" | "bright" | "blur" | "copy" | "sum" | "keep", THREE.ShaderMaterial>;
  private m!: Record<"reel" | "reelPearl" | "clip" | "foil" | "foilNear" | "roller" | "steel" | "copper" | "felt" | "strip" | "gold" | "screw" | "slot", THREE.MeshPhysicalMaterial> & {
    paper: THREE.MeshPhysicalMaterial[];
    ink: THREE.MeshPhysicalMaterial[];
    backOnly: THREE.MeshBasicMaterial;
    shadowOnly: THREE.MeshBasicMaterial;
  };
  private paperBack!: { value: THREE.Color }[];
  /** um mapa vazio: etiqueta e serigrafia sempre têm mapa, então trocar de estilo (a Fumê não tem etiqueta) não recompila */
  private readonly blank = new THREE.ExternalTexture(null);
  private part!: (o: THREE.MeshPhysicalMaterialParameters) => THREE.MeshPhysicalMaterial;
  private hook!: StudioHook;

  constructor(
    readonly r: THREE.WebGLRenderer,
    /** o relevo moldado de cada lado (R8, já na placa), lido pelo plástico */
    relief: [WebGLTexture, WebGLTexture],
  ) {
    r.autoClear = false;
    this.none.needsUpdate = true;
    this.textures.add(this.none);
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    this.raw.push(...relief);
    this.scene.add(this.root);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.cam.matrixAutoUpdate = true;
    this.makeMaterials(relief);
    // a sala do mapa de ambiente: o céu muda de cor com a capa, as caixas de luz são as do estúdio
    this.sky = new THREE.Mesh(this.geo(new THREE.SphereGeometry(900, 48, 24)), this.mat(new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true })));
    this.env.add(this.sky);
    for (const q of STUDIO_LIGHTS) {
      const e = lightAxes(q);
      const me = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(q.m[0] * 2, q.m[1] * 2)), this.mat(new THREE.MeshBasicMaterial({ color: new THREE.Color(...q.c).multiplyScalar(q.f * DIFFUSE), side: THREE.DoubleSide })));
      me.matrixAutoUpdate = false;
      me.matrix.makeBasis(e.u, e.v, e.n).setPosition(e.o);
      this.env.add(me);
    }
    // um painel frontal fraco: sem ele os metais de frente para a câmera ficam pretos
    const panel = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(420, 300)), this.mat(new THREE.MeshBasicMaterial({ color: 0x55565a, side: THREE.DoubleSide })));
    panel.position.set(60, 60, 620);
    this.env.add(panel);
    this.env.updateMatrixWorld(true);
    this.pmrem = new THREE.PMREMGenerator(r);
    const sun = (this.sun = new THREE.DirectionalLight(0xfff4e6, 3.3));
    sun.layers.enableAll();
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    shadowMapTarget(sun, this.r);
    sun.shadow.radius = 3.2;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.12;
    Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 10, far: 400 });
    sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(sun, sun.target);
  }

  private geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.add(g);
    return g;
  }

  private mat<T extends THREE.Material>(m: T): T {
    this.materials.add(m);
    return m;
  }

  private makeMaterials(relief: [WebGLTexture, WebGLTexture]) {
    this.studio = studioUniforms();
    const view = (this.view = {
      uCentro: U(new THREE.Vector3()),
      uS: U(1),
      uOlho: U(new THREE.Vector3(0, 0, 400)),
      uForca: U(0.4),
      uReflexo: U(0.44),
      uLado: U(0),
      uZ: U<THREE.Texture | null>(null),
      uPerto: U(new THREE.Vector2()),
      uCorte: U(new THREE.Vector3(0, 0, 1)),
      uTom: U(new THREE.Color()),
    });
    const sum = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor } as const;
    this.glass = relief.map((tex) => {
      const t = new THREE.ExternalTexture(tex);
      this.textures.add(t);
      return this.mat(
        new THREE.ShaderMaterial({
          vertexShader: GLASS_V,
          fragmentShader: GLASS_F,
          glslVersion: THREE.GLSL3,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          ...sum,
          uniforms: { ...this.studio, ...view, uRelevo: U(t) },
        }),
      );
    });
    this.shared = {
      uTinta: U(new THREE.Color()),
      uTom: U(new THREE.Color()),
      uDens: U(1),
      uDif: U(0.1),
      uMM: U(new THREE.Vector2()),
      uPerto: U(new THREE.Vector2()),
      uSemente: U(0),
      uBackdrop: U(new THREE.Vector3()),
    };
    const screen = (f: string, u: Record<string, THREE.IUniform>, o: THREE.ShaderMaterialParameters = {}) =>
      this.mat(new THREE.ShaderMaterial({ vertexShader: SCREEN_V, fragmentShader: f, uniforms: u, depthTest: false, depthWrite: false, glslVersion: THREE.GLSL3, blending: THREE.NoBlending, ...o }));
    this.compose = [0, 1].map(() => screen(COMPOSE_F, { tBase: U(null), tG: U(null), tS: U(null), tZ: U(null), tFrente: U(null), uAO: U(0), uFrente: U(0), ...this.shared }));
    this.screen = {
      final: screen(FINAL_F, { tC: U(null), tB: U(null), tAntes: U(null), uBackdrop: this.shared.uBackdrop, uBrilho: U(0.5), uMix: U(1) }),
      bright: screen(BRIGHT_F, { tC: U(null), uP: U(new THREE.Vector2()) }),
      blur: screen(BLUR_F, { tC: U(null), uP: U(new THREE.Vector2()) }),
      copy: screen(COPY_F, { tC: U(null), uR: U(new THREE.Vector4(0, 0, 1, 1)) }),
      // copia cor e profundidade pixel a pixel (a parte de dentro que não gira, guardada e de volta)
      keep: screen(KEEP_F, { tC: U(null), tZ: U(null) }, { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth }),
      // a média das amostras paradas: cada uma entra com 1/(n+1), na luz e na cobertura
      sum: screen(
        SUM_F,
        { tC: U(null) },
        {
          transparent: true,
          blending: THREE.CustomBlending,
          blendEquation: THREE.AddEquation,
          blendSrc: THREE.ConstantAlphaFactor,
          blendDst: THREE.OneMinusConstantAlphaFactor,
          blendSrcAlpha: THREE.ConstantAlphaFactor,
          blendDstAlpha: THREE.OneMinusConstantAlphaFactor,
          blendAlpha: 1,
        },
      ),
    };
    const hook: StudioHook = (this.hook = (s) => {
      Object.assign(s.uniforms, this.studio, { uCentro: view.uCentro, uS: view.uS });
      s.vertexShader = partVertex(s.vertexShader);
      s.fragmentShader = partFragment(s.fragmentShader);
    });
    const P = (this.part = (o) => {
      const q = this.mat(new THREE.MeshPhysicalMaterial({ envMapIntensity: 1, ...o }));
      q.onBeforeCompile = hook;
      return q;
    });
    const reel = { roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.12 };
    const paperBack = (this.paperBack = [U(new THREE.Color()), U(new THREE.Color())]);
    const paper = (i: number) => {
      const q = P({ roughness: 0.6, specularIntensity: 0.4, transparent: true, map: this.blank });
      q.onBeforeCompile = (s) => {
        hook(s);
        s.uniforms.uVerso = paperBack[i];
        s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying float vNz;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvNz = normal.z;");
        s.fragmentShader = s.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying float vNz; uniform vec3 uVerso;")
          .replace("#include <map_fragment>", "#include <map_fragment>\nif (vNz < .5) diffuseColor.rgb = uVerso * (vNz < -.5 ? .8 : .92);");
      };
      q.customProgramCacheKey = () => "tape-paper";
      return q;
    };
    const ink = () => {
      const q = P({ roughness: 0.42, specularIntensity: 0.35, transparent: true, depthWrite: false, map: this.blank });
      // a serigrafia sobe pré-multiplicada (as bordas filtram limpas) e volta ao normal aqui
      q.onBeforeCompile = (s) => {
        hook(s);
        s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb /= max(diffuseColor.a, .004);");
      };
      q.customProgramCacheKey = () => "tape-ink";
      return q;
    };
    this.m = {
      reel: P(reel),
      // o carretel perolado (Gravada em casa) é outro material, já compilado: trocar de estilo não recompila
      reelPearl: P({ ...reel, iridescence: 0.85, iridescenceIOR: 1.75, iridescenceThicknessMinimum: 260, iridescenceThicknessMaximum: 620 }),
      clip: P({ roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.15 }),
      // a folha é uma peça fechada (uma lâmina com espessura): o lado de dentro nunca aparece, e desenhá-lo custava
      // um terço da fita no celular
      foil: P({ roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.22 }),
      foilNear: P({ roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.22, side: THREE.DoubleSide, transparent: true, depthWrite: false }),
      roller: brushed(P({ roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.08 }), hook, { open: 0.1, rough: 0.18, fan: 1.6 }),
      steel: brushed(P({ color: 0xc4c8ce, metalness: 1, roughness: 0.3 }), hook, { open: 0.1, rough: 0.2, lines: 1, fan: 0.55 }),
      copper: P({ color: 0xd9895a, metalness: 1, roughness: 0.28 }),
      felt: P({ roughness: 0.95, sheen: 0.6, sheenRoughness: 0.6 }),
      strip: P({ roughness: 0.4, specularIntensity: 0.45, side: THREE.DoubleSide }),
      gold: P({ metalness: 1, roughness: 0.2 }),
      screw: brushed(P({ metalness: 1, roughness: 0.25, transparent: true }), hook, { open: 0.09, rough: 0.16 }),
      slot: P({ color: 0x1b1a19, metalness: 0.8, roughness: 0.5, transparent: true }),
      paper: [paper(0), paper(1)],
      ink: [ink(), ink()],
      backOnly: this.mat(new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide })),
      shadowOnly: this.mat(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })),
    };
  }

  /** Só as peças, na CPU e sem placa: monta e joga fora (a abertura acha a geometria guardada). */
  static async prepareShapes(pause: () => Promise<void>): Promise<void> {
    const none = null as unknown as WebGLTexture;
    const v = new TapeView(cpuOnlyRenderer(), [none, none]);
    for (const _ of v.assemble()) await pause();
  }

  /**
   * Monta a fita aos pedaços: `pause` entre um e outro (a seda, no mesmo worker, não fica sem quadro). Depois
   * veste a primeira música e compila os shaders (em paralelo, quando a placa deixa).
   */
  async build(first: TapeLook, pause: () => Promise<void>, alive: () => boolean): Promise<void> {
    for (const _ of this.assemble()) {
      await pause();
      if (!alive()) return;
    }
    const turns = new THREE.DataTexture(turnsData(), TURNS_SIZE, 1);
    turns.wrapS = turns.wrapT = THREE.RepeatWrapping;
    turns.magFilter = THREE.LinearFilter;
    turns.minFilter = THREE.LinearMipmapLinearFilter;
    turns.generateMipmaps = true;
    turns.needsUpdate = true;
    this.textures.add(turns);
    for (const r of this.reels) brushed(r.mat, this.hook, { turns, open: 0.085, rough: 0.2 });
    this.r.initTexture(turns);
    this.dress(first);
    await pause();
    if (!alive()) return;
    // o carretel perolado e a peça que só escreve profundidade (de perfil) também ficam compilados
    const extra = [this.m.reelPearl, this.m.backOnly].map((mt) => {
      const x = new THREE.Mesh(this.reels[0].pack.geometry, mt);
      x.visible = false;
      this.root.add(x);
      return x;
    });
    // os materiais de sombra (que o three.js só cria no primeiro desenho) também ficam compilados em segundo plano
    const stand = (this.standIns = shadowStandIns(this.scene));
    if (stand.meshes.length) this.root.add(...stand.meshes);
    const probe = target(4, 4);
    const cam = new THREE.PerspectiveCamera();
    cam.layers.enableAll();
    const compile = (scene: THREE.Scene) => compileInTurns(this.r, scene, cam, probe, alive);
    try {
      await compile(this.scene);
      for (const m of [...this.compose, ...Object.values(this.screen)]) {
        if (!alive()) break;
        this.quad.material = m;
        await compile(this.quadScene);
      }
      // o mapa de sombra também nasce aqui, e não no primeiro quadro (ver warmShadows)
      if (alive()) await warmShadows(this.r, this.scene, probe);
    } finally {
      probe.dispose();
      for (const x of extra) this.root.remove(x);
      if (stand.meshes.length) this.root.remove(...stand.meshes);
    }
  }

  /** As peças, em pedaços (cada `yield` é uma pausa). */
  private *assemble(): Generator<void> {
    const R = this.root;
    const node = (g: THREE.BufferGeometry, mat: THREE.Material, layer: number, shadow = true, parent: THREE.Object3D = R) => {
      const q = new THREE.Mesh(this.geo(g), mat);
      q.layers.set(layer);
      q.castShadow = shadow;
      q.receiveShadow = shadow;
      q.frustumCulled = false;
      parent.add(q);
      return q;
    };
    const body = G.shellHalf();
    const pane = G.windowPane();
    yield;
    const screw = G.screw();
    const slot = G.screwSlot();
    const base = G.printPlane();
    const trap = G.trapPlane();
    for (const i of [0, 1]) {
      const g = new THREE.Group();
      if (i) g.rotation.y = Math.PI;
      R.add(g);
      this.halves.push(g);
      node(body, this.glass[i], GLASS[i], false, g);
      node(pane, this.glass[i], GLASS[i], false, g);
      [...TAPE.SCREWS, TAPE.SCREW_C].forEach(([x, y], k) => {
        const z = k === 4 ? 5.15 : 3.55;
        const a = 0.4 + k * 1.9 + i;
        for (const [geo, mt] of [
          [screw, this.m.screw],
          [slot, this.m.slot],
        ] as const) {
          const q = node(geo, mt, OUTSIDE[i], false, g);
          q.position.set(x, y, z);
          q.rotation.z = a;
        }
      });
      node(base, this.m.ink[i], OUTSIDE[i], false, g).renderOrder = 3;
      node(trap, this.m.ink[i], OUTSIDE[i], false, g).renderOrder = 3;
    }
    yield;
    // duas folhas, uma em cada metade, como nas fitas de verdade; a que está na frente dos rolos some quando se olha de frente
    const foil = G.slipSheet();
    for (const i of [0, 1]) {
      const a = node(foil, this.m.foil, INSIDE);
      const b = node(foil, this.m.foilNear, INSIDE, false);
      a.scale.z = b.scale.z = i ? -1 : 1;
      this.foils.push({ a, b });
    }
    const reel = G.reel();
    const clip = G.clip();
    this.packModel = this.geo(G.pack(20));
    const pos = this.packModel.attributes.position;
    this.packRadii = Float32Array.from({ length: pos.count }, (_, i) => Math.hypot(pos.getX(i), pos.getY(i)));
    yield;
    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(s * TAPE.HUB_X, TAPE.HUB_Y, 0);
      R.add(g);
      node(reel, this.m.reel, TURNING, true, g);
      node(G.metalRing(), this.m.gold, TURNING, true, g);
      node(clip, this.m.clip, TURNING, true, g);
      const mat = this.part({ roughness: 0.42, metalness: 0.1, ior: 2.05 });
      mat.userData.color2 = new THREE.Color();
      const pack = node(this.packModel.clone(), mat, TURNING, true, g);
      this.reels.push({ g, pack, mat, R: 0 });
    }
    yield;
    const roller = G.roller();
    for (const s of [-1, 1]) {
      const q = node(roller, this.m.roller, TURNING);
      q.position.set(s * TAPE.ROLLER.x, TAPE.ROLLER.y, 0);
      // o eixo atravessa o rolo (mesma medida do furo): vai junto com ele, para a borda se decidir amostra a amostra
      node(G.pin(0.62, -2.4, 2.75), this.m.steel, TURNING).position.copy(q.position);
      this.rollers.push(q);
    }
    for (const s of [-1, 1]) {
      node(G.pin(0.62, -3, 3.2), this.m.steel, INSIDE).position.set(s * 9.6, -27.0, 0);
      node(G.pin(0.75, -3, 3.4), this.m.roller, INSIDE).position.set(s * 18.7, -26.4, 0);
    }
    node(G.shield(), this.m.steel, INSIDE);
    node(G.spring(), this.m.copper, INSIDE);
    node(G.felt(), this.m.felt, INSIDE);
    // a fita que corre encosta no bolo e nos rolos: vai com as peças que giram (custa pouco, e a borda sai igual)
    this.strip = node(new THREE.BufferGeometry(), this.m.strip, TURNING);
    // a etiqueta e as paredes fazem sombra nas peças de dentro
    for (const i of [0, 1]) {
      for (const [list, mt, layer, cast] of [
        [this.shades, this.m.shadowOnly, INSIDE, true],
        [this.papers, this.m.paper[i], OUTSIDE[i], false],
      ] as const) {
        const q = new THREE.Mesh(this.empty, mt);
        q.layers.set(layer);
        q.castShadow = q.receiveShadow = cast;
        q.frustumCulled = false;
        this.halves[i].add(q);
        list.push(q);
      }
    }
  }

  /** As cores do mapa de ambiente para as luzes da capa: o céu da sala, num mapa pronto (PMREM). */
  environment(light: THREE.Color, light2: THREE.Color): THREE.WebGLRenderTarget {
    const g = this.sky.geometry;
    const p = g.attributes.position;
    const c = new Float32Array(p.count * 3);
    const v = new THREE.Vector3();
    const sm = (x: number, y: number, z: number) => smooth((z - x) / (y - x));
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).normalize();
      const h = 0.035 + 0.17 * sm(-0.5, 1, v.y) + 0.05 * sm(0, 1, v.z);
      const x = 0.24 * sm(-0.2, 0.9, -v.x + v.y * 0.3);
      const y = 0.2 * sm(0, 1, v.x - v.y * 0.2);
      c.set([h + light.r * x + light2.r * y, h + light.g * x + light2.g * y, h + light.b * x + light2.b * y], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    return this.pmrem.fromScene(this.env, 0, 1, 2000);
  }

  /** Veste a música (as cores, a etiqueta, a serigrafia e o ambiente já prontos em `look`). */
  dress(look: TapeLook) {
    this.look = look;
    const t = look.theme;
    const m = this.m;
    const w = (mat: THREE.MeshPhysicalMaterial, c: readonly number[]) => mat.color.copy(lin(c));
    for (const r of this.reels) {
      w(r.mat, t.tape);
      r.mat.metalness = t.tapeMetal;
      r.mat.emissive.copy(lin(t.tape));
      r.mat.emissiveIntensity = t.fluor ?? 0;
      (r.mat.userData.color2 as THREE.Color).copy(lin(t.tape2));
    }
    const reel = t.pearl ? m.reelPearl : m.reel;
    w(reel, t.reel);
    reel.roughness = t.reelRough;
    if (t.pearl) reel.iridescence = t.pearl;
    for (const r of this.reels) for (const c of r.g.children) if ((c as THREE.Mesh).material === m.reel || (c as THREE.Mesh).material === m.reelPearl) (c as THREE.Mesh).material = reel;
    w(m.clip, t.reel.map((x) => x * 0.93));
    w(m.foil, t.foil);
    w(m.foilNear, t.foil);
    w(m.roller, t.roller);
    w(m.felt, t.felt);
    w(m.screw, t.metal);
    w(m.gold, t.metal);
    w(
      m.strip,
      t.tape.map((x, i) => (x * 0.6 + t.tape2[i] * 0.4) * 0.9),
    );
    m.strip.metalness = t.tapeMetal;
    m.strip.emissive.copy(lin(t.tape));
    m.strip.emissiveIntensity = (t.fluor ?? 0) * 0.7;
    this.view.uReflexo.value = t.model === "smoke" ? 0.2 : 0.4;
    const body = lin(t.body);
    this.shared.uTinta.value.copy(body);
    this.shared.uDens.value = t.density;
    this.shared.uDif.value = t.diffuse;
    this.shared.uTom.value.copy(body);
    this.view.uTom.value.copy(body);
    look.sides.forEach((s, i) => {
      const paper = this.papers[i];
      const shade = this.shades[i];
      paper.visible = shade.visible = !!s.paper;
      paper.geometry = shade.geometry = s.paper?.geo ?? this.empty;
      m.paper[i].map = s.paper?.map ?? this.blank;
      if (s.paper) m.paper[i].roughness = s.paper.rough;
      this.paperBack[i].value.copy(lin(t.paper));
      m.ink[i].map = s.print;
      m.ink[i].metalness = t.model === "smoke" ? 0.35 : 0;
    });
    this.scene.environment = look.env.texture;
    this.studio.uLuz.value.copy(look.light);
    this.studio.uLuz2.value.copy(look.light2);
    this.dirty = true;
  }

  /** Quanto de fita há em cada carretel: o total é o mesmo, então um cresce como o outro diminui. */
  wind(p: number) {
    const q = 0.035 + 0.93 * clamp01(p);
    const r2 = TAPE.HUB_R ** 2;
    const A = TAPE.PACK_MAX ** 2 - r2;
    const R = [Math.sqrt(r2 + A * (1 - q)), Math.sqrt(r2 + A * q)];
    if (this.reels[0].R && Math.abs(R[0] - this.reels[0].R) < 0.01) return;
    const b = this.packModel.attributes.position;
    this.reels.forEach((o, i) => {
      o.R = R[i];
      (o.mat.userData.uR as { value: number }).value = R[i];
      const a = o.pack.geometry.attributes.position as THREE.BufferAttribute;
      for (let j = 0; j < a.count; j++) {
        const r = this.packRadii[j];
        const n = r > 15 ? (r + R[i] - 20) / r : 1;
        a.setXY(j, b.getX(j) * n, b.getY(j) * n);
      }
      a.needsUpdate = true;
    });
    // a parte guardada não muda: o bolo e a fita são das peças que giram (redesenhadas a cada quadro), e a
    // sombra deles nas outras peças só muda quando o mapa de sombra se refaz, que já refaz a parte guardada
    this.geometries.delete(this.strip.geometry);
    this.strip.geometry.dispose();
    this.strip.geometry = this.geo(G.tapeStrip(G.tapePath(R[0], R[1])));
  }

  /** O raio de cada bolo de fita (mm). */
  get packRadius(): [number, number] {
    return [this.reels[0].R, this.reels[1].R];
  }

  /** Anda os carretéis e os rolos: `vel` = quantas vezes a velocidade da fita (negativo: volta). */
  step(dt: number, vel: number) {
    if (!this.reels[0].R) this.wind(this.progress);
    if (!vel) return;
    this.turn[0] += (vel * TAPE.SPEED * dt) / this.reels[0].R;
    this.turn[1] += (vel * TAPE.SPEED * dt) / this.reels[1].R;
    this.turnRoller += (vel * TAPE.SPEED * dt) / TAPE.ROLLER.r;
  }

  /** O lugar no canvas (px) e o tamanho das imagens. */
  resize(place: TapePlace) {
    this.place = place;
    this.eye.fromArray(place.standing ? EYE.standing : EYE.lying);
    const reg = (this.reg = tapeRegion(place));
    const R = regionSize(reg);
    const key = [R.w, R.h].join();
    if (key !== this.size) {
      this.size = key;
      this.dropTargets();
      const glass = (e: number) => {
        const t = target(Math.round(R.w * e), Math.round(R.h * e), { count: 2, samples: 4 });
        Object.assign(t.textures[1], RGB_ONLY);
        return t;
      };
      this.rt = {
        g0: glass(0.7),
        g1: glass(1),
        back: target(Math.round(R.w * 0.8), Math.round(R.h * 0.8), { samples: 4, depthBuffer: true }),
        inside: target(R.w, R.h, { samples: 4, depthBuffer: true, depthTexture: new THREE.DepthTexture(R.w, R.h, THREE.UnsignedIntType) }),
        still: target(R.w, R.h, { depthBuffer: true, depthTexture: new THREE.DepthTexture(R.w, R.h, THREE.UnsignedIntType) }),
        front: target(R.w, R.h, { samples: 4, depthBuffer: true }),
        out: target(R.w, R.h),
        b1: target(R.w >> 2, R.h >> 2, RGB_ONLY),
        b2: target(R.w >> 2, R.h >> 2, RGB_ONLY),
      };
    }
    this.r.setSize(place.w, place.h, false);
    const D = this.eye.z;
    this.shared.uMM.value.set(place.k / reg.w, place.k / reg.h);
    this.shared.uPerto.value.set(D * 0.6, D * 1.5);
    this.mix = 1;
    this.dirty = true;
  }

  /** Quanto as imagens guardadas ocupam na placa (bytes, sem os mipmaps das texturas de música). */
  memory(): number {
    const rt = this.rt;
    if (!rt) return 0;
    let n = 0;
    for (const t of Object.values(rt)) {
      const px = t.width * t.height;
      const s = Math.max(1, t.samples);
      for (const x of t.textures) n += px * (x.type === THREE.UnsignedInt101111Type ? 4 : 8) * (s > 1 ? s + 1 : 1);
      if (t.depthBuffer) n += px * 4 * s + (t.depthTexture ? px * 4 : 0);
    }
    for (const t of [this.sum, this.before]) if (t) n += t.width * t.height * 8;
    return n;
  }

  /** A câmera olhando o pedaço (x, y, w, h) do canvas (px, y para baixo), com o deslocamento de uma amostra. */
  private frame(x: number, y: number, w: number, h: number) {
    const { cx, cy, k } = this.place;
    const [ex, ey, D] = this.eye.toArray();
    const n = D * 0.6;
    const f = D * 1.5;
    const s = n / D;
    const X = (px: number) => ((px - cx) / k - ex) * s;
    const Y = (py: number) => ((cy - py) / k - ey) * s;
    const cam = this.cam;
    cam.position.copy(this.eye);
    cam.quaternion.identity();
    cam.near = n;
    cam.far = f;
    cam.projectionMatrix.makePerspective(X(x), X(x + w), Y(y), Y(y + h), n, f);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
  }

  private pass(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    mat.uniformsNeedUpdate = true;
    this.r.setRenderTarget(to);
    this.r.render(this.quadScene, this.quadCam);
    this.passes++;
  }

  /** Desenha uma camada; `INSIDE` leva junto as peças que giram, menos com `still` (só as paradas). */
  private layer(n: number, to: THREE.WebGLRenderTarget, still = false) {
    this.cam.layers.set(n);
    if (n === INSIDE && !still) this.cam.layers.enable(TURNING);
    this.r.setRenderTarget(to);
    this.r.render(this.scene, this.cam);
    this.passes++;
  }

  /** Guarda a imagem de agora: com movimento reduzido, a música nova esmaece por cima dela. */
  snapshot() {
    const rt = this.rt;
    if (!rt) return;
    const img = this.sum ?? rt.out;
    this.before ??= target(img.width, img.height);
    this.screen.copy.uniforms.tC.value = img.texture;
    this.pass(this.screen.copy, this.before);
    this.mix = 0;
  }

  /** Quanto a música nova já apareceu (0 a 1) depois de `snapshot`. */
  setMix(v: number) {
    this.mix = v;
    if (v >= 1 && this.before) {
      this.before.dispose();
      this.before = null;
    }
  }

  /**
   * Desenha um quadro. `sample` >= 0: uma amostra da fita parada (a câmera e o sol andam um pouco e o quadro
   * entra na média); -1: o quadro de quem se mexe ou toca.
   */
  render(pose: TapePose, sample = -1) {
    const { r, root, cam } = this;
    const rt = this.rt;
    if (!rt || !this.look) return;
    this.passes = 0;
    const standing = this.place.standing;
    const rz = standing ? Math.PI / 2 : 0;
    this.wind(this.progress);
    // primeiro a inclinação, depois a posição (deitada ou em pé)
    const T = this.tmp;
    root.quaternion.setFromEuler(T.e.set(pose.rx, pose.ry, 0, "XYZ")).multiply(T.z.setFromAxisAngle(T.v.set(0, 0, 1), rz));
    this.reels.forEach((o, i) => {
      o.g.rotation.z = this.turn[i] + i * 0.6;
    });
    for (const q of this.rollers) q.rotation.z = this.turnRoller;
    root.updateMatrixWorld(true);
    const toEye = T.n.copy(this.eye).normalize();
    const facing = T.v.set(0, 0, 1).transformDirection(root.matrixWorld).dot(toEye);
    const front = facing >= 0 ? 0 : 1;
    const back = 1 - front;
    const ahead = Math.abs(facing);
    const op = 1 - clamp01((ahead - 0.1) / 0.3);
    this.m.foilNear.opacity = op * op * (3 - 2 * op);
    this.foils.forEach((q, i) => {
      q.a.visible = i === front || op === 1;
      q.b.visible = !q.a.visible && op > 0;
    });
    // o plano que separa o que está na frente do que está atrás: de frente é o meio da fita; de perfil fica de pé, virado para o olho
    const w = smooth((0.5 - ahead) / 0.3);
    const inv = T.q.copy(root.quaternion).invert();
    const cut = this.view.uCorte.value.copy(toEye).applyQuaternion(inv);
    cut.x *= w;
    cut.y *= w;
    cut.normalize().applyQuaternion(root.quaternion);
    // de perfil, parafusos e etiqueta do outro lado ficam ao lado, não atrás
    const profile = ahead < 0.13;
    this.view.uOlho.value.copy(this.eye);
    const A = Math.max(0, sample);
    const jx = sample < 0 ? 0 : halton(A, 2);
    const jy = sample < 0 ? 0 : halton(A, 3);
    const lx = sample < 0 ? 0 : halton(A, 5) * 46;
    const ly = sample < 0 ? 0 : halton(A, 7) * 46;
    this.shared.uSemente.value = A * 0.618;
    this.sun.position.set(lx - 70, ly + 95, 190);
    this.sun.target.position.set(0, 0, 0);
    this.sun.target.updateMatrixWorld();
    const key = [pose.rx, pose.ry].map((v) => v.toFixed(4)).join();
    const moved = key !== this.lastPose || this.dirty || sample >= 0;
    this.lastPose = key;
    this.dirty = sample >= 0;
    this.count++;
    r.setClearColor(0, 0);
    // 1. só o recorte da fita
    const g = this.reg;
    const R = regionSize(g);
    this.frame(g.x + (jx * 1.1 * g.w) / R.w, g.y + (jy * 1.1 * g.h) / R.h, g.w, g.h);
    const glass = (i: number, to: THREE.WebGLRenderTarget, side: number) => {
      this.view.uLado.value = w ? side : 0;
      for (const q of this.glass) q.uniformsNeedUpdate = true;
      r.setRenderTarget(to);
      r.clear();
      cam.layers.set(GLASS[i]);
      if (w) cam.layers.enable(GLASS[1 - i]);
      r.render(this.scene, cam);
      this.passes++;
    };
    if (moved) {
      glass(back, rt.g0, -1);
      // as peças de fora de trás, vistas pelo plástico (de perfil elas entram depois, ao lado das de dentro)
      if (!profile) {
        r.setRenderTarget(rt.back);
        r.clear();
        this.layer(OUTSIDE[back], rt.back);
      }
    }
    const use = (mat: THREE.ShaderMaterial, base: THREE.Texture, gg: THREE.WebGLRenderTarget, z: THREE.Texture | null, front: THREE.Texture | null) => {
      mat.uniforms.tBase.value = base;
      mat.uniforms.tG.value = gg.textures[0];
      mat.uniforms.tS.value = gg.textures[1];
      mat.uniforms.tZ.value = z;
      mat.uniforms.uAO.value = z ? 1 : 0;
      mat.uniforms.tFrente.value = front;
      mat.uniforms.uFrente.value = front ? 1 : 0;
    };
    // de perfil o alvo de trás não é desenhado e guarda a imagem de uma pose antiga (limpar um alvo com
    // multiamostragem só chega à textura junto com um desenho): a base fica vazia
    use(this.compose[0], profile ? this.none : rt.back.texture, rt.g0, null, null);
    const shade = moved ? sample >= 0 || this.count % 2 === 0 : this.count % 4 === 0;
    r.setRenderTarget(rt.inside);
    r.clear();
    if (moved || profile) {
      this.stillOk = false;
      this.pass(this.compose[0], rt.inside);
      r.shadowMap.needsUpdate = shade;
      this.layer(INSIDE, rt.inside);
      if (profile) this.layer(OUTSIDE[back], rt.inside);
    } else {
      // tocando com a fita parada no lugar, só os carretéis e os rolos giram: o resto de dentro (a lâmina, o feltro, os
      // pinos) vem pronto de `rt.still`. Ele se refaz junto com o mapa de sombra (a sombra das peças que giram cai
      // nele), então cada quadro sai igual ao de antes; a lâmina sozinha custava ~15 ms por quadro no celular.
      const K = this.screen.keep;
      r.shadowMap.needsUpdate = false;
      if (shade || !this.stillOk) {
        if (shade) {
          // o mapa de sombra com todas as peças de dentro (as que giram também), sem desenhar nenhuma
          r.shadowMap.needsUpdate = true;
          this.away.layers.set(INSIDE);
          this.away.layers.enable(TURNING);
          this.away.position.set(0, 0, 1e6);
          const culled: THREE.Object3D[] = [];
          this.scene.traverse((o) => {
            if ((o as THREE.Mesh).isMesh && !o.frustumCulled) {
              o.frustumCulled = true;
              culled.push(o);
            }
          });
          r.render(this.scene, this.away);
          for (const o of culled) o.frustumCulled = false;
          r.setRenderTarget(rt.inside);
        }
        this.pass(this.compose[0], rt.inside);
        this.layer(INSIDE, rt.inside, true);
        K.uniforms.tC.value = rt.inside.texture;
        K.uniforms.tZ.value = rt.inside.depthTexture;
        r.setRenderTarget(rt.still);
        r.clear();
        this.pass(K, rt.still);
        this.stillOk = true;
      } else {
        K.uniforms.tC.value = rt.still.texture;
        K.uniforms.tZ.value = rt.still.depthTexture;
        this.pass(K, rt.inside);
      }
      this.layer(TURNING, rt.inside);
    }
    this.view.uZ.value = rt.inside.depthTexture;
    this.view.uPerto.value.set(cam.near, cam.far);
    if (moved || (w && this.count % 15 === 0)) glass(front, rt.g1, 1);
    // a frente pronta: refeita só quando a fita se mexe (de perfil, a cada quadro: as peças de dentro tampam a de trás)
    if (moved || profile) {
      r.setRenderTarget(rt.front);
      r.clear();
      if (profile) {
        this.m.shadowOnly.visible = false;
        this.scene.overrideMaterial = this.m.backOnly;
        this.layer(INSIDE, rt.front);
        this.scene.overrideMaterial = null;
        this.m.shadowOnly.visible = true;
        const fade = [this.m.screw, this.m.slot, this.m.paper[back], this.m.ink[back]];
        const k = 1 - smooth((ahead - 0.03) / 0.1);
        for (const q of fade) q.opacity = k;
        if (k > 0) this.layer(OUTSIDE[back], rt.front);
        for (const q of fade) q.opacity = 1;
      }
      this.layer(OUTSIDE[front], rt.front);
    }
    use(this.compose[1], rt.inside.texture, rt.g1, rt.inside.depthTexture, rt.front.texture);
    this.pass(this.compose[1], rt.out);
    // 2. brilho e saída
    const S = this.screen;
    S.bright.uniforms.tC.value = rt.out.texture;
    (S.bright.uniforms.uP.value as THREE.Vector2).set(4 / R.w, 4 / R.h);
    this.pass(S.bright, rt.b1);
    S.blur.uniforms.tC.value = rt.b1.texture;
    (S.blur.uniforms.uP.value as THREE.Vector2).set(4 / R.w, 0);
    this.pass(S.blur, rt.b2);
    S.blur.uniforms.tC.value = rt.b2.texture;
    (S.blur.uniforms.uP.value as THREE.Vector2).set(0, 4 / R.h);
    this.pass(S.blur, rt.b1);
    let img = rt.out;
    if (sample >= 0) {
      this.sum ??= target(R.w, R.h);
      S.sum.uniforms.tC.value = rt.out.texture;
      S.sum.blendAlpha = 1 / (sample + 1);
      this.pass(S.sum, this.sum);
      img = this.sum;
    } else if (this.sum) {
      this.sum.dispose();
      this.sum = null;
    }
    const F = S.final.uniforms;
    F.tC.value = img.texture;
    F.tB.value = rt.b1.texture;
    F.uMix.value = this.before ? smooth(this.mix) : 1;
    F.tAntes.value = this.before?.texture ?? null;
    r.setRenderTarget(null);
    r.setViewport(0, 0, this.place.w, this.place.h);
    r.clear();
    // o quadro só no recorte (o resto do canvas fica transparente)
    r.setViewport(g.x, this.place.h - g.y - g.h, g.w, g.h);
    this.pass(S.final, null);
    r.setViewport(0, 0, this.place.w, this.place.h);
  }

  /** A seda estimada atrás da fita (luz linear). */
  setBackdrop(c: RGB) {
    this.shared.uBackdrop.value.set(c[0], c[1], c[2]);
  }

  private dropTargets() {
    if (this.rt) for (const t of Object.values(this.rt)) {
      t.depthTexture?.dispose();
      t.dispose();
    }
    this.rt = null;
    this.sum?.dispose();
    this.sum = null;
    this.before?.dispose();
    this.before = null;
    this.mix = 1;
  }

  /** Solta tudo o que está na placa (malhas, materiais, texturas, imagens, sombra e o relevo). As músicas saem por quem as fez. */
  dispose() {
    this.dropTargets();
    for (const r of this.reels) this.geometries.add(r.pack.geometry);
    this.geometries.add(this.strip.geometry);
    for (const g of this.geometries) g.dispose();
    this.quad.geometry.dispose();
    this.empty.dispose();
    for (const m of this.materials) {
      // as texturas das músicas (etiqueta e serigrafia) não são da fita: não passam por disposeMaterial
      if (m instanceof THREE.MeshPhysicalMaterial) m.map = null;
      disposeMaterial(m);
    }
    this.standIns?.dispose();
    this.standIns = null;
    for (const t of this.textures) t.dispose();
    this.sun.shadow.dispose();
    this.pmrem.dispose();
    const gl = this.r.getContext();
    for (const t of this.raw) gl.deleteTexture(t);
    this.raw.length = 0;
    this.geometries.clear();
    this.materials.clear();
    this.textures.clear();
    this.scene.environment = null;
    this.scene.clear();
    this.look = null;
  }
}
