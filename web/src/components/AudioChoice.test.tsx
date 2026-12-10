import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DialogScroll, DialogShell, presenceSubscribe, shellMode } from "./AudioChoice";
import { renderPhone } from "./phoneTest";

// a janela vai por portal para o body, que não existe aqui: o portal devolve o próprio conteúdo
vi.mock("react-dom", async (orig) => ({
  ...(await orig<typeof import("react-dom")>()),
  createPortal: (node: unknown) => node,
}));

function shell(render: (node: React.ReactElement) => string) {
  vi.stubGlobal("document", { body: {} });
  try {
    return render(
      <DialogShell title="Trocar áudio" sub="Música Falsa" opener={null} onClose={() => undefined} announce="">
        <p>corpo</p>
      </DialogShell>,
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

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

describe("cabeçalho da janela", () => {
  it("no desktop mostra Esc antes do X; nada fala em Enter", () => {
    const html = shell(renderToStaticMarkup);
    expect(html).toMatch(/<kbd class="ac-esc" aria-hidden="true">Esc<\/kbd><button[^>]*aria-label="Fechar"/);
    expect(html).not.toContain("Enter");
  });
  it("no celular o cabeçalho continua só com o X", () => {
    const html = shell(renderPhone);
    expect(html).toContain('aria-label="Fechar"');
    expect(html).not.toContain("Esc</kbd>");
  });
});

describe("miolo que rola", () => {
  it("no desktop o conteúdo vai num bloco que rola; no celular fica como estava", () => {
    expect(renderToStaticMarkup(<DialogScroll><p>a</p></DialogScroll>)).toBe('<div class="ac-scroll"><p>a</p></div>');
    expect(renderPhone(<DialogScroll><p>a</p></DialogScroll>)).toBe("<p>a</p>");
  });
});
