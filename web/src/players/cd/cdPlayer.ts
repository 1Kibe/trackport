// CD player: o mesmo disco do Só o CD dentro do aparelho translúcido dos mockups, com o plástico na cor da capa
// (capa quase sem cor: fumê). O corpo e a tampa são desenhados pelo three.js (device.ts) em duas imagens que só
// se refazem quando algo muda (inclinação, tampa, tecla, cor, o disco subindo); parado ou tocando, cada quadro
// é só o disco, o visor e o quadro final, nas mesmas passadas do Só o CD (discStage.ts). As teclas funcionam
// (pedem à página: tocar/pausar, anterior, próxima, parar) e a tampa abre com um clique nela ou no disco.
import * as THREE from "three";
import { playerRenderer } from "../three/warm";
import type { DiscLoop, DiscParams, DiscSignal } from "../../nowplaying/discLoop";
import { refineBudget } from "../../nowplaying/discPace";
import { frameFit, STAGE_FRAMES } from "../frames";
import { imageTexture, yieldTask } from "../gl";
import type { RGB } from "../palette";
import { Device, type DeviceColors, deviceColors, type DeviceKey, KEYS, mixDeviceColors } from "./device";
import { drawScreen, SCREEN_H, SCREEN_W, screenText } from "./deviceArt";
import { type CoverPixels, createDiscStage, discCamera, type DiscColors, discColors, mixDiscColors, roomLights, type StageOptions } from "./discStage";

/** Distância da câmera (mm): a perspectiva da foto do mockup no computador. */
export const CAMERA_MM = 760;
/** A tampa aberta (rad). */
export const LID_OPEN = 1.45;
/** Quanto o disco sobe na troca de música (mm). */
export const RISE = 58;
/** A troca de música: a tampa abre, o disco sobe virando, volta com a música nova e a tampa fecha. */
export const SWAP_SECONDS = 1.55;

/**
 * O pedaço do canvas que o aparelho pode ocupar (unidade: o raio do disco, a partir do centro dele): com a
 * tampa aberta e o disco no alto, inclinado até o limite, ele chega a 1,68 / 1,84 / 2,86 / 1,6 (esquerda,
 * direita, cima, baixo); a sobra é a borda suavizada. As imagens do aparelho têm só esse pedaço.
 */
export const DEVICE_BOX = { left: 1.75, right: 1.9, top: 2.95, bottom: 1.7 };

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const smooth = (a: number, b: number, t: number) => {
  const k = clamp01((t - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** A troca de música em cada instante `t` (0 a 1): quanto a tampa abre (0 a 1), quanto o disco sobe (mm) e as meias voltas dele. */
export const swapOpen = (t: number) => smooth(0, 0.26, t) - smooth(0.74, 1, t);
export const swapRise = (t: number) => RISE * (smooth(0.13, 0.4, t) - smooth(0.6, 0.87, t));
export const swapTurn = (t: number) => 2 * easeInOut(clamp01((t - 0.26) / 0.48));

/**
 * A pose do aparelho (deitado para trás, com a frente à mostra; segue o ponteiro) e a da luz. A luz fica parada
 * enquanto o disco gira: ela passeava com o giro, e cada quadro tocando mudava a luz da imagem inteira. Parada,
 * só o disco muda, e o desenho se refaz só na área dele (discStage.ts, `region`).
 */
export function devicePose(p: Pick<DiscParams, "tilt">) {
  // tilt[1] do laço é positivo com o ponteiro em cima (o mockup usa o contrário)
  const device = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.63 - p.tilt[1] * 0.34, 0.035 + p.tilt[0] * 0.42, 0.012, "XYZ"));
  const light = device.clone().multiply(device).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0.2, 0)));
  return { device, light };
}

/** Altura das peças que giram com o disco acima dele (o eixo e as esferas), em mm, com folga. */
const SPINDLE_MM = 14;

/**
 * O retângulo do canvas (em pixels, origem embaixo, como o scissor do WebGL) em que cabem o disco, o eixo em cima
 * dele e as esferas, na pose de agora, com folga para a borda e o brilho do plástico. `o`, `x`, `y`, `z`: o centro e os
 * eixos do disco (mm); `ray` e `camZ`: a câmera (discCamera).
 */
export function discRegion(o: readonly number[], x: readonly number[], y: readonly number[], z: readonly number[], ray: readonly number[], camZ: number, w: number, h: number): [number, number, number, number] {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  const R = 61; // o raio do disco (60 mm) e a borda
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * 2 * Math.PI;
    const c = (Math.cos(a) * R) / Math.cos(Math.PI / 32); // o polígono por fora do círculo
    const s = (Math.sin(a) * R) / Math.cos(Math.PI / 32);
    for (const lift of [-4, SPINDLE_MM]) {
      const px = o[0] + c * x[0] + s * y[0] + lift * z[0];
      const py = o[1] + c * x[1] + s * y[1] + lift * z[1];
      const pz = o[2] + c * x[2] + s * y[2] + lift * z[2] - camZ;
      const depth = Math.max(1e-3, -pz);
      // o inverso do raio do shader: rd = ((ndc + ray.zw) * ray.xy, -1)
      const nx = px / depth / ray[0] - ray[2];
      const ny = py / depth / ray[1] - ray[3];
      const sx = ((nx + 1) / 2) * w;
      const sy = ((ny + 1) / 2) * h;
      x0 = Math.min(x0, sx);
      y0 = Math.min(y0, sy);
      x1 = Math.max(x1, sx);
      y1 = Math.max(y1, sy);
    }
  }
  const m = 0.02 * Math.max(w, h) + 4;
  const left = Math.max(0, Math.floor(x0 - m));
  const bottom = Math.max(0, Math.floor(y0 - m));
  const right = Math.min(w, Math.ceil(x1 + m));
  const top = Math.min(h, Math.ceil(y1 + m));
  return [left, bottom, Math.max(0, right - left), Math.max(0, top - bottom)];
}

/** Os eixos do aparelho (x: para a direita; y: para o fundo; z: para cima). */
export interface DeviceAxes {
  dx: THREE.Vector3;
  dy: THREE.Vector3;
  dz: THREE.Vector3;
}

export function deviceAxes(q: THREE.Quaternion): DeviceAxes {
  const dx = new THREE.Vector3();
  const dy = new THREE.Vector3();
  const dz = new THREE.Vector3();
  new THREE.Matrix4().makeRotationFromQuaternion(q).extractBasis(dx, dy, dz);
  return { dx, dy, dz };
}

export type DevicePart = DeviceKey | "open" | "disc";

/**
 * O que está embaixo do ponteiro (x, y na unidade do quadro: o raio do disco, a partir do centro dele, y para
 * baixo): uma tecla, o canto que abre a tampa, o disco ou nada.
 */
export function devicePart(x: number, y: number, a: DeviceAxes, distance = CAMERA_MM): DevicePart | null {
  // o raio da câmera que passa pelo ponto (a câmera fica em z = distance, olhando para o centro do disco)
  const ro = new THREE.Vector3(0, 0, distance);
  const rd = new THREE.Vector3((x * 60) / distance, (-y * 60) / distance, -1);
  const L = (v: THREE.Vector3) => [a.dx.dot(v), a.dy.dot(v), a.dz.dot(v)];
  const o = L(ro);
  const d = L(rd);
  // as teclas ficam na frente, no plano y = -86,4
  const tf = (-86.4 - o[1]) / d[1];
  if (tf > 0) {
    const fx = o[0] + d[0] * tf;
    const fz = o[2] + d[2] * tf;
    for (const [name, [w, h, cx, cz]] of Object.entries(KEYS)) if (Math.abs(fx - cx) < w / 2 && Math.abs(fz - cz) < h / 2) return name as DeviceKey;
  }
  // em cima: o triângulo que abre a tampa e o disco
  const tt = (3 - o[2]) / d[2];
  const px = o[0] + d[0] * tt;
  const py = o[1] + d[1] * tt;
  if (px < 69.5 && py > -79.5 && py < -79.5 + ((px - 25.3) * 36.1) / 44.2) return "open";
  return Math.hypot(px, py) < 62 ? "disc" : null;
}

/** O que cada tecla pede à página. */
export const KEY_SIGNAL: Record<DeviceKey, Extract<DiscSignal, { key: unknown }>["key"]> = { play: "toggle", prev: "prev", next: "next", stop: "stop" };

/** A cor dos números acesos: a do centro do disco, clareada. */
export function litColor(center: RGB): RGB {
  const q = Math.max(center[0], center[1], center[2], 0.05);
  return [0.25 + (0.75 * center[0]) / q, 0.25 + (0.75 * center[1]) / q, 0.25 + (0.75 * center[2]) / q];
}

/** As cores de uma capa no CD player: as do disco e as do aparelho. */
export interface PlayerColors extends DiscColors {
  device: DeviceColors;
}

export function playerColors(groups: CoverPixels, center: CoverPixels): PlayerColors {
  const disc = discColors(groups, center);
  return { ...disc, device: deviceColors(disc.ink, disc.center) };
}

export const mixPlayerColors = (a: PlayerColors, b: PlayerColors, t: number): PlayerColors => ({ ...mixDiscColors(a, b, t), device: mixDeviceColors(a.device, b.device, t) });

/** O pedaço do canvas do aparelho, em pixels (x, y, largura, altura; y de baixo para cima). */
export function deviceBox(w: number, h: number): [number, number, number, number] {
  const place = frameFit(w, h, STAGE_FRAMES["cd-player"]);
  const cx = place.cx * w;
  const cy = (1 - place.cy) * h;
  const s = place.scale;
  const x0 = Math.max(0, Math.floor(cx - DEVICE_BOX.left * s));
  const x1 = Math.min(w, Math.ceil(cx + DEVICE_BOX.right * s));
  const y0 = Math.max(0, Math.floor(cy - DEVICE_BOX.bottom * s));
  const y1 = Math.min(h, Math.ceil(cy + DEVICE_BOX.top * s));
  return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
}

/** Monta as peças do aparelho na CPU antes da abertura (players/load.ts, `preparePlayer`). */
export const prepareCdPlayer = (pause: () => Promise<void>): Promise<void> => Device.prepareShapes(pause);

export function createCdPlayer(canvas: HTMLCanvasElement | OffscreenCanvas, opts: StageOptions): Promise<DiscLoop> {
  const frame = STAGE_FRAMES["cd-player"];
  const L = roomLights();
  return createDiscStage<PlayerColors>(canvas, opts, async ({ gl }) => {
    const renderer = playerRenderer(canvas, gl);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    const device = new Device(renderer);
    let screen: WebGLTexture | null = null;
    const drop = () => {
      device.dispose();
      renderer.dispose();
      if (screen) gl.deleteTexture(screen);
      screen = null;
    };
    try {
      // aos pedaços: no worker de desenho, a seda não fica sem quadro enquanto o aparelho se monta
      await device.build(yieldTask, () => !gl.isContextLost());
    } catch (err) {
      drop();
      throw err;
    }
    renderer.resetState();

    const cam = new THREE.PerspectiveCamera();
    let axes = deviceAxes(devicePose({ tilt: [0, 0] }).device);
    let w = 1;
    let h = 1;
    const placeCamera = () => {
      const c = discCamera(w, h, frame, 7, CAMERA_MM);
      cam.fov = (2 * Math.atan(c.ray[1]) * 180) / Math.PI;
      cam.aspect = w / h;
      cam.near = c.camZ * 0.25;
      cam.far = c.camZ * 4;
      cam.position.set(0, 0, c.camZ);
      cam.lookAt(0, 0, 0);
      cam.updateProjectionMatrix();
      cam.projectionMatrix.elements[8] = c.ray[2];
      cam.projectionMatrix.elements[9] = c.ray[3];
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      cam.updateMatrixWorld();
      return c;
    };
    let camera = placeCamera();

    // o visor: faixa, tempo e tocar/pausar, desenhados de novo só quando o texto muda
    const screenCanvas = new OffscreenCanvas(SCREEN_W, SCREEN_H);
    const scratch = new OffscreenCanvas(SCREEN_W, SCREEN_H);
    let screenKey = "";
    // quantas vezes as imagens do aparelho (corpo, tampa e visor) mudaram: as passadas guardadas se refazem
    let images = 0;
    // o refino do aparelho em passadas (uma amostra tem até 7): quantas cabem por quadro, pelo atraso da GPU
    let late = 0;
    const budget = refineBudget({ late: () => late }, 7);
    const updateScreen = (track: number, seconds: number, playing: boolean) => {
      const text = screenText(track, seconds);
      const key = `${text.track}|${text.time}|${playing}`;
      if (key === screenKey && screen) return;
      screenKey = key;
      images++;
      drawScreen(screenCanvas, scratch, text.track, text.time, playing);
      if (screen) gl.deleteTexture(screen);
      screen = imageTexture(gl, screenCanvas, true);
    };

    // a tampa (aberta pelo clique), a tecla apertada e o cursor
    let lidOpen = false;
    let lid = 0;
    let pressed: { name: DeviceKey | "open"; until: number } | null = null;
    // nada mandado ainda: a área da caixa começa com a mãozinha do CSS, e o primeiro movimento já decide
    let cursor: boolean | null = null;
    let last = performance.now();
    let colored: DeviceColors | null = null;
    const still = opts.reducedMotion;
    const signal = (s: DiscSignal) => opts.onSignal?.(s);
    const setCursor = (v: boolean) => {
      if (v === cursor) return;
      cursor = v;
      signal({ cursor: v });
    };
    const act = (part: DevicePart | null) => {
      if (!part) return;
      if (part === "open" || part === "disc") lidOpen = !lidOpen;
      else signal({ key: KEY_SIGNAL[part] });
      if (part === "disc") return;
      // a tecla afunda um pouco e volta
      if (pressed) device.press(pressed.name, 0);
      device.press(part, part === "open" ? 0.8 : 1.3);
      pressed = { name: part, until: performance.now() + 150 };
    };

    // o que o shader lê, calculado em `prepare`
    const u = {
      dx: [1, 0, 0],
      dy: [0, 1, 0],
      dz: [0, 0, 1],
      lidN: [0, 0, 1],
      rise: 0,
      x: [1, 0, 0],
      y: [0, 1, 0],
      z: [0, 0, 1],
      origin: [0, 0, 0],
      turn: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      lc: [] as number[],
      la: [] as number[],
      lb: [] as number[],
    };
    const v3 = (v: THREE.Vector3) => [v.x, v.y, v.z];

    return {
      device: true,
      images: () => images,
      colors: playerColors,
      mix: mixPlayerColors,
      prepare(p, shown, _w, _h, song, lateNow) {
        late = lateNow;
        const now = performance.now();
        const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
        last = now;
        // a tampa vai aos poucos (com movimento reduzido, na hora)
        const target = lidOpen ? 1 : 0;
        lid += (target - lid) * (still ? 1 : 1 - Math.exp(-dt * 7));
        if (Math.abs(target - lid) < 0.002) lid = target;
        if (pressed && now >= pressed.until) {
          device.press(pressed.name, 0);
          pressed = null;
        }
        const open = LID_OPEN * Math.max(lid, swapOpen(p.swap));
        const rise = swapRise(p.swap);
        if (shown.device !== colored) {
          colored = shown.device;
          device.setColors(shown.device);
        }
        const pose = devicePose(p);
        axes = deviceAxes(pose.device);
        const disc = new THREE.Matrix4().makeRotationFromQuaternion(pose.device).multiply(new THREE.Matrix4().makeRotationX(p.flip * Math.PI));
        const bx = new THREE.Vector3();
        const by = new THREE.Vector3();
        const bz = new THREE.Vector3();
        disc.extractBasis(bx, by, bz);
        u.dx = v3(axes.dx);
        u.dy = v3(axes.dy);
        u.dz = v3(axes.dz);
        u.x = v3(bx);
        u.y = v3(by);
        u.z = v3(bz);
        u.origin = v3(axes.dz.clone().multiplyScalar(rise));
        u.lidN = v3(axes.dz.clone().applyAxisAngle(axes.dx, -open));
        u.rise = rise;
        u.turn = Array.from(new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(pose.light.clone().invert())).elements);
        const turned = (v: readonly number[]) => v3(new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(pose.light));
        u.lc = L.flatMap((l) => turned(l.C));
        u.la = L.flatMap((l) => turned(l.A));
        u.lb = L.flatMap((l) => turned(l.B));
        // o aparelho: só redesenha se algo mudou (e junta alguns quadros para as linhas finas não serrilharem)
        device.open = open;
        renderer.resetState();
        if (device.render(cam, pose.device, rise, p.flip % 2, device.settling ? budget() : 7)) images++;
        renderer.resetState();
        updateScreen(song.track ?? 1, p.progress * (song.duration ?? 0), p.playing > 0);
      },
      region: (cw, ch) => discRegion(u.origin, u.x, u.y, u.z, camera.ray, camera.camZ, cw, ch),
      uniforms(_p, shown, set) {
        const tex = (t: THREE.Texture | undefined) => (t ? ((renderer.properties.get(t) as { __webglTexture?: WebGLTexture }).__webglTexture ?? null) : null);
        const body = tex(device.targets?.body.texture);
        const top = tex(device.targets?.lid.texture);
        // sem imagem ainda, a unidade fica vazia (lê transparente), nunca a capa da unidade 0
        set.tex("tBody", body, 5);
        set.tex("tLid", top, 6);
        set.tex("tScreen", screen, 7);
        set.f4("uBox", device.where);
        set.f4("uRay", camera.ray);
        set.f1("uCamZ", camera.camZ);
        set.f3("uDx", u.dx);
        set.f3("uDy", u.dy);
        set.f3("uDz", u.dz);
        set.f3("uLidN", u.lidN);
        set.f1("uRise", u.rise);
        set.f3("uBodyTint", shown.device.bodyTint);
        set.f3("uLit", litColor(shown.center));
        set.f3("uO", u.origin);
        set.f3("uX", u.x);
        set.f3("uY", u.y);
        set.f3("uZ", u.z);
        set.m3("uTurn", u.turn);
        set.f3v("uLC", u.lc);
        set.f3v("uLA", u.la);
        set.f3v("uLB", u.lb);
        set.f3v("uLK", [...L[0].K, ...L[1].K, ...shown.lamp]);
      },
      resize(nw, nh) {
        w = nw;
        h = nh;
        camera = placeCamera();
        device.resize(w, h, frameFit(w, h, frame).scale / 60, deviceBox(w, h));
        renderer.resetState();
      },
      busy: () => lid !== (lidOpen ? 1 : 0) || pressed !== null || device.settling,
      settling: () => device.settling,
      touched: () => renderer.resetState(),
      dispose: drop,
      backend: {
        swap: { seconds: SWAP_SECONDS, flip: swapTurn, at: 0.5, again: 0.76 },
        showsTime: true,
        // em cima de uma tecla ou do canto da tampa, o aparelho fica parado (a tecla não foge do ponteiro)
        pointer(x, y) {
          const part = devicePart(x, y, axes);
          setCursor(part !== null);
          return part !== null && part !== "disc";
        },
        leave: () => setCursor(false),
        click(x, y) {
          act(devicePart(x, y, axes));
          return true;
        },
        // pelo teclado: abre ou fecha a tampa
        flip() {
          act("open");
          return true;
        },
      },
    };
  });
}
