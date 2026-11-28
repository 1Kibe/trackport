// Toca-CDs em 3D (three.js) da tela "Tocando agora". Modelo procedural, sem arquivos externos
// (funciona offline): corpo de alumínio escovado, tampa de vidro com dobradiça embaixo, CD com a
// capa da música, visor com o tempo, cinco teclas laranja e o botão de volume serrilhado.
//
// Comportamento: o aparelho balança devagar para os lados; tocando, o CD gira e a tampa fecha;
// pausado, a tampa abre e o CD desacelera até parar; trocando de música, o CD sai e entra outro.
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
}

// medidas do aparelho (unidades da cena)
const W = 1.0;
const H = 1.28;
const D = 0.16;
const DISC_R = 0.4;
const DISC_Y = -0.1;
const LID = { w: 0.92, h: 0.98, t: 0.022, y: -0.11 };
const SPIN = Math.PI * 2 * 0.9; // rad/s tocando (bem mais lento que um CD de verdade: fica legível)

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const damp = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function fmt(s: number) {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

/** Ruído fino em listras horizontais: o "escovado" do alumínio (cor e rugosidade). */
function brushedTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d")!;
  g.fillStyle = "#c9ccd1";
  g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y++) {
    const v = 190 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v + 2},${v + 6},${0.25 + Math.random() * 0.35})`;
    g.fillRect(0, y, 512, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Rótulo do CD: prata espelhada, a capa num anel e o furo transparente no meio. */
function discTexture(img: HTMLImageElement | null, colors: [string, string]): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const r = S / 2;
  g.translate(r, r);
  // prata com faixas radiais suaves (o arco-íris vem da iridescência do material)
  const silver = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
  silver.addColorStop(0, "#e9ecf2");
  silver.addColorStop(0.55, "#b9bec8");
  silver.addColorStop(1, "#dfe3ea");
  g.fillStyle = silver;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  // capa: anel entre 40% e 93% do raio
  g.save();
  g.beginPath();
  g.arc(0, 0, r * 0.93, 0, Math.PI * 2);
  g.arc(0, 0, r * 0.4, 0, Math.PI * 2, true);
  g.clip();
  if (img) {
    g.drawImage(img, -r * 0.93, -r * 0.93, r * 1.86, r * 1.86);
  } else {
    const grad = g.createLinearGradient(-r, -r, r, r);
    grad.addColorStop(0, colors[0]);
    grad.addColorStop(1, colors[1]);
    g.fillStyle = grad;
    g.fillRect(-r, -r, S, S);
  }
  g.restore();
  // anel de acabamento por cima da capa
  g.strokeStyle = "rgba(255,255,255,0.35)";
  g.lineWidth = 3;
  g.beginPath();
  g.arc(0, 0, r * 0.93, 0, Math.PI * 2);
  g.stroke();
  // miolo transparente (alpha 0 vira furo com alphaTest)
  g.globalCompositeOperation = "destination-out";
  g.beginPath();
  g.arc(0, 0, r * 0.15, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function keyIcon(key: CdKey): THREE.CanvasTexture {
  // a face da frente da tecla tem proporção 0.14 x 0.06
  const c = document.createElement("canvas");
  c.width = 280;
  c.height = 120;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f4642a";
  g.fillRect(0, 0, 280, 120);
  g.fillStyle = "#2a1208";
  g.translate(140, 60);
  g.scale(0.9, 0.9);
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
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Botão serrilhado: cilindro com sulcos verticais. */
function knurledKnob(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.075, 0.075, 0.13, 96, 1, false);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const rad = Math.hypot(v.x, v.z);
    if (rad > 0.07) {
      const a = Math.atan2(v.z, v.x);
      const k = 1 - 0.06 * (0.5 + 0.5 * Math.cos(a * 40));
      pos.setXYZ(i, v.x * k, v.y, v.z * k);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

export function createCdPlayer(canvas: HTMLCanvasElement, opts: Options): CdPlayer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  // a janela do canvas: pode ser a do mini player (Picture-in-Picture), não a principal
  const win = (canvas.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  renderer.setPixelRatio(Math.min(win.devicePixelRatio, 2));
  // Neutral mantém o laranja das teclas e as cores da capa (o AgX desbotava)
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  // ambiente mais fraco e girado: as luzes do "estúdio" não ficam bem atrás da câmera (de frente,
  // o alumínio e o vidro refletiam tudo branco)
  scene.environmentIntensity = 0.6;
  scene.environmentRotation.set(0, Math.PI * 0.62, 0);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  camera.position.set(0, 0.05, 3.3);
  camera.lookAt(0, 0, 0);

  // luz principal de cima e de lado, não de frente
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(2.6, 3.2, 0.9);
  const rim = new THREE.DirectionalLight(0xb9c6ff, 0.5);
  rim.position.set(-2.5, 1.2, -1.5);
  scene.add(key, rim, new THREE.AmbientLight(0xffffff, 0.3));

  // tudo que balança fica neste grupo
  const rig = new THREE.Group();
  scene.add(rig);
  const device = new THREE.Group();
  rig.add(device);

  // ───── corpo ─────
  const brushed = brushedTexture();
  brushed.repeat.set(1, 3);
  const aluminum = new THREE.MeshPhysicalMaterial({
    color: 0xbfc4cc,
    metalness: 1,
    roughness: 0.42,
    roughnessMap: brushed,
    map: brushed,
    envMapIntensity: 0.85,
  });
  const body = new THREE.Mesh(new RoundedBoxGeometry(W, H, D, 6, 0.06), aluminum);
  device.add(body);

  // poço do CD: disco escuro levemente rebaixado atrás do CD
  const well = new THREE.Mesh(
    new THREE.CylinderGeometry(DISC_R + 0.03, DISC_R + 0.03, 0.01, 96),
    new THREE.MeshPhysicalMaterial({ color: 0x9ea3ab, metalness: 1, roughness: 0.22 }),
  );
  well.rotation.x = Math.PI / 2;
  well.position.set(0, DISC_Y, D / 2 + 0.001);
  device.add(well);

  // visor (vidro preto com o tempo e o título)
  const lcdCanvas = document.createElement("canvas");
  lcdCanvas.width = 512;
  lcdCanvas.height = 256;
  const lcdTex = new THREE.CanvasTexture(lcdCanvas);
  lcdTex.colorSpace = THREE.SRGBColorSpace;
  const lcd = new THREE.Mesh(
    new RoundedBoxGeometry(0.34, 0.15, 0.012, 3, 0.012),
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: lcdTex, emissiveMap: lcdTex, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.3, clearcoat: 0.25 }),
  );
  lcd.position.set(-0.27, H / 2 - 0.16, D / 2 + 0.004);
  device.add(lcd);

  // ───── teclas ─────
  const keyGeo = new RoundedBoxGeometry(0.14, 0.06, 0.1, 3, 0.014);
  const keyMeshes = new Map<CdKey, THREE.Mesh>();
  const keyPress = new Map<CdKey, number>(); // 0..1, quanto a tecla está afundada
  KEYS.forEach((k, i) => {
    const icon = keyIcon(k);
    const side = new THREE.MeshPhysicalMaterial({ color: 0xf2602a, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    const top = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: icon, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    // RoundedBox: grupos na ordem +x, -x, +y, -y, +z, -z; ícone na frente (+z)
    const m = new THREE.Mesh(keyGeo, [side, side, side, side, top, side]);
    m.position.set(-0.36 + i * 0.152, H / 2 + 0.012, 0.0);
    m.userData.key = k;
    device.add(m);
    keyMeshes.set(k, m);
    keyPress.set(k, 0);
  });

  // ───── botão de volume ─────
  const knob = new THREE.Mesh(knurledKnob(), new THREE.MeshPhysicalMaterial({ color: 0xe8eaee, metalness: 1, roughness: 0.25 }));
  knob.position.set(W / 2 - 0.12, H / 2 + 0.02, 0);
  knob.userData.knob = true;
  device.add(knob);

  // entradas de fone na lateral
  const jackMat = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.5 });
  for (const y of [0.42, 0.34]) {
    const j = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.02, 24), jackMat);
    j.rotation.z = Math.PI / 2;
    j.position.set(W / 2 + 0.002, y, 0.02);
    device.add(j);
  }

  // ───── CD ─────
  const discGroup = new THREE.Group(); // posição (troca de CD)
  discGroup.position.set(0, DISC_Y, D / 2 + 0.016);
  device.add(discGroup);
  const discSpin = new THREE.Group(); // giro
  discGroup.add(discSpin);
  const discGeo = new THREE.CylinderGeometry(DISC_R, DISC_R, 0.006, 128);
  // a tampa do cilindro recebe o rótulo; o UV do topo é planar (centro em 0.5, 0.5)
  const edgeMat = new THREE.MeshPhysicalMaterial({ color: 0xcfd3da, metalness: 1, roughness: 0.2 });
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
  const disc = new THREE.Mesh(discGeo, [edgeMat, discMat, discMat]);
  disc.rotation.x = Math.PI / 2;
  discSpin.add(disc);
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 0.03, 48),
    new THREE.MeshPhysicalMaterial({ color: 0xf0f2f5, metalness: 1, roughness: 0.15 }),
  );
  hub.rotation.x = Math.PI / 2;
  hub.position.z = -0.004;
  discGroup.add(hub);

  // ───── tampa de vidro (dobradiça na borda de baixo) ─────
  const hinge = new THREE.Group();
  hinge.position.set(0, LID.y - LID.h / 2, D / 2 + 0.035);
  device.add(hinge);
  // vidro claro: quase transparente, com reflexo do ambiente (transmission ficava cinza sobre o
  // fundo transparente do canvas)
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xf4f8fb,
    metalness: 0,
    roughness: 0.02,
    transparent: true,
    opacity: 0.08,
    clearcoat: 0.4,
    clearcoatRoughness: 0.02,
    envMapIntensity: 0.7,
    specularIntensity: 0.6,
    depthWrite: false,
  });
  const lid = new THREE.Mesh(new RoundedBoxGeometry(LID.w, LID.h, LID.t, 4, 0.05), glass);
  lid.position.set(0, LID.h / 2, 0);
  hinge.add(lid);

  // sombra de contato: uma elipse desfocada no chão (mais macia e mais leve que um mapa de sombras)
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = shadowCanvas.height = 256;
  const sg = shadowCanvas.getContext("2d")!;
  const grad = sg.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, "rgba(0,0,0,0.55)");
  grad.addColorStop(0.5, "rgba(0,0,0,0.22)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  sg.fillStyle = grad;
  sg.fillRect(0, 0, 256, 256);
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 0.5),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }),
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -H / 2 - 0.1;
  rig.add(shadowPlane);

  // ───── estado e animação ─────
  let playing = false;
  let spinSpeed = 0; // rad/s atual (acelera e desacelera)
  let lidOpen = 1; // 0 fechada, 1 aberta (começa aberta: nada tocando)
  let volume = 0.9;
  let knobAngle = volume * Math.PI * 1.5;
  let time = 0;
  let duration = 0;
  let title = "";
  let artist = "";
  let trackId = "";
  let swap: { t: number; tex: THREE.Texture | null } | null = null; // troca de CD em andamento
  let pendingTex: THREE.Texture | null = null;
  let drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
  let knobDrag: { y: number; volume: number } | null = null;
  let userYaw = 0;
  let userPitch = 0;
  let marquee = 0;
  let lcdWait = 0; // o visor é redesenhado a ~24 quadros por segundo, não em todo quadro
  let last = performance.now();
  let elapsed = 0;
  let raf = 0;
  let disposed = false;

  function drawLcd(dt: number) {
    lcdWait += dt;
    if (lcdWait < 1 / 24) return;
    dt = lcdWait;
    lcdWait = 0;
    const g = lcdCanvas.getContext("2d")!;
    g.fillStyle = "#07090c";
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = "#ff8a3d";
    g.shadowColor = "#ff6a1a";
    g.shadowBlur = 12;
    g.font = "600 96px 'Geist Mono Variable', ui-monospace, monospace";
    g.textBaseline = "middle";
    g.fillText(fmt(time), 28, 92);
    g.font = "500 30px 'Geist Mono Variable', ui-monospace, monospace";
    g.fillStyle = "rgba(255,138,61,0.75)";
    g.fillText(duration ? `/ ${fmt(duration)}` : "", 300, 104);
    // título rolando
    const text = `${title}${artist ? "  ·  " + artist : ""}     `;
    g.font = "500 36px 'Geist Variable', system-ui, sans-serif";
    const w = g.measureText(text).width;
    marquee = w > 460 ? (marquee + dt * 40) % w : 0;
    g.save();
    g.beginPath();
    g.rect(24, 160, 464, 70);
    g.clip();
    g.fillStyle = "#ff8a3d";
    g.fillText(text, 28 - marquee, 196);
    if (w > 460) g.fillText(text, 28 - marquee + w, 196);
    g.restore();
    g.shadowBlur = 0;
    // indicador tocando/pausado
    g.fillStyle = playing ? "#ff8a3d" : "rgba(255,138,61,0.35)";
    if (playing) {
      g.beginPath();
      g.moveTo(470, 72);
      g.lineTo(492, 92);
      g.lineTo(470, 112);
      g.fill();
    } else {
      g.fillRect(468, 74, 8, 36);
      g.fillRect(484, 74, 8, 36);
    }
    lcdTex.needsUpdate = true;
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, r.width);
    const h = Math.max(1, r.height);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // o aparelho inteiro cabe na largura e na altura
    const fitH = 1.75;
    const fitW = 1.5;
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const distH = fitH / 2 / Math.tan(vFov / 2);
    const distW = fitW / 2 / (Math.tan(vFov / 2) * camera.aspect);
    camera.position.z = Math.max(distH, distW);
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

    // balanço lento para os lados (e o que o usuário arrastou, voltando devagar)
    if (!drag) {
      userYaw = damp(userYaw, 0, 1.2, dt);
      userPitch = damp(userPitch, 0, 1.2, dt);
    }
    const sway = still ? 0 : Math.sin(t * 0.32) * 0.32;
    rig.rotation.y = sway + userYaw;
    rig.rotation.x = (still ? 0 : Math.sin(t * 0.21) * 0.04) - 0.06 + userPitch;
    rig.position.y = still ? 0 : Math.sin(t * 0.5) * 0.015;

    // CD: gira tocando, desacelera ao pausar
    const target = playing && !swap ? SPIN : 0;
    spinSpeed = damp(spinSpeed, still ? 0 : target, playing ? 1.6 : 1.1, dt);
    discSpin.rotation.z -= spinSpeed * dt;

    // tampa: fecha tocando, abre pausada (e na troca de CD)
    const lidTarget = playing && !swap ? 0 : 1;
    lidOpen = damp(lidOpen, lidTarget, 4, dt);
    hinge.rotation.x = lidOpen * 0.62;

    // troca de CD: sai para cima e para fora, entra o novo de baixo
    if (swap) {
      swap.t += dt / (still ? 0.4 : 1.4);
      const p = swap.t;
      if (p < 0.45) {
        const k = easeInOut(p / 0.45);
        discGroup.position.set(k * 0.15, DISC_Y + k * 0.9, D / 2 + 0.016 + k * 0.35);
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
        discGroup.position.set(-k * 0.2, DISC_Y - k * 0.9, D / 2 + 0.016 + k * 0.35);
        discGroup.rotation.z = -k * 0.6;
      }
      if (p >= 1) {
        discGroup.position.set(0, DISC_Y, D / 2 + 0.016);
        discGroup.rotation.z = 0;
        swap = null;
        if (pendingTex) {
          swap = { t: 0, tex: pendingTex };
          pendingTex = null;
        }
      }
    }

    // teclas voltam como mola
    for (const [k, m] of keyMeshes) {
      const v = keyPress.get(k)!;
      const pressedDown = k === "play" && playing ? 0.35 : 0; // play fica levemente afundada tocando
      const next = damp(v, pressedDown, 9, dt);
      keyPress.set(k, next);
      m.position.y = H / 2 + 0.012 - next * 0.03;
    }

    // volume
    knobAngle = damp(knobAngle, volume * Math.PI * 1.5, 10, dt);
    knob.rotation.y = -knobAngle;

    drawLcd(dt);
    renderer.render(scene, camera);
  }

  // ───── interação: teclas, botão de volume e girar o aparelho ─────
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const found = ray.intersectObjects([...keyMeshes.values(), knob], false)[0];
    return found?.object ?? null;
  };
  const onDown = (e: PointerEvent) => {
    const obj = hit(e);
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
      const v = clamp(knobDrag.volume + (knobDrag.y - e.clientY) / 200, 0, 1);
      volume = v;
      opts.onVolume(v);
      return;
    }
    if (drag) {
      userYaw = clamp(drag.yaw + (e.clientX - drag.x) / 220, -0.9, 0.9);
      userPitch = clamp(drag.pitch + (e.clientY - drag.y) / 400, -0.35, 0.35);
      return;
    }
    const obj = hit(e);
    canvas.style.cursor = obj ? "pointer" : "grab";
  };
  const onUp = () => {
    drag = null;
    knobDrag = null;
  };
  const onWheel = (e: WheelEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (!ray.intersectObject(knob, false).length) return;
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
