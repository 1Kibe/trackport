import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVAILABLE, loadLook, stageKey, stageOf, TAPE_KEY } from "../../look/look";
import { pushedSize } from "../../nowplaying/discSize";
import { discLabel } from "../../nowplaying/npLogic";
import { fake2d, fakeGl } from "../fakeGl";
import { frameCss, frameFit, frameOf, STAGE_FRAMES, TAPE_FRAMES } from "../frames";
import { isPlayerStage } from "../load";
import { cssColor, palette, type TapeModel, tapeStyleFor, tapeTheme } from "../palette";
import {
  BASE_TILT,
  createTape,
  PACK_STEP,
  PART_BYTES,
  PRINT_HEADROOM,
  redOf,
  printScale,
  REPRINT_GROWTH,
  SWAP_AT,
  SWAP_SECONDS,
  stepMotion,
  swapSpin,
  type TapeDrawer,
  type TapeMotion,
  tapeHit,
  tapeModel,
  tapePlace,
  tapePose,
  tapeSong,
  UNIT_MM,
  uploadInParts,
} from "./tape";
import { paper, TAPE } from "./tapeGeometry";
import { label, PRINT_K, relief, screenPrint, type TapeSong } from "./tapePrints";
import { EYE, GLASS, INSIDE, OUTSIDE, regionSize, STILL_SAMPLES, type TapeLook, type TapePlace, type TapePose, TapeView, TURNING, tapeRegion } from "./tapeView";

// A fita cassete: o mockup aprovado por cima da seda. Aqui, o que dá para provar sem placa de vídeo: a fita de
// verdade (as peças do mockup) cabendo no recorte em qualquer pose e na volta da troca, a câmera do mockup, o que
// cada quadro desenha (só gira o que gira), o tamanho de cada imagem, a subida em partes, o laço (amostras e sono,
// lado A e B, troca, movimento reduzido, perda do contexto) e que nada sobra ao desmontar.

// os quadros andam na mão (discPace.ts lê o requestAnimationFrame ao carregar, por isso a troca vem antes)
const clock = vi.hoisted(() => {
  const c = { frames: [] as ((ts: number) => void)[], now: 0 };
  const g = globalThis as Record<string, unknown>;
  g.requestAnimationFrame = (cb: (ts: number) => void) => c.frames.push(cb);
  g.cancelAnimationFrame = () => {};
  return c;
});
const tick = (n = 1) => {
  for (let i = 0; i < n; i++) {
    clock.now += 34;
    const due = clock.frames;
    clock.frames = [];
    for (const cb of due) cb(clock.now);
  }
};
const settle = () => new Promise((r) => setTimeout(r, 5));
/** Anda quadros até o laço dormir; devolve quantos andou. */
function untilAsleep(limit = 600) {
  let n = 0;
  while (clock.frames.length && n < limit) {
    tick();
    n++;
  }
  return n;
}

const f2d = fake2d();
vi.stubGlobal("OffscreenCanvas", f2d.OffscreenCanvas);
// um pedaço de imagem tem o tamanho pedido (a subida em partes lê isso)
vi.stubGlobal("createImageBitmap", async (src: { width?: number; height?: number }, ...a: unknown[]) =>
  typeof a[3] === "number" ? { width: a[2] as number, height: a[3] as number, close() {} } : { width: src?.width ?? 1, height: src?.height ?? 1, close() {} },
);
vi.stubGlobal("fetch", async () => ({ ok: false }));
beforeEach(() => {
  clock.frames = [];
  vi.spyOn(performance, "now").mockImplementation(() => clock.now);
});
afterEach(() => vi.restoreAllMocks());

// capas sintéticas (só números): escura, viva, clara e no meio, as mesmas de palette.test.ts
function synth(kind: "dark" | "vivid" | "light" | "mid", n = 56) {
  const data: number[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      const ring = Math.hypot(u - 0.5, v - 0.5);
      let c: number[];
      if (kind === "dark") c = ring < 0.2 ? [40, 20, 60] : [10 + 30 * u, 10, 20 + 20 * v];
      else if (kind === "vivid") c = u < 0.5 ? [240, 30 + 60 * v, 40] : [20, 200, 90 + 100 * v];
      else if (kind === "light") c = [230 + 20 * u, 228 + 10 * v, 225];
      else c = ring < 0.25 ? [70, 120, 170] : [150 + 60 * u, 140, 110 + 40 * v];
      data.push(...c.map(Math.round), 255);
    }
  return { data, width: n };
}
const SONG: TapeSong = { title: "Faixa de Teste", artist: "Ninguém", track: 8, duration: 226, format: "MP3 · 249 kbps" };

/* ───────── a fita de verdade, sem placa de vídeo ───────── */

/** Um WebGLRenderer de mentira: anota cada passada (as camadas da cena ou um quadro de tela) e a sombra. */
function fakeRenderer() {
  const glf = fakeGl(8, 8);
  const log = { layers: [] as number[], quads: 0, shadow: 0, frames: 0 };
  let cam: THREE.Camera | null = null;
  const r = {
    shadowMap: { enabled: false, type: 0, autoUpdate: true, needsUpdate: false },
    autoClear: true,
    outputColorSpace: "",
    toneMapping: 0,
    setRenderTarget() {},
    clear() {},
    setClearColor() {},
    setViewport() {},
    setSize() {},
    initTexture() {},
    compileAsync: async () => {},
    compile: () => new Set(),
    state: { buffers: { depth: { getReversed: () => false } } },
    getContext: () => glf.gl,
    resetState() {},
    render(_scene: THREE.Scene, c: THREE.Camera) {
      if (c !== cam) {
        log.quads++;
        return;
      }
      log.layers.push(c.layers.mask);
      // como o three: a sombra se refaz na primeira passada da cena depois do pedido
      if (r.shadowMap.needsUpdate) {
        log.shadow++;
        r.shadowMap.needsUpdate = false;
      }
    },
  };
  return { r: r as unknown as THREE.WebGLRenderer, log, glf, watch: (c: THREE.Camera) => (cam = c) };
}

/** A música vestida sem placa: o tema de verdade, a etiqueta de papel de verdade (a forma dela) e texturas vazias. */
function fakeLook(model: TapeModel, kind: "dark" | "vivid" | "light" | "mid" = "mid"): TapeLook {
  const theme = tapeTheme(model, palette(synth(kind)));
  const blank = () => new THREE.ExternalTexture(null);
  return {
    theme,
    sides: (["A", "B"] as const).map((side) => {
      const e = label(model, SONG, theme, side, 0.1);
      return { paper: e ? { map: blank(), geo: paper(e.shape, e.box), rough: e.rough } : null, print: blank() };
    }),
    env: { texture: null, dispose() {} } as unknown as THREE.WebGLRenderTarget,
    light: new THREE.Color(1, 0.8, 0.6),
    light2: new THREE.Color(0.4, 0.5, 0.9),
    dispose() {},
  };
}

const realView = (() => {
  let made: Promise<{ view: TapeView; fake: ReturnType<typeof fakeRenderer> }> | null = null;
  return () =>
    (made ??= (async () => {
      const fake = fakeRenderer();
      const view = new TapeView(fake.r, [fake.glf.gl.createTexture()!, fake.glf.gl.createTexture()!]);
      fake.watch(view.cam);
      await view.build(fakeLook("crystal"), async () => {}, () => true);
      return { view, fake };
    })());
})();

/** Um canvas do tamanho do quadro (a caixa .np-art de 470 px, como no vinil). */
function placeFor(standing: boolean, box = 470): TapePlace {
  const f = standing ? TAPE_FRAMES.standing : TAPE_FRAMES.lying;
  const s = box / f.box;
  return tapePlace(Math.round((f.left + f.right) * s), Math.round((f.top + f.bottom) * s), standing);
}

/** Os pontos de todas as peças, na fita (mm), uma vez só: um a cada 0,25 mm basta (a borda mais longe está em todos). */
function tapePoints(view: TapeView): THREE.Vector3[] {
  view.render({ rx: 0, ry: 0 });
  view.root.updateMatrixWorld(true);
  const toRoot = view.root.matrixWorld.clone().invert();
  const keep = new Map<string, THREE.Vector3>();
  const v = new THREE.Vector3();
  view.root.traverse((o) => {
    const m = o as THREE.Mesh;
    const pos = m.geometry?.getAttribute?.("position");
    if (!m.isMesh || !pos || !m.visible) return;
    const to = toRoot.clone().multiply(m.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(to);
      const key = `${Math.round(v.x * 4)},${Math.round(v.y * 4)},${Math.round(v.z * 4)}`;
      if (!keep.has(key)) keep.set(key, v.clone());
    }
  });
  return [...keep.values()];
}

/** Até onde a fita chega no recorte na pose (1 = a borda dele), em x e em y, e a profundidade mais distante (|z| < 1: entre a frente e o fundo). */
function reach(view: TapeView, points: THREE.Vector3[], pose: TapePose) {
  view.render(pose);
  view.root.updateMatrixWorld(true);
  const m = view.root.matrixWorld;
  const v = new THREE.Vector3();
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    v.copy(p).applyMatrix4(m).project(view.cam);
    x = Math.max(x, Math.abs(v.x));
    y = Math.max(y, Math.abs(v.y));
    z = Math.max(z, Math.abs(v.z));
  }
  return { x, y, z };
}

/** Toda pose que a fita faz: a inclinação de sempre, o ponteiro de um canto ao outro e uma volta inteira em y. */
function everyPose(standing: boolean): TapePose[] {
  const poses: TapePose[] = [];
  for (const ty of [-0.22, 0, 0.22])
    for (let i = 0; i < 48; i++) poses.push(tapePose({ tilt: [0, ty], flip: 0 }, (i / 48) * 2 * Math.PI, standing));
  return poses;
}

describe("fita: lugar na tela", () => {
  it("as peças de verdade cabem no recorte em qualquer pose (inclinada, virando, na volta da troca), deitada e em pé", async () => {
    const { view } = await realView();
    const points = tapePoints(view);
    const worst: unknown[] = [];
    for (const standing of [false, true]) {
      view.resize(placeFor(standing));
      let edge = 0;
      for (const pose of everyPose(standing)) {
        const r = reach(view, points, pose);
        if (Math.max(r.x, r.y) >= 1) worst.push({ standing, pose, ...r });
        edge = Math.max(edge, r.x, r.y);
        expect(r.z).toBeLessThan(1);
      }
      // e sem sobra demais: a fita chega perto da borda em alguma pose (o recorte é o do mockup)
      expect(edge).toBeGreaterThan(0.8);
    }
    // (a pose e até onde chegou, se alguma passar da borda)
    expect(worst).toEqual([]);
  });

  it("o recorte é o canvas inteiro: a seda fora dele nunca é tocada e nada da fita é cortado", () => {
    for (const standing of [false, true]) {
      const place = placeFor(standing);
      const reg = tapeRegion(place);
      expect(Math.abs(reg.w - place.w)).toBeLessThanOrEqual(2);
      expect(Math.abs(reg.h - place.h)).toBeLessThanOrEqual(2);
      // numa tela de qualquer proporção, o recorte fica dentro do canvas
      for (const [w, h] of [
        [300, 900],
        [1600, 400],
        [5, 5],
      ]) {
        const r = tapeRegion(tapePlace(w, h, standing));
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(w);
        expect(r.y + r.h).toBeLessThanOrEqual(h);
      }
    }
  });

  it("a câmera do mockup: o centro da fita no centro do quadro e a ponta dela a meia fita (de frente)", async () => {
    const { view } = await realView();
    const place = placeFor(false);
    view.resize(place);
    view.render({ rx: 0, ry: 0 });
    const reg = tapeRegion(place);
    const px = (p: THREE.Vector3) => {
      const v = p.clone().project(view.cam);
      return [reg.x + ((v.x + 1) / 2) * reg.w, reg.y + ((1 - v.y) / 2) * reg.h];
    };
    const c = px(new THREE.Vector3());
    expect(c[0]).toBeCloseTo(place.cx, 6);
    expect(c[1]).toBeCloseTo(place.cy, 6);
    const tip = px(new THREE.Vector3(TAPE.W / 2, 0, 0));
    expect(tip[0] - place.cx).toBeCloseTo(place.k * UNIT_MM, 6);
    // o olho medido no mockup (fora do eixo, à direita no computador; abaixo no celular)
    expect(view.cam.position.toArray()).toEqual([...EYE.lying]);
    view.resize(placeFor(true));
    view.render({ rx: 0, ry: 0 });
    expect(view.cam.position.toArray()).toEqual([...EYE.standing]);
  });

  it("a fita tem 2,3 raios do Só o CD, como nos mockups (2,28 no computador, 2,30 no celular)", () => {
    for (const f of [TAPE_FRAMES.lying, TAPE_FRAMES.standing]) {
      const tape = (2 / f.box) * STAGE_FRAMES.cd.box; // comprimento, em raios do CD na mesma caixa
      expect(tape / 2).toBeCloseTo(1.15, 6);
      expect(tape).toBeGreaterThan(2.28 - 0.01);
      expect(tape).toBeLessThan(2.3 + 0.01);
      // o canvas centrado na caixa .np-art
      const css = frameCss(f);
      expect(Number.parseFloat(css.left) + Number.parseFloat(css.width) / 2).toBeCloseTo(50, 3);
      expect(Number.parseFloat(css.top) + Number.parseFloat(css.height) / 2).toBeCloseTo(50, 3);
    }
    // o centro da fita no canvas
    const place = placeFor(false);
    const fit = frameFit(place.w, place.h, TAPE_FRAMES.lying);
    expect(place.cx / place.w).toBeCloseTo(fit.cx, 9);
    expect(place.k).toBeCloseTo(fit.scale / UNIT_MM, 9);
  });

  it("o clique vale em cima da fita, deitada e em pé", () => {
    expect(tapeHit(0, 0, false)).toBe(true);
    expect(tapeHit(0.9, 0.6, false)).toBe(true);
    expect(tapeHit(1.1, 0, false)).toBe(false);
    expect(tapeHit(0, 0.8, false)).toBe(false);
    // em pé, a fita é comprida para baixo
    expect(tapeHit(0, 0.9, true)).toBe(true);
    expect(tapeHit(0.9, 0, true)).toBe(false);
  });
});

/* ───────── o que cada quadro desenha ───────── */

const passesOf = (view: TapeView, pose: TapePose, sample = -1) => {
  view.render(pose, sample);
  return view.passes;
};

describe("fita: só gira o que gira", () => {
  it("parada na pose: 7 passadas (as mesmas do Só o CD; 9 quando a sombra se refaz), só com as peças de dentro; carcaça e peças de fora ficam em textura", async () => {
    const { view, fake } = await realView();
    view.resize(placeFor(false));
    const pose = tapePose({ tilt: [0.1, 0.05], flip: 0 }, 0, false);
    // mexeu: plástico de trás e da frente, peças de fora de trás e da frente, as de dentro e o resto
    expect(passesOf(view, pose)).toBe(11);
    fake.log.layers.length = 0;
    fake.log.shadow = 0;
    // tocando: os carretéis andam, a pose não muda. Só as peças que giram se desenham; as outras de dentro vêm prontas
    // e se refazem junto com o mapa de sombra, a cada 4 quadros (2 passadas a mais: elas e a cópia guardada)
    const counts: number[] = [];
    for (let i = 0; i < 40; i++) {
      view.step(1 / 60, 1);
      counts.push(passesOf(view, pose));
    }
    expect(counts.filter((n) => n === 9)).toHaveLength(10);
    expect(counts.filter((n) => n === 7)).toHaveLength(30);
    const only = (mask: number) => fake.log.layers.filter((m) => m === mask).length;
    expect(only(1 << TURNING)).toBe(40);
    expect(only(1 << INSIDE)).toBe(10);
    // o mapa de sombra (com todas as peças de dentro) se refaz a cada 4 quadros, como antes
    expect(fake.log.shadow).toBe(10);
  });

  it("mexendo (ponteiro, virada, troca): tudo de novo, e a sombra a cada 2 quadros", async () => {
    const { view, fake } = await realView();
    view.resize(placeFor(false));
    fake.log.layers.length = 0;
    fake.log.shadow = 0;
    for (let i = 0; i < 20; i++) expect(passesOf(view, tapePose({ tilt: [0.01 * i, 0], flip: 0 }, 0, false))).toBe(11);
    const masks = new Set(fake.log.layers);
    for (const l of [...GLASS, ...OUTSIDE, INSIDE]) expect([...masks].some((m) => m & (1 << l))).toBe(true);
    expect(fake.log.shadow).toBe(10);
  });

  it("de perfil (no meio da volta), as peças de fora entram a cada quadro, ao lado das de dentro", async () => {
    const { view } = await realView();
    view.resize(placeFor(false));
    const side = tapePose({ tilt: [0, 0], flip: 0.5 }, 0, false);
    passesOf(view, side);
    const still = passesOf(view, side);
    expect(still).toBeGreaterThan(7);
    expect(still).toBeLessThanOrEqual(12);
  });

  it("de perfil, a imagem guardada das peças de trás não entra (ela é de uma pose antiga: a etiqueta pularia)", async () => {
    const { view } = await realView();
    view.resize(placeFor(false));
    const inner = view as unknown as { compose: THREE.ShaderMaterial[]; rt: { back: THREE.WebGLRenderTarget } };
    const base = () => inner.compose[0].uniforms.tBase.value as THREE.Texture | null;
    passesOf(view, tapePose({ tilt: [0, 0], flip: 0 }, 0, false));
    expect(base()).toBe(inner.rt.back.texture);
    // de perfil o alvo de trás não é desenhado (as peças de trás vão junto com as de dentro): a base fica vazia
    passesOf(view, tapePose({ tilt: [0, 0], flip: 0.5 }, 0, false));
    expect(base()).not.toBe(inner.rt.back.texture);
    expect(base()).not.toBeNull();
    // saindo do perfil, o alvo é refeito e volta a ser a base
    passesOf(view, tapePose({ tilt: [0, 0], flip: 1 }, 0, false));
    expect(base()).toBe(inner.rt.back.texture);
  });

  it(`parada: ${STILL_SAMPLES} amostras somadas (12 passadas cada), com a câmera e o sol andando um pouco`, async () => {
    const { view } = await realView();
    view.resize(placeFor(false));
    const pose = tapePose({ tilt: [0, 0], flip: 0 }, 0, false);
    const cams = new Set<string>();
    for (let s = 0; s < STILL_SAMPLES; s++) {
      expect(passesOf(view, pose, s)).toBe(12);
      cams.add(view.cam.projectionMatrix.elements.map((v) => v.toFixed(6)).join());
    }
    expect(cams.size).toBe(STILL_SAMPLES);
  });

  it("imagens do quadro: do tamanho do recorte (o canvas), 1/4 para o brilho; nenhuma maior que o limite do mockup", () => {
    for (const standing of [false, true]) {
      const place = placeFor(standing, 470 * 1.5);
      const r = regionSize(tapeRegion(place));
      expect(r.w).toBeLessThanOrEqual(2600);
      expect(Math.abs(r.w - place.w)).toBeLessThanOrEqual(2);
    }
    expect(regionSize({ w: 4000, h: 3000 })).toEqual({ w: 2600, h: 1950 });
  });

  it("memória das imagens do quadro numa caixa .np-art de 470 px a 1,5x (o computador comum)", async () => {
    const { view } = await realView();
    view.resize(placeFor(false, 470 * 1.5));
    // ~1,1 Mpx com MSAA 4x em meia precisão, como no mockup: até 140 MB (medir no Redmi)
    expect(view.memory()).toBeLessThan(140 * 2 ** 20);
    expect(view.memory()).toBeGreaterThan(20 * 2 ** 20);
  });
});

/* ───────── as imagens de cada música ───────── */

describe("fita: etiquetas e serigrafia no tamanho da tela", () => {
  it("o dobro dos pixels por mm da tela, até o tamanho do mockup (que chega na tela máxima)", () => {
    expect(printScale(4.3, PRINT_K.print)).toBeCloseTo((PRINT_HEADROOM * 4.3) / 27, 9);
    // na tela máxima (2600 px de recorte) a fita tem ~20 px por mm: o tamanho do mockup
    const kMax = 2600 / (TAPE.W * 1.3);
    expect(printScale(kMax, PRINT_K.print)).toBe(1);
    expect(printScale(0.01, PRINT_K.print)).toBeGreaterThan(0);
  });

  it("tamanho de cada imagem: no computador comum, ~1/10 da memória do mockup; nada passa de 4096 px", () => {
    const theme = tapeTheme("crystal", palette(synth("mid")));
    const k = placeFor(false, 470).k;
    const full = screenPrint("crystal", SONG, theme, "A");
    const here = screenPrint("crystal", SONG, theme, "A", printScale(k, PRINT_K.print));
    expect([full.width, full.height]).toEqual([Math.round(TAPE.W * 27), Math.round(TAPE.H * 27)]);
    expect((here.width * here.height) / (full.width * full.height)).toBeLessThan(0.15);
    // a etiqueta com o dobro dos pixels da tela
    expect(here.width / (TAPE.W * k)).toBeCloseTo(PRINT_HEADROOM, 1);
    for (const model of ["crystal", "smoke", "neon", "homemade"] as const)
      for (const side of ["A", "B"] as const) {
        const e = label(model, SONG, tapeTheme(model, palette(synth("vivid"))), side);
        if (e) expect(Math.max(e.canvas.width, e.canvas.height)).toBeLessThanOrEqual(4096);
      }
    const rel = relief("A");
    expect(Math.max(rel.width, rel.height)).toBeLessThanOrEqual(4096);
  });

  it("subida em partes: faixas de até 4 MB, com pausa entre elas, mipmaps no fim; desmontada no meio, nada sobra", async () => {
    const f = fakeGl(8, 8);
    const calls: string[] = [];
    const rows: number[] = [];
    const gl = new Proxy(f.gl, {
      get(t, p: string) {
        const v = (t as unknown as Record<string, unknown>)[p];
        if (typeof v !== "function") return v;
        return (...a: unknown[]) => {
          calls.push(p);
          if (p === "texSubImage2D") rows.push(a[5] as number);
          return (v as (...x: unknown[]) => unknown)(...a);
        };
      },
    });
    const src = new OffscreenCanvas(2711, 1723);
    let pauses = 0;
    const tex = await uploadInParts(gl, src, "premultiplied", async () => void pauses++, () => true, () => {});
    expect(tex).not.toBeNull();
    expect(rows.reduce((a, b) => a + b, 0)).toBe(1723);
    for (const r of rows) expect(r * 2711 * 4).toBeLessThanOrEqual(PART_BYTES);
    expect(pauses).toBe(rows.length);
    expect(calls.filter((c) => c === "texStorage2D")).toHaveLength(1);
    expect(calls.filter((c) => c === "generateMipmap")).toHaveLength(1);
    expect(calls.lastIndexOf("generateMipmap")).toBeGreaterThan(calls.lastIndexOf("texSubImage2D"));
    expect(f.live.textures.size).toBe(1);
    // o relevo (só o vermelho, em bytes guardados entre aberturas) sobe direto, em faixas, sem esperar cópia assíncrona
    rows.length = 0;
    const relief = new OffscreenCanvas(301, 97);
    const g = relief.getContext("2d");
    if (g) {
      g.fillStyle = "#808080";
      g.fillRect(0, 0, 301, 97);
      const bitmaps = calls.length;
      const img = redOf(relief);
      expect(img.red.length).toBe(301 * 97);
      expect(img.red[301 * 50 + 7]).toBe(g.getImageData(7, 50, 1, 1).data[0]);
      const red = await uploadInParts(gl, img, "red", async () => {}, () => true, () => {});
      expect(red).not.toBeNull();
      expect(rows.reduce((a, b) => a + b, 0)).toBe(97);
      expect(calls.slice(bitmaps).filter((c) => c === "texSubImage2D")).toHaveLength(rows.length);
      gl.deleteTexture(red);
    }
    // a fita sai no meio da subida: a textura é apagada
    let n = 0;
    const gone = await uploadInParts(gl, src, "color", async () => void n++, () => n < 2, () => {});
    expect(gone).toBeNull();
    expect(f.live.textures.size).toBe(1);
  });

  it("o lado B é a mesma música, com a letra B e as cores da etiqueta invertidas", () => {
    const theme = tapeTheme("crystal", palette(synth("mid")));
    const texts = (side: "A" | "B") => {
      const seenText: { text: string; fill: string }[] = [];
      class Rec {
        width: number;
        height: number;
        constructor(w: number, h: number) {
          this.width = w;
          this.height = h;
        }
        getContext() {
          let fill = "";
          return new Proxy({} as Record<string, unknown>, {
            get: (_t, p: string) => {
              if (p === "fillText") return (text: string) => seenText.push({ text, fill });
              if (p === "measureText") return (t: string) => ({ width: t.length });
              if (p === "createLinearGradient" || p === "createRadialGradient") return () => ({ addColorStop() {} });
              if (p === "fillStyle") return fill;
              return () => undefined;
            },
            set: (_t, p: string, v) => {
              if (p === "fillStyle") fill = String(v);
              return true;
            },
          });
        }
      }
      const g = globalThis as Record<string, unknown>;
      const before = g.OffscreenCanvas;
      g.OffscreenCanvas = Rec;
      try {
        label("crystal", SONG, theme, side);
      } finally {
        g.OffscreenCanvas = before;
      }
      return seenText;
    };
    const a = texts("A");
    const b = texts("B");
    const title = (l: typeof a) => l.filter((t) => t.text === SONG.title).at(-1)!.fill;
    expect(a.some((t) => t.text === "A")).toBe(true);
    expect(b.some((t) => t.text === "B")).toBe(true);
    expect(b.some((t) => t.text === "A")).toBe(false);
    // o título na cor da tinta no A e na do papel no B
    expect(title(a)).toBe(cssColor(theme.ink));
    expect(title(b)).toBe(cssColor(theme.paper));
    // o resto da música é a mesma
    const rest = (l: typeof a) => l.map((t) => t.text).filter((t) => t !== "A" && t !== "B");
    expect(rest(b)).toEqual(rest(a));
  });

  it("o que se lê na fita: o título sem participação, o artista, a faixa, o tempo e o formato", () => {
    expect(tapeSong({ title: "Faixa (feat. Outra Pessoa)", artist: "X", track: 3, duration: 200, format: "MP3 · 320 kbps" })).toEqual({
      title: "Faixa",
      artist: "X",
      track: 3,
      duration: 200,
      format: "MP3 · 320 kbps",
    });
    expect(tapeSong(undefined)).toEqual({ title: "", artist: "", track: 1, duration: 0, format: "MP3" });
  });
});

/* ───────── andando ───────── */

describe("fita: carretéis, andamento e lado", () => {
  const rest: TapeMotion = { speed: 0, seek: 0, progress: 0.3, turn: 0 };

  it("os carretéis pegam e param aos poucos, e chegam exatamente a 1 e a 0 (aí o laço dorme)", () => {
    let s = rest;
    let t = 0;
    while (s.speed < 1 && t < 10) {
      const n = stepMotion(s, true, 0.3, 0, 1 / 60, false);
      expect(n.speed - s.speed).toBeLessThanOrEqual(4 / 60 + 1e-9);
      s = n;
      t += 1 / 60;
    }
    expect(s.speed).toBe(1);
    while (s.speed > 0 && t < 20) {
      s = stepMotion(s, false, 0.3, 0, 1 / 60, false);
      t += 1 / 60;
    }
    expect(s.speed).toBe(0);
  });

  it("pular na música: a fita corre até o ponto novo, para o lado certo, sem pulo, e o giro a mais some", () => {
    let s = rest;
    let max = 0;
    for (let i = 0; i < 180; i++) {
      const n = stepMotion(s, false, 0.8, 0, 1 / 60, false);
      expect(Math.abs(n.progress - s.progress)).toBeLessThanOrEqual(0.5 * (1 - Math.exp(-7 / 60)) + 1e-9);
      expect(n.seek).toBeGreaterThanOrEqual(0);
      max = Math.max(max, n.seek);
      s = n;
    }
    expect(max).toBeGreaterThan(1);
    expect(s).toEqual({ speed: 0, seek: 0, progress: 0.8, turn: 0 });
  });

  it("virar o lado: meia volta até o lado B (sem pulo); com movimento reduzido, vai direto", () => {
    let s = rest;
    for (let i = 0; i < 120; i++) {
      const n = stepMotion(s, false, 0.3, 1, 1 / 60, false);
      expect(n.turn - s.turn).toBeLessThanOrEqual(Math.PI * (1 - Math.exp(-7 / 60)) + 1e-9);
      expect(n.turn).toBeGreaterThanOrEqual(s.turn);
      s = n;
    }
    expect(s.turn).toBe(Math.PI);
    expect(stepMotion(rest, true, 0.7, 1, 1 / 60, true)).toEqual({ speed: 0, seek: 0, progress: 0.7, turn: Math.PI });
  });

  it("a volta da troca: uma volta inteira, devagar no começo e no fim; veste a música nova de perfil", () => {
    expect(swapSpin(0)).toBe(0);
    expect(swapSpin(1)).toBe(2);
    expect(swapSpin(SWAP_AT)).toBeCloseTo(0.5, 9);
    // sem pulo: a cada 1/60 s, no máximo o que a curva dá no meio (3 x a média)
    const dt = 1 / 60 / SWAP_SECONDS;
    for (let t = 0; t < 1; t += dt) expect(swapSpin(t + dt) - swapSpin(t)).toBeLessThanOrEqual(6 * dt + 1e-9);
  });

  it("a pose: inclinada como no mockup (deitada e em pé) e seguindo o ponteiro", () => {
    expect(tapePose({ tilt: [0, 0], flip: 0 }, 0, false)).toEqual({ rx: BASE_TILT.lying[0], ry: BASE_TILT.lying[1] });
    expect(tapePose({ tilt: [0, 0], flip: 0 }, 0, true)).toEqual({ rx: BASE_TILT.standing[0], ry: BASE_TILT.standing[1] });
    // ponteiro em cima (tilt[1] > 0 no laço): a fita se inclina para trás no topo, como no mockup (0,2 por unidade)
    expect(tapePose({ tilt: [0, 0.22], flip: 0 }, 0, false).rx).toBeCloseTo(BASE_TILT.lying[0] - 0.2, 9);
    expect(tapePose({ tilt: [0.28, 0], flip: 0 }, 0, false).ry).toBeCloseTo(BASE_TILT.lying[1] + 0.28, 9);
    expect(tapePose({ tilt: [0, 0], flip: 1 }, Math.PI, false).ry).toBeCloseTo(BASE_TILT.lying[1] + 2 * Math.PI, 9);
  });
});

/* ───────── no laço do disco ───────── */

/** O desenho de mentira: anota cada quadro, cada música vestida e o que foi solto. */
function fakeDrawer() {
  const log = {
    renders: [] as { pose: TapePose; sample: number }[],
    dressed: [] as { look: TapeLook; pose: TapePose | undefined }[],
    looks: [] as { model: TapeModel; song: TapeSong; k: number; disposed: number }[],
    steps: [] as number[],
    snapshots: 0,
    mixes: [] as number[],
    places: [] as TapePlace[],
    disposed: false,
  };
  const drawer: TapeDrawer = {
    async look(model, _p, song, k, alive) {
      if (!alive()) return null;
      const entry = { model, song, k, disposed: 0 };
      log.looks.push(entry);
      return { theme: { model }, sides: [], env: null, light: null, light2: null, dispose: () => void entry.disposed++ } as unknown as TapeLook;
    },
    async build(first) {
      drawer.dress(first);
    },
    dress: (look) => log.dressed.push({ look, pose: log.renders.at(-1)?.pose }),
    resize: (p) => void log.places.push(p),
    render: (pose, sample) => void log.renders.push({ pose, sample }),
    step: (_dt, vel) => void log.steps.push(vel),
    progress: 0,
    snapshot: () => void log.snapshots++,
    setMix: (v) => void log.mixes.push(v),
    setBackdrop() {},
    dispose: () => void (log.disposed = true),
  };
  return { drawer, log };
}

async function make(o: { reducedMotion?: boolean; style?: "auto" | TapeModel; standing?: boolean; onSignal?: (s: unknown) => void; size?: [number, number] } = {}) {
  const fake = fakeGl(400, 400);
  const d = fakeDrawer();
  const size = pushedSize(o.size ?? [611, 461]);
  const disc = await createTape(
    fake.canvas,
    { reducedMotion: o.reducedMotion ?? false, size, onSignal: o.onSignal as never, style: o.style ?? "auto", standing: o.standing ?? false },
    async () => d.drawer,
  );
  return { fake, disc, ...d, size };
}
const song = (title: string) => ({ label: { title, artist: "Ninguém", track: 2, duration: 180, format: "MP3" } });
const lastRy = (log: ReturnType<typeof fakeDrawer>["log"]) => log.renders.at(-1)!.pose.ry;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe("fita no laço do disco", () => {
  it(`parada: um quadro, ${STILL_SAMPLES} amostras e dorme; tocando, um quadro por passo com os carretéis andando`, async () => {
    const { disc, log } = await make();
    tick();
    untilAsleep();
    expect(log.renders.map((r) => r.sample)).toEqual([-1, ...Array.from({ length: STILL_SAMPLES }, (_, i) => i)]);
    const n = log.renders.length;
    tick(5);
    expect(log.renders.length).toBe(n);
    disc.setPlaying(true);
    tick(120);
    expect(clock.frames.length).toBe(1); // não dorme tocando
    expect(log.renders.slice(n).every((r) => r.sample === -1)).toBe(true);
    expect(log.renders.length - n).toBe(120);
    expect(log.steps.at(-1)).toBe(1);
    // pausou: os carretéis param aos poucos, a fita soma as amostras e dorme
    disc.setPlaying(false);
    tick(200);
    untilAsleep();
    expect(log.renders.at(-1)!.sample).toBe(STILL_SAMPLES - 1);
    disc.dispose();
  });

  it("sem foco, tocando: a fita para inteira (nem o bolo de fita anda) e, de volta, pula para o ponto da música sem correr", async () => {
    const { disc, log, drawer } = await make();
    disc.setPlaying(true);
    disc.setProgress(0.3);
    tick(120);
    disc.setWatched(false);
    tick(200);
    untilAsleep();
    const n = log.renders.length;
    // a música anda 20% com a janela atrás de outra: nada se redesenha
    for (let i = 1; i <= 80; i++) {
      disc.setProgress(0.3 + i * 0.0025);
      tick(15);
    }
    untilAsleep();
    expect(log.renders.length).toBe(n);
    expect(drawer.progress).toBeCloseTo(0.3, 6);
    // o foco volta: o bolo de fita já está no ponto da música, e os carretéis só voltam a tocar (sem correr a fita)
    const k = log.steps.length;
    disc.setWatched(true);
    tick(60);
    expect(drawer.progress).toBeCloseTo(0.5, 6);
    expect(log.renders.length).toBeGreaterThan(n);
    expect(log.steps.slice(k).every((v) => v >= 0 && v <= 1)).toBe(true);
    disc.dispose();
  });

  it("um clique na fita vira o lado (e outro volta ao A); fora dela, nada; pelo teclado também", async () => {
    const signals: unknown[] = [];
    const { disc, log } = await make({ onSignal: (s) => signals.push(s) });
    tick();
    untilAsleep();
    const a = lastRy(log);
    disc.click(0, 0);
    tick(90);
    untilAsleep();
    expect(wrap(lastRy(log) - a - Math.PI)).toBeCloseTo(0, 6);
    disc.click(1.25, 0.9); // canto do canvas, fora da fita
    tick(90);
    untilAsleep();
    expect(wrap(lastRy(log) - a - Math.PI)).toBeCloseTo(0, 6);
    disc.flip();
    tick(90);
    untilAsleep();
    expect(wrap(lastRy(log) - a)).toBeCloseTo(0, 6);
    // a mãozinha só em cima da fita
    disc.pointer(0.2, 0.1);
    disc.pointer(1.25, 0.9);
    disc.leave();
    expect(signals).toEqual([{ cursor: true }, { cursor: false }]);
    disc.dispose();
  });

  it("música nova: uma volta de 0,78 s, veste de perfil, sem pulo, e começa no lado A (mesmo vindo do B)", async () => {
    const { disc, log } = await make();
    await disc.setCover("/capa/1", ["#203040", "#a05030"], song("Primeira"));
    await settle();
    tick();
    untilAsleep();
    disc.flip(); // lado B
    tick(90);
    untilAsleep();
    const start = log.renders.length;
    const dressed = log.dressed.length;
    const t0 = clock.now;
    await disc.setCover("/capa/2", ["#102030", "#c08040"], song("Segunda (feat. Alguém)"));
    await settle();
    tick(60);
    untilAsleep();
    // vestiu de perfil: a fita de lado para o olho (a pose da hora mostra a borda)
    const d = log.dressed.slice(dressed);
    expect(d).toHaveLength(1);
    const edge = Math.cos(d[0].pose!.ry - BASE_TILT.lying[1]);
    expect(Math.abs(edge)).toBeLessThan(0.75);
    // sem pulo: a cada quadro de 34 ms, no máximo o passo da volta mais o da virada para o lado A
    const r = log.renders.slice(start);
    const most = (6 * Math.PI * 0.034) / SWAP_SECONDS + Math.PI * (1 - Math.exp(-7 * 0.034)) + 1e-6;
    for (let i = 1; i < r.length; i++) expect(Math.abs(wrap(r[i].pose.ry - r[i - 1].pose.ry))).toBeLessThanOrEqual(most);
    // terminou no lado A, de frente
    expect(wrap(lastRy(log) - BASE_TILT.lying[1])).toBeCloseTo(0, 6);
    expect(clock.now - t0).toBeGreaterThan(SWAP_SECONDS * 1000);
    // a música impressa: o título sem participação
    expect(log.looks.at(-1)!.song.title).toBe("Segunda");
    disc.dispose();
  });

  it("com movimento reduzido: nada gira (nem tocando), sem volta; a música nova esmaece e o laço dorme", async () => {
    const { disc, log } = await make({ reducedMotion: true });
    // a primeira capa entra direto (a tela acabou de abrir)
    await disc.setCover("/capa/0", ["#203040", "#a05030"], song("Zero"));
    await settle();
    tick();
    untilAsleep();
    expect(log.snapshots).toBe(0);
    disc.setPlaying(true);
    disc.setProgress(0.5);
    tick();
    untilAsleep();
    expect(log.steps.every((v) => v === 0)).toBe(true);
    // tocando com movimento reduzido: a fita fica parada e o laço dorme
    const n = log.renders.length;
    tick(5);
    expect(log.renders.length).toBe(n);
    const poses = new Set(log.renders.map((r) => r.pose.ry.toFixed(6)));
    await disc.setCover("/capa/r", ["#223344", "#887766"], song("R"));
    await settle();
    const frames = untilAsleep();
    expect(log.snapshots).toBe(1);
    expect(log.mixes.at(-1)).toBe(1);
    expect(frames).toBeLessThan(80);
    // a fita nunca saiu da pose
    for (const r of log.renders) poses.add(r.pose.ry.toFixed(6));
    expect(poses.size).toBe(1);
    // a música anda: o bolo de fita é redesenhado só a cada passo visível
    const m = log.renders.length;
    disc.setProgress(0.5 + PACK_STEP / 2);
    untilAsleep();
    expect(log.renders.length).toBe(m);
    disc.setProgress(0.5 + PACK_STEP * 1.5);
    untilAsleep();
    expect(log.renders.length).toBeGreaterThan(m);
    disc.dispose();
  });

  it("Automático: o estilo vem da capa e a mesma capa dá sempre a mesma fita; estilo fixo ignora a capa", async () => {
    const expected = { dark: "smoke", vivid: "neon", light: "homemade", mid: "crystal" } as const;
    for (const [kind, model] of Object.entries(expected) as [keyof typeof expected, TapeModel][]) {
      const p = palette(synth(kind));
      expect(tapeModel("auto", p)).toBe(model);
      expect(tapeModel("auto", palette(synth(kind)))).toBe(tapeStyleFor(p));
      expect(tapeModel("neon", p)).toBe("neon");
    }
    const auto = await make();
    for (const i of [1, 2, 1]) {
      await auto.disc.setCover(`/capa/${i}`, ["#203040", "#a05030"], song(`F${i}`));
      await settle();
    }
    expect(new Set(auto.log.looks.slice(1).map((l) => l.model)).size).toBe(1);
    auto.disc.dispose();
    const fixed = await make({ style: "smoke" });
    await fixed.disc.setCover("/capa/x", ["#ffeeaa", "#ffffff"], song("X"));
    await settle();
    expect(fixed.log.looks.every((l) => l.model === "smoke")).toBe(true);
    fixed.disc.dispose();
  });

  it("a tela cresce muito: as imagens da música são refeitas maiores, sem volta, e as velhas saem", async () => {
    const { disc, log, size } = await make({ size: [300, 226] });
    await disc.setCover("/capa/1", ["#203040", "#a05030"], song("Uma"));
    await settle();
    tick(40);
    const before = log.looks.length;
    const k0 = log.looks.at(-1)!.k;
    size.set([310, 233]); // crescer pouco não refaz
    await settle();
    expect(log.looks.length).toBe(before);
    size.set([1200, 904]);
    await settle();
    tick(2);
    expect(log.looks.length).toBe(before + 1);
    expect(log.looks.at(-1)!.k).toBeGreaterThan(k0 * REPRINT_GROWTH);
    expect(log.looks.at(-2)!.disposed).toBe(1);
    expect(log.dressed.at(-1)!.look).toBeDefined();
    // já no tamanho do mockup, crescer mais não refaz nada
    const n = log.looks.length;
    size.set([2600, 1960]);
    await settle();
    size.set([4000, 3016]);
    await settle();
    expect(log.looks.length).toBe(n + 1);
    disc.dispose();
    // tudo solto uma vez só
    for (const l of log.looks) expect(l.disposed).toBe(1);
  });

  it("dispose solta cada música uma vez, o desenho e o contexto; música que chega depois sai junto", async () => {
    const { fake, disc, log } = await make();
    for (let i = 0; i < 4; i++) {
      await disc.setCover(`/capa/${i}`, ["#203040", "#a05030"], song(`F${i}`));
      await settle();
      tick(40);
    }
    const pending = disc.setCover("/capa/x", ["#000000", "#ffffff"], song("Tarde"));
    disc.dispose();
    await pending;
    await settle();
    expect(log.disposed).toBe(true);
    expect(fake.lostContext.called).toBe(true);
    for (const l of log.looks) expect(l.disposed).toBe(1);
    const n = log.renders.length;
    tick(5);
    expect(log.renders.length).toBe(n);
  });

  it("trocar de player com a música tocando: a fita velha para e solta tudo, a nova nasce tocando", async () => {
    const a = await make();
    a.disc.setPlaying(true);
    tick(10);
    a.disc.dispose();
    const b = await make();
    b.disc.setPlaying(true);
    const n = a.log.renders.length;
    tick(10);
    expect(a.log.renders.length).toBe(n);
    expect(b.log.renders.length).toBeGreaterThanOrEqual(10);
    expect(a.log.looks.every((l) => l.disposed === 1)).toBe(true);
    b.disc.dispose();
  });

  it("contexto perdido: o laço para e avisa (a tela cria outro)", async () => {
    const { fake, disc, log } = await make();
    let heard = false;
    void disc.lost?.then(() => (heard = true));
    disc.setPlaying(true);
    tick(3);
    fake.canvas.lose();
    await settle();
    expect(heard).toBe(true);
    const n = log.renders.length;
    tick(5);
    expect(log.renders.length).toBe(n);
    disc.dispose();
  });

  it("sem imagens de ponto flutuante na placa: não monta (a tela fica com o que faz hoje)", async () => {
    const fake = fakeGl(400, 400);
    const plain = new Proxy(fake.gl, { get: (t, p: string) => (p === "getExtension" ? (n: string) => (n === "EXT_color_buffer_float" ? null : t.getExtension(n)) : (t as unknown as Record<string, unknown>)[p]) });
    (fake.canvas as unknown as { getContext: () => unknown }).getContext = () => plain;
    const d = fakeDrawer();
    await expect(createTape(fake.canvas, { reducedMotion: false, size: pushedSize([400, 300]), style: "auto", standing: false }, async () => d.drawer)).rejects.toThrow();
    expect(fake.lostContext.called).toBe(true);
  });

  it("em pé no celular: o quadro e a pose de pé", async () => {
    const { disc, log } = await make({ standing: true, size: [461, 611] });
    tick();
    expect(log.places.at(-1)!.standing).toBe(true);
    expect(log.renders.at(-1)!.pose).toEqual({ rx: BASE_TILT.standing[0], ry: BASE_TILT.standing[1] });
    disc.dispose();
  });
});

/* ───────── escolha e leitor de tela ───────── */

describe("fita: escolha e leitor de tela", () => {
  it("o cartão Player oferece a fita, deitada no computador e em pé no celular, cada uma um desenho próprio", () => {
    expect(AVAILABLE.players).toContain("tape");
    const look = { player: "tape", cd: "loose", tape: "neon", drawing: "detailed" } as const;
    expect(stageOf(look)).toEqual({ kind: "tape", style: "neon", standing: false });
    expect(stageOf(look, true)).toEqual({ kind: "tape", style: "neon", standing: true });
    expect(stageKey(stageOf(look))).not.toBe(stageKey(stageOf(look, true)));
    expect(stageKey(stageOf(look))).not.toBe(stageKey(stageOf({ ...look, tape: "auto" })));
    expect(isPlayerStage(stageOf(look))).toBe(true);
    expect(frameOf(stageOf(look))).toBe(TAPE_FRAMES.lying);
    expect(frameOf(stageOf(look, true))).toBe(TAPE_FRAMES.standing);
  });

  it("preferência estragada ou com o nome do mockup vale o Automático", () => {
    const storage = (v: string) => ({ getItem: (k: string) => (k === TAPE_KEY ? v : k === "trackport-player" ? "tape" : null), setItem() {} });
    for (const v of ["memoria", "fume", "ouro", "", "{}"]) expect(loadLook(storage(v)).tape).toBe("auto");
    expect(loadLook(storage("homemade")).tape).toBe("homemade");
  });

  it("o leitor de tela ouve o que a fita faz", () => {
    const l = discLabel("Faixa", { kind: "tape", style: "auto", standing: false });
    expect(l).toContain("Fita cassete com Faixa");
    expect(l).toContain("vira o lado");
  });
});
