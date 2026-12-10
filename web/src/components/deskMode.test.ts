import { describe, expect, it } from "vitest";
import { NARROW_QUERY, deskMode, shownSideMode } from "./deskMode";

describe("deskMode", () => {
  it("abaixo de 1200 px a janela é estreita", () => {
    expect(deskMode(1199)).toBe("narrow");
    expect(deskMode(861)).toBe("narrow");
  });
  it("de 1200 px para cima, completa", () => {
    expect(deskMode(1200)).toBe("full");
    expect(deskMode(1440)).toBe("full");
  });
  it("a media query corta no mesmo ponto", () => {
    expect(NARROW_QUERY).toBe("(max-width: 1199.98px)");
  });
});

// a regra só decide o que aparece: a preferência guardada (useSideMode) não passa por aqui
describe("menu na janela estreita", () => {
  it("o menu completo e o compacto ficam só com ícones", () => {
    expect(shownSideMode("full", true)).toBe("compact");
    expect(shownSideMode("compact", true)).toBe("compact");
  });
  it("o escondido continua escondido", () => {
    expect(shownSideMode("hidden", true)).toBe("hidden");
  });
  it("na janela larga vale a escolha da pessoa", () => {
    for (const mode of ["full", "compact", "hidden"] as const) expect(shownSideMode(mode, false)).toBe(mode);
  });
});
