import { describe, expect, it } from "vitest";
import { dragOffset, formatBadge, npCloseRule, npEscape, npShort } from "./npLogic";

describe("lógica do Tocando agora no celular", () => {
  it("selo estimado", () => expect(formatBadge(6_094_375, 199)).toBe("MP3 · 245 kbps"));
  it("sem duração: só o formato", () => {
    expect(formatBadge(1000, 0)).toBe("MP3");
    expect(formatBadge(0, 120)).toBe("MP3");
  });
  it("tela baixa abaixo de 820", () => {
    expect(npShort(819)).toBe(true);
    expect(npShort(820)).toBe(false);
  });
  it("Esc fecha a folha antes do Tocando agora", () => {
    expect(npEscape("queue")).toBe("sheet");
    expect(npEscape(null)).toBe("close");
  });
  it("fecha arrastando com 28% da altura ou 0,6 px/ms", () => {
    const r = npCloseRule(800);
    expect(r.axis).toBe("y");
    expect(r.distance).toBeCloseTo(224, 6);
    expect(r.velocity).toBe(0.6);
  });
  it("o arraste parte de onde a tela estava e não passa do topo", () => {
    expect(dragOffset(120, 30)).toBe(150);
    expect(dragOffset(0, -20)).toBe(0);
    expect(dragOffset(120, -200)).toBe(0);
  });
});
