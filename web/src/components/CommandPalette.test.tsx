// @ts-expect-error: o web/ não traz os tipos do Node, mas o Vitest roda no Node
import { readFileSync } from "node:fs";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FAVORITES } from "../library";
import { OPEN_PALETTE } from "../shortcuts";
import type { LibrarySong } from "../types";
import { CommandPalette, PaletteView } from "./CommandPalette";
import { Icon } from "./Icon";
import { paletteResults, type PaletteData } from "./paletteLogic";

// o ambiente é `node`, sem DOM: os efeitos ficam guardados, para o teste ligar o ouvinte numa janela falsa
const effects = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => unknown) => void effects.push(effect),
}));

const song = (id: string, title: string, artist = ""): LibrarySong => ({
  id,
  title,
  artist,
  album: "",
  file: "",
  duration: 0,
  size: 0,
  added: 0,
  has_cover: false,
});

const data: PaletteData = {
  songs: [song("1", "Noite Sem Fim", "Aurora Vesper"), song("2", "Noite Alta")],
  playlists: [{ name: "Noites de Galeria", label: "Noites de Galeria", count: 8, covers: ["red", "blue"] }],
  folder: true,
};

const nothing = () => {};

const view = (props: Partial<ComponentProps<typeof PaletteView>> = {}) =>
  renderToStaticMarkup(
    <PaletteView
      query="noite"
      groups={paletteResults("noite", data)}
      active={0}
      error=""
      theme="dark"
      onQuery={nothing}
      onKeyDown={nothing}
      onPick={nothing}
      onHover={nothing}
      {...props}
    />,
  );

/** o primeiro grupo de `pattern` no texto */
const first = (text: string, pattern: RegExp) => text.match(pattern)?.[1];
const attr = (tag: string, name: string) => first(tag, new RegExp(` ${name}="([^"]*)"`));
const field = (html: string) => first(html, /(<input[^>]*>)/) ?? "";
const options = (html: string) => html.match(/<div[^>]*role="option"[^>]*>/g) ?? [];

describe("a busca (PaletteView)", () => {
  it("campo, lista e grupos com título", () => {
    const html = view();
    const input = field(html);
    expect(attr(input, "role")).toBe("combobox");
    expect(attr(input, "aria-expanded")).toBe("true");
    expect(attr(input, "aria-label")).toBe("Buscar músicas, playlists, telas e ações");
    expect(attr(input, "placeholder")).toBe("Buscar");
    expect(input).toContain("data-autofocus");
    const list = first(html, /(<div[^>]*role="listbox"[^>]*>)/) ?? "";
    expect(attr(input, "aria-controls")).toBe(attr(list, "id"));
    for (const title of ["Músicas", "Playlists"]) {
      const id = first(html, new RegExp(`id="([^"]+)"[^>]*>${title}<`));
      expect(id).toBeTruthy();
      expect(html).toContain(`role="group" aria-labelledby="${id}"`);
    }
  });

  it("só a opção ativa fica marcada, e o campo aponta para ela", () => {
    for (const active of [0, 1, 2]) {
      const html = view({ active });
      const all = options(html);
      expect(all).toHaveLength(3);
      expect(all.map((o) => attr(o, "aria-selected"))).toEqual(all.map((_, i) => String(i === active)));
      expect(attr(all[active], "id")).toBeTruthy();
      expect(attr(field(html), "aria-activedescendant")).toBe(attr(all[active], "id"));
    }
  });

  it("a música ativa diz o que o Enter faz", () => {
    expect(view().match(/<span class="kbd">Enter toca<\/span>/g)).toHaveLength(1);
    // a terceira opção é a playlist
    expect(view({ active: 2 })).not.toContain("Enter toca");
  });

  it("sem resultado", () => {
    const html = view({ groups: [] });
    expect(html).toContain("Nada encontrado.");
    expect(options(html)).toEqual([]);
    expect(attr(field(html), "aria-expanded")).toBe("false");
    expect(field(html)).not.toContain("aria-activedescendant");
    expect(view()).not.toContain("Nada encontrado.");
  });

  it("o aviso fica sempre montado, para o leitor de tela anunciar a mudança", () => {
    expect(view({ groups: [] })).toContain('<p class="palette-empty" role="status">Nada encontrado.</p>');
    expect(view()).toContain('<p class="palette-empty" role="status"></p>');
  });

  it("o erro aparece na janela", () => {
    expect(view()).not.toContain('role="alert"');
    expect(view({ error: "Não consegui abrir a pasta." })).toMatch(/role="alert"[^>]*>Não consegui abrir a pasta\.</);
  });

  it("o rodapé ensina as teclas", () => {
    const foot = view().split("palette-foot")[1];
    for (const word of ["↑", "↓", "navegar", "Enter", "abrir", "Esc", "fechar"]) expect(foot).toContain(word);
  });

  it("playlist com mosaico 2×2; Favoritas com o coração", () => {
    expect(view().match(/<i style="background:(red|blue)"><\/i>/g)).toHaveLength(4);
    const heart = renderToStaticMarkup(<Icon name="heartFill" size={18} />);
    expect(view()).not.toContain(heart);
    const favorites = paletteResults("favoritas", { ...data, playlists: [{ name: FAVORITES, label: "Favoritas", count: 2, covers: ["red"] }] });
    const html = view({ groups: favorites });
    expect(html).toContain(heart);
    expect(html).not.toContain("<i style");
  });

  it("o ícone de trocar o tema segue o tema", () => {
    const groups = paletteResults("tema", data);
    const sun = renderToStaticMarkup(<Icon name="sun" size={18} />);
    const moon = renderToStaticMarkup(<Icon name="moon" size={18} />);
    expect(view({ groups, theme: "dark" })).toContain(sun);
    expect(view({ groups, theme: "light" })).toContain(moon);
  });
});

describe("a busca (CommandPalette)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const closed = () => renderToStaticMarkup(<CommandPalette view="inicio" local theme="dark" onNavigate={nothing} onToggleTheme={nothing} onPaste={nothing} />);

  it("fechada, não desenha nada nem precisa da biblioteca ou do player", () => {
    expect(closed()).toBe("");
  });

  it("com janela ou menu por cima não abre, mas o atalho não vai para o navegador", () => {
    effects.length = 0;
    closed();
    const bus = new EventTarget();
    vi.stubGlobal("window", bus);
    vi.stubGlobal("document", { querySelector: () => ({}) });
    effects.forEach((effect) => effect());
    // `false`: alguém chamou preventDefault
    expect(bus.dispatchEvent(new Event(OPEN_PALETTE, { cancelable: true }))).toBe(false);
  });

  // o onKeyDown só existe com a janela aberta (portal, sem DOM aqui): conferido no código-fonte
  it("Enter segurado não executa de novo", () => {
    const source: string = readFileSync(new URL("./CommandPalette.tsx", import.meta.url), "utf8");
    expect(source).toContain("if (!e.repeat) run(items[index]);");
  });
});
