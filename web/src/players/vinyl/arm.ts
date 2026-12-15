// O braço em S, a base e a lâmpada do toca-discos, a mesma cena do mockup aprovado (braco.js), em mm, com o centro
// do disco em (0, 0, 0) e z para cima. O three.js desenha o braço numa imagem só do pedaço do canvas onde ele
// pode estar, e ela só se refaz quando o braço anda (mais que um quarto de pixel na ponta), sobe, a lâmpada muda
// de brilho ou a cor muda; tocando, isso é uma vez a cada fração de segundo. Cada quadro só lê a imagem.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { disposeMaterial } from "../three/studio";
import { compileInTurns, type ShadowStandIns, shadowMapTarget, shadowStandIns, warmShadows } from "../three/warm";
import type { RGB } from "../palette";
import { grainCanvas, scaleCanvas } from "./vinylArt";

const PI = Math.PI;
const EFFECTIVE = 230;
const DIST = 215;
const ANG = (28 * PI) / 180;
const HEAD = -0.384;
type Pt = [number, number];

/** O eixo do braço: braço de 230 mm, a 215 mm do centro, como nos toca-discos de tração direta clássicos. */
export const PIVOT: Pt = [DIST * Math.cos(ANG), DIST * Math.sin(ANG)];
/** A lâmpada que ilumina os pontinhos do prato. */
export const LAMP: Pt = [156.4, -92.4];

/** Onde a agulha encosta: entra pela borda (145 mm) e anda para o centro (62 mm) conforme a música toca. */
export function needleAt(p: number): Pt {
  const r = 145 - 83 * Math.min(1, Math.max(0, p));
  const a = ANG - Math.acos((DIST ** 2 + r ** 2 - EFFECTIVE ** 2) / (2 * DIST * r));
  return [r * Math.cos(a), r * Math.sin(a)];
}

/** O ângulo do braço para a agulha em `needle`. */
export const armAngle = (needle: Pt) => Math.atan2(needle[1] - PIVOT[1], needle[0] - PIVOT[0]);

/** A pose: agulha, quanto o braço subiu (0 a 1) e o brilho da lâmpada (0 a 1). */
export interface ArmPose {
  needle: Pt;
  lift: number;
  glow: number;
}

export class Arm {
  readonly scene = new THREE.Scene();
  /** a imagem do braço (luz pré-multiplicada, alfa = quanto cobre) */
  target: THREE.WebGLRenderTarget | null = null;
  /** onde a imagem cai no canvas: x e y do canto (0 a 1) e quantas vezes o canvas cabe nela */
  where: [number, number, number, number] = [0, 0, 1, 1];
  /** a pose da imagem que está pronta (a sombra no disco usa a mesma) */
  shown: ArmPose = { needle: needleAt(0), lift: 0, glow: 0 };
  private readonly swing = new THREE.Group();
  private readonly base = new THREE.Group();
  private readonly lifter = new THREE.Group();
  private readonly bar = new THREE.Group();
  private readonly lever = new THREE.Group();
  private readonly ember = new THREE.MeshBasicMaterial({ color: 0x000000 });
  private color!: THREE.MeshPhysicalMaterial;
  private sun: THREE.DirectionalLight | null = null;
  private envTex: THREE.Texture | null = null;
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>([this.ember]);
  private standIns: ShadowStandIns | null = null;
  private readonly textures = new Set<THREE.Texture>();
  private crop = new THREE.Matrix4();
  private size = "";
  private pose: ArmPose = { needle: needleAt(0), lift: 0, glow: 0 };
  private dirty = true;
  private shadowAt: [number, number] = [9, 9];
  /** quanto o braço gira até a ponta andar um quarto de pixel */
  private step = 1e-3;

  constructor(private readonly r: THREE.WebGLRenderer) {
    this.swing.position.set(PIVOT[0], PIVOT[1], 0);
    this.base.position.copy(this.swing.position);
    this.swing.add(this.lifter);
    this.scene.add(this.swing, this.base);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
  }

  /** Monta a cena aos pedaços (`pause` entre um e outro: a seda, no mesmo worker, não fica sem quadro) e compila. */
  async build(pause: () => Promise<void>, alive: () => boolean = () => true): Promise<this> {
    this.assemble();
    await pause();
    if (!alive()) return this;
    this.lights();
    await pause();
    for (const t of this.textures) {
      if (!alive()) return this;
      this.r.initTexture(t);
      await pause();
    }
    if (!alive()) return this;
    const probe = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    const cam = new THREE.PerspectiveCamera();
    // os materiais de sombra (que o three.js só cria no primeiro desenho) também ficam compilados em segundo plano
    const stand = (this.standIns = shadowStandIns(this.scene));
    if (stand.meshes.length) this.scene.add(...stand.meshes);
    try {
      await compileInTurns(this.r, this.scene, cam, probe, alive);
      // o mapa de sombra também nasce aqui, e não no primeiro quadro (ver warmShadows)
      if (alive()) await warmShadows(this.r, this.scene, probe);
    } finally {
      probe.dispose();
      if (stand.meshes.length) this.scene.remove(...stand.meshes);
    }
    return this;
  }

  private assemble() {
    const { swing, base, lifter, bar, lever, scene } = this;
    const keep = <T extends THREE.BufferGeometry>(g: T) => (this.geometries.add(g), g);
    // o brilho é limitado antes de juntar as amostras, senão a borda do cromo serrilha
    const cap = (x: { fragmentShader: string }) => {
      x.fragmentShader = x.fragmentShader.replace("#include <dithering_fragment>", "gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(1.15));");
    };
    const M = (o: THREE.MeshPhysicalMaterialParameters) => {
      const m = new THREE.MeshPhysicalMaterial({ envMapIntensity: 1, ...o });
      m.onBeforeCompile = cap;
      this.materials.add(m);
      return m;
    };
    const tex = <T extends THREE.Texture>(t: T) => (this.textures.add(t), t);
    const grain = tex(new THREE.CanvasTexture(grainCanvas()));
    grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
    grain.repeat.set(1.5, 1.5);
    grain.anisotropy = 8;
    const chrome = M({ color: 0xe9e7e3, metalness: 1, roughness: 0.13 });
    const steel = M({ color: 0xc9c6bf, metalness: 1, roughness: 0.3 });
    const brushed = M({ color: 0xb4b1aa, metalness: 1, roughness: 0.44, roughnessMap: grain, bumpMap: grain, bumpScale: 0.5 });
    const black = M({ color: 0x101012, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.25 });
    const anod = M({ color: 0x17171a, metalness: 0.55, roughness: 0.46, roughnessMap: grain });
    const gold = M({ color: 0xd2ab62, metalness: 1, roughness: 0.25 });
    const color = (this.color = M({ color: 0xd0402c, roughness: 0.28, clearcoat: 0.8 }));
    const put = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
      const q = new THREE.Mesh(keep(g), m);
      q.position.set(x, y, z);
      parent.add(q);
      return q;
    };
    const lathe = (pts: Pt[], n = 96) => {
      if (pts[0][0] < pts[pts.length - 1][0]) pts.reverse();
      return new THREE.LatheGeometry(
        pts.map(([a, b]) => new THREE.Vector2(a, b)),
        n,
      ).rotateX(PI / 2);
    };
    // ao longo de x, de a (perto) para b
    const tube = (a: number, b: number, c: number, d = 48) => new THREE.CylinderGeometry(b, a, c, d).rotateZ(-PI / 2);
    // em pé
    const pin = (a: number, c: number, d = 40) => new THREE.CylinderGeometry(a, a, c, d).rotateX(PI / 2);
    const scaleTex = (c: OffscreenCanvas) => {
      const t = tex(new THREE.CanvasTexture(c));
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    };
    const ringTex = (a: number, b: number, map: THREE.Texture): [THREE.BufferGeometry, THREE.Material] => {
      const g = new THREE.RingGeometry(a, b, 128, 1);
      const p = g.attributes.position;
      const u = g.attributes.uv;
      for (let i = 0; i < p.count; i++) u.setXY(i, p.getX(i) / b / 2 + 0.5, p.getY(i) / b / 2 + 0.5);
      return [g, M({ map, roughness: 0.4, clearcoat: 0.3 })];
    };
    // serrilha: dentes em toda a volta, para os anéis de girar com o dedo
    const knurl = (radius: number, length: number, teeth: number, lying = true) => {
      const g = new THREE.CylinderGeometry(radius, radius, length, teeth * 2, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const z = p.getZ(i);
        if (Math.hypot(x, z) < 0.01) continue;
        const k = Math.round((Math.atan2(x, z) / PI) * teeth) % 2 === 0 ? 1 : 0.955;
        p.setXYZ(i, x * k, p.getY(i), z * k);
      }
      const s = g.toNonIndexed();
      g.dispose();
      s.computeVertexNormals();
      return lying ? s.rotateZ(-PI / 2) : s.rotateX(PI / 2);
    };
    const screw = (parent: THREE.Object3D, x: number, y: number, z: number, a = 1.9, ang = 0.6, m = steel) => {
      put(
        lathe(
          [
            [0, 0.95],
            [a * 0.72, 0.9],
            [a * 0.95, 0.5],
            [a, 0],
            [a, -0.6],
          ],
          32,
        ),
        m,
        parent,
        x,
        y,
        z,
      );
      put(new THREE.BoxGeometry(a * 1.55, a * 0.24, 0.25), black, parent, x, y, z + 0.93).rotation.z = ang;
    };
    const box = (w: number, h: number, d: number, seg: number, r: number) => new RoundedBoxGeometry(w, h, d, seg, r);

    /* ── base ── */
    // prato preto afundado
    put(
      lathe([
        [0, -12.6],
        [35.6, -12.6],
        [37.4, -12.2],
        [38.8, -10.6],
        [40.6, -10.2],
        [41.8, -10.8],
        [42.2, -12],
        [42.2, -14],
      ]),
      black,
      base,
    );
    for (let i = 0; i < 3; i++) screw(base, 33.4 * Math.cos(2.2 + i * 2.094), 33.4 * Math.sin(2.2 + i * 2.094), -12.4, 2, i * 1.1);
    // anel de altura
    put(
      lathe([
        [18, -5.4],
        [29.4, -5.4],
        [30.2, -6],
        [30.2, -8.4],
      ]),
      steel,
      base,
    );
    put(knurl(30.6, 3.6, 90, false), brushed, base, 0, 0, -10.2);
    put(...ringTex(20.6, 28.8, scaleTex(scaleCanvas({ n: 72, major: 12, numbers: ["0", "1", "2", "3", "4", "5"], ring: true, inner: 0.715 }))), base, 0, 0, -5.3);
    put(new THREE.BoxGeometry(1, 4.4, 0.5), color, base, -24.6, 0, -5).rotation.z = PI / 2;
    put(
      lathe([
        [0, 4.6],
        [14.6, 4.6],
        [16, 3.8],
        [16.6, 2.2],
        [17, -4],
        [18.4, -5.2],
      ]),
      brushed,
      base,
    );
    put(
      lathe([
        [12.6, 4.6],
        [12.6, 5.3],
        [13.4, 5.7],
        [14.2, 5.3],
        [14.2, 4.6],
      ]),
      chrome,
      base,
    );
    // compensador lateral (botão com escala)
    const kx = 27.5;
    const ky = -15;
    put(pin(9.4, 5), brushed, base, kx, ky, -7.2);
    put(knurl(8.2, 7.6, 44, false), black, base, kx, ky, -1.4);
    put(...ringTex(3.9, 7.5, scaleTex(scaleCanvas({ n: 28, major: 4, numbers: ["0", "1", "2", "3", "4", "5", "6"], ring: true, inner: 0.5 }))), base, kx, ky, 2.5);
    put(pin(3.7, 0.8), steel, base, kx, ky, 2.6);
    // barra que levanta o braço e alavanca
    base.add(bar);
    put(new THREE.TorusGeometry(31.5, 1.5, 14, 60, 1.15), chrome, bar).rotation.z = 3.62;
    for (const a of [3.62, 4.77]) put(new THREE.SphereGeometry(1.9, 20, 14), steel, bar, 31.5 * Math.cos(a), 31.5 * Math.sin(a), 0);
    put(pin(2.2, 18), steel, bar, 31.5 * Math.cos(4.6), 31.5 * Math.sin(4.6), -9);
    const handle = new THREE.Group();
    handle.position.set(13.5, -31, -2);
    base.add(handle);
    put(tube(3.4, 3.4, 9), brushed, handle);
    handle.add(lever);
    put(new THREE.CylinderGeometry(1.15, 1.35, 12, 20), chrome, lever, 1.5, -6, 0);
    put(new THREE.CapsuleGeometry(2.1, 5, 8, 20), black, lever, 1.5, -13.5, 0);
    // apoio com presilha, onde o braço descansa
    const ax = -4;
    const ay = -46;
    put(box(7.4, 18, 4, 4, 1.4), brushed, base, ax, ay + 10, -10.4);
    put(pin(3.3, 22), steel, base, ax, ay, -4);
    put(box(15, 5.4, 3.4, 4, 1.2), black, base, ax, ay, 8.4);
    for (const s of [-1, 1]) put(box(2.6, 5.4, 9, 3, 0.9), black, base, ax + s * 6.4, ay, 12);

    /* ── braço ── */
    const z = 19;
    // garfo com mancais e bloco central
    for (const s of [-1, 1]) {
      put(box(15, 4.4, 22, 5, 1.6), steel, swing, 0, s * 15.2, 12.6);
      put(tube(3.5, 3.5, 2, 32).rotateZ(PI / 2), gold, swing, 0, s * 18, 18);
      put(tube(1.3, 1.3, 2.4, 6).rotateZ(PI / 2), black, swing, 0, s * 18.2, 18);
    }
    put(box(17, 34, 4.4, 5, 1.8), steel, swing, 0, 0, 5.4);
    put(box(24, 20.5, 17, 6, 3.6), brushed, lifter, 0, 0, 18.4);
    put(
      lathe(
        [
          [0, 1.1],
          [5.2, 1.1],
          [6.2, 0.6],
          [6.6, 0],
        ],
        48,
      ),
      chrome,
      lifter,
      0,
      0,
      26.8,
    );
    screw(lifter, 0, 0, 27.9, 3.1, 0.5, steel);
    // tubo em S
    const S = new THREE.CatmullRomCurve3(
      [
        [12, 0],
        [44, 0],
        [74, 1.6],
        [101, 8.4],
        [126, 18],
        [148, 24.2],
        [166, 24.4],
        [184.6, 18.2],
      ].map(([x, y]) => new THREE.Vector3(x, y, z - x * 0.006)),
    );
    put(new THREE.TubeGeometry(S, 200, 4.9, 36), chrome, lifter);
    put(tube(8.2, 7.2, 11), steel, lifter, 16, 0, z);
    put(tube(7.5, 7.5, 1.8), black, lifter, 22.4, 0, z);
    put(tube(6.6, 6, 4), chrome, lifter, 25.2, 0, z);
    // contrapeso: escala preta com números e corpo serrilhado
    put(tube(5, 5, 34), chrome, lifter, -26, 0, z);
    put(tube(5.15, 5.15, 0.6), black, lifter, -13.6, 0, z);
    put(tube(5.15, 5.15, 0.6), black, lifter, -16, 0, z);
    const strip = scaleTex(scaleCanvas({ n: 60, major: 5, numbers: ["0", "1", "2", "3"], ring: false }, 512));
    strip.rotation = PI;
    strip.center.set(0.5, 0.5);
    put(new THREE.CylinderGeometry(15.4, 15.4, 7, 120, 1, true).rotateZ(-PI / 2), M({ map: strip, roughness: 0.4 }), lifter, -28, 0, z);
    put(tube(15.3, 14.6, 1), steel, lifter, -24, 0, z);
    put(knurl(17.4, 15, 64), steel, lifter, -40, 0, z);
    put(tube(17.1, 17.6, 1.2, 96), chrome, lifter, -32, 0, z);
    put(tube(16, 17.4, 2, 96), brushed, lifter, -48.4, 0, z);
    put(tube(5.6, 5.6, 2), black, lifter, -50, 0, z);

    /* ── cabeça vazada: origem na agulha, x para a frente ── */
    const head = new THREE.Group();
    head.position.set(EFFECTIVE, 0, z - 1.4);
    head.rotation.z = HEAD;
    lifter.add(head);
    const f = new THREE.Shape();
    f.moveTo(-41, -5.6);
    f.lineTo(-38, -8.4);
    f.quadraticCurveTo(-37, -9.2, -35.6, -9.2);
    f.lineTo(7.6, -9.2);
    f.quadraticCurveTo(10, -9.2, 10, -6.8);
    f.lineTo(10, 6.8);
    f.quadraticCurveTo(10, 9.2, 7.6, 9.2);
    f.lineTo(-35.6, 9.2);
    f.quadraticCurveTo(-37, 9.2, -38, 8.4);
    f.lineTo(-41, 5.6);
    f.closePath();
    const hole = (x0: number, y0: number, x1: number, y1: number, q: number) => {
      const h = new THREE.Path();
      h.moveTo(x0 + q, y0);
      h.lineTo(x1 - q, y0);
      h.quadraticCurveTo(x1, y0, x1, y0 + q);
      h.lineTo(x1, y1 - q);
      h.quadraticCurveTo(x1, y1, x1 - q, y1);
      h.lineTo(x0 + q, y1);
      h.quadraticCurveTo(x0, y1, x0, y1 - q);
      h.lineTo(x0, y0 + q);
      h.quadraticCurveTo(x0, y0, x0 + q, y0);
      f.holes.push(h);
    };
    for (const s of [-1, 1]) {
      hole(-6.5, s * 5.1 - 1.7, 7.6, s * 5.1 + 1.7, 1.6);
      hole(-36, s * 5 - 2.1, -31.2, s * 5 + 2.1, 0.8);
      hole(-29.6, s * 5.6 - 1.6, -25.6, s * 5.6 + 1.6, 0.7);
      hole(-13.4, s * 5.6 - 1.6, -9, s * 5.6 + 1.6, 0.7);
    }
    hole(-29.6, -1.9, -25.8, 1.9, 0.7);
    put(new THREE.ExtrudeGeometry(f, { depth: 1.7, bevelEnabled: true, bevelThickness: 0.5, bevelSize: 0.5, bevelSegments: 4, curveSegments: 10 }), black, head, 0, 0, -0.4);
    for (const s of [-1, 1]) put(box(44, 1.3, 5.4, 3, 0.5), black, head, -14, s * 9.1, -1.8);
    put(
      lathe(
        [
          [0, 0.9],
          [4.1, 0.9],
          [4.5, 1.5],
          [5.2, 1.6],
          [5.7, 1.1],
          [5.8, 0],
        ],
        56,
      ),
      anod,
      head,
      -19.4,
      0,
      1.6,
    );
    put(
      lathe(
        [
          [2.1, 0.2],
          [2.5, 0.55],
          [2.9, 0.2],
        ],
        40,
      ),
      steel,
      head,
      -19.4,
      0,
      2.4,
    );
    // parafusos da cápsula
    for (const s of [-1, 1]) screw(head, 1.2, s * 5.1, 2.2, 2.35, 0.4 + s * 0.7);
    put(knurl(6.6, 8.6, 34), steel, head, -47.2, 0, 0);
    for (const x of [-42.2, -52.4]) put(tube(6.1, 6.1, 1.5), chrome, head, x, 0, 0);
    put(tube(4.6, 4.6, 4), anod, head, -40.8, 0, 0);
    // os quatro fios da cápsula
    [0xc8322b, 0x2f8f4e, 0xe8e4da, 0x2f62b8].forEach((c, i) => {
      const y = -3.6 + i * 2.4;
      const pts: [number, number, number][] = [
        [-39, y * 0.5, -1.6],
        [-32, y * 1.25, -2.2],
        [-24, y * 0.7 + (i % 2 ? 1 : -1), -3],
        [-15, y * 1.1, -3.6],
        [-9, y, -6],
      ];
      put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 40, 0.62, 8), M({ color: c, roughness: 0.5 }), head);
    });
    put(box(18, 15.6, 10.4, 5, 1.5), anod, head, 0.6, 0, -6.6);
    put(box(13, 10.6, 5.6, 5, 1.2), color, head, 6.8, 0, -12);
    put(new THREE.CylinderGeometry(0.35, 0.25, 7, 10).rotateZ(PI / 2 - 0.5), chrome, head, 2.6, 0, -15.6);
    for (let i = 0; i < 4; i++) put(pin(0.6, 1), gold, head, -9, -3.6 + i * 2.4, -6);
    const lift: [number, number, number][] = [
      [0, 9, -1],
      [0.6, 14, -0.6],
      [2.6, 21, 0.6],
      [6, 28, 3.4],
      [7.4, 30.6, 5.6],
    ];
    put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lift.map((p) => new THREE.Vector3(...p))), 48, 1.9, 16), black, head).scale.z = 0.55;

    /* ── pino do prato e lâmpada que ilumina os pontinhos ── */
    put(
      lathe(
        [
          [3.55, -3],
          [3.55, 7.5],
          [3.2, 8.6],
          [2.2, 9.5],
          [0, 9.9],
        ],
        48,
      ),
      chrome,
      scene,
    );
    const lamp = new THREE.Group();
    lamp.position.set(LAMP[0], LAMP[1], -14);
    scene.add(lamp);
    put(
      lathe(
        [
          [0, 12],
          [5, 12],
          [6.2, 11.4],
          [6.6, 10],
          [6.6, 0],
          [8.4, 0],
          [8.6, -0.6],
        ],
        64,
      ),
      steel,
      lamp,
    );
    put(
      lathe(
        [
          [3.2, 12.05],
          [3.7, 12.3],
          [4.2, 12.05],
        ],
        48,
      ),
      brushed,
      lamp,
    );
    put(box(2.6, 7, 4.4, 4, 1), this.ember, lamp, -5.6, 3.2, 7.2).rotation.z = -0.52;

    // junta as peças que andam juntas e têm o mesmo material
    scene.updateMatrixWorld(true);
    const moving = new Set<THREE.Object3D>([scene, swing, lifter, bar, lever]);
    const batches = new Map<string, { parent: THREE.Object3D; m: THREE.Material; g: THREE.BufferGeometry[] }>();
    const old: THREE.Mesh[] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      let d = o.parent!;
      while (!moving.has(d)) d = d.parent!;
      const g = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()).applyMatrix4(d.matrixWorld.clone().invert().multiply(o.matrixWorld));
      for (const a of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(a)) g.deleteAttribute(a);
      const m = mesh.material as THREE.Material;
      const k = `${d.id}/${m.id}`;
      let b = batches.get(k);
      if (!b) batches.set(k, (b = { parent: d, m, g: [] }));
      b.g.push(g);
      old.push(mesh);
    });
    for (const o of old) {
      o.removeFromParent();
      o.geometry.dispose();
    }
    this.geometries.clear();
    for (const b of batches.values()) {
      const merged = keep(mergeGeometries(b.g));
      for (const g of b.g) g.dispose();
      const q = new THREE.Mesh(merged, b.m);
      q.castShadow = q.receiveShadow = !(b.m as THREE.MeshBasicMaterial).isMeshBasicMaterial;
      b.parent.add(q);
    }
  }

  private lights() {
    // luz do estúdio para os metais
    const s = new THREE.Scene();
    const junk: { dispose(): void }[] = [];
    const panel = (x: number, y: number, z: number, w: number, h: number, c: RGB, i: number) => {
      const g = new THREE.PlaneGeometry(w, h);
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(...c).multiplyScalar(i), side: THREE.DoubleSide });
      junk.push(g, m);
      const q = new THREE.Mesh(g, m);
      q.position.set(x, y, z);
      q.lookAt(0, 0, 0);
      s.add(q);
    };
    const sg = new THREE.SphereGeometry(50, 32, 16);
    const sm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.075, 0.08, 0.09), side: THREE.BackSide });
    junk.push(sg, sm);
    s.add(new THREE.Mesh(sg, sm));
    panel(-20, 17, 24, 17, 10, [1, 0.93, 0.82], 13);
    panel(22, 6, 18, 5, 22, [0.85, 0.92, 1], 4);
    panel(2, -26, 12, 26, 5, [0.9, 0.95, 1], 1.6);
    panel(4, 10, 34, 16, 16, [1, 1, 1], 0.9);
    const pm = new THREE.PMREMGenerator(this.r);
    this.envTex = pm.fromScene(s, 0.01).texture;
    this.scene.environment = this.envTex;
    pm.dispose();
    for (const j of junk) j.dispose();
    const sun = (this.sun = new THREE.DirectionalLight(0xffedd2, 2.6));
    sun.position.set(PIVOT[0] - 40 - 124, PIVOT[1] - 60 + 100, 156);
    sun.target.position.set(PIVOT[0] - 40, PIVOT[1] - 60, 0);
    this.scene.add(sun, sun.target);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    shadowMapTarget(sun, this.r);
    Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 20, far: 420 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.radius = 5;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.25;
  }

  /** A cor da cápsula e da marca da base: a do vinil (sRGB). */
  setColor(c: RGB) {
    const next = new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
    if (next.equals(this.color.color)) return;
    this.color.color.copy(next);
    this.dirty = true;
  }

  /** Põe o braço na pose: a ponta, a alavanca, a barra e o brilho da lâmpada. Devolve se a imagem precisa ser refeita. */
  setPose(p: ArmPose): boolean {
    this.pose = p;
    const turn = armAngle(p.needle);
    const s = this.shown;
    if (Math.abs(turn - armAngle(s.needle)) > this.step || Math.abs(p.lift - s.lift) > 0.002 || Math.abs(p.glow - s.glow) > 0.01 || (p.lift !== s.lift && (p.lift === 0 || p.lift === 1))) this.dirty = true;
    return this.dirty;
  }

  /** O pedaço do canvas (pixels) em que o braço, a base e a lâmpada podem aparecer, em qualquer pose. */
  bounds(cam: THREE.PerspectiveCamera, W: number, H: number): [number, number, number, number] {
    const keep = { pose: this.pose, z: this.swing.rotation.z, y: this.lifter.rotation.y };
    const all = new THREE.Box3();
    const pts: THREE.Vector3[] = [];
    for (const p of [0, 0.25, 0.5, 0.75, 1])
      for (const lift of [0, 1]) {
        this.place({ needle: needleAt(p), lift, glow: 0 });
        this.scene.updateMatrixWorld(true);
        all.union(new THREE.Box3().setFromObject(this.scene));
      }
    this.place(keep.pose);
    for (let i = 0; i < 8; i++) pts.push(new THREE.Vector3(i & 1 ? all.max.x : all.min.x, i & 2 ? all.max.y : all.min.y, i & 4 ? all.max.z : all.min.z));
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const v of pts) {
      v.project(cam);
      x0 = Math.min(x0, ((v.x + 1) / 2) * W);
      x1 = Math.max(x1, ((v.x + 1) / 2) * W);
      y0 = Math.min(y0, ((v.y + 1) / 2) * H);
      y1 = Math.max(y1, ((v.y + 1) / 2) * H);
    }
    const bx0 = Math.max(0, Math.floor(x0) - 2);
    const by0 = Math.max(0, Math.floor(y0) - 2);
    const bx1 = Math.min(W, Math.ceil(x1) + 2);
    const by1 = Math.min(H, Math.ceil(y1) + 2);
    return [bx0, by0, Math.max(1, bx1 - bx0), Math.max(1, by1 - by0)];
  }

  /**
   * Tamanho do canvas, a câmera e quantos pixels há num milímetro: a imagem cobre só o pedaço do braço. Com
   * `fmt` meio-float, a luz fica sem teto até o quadro final; sem ele, 8 bits.
   */
  resize(W: number, H: number, cam: THREE.PerspectiveCamera, pxPerMm: number, half = true) {
    const [x, y, w, h] = this.bounds(cam, W, H);
    this.crop.set(W / w, 0, 0, (W - 2 * x) / w - 1, 0, H / h, 0, (H - 2 * y) / h - 1, 0, 0, 1, 0, 0, 0, 0, 1);
    this.where = [x / W, y / H, W / w, H / h];
    // a ponta do braço fica a uns 240 mm do eixo: um quarto de pixel ali
    this.step = 0.25 / (240 * pxPerMm);
    const key = `${w}x${h}`;
    if (this.size !== key) {
      this.size = key;
      this.target?.dispose();
      this.target = new THREE.WebGLRenderTarget(w, h, { type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, samples: 4 });
    }
    this.dirty = true;
  }

  private place(p: ArmPose) {
    this.swing.rotation.z = armAngle(p.needle);
    this.lifter.rotation.y = -p.lift * 0.045;
    this.bar.position.z = 10.6 + p.lift * 1.6;
    this.lever.rotation.x = -0.15 + p.lift * 0.75;
    this.ember.color.setRGB(0.1 + 1.7 * p.glow, 0.01 + 0.26 * p.glow, 0.01 + 0.05 * p.glow);
  }

  /** Refaz a imagem se a pose ou a cor mudou. Devolve se desenhou. */
  render(cam: THREE.PerspectiveCamera): boolean {
    const { r, target } = this;
    if (!target || !this.dirty) return false;
    const p = this.pose;
    const turn = armAngle(p.needle);
    if (Math.abs(turn - this.shadowAt[0]) > 4e-4 || Math.abs(p.lift - this.shadowAt[1]) > 0.01) {
      this.shadowAt = [turn, p.lift];
      r.shadowMap.needsUpdate = true;
    }
    this.place(p);
    const projection = cam.projectionMatrix.clone();
    cam.projectionMatrix.premultiply(this.crop);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(target);
    r.clear(true, true, false);
    r.render(this.scene, cam);
    r.setRenderTarget(null);
    cam.projectionMatrix.copy(projection);
    cam.projectionMatrixInverse.copy(projection).invert();
    this.shown = { needle: [p.needle[0], p.needle[1]], lift: p.lift, glow: p.glow };
    this.dirty = false;
    return true;
  }

  /** Solta tudo o que está na placa de vídeo (malhas, materiais, texturas, imagem e sombra). */
  dispose() {
    this.target?.dispose();
    this.target = null;
    for (const g of this.geometries) g.dispose();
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
