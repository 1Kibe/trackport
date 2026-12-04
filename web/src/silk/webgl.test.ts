import { describe, expect, it } from "vitest";
import { createWebGLRenderer } from "./webgl";

// Sem WebGL2 que desenhe em ponto flutuante, o desenho não começa: o fundo segue para o modo CSS.
describe("WebGL2 com ponto flutuante", () => {
  it("sem WebGL2, não há desenho", () => {
    expect(createWebGLRenderer({ getContext: () => null } as never, 0.6)).toBeNull();
  });

  it("sem desenho em ponto flutuante, não há desenho (nem compila shader)", () => {
    const canvas = { getContext: () => ({ getExtension: () => null }) }; // qualquer contexto, sem a extensão
    expect(createWebGLRenderer(canvas as never, 0.6)).toBeNull();
  });
});
