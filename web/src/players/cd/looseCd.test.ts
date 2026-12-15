import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pushedSize } from "../../nowplaying/discSize";
import { fake2d, fakeGl } from "../fakeGl";
import { frameCss, frameFit, framePlacement, framePoint, STAGE_FRAMES } from "../frames";
import { LABEL_SIZE, pressCode } from "./cdLabels";
import { createLooseCd, discCamera, discPose, PASSES_PER_FRAME } from "./looseCd";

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

const f = fake2d();
vi.stubGlobal("OffscreenCanvas", f.OffscreenCanvas);
vi.stubGlobal("createImageBitmap", f.createImageBitmap);
vi.stubGlobal("fetch", async () => ({ ok: false }));
beforeEach(() => {
  clock.frames = [];
  vi.spyOn(performance, "now").mockImplementation(() => clock.now);
});
afterEach(() => vi.restoreAllMocks());

async function make(reducedMotion = false) {
  const fake = fakeGl(400, 400);
  const disc = await createLooseCd(fake.canvas, { reducedMotion, size: pushedSize([400, 390]) });
  return { fake, disc };
}

describe("Só o CD (WebGL2)", () => {
  it(`desenha ${PASSES_PER_FRAME} passadas por quadro e dorme parado`, async () => {
    const { fake, disc } = await make();
    tick();
    const first = fake.counts.drawArrays ?? 0;
    expect(first).toBe(PASSES_PER_FRAME);
    tick(5);
    // pausado e sem ponteiro: nada muda, nada é desenhado
    expect(fake.counts.drawArrays).toBe(first);
    disc.setPlaying(true);
    tick(3);
    expect(fake.counts.drawArrays).toBe(first + 3 * PASSES_PER_FRAME);
    disc.dispose();
  });

  it("texturas do tamanho certo: capa 512, letras e riscos 1024, alvos de 1/4", async () => {
    const { fake, disc } = await make();
    expect(fake.uploads).toContainEqual([LABEL_SIZE, LABEL_SIZE]);
    expect(fake.uploads).toContainEqual([512, 512]);
    expect(fake.uploads).toContainEqual([400, 390]);
    expect(fake.uploads).toContainEqual([100, 97]);
    expect(Math.max(...fake.uploads.map(([w, h]) => w * h))).toBe(LABEL_SIZE * LABEL_SIZE);
    disc.dispose();
  });

  it("dispose apaga tudo e solta o contexto; trocar de capa várias vezes não deixa textura para trás", async () => {
    const { fake, disc } = await make();
    for (let i = 0; i < 6; i++) {
      void disc.setCover(null, ["#102030", "#a0b0c0"], { label: { title: `Música ${i}`, artist: "Banda" } });
      await settle();
      tick(60);
    }
    // vivas: as 2 do disco atual (capa e letras) + riscos + espectro + 3 alvos + 3 da luz + 3 dos reflexos nítidos
    expect(fake.live.textures.size).toBeLessThanOrEqual(2 + 1 + 1 + 3 + 3 + 3 + 2);
    disc.dispose();
    expect(fake.live.textures.size).toBe(0);
    expect(fake.live.framebuffers.size).toBe(0);
    expect(fake.live.programs.size).toBe(0);
    expect(fake.lostContext.called).toBe(true);
    const drawn = fake.counts.drawArrays;
    tick(5);
    expect(fake.counts.drawArrays).toBe(drawn);
  });

  it("contexto perdido: o laço para e avisa (a tela cria outro)", async () => {
    const { fake, disc } = await make();
    disc.setPlaying(true);
    tick(2);
    let lost = false;
    void disc.lost?.then(() => (lost = true));
    fake.canvas.lose();
    await settle();
    expect(lost).toBe(true);
    const drawn = fake.counts.drawArrays;
    tick(5);
    expect(fake.counts.drawArrays).toBe(drawn);
    disc.dispose();
  });

  it("movimento reduzido: a capa nova entra num fade, sem a volta", async () => {
    const { fake, disc } = await make(true);
    tick();
    await disc.setCover(null, ["#000000", "#ffffff"]);
    await disc.setCover(null, ["#ff0000", "#00ff00"]);
    await settle();
    const before = fake.counts.drawArrays;
    tick(30);
    // o fade de 0,6 s desenha e termina
    expect(fake.counts.drawArrays).toBeGreaterThan(before);
    const after = fake.counts.drawArrays;
    tick(10);
    expect(fake.counts.drawArrays).toBe(after);
    disc.dispose();
  });
});

describe("geometria do CD novo", () => {
  it("a pose vira meia volta por flip e o balanço anda só com o giro", () => {
    const a = discPose({ tilt: [0, 0], flip: 0, spin: 0 });
    const b = discPose({ tilt: [0, 0], flip: 1, spin: 0 });
    expect(b.z[2]).toBeCloseTo(-a.z[2], 6);
    expect(discPose({ tilt: [0, 0], flip: 0, spin: 0 })).toEqual(a);
    expect(discPose({ tilt: [0, 0], flip: 0, spin: 1 }).origin[1]).not.toBe(a.origin[1]);
  });

  it("a face vira para o ponteiro (o laço manda tilt[1] positivo com o ponteiro em cima, y da tela para cima)", () => {
    const rest = discPose({ tilt: [0, 0], flip: 0, spin: 0 });
    // ponteiro à direita: a normal vai para +x
    expect(discPose({ tilt: [0.2, 0], flip: 0, spin: 0 }).z[0]).toBeGreaterThan(rest.z[0]);
    // ponteiro embaixo (tilt[1] < 0): a normal desce
    expect(discPose({ tilt: [0, -0.2], flip: 0, spin: 0 }).z[1]).toBeLessThan(rest.z[1]);
    expect(discPose({ tilt: [0, 0.2], flip: 0, spin: 0 }).z[1]).toBeGreaterThan(rest.z[1]);
  });

  it("a câmera põe o centro do disco onde o quadro manda e o raio no tamanho certo", () => {
    const f = STAGE_FRAMES.cd;
    const w = 600;
    const h = Math.round((w * (f.top + f.bottom)) / (f.left + f.right));
    const cam = discCamera(w, h, f);
    const { cx, cy } = frameFit(w, h, f);
    expect(cx).toBeCloseTo(framePlacement(f).cx, 2);
    // o centro do disco projeta no ponto (cx, cy) do canvas
    expect(-cam.ray[2]).toBeCloseTo(cx * 2 - 1, 6);
    expect(-cam.ray[3]).toBeCloseTo(1 - cy * 2, 6);
    // 60 mm de raio = w / (left + right) pixels
    const pxPerMm = h / (2 * cam.camZ * cam.ray[1]);
    expect(pxPerMm * 60).toBeCloseTo(frameFit(w, h, f).scale, 3);
  });

  it("o canvas cobre a caixa e a sombra: estilo e ponteiro na unidade do disco", () => {
    const css = frameCss(STAGE_FRAMES.cd);
    expect(css.left).toBe("0.000%");
    expect(css.top).toBe("0.000%");
    expect(Number.parseFloat(css.width)).toBeGreaterThan(100);
    const r = { left: 0, top: 0, width: 271, height: 265 };
    const [x, y] = framePoint({ clientX: 125, clientY: 125 }, r, STAGE_FRAMES.cd);
    expect(Math.hypot(x, y)).toBeLessThan(0.01);
  });

  it("caixa fora da proporção (tablet): o disco continua redondo, inteiro e no centro da sobra", () => {
    const f = STAGE_FRAMES.cd;
    const fit = frameFit(511, 360, f);
    expect(fit.scale).toBeCloseTo(360 / (f.top + f.bottom), 6);
    expect(fit.cy).toBeCloseTo(f.top / (f.top + f.bottom), 6);
    expect(fit.cx * 511 - 1.25 * fit.scale).toBeGreaterThan(0);
    const cam = discCamera(511, 360, f);
    const pxPerMm = 360 / (2 * cam.camZ * cam.ray[1]);
    expect(pxPerMm * 60).toBeCloseTo(fit.scale, 3);
    // o ponteiro no centro do disco dá (0, 0)
    const [x, y] = framePoint({ clientX: fit.cx * 511, clientY: fit.cy * 360 }, { left: 0, top: 0, width: 511, height: 360 }, f);
    expect(Math.hypot(x, y)).toBeLessThan(1e-9);
  });

  it("número de prensa: o mesmo título dá sempre o mesmo, de 4 dígitos", () => {
    expect(pressCode("Música")).toBe(pressCode("Música"));
    expect(String(pressCode("x"))).toHaveLength(4);
  });
});
