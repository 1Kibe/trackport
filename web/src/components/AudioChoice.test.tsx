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
