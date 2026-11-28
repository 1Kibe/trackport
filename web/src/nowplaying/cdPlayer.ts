// Toca-CDs em 3D (three.js) da tela "Tocando agora" e do mini player. Modelo procedural, sem
// arquivos externos (funciona offline). Carcaça de acrílico transparente com o mecanismo à mostra:
// placa com chips e capacitores, chassi de aço, motor do disco com o prato, leitor a laser nos dois
// trilhos com o fuso e o motorzinho, cabo flat âmbar, duas pilhas AA, visor com o tempo e um VU,
// LED, cinco teclas laranja e o botão de volume serrilhado numa faixa de alumínio em cima.
//
// Medidas em milímetros (mm()), com o disco no padrão do CD (Red Book): 120 mm, furo de 15 mm,
// 1,2 mm de espessura, área gravada do raio 25 ao 58 mm. O resto do mecanismo é estimado a partir
// de toca-CDs portáteis comuns.
//
// Comportamento: o aparelho balança devagar para os lados; tocando, o CD gira, a tampa fecha e o
// leitor anda do centro para fora conforme a música avança (o CD é lido de dentro para fora);
// pausado, a tampa abre, o CD para e o leitor volta devagar; trocando de música, o CD sai e entra
// outro. Com o som passando pelo motor de áudio, o LED, o brilho do laser e o VU seguem o volume.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export type CdKey = "prev" | "play" | "next" | "stop" | "eject";
export const KEYS: CdKey[] = ["prev", "play", "next", "stop", "eject"];

export interface CdTrack {
  id: string;
  title: string;
  artist: string;
  cover: string | null; // URL da capa (null: gradiente)
  colors: [string, string];
}

export interface CdPlayer {
  setPlaying(playing: boolean): void;
  setTrack(track: CdTrack): void;
  setTime(time: number, duration: number): void;
  setVolume(volume: number): void;
  press(key: CdKey): void;
  dispose(): void;
}

interface Options {
  reducedMotion: boolean;
  onKey: (key: CdKey) => void;
  onVolume: (volume: number) => void;
  /** nível do som agora, 0..1 (LED, laser e VU); sem ele, ficam num brilho fixo */
  level?: () => number;
}

const mm = (v: number) => v / 150; // 150 mm de largura = 1 unidade da cena

// aparelho
const W = mm(150);
const H = mm(192);
const D = mm(26);
const CROWN = mm(18); // faixa de alumínio em cima (teclas, botão, entradas)
// disco (Red Book)
const DISC_R = mm(60);
const DISC_HOLE = mm(7.5);
const DISC_T = mm(1.2);
const PROGRAM_IN = mm(25);
const PROGRAM_OUT = mm(58);
const DISC_Y = mm(-14);
// profundidades (z), da frente (+) para o fundo (-)
const Z_FRONT = D / 2;
const Z_DISC = Z_FRONT - mm(6.5);
const Z_CHASSIS = Z_DISC - mm(9);
const Z_PCB = -D / 2 + mm(4.5);
const Z_BACK = -D / 2 + mm(1.6);
// leitor a laser: trilhos na diagonal, do centro para baixo e para a esquerda
const RAIL_ANGLE = THREE.MathUtils.degToRad(-128);
const LID = { w: mm(136), h: mm(140), t: mm(2.2), y: mm(-16) };
const SPIN = Math.PI * 2 * 0.9; // rad/s tocando (bem mais lento que um CD de verdade: fica legível)

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const damp = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Aleatório com semente: os componentes da placa ficam sempre no mesmo lugar. */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmt(s: number) {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

function texture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Ruído fino em listras horizontais: o "escovado" do alumínio. */
function brushedTexture(): THREE.CanvasTexture {
  const [c, g] = canvas2d(512, 512);
  g.fillStyle = "#c9ccd1";
  g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y++) {
    const v = 190 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v + 2},${v + 6},${0.25 + Math.random() * 0.35})`;
    g.fillRect(0, y, 512, 1);
  }
  const t = texture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Placa de circuito: verde-escuro, trilhas douradas, ilhas de solda e a serigrafia. */
function pcbTexture(): THREE.CanvasTexture {
  const S = 1024;
  const [c, g] = canvas2d(S, S);
  const rand = seeded(7);
  g.fillStyle = "#0f3b2a";
  g.fillRect(0, 0, S, S);
  g.strokeStyle = "rgba(201, 162, 74, 0.55)";
  g.lineCap = "round";
  for (let i = 0; i < 140; i++) {
    let x = rand() * S;
    let y = rand() * S;
    g.lineWidth = 2 + rand() * 3;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      if (rand() > 0.5) x += (rand() - 0.5) * 260;
      else y += (rand() - 0.5) * 260;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  g.fillStyle = "rgba(214, 178, 92, 0.85)";
  for (let i = 0; i < 260; i++) {
    g.beginPath();
    g.arc(rand() * S, rand() * S, 3 + rand() * 4, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = "rgba(235, 240, 235, 0.75)";
  g.font = "600 30px ui-monospace, monospace";
  g.fillText("TRACKPORT CD-01  REV.B", 60, 980);
  g.font = "500 22px ui-monospace, monospace";
  for (const [label, x, y] of [
    ["IC1", 300, 640],
    ["IC2", 640, 700],
    ["C12", 180, 820],
    ["X1", 760, 860],
    ["CN1", 860, 520],
  ] as const)
    g.fillText(label, x, y);
  return texture(c);
}

/** Rosca do fuso do leitor: listras diagonais no mapa de relevo. */
function threadTexture(): THREE.CanvasTexture {
  const [c, g] = canvas2d(64, 256);
  for (let y = 0; y < 256; y += 8) {
    const grad = g.createLinearGradient(0, y, 0, y + 8);
    grad.addColorStop(0, "#444");
    grad.addColorStop(0.5, "#fff");
    grad.addColorStop(1, "#444");
    g.fillStyle = grad;
    g.fillRect(0, y, 64, 8);
  }
  const t = texture(c, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 6);
  return t;
}

/** Rótulo do CD: prata espelhada, a capa num anel e o furo transparente no meio. */
function discTexture(img: HTMLImageElement | null, colors: [string, string]): THREE.CanvasTexture {
  const S = 1024;
  const [c, g] = canvas2d(S, S);
  const r = S / 2;
  g.translate(r, r);
  const silver = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
  silver.addColorStop(0, "#e9ecf2");
  silver.addColorStop(0.55, "#b9bec8");
  silver.addColorStop(1, "#dfe3ea");
  g.fillStyle = silver;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  // capa sobre a área gravada (raio 25 a 58 mm de 60)
  const inner = PROGRAM_IN / DISC_R;
  const outer = PROGRAM_OUT / DISC_R;
  g.save();
  g.beginPath();
  g.arc(0, 0, r * outer, 0, Math.PI * 2);
  g.arc(0, 0, r * inner * 0.92, 0, Math.PI * 2, true);
  g.clip();
  if (img) {
    g.drawImage(img, -r * outer, -r * outer, r * outer * 2, r * outer * 2);
  } else {
    const grad = g.createLinearGradient(-r, -r, r, r);
    grad.addColorStop(0, colors[0]);
    grad.addColorStop(1, colors[1]);
    g.fillStyle = grad;
    g.fillRect(-r, -r, S, S);
  }
  g.restore();
  g.strokeStyle = "rgba(255,255,255,0.35)";
  g.lineWidth = 3;
  for (const k of [outer, inner * 0.92]) {
    g.beginPath();
    g.arc(0, 0, r * k, 0, Math.PI * 2);
    g.stroke();
  }
  // anel de empilhamento (miolo transparente do policarbonato) e o furo
  g.strokeStyle = "rgba(255,255,255,0.5)";
  g.lineWidth = 2;
  g.beginPath();
  g.arc(0, 0, r * 0.28, 0, Math.PI * 2);
  g.stroke();
  g.globalCompositeOperation = "destination-out";
  g.beginPath();
  g.arc(0, 0, r * (DISC_HOLE / DISC_R), 0, Math.PI * 2);
  g.fill();
  return texture(c);
}

function keyIcon(key: CdKey): THREE.CanvasTexture {
  const [c, g] = canvas2d(280, 200);
  g.fillStyle = "#f4642a";
  g.fillRect(0, 0, 280, 200);
  g.fillStyle = "#2a1208";
  g.translate(140, 100);
  const tri = (x: number, dir: 1 | -1, s = 16) => {
    g.beginPath();
    g.moveTo(x - dir * s * 0.6, -s);
    g.lineTo(x + dir * s * 0.8, 0);
    g.lineTo(x - dir * s * 0.6, s);
    g.closePath();
    g.fill();
  };
  if (key === "play") {
    tri(-10, 1, 14);
    g.fillRect(14, -14, 6, 28);
    g.fillRect(24, -14, 6, 28);
  } else if (key === "prev") {
    g.fillRect(-26, -14, 5, 28);
    tri(-4, -1, 14);
    tri(16, -1, 14);
  } else if (key === "next") {
    tri(-16, 1, 14);
    tri(4, 1, 14);
    g.fillRect(21, -14, 5, 28);
  } else if (key === "stop") {
    g.fillRect(-13, -13, 26, 26);
  } else {
    g.beginPath();
    g.moveTo(-18, 4);
    g.lineTo(0, -16);
    g.lineTo(18, 4);
    g.closePath();
    g.fill();
    g.fillRect(-18, 10, 36, 6);
  }
  return texture(c);
}

/** Botão serrilhado: cilindro com sulcos verticais. */
function knurledKnob(): THREE.BufferGeometry {
  const r = mm(11);
  const geo = new THREE.CylinderGeometry(r, r, mm(19), 96, 1, false);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (Math.hypot(v.x, v.z) > r * 0.93) {
      const k = 1 - 0.06 * (0.5 + 0.5 * Math.cos(Math.atan2(v.z, v.x) * 40));
      pos.setXYZ(i, v.x * k, v.y, v.z * k);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/** Fita (cabo flat) ao longo de uma curva: largura constante, sempre "deitada". */
function ribbon(curve: THREE.Curve<THREE.Vector3>, width: number, segments: number, geo?: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = new Float32Array((segments + 1) * 2 * 3);
  const up = new THREE.Vector3(0, 0, 1);
  const p = new THREE.Vector3();
  const t = new THREE.Vector3();
  const side = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    curve.getPointAt(u, p);
    curve.getTangentAt(u, t);
    side.crossVectors(t, up).normalize().multiplyScalar(width / 2);
    pos.set([p.x - side.x, p.y - side.y, p.z - side.z, p.x + side.x, p.y + side.y, p.z + side.z], i * 6);
  }
  const g = geo ?? new THREE.BufferGeometry();
  if (!geo) {
    const index: number[] = [];
    for (let i = 0; i < segments; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    g.setIndex(index);
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  } else {
    (g.attributes.position as THREE.BufferAttribute).set(pos);
    g.attributes.position.needsUpdate = true;
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function createCdPlayer(canvas: HTMLCanvasElement, opts: Options): CdPlayer {
  // a janela do canvas: pode ser a do mini player (Picture-in-Picture), não a principal
  const win = (canvas.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(win.devicePixelRatio, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.transmissionResolutionScale = 0.75;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  // ambiente mais fraco e girado: as luzes do "estúdio" não ficam bem atrás da câmera
  scene.environmentIntensity = 0.65;
  scene.environmentRotation.set(0, Math.PI * 0.62, 0);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 20);
  camera.position.set(0, 0.05, 3.3);
  camera.lookAt(0, 0, 0);

  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(2.6, 3.2, 0.9);
  const rim = new THREE.DirectionalLight(0xb9c6ff, 0.6);
  rim.position.set(-2.5, 1.2, -1.5);
  const fill = new THREE.DirectionalLight(0xfff1e0, 0.35);
  fill.position.set(-1, -1.5, 2);
  scene.add(key, rim, fill, new THREE.AmbientLight(0xffffff, 0.3));

  const rig = new THREE.Group(); // tudo que balança
  scene.add(rig);
  const device = new THREE.Group();
  rig.add(device);
  const add = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = device): T => {
    parent.add(o);
    return o;
  };

  // ───── materiais ─────
  const brushed = brushedTexture();
  brushed.repeat.set(1, 2);
  const aluminum = new THREE.MeshPhysicalMaterial({ color: 0xc9cdd4, metalness: 1, roughness: 0.4, roughnessMap: brushed, map: brushed, envMapIntensity: 0.9 });
  const acrylic = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.05,
    transmission: 1,
    thickness: mm(6),
    ior: 1.49,
    attenuationColor: new THREE.Color(0xd8f1ec), // o acrílico grosso puxa para o verde nas bordas
    attenuationDistance: mm(90),
    specularIntensity: 0.7,
    clearcoat: 0.6,
    clearcoatRoughness: 0.08,
  });
  const backPanel = new THREE.MeshPhysicalMaterial({ color: 0xe6eaef, roughness: 0.55, metalness: 0, transmission: 0.25, thickness: mm(2) });
  const steel = new THREE.MeshPhysicalMaterial({ color: 0xb9bec6, metalness: 1, roughness: 0.32 });
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xf0f2f5, metalness: 1, roughness: 0.12 });
  const brass = new THREE.MeshPhysicalMaterial({ color: 0xd9b46a, metalness: 1, roughness: 0.28 });
  const blackPlastic = new THREE.MeshPhysicalMaterial({ color: 0x17181c, roughness: 0.55, clearcoat: 0.2 });
  const ic = new THREE.MeshPhysicalMaterial({ color: 0x111215, roughness: 0.6 });
  const pin = new THREE.MeshStandardMaterial({ color: 0xcfd3da, metalness: 1, roughness: 0.35 });
  const flex = new THREE.MeshPhysicalMaterial({ color: 0xd98a1f, roughness: 0.35, transmission: 0.35, thickness: mm(0.3), side: THREE.DoubleSide, clearcoat: 0.6 });

  // ───── carcaça: faixa de alumínio em cima e corpo de acrílico ─────
  const crown = add(new THREE.Mesh(new RoundedBoxGeometry(W, CROWN, D, 6, mm(5)), aluminum));
  crown.position.y = H / 2 - CROWN / 2;
  const caseBody = add(new THREE.Mesh(new RoundedBoxGeometry(W, H - CROWN + mm(4), D, 6, mm(6)), acrylic));
  caseBody.position.y = -CROWN / 2 + mm(2);
  // painel do fundo fosco: o mecanismo aparece contra ele, como num drive de acrílico
  const back = add(new THREE.Mesh(new RoundedBoxGeometry(W - mm(8), H - CROWN - mm(6), mm(1.4), 3, mm(3)), backPanel));
  back.position.set(0, -CROWN / 2 - mm(1), Z_BACK);
  // parafusos nos cantos da frente
  const screwGeo = new THREE.CylinderGeometry(mm(2.4), mm(2.4), mm(1), 24);
  const slotGeo = new THREE.BoxGeometry(mm(3.4), mm(1.2), mm(0.5));
  for (const [x, y] of [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ]) {
    const s = add(new THREE.Mesh(screwGeo, chrome));
    s.rotation.x = Math.PI / 2;
    s.position.set(x * (W / 2 - mm(7)), y > 0 ? H / 2 - CROWN - mm(7) : -H / 2 + mm(7), Z_FRONT + mm(0.2));
    const slot = add(new THREE.Mesh(slotGeo, blackPlastic));
    slot.position.copy(s.position).add(new THREE.Vector3(0, 0, mm(0.5)));
    slot.rotation.z = Math.PI / 4;
  }

  // ───── placa principal ─────
  const pcbW = W - mm(14);
  const pcbH = H - CROWN - mm(16);
  const pcbY = -CROWN / 2 - mm(2);
  const pcb = add(new THREE.Mesh(new THREE.BoxGeometry(pcbW, pcbH, mm(1.6)), new THREE.MeshPhysicalMaterial({ map: pcbTexture(), roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.3 })));
  pcb.position.set(0, pcbY, Z_PCB);
  const onPcb = Z_PCB + mm(0.8);
  const rand = seeded(42);
  // chips QFP com os terminais
  for (const [x, y, s] of [
    [-mm(30), mm(-58), mm(14)],
    [mm(24), mm(-66), mm(11)],
    [mm(40), mm(30), mm(8)],
  ]) {
    const chip = add(new THREE.Mesh(new THREE.BoxGeometry(s, s, mm(1.6)), ic));
    chip.position.set(x, y, onPcb + mm(0.8));
    const pins = new THREE.InstancedMesh(new THREE.BoxGeometry(mm(0.4), mm(1.4), mm(0.3)), pin, 48);
    const m = new THREE.Matrix4();
    let n = 0;
    for (let side = 0; side < 4; side++) {
      for (let k = 0; k < 12; k++) {
        const along = (k / 11 - 0.5) * s * 0.85;
        const out = s / 2 + mm(0.6);
        const [px, py, rot] = side === 0 ? [along, out, 0] : side === 1 ? [along, -out, 0] : side === 2 ? [out, along, Math.PI / 2] : [-out, along, Math.PI / 2];
        m.makeRotationZ(rot).setPosition(x + px, y + py, onPcb + mm(0.2));
        pins.setMatrixAt(n++, m);
      }
    }
    add(pins);
  }
  // capacitores eletrolíticos (azuis e pretos, com a tampa prateada)
  const capBody = [new THREE.MeshPhysicalMaterial({ color: 0x1d3f8a, roughness: 0.35, clearcoat: 0.6 }), new THREE.MeshPhysicalMaterial({ color: 0x15161a, roughness: 0.35, clearcoat: 0.6 })];
  for (const [x, y, r, h, k] of [
    [-mm(54), mm(-40), mm(3.2), mm(6), 0],
    [-mm(48), mm(-72), mm(2.6), mm(5), 1],
    [mm(52), mm(-50), mm(3.6), mm(7), 0],
    [mm(46), mm(-80), mm(2.4), mm(5), 1],
    [mm(55), mm(8), mm(2.8), mm(5.5), 0],
  ]) {
    const cap = add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 28), capBody[k]));
    cap.rotation.x = Math.PI / 2;
    cap.position.set(x, y, onPcb + h / 2);
    const top = add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 0.92, mm(0.3), 28), chrome));
    top.rotation.x = Math.PI / 2;
    top.position.set(x, y, onPcb + h + mm(0.1));
  }
  // cristal oscilador
  const crystal = add(new THREE.Mesh(new RoundedBoxGeometry(mm(10), mm(4), mm(3.5), 2, mm(1.6)), chrome));
  crystal.position.set(mm(34), mm(-84), onPcb + mm(1.8));
  // componentes SMD miúdos espalhados
  const smd = new THREE.InstancedMesh(new THREE.BoxGeometry(mm(2), mm(1.2), mm(0.6)), new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.6 }), 90);
  const sm = new THREE.Matrix4();
  for (let i = 0; i < 90; i++) {
    const x = (rand() - 0.5) * pcbW * 0.9;
    const y = pcbY + (rand() - 0.5) * pcbH * 0.9;
    // fora da área debaixo do disco, que o chassi cobre
    if (Math.hypot(x, y - DISC_Y) < DISC_R * 0.95) {
      sm.makeScale(0, 0, 0);
    } else {
      sm.makeRotationZ(rand() > 0.5 ? 0 : Math.PI / 2).setPosition(x, y, onPcb + mm(0.3));
    }
    smd.setMatrixAt(i, sm);
  }
  add(smd);
  // pilhas AA embaixo
  const aa = new THREE.CylinderGeometry(mm(7), mm(7), mm(48), 32);
  const aaWrap = new THREE.MeshPhysicalMaterial({ color: 0x1f2a24, roughness: 0.3, clearcoat: 0.8 });
  const aaBand = new THREE.MeshPhysicalMaterial({ color: 0xe9a23b, roughness: 0.3, clearcoat: 0.8 });
  for (const i of [0, 1]) {
    const y = -H / 2 + mm(13) + i * mm(15.5);
    const cell = add(new THREE.Mesh(aa, aaWrap));
    cell.rotation.z = Math.PI / 2;
    cell.position.set(mm(26), y, onPcb + mm(7.2));
    const band = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(7.05), mm(7.05), mm(14), 32), aaBand));
    band.rotation.z = Math.PI / 2;
    band.position.set(mm(26) + (i ? -1 : 1) * mm(15), y, onPcb + mm(7.2));
    const tip = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(2.6), mm(2.6), mm(1.6), 20), chrome));
    tip.rotation.z = Math.PI / 2;
    tip.position.set(mm(26) + (i ? mm(-24.8) : mm(24.8)), y, onPcb + mm(7.2));
  }

  // ───── chassi do mecanismo (aço), com o rasgo por onde o leitor anda ─────
  const axis = new THREE.Vector2(Math.cos(RAIL_ANGLE), Math.sin(RAIL_ANGLE));
  const perp = new THREE.Vector2(-axis.y, axis.x);
  const plate = new THREE.Shape();
  const half = mm(66);
  plate.moveTo(-half, -half);
  plate.lineTo(half, -half);
  plate.lineTo(half, half);
  plate.lineTo(-half, half);
  plate.closePath();
  const slot = new THREE.Path();
  const slotPts = [
    [mm(14), -mm(9)],
    [mm(64), -mm(9)],
    [mm(64), mm(9)],
    [mm(14), mm(9)],
  ].map(([a, b]) => new THREE.Vector2(axis.x * a + perp.x * b, axis.y * a + perp.y * b));
  slot.setFromPoints(slotPts);
  plate.holes.push(slot);
  const chassis = add(new THREE.Mesh(new THREE.ExtrudeGeometry(plate, { depth: mm(1), bevelEnabled: false }), steel));
  chassis.position.set(0, DISC_Y, Z_CHASSIS - mm(1));
  // motor do disco e o prato com o centralizador
  const motorCan = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(12.5), mm(12.5), mm(6), 40), chrome));
  motorCan.rotation.x = Math.PI / 2;
  motorCan.position.set(0, DISC_Y, Z_CHASSIS - mm(4));
  const spinner = add(new THREE.Group()); // prato e centralizador giram com o disco
  spinner.position.set(0, DISC_Y, 0);
  const turntable = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(15), mm(15), mm(2), 48), steel), spinner);
  turntable.rotation.x = Math.PI / 2;
  turntable.position.z = Z_DISC - DISC_T / 2 - mm(1);
  const rubber = add(new THREE.Mesh(new THREE.TorusGeometry(mm(11), mm(0.9), 12, 48), blackPlastic), spinner);
  rubber.position.z = Z_DISC - DISC_T / 2 - mm(0.1);
  const chuck = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(7.3), mm(7.3), mm(5), 32), new THREE.MeshPhysicalMaterial({ color: 0xf4f6f8, roughness: 0.25, transmission: 0.5, thickness: mm(3) })), spinner);
  chuck.rotation.x = Math.PI / 2;
  chuck.position.z = Z_DISC + mm(1.5);
  for (let i = 0; i < 3; i++) {
    const ball = add(new THREE.Mesh(new THREE.SphereGeometry(mm(1.1), 12, 12), chrome), spinner);
    const a = (i / 3) * Math.PI * 2;
    ball.position.set(Math.cos(a) * mm(7.2), Math.sin(a) * mm(7.2), Z_DISC + mm(1.2));
  }
  // trilhos, fuso e o motorzinho do leitor
  const toWorld = (along: number, across: number) => new THREE.Vector3(axis.x * along + perp.x * across, DISC_Y + axis.y * along + perp.y * across, 0);
  const railLen = mm(58);
  const railMid = mm(40);
  const railGeo = new THREE.CylinderGeometry(mm(1.1), mm(1.1), railLen, 16);
  for (const across of [-mm(15), mm(15)]) {
    const rail = add(new THREE.Mesh(railGeo, brass));
    const c = toWorld(railMid, across);
    rail.position.set(c.x, c.y, Z_CHASSIS + mm(2.4));
    rail.rotation.z = RAIL_ANGLE - Math.PI / 2;
  }
  const thread = threadTexture();
  const screw = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(1.4), mm(1.4), railLen * 0.86, 20), new THREE.MeshPhysicalMaterial({ color: 0xc8ccd3, metalness: 1, roughness: 0.3, bumpMap: thread, bumpScale: 2 })));
  const sc = toWorld(railMid, -mm(8));
  screw.position.set(sc.x, sc.y, Z_CHASSIS + mm(2.4));
  screw.rotation.z = RAIL_ANGLE - Math.PI / 2;
  const sledMotor = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(5), mm(5), mm(12), 24), chrome));
  const smp = toWorld(railMid + railLen / 2 + mm(5), -mm(8));
  sledMotor.position.set(smp.x, smp.y, Z_CHASSIS + mm(3.2));
  sledMotor.rotation.z = RAIL_ANGLE - Math.PI / 2;
  const gear = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(4.5), mm(4.5), mm(1.6), 18), new THREE.MeshPhysicalMaterial({ color: 0xf2f2ee, roughness: 0.4 })));
  const gp = toWorld(railMid + railLen / 2 - mm(1), -mm(15));
  gear.position.set(gp.x, gp.y, Z_CHASSIS + mm(2.8));
  gear.rotation.x = Math.PI / 2;

  // leitor a laser (OPU): bloco preto, a lente com o tratamento azulado e o brilho do laser
  const sled = add(new THREE.Group());
  const sledBody = add(new THREE.Mesh(new RoundedBoxGeometry(mm(26), mm(36), mm(6), 3, mm(1.4)), blackPlastic), sled);
  sledBody.rotation.z = RAIL_ANGLE - Math.PI / 2;
  const actuator = add(new THREE.Mesh(new RoundedBoxGeometry(mm(11), mm(11), mm(3), 2, mm(1)), new THREE.MeshPhysicalMaterial({ color: 0x2a2c33, roughness: 0.4, metalness: 0.3 })), sled);
  actuator.position.z = mm(4);
  const lens = add(new THREE.Mesh(new THREE.SphereGeometry(mm(2.3), 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0xb8c4ff, metalness: 0, roughness: 0.02, transmission: 0.6, iridescence: 1, iridescenceIOR: 1.8, clearcoat: 1 })), sled);
  lens.rotation.x = Math.PI / 2;
  lens.position.z = mm(5.6);
  const laser = add(new THREE.Mesh(new THREE.CircleGeometry(mm(2.6), 24), new THREE.MeshBasicMaterial({ color: 0xff3b6b, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false })), sled);
  laser.position.z = mm(7.9);
  const coil = add(new THREE.Mesh(new THREE.TorusGeometry(mm(4.2), mm(0.5), 8, 24), brass), sled);
  coil.position.z = mm(5.1);
  const sledZ = Z_CHASSIS + mm(4);
  const sledPos = (radius: number) => toWorld(radius, 0).setZ(sledZ);

  // cabo flat do leitor até a placa (acompanha o leitor)
  const connector = new THREE.Vector3(-mm(52), mm(-30), onPcb + mm(2));
  const conn = add(new THREE.Mesh(new THREE.BoxGeometry(mm(16), mm(5), mm(3)), new THREE.MeshPhysicalMaterial({ color: 0xf2efe6, roughness: 0.5 })));
  conn.position.copy(connector);
  const flexCurve = (from: THREE.Vector3) =>
    new THREE.CatmullRomCurve3([
      from.clone().add(new THREE.Vector3(perp.x * mm(12), perp.y * mm(12), -mm(1))),
      from.clone().add(new THREE.Vector3(perp.x * mm(22) - axis.x * mm(6), perp.y * mm(22) - axis.y * mm(6), -mm(3))),
      new THREE.Vector3((from.x + connector.x) / 2, (from.y + connector.y) / 2 + mm(8), (from.z + connector.z) / 2 - mm(1)),
      connector.clone().add(new THREE.Vector3(mm(2), mm(4), mm(1))),
    ]);
  const flexGeo = ribbon(flexCurve(sledPos(PROGRAM_IN)), mm(11), 40);
  add(new THREE.Mesh(flexGeo, flex));

  // ───── disco ─────
  const discGroup = add(new THREE.Group()); // posição (troca de CD)
  discGroup.position.set(0, DISC_Y, Z_DISC);
  const discSpin = add(new THREE.Group(), discGroup);
  const discGeo = new THREE.CylinderGeometry(DISC_R, DISC_R, DISC_T, 128);
  const edgeMat = new THREE.MeshPhysicalMaterial({ color: 0xd8dde4, metalness: 0.2, roughness: 0.1, transmission: 0.8, thickness: DISC_T });
  const makeDiscMat = (tex: THREE.Texture) =>
    new THREE.MeshPhysicalMaterial({
      map: tex,
      alphaTest: 0.5,
      metalness: 0.3,
      roughness: 0.18,
      iridescence: 0.7,
      iridescenceIOR: 1.6,
      iridescenceThicknessRange: [200, 800],
      clearcoat: 0.5,
      clearcoatRoughness: 0.08,
    });
  let discMat = makeDiscMat(discTexture(null, ["#3a3f8f", "#f2ae2a"]));
  const disc = add(new THREE.Mesh(discGeo, [edgeMat, discMat, discMat]), discSpin);
  disc.rotation.x = Math.PI / 2;

  // ───── tampa de vidro (dobradiça na borda de baixo) ─────
  const hinge = add(new THREE.Group());
  hinge.position.set(0, LID.y - LID.h / 2, Z_FRONT + mm(1.6));
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xf4f8fb,
    metalness: 0,
    roughness: 0.02,
    transparent: true,
    opacity: 0.1,
    clearcoat: 0.4,
    clearcoatRoughness: 0.02,
    envMapIntensity: 0.8,
    specularIntensity: 0.6,
    depthWrite: false,
  });
  const lid = add(new THREE.Mesh(new RoundedBoxGeometry(LID.w, LID.h, LID.t, 4, mm(7)), glass), hinge);
  lid.position.set(0, LID.h / 2, 0);
  // filete fosco na borda da tampa (marca onde ela termina)
  const lidEdge = add(
    new THREE.Mesh(
      new THREE.RingGeometry(DISC_R + mm(2), DISC_R + mm(3), 96),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }),
    ),
    hinge,
  );
  lidEdge.position.set(0, LID.h / 2 + (DISC_Y - LID.y), LID.t / 2 + mm(0.05));
  // dobradiças
  for (const x of [-LID.w / 2 + mm(16), LID.w / 2 - mm(16)]) {
    const h = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(2), mm(2), mm(14), 16), chrome), hinge);
    h.rotation.z = Math.PI / 2;
    h.position.set(x, 0, 0);
  }

  // ───── visor (vidro preto com o tempo, o título e o VU) e o LED ─────
  const [lcdCanvas, lcdCtx] = canvas2d(512, 256);
  const lcdTex = texture(lcdCanvas);
  const lcd = add(
    new THREE.Mesh(
      new RoundedBoxGeometry(mm(54), mm(23), mm(1.6), 3, mm(1.6)),
      new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: lcdTex, emissiveMap: lcdTex, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.3, clearcoat: 0.25 }),
    ),
  );
  lcd.position.set(-W / 2 + mm(36), H / 2 - CROWN - mm(16), Z_FRONT + mm(0.4));
  const ledMat = new THREE.MeshBasicMaterial({ color: 0xff7a2f });
  const led = add(new THREE.Mesh(new THREE.SphereGeometry(mm(1.6), 16, 12), ledMat));
  led.position.set(lcd.position.x + mm(33), lcd.position.y + mm(6), Z_FRONT + mm(0.6));

  // ───── teclas, botão de volume e entradas na faixa de cima ─────
  const keyGeo = new RoundedBoxGeometry(mm(21), mm(9), mm(15), 3, mm(2.1));
  const keyMeshes = new Map<CdKey, THREE.Mesh>();
  const keyPress = new Map<CdKey, number>(); // 0..1, quanto a tecla está afundada
  const keyTop = H / 2 + mm(2);
  KEYS.forEach((k, i) => {
    const side = new THREE.MeshPhysicalMaterial({ color: 0xf2602a, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    const top = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: keyIcon(k), roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    // RoundedBox: grupos na ordem +x, -x, +y, -y, +z, -z; ícone em cima (+y), que a câmera vê
    const m = add(new THREE.Mesh(keyGeo, [side, side, top, side, side, side]));
    m.position.set(-W / 2 + mm(18) + i * mm(23), keyTop, 0);
    m.userData.key = k;
    keyMeshes.set(k, m);
    keyPress.set(k, 0);
  });
  const knob = add(new THREE.Mesh(knurledKnob(), chrome));
  knob.position.set(W / 2 - mm(18), H / 2 + mm(3), 0);
  knob.userData.knob = true;
  const jackMat = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.5 });
  for (const y of [H / 2 - mm(6), H / 2 - mm(13)]) {
    const j = add(new THREE.Mesh(new THREE.CylinderGeometry(mm(2.4), mm(2.4), mm(3), 24), jackMat));
    j.rotation.z = Math.PI / 2;
    j.position.set(W / 2 + mm(0.3), y, mm(2));
    const ring = add(new THREE.Mesh(new THREE.TorusGeometry(mm(2.9), mm(0.5), 8, 24), chrome));
    ring.rotation.y = Math.PI / 2;
    ring.position.set(W / 2 + mm(0.6), y, mm(2));
  }

  // sombra de contato: uma elipse desfocada no chão
  const [shadowCanvas, sg] = canvas2d(256, 256);
  const grad = sg.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, "rgba(0,0,0,0.55)");
  grad.addColorStop(0.5, "rgba(0,0,0,0.22)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  sg.fillStyle = grad;
  sg.fillRect(0, 0, 256, 256);
  const shadowPlane = add(new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.5), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false })), rig);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -H / 2 - 0.1;

  // ───── estado e animação ─────
  let playing = false;
  let spinSpeed = 0;
  let lidOpen = 1; // 0 fechada, 1 aberta (começa aberta: nada tocando)
  let volume = 0.9;
  let knobAngle = volume * Math.PI * 1.5;
  let time = 0;
  let duration = 0;
  let title = "";
  let artist = "";
  let trackId = "";
  let swap: { t: number; tex: THREE.Texture | null } | null = null;
  let pendingTex: THREE.Texture | null = null;
  let drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
  let knobDrag: { y: number; volume: number } | null = null;
  let userYaw = 0;
  let userPitch = 0;
  let marquee = 0;
  let lcdWait = 0;
  let level = 0;
  let sledRadius = PROGRAM_IN;
  let flexWait = 0;
  let last = performance.now();
  let elapsed = 0;
  let raf = 0;
  let disposed = false;

  function drawLcd(dt: number) {
    lcdWait += dt;
    if (lcdWait < 1 / 24) return;
    dt = lcdWait;
    lcdWait = 0;
    const g = lcdCtx;
    g.fillStyle = "#07090c";
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = "#ff8a3d";
    g.shadowColor = "#ff6a1a";
    g.shadowBlur = 12;
    g.font = "600 92px 'Geist Mono Variable', ui-monospace, monospace";
    g.textBaseline = "middle";
    g.fillText(fmt(time), 24, 86);
    g.font = "500 28px 'Geist Mono Variable', ui-monospace, monospace";
    g.fillStyle = "rgba(255,138,61,0.75)";
    g.fillText(duration ? `/ ${fmt(duration)}` : "", 290, 98);
    // VU: 14 barras seguindo o nível do som
    const bars = 14;
    for (let i = 0; i < bars; i++) {
      const on = i / bars < (playing ? level * 1.15 : 0);
      g.fillStyle = on ? (i > bars * 0.8 ? "#ffd166" : "#ff8a3d") : "rgba(255,138,61,0.14)";
      g.fillRect(24 + i * 22, 140, 16, 14);
    }
    const text = `${title}${artist ? "  ·  " + artist : ""}     `;
    g.font = "500 34px 'Geist Variable', system-ui, sans-serif";
    const w = g.measureText(text).width;
    marquee = w > 460 ? (marquee + dt * 40) % w : 0;
    g.save();
    g.beginPath();
    g.rect(20, 172, 472, 70);
    g.clip();
    g.fillStyle = "#ff8a3d";
    g.fillText(text, 24 - marquee, 206);
    if (w > 460) g.fillText(text, 24 - marquee + w, 206);
    g.restore();
    g.shadowBlur = 0;
    g.fillStyle = playing ? "#ff8a3d" : "rgba(255,138,61,0.35)";
    if (playing) {
      g.beginPath();
      g.moveTo(462, 66);
      g.lineTo(486, 86);
      g.lineTo(462, 106);
      g.fill();
    } else {
      g.fillRect(460, 68, 8, 36);
      g.fillRect(476, 68, 8, 36);
    }
    lcdTex.needsUpdate = true;
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, r.width);
    const h = Math.max(1, r.height);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const fitH = H + mm(70);
    const fitW = W + mm(75);
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    camera.position.z = Math.max(fitH / 2 / Math.tan(vFov / 2), fitW / 2 / (Math.tan(vFov / 2) * camera.aspect));
    camera.updateProjectionMatrix();
  }
  const ro = new win.ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  function frame() {
    if (disposed) return;
    raf = win.requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    elapsed += dt;
    const t = elapsed;
    const still = opts.reducedMotion;

    if (!drag) {
      userYaw = damp(userYaw, 0, 1.2, dt);
      userPitch = damp(userPitch, 0, 1.2, dt);
    }
    rig.rotation.y = (still ? 0 : Math.sin(t * 0.32) * 0.32) + userYaw;
    rig.rotation.x = (still ? 0 : Math.sin(t * 0.21) * 0.04) - 0.08 + userPitch;
    rig.position.y = still ? 0 : Math.sin(t * 0.5) * 0.015;

    // nível do som (com o motor de áudio) ou um brilho fixo
    const raw = playing ? (opts.level ? opts.level() : 0.45) : 0;
    level = damp(level, raw, raw > level ? 18 : 5, dt);

    // CD: gira tocando, desacelera ao pausar
    spinSpeed = damp(spinSpeed, still || !playing || swap ? 0 : SPIN, playing ? 1.6 : 1.1, dt);
    const turn = spinSpeed * dt;
    discSpin.rotation.z -= turn;
    spinner.rotation.z -= turn;

    // tampa: fecha tocando, abre pausada (e na troca de CD)
    lidOpen = damp(lidOpen, playing && !swap ? 0 : 1, 4, dt);
    hinge.rotation.x = lidOpen * 0.6;

    // leitor: do raio 25 ao 58 mm conforme a música avança; pausado ou trocando, volta ao início
    const progress = duration > 0 ? clamp(time / duration, 0, 1) : 0;
    const targetR = playing && !swap ? PROGRAM_IN + (PROGRAM_OUT - PROGRAM_IN) * progress : PROGRAM_IN;
    const prevR = sledRadius;
    sledRadius = damp(sledRadius, targetR, playing ? 3 : 1.2, dt);
    sled.position.copy(sledPos(sledRadius));
    screw.rotation.y += (sledRadius - prevR) * 900; // o fuso gira quando o leitor anda
    flexWait += dt;
    if (flexWait > 0.08 && Math.abs(sledRadius - prevR) > 1e-6) {
      flexWait = 0;
      ribbon(flexCurve(sled.position), mm(11), 40, flexGeo);
    }
    (laser.material as THREE.MeshBasicMaterial).opacity = playing ? 0.35 + level * 0.6 : 0.08;
    laser.scale.setScalar(0.8 + level * 0.5);
    ledMat.color.setRGB(1, 0.48 * (0.4 + level * 0.6), 0.18 * (0.4 + level * 0.6)).multiplyScalar(playing ? 0.6 + level * 0.8 : 0.25);

    // troca de CD: sai para cima e para fora, entra o novo de baixo
    if (swap) {
      swap.t += dt / (still ? 0.4 : 1.4);
      const p = swap.t;
      if (p < 0.45) {
        const k = easeInOut(p / 0.45);
        discGroup.position.set(k * 0.15, DISC_Y + k * 0.9, Z_DISC + k * 0.35);
        discGroup.rotation.z = k * 0.6;
      } else {
        if (swap.tex) {
          discMat.map?.dispose();
          discMat.dispose();
          discMat = makeDiscMat(swap.tex);
          disc.material = [edgeMat, discMat, discMat];
          swap.tex = null;
        }
        const k = 1 - easeInOut(clamp((p - 0.45) / 0.55, 0, 1));
        discGroup.position.set(-k * 0.2, DISC_Y - k * 0.9, Z_DISC + k * 0.35);
        discGroup.rotation.z = -k * 0.6;
      }
      if (p >= 1) {
        discGroup.position.set(0, DISC_Y, Z_DISC);
        discGroup.rotation.z = 0;
        swap = null;
        if (pendingTex) {
          swap = { t: 0, tex: pendingTex };
          pendingTex = null;
        }
      }
    }

    // teclas voltam como mola; o play fica levemente afundado tocando
    for (const [k, m] of keyMeshes) {
      const next = damp(keyPress.get(k)!, k === "play" && playing ? 0.35 : 0, 9, dt);
      keyPress.set(k, next);
      m.position.y = keyTop - next * mm(4);
    }

    knobAngle = damp(knobAngle, volume * Math.PI * 1.5, 10, dt);
    knob.rotation.y = -knobAngle;

    drawLcd(dt);
    renderer.render(scene, camera);
  }

  // ───── interação: teclas, botão de volume e girar o aparelho ─────
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pick = (x: number, y: number, objects: THREE.Object3D[]) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(objects, false)[0]?.object ?? null;
  };
  const targets = [...keyMeshes.values(), knob];
  const onDown = (e: PointerEvent) => {
    const obj = pick(e.clientX, e.clientY, targets);
    canvas.setPointerCapture(e.pointerId);
    if (obj?.userData.key) {
      const k = obj.userData.key as CdKey;
      keyPress.set(k, 1);
      opts.onKey(k);
      return;
    }
    if (obj?.userData.knob) {
      knobDrag = { y: e.clientY, volume };
      return;
    }
    drag = { x: e.clientX, y: e.clientY, yaw: userYaw, pitch: userPitch };
  };
  const onMove = (e: PointerEvent) => {
    if (knobDrag) {
      volume = clamp(knobDrag.volume + (knobDrag.y - e.clientY) / 200, 0, 1);
      opts.onVolume(volume);
      return;
    }
    if (drag) {
      userYaw = clamp(drag.yaw + (e.clientX - drag.x) / 220, -1.1, 1.1);
      userPitch = clamp(drag.pitch + (e.clientY - drag.y) / 400, -0.45, 0.45);
      return;
    }
    canvas.style.cursor = pick(e.clientX, e.clientY, targets) ? "pointer" : "grab";
  };
  const onUp = () => {
    drag = null;
    knobDrag = null;
  };
  const onWheel = (e: WheelEvent) => {
    if (!pick(e.clientX, e.clientY, [knob])) return;
    e.preventDefault();
    volume = clamp(volume - Math.sign(e.deltaY) * 0.05, 0, 1);
    opts.onVolume(volume);
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  raf = win.requestAnimationFrame(frame);
  const loader = new THREE.ImageLoader();

  return {
    setPlaying(p) {
      playing = p;
    },
    setTrack(track) {
      if (track.id === trackId) return;
      const first = trackId === "";
      trackId = track.id;
      title = track.title;
      artist = track.artist;
      const apply = (img: HTMLImageElement | null) => {
        if (disposed || trackId !== track.id) return;
        const tex = discTexture(img, track.colors);
        if (first) {
          discMat.map?.dispose();
          discMat.dispose();
          discMat = makeDiscMat(tex);
          disc.material = [edgeMat, discMat, discMat];
        } else if (swap) {
          pendingTex = tex;
        } else {
          swap = { t: 0, tex };
        }
      };
      if (track.cover) loader.load(track.cover, apply, undefined, () => apply(null));
      else apply(null);
    },
    setTime(t, d) {
      time = t;
      duration = d;
    },
    setVolume(v) {
      if (!knobDrag) volume = v;
    },
    press(k) {
      keyPress.set(k, 1);
    },
    dispose() {
      disposed = true;
      win.cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) {
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
          mat.dispose();
        }
      });
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
