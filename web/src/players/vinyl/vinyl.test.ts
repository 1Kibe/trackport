import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVAILABLE, stageOf } from "../../look/look";
import { pushedSize } from "../../nowplaying/discSize";
import { discLabel } from "../../nowplaying/npLogic";
import { fake2d, fakeGl } from "../fakeGl";
import { frameCss, frameFit, STAGE_FRAMES } from "../frames";
import { isPlayerStage } from "../load";
import type { RGB } from "../palette";
import { Arm, type ArmPose, armAngle, LAMP, needleAt, PIVOT } from "./arm";
import {
  type ArmMotion,
  type ArmView,
  createVinyl,
  FADE_SECONDS,
  LIGHT,
  MAX_SAMPLES,
  PASSES_PER_FRAME,
  SPIN,
  STROBE_ROWS,
  samplesFor,
  STRIPS,
  stepArm,
  stepSpeed,
  strobeDrift,
  vinylCamera,
} from "./vinyl";
import { GROOVE_SIZE, grooveData, LABEL_SIZE, labelLine, pressNumber } from "./vinylArt";
import { PLATTER, VINYL } from "./vinylShaders";

// O vinil: o toca-discos do mockup por cima da seda. Aqui, o que dá para provar sem placa de vídeo: o lugar de
// cada peça (com a geometria de verdade do braço), o braço e o prato andando sem pulo, quantas passadas cada
// quadro desenha, o tamanho das texturas e que nada sobra ao desmontar.

// os quadros andam na mão: o laço pede um quadro por vez (discPace.ts lê o requestAnimationFrame ao carregar,
// por isso a troca vem antes dos imports)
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

const f2d = fake2d();
vi.stubGlobal("OffscreenCanvas", f2d.OffscreenCanvas);
vi.stubGlobal("createImageBitmap", f2d.createImageBitmap);
vi.stubGlobal("fetch", async () => ({ ok: false }));
beforeEach(() => {
  clock.frames = [];
  vi.spyOn(performance, "now").mockImplementation(() => clock.now);
});
afterEach(() => vi.restoreAllMocks());

/* ───────── o lugar de cada peça ───────── */

const FRAME = STAGE_FRAMES.vinyl;
const W = Math.round((FRAME.left + FRAME.right) * 200);
const H = Math.round((FRAME.top + FRAME.bottom) * 200);
const view = vinylCamera(W, H);
const fit = frameFit(W, H, FRAME);
/** Um ponto do mundo (mm; o centro do disco na origem, z para cima) na unidade do quadro: o raio do disco, y para baixo. */
function onFrame(p: THREE.Vector3): [number, number] {
  const v = p.clone().project(view.cam);
  return [(((v.x + 1) / 2) * W - fit.cx * W) / fit.scale, ((1 - v.y) / 2) * H / fit.scale - (fit.cy * H) / fit.scale];
}
const inside = (q: [number, number]) => q[0] >= -FRAME.left && q[0] <= FRAME.right && q[1] >= -FRAME.top && q[1] <= FRAME.bottom;

/** O braço de verdade (a geometria do mockup), montado sem placa de vídeo: os vértices em cada pose. */
type ArmInside = { assemble(): void; place(p: ArmPose): void };
const realArm = (() => {
  let arm: Arm | null = null;
  return () => {
    if (!arm) {
      arm = new Arm({ shadowMap: {} } as unknown as THREE.WebGLRenderer);
      (arm as unknown as ArmInside).assemble();
    }
    return arm;
  };
})();
function armPoints(pose: ArmPose): [number, number][] {
  const arm = realArm();
  (arm as unknown as ArmInside).place(pose);
  arm.scene.updateMatrixWorld(true);
  const out: [number, number][] = [];
  const v = new THREE.Vector3();
  arm.scene.traverse((o) => {
    const pos = (o as THREE.Mesh).geometry?.getAttribute?.("position");
    if (!(o as THREE.Mesh).isMesh || !pos) return;
    // um vértice a cada 3 basta: os mais distantes estão em todas as peças, com folga de um pixel
    for (let i = 0; i < pos.count; i += 3) out.push(onFrame(v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)));
  });
  return out;
}
const POSES: ArmPose[] = [];
for (const p of [0, 0.25, 0.5, 0.75, 1]) for (const lift of [0, 1]) POSES.push({ needle: needleAt(p), lift, glow: 0 });

describe("vinil: lugar na tela", () => {
  // conta pesada (o braço inteiro em cada pose): com os outros arquivos rodando junto, passa dos 5 s padrão
  it("o braço de verdade, em qualquer ponto da música e erguido ou não, cabe no canvas", () => {
    for (const pose of POSES) for (const q of armPoints(pose)) expect(inside(q)).toBe(true);
  }, 30_000);

  it("o braço nunca encosta no texto: com o vão mais curto entre as colunas (40 px numa caixa de 470), sobram 10 px", () => {
    let right = -Infinity;
    for (const pose of POSES) for (const q of armPoints(pose)) right = Math.max(right, q[0]);
    // do centro do disco à borda direita da caixa .np-art, em pixels de uma caixa de 470
    const overhang = ((right + (FRAME.dx ?? 0) - FRAME.box / 2) / FRAME.box) * 470;
    expect(overhang).toBeLessThanOrEqual(30);
    // e não sobra espaço demais: o disco fica onde os mockups põem (mais à direita, o contrapeso encostaria)
    expect(overhang).toBeGreaterThan(20);
  });

  it("o prato inteiro e o escuro em volta dele cabem; na borda do canvas a seda escurece menos que meio tom", () => {
    for (let a = 0; a < 64; a++) {
      const c = Math.cos((a / 64) * 2 * Math.PI);
      const s = Math.sin((a / 64) * 2 * Math.PI);
      for (const z of [0, -14]) expect(inside(onFrame(new THREE.Vector3(PLATTER.RING * c, PLATTER.RING * s, z)))).toBe(true);
    }
    // o escuro da mesa (table() em vinylShaders.ts) longe do prato, na borda do canvas
    const veil = (m: number) => {
      const d = Math.max(m - PLATTER.RING, 0);
      return (1 - 0.62 * Math.exp(-d * 0.1)) * (1 - 0.6 * Math.exp(-d * 1.2));
    };
    // de cada lado (esquerda, longe, perto), o primeiro ponto da mesa fora do canvas
    for (const [x, y] of [
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      let m = PLATTER.RING;
      while (inside(onFrame(new THREE.Vector3(x * m, y * m, -14)))) m += 0.5;
      expect(1 - veil(m) ** (1 / 2.2)).toBeLessThan(0.5 / 255);
    }
  });

  it("a sombra do braço na seda (as formas de shadow() em vinylShaders.ts) cabe no canvas", () => {
    const k = new THREE.Vector2(LIGHT.key[0] / LIGHT.key[2], LIGHT.key[1] / LIGHT.key[2]);
    const pivot = new THREE.Vector2(...PIVOT);
    const lamp = new THREE.Vector2(...LAMP);
    /** um disco de sombra na mesa (z = -14), com o centro em `c` e o raio até onde ela some */
    const round = (c: THREE.Vector2, r: number) => {
      for (let a = 0; a < 32; a++) {
        const p = c.clone().add(new THREE.Vector2(Math.cos(a), Math.sin(a)).multiplyScalar(r));
        expect(inside(onFrame(new THREE.Vector3(p.x, p.y, -14)))).toBe(true);
      }
    };
    for (let i = 0; i <= 10; i++) {
      const needle = new THREE.Vector2(...needleAt(i / 10));
      const u = needle.clone().sub(pivot).normalize();
      // o contrapeso (17 mm acima), a base (4 mm) e a lâmpada (-5 mm): a sombra cai a k * (altura + 14)
      for (let t = 0; t <= 1; t += 0.25) round(pivot.clone().sub(u.clone().multiplyScalar(44 * t)).sub(k.clone().multiplyScalar(31)), 22);
      round(pivot.clone().sub(k.clone().multiplyScalar(18)), 49);
      round(lamp.clone().sub(k.clone().multiplyScalar(9)), 11);
    }
  });

  it("a câmera põe o centro do disco onde o quadro manda e o raio no tamanho certo", () => {
    const c = onFrame(new THREE.Vector3(0, 0, 0));
    expect(Math.abs(c[0])).toBeLessThan(1e-6);
    expect(Math.abs(c[1])).toBeLessThan(1e-6);
    // de lado o raio é o do disco (a inclinação de 9° encurta só na vertical)
    const r = onFrame(new THREE.Vector3(VINYL.R, 0, 0));
    expect(r[0]).toBeCloseTo(1, 2);
    expect(view.pxPerMm * VINYL.R).toBeCloseTo(fit.scale, 6);
  });

  it("o disco tem 1,5 vez o raio do Só o CD e fica à esquerda dele, como nos mockups", () => {
    // na mesma caixa .np-art: o CD tem 2,5 raios de caixa; o vinil, 2,5 / 1,5
    expect(STAGE_FRAMES.cd.box / FRAME.box).toBeCloseTo(1.5, 6);
    // o centro, em raios de CD: entre os dois mockups (0,71 no computador, 0,82 no celular) e o que o texto deixa
    const shift = (FRAME.dx ?? 0) * 1.5;
    expect(shift).toBeLessThan(-0.7);
    expect(shift).toBeGreaterThan(-1.05);
    // o canvas na caixa: o centro do disco onde o quadro diz
    const css = frameCss(FRAME);
    const left = Number.parseFloat(css.left) / 100;
    const width = Number.parseFloat(css.width) / 100;
    expect(left + (width * FRAME.left) / (FRAME.left + FRAME.right)).toBeCloseTo(0.5 + (FRAME.dx ?? 0) / FRAME.box, 4);
  });
});

/* ───────── o braço e o prato andando ───────── */

describe("vinil: braço e prato", () => {
  it("a agulha entra pela borda (145 mm), anda até 62 mm e o braço tem sempre 230 mm", () => {
    for (let i = 0; i <= 20; i++) {
      const [x, y] = needleAt(i / 20);
      expect(Math.hypot(x - PIVOT[0], y - PIVOT[1])).toBeCloseTo(230, 6);
      expect(Math.hypot(x, y)).toBeCloseTo(145 - (83 * i) / 20, 6);
    }
    // o braço gira sempre para o mesmo lado conforme a música anda
    let last = armAngle(needleAt(0));
    for (let i = 1; i <= 20; i++) {
      const a = armAngle(needleAt(i / 20));
      expect(a).toBeLessThan(last);
      last = a;
    }
  });

  it("tocando, a agulha segue a música sem subir", () => {
    let s: ArmMotion = { progress: 0.3, lift: 0 };
    for (let i = 1; i <= 60; i++) {
      s = stepArm(s, 0.3 + i * 0.0005, true, 1 / 60, false);
      expect(s.lift).toBe(0);
      expect(s.progress).toBeCloseTo(0.3 + i * 0.0005, 9);
    }
  });

  it("pular na música: sobe, vai pelo alto, desce no ponto novo; nada pula", () => {
    let s: ArmMotion = { progress: 0.6, lift: 0 };
    const dt = 1 / 60;
    let moved = false;
    for (let i = 0; i < 240; i++) {
      const n = stepArm(s, 0.1, true, dt, false);
      // só anda lá no alto
      if (n.progress !== s.progress) {
        expect(n.lift > 0.7 || Math.abs(0.1 - s.progress) <= 0.004).toBe(true);
        moved = true;
      }
      // cada passo é pequeno: a 60 quadros, no máximo 12% da subida e 10% do caminho
      expect(Math.abs(n.lift - s.lift)).toBeLessThanOrEqual(0.12);
      expect(Math.abs(n.progress - s.progress)).toBeLessThanOrEqual(0.1 * 0.5 + 1e-9);
      s = n;
    }
    expect(moved).toBe(true);
    expect(s).toEqual({ progress: 0.1, lift: 0 });
  });

  it("pausado, o braço sobe e fica onde estava; com movimento reduzido, vai direto", () => {
    let s: ArmMotion = { progress: 0.4, lift: 0 };
    for (let i = 0; i < 120; i++) s = stepArm(s, 0.4, false, 1 / 60, false);
    expect(s).toEqual({ progress: 0.4, lift: 1 });
    expect(stepArm({ progress: 0.9, lift: 0 }, 0.2, true, 1 / 60, true)).toEqual({ progress: 0.2, lift: 0 });
    expect(stepArm({ progress: 0.9, lift: 0 }, 0.2, false, 1 / 60, true)).toEqual({ progress: 0.2, lift: 1 });
  });

  it("o prato pesa: pega e para aos poucos, e chega exatamente a 33⅓ e a zero (aí o laço dorme)", () => {
    let v = 0;
    let t = 0;
    while (v < 1 && t < 10) {
      const n = stepSpeed(v, true, 1 / 60);
      expect(n - v).toBeLessThanOrEqual(2.6 / 60 + 1e-9);
      v = n;
      t += 1 / 60;
    }
    expect(v).toBe(1);
    expect(t).toBeGreaterThan(1.5);
    expect(t).toBeLessThan(5);
    while (v > 0 && t < 20) {
      v = stepSpeed(v, false, 1 / 60);
      t += 1 / 60;
    }
    expect(v).toBe(0);
  });

  it("pontinhos do prato: a fileira de 180 fica parada a 33⅓ na luz de 100 lampejos; as outras andam devagar", () => {
    expect(SPIN).toBeCloseTo((2 * Math.PI * 100) / 3 / 60, 3);
    expect(Math.abs(strobeDrift(1, 180))).toBeLessThan(1e-3);
    for (const n of STROBE_ROWS.filter((r) => r !== 180)) {
      expect(Math.abs(strobeDrift(1, n))).toBeGreaterThan(0.05);
      expect(Math.abs(strobeDrift(1, n))).toBeLessThan(0.25);
    }
  });
});

/* ───────── no laço do disco ───────── */

/** Um braço de mentira: guarda as poses e quantas vezes a imagem foi refeita. */
function fakeArm() {
  const log = { poses: [] as ArmPose[], renders: 0, colors: [] as RGB[], disposed: false, resized: 0 };
  let pose: ArmPose = { needle: needleAt(0), lift: 0, glow: 0 };
  let shown: ArmPose = { needle: [9, 9], lift: -1, glow: -1 };
  const tex = {};
  const view: ArmView = {
    where: [0.4, 0.1, 3, 3],
    get shown() {
      return shown;
    },
    texture: () => (log.renders ? (tex as WebGLTexture) : null),
    setColor: (c) => log.colors.push(c),
    setPose(p) {
      pose = p;
      log.poses.push(p);
      return Math.abs(armAngle(p.needle) - armAngle(shown.needle)) > 1e-5 || Math.abs(p.lift - shown.lift) > 0.002 || Math.abs(p.glow - shown.glow) > 0.01;
    },
    resize: () => void log.resized++,
    render() {
      log.renders++;
      shown = pose;
      return true;
    },
    touched() {},
    dispose() {
      log.disposed = true;
    },
  };
  return { view, log };
}

async function make(reducedMotion = false, onSignal?: (s: { cursor: boolean } | { key: string }) => void) {
  const fake = fakeGl(400, 400);
  const arm = fakeArm();
  const size = pushedSize([672, 580]);
  const disc = await createVinyl(fake.canvas, { reducedMotion, size, onSignal: onSignal as never }, async () => arm.view);
  return { fake, disc, arm, size };
}
const draws = (f: ReturnType<typeof fakeGl>) => f.counts.drawArrays ?? 0;
/** Anda quadros até o laço dormir; devolve quantos desenhou. */
function untilAsleep(limit = 400) {
  let n = 0;
  while (clock.frames.length && n < limit) {
    tick();
    n++;
  }
  return n;
}

describe("vinil no laço do disco", () => {
  it(`forma a cena parada em ${MAX_SAMPLES} amostras e dorme; tocando, ${PASSES_PER_FRAME} passadas por quadro`, async () => {
    const { fake, disc, arm } = await make();
    // a primeira amostra sai na montagem, uma faixa por desenho; depois, as faixas de cada quadro: a GPU falsa nunca
    // atrasa, então o orçamento sobe uma por quadro até o teto de samplesFor, e as faixas seguidas da mesma amostra
    // vão num desenho só
    let frames = 0;
    let sampleDraws = STRIPS;
    for (let n = 1, part = 0, budget = 1; n < MAX_SAMPLES; frames++) {
      budget = Math.min(samplesFor(0) * STRIPS, budget + 1);
      let parts = Math.min(budget, samplesFor(n) * STRIPS); // diminui ao andar as faixas
      while (parts > 0 && n < MAX_SAMPLES) {
        const take = Math.min(parts, STRIPS - part);
        sampleDraws++;
        parts -= take;
        part += take;
        if (part === STRIPS) {
          part = 0;
          n++;
        }
      }
    }
    tick();
    untilAsleep();
    // cada quadro desenhado: as faixas do momento + 7 passadas; depois, pausado, nada
    expect(draws(fake)).toBe(sampleDraws + frames * PASSES_PER_FRAME);
    expect(fake.counts.scissor ?? 0).toBeGreaterThan(0);
    const asleep = draws(fake);
    tick(5);
    expect(draws(fake)).toBe(asleep);
    // tocando: o prato gira e o braço desce; com tudo assentado, só as 7 passadas e o braço parado
    disc.setPlaying(true);
    tick(200);
    const renders = arm.log.renders;
    const before = draws(fake);
    tick(10);
    expect(draws(fake)).toBe(before + 10 * PASSES_PER_FRAME);
    expect(arm.log.renders).toBe(renders);
    // a agulha anda com a música: a imagem do braço se refaz só quando ela se mexe
    disc.setProgress(0.0001);
    tick(2);
    expect(arm.log.renders).toBe(renders + 1);
    disc.dispose();
  });

  it("texturas: rótulo 512, sulcos 2048 x 2, alvos do canvas e de 1/4, sem nada maior", async () => {
    const { fake, disc } = await make();
    expect(fake.uploads).toContainEqual([LABEL_SIZE, LABEL_SIZE]);
    expect(fake.uploads).toContainEqual([GROOVE_SIZE, 2]);
    expect(fake.uploads).toContainEqual([672, 580]);
    expect(fake.uploads).toContainEqual([168, 145]);
    for (const [w, h] of fake.uploads) expect(w * h).toBeLessThanOrEqual(672 * 580);
    disc.dispose();
  });

  it("dispose apaga tudo, solta o braço e o contexto; trocar de música várias vezes não deixa textura para trás", async () => {
    const { fake, disc, arm } = await make();
    tick();
    untilAsleep();
    const base = fake.live.textures.size;
    for (let i = 0; i < 4; i++) {
      await disc.setCover(`/capa/${i}`, ["#203040", "#a05030"], { label: { title: `Faixa ${i}`, artist: "Ninguém" } });
      await settle();
      untilAsleep();
    }
    // os dois retratos da troca existem depois da primeira; nada mais cresce
    expect(fake.live.textures.size).toBeLessThanOrEqual(base + 2);
    disc.dispose();
    expect(fake.live.textures.size).toBe(0);
    expect(fake.live.framebuffers.size).toBe(0);
    expect(fake.live.programs.size).toBe(0);
    expect(fake.lostContext.called).toBe(true);
    expect(arm.log.disposed).toBe(true);
    // e o laço para
    const after = draws(fake);
    tick(5);
    expect(draws(fake)).toBe(after);
  });

  it("música nova logo depois de o canvas mudar de tamanho: sem retrato da cena vazia (era um quadrado preto)", async () => {
    const { fake, disc, size } = await make();
    tick();
    untilAsleep();
    // a cena refeita no tamanho novo ainda não tem amostra (o degrau de qualidade desce numa placa lenta)
    size.set([600, 520]);
    const fbs = fake.live.framebuffers.size;
    await disc.setCover("/capa/nova", ["#203040", "#a05030"], { instantMs: 1e9, label: { title: "Nova", artist: "Ninguém" } });
    await settle();
    // os dois retratos da troca (alvos com framebuffer) não nasceram: a troca foi seca
    expect(fake.live.framebuffers.size).toBe(fbs);
    disc.dispose();
  });

  it("capa que chega depois do dispose sai junto (nem a meio caminho, entre a capa e o rótulo)", async () => {
    const { fake, disc } = await make();
    const pending = disc.setCover("/capa/x", ["#000000", "#ffffff"], { label: { title: "A", artist: "B" } });
    disc.dispose();
    await pending;
    await settle();
    expect(fake.live.textures.size).toBe(0);
  });

  it("contexto perdido: o laço para e avisa (a tela cria outro)", async () => {
    const { fake, disc } = await make();
    let heard = false;
    void disc.lost?.then(() => (heard = true));
    disc.setPlaying(true);
    tick(3);
    fake.canvas.lose();
    await settle();
    expect(heard).toBe(true);
    const n = draws(fake);
    tick(5);
    expect(draws(fake)).toBe(n);
    disc.dispose();
  });

  it("música nova: o braço sobe antes de andar, vai ao começo e desce; a cena nova aparece em 0,55 s", async () => {
    const { fake, disc, arm } = await make();
    disc.setPlaying(true);
    disc.setProgress(0.7);
    tick(400);
    expect(arm.log.poses.at(-1)?.lift).toBe(0);
    arm.log.poses.length = 0;
    await disc.setCover("/capa/nova", ["#102030", "#c08040"], { label: { title: "Outra", artist: "Alguém" } });
    disc.setProgress(0);
    await settle();
    const start = clock.now;
    let n0 = draws(fake);
    tick(400);
    const poses = arm.log.poses;
    const firstMove = poses.findIndex((p) => Math.hypot(p.needle[0] - needleAt(0.7)[0], p.needle[1] - needleAt(0.7)[1]) > 0.01);
    expect(firstMove).toBeGreaterThan(0);
    expect(poses[firstMove].lift).toBeGreaterThan(0.7);
    expect(poses[firstMove - 1].lift).toBeGreaterThan(0.5);
    expect(poses.at(-1)).toMatchObject({ lift: 0 });
    expect(Math.hypot(poses.at(-1)!.needle[0] - needleAt(0)[0], poses.at(-1)!.needle[1] - needleAt(0)[1])).toBeLessThan(1e-9);
    // a cor do vinil (borda e cápsula do braço) é a da capa nova
    expect(arm.log.colors.length).toBeGreaterThanOrEqual(2);
    // a cena se refez: mais amostras do que um quadro só, e terminou em tempo curto
    n0 = draws(fake) - n0;
    expect(n0).toBeGreaterThan(MAX_SAMPLES);
    expect(clock.now - start).toBeGreaterThan(FADE_SECONDS * 1000);
    disc.dispose();
  });

  it("com movimento reduzido, o prato não gira, o braço vai direto e a música nova só esmaece", async () => {
    const { fake, disc, arm } = await make(true);
    tick();
    untilAsleep();
    disc.setPlaying(true);
    disc.setProgress(0.5);
    tick();
    // o braço já está no lugar e embaixo, sem animação
    expect(arm.log.poses.at(-1)).toMatchObject({ lift: 0, needle: needleAt(0.5) });
    untilAsleep();
    // tocando com movimento reduzido: nada gira, o laço dorme
    const n = draws(fake);
    tick(5);
    expect(draws(fake)).toBe(n);
    await disc.setCover("/capa/r", ["#223344", "#887766"], { label: { title: "R", artist: "S" } });
    await settle();
    const frames = untilAsleep();
    // esmaece (a cena nova se forma e aparece) e volta a dormir
    expect(frames).toBeGreaterThan(5);
    expect(frames).toBeLessThan(60);
    disc.dispose();
  });

  it("o toca-discos não segue o ponteiro: avisa uma vez que o cursor é o de sempre; o clique não vira nada", async () => {
    const signals: unknown[] = [];
    const { disc } = await make(false, (s) => signals.push(s));
    disc.pointer?.(0.1, 0.1);
    disc.pointer?.(0.2, 0.2);
    expect(signals).toEqual([{ cursor: false }]);
    disc.dispose();
  });
});

/* ───────── escolha, nome e impressos ───────── */

describe("vinil: escolha e leitor de tela", () => {
  it("o cartão Player oferece o vinil, que vira um desenho próprio, carregado só quando escolhido", () => {
    expect(AVAILABLE.players).toContain("vinyl");
    expect(stageOf({ player: "vinyl", cd: "loose", tape: "auto", drawing: "detailed" })).toEqual({ kind: "vinyl" });
    expect(isPlayerStage({ kind: "vinyl" })).toBe(true);
  });

  it("o leitor de tela ouve o que o toca-discos faz", () => {
    const label = discLabel("Faixa", { kind: "vinyl" });
    expect(label).toContain("Toca-discos com Faixa");
    expect(label).toContain("braço");
  });

  it("rótulo: título e artista em volta, com o que faltar preenchido; número de prensa fixo por música", () => {
    expect(labelLine({ title: "Doze Casas", artist: "Íris Valente" })).toBe("DOZE CASAS  ·  ÍRIS VALENTE");
    expect(labelLine({ title: "", artist: "" })).toBe("SEM TÍTULO  ·  ARTISTA DESCONHECIDO");
    expect(labelLine({ title: "x".repeat(200), artist: "y" }).length).toBeLessThanOrEqual(72);
    expect(pressNumber("Doze Casas")).toBe(pressNumber("Doze Casas"));
    expect(pressNumber("Doze Casas")).toMatch(/^TP-\d{4}-A1$/);
  });

  it("o ruído dos sulcos é sempre o mesmo (uma tira de 2048 x 2)", () => {
    const a = grooveData();
    expect(a.length).toBe(GROOVE_SIZE * 2 * 4);
    expect(grooveData()).toEqual(a);
  });
});
