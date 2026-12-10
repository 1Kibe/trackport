import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PasteForm } from "./PasteForm";
import { PageHead } from "./PageHead";
import { glass } from "./phone";
import { renderPhone } from "./phoneTest";

const device = vi.hoisted(() => ({ android: false }));
vi.mock("../android", async (original) => ({
  ...(await original<object>()),
  get ANDROID() {
    return device.android;
  },
}));
afterEach(() => {
  device.android = false;
});

const paste = <PasteForm update={{} as never} fieldRef={{ current: null }} />;
/** o botão Colar inteiro, sem o desenho do ícone */
const pasteButton = (html: string) => /<button[^>]*class="paste-btn"[^]*?<\/button>/.exec(html)?.[0].replace(/<svg[^]*?<\/svg>/, "<svg/>");

describe("campo do Início", () => {
  it("celular: o Colar como sempre foi (sem rótulo à parte, dica nem tecla)", () => {
    expect(pasteButton(renderPhone(paste))).toBe('<button type="button" class="paste-btn"><svg/>Colar</button>');
  });
  it("desktop: o nome no botão e o Ctrl V; a dica fala em arrastar", () => {
    const html = renderToStaticMarkup(paste);
    expect(pasteButton(html)).toBe('<button type="button" class="paste-btn" aria-label="Colar" title="Colar"><svg/><span>Colar</span><kbd class="kbd">Ctrl V</kbd></button>');
    expect(html).toContain("Também dá para arrastar o link para a janela.");
  });
  it("Android deitado (layout do desktop): sem tecla e sem arrastar", () => {
    device.android = true;
    const html = renderToStaticMarkup(paste);
    expect(html).not.toContain("Ctrl V");
    expect(html).not.toContain("arrastar");
    expect(html).toContain("Playlists do Spotify por link trazem até 100 músicas.</p>");
  });
});

describe("glass", () => {
  it("desktop: sem cartão (o vidro é o do próprio painel)", () => expect(glass(false)).toBe(""));
  it("desktop: cartão simples em tinta", () => expect(glass(false, "soft")).toBe("soft-card"));
  it("celular: sem cartão", () => expect(glass(true)).toBe(""));
  it("celular: cartão simples sem desfoque", () => expect(glass(true, "soft")).toBe("soft-card"));
});

it("PageHead não é vidro, nem no celular nem no desktop", () => {
  expect(renderPhone(<PageHead title="Biblioteca" />)).not.toMatch(/\bpane\b/);
  expect(renderToStaticMarkup(<PageHead title="Biblioteca" />)).not.toMatch(/\b(pane|glass)\b/);
});

it("superfície soft: soft-card, sem vidro nem pane", () => {
  const node = <PasteForm update={{} as never} fieldRef={{ current: null }} />;
  const html = renderPhone(node);
  expect(html).toMatch(/link-field soft-card multi/);
  expect(html).not.toMatch(/link-field[^"]*(pane|glass)/);
  expect(renderToStaticMarkup(node)).toMatch(/link-field soft-card multi/);
});
