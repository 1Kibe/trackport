import { describe, expect, it } from "vitest";
import { createQueueKeys, movedTo } from "./queueKeys";

const song = (id: string) => ({ id });

describe("fila: chaves estáveis", () => {
  it("tirar uma música mantém a chave das outras", () => {
    const keysOf = createQueueKeys();
    const [a, b, c] = [song("a"), song("b"), song("c")];
    const before = keysOf([a, b, c]);
    const after = keysOf([a, c]);
    expect(after).toEqual([before[0], before[2]]);
  });

  it("mover uma música leva a chave junto", () => {
    const keysOf = createQueueKeys();
    const [a, b, c] = [song("a"), song("b"), song("c")];
    const [ka, kb, kc] = keysOf([a, b, c]);
    expect(keysOf([b, c, a])).toEqual([kb, kc, ka]);
  });

  it("a mesma música adicionada de novo (cópia) tem outra chave", () => {
    const keysOf = createQueueKeys();
    const a = song("a");
    const copy = { ...a };
    const [k1, k2] = keysOf([a, copy]);
    expect(k1).not.toBe(k2);
    // tirar a primeira não passa a chave dela para a cópia
    expect(keysOf([copy])).toEqual([k2]);
  });

  it("o mesmo objeto duas vezes não repete chave", () => {
    const keysOf = createQueueKeys();
    const a = song("a");
    const keys = keysOf([a, song("b"), a]);
    expect(new Set(keys).size).toBe(3);
  });

  it("música nova ganha chave nova; fila trocada inteira também", () => {
    const keysOf = createQueueKeys();
    const first = keysOf([song("a"), song("b")]);
    const second = keysOf([song("a"), song("b")]);
    expect(second.some((k) => first.includes(k))).toBe(false);
  });
});

describe("fila: o que foi movido", () => {
  it("acha de onde e para onde", () => {
    expect(movedTo(["a", "b", "c"], ["b", "c", "a"], "a")).toEqual({ from: 0, to: 2 });
    expect(movedTo(["a", "b", "c"], ["c", "a", "b"], "c")).toEqual({ from: 2, to: 0 });
  });

  it("sem mudança ou chave de fora: nada", () => {
    expect(movedTo(["a", "b"], ["a", "b"], "a")).toBeNull();
    expect(movedTo(["a", "b"], ["a", "b", "x"], "x")).toBeNull();
  });
});
