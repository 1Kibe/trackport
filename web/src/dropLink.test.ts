// @ts-expect-error: o web/ não traz os tipos do Node, mas o Vitest roda no Node
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptsDrag, LINK_EVENT, linkText, sendLink, startsDownload, takeLink } from "./dropLink";

const playlist = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M";
const track = (n: number) => `https://open.spotify.com/track/${String(n).padStart(22, "0")}`;
const list = `${track(1)}\n${track(2)}`;

describe("linkText: o texto solto na janela, pronto para o campo", () => {
  it("um link sozinho", () => {
    expect(linkText(playlist)).toBe(playlist);
  });

  it("link no meio de um texto", () => {
    expect(linkText("Ouve: https://youtu.be/dQw4w9WgXcQ.")).toBe("https://youtu.be/dQw4w9WgXcQ");
  });

  it("só o uri-list", () => {
    const deezer = "https://www.deezer.com/br/playlist/908622995";
    expect(linkText("", `# comentário\r\n${deezer}`)).toBe(deezer);
  });

  it("lista de músicas vai inteira", () => {
    expect(linkText(list)).toBe(list);
    // o navegador pode mandar o primeiro link também no uri-list: a lista continua inteira
    expect(linkText(list, track(1))).toBe(list);
  });

  it("texto sem link vai como veio (o campo explica); vazio não vira nada", () => {
    expect(linkText("abc")).toBe("abc");
    expect(linkText("  ")).toBeNull();
  });
});

describe("o que pode começar sozinho e o que a janela aceita", () => {
  it("startsDownload", () => {
    expect(startsDownload(playlist)).toBe(true);
    expect(startsDownload(list)).toBe(true);
    expect(startsDownload("abc")).toBe(false);
  });

  it("acceptsDrag: link ou texto; arquivo não", () => {
    expect(acceptsDrag(["text/uri-list", "text/plain"])).toBe(true);
    expect(acceptsDrag(["Files"])).toBe(false);
    expect(acceptsDrag(["text/plain", "Files"])).toBe(false);
    expect(acceptsDrag(["text/html"])).toBe(false);
  });
});

describe("entrega ao campo do Início", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("o link espera o campo montar", () => {
    vi.stubGlobal("window", new EventTarget());
    sendLink("x");
    expect(takeLink()).toBe("x");
    expect(takeLink()).toBeNull();
  });

  it("com o campo montado, o aviso chega na hora; o texto vazio também é entregue", () => {
    vi.stubGlobal("window", new EventTarget());
    const got: (string | null)[] = [];
    window.addEventListener(LINK_EVENT, () => got.push(takeLink()));
    sendLink("x");
    sendLink("");
    expect(got).toEqual(["x", ""]);
  });
});

describe("DropLink", () => {
  it("o arraste de dentro do app é ignorado", () => {
    const source: string = readFileSync(new URL("./components/DropLink.tsx", import.meta.url), "utf8");
    expect(source).toContain('addEventListener("dragstart"');
  });
});
