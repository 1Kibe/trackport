import { describe, expect, it } from "vitest";
import { presenceSubscribe, shellMode } from "./AudioChoice";

describe("DialogShell", () => {
  it("janela vira folha só no celular e só quando pede", () => {
    expect(shellMode(true, "audio")).toBe("sheet");
    expect(shellMode(true)).toBe("modal");
    expect(shellMode(false, "audio")).toBe("modal");
  });

  it("só a folha se registra na saída do AnimatePresence", () => {
    expect(presenceSubscribe("sheet")).toBe(true);
    expect(presenceSubscribe("modal")).toBe(false);
  });
});

describe("DialogShell na folha", () => {
  it("a folha leva data-audio-dialog, para o foco voltar ao trocar de tela", async () => {
    const src = (await import("./AudioChoice.tsx?raw")).default as string;
    expect(src).toMatch(/<Sheet [^>]*panelProps=\{\{ "data-audio-dialog": "" \}\}/);
  });
});
