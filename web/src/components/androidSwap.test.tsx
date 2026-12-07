import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoudnessScan } from "./PlayerSettings";

// No celular a troca de áudio e a medição de volume ainda não existem (elas gravam arquivos que a pasta
// Música recusa): a entrada some da interface, em vez de aparecer desligada.

const device = vi.hoisted(() => ({ android: false }));
vi.mock("../android", () => ({
  get ANDROID() {
    return device.android;
  },
}));

afterEach(() => {
  device.android = false;
});

describe("medir o volume das músicas", () => {
  it("no computador, mostra o botão Medir", () => {
    expect(renderToStaticMarkup(<LoudnessScan local />)).toContain("Medir as músicas");
  });

  it("no celular, a linha inteira some", () => {
    device.android = true;
    expect(renderToStaticMarkup(<LoudnessScan local />)).toBe("");
  });
});
