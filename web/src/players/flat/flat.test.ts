import { afterEach, describe, expect, it, vi } from "vitest";
import { GROUP_SAMPLE, CENTER_SAMPLE, samplesFrom, type CoverSamples } from "../../nowplaying/coverSamples";
import { palette, tapeStyleFor } from "../palette";
import { flatColors } from "./colors";
import { CD_KEYS, visorText } from "./cdPlayer";
import { Pace, Spin, songSeconds, spinSteps, stepsFor } from "./spin";
import { reels, reelTurns } from "./tape";
import { armAngle } from "./vinyl";
import { LOOSE_CD } from "./cd";
import { CD_PLAYER } from "./cdPlayer";
import { VINYL } from "./vinyl";
import { TAPE } from "./tape";
import { FLAT } from "./index";
import { placeFlat } from "./place";
import { coverSource, latestOnly } from "./source";
import { CLASSIC_FRAME, STAGE_FRAMES } from "../frames";

afterEach(() => vi.unstubAllGlobals());

/** Amostras de uma cor só (RGB de 0 a 255). */
function flat(r: number, g: number, b: number): CoverSamples {
  const px = (n: number) => {
    const data = new Uint8ClampedArray(n * n * 4);
    for (let i = 0; i < n * n; i++) data.set([r, g, b, 255], i * 4);
    return { data, width: n };
  };
  return { groups: px(GROUP_SAMPLE), center: px(CENTER_SAMPLE) };
}

/** Uma animação falsa que guarda a taxa e o estado. */
function fakeAnimate() {
  const anim = {
    playbackRate: 0,
    playState: "paused" as string,
    updatePlaybackRate(r: number) {
      this.playbackRate = r;
    },
    play() {
      this.playState = "running";
    },
    pause() {
      this.playState = "paused";
    },
    cancel() {
      this.playState = "idle";
    },
  };
  return { anim, el: { animate: () => anim } as unknown as HTMLElement };
}

/** requestAnimationFrame falso: guarda o passo e deixa o teste rodá-lo num instante qualquer. */
function fakeFrames() {
  let cb: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => ((cb = f), 1));
  vi.stubGlobal("cancelAnimationFrame", () => (cb = undefined));
  return {
    at(ms: number) {
      const f = cb;
      cb = undefined;
      f?.(performance.now() + ms);
    },
  };
}

describe("Spin", () => {
  it("com movimento reduzido nunca sai do zero", () => {
    const { anim, el } = fakeAnimate();
    const frames = fakeFrames();
    const spin = new Spin(el, 0.5, true);
    spin.to(1, 500);
    frames.at(1000);
    expect(anim.playbackRate).toBe(0);
    expect(anim.playState).toBe("paused");
  });
  it("gira na taxa da base e termina pausado ao parar", () => {
    const { anim, el } = fakeAnimate();
    const frames = fakeFrames();
    const spin = new Spin(el, 0.5, false);
    spin.to(1, 500);
    frames.at(10_000);
    expect(anim.playState).toBe("running");
    expect(anim.playbackRate).toBeCloseTo(0.5, 6);
    spin.setRate(2);
    expect(anim.playbackRate).toBeCloseTo(2, 6);
    spin.to(0, 500);
    frames.at(10_000);
    expect(anim.playState).toBe("paused");
  });
});

describe("flatColors", () => {
  it("o estilo da fita é o da capa no automático e o pedido nos outros", () => {
    const s = flat(220, 30, 30);
    expect(flatColors(s, "auto").tape.model).toBe(tapeStyleFor(palette(s.groups)));
    expect(flatColors(s, "neon").tape.model).toBe("neon");
    expect(flatColors(s, "smoke").tape.model).toBe("smoke");
  });
});

describe("samplesFrom", () => {
  it("devolve as amostras do tamanho que as cores esperam", () => {
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(public width: number, public height: number) {}
        getContext() {
          const n = this.width;
          return { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(n * n * 4) }) };
        }
      },
    );
    const s = samplesFrom({} as CanvasImageSource);
    expect(s.groups.width).toBe(GROUP_SAMPLE);
    expect(s.center.width).toBe(CENTER_SAMPLE);
    expect(s.groups.data.length).toBe(GROUP_SAMPLE ** 2 * 4);
  });
});

describe("CD player", () => {
  it("visorText: faixa com dois dígitos, estado e tempo", () => {
    expect(visorText(3, true, 62)).toEqual({ track: "03", state: "▶", time: "1:02" });
    expect(visorText(12, false, 5)).toEqual({ track: "12", state: "❚❚", time: "0:05" });
    expect(visorText(1, true, NaN).time).toBe("0:00");
  });
  it("as teclas, na ordem", () => {
    expect(CD_KEYS.map((k) => k.key)).toEqual(["prev", "toggle", "next", "stop"]);
  });
});

describe("vinil", () => {
  it("armAngle no começo e no fim é o do mockup", () => {
    expect(armAngle(0)).toBeCloseTo(114.1562, 2);
    expect(armAngle(0.5)).toBeCloseTo(125.3753, 2);
    expect(armAngle(1)).toBeCloseTo(136.4523, 2);
  });
  it("armAngle cresce com o progresso e prende nas pontas", () => {
    let last = -Infinity;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const a = armAngle(p);
      expect(a).toBeGreaterThan(last);
      last = a;
    }
    expect(armAngle(-1)).toBe(armAngle(0));
    expect(armAngle(2)).toBe(armAngle(1));
  });
});

describe("fita", () => {
  it("reels: rolo cheio de um lado e cubo do outro, espelhados", () => {
    expect(reels(0).left).toBe(21);
    expect(reels(0).right).toBeCloseTo(7.2, 9);
    expect(reels(1).left).toBeCloseTo(reels(0).right, 9);
    expect(reels(1).right).toBeCloseTo(reels(0).left, 9);
    expect(reels(0.5).left).toBeCloseTo(15.6978, 3);
  });
  it("a área de fita somada não muda", () => {
    const area = (p: number) => reels(p).left ** 2 + reels(p).right ** 2;
    for (const p of [0, 0.2, 0.5, 0.9, 1]) expect(area(p)).toBeCloseTo(area(0), 6);
  });
  it("reelTurns: rolo fino gira mais rápido", () => {
    expect(reelTurns(21)).toBeLessThan(reelTurns(10));
    expect(reelTurns(21)).toBeCloseTo(0.3608, 3);
    expect(reelTurns(7.2)).toBeCloseTo(1.0522, 3);
  });
});

describe("os quatro desenhos", () => {
  it("têm as medidas do spec", () => {
    expect([LOOSE_CD.size, LOOSE_CD.anchor, LOOSE_CD.unitMm]).toEqual([[120, 120], [60, 60], 60]);
    expect([CD_PLAYER.size, CD_PLAYER.anchor, CD_PLAYER.unitMm]).toEqual([[148, 156], [74, 72], 60]);
    expect([VINYL.size, VINYL.anchor, VINYL.unitMm]).toEqual([[425, 356], [180, 178], 150.8]);
    expect([TAPE.size, TAPE.anchor, TAPE.unitMm]).toEqual([[100.4, 63.8], [50.2, 31.9], 50.2]);
  });
});

describe("placeFlat", () => {
  it("o CD fica com 0,8 da caixa e centrado", () => {
    const p = placeFlat(470, STAGE_FRAMES.cd, FLAT.cd);
    expect(p.k * 120).toBeCloseTo(376, 6);
    expect(p.left + 60 * p.k).toBeCloseTo(235, 6);
    expect(p.top + 60 * p.k).toBeCloseTo(235, 6);
  });
  it("o vinil chapado tem mesa: cabe inteiro na caixa, centrado, com 0,96 do lado maior (como no mockup)", () => {
    const p = placeFlat(470, STAGE_FRAMES.vinyl, FLAT.vinyl);
    const [w, h] = FLAT.vinyl.size;
    expect(w * p.k).toBeCloseTo(0.96 * 470, 6);
    expect(p.left).toBeCloseTo((470 - w * p.k) / 2, 6);
    expect(p.top).toBeCloseTo((470 - h * p.k) / 2, 6);
    expect(p.top).toBeGreaterThan(0);
  });
  it("o CD player sobe 0,225 raio (dy negativo)", () => {
    const p = placeFlat(470, STAGE_FRAMES["cd-player"], FLAT["cd-player"]);
    expect(235 - (p.top + FLAT["cd-player"].anchor[1] * p.k)).toBeCloseTo(0.225 * 60 * p.k, 6);
  });
  it("o quadro clássico no CD é igual ao do cd", () => {
    expect(placeFlat(470, CLASSIC_FRAME, FLAT.cd)).toEqual(placeFlat(470, STAGE_FRAMES.cd, FLAT.cd));
  });
  it("caixa maior, escala maior (redesenha no k novo)", () => {
    expect(placeFlat(600, STAGE_FRAMES.cd, FLAT.cd).k).toBeGreaterThan(placeFlat(470, STAGE_FRAMES.cd, FLAT.cd).k);
  });
});

describe("capa do player chapado", () => {
  it("sem capa, a fonte é o degradê das cores da música, nunca vazia", () => {
    const s = coverSource({ id: "96f323dd4b58f522", has_cover: false });
    expect(s.url).toBeNull();
    expect(s.colors).toHaveLength(2);
    expect(s.colors[0]).toMatch(/^#/);
  });
  it("com capa, a fonte leva o endereço", () => {
    expect(coverSource({ id: "ab", has_cover: true }).url).toContain("ab");
  });
  it("de dois pedidos seguidos, só o último é usado, mesmo resolvidos fora de ordem", async () => {
    const run = latestOnly();
    const used: string[] = [];
    let first!: (v: string) => void;
    let second!: (v: string) => void;
    const a = run(new Promise<string>((r) => (first = r)), (v) => used.push(v));
    const b = run(new Promise<string>((r) => (second = r)), (v) => used.push(v));
    second("novo");
    first("velho");
    await Promise.all([a, b]);
    expect(used).toEqual(["novo"]);
  });
});

describe("o que anda sozinho (spin.ts)", () => {
  it("songSeconds: a duração do player quando já tocou, a da lista antes", () => {
    expect(songSeconds(0.25, 80, 225)).toBeCloseTo(320, 6);
    expect(songSeconds(0, 0, 225)).toBe(225);
    expect(songSeconds(0, 0, -1)).toBe(0);
  });
  it("Pace: desvio além da tolerância pede rumo novo", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const pace = new Pace();
    pace.set(0.1, 100);
    now.mockReturnValue(11000); // 10 s depois: devia estar em 0,2
    expect(pace.off(0.2)).toBe(false);
    expect(pace.off(0.203)).toBe(false);
    expect(pace.off(0.21)).toBe(true);
    pace.set(0.5, 0); // parado: nunca desvia
    expect(pace.off(0.9)).toBe(false);
    now.mockRestore();
  });
});

describe("degraus do que anda devagar", () => {
  it("stepsFor: 2 por segundo num trecho, nunca menos de 1", () => {
    expect(stepsFor(300_000, 2)).toBe("steps(600)");
    expect(stepsFor(100, 2)).toBe("steps(1)");
  });
});

describe("giro em degraus (spin.ts)", () => {
  it("spinSteps: 30 mudanças por segundo em cruzeiro, pelo menos 8 degraus por volta", () => {
    expect(spinSteps(0.42)).toBe("steps(71)"); // CD solto
    expect(spinSteps(1)).toBe("steps(30)");
    expect(spinSteps(10)).toBe("steps(8)");
  });
});
