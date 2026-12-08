import { describe, expect, it } from "vitest";
import { normalizeGain } from "./audio/engine";
import { nextIndex, prevStep, shuffled, startQueue } from "./player";

describe("fila", () => {
  it("avança até o fim e para, ou volta ao começo com repetir tudo", () => {
    expect(nextIndex(0, 3, "off")).toBe(1);
    expect(nextIndex(2, 3, "off")).toBe(-1);
    expect(nextIndex(2, 3, "all")).toBe(0);
    expect(nextIndex(2, 3, "one")).toBe(-1); // repetir uma é tratado no fim da música
    expect(nextIndex(-1, 0, "all")).toBe(-1);
  });

  it("anterior: recomeça depois de 3 s, senão volta na fila ou para a lista de antes", () => {
    expect(prevStep(10, 4, 9, "off", false)).toEqual({ kind: "restart" });
    expect(prevStep(0, 4, 9, "off", false)).toEqual({ kind: "index", index: 3 });
    // começo da fila (com o aleatório, a clicada é a primeira): volta para o que tocava antes
    expect(prevStep(0, 0, 9, "all", true)).toEqual({ kind: "history" });
    expect(prevStep(0, 0, 9, "all", false)).toEqual({ kind: "index", index: 8 });
    expect(prevStep(0, 0, 9, "off", false)).toEqual({ kind: "restart" });
  });

  it("embaralha sem perder nem repetir itens", () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    const out = shuffled(items);
    expect(out).toHaveLength(50);
    expect([...out].sort((a, b) => a - b)).toEqual(items);
    expect(items[0]).toBe(0); // o original fica igual
  });

  it("tocar a lista: só as músicas dela, e com o aleatório o botão Tocar começa por qualquer uma", () => {
    const songs = Array.from({ length: 40 }, (_, i) => i);
    const sorted = (q: number[]) => [...q].sort((a, b) => a - b);

    // sem aleatório: na ordem, a partir da escolhida (o botão Tocar começa pela primeira)
    expect(startQueue(songs, 5, false)).toEqual({ queue: songs, index: 5 });
    expect(startQueue(songs, -1, false)).toEqual({ queue: songs, index: 0 });

    // aleatório com música clicada: ela primeiro, o resto embaralhado, nada de fora da lista
    const clicked = startQueue(songs, 7, true);
    expect(clicked.index).toBe(0);
    expect(clicked.queue[0]).toBe(7);
    expect(sorted(clicked.queue)).toEqual(songs);

    // aleatório pelo botão Tocar: a primeira também é sorteada
    const firsts = new Set<number>();
    for (let k = 0; k < 30; k++) {
      const out = startQueue(songs, -1, true);
      expect(out.index).toBe(0);
      expect(sorted(out.queue)).toEqual(songs);
      firsts.add(out.queue[0]);
    }
    expect(firsts.size).toBeGreaterThan(1);

    expect(startQueue([9], -1, true)).toEqual({ queue: [9], index: 0 });
  });
});

describe("volume igualado", () => {
  it("usa o ganho do ReplayGain sem passar do pico", () => {
    expect(normalizeGain(null, null)).toBe(1);
    expect(normalizeGain(-6, 1)).toBeCloseTo(0.501, 2);
    expect(normalizeGain(6, 0.9)).toBeCloseTo(1 / 0.9, 3); // subir 6 dB distorceria: para no pico
    expect(normalizeGain(20, null)).toBeCloseTo(10 ** (9 / 20), 3); // no máximo +9 dB
  });
});
