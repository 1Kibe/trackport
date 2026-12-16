import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stageOf } from "../../look/look";
import { createDiscLoop, type DiscBackend, type DiscParams, type DiscTexture } from "../../nowplaying/discLoop";
import { discLabel } from "../../nowplaying/npLogic";
import { frameCss, frameFit, STAGE_FRAMES } from "../frames";
import { isPlayerStage } from "../load";
import { CAMERA_MM, DEVICE_BOX, deviceAxes, deviceBox, devicePart, devicePose, discRegion, KEY_SIGNAL, LID_OPEN, litColor, RISE, SWAP_SECONDS, swapOpen, swapRise, swapTurn } from "./cdPlayer";
import { discCamera } from "./discStage";
import { DEVICE, deviceColors, KEYS } from "./device";
import { screenText } from "./deviceArt";

// O CD player: o aparelho dos mockups em volta do mesmo disco do Só o CD. Aqui, o que dá para provar sem
// placa de vídeo: o lugar de cada coisa na tela, as teclas, a troca de música, as cores e o laço.

const pose = (tilt: [number, number] = [0, 0]) => devicePose({ tilt }).device;
/** Um ponto do aparelho (mm, nos eixos dele) na tela, na unidade do quadro (o raio do disco; y para baixo). */
function onScreen(p: THREE.Vector3, q: THREE.Quaternion, D = CAMERA_MM): [number, number] {
  const w = p.clone().applyQuaternion(q);
  return [(w.x * D) / (D - w.z) / 60, (-w.y * D) / (D - w.z) / 60];
}
/** Um canto da tampa, aberta `open` rad (gira na dobradiça, atrás). */
const lidPoint = (x: number, y: number, z: number, open: number) =>
  new THREE.Vector3(x, y - (DEVICE.T - 1.5), z - 3).applyAxisAngle(new THREE.Vector3(1, 0, 0), -open).add(new THREE.Vector3(0, DEVICE.T - 1.5, 3));

describe("CD player: lugar na tela", () => {
  const tilts: [number, number][] = [];
  for (const x of [-0.28, 0, 0.28]) for (const y of [-0.22, 0, 0.22]) tilts.push([x, y]);
  const inside = (pt: [number, number], b: { left: number; right: number; top: number; bottom: number }) => pt[0] >= -b.left && pt[0] <= b.right && pt[1] >= -b.top && pt[1] <= b.bottom;

  it("o aparelho, a tampa aberta e o disco no alto cabem no pedaço das imagens, em qualquer inclinação", () => {
    for (const t of tilts) {
      const q = pose(t);
      for (const x of [-DEVICE.X, DEVICE.X])
        for (const y of [-86.4, DEVICE.T])
          for (const z of [DEVICE.BASE, DEVICE.TOP]) expect(inside(onScreen(new THREE.Vector3(x, y, z), q), DEVICE_BOX)).toBe(true);
      for (const open of [0, LID_OPEN / 2, LID_OPEN])
        for (const x of [-DEVICE.X, DEVICE.X])
          for (const y of [DEVICE.F, DEVICE.T])
            for (const z of [0, 8.6]) expect(inside(onScreen(lidPoint(x, y, z, open), q), DEVICE_BOX)).toBe(true);
      for (let a = 0; a < 8; a++) expect(inside(onScreen(new THREE.Vector3(60 * Math.cos(a), 60 * Math.sin(a), RISE), q), DEVICE_BOX)).toBe(true);
    }
  });

  it("o canvas leva o pedaço do aparelho e a sombra inteira na seda", () => {
    const f = STAGE_FRAMES["cd-player"];
    for (const k of ["left", "right", "top", "bottom"] as const) expect(f[k]).toBeGreaterThanOrEqual(DEVICE_BOX[k]);
    const sun = new THREE.Vector3(-0.62, 0.5, 0.95).normalize();
    for (const t of tilts) {
      const q = pose(t);
      // a borda da sombra (onde ela some), no plano de baixo do aparelho, levada pelo sol até a seda (30 mm atrás)
      for (const x of [-102, 102])
        for (const y of [-112, 100]) {
          const s = new THREE.Vector3(x, y, -31).applyQuaternion(q);
          const floor = s.sub(sun.clone().multiplyScalar((s.z + 30) / sun.z));
          expect(inside(onScreen(floor, new THREE.Quaternion()), f)).toBe(true);
        }
    }
  });

  it("fechado e parado, o aparelho fica no meio da caixa do CD, com a folga dos mockups", () => {
    const f = STAGE_FRAMES["cd-player"];
    const q = pose();
    const xs: number[] = [];
    const ys: number[] = [];
    for (const x of [-DEVICE.X, DEVICE.X])
      for (const y of [-86.4, DEVICE.T])
        for (const z of [DEVICE.BASE, DEVICE.TOP]) {
          const [sx, sy] = onScreen(new THREE.Vector3(x, y, z), q);
          xs.push(sx);
          ys.push(sy + (f.dy ?? 0)); // a partir do centro da caixa
        }
    // a tampa fechada sobra por cima do corpo
    for (const x of [-DEVICE.X, DEVICE.X])
      for (const y of [DEVICE.F, DEVICE.T])
        for (const z of [0, 8.6]) {
          const [sx, sy] = onScreen(lidPoint(x, y, z, 0), q);
          xs.push(sx);
          ys.push(sy + (f.dy ?? 0));
        }
    const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
    expect(Math.abs(mid(xs))).toBeLessThan(0.05);
    expect(Math.abs(mid(ys))).toBeLessThan(0.05);
    const width = Math.max(...xs) - Math.min(...xs);
    expect(width / f.box).toBeGreaterThan(0.9);
    expect(width / f.box).toBeLessThan(0.97);
    // o disco com 0,87 do tamanho do Só o CD (a caixa é a mesma)
    expect(STAGE_FRAMES.cd.box / f.box).toBeCloseTo(0.87, 2);
  });

  it("o canvas sobe junto com o centro do disco", () => {
    const css = frameCss(STAGE_FRAMES["cd-player"]);
    const f = STAGE_FRAMES["cd-player"];
    expect(Number.parseFloat(css.top)).toBeCloseTo(((f.box / 2 + (f.dy ?? 0) - f.top) / f.box) * 100, 2);
  });

  it("as imagens do aparelho têm só o pedaço dele (bem menos que o canvas)", () => {
    const [w, h] = [1200, 1300];
    const [x, y, bw, bh] = deviceBox(w, h);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + bw).toBeLessThanOrEqual(w);
    expect(y + bh).toBeLessThanOrEqual(h);
    expect((bw * bh) / (w * h)).toBeLessThan(0.75);
    // o centro do disco dentro do pedaço, onde o quadro diz
    const place = frameFit(w, h, STAGE_FRAMES["cd-player"]);
    expect(place.cx * w - x).toBeCloseTo(DEVICE_BOX.left * place.scale, -1);
  });
});

describe("CD player: só o disco se redesenha enquanto gira", () => {
  // o mesmo raio do shader (cdShaders.ts): câmera em (0, 0, camZ), pixel pelo centro, y de baixo para cima
  function hits(px: number, py: number, w: number, h: number, cam: ReturnType<typeof discCamera>, x: number[], y: number[], z: number[]) {
    const rx = (((px + 0.5) / w) * 2 - 1 + cam.ray[2]) * cam.ray[0];
    const ry = (((py + 0.5) / h) * 2 - 1 + cam.ray[3]) * cam.ray[1];
    const n = Math.hypot(rx, ry, 1);
    const rd = [rx / n, ry / n, -1 / n];
    const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const a = [0, 0, cam.camZ]; // o disco no centro do aparelho
    const lo = [dot(a, x), dot(a, y), dot(a, z)];
    const ld = [dot(rd, x), dot(rd, y), dot(rd, z)];
    // as duas faces do disco (60 mm, 0,6 mm de cada lado) e o eixo com as esferas (7,4 mm, até 14 mm em cima)
    for (const at of [0.6, -0.6, 1.5, 6, 12]) {
      const t = (at - lo[2]) / ld[2];
      if (Math.hypot(lo[0] + ld[0] * t, lo[1] + ld[1] * t) <= (Math.abs(at) < 1 ? 60.5 : 7.4)) return true;
    }
    return false;
  }

  it("tudo o que gira com o disco (as faces, a borda e o eixo) fica dentro da área refeita, em qualquer inclinação", () => {
    const out: string[] = [];
    for (const [w, h] of [
      [900, 1000],
      [1476, 1628],
      [420, 460],
    ]) {
      const cam = discCamera(w, h, STAGE_FRAMES["cd-player"], 7, CAMERA_MM);
      const step = Math.max(2, Math.round(w / 300));
      for (const tx of [-0.28, 0, 0.28])
        for (const ty of [-0.22, 0, 0.22])
          for (const flip of [0, 1]) {
            const disc = new THREE.Matrix4().makeRotationFromQuaternion(pose([tx, ty])).multiply(new THREE.Matrix4().makeRotationX(flip * Math.PI));
            const [bx, by, bz] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
            disc.extractBasis(bx, by, bz);
            const [x, y, z] = [bx.toArray(), by.toArray(), bz.toArray()];
            const [l, b, rw, rh] = discRegion([0, 0, 0], x, y, z, cam.ray, cam.camZ, w, h);
            if (l < 0 || b < 0 || l + rw > w || b + rh > h) out.push(`${w}x${h}: área fora do canvas`);
            let seen = 0;
            for (let py = 0; py < h; py += step)
              for (let px = 0; px < w; px += step) {
                if (!hits(px, py, w, h, cam, x, y, z)) continue;
                seen++;
                if (px < l || px >= l + rw || py < b || py >= b + rh) out.push(`${w}x${h} ${tx},${ty} ${flip}: ${px},${py} fora de ${l},${b},${rw},${rh}`);
              }
            if (seen < 100) out.push(`${w}x${h} ${tx},${ty} ${flip}: o disco quase não aparece (${seen})`);
          }
    }
    expect(out.slice(0, 5)).toEqual([]);
  });

  it("a área do disco é bem menor que o canvas: o aparelho, o visor e a sombra ficam como estavam", () => {
    const [w, h] = [1476, 1628];
    const cam = discCamera(w, h, STAGE_FRAMES["cd-player"], 7, CAMERA_MM);
    const [x, y, z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    new THREE.Matrix4().makeRotationFromQuaternion(pose()).extractBasis(x, y, z);
    const [, , rw, rh] = discRegion([0, 0, 0], x.toArray(), y.toArray(), z.toArray(), cam.ray, cam.camZ, w, h);
    expect((rw * rh) / (w * h)).toBeLessThan(0.3);
  });

  it("a luz do aparelho não anda com o giro (senão a imagem inteira mudaria a cada quadro)", () => {
    const a = devicePose({ tilt: [0.1, -0.05] });
    const b = devicePose({ tilt: [0.1, -0.05], spin: 123 } as Parameters<typeof devicePose>[0]);
    expect(b.light.angleTo(a.light)).toBe(0);
    expect(b.device.angleTo(a.device)).toBe(0);
  });
});

describe("CD player: teclas e tampa", () => {
  const axes = deviceAxes(pose());

  it("cada tecla, o canto ABRIR e o disco respondem onde aparecem na tela", () => {
    const q = pose();
    for (const [name, [, , cx, cz]] of Object.entries(KEYS)) {
      const [x, y] = onScreen(new THREE.Vector3(cx, -86.4, cz), q);
      expect(devicePart(x, y, axes)).toBe(name);
    }
    // o meio do triângulo ABRIR, no plano de cima
    const [ox, oy] = onScreen(new THREE.Vector3(55, -70, 3), q);
    expect(devicePart(ox, oy, axes)).toBe("open");
    const [dx, dy] = onScreen(new THREE.Vector3(0, 30, 3), q);
    expect(devicePart(dx, dy, axes)).toBe("disc");
    expect(devicePart(3, -3, axes)).toBeNull();
  });

  it("as teclas fazem o mesmo que os botões da tela", () => {
    expect(KEY_SIGNAL).toEqual({ play: "toggle", prev: "prev", next: "next", stop: "stop" });
  });

  it("o leitor de tela ouve o que o aparelho faz", () => {
    expect(discLabel("Doze Casas", { kind: "cd-player" })).toContain("CD player");
    expect(discLabel("Doze Casas", { kind: "cd-player" })).toContain("teclas");
    expect(discLabel("Doze Casas", { kind: "cd" })).toBe("CD de Doze Casas. Clique para virar o disco.");
  });
});

describe("CD player: troca de música", () => {
  it("a tampa abre, o disco sobe virando uma volta e volta; tudo começa e acaba parado", () => {
    expect(swapOpen(0)).toBe(0);
    expect(swapOpen(1)).toBe(0);
    expect(swapRise(0)).toBe(0);
    expect(swapRise(1)).toBe(0);
    expect(swapTurn(0)).toBe(0);
    expect(swapTurn(1)).toBe(2);
    expect(swapOpen(0.5)).toBe(1);
    expect(swapRise(0.5)).toBe(RISE);
    // na metade o disco está de costas: a capa troca sem ninguém ver
    expect(swapTurn(0.5)).toBeCloseTo(1, 6);
  });

  it("a curva é simétrica: a volta que recomeça para uma capa atrasada não pula", () => {
    for (const t of [0.05, 0.2, 0.3, 0.45]) {
      expect(swapOpen(1 - t)).toBeCloseTo(swapOpen(t), 9);
      expect(swapRise(1 - t)).toBeCloseTo(swapRise(t), 9);
      // 2 voltas e 0 são o mesmo lado
      expect((swapTurn(1 - t) + swapTurn(t)) % 2).toBeCloseTo(0, 9);
    }
  });

  it("nenhuma parte pula: passos pequenos de tempo dão passos pequenos", () => {
    let prev = [0, 0, 0];
    for (let i = 1; i <= 200; i++) {
      const t = i / 200;
      const now = [swapOpen(t), swapRise(t) / RISE, swapTurn(t) / 2];
      for (let k = 0; k < 3; k++) expect(Math.abs(now[k] - prev[k])).toBeLessThan(0.05);
      prev = now;
    }
  });
});

describe("CD player: cores e visor", () => {
  it("plástico na cor da capa; capa quase sem cor vira fumê", () => {
    expect(deviceColors([0.6, 0.25, 0.02], [0.1, 0.1, 0.1]).plastic).toBe("color");
    expect(deviceColors([0.2, 0.2, 0.21], [0.5, 0.2, 0.1]).plastic).toBe("smoke");
    expect(deviceColors([0.01, 0.005, 0.002], [0.5, 0.2, 0.1]).plastic).toBe("smoke");
  });

  it("o visor: faixa com dois dígitos e o tempo em minutos e segundos", () => {
    expect(screenText(5, 62)).toEqual({ track: "05", time: " 1:02" });
    expect(screenText(123, 7200)).toEqual({ track: "99", time: "99:59" });
    expect(screenText(0, -3)).toEqual({ track: "00", time: " 0:00" });
  });

  it("os números acesos têm a cor do centro, clareada", () => {
    const lit = litColor([0.6, 0.3, 0]);
    expect(lit[0]).toBeCloseTo(1, 6);
    expect(lit[2]).toBeCloseTo(0.25, 6);
    expect(Math.min(...litColor([0, 0, 0]))).toBeCloseTo(0.25, 6);
  });
});

describe("CD player: escolha", () => {
  it("a chave CD player monta o aparelho; o mini player não", () => {
    const stage = stageOf({ player: "cd", cd: "player", tape: "auto", drawing: "detailed" });
    expect(stage).toEqual({ kind: "cd-player" });
    expect(isPlayerStage(stage)).toBe(true);
  });
});

describe("CD player no laço do disco", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const ctx = { createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, drawImage() {}, fillStyle: "" };
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return ctx;
        }
        transferToImageBitmap() {
          return { close: vi.fn() };
        }
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function run(extra: Partial<DiscBackend<DiscTexture>> = {}, reducedMotion = false) {
    const draws: DiscParams[] = [];
    let made = 0;
    const backend: DiscBackend<DiscTexture> = {
      makeTexture: () => Object.assign({ dispose: vi.fn() }, { n: ++made }),
      setCovers: vi.fn(),
      draw: (p) => draws.push({ ...p, tilt: [...p.tilt] }),
      onResize: (cb) => (cb(), () => {}),
      lost: new Promise(() => {}),
      dispose: vi.fn(),
      swap: { seconds: SWAP_SECONDS, flip: swapTurn, at: 0.5, again: 0.76 },
      ...extra,
    };
    const loop = createDiscLoop({ reducedMotion }, backend, { dispose: vi.fn() });
    const shown = () => ((backend.setCovers as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as { n?: number } | undefined)?.n ?? 0;
    return { loop, draws, backend, shown };
  }
  const A: [string, string] = ["#111", "#222"];
  const B: [string, string] = ["#333", "#444"];
  const C: [string, string] = ["#555", "#666"];

  it("música nova: a volta do aparelho leva 1,55 s e a capa troca na metade", async () => {
    const { loop, draws, shown } = run();
    await loop.setCover(null, A);
    const from = draws.length;
    await loop.setCover(null, B);
    await vi.advanceTimersByTimeAsync(700);
    const mid = draws.at(-1)!;
    expect(mid.swap).toBeGreaterThan(0.3);
    expect(mid.swap).toBeLessThan(0.5);
    expect(shown()).toBe(1); // ainda a capa A: o disco não chegou de costas
    await vi.advanceTimersByTimeAsync(200);
    expect(shown()).toBe(2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(draws.at(-1)!.swap).toBe(0);
    expect(draws.at(-1)!.flip).toBe(0);
    expect(Math.max(...draws.slice(from).map((d) => d.swap))).toBeGreaterThan(0.95);
    loop.dispose();
  });

  it("capa que chega depois da troca: a tampa volta a abrir sem fechar, e nada pula", async () => {
    const { loop, draws, shown } = run();
    await loop.setCover(null, A);
    await loop.setCover(null, B);
    await vi.advanceTimersByTimeAsync(1000); // a capa B já entrou
    expect(shown()).toBe(2);
    const from = draws.length;
    await loop.setCover(null, C);
    await vi.advanceTimersByTimeAsync(3000);
    expect(shown()).toBe(3);
    const seq = draws.slice(from);
    for (let i = 1; i < seq.length; i++) {
      expect(Math.abs(swapOpen(seq[i].swap) - swapOpen(seq[i - 1].swap))).toBeLessThan(0.2);
      expect(Math.abs(swapRise(seq[i].swap) - swapRise(seq[i - 1].swap))).toBeLessThan(12);
    }
    // a tampa não chegou a fechar entre as duas capas
    const open = seq.map((d) => swapOpen(d.swap));
    const firstLow = open.findIndex((v, i) => i > 0 && v < 0.5);
    expect(open.slice(0, Math.max(0, firstLow)).every((v) => v > 0.5)).toBe(true);
    expect(draws.at(-1)!.swap).toBe(0);
    loop.dispose();
  });

  it("com movimento reduzido, a música nova só esmaece (sem abrir a tampa)", async () => {
    const { loop, draws } = run({}, true);
    await loop.setCover(null, A);
    const from = draws.length;
    await loop.setCover(null, B);
    await vi.advanceTimersByTimeAsync(1500);
    expect(draws.slice(from).every((d) => d.swap === 0 && d.flip === 0)).toBe(true);
    expect(draws.slice(from).some((d) => d.fade < 1)).toBe(true);
    loop.dispose();
  });

  it("em cima de uma tecla o aparelho para de inclinar; o clique é do aparelho e o disco não vira", () => {
    let over = false;
    const click = vi.fn(() => true);
    const flip = vi.fn(() => true);
    const { loop, draws } = run({ pointer: () => over, click, flip });
    loop.pointer(0.6, 0.2);
    vi.advanceTimersByTime(800);
    const tilt = draws.at(-1)!.tilt;
    over = true;
    loop.pointer(-0.9, -0.9);
    vi.advanceTimersByTime(800);
    expect(draws.at(-1)!.tilt[0]).toBeCloseTo(tilt[0], 3);
    expect(draws.at(-1)!.tilt[1]).toBeCloseTo(tilt[1], 3);
    loop.click(0.1, 0.1);
    loop.flip();
    vi.advanceTimersByTime(2000);
    expect(click).toHaveBeenCalledWith(0.1, 0.1);
    expect(flip).toHaveBeenCalled();
    expect(draws.at(-1)!.flip).toBe(0);
    loop.dispose();
  });

  it("o visor mostra o tempo também pausado: mexer no progresso redesenha", () => {
    const { loop, draws } = run({ showsTime: true });
    vi.advanceTimersByTime(200);
    const n = draws.length;
    loop.setProgress(0.5);
    vi.advanceTimersByTime(200);
    expect(draws.length).toBeGreaterThan(n);
    expect(draws.at(-1)!.progress).toBe(0.5);
    loop.dispose();
  });

  it("o CD de hoje continua sem redesenhar o progresso pausado", () => {
    const { loop, draws } = run({ swap: undefined });
    vi.advanceTimersByTime(200);
    const n = draws.length;
    loop.setProgress(0.5);
    vi.advanceTimersByTime(200);
    expect(draws.length).toBe(n);
    loop.dispose();
  });
});
