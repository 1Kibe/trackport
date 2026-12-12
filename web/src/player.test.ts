import { describe, expect, it } from "vitest";
import { normalizeGain } from "./audio/engine";
import { findEntry, nextIndex, prevStep, relink, shuffled, startQueue, withoutEntry } from "./player";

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

describe("fila: música repetida", () => {
  const song = (id: string) => ({ id });

  it("tirar da fila tira a entrada certa, não a primeira com o mesmo id", () => {
    const a = song("a");
    const b = song("b");
    const copy = { ...a }; // "Tocar a seguir" põe uma cópia
    const original = [a, b, copy];
    const out = withoutEntry(original, copy);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(a); // a da playlist fica
    expect(out[1]).toBe(b);
    expect(original).toHaveLength(3); // a lista de antes não muda
  });

  it("sem o objeto, acha pelo id; sem nada, devolve a mesma lista", () => {
    const list = [song("a"), song("b")];
    expect(findEntry(list, song("b"))).toBe(1);
    expect(withoutEntry(list, song("z"))).toBe(list);
  });

  it("desligar o aleatório volta para a entrada certa", () => {
    const a = song("a");
    const copy = { ...a };
    expect(findEntry([a, song("b"), copy], copy)).toBe(2);
  });

  it("a ordem restaurada do aparelho volta a usar os objetos da fila", () => {
    // o JSON cria objetos à parte para a fila e para a ordem original
    const queue = [song("b"), song("a"), song("a")];
    const original = [song("a"), song("b"), song("a"), song("x")];
    const out = relink(queue, original);
    expect(out[0]).toBe(queue[1]);
    expect(out[1]).toBe(queue[0]);
    expect(out[2]).toBe(queue[2]);
    expect(out[3]).toBe(original[3]); // fora da fila: fica como veio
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
