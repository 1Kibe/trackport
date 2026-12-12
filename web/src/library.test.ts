import { describe, expect, it } from "vitest";
import { sameIds } from "./library";

// Favoritar atualiza na hora e depois confirma com o servidor: a confirmação igual não redesenha a biblioteca.
describe("favoritas iguais", () => {
  it("mesmas músicas na mesma ordem", () => {
    expect(sameIds(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameIds([], [])).toBe(true);
  });
  it("outra música, outra ordem ou outro tamanho", () => {
    expect(sameIds(["a", "b"], ["a", "c"])).toBe(false);
    expect(sameIds(["a", "b"], ["b", "a"])).toBe(false);
    expect(sameIds(["a"], ["a", "b"])).toBe(false);
  });
});
