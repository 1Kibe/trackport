import { describe, expect, it } from "vitest";
import { contrast as contrastRgb, hexToRgb } from "./background/color";
import { rubber } from "./components/queueWindow";

// O Vitest entrega CSS vazio até com `?raw`, e o projeto não tem os tipos do Node: os arquivos são lidos
// por um import dinâmico do módulo `node:fs`, como em `background/mini.test.ts`.
const { readFileSync, readdirSync } = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as {
  readFileSync(path: URL, encoding: "utf8"): string;
  readdirSync(path: URL, options: { recursive: true }): string[];
};
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const styles = read("./styles.css");
const layout = read("./layout.css");
const background = read("./background/background.css");
const scroll = read("./scroll.css");
const desk = read("./desk.css");
// o código-fonte dos componentes (tsx é lido normalmente pelo `?raw`)
const raw = import.meta.glob("./**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

// ───────────── leitor de CSS bem simples, por chaves ─────────────

type Rule = { prelude: string; body: string; depth: number; start: number };

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const stripComments = (css: string) => css.replace(/\/\*[^]*?\*\//g, "");

/** Todas as regras do texto, em ordem, com o prelúdio (seletor ou @media) e o corpo entre chaves. */
function rules(css: string): Rule[] {
  const src = stripComments(css);
  const out: Rule[] = [];
  const open: { prelude: string; start: number; depth: number }[] = [];
  let mark = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "{") {
      open.push({ prelude: squash(src.slice(mark, i)), start: i + 1, depth: open.length });
      mark = i + 1;
    } else if (c === "}") {
      const r = open.pop();
      if (r) out.push({ ...r, body: src.slice(r.start, i) });
      mark = i + 1;
    } else if (c === ";") {
      mark = i + 1;
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Corpo da primeira regra do nível de cima cujo seletor é exatamente `selector` (espaços normalizados). */
function block(css: string, selector: string): string {
  const want = squash(selector);
  const hit = rules(css).find((r) => r.depth === 0 && r.prelude === want);
  if (!hit) throw new Error(`regra não encontrada: ${selector}`);
  return hit.body;
}

/** Conteúdo de todos os `@media <condition>` do texto, em ordem. */
function medias(css: string, condition: string): string[] {
  const want = squash(`@media ${condition}`);
  return rules(css)
    .filter((r) => r.prelude === want)
    .map((r) => r.body);
}

/** Conteúdo do primeiro `@media <condition>`, com as chaves balanceadas. */
function media(css: string, condition: string): string {
  const [first] = medias(css, condition);
  if (first === undefined) throw new Error(`@media não encontrado: ${condition}`);
  return first;
}

/** Valor da declaração `prop` no nível de cima do corpo (a última, como na cascata). */
function decl(body: string, prop: string): string | undefined {
  let depth = 0;
  let paren = 0;
  let start = 0;
  let found: string | undefined;
  const take = (text: string) => {
    const colon = text.indexOf(":");
    if (colon < 0) return;
    if (text.slice(0, colon).trim() === prop) found = squash(text.slice(colon + 1));
  };
  const src = stripComments(body);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "(") paren++;
    else if (c === ")") paren--;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      start = i + 1;
    } else if (c === ";" && depth === 0 && paren === 0) {
      take(src.slice(start, i));
      start = i + 1;
    }
  }
  if (depth === 0) take(src.slice(start));
  return found;
}

/** Seletores (normalizados) das regras, em qualquer nível, cujo corpo contém `needle`. */
function selectorsUsing(css: string, needle: string): string[] {
  return rules(css)
    .filter((r) => !r.prelude.startsWith("@") && r.body.includes(needle))
    .map((r) => r.prelude);
}

/** Razão de contraste WCAG entre duas cores #rrggbb. */
const contrast = (a: string, b: string) => contrastRgb(hexToRgb(a), hexToRgb(b));

describe("leitor de CSS do teste", () => {
  const css = `/* x */ .a, .b { color: red; --x: rgba(1, 2, 3, .5); }
@media (max-width: 860px) { :root { --y: 1px; } .a { color: blue; } }
.c { background: url("a;b"); }`;
  it("acha regra, @media e declarações", () => {
    expect(decl(block(css, ".a,\n .b"), "--x")).toBe("rgba(1, 2, 3, .5)");
    expect(decl(block(media(css, "(max-width: 860px)"), ":root"), "--y")).toBe("1px");
    expect(decl(block(css, ".a, .b"), "font-size")).toBeUndefined();
    expect(selectorsUsing(css, "color")).toEqual([".a, .b", ".a"]);
  });
});

describe("tokens", () => {
  it("desktop: medidas da base visual", () => {
    const root = block(styles, ":root");
    expect(decl(root, "--fs-title")).toBe("38px");
    expect(decl(root, "--fs-section")).toBe("21px");
    expect(decl(root, "--fs-row")).toBe("15px");
    expect(decl(root, "--fs-row-sub")).toBe("13.5px");
    expect(decl(root, "--fs-caps")).toBe("12px");
    expect(decl(root, "--row-h")).toBe("58px");
    expect(decl(root, "--row-cover")).toBe("40px");
    expect(decl(root, "--chip-h")).toBe("34px");
    expect(decl(root, "--hit")).toBe("44px");
  });
  it("celular (até 860 px): medidas maiores", () => {
    const root = block(media(layout, "(max-width: 860px)"), ":root");
    expect(decl(root, "--fs-title")).toBe("33px");
    expect(decl(root, "--fs-section")).toBe("20px");
    expect(decl(root, "--fs-row")).toBe("16px");
    expect(decl(root, "--fs-row-sub")).toBe("14px");
    expect(decl(root, "--row-h")).toBe("64px");
    expect(decl(root, "--row-cover")).toBe("48px");
  });
  it("tema claro: destaque #8a5a00 e chip escuro", () => {
    const light = block(styles, ':root[data-theme="light"]');
    expect(decl(light, "--accent-text")).toBe("#8a5a00");
    expect(decl(light, "--chip-on-bg")).toBe("#17131f");
    expect(decl(light, "--chip-on-text")).toBe("#fff");
  });
  it("tema claro: destaque legível sobre o vidro claro", () => {
    // #f3eff8 aproxima o vidro claro sobre a seda clara
    expect(contrast("#8a5a00", "#f3eff8")).toBeGreaterThanOrEqual(4.5);
  });
  it("tema escuro: chip claro", () => {
    const dark = block(styles, ':root, :root[data-theme="dark"]');
    expect(decl(dark, "--chip-on-bg")).toBe("rgba(255, 255, 255, .93)");
    expect(decl(dark, "--chip-on-text")).toBe("#14111c");
  });
});

describe("sem fonte mono", () => {
  it("só `code` usa var(--mono)", () => {
    const all = [styles, layout, background, scroll, desk].join("\n");
    expect(selectorsUsing(all, "var(--mono)")).toEqual(["code"]);
  });
  it(".num é tabular na fonte normal", () => {
    const num = block(styles, ".num");
    expect(decl(num, "font-variant-numeric")).toBe("tabular-nums");
    expect(decl(num, "font-family")).toBeUndefined();
  });
  it("nenhum componente usa a classe mono", () => {
    const comMono = Object.entries(raw)
      .filter(([, src]) => /className=[^>]*\bmono\b/.test(src))
      .map(([f]) => f);
    expect(comMono).toEqual([]);
  });
});

// Geist: a área do texto tem 1,30 em (1,005 acima da base, 0,295 abaixo); Á sobe até 0,919 em e ç
// desce até 0,233 em. Com overflow: hidden, uma linha mais baixa que isto corta a ponta da cedilha.
const NO_CLIP = 1.3 - 2 * (0.295 - 0.233);

describe("títulos", () => {
  it("título de tela não corta acento nem cedilha (Canções, Água)", () => {
    expect(parseFloat(decl(block(layout, ".page-head h1"), "line-height") ?? "NaN")).toBeGreaterThanOrEqual(NO_CLIP);
  });
  it("telas baixas: o título fica no token até 500 px de altura e só encolhe abaixo disso", () => {
    for (const m of medias(layout, "(max-height: 700px)")) expect(selectorsUsing(m, "font-size")).not.toContain(".page-head h1");
    expect(medias(layout, "(max-height: 500px)").some((m) => selectorsUsing(m, "font-size: 18px").includes(".page-head h1"))).toBe(true);
  });
  it("título de tela usa o token", () => {
    const h1 = block(layout, ".page-head h1");
    expect(decl(h1, "font-size")).toBe("var(--fs-title)");
    expect(decl(h1, "letter-spacing")).toBe("-0.03em");
    expect(decl(block(styles, ".settings-section h2"), "font-size")).toBe("var(--fs-section)");
  });
});

describe("linha de música", () => {
  it("linha: altura, capa, texto e ⋮ pelos tokens", () => {
    const t = block(styles, ".track");
    expect(decl(t, "min-height")).toBe("var(--row-h)");
    expect(decl(block(styles, ".track-title"), "font-size")).toBe("var(--fs-row)");
    expect(decl(block(styles, ".track-title"), "text-overflow")).toBe("ellipsis");
    expect(decl(block(styles, ".track-title"), "white-space")).toBe("nowrap");
    expect(decl(block(styles, ".track-main"), "min-width")).toBe("0");
    expect(decl(block(styles, ".track-artist"), "font-size")).toBe("var(--fs-row-sub)");
    expect(decl(block(styles, ".track-more"), "width")).toBe("var(--hit)");
    expect(decl(block(styles, ".track.is-current"), "background")).toBe("var(--row-on)");
  });
  it("a linha tem a altura do token: o espaço interno deixa caber o ⋮ (44 px) e a capa", () => {
    const px = (v: string | undefined) => parseFloat(v ?? "NaN");
    const padTop = px(decl(block(styles, ".track"), "padding")?.split(" ")[0]);
    const desk = block(styles, ":root");
    const cel = block(media(layout, "(max-width: 860px)"), ":root");
    for (const root of [desk, cel]) {
      const room = px(decl(root, "--row-h") ?? decl(desk, "--row-h")) - 2 * padTop;
      expect(room).toBeGreaterThanOrEqual(px(decl(desk, "--hit")));
      expect(room).toBeGreaterThanOrEqual(px(decl(root, "--row-cover")));
    }
  });
  it("no toque (sem hover), a faixa pronta de Downloads mostra o play sobre a capa, menos a que toca", () => {
    const touch = medias(styles, "(hover: none)").flatMap((m) => selectorsUsing(m, "opacity: 1"));
    expect(touch).toContain(".track-cover:not(.is-current) > .track-play");
  });
  it("pausada: as barras ficam sem animação (a seda acerta o tempo de toda animação `eq`, ver silk/pace.ts)", () => {
    expect(decl(block(styles, ".is-paused .eq i"), "animation")).toBe("none");
  });
  it("barras paradas com reduced-motion", () => {
    expect(block(media(styles, "(prefers-reduced-motion: reduce)"), ".eq i")).toContain("animation: none");
  });
});

describe("chips", () => {
  it("chip: 34 px e selecionado claro sobre escuro", () => {
    const on = block(layout, ".chip-btn.on");
    expect(decl(block(layout, ".chip-btn"), "height")).toBe("var(--chip-h)");
    expect(decl(on, "background")).toBe("var(--chip-on-bg)");
    expect(decl(on, "color")).toBe("var(--chip-on-text)");
    // no cabeçalho, o fundo do escolhido é o destaque que desliza de um chip ao outro (ActiveMark):
    // ele leva a cor clara, e o chip em si fica com o fundo dos outros para o deslize aparecer
    expect(decl(block(styles, ".chip-active"), "background")).toBe("var(--chip-on-bg)");
    expect(decl(block(styles, ".chips .chip-btn.on"), "color")).toBe("var(--chip-on-text)");
  });
  it("chip não corta acento nem cedilha (o texto tem overflow: hidden)", () => {
    const font = decl(block(layout, ".chip-btn"), "font") ?? "";
    expect(parseFloat(font.split("/")[1] ?? "NaN")).toBeGreaterThanOrEqual(NO_CLIP);
  });
  it("aba escolhida de Ajustes: o hover não clareia o texto e o foco aparece sobre o fundo claro", () => {
    const textColor = selectorsUsing(layout, "color: var(--text)");
    expect(textColor).not.toContain(".tab-btn:hover");
    expect(textColor).toContain('.tab-btn:not([aria-selected="true"]):hover');
    expect(decl(block(layout, '.tab-btn[aria-selected="true"]:focus-visible'), "outline-color")).toBe("var(--chip-on-text)");
  });
  it("área de toque do chip continua com 44 px", () => {
    expect(decl(block(layout, ".chip-btn::after"), "inset")).toBe("calc((var(--chip-h) - var(--hit)) / 2) 0");
  });
  it("abas de Ajustes e da importação: a escolhida também é clara sobre escuro, sem amarelo", () => {
    const job = block(styles, '.job-tab[aria-selected="true"]');
    expect(decl(job, "background")).toBeUndefined(); // o fundo é o destaque que desliza (.chip-active)
    expect(decl(job, "color")).toBe("var(--chip-on-text)");
    expect(decl(block(layout, ".tabs .nav-active"), "background")).toBe("var(--chip-on-bg)");
    expect(decl(block(layout, '.tab-btn[aria-selected="true"]'), "color")).toBe("var(--chip-on-text)");
  });
  it("predefinição do equalizador escolhida: clara sobre escuro, como os outros chips", () => {
    const on = block(styles, '.eq-presets .menu-chip[aria-checked="true"]');
    expect(decl(block(styles, ".seg-active"), "background")).toBe("var(--chip-on-bg)");
    expect(decl(on, "color")).toBe("var(--chip-on-text)");
  });
  it("pontos do menu (⋮) com traço grosso e visíveis no toque", () => {
    expect(decl(block(styles, ".icon-dots"), "stroke-width")).toBe("3.2");
    expect(styles).toMatch(/@media \(hover: none\) \{\s*\.track-more \{\s*opacity: 1;/);
  });
  it("contagem no chip: mais apagada", () => {
    expect(decl(block(layout, ".chip-count"), "opacity")).toBe(".55");
  });
});

describe("celular: véu e cartão simples", () => {
  it(".soft-card não tem desfoque", () => {
    const body = block(styles, ".soft-card");
    expect(decl(body, "backdrop-filter")).toBeUndefined();
    expect(decl(body, "-webkit-backdrop-filter")).toBeUndefined();
    expect(decl(body, "border-radius")).toBe("20px");
  });
  it(".scrim usa --scrim só no celular", () => {
    expect(medias(styles, "(max-width: 860px)").some((m) => decl(block(m, ".scrim"), "background") === "var(--scrim)")).toBe(true);
    expect(decl(block(styles, ".scrim"), "display")).toBe("none");
  });
});

describe("celular: véu termina na barra de baixo", () => {
  const body = () => {
    const m = medias(styles, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === ".scrim"));
    if (!m) throw new Error("sem .scrim no celular");
    return block(m, ".scrim");
  };
  it("para no topo da barra de baixo (sem --dock-h vai até o fim)", () => {
    expect(decl(body(), "bottom")).toBe("calc(14px + var(--safe-b) + var(--dock-h, 0px))");
  });
  it("sem máscara: o véu não esmaece antes da barra, o ::after o continua", () => {
    expect(decl(body(), "mask-image")).toBeUndefined();
    expect(decl(body(), "-webkit-mask-image")).toBeUndefined();
  });
  it("em volta da barra, o mesmo véu, com o vidro dela de fora (tema claro sem faixa escura)", () => {
    const m = medias(styles, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === ".scrim::after"));
    if (!m) throw new Error("sem .scrim::after no celular");
    const after = block(m, ".scrim::after");
    // o tamanho, o lugar e o raio da barra de baixo (.mobile-dock)
    expect(decl(after, "top")).toBe("100%");
    expect(decl(after, "left")).toBe("calc(14px + var(--safe-l))");
    expect(decl(after, "right")).toBe("calc(14px + var(--safe-r))");
    expect(decl(after, "height")).toBe("var(--dock-h, 0px)");
    expect(decl(after, "border-radius")).toBe("var(--card-r)");
    const dock = medias(styles, "(max-width: 860px)")
      .filter((x) => rules(x).some((r) => r.depth === 0 && r.prelude === ".mobile-dock"))
      .map((x) => block(x, ".mobile-dock"))
      .find((b) => decl(b, "position") === "fixed");
    if (!dock) throw new Error("sem .mobile-dock no celular");
    expect(decl(dock, "left")).toBe(decl(after, "left"));
    expect(decl(dock, "right")).toBe(decl(after, "right"));
    expect(decl(dock, "border-radius")).toBe(decl(after, "border-radius"));
    // tudo fora da barra, só do topo dela para baixo
    expect(decl(after, "box-shadow")).toBe("0 0 0 100vmax var(--scrim-end)");
    expect(decl(after, "clip-path")).toBe("inset(0 -100vmax -100vmax)");
  });
  it("--scrim-end é a cor do fim de --scrim nos dois temas", () => {
    for (const sel of [':root, :root[data-theme="dark"]', ':root[data-theme="light"]']) {
      const root = block(styles, sel);
      const end = decl(root, "--scrim-end");
      expect(end).toBeTruthy();
      expect(decl(root, "--scrim")?.endsWith(`${end} 100%)`)).toBe(true);
    }
  });
  it("na barra mais baixa (tela baixa), o véu acompanha", () => {
    const m = medias(layout, "(max-width: 860px) and (max-height: 500px)")[0];
    expect(decl(block(m, ".mobile-dock"), "bottom")).toBe("calc(10px + var(--safe-b))");
    expect(decl(block(m, ".scrim"), "bottom")).toBe("calc(10px + var(--safe-b) + var(--dock-h, 0px))");
  });
});

describe("celular: folha com vidro de CSS", () => {
  it(".sheet usa --glass e desfoque de 30 px (nenhuma regra do shader o zera)", () => {
    const body = block(layout, ".sheet");
    expect(decl(body, "background")).toBe("var(--glass)");
    expect(decl(body, "backdrop-filter")).toBe("blur(30px) saturate(160%)");
    expect(decl(body, "-webkit-backdrop-filter")).toBe("blur(30px) saturate(160%)");
    expect(decl(body, "border")).toBe("1px solid var(--line)");
    expect(selectorsUsing(styles, "backdrop-filter: none")).not.toContain(".sheet");
  });
});

describe("celular: folha alta com ações fixas", () => {
  it(".sheet-tall limita a altura pela área segura de cima", () => {
    expect(decl(block(layout, ".sheet-tall"), "max-height")).toBe("calc(100dvh - var(--safe-t) - 24px)");
  });
  it(".sheet-tall .sheet-body rola por dentro", () => {
    const body = block(layout, ".sheet-tall .sheet-body");
    expect(decl(body, "overflow-y")).toBe("auto");
    expect(decl(body, "overscroll-behavior")).toBe("contain");
    expect(decl(body, "min-height")).toBe("0");
  });
  it(".sheet-tall .modal-actions gruda embaixo, sem desfoque próprio", () => {
    const body = block(layout, ".sheet-tall .modal-actions");
    expect(decl(body, "position")).toBe("sticky");
    expect(decl(body, "bottom")).toBe("0");
    expect(body).not.toContain("backdrop-filter");
  });
  it("o rodapé usa a superfície opaca da folha, com recuo, fio em cima e canto concêntrico", () => {
    const body = block(layout, ".sheet-tall .modal-actions");
    expect(decl(body, "background")).toBe("var(--sheet-solid)");
    expect(decl(body, "padding")).toBe("12px 10px");
    expect(decl(body, "border-top")).toBe("1px solid var(--line-2)");
    expect(decl(body, "border-radius")).toBe("0 0 22px 22px");
    expect(decl(block(layout, ".sheet-tall"), "padding-bottom")).toBe("8px");
    // nada de cor solta de outra época: sem rgba(…, .92) nem regra própria do tema claro
    expect(body).not.toMatch(/rgba/);
    expect(layout).not.toContain('[data-theme="light"] .sheet-tall .modal-actions');
  });
  it("--sheet-solid existe nos dois temas e é opaca", () => {
    const dark = block(styles, ":root, :root[data-theme=\"dark\"]");
    const light = block(styles, ':root[data-theme="light"]');
    for (const t of [dark, light]) expect(decl(t, "--sheet-solid")).toMatch(/^#[0-9a-f]{6}/i);
  });
  it("listas de dentro do corpo não rolam sozinhas", () => {
    const body = block(layout, ".sheet-tall .ab-list, .sheet-tall .swap-card-list");
    expect(decl(body, "overflow")).toBe("visible");
    expect(decl(body, "max-height")).toBe("none");
  });
});

describe("celular: o Início não rola de lado", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("a estante de borda a borda passa 14 px do card, e o card de cima não deixa arrastar de lado", () => {
    expect(decl(phoneBlock(".home-recent"), "margin")).toBe("0 -14px");
    expect(decl(phoneBlock(".hero-body"), "overflow-x")).toBe("hidden");
  });
});

describe("celular: topo da música nas folhas de áudio", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("capa de 48 px, título, artista e origem numa linha só cada, com reticências", () => {
    expect(decl(phoneBlock(".ac-cover"), "width")).toBe("48px");
    const b = phoneBlock(".ac-song-phone .ac-song-title, .ac-song-phone .ac-song-artist, .ac-song-phone .ac-song-meta");
    expect(decl(b, "white-space")).toBe("nowrap");
    expect(decl(b, "text-overflow")).toBe("ellipsis");
    expect(decl(phoneBlock(".ac-song-text"), "min-width")).toBe("0");
  });
  it("Ouvir o áudio atual é um botão de ícone de 44×44 e a prévia desce para a linha de baixo", () => {
    const b = phoneBlock(".ac-song-phone .ac-current-audio > .btn-ghost");
    expect(decl(b, "width")).toBe("44px");
    expect(decl(b, "height")).toBe("44px");
    expect(decl(b, "font-size")).toBe("0");
    expect(decl(phoneBlock(".ac-song-phone .ac-current-audio"), "display")).toBe("contents");
    expect(decl(phoneBlock(".ac-song-phone"), "flex-wrap")).toBe("wrap");
  });
  it("o botão continua com o nome completo no aria-label", () => {
    expect(raw["./components/PreviewControl.tsx"]).toContain("o áudio atual de ${label}");
  });
});

describe("celular: Conferir, navegação e rodapé como no mockup", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("os chevrons são redondos de 44 px", () => {
    const b = phoneBlock(".ab-step");
    expect(decl(b, "width")).toBe("44px");
    expect(decl(b, "height")).toBe("44px");
    expect(decl(b, "border-radius")).toBe("50%");
  });
  it("o rodapé: contador na linha de cima, dois botões lado a lado e o principal na largura toda", () => {
    expect(decl(phoneBlock(".ab-actions > .ab-counter"), "flex")).toBe("1 0 100%");
    expect(decl(phoneBlock(".ab-actions > .ab-counter"), "text-align")).toBe("center");
    expect(decl(phoneBlock(".ab-actions > .btn-ghost"), "flex")).toBe("1 1 calc(50% - 4px)");
    expect(decl(phoneBlock(".ab-actions > .btn-primary"), "flex")).toBe("1 0 100%");
  });
});

describe("celular: título do cabeçalho não quebra a palavra", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it(".head-title: uma linha, sem quebra no meio, reticências", () => {
    const b = phoneBlock(".head-title");
    expect(decl(b, "overflow-wrap")).toBe("normal");
    expect(decl(b, "word-break")).toBe("normal");
    expect(decl(b, "hyphens")).toBeUndefined();
    expect(decl(b, "white-space")).toBe("nowrap");
    expect(decl(b, "text-overflow")).toBe("ellipsis");
    expect(decl(b, "overflow")).toBe("hidden");
  });
  it(".head-title: o clamp de 1 linha das telas baixas não vale no celular", () => {
    const phoneLow = medias(layout, "(max-height: 700px)");
    expect(phoneLow.some((m) => selectorsUsing(m, "line-clamp").includes(".head-title"))).toBe(false);
    expect(selectorsUsing(media(layout, "(max-height: 700px) and (min-width: 861px)"), "line-clamp")).toContain(".head-title");
  });
  it("Downloads deitado: a coluna do título tem min-width: 0 (a reticência não aperta o campo do link)", () => {
    const hit = medias(layout, "(max-height: 500px)").find((m) => rules(m).some((r) => r.prelude === ".downloads > .page-head .head-text"));
    expect(hit).toBeDefined();
    expect(decl(block(hit!, ".downloads > .page-head .head-text"), "min-width")).toBe("0");
  });
  it(".head-main quebra linha: os botões descem, à direita", () => {
    expect(decl(phoneBlock(".head-main"), "flex-wrap")).toBe("wrap");
    expect(decl(phoneBlock(".head-actions"), "margin-left")).toBe("auto");
    expect(decl(phoneBlock(".head-text"), "max-width")).toBe("100%");
  });
});

describe("celular: barra de baixo e mini player", () => {
  const phoneRule = (selector: string) => {
    const hit = medias(styles, "(max-width: 860px)").find((m) => rules(m).some((r) => r.depth === 0 && r.prelude === selector));
    if (!hit) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(hit, selector);
  };
  it(".mini-title numa linha só, com reticências", () => {
    const body = phoneRule(".mini-title, .mini-artist");
    expect(decl(body, "white-space")).toBe("nowrap");
    expect(decl(body, "text-overflow")).toBe("ellipsis");
  });
  it(".mini-cover: 44 px", () => {
    expect(decl(phoneRule(".mini-cover"), "width")).toBe("var(--mini-cover)");
    expect(decl(phoneRule(".mini-row"), "--mini-cover")).toBe("44px");
  });
  it("Tocando agora aberto: a barra de baixo some com opacity 0", () => {
    const body = block(styles, ":root[data-nowplaying] .mobile-dock");
    expect(decl(body, "opacity")).toBe("0");
    expect(decl(body, "pointer-events")).toBe("none");
  });
});

describe("celular: com o Tocando agora ou o mini player abertos", () => {
  it("a barra fina e o véu somem (opacity 0, visibility hidden) com a mesma transição da barra de baixo", () => {
    const dock = block(styles, ":root[data-nowplaying] .mobile-dock");
    const body = block(
      styles,
      ":root[data-nowplaying] .top-slot, :root[data-nowplaying] .scrim, :root[data-mini] .top-slot, :root[data-mini] .scrim",
    );
    expect(decl(body, "opacity")).toBe("0");
    expect(decl(body, "visibility")).toBe("hidden");
    expect(decl(body, "transition")).toBe(decl(dock, "transition"));
  });
});

describe("celular: aviso de versão nova", () => {
  const phoneRule = (selector: string) => {
    // a regra pode ser uma lista de seletores que inclui o pedido (o vidro é comum ao aviso de versão e aos de troca)
    const has = (r: Rule) => r.depth === 0 && r.prelude.split(",").some((p) => p.trim() === selector);
    const hits = medias(styles, "(max-width: 860px)").flatMap((m) => rules(m).filter(has));
    if (hits.length === 0) throw new Error(`regra não encontrada no celular: ${selector}`);
    return hits.map((r) => r.body).join(";");
  };
  it("no celular: desfoque de reserva igual ao .glass da barra, raio da barra de baixo", () => {
    const body = phoneRule(".update-toast");
    expect(decl(body, "backdrop-filter")).toBe("blur(30px) saturate(160%)");
    expect(decl(body, "-webkit-backdrop-filter")).toBe("blur(30px) saturate(160%)");
    expect(decl(body, "background")).toBe("var(--glass)");
    expect(decl(body, "border-radius")).toBe("var(--card-r)");
  });
  it("no celular o aviso usa o vidro de CSS (--glass e 30 px)", () => {
    const body = phoneRule(".update-toast");
    expect(decl(body, "background")).toBe("var(--glass)");
    expect(decl(body, "backdrop-filter")).toBe("blur(30px) saturate(160%)");
  });
  it("no celular: botões de 44 px e área de toque do fechar", () => {
    expect(decl(phoneRule(".update-btn"), "height")).toBe("var(--hit)");
    expect(decl(phoneRule(".update-btn"), "border-radius")).toBe("999px");
    expect(decl(phoneRule(".update-close::before"), "width")).toBe("44px");
    expect(decl(phoneRule(".update-close::before"), "height")).toBe("44px");
  });
  it("desktop igual: vidro próprio e raio 16 px", () => {
    const body = block(styles, ".update-toast");
    expect(decl(body, "backdrop-filter")).toBe("blur(24px) saturate(160%)");
    expect(decl(body, "border-radius")).toBe("16px");
  });
  it("Tocando agora aberto: a barra de baixo sai da ordem de foco (visibility)", () => {
    const body = block(styles, ":root[data-nowplaying] .mobile-dock");
    expect(decl(body, "visibility")).toBe("hidden");
    expect(decl(body, "transition")).toMatch(/visibility 0s linear/);
  });
});

describe("celular: Início, opções de 'Não tem um link?'", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("linhas de 56 px, sem marcadores e com o título do tamanho dos outros títulos de seção", () => {
    expect(decl(phoneBlock(".choices-list .choice"), "min-height")).toBe("56px");
    expect(decl(phoneBlock(".choices-list"), "list-style")).toBe("none");
    expect(decl(phoneBlock(".favorites > .small"), "font-size")).toBe(decl(phoneBlock(".sec-head h2"), "font-size"));
  });
  it("o ícone da opção fica num quadrado à esquerda", () => {
    const b = phoneBlock(".choice-icon");
    expect(decl(b, "width")).toBe("36px");
    expect(decl(b, "color")).toBe("var(--choice-color)");
  });
});

describe("celular: selo do número na barra de baixo", () => {
  it("o número fica no canto de cima e à direita do ícone, sem avançar sobre o nome (gap de 8 px)", () => {
    const m = medias(styles, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === ".tab-icon > .tab-count"));
    if (!m) throw new Error(".tab-count do celular não encontrada");
    const b = block(m, ".tab-icon > .tab-count");
    expect(decl(b, "top")).toBe("-9px");
    expect(decl(b, "right")).toBe("-8px");
    // 16 px de selo, 8 px para fora do ícone (o gap até o nome) e 9 acima dele
    expect(decl(block(styles, ".tab-count"), "right")).toBe("-12px");
  });
});

describe("celular: Ajustes, abas e título recolhido", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("a linha das abas deixa folga no fim para a última aba aparecer inteira", () => {
    expect(decl(phoneBlock(".settings-phone .tabs.chips"), "padding-inline-end")).toBe("32px");
  });
  it("a aba escolhida usa o destaque dos chips, sem fundo próprio", () => {
    expect(layout).not.toContain(".tab-chip.on");
    expect(decl(block(styles, ".chip-active"), "background")).toBe("var(--chip-on-bg)");
    expect(decl(block(styles, ".chips .chip-btn.on"), "color")).toBe("var(--chip-on-text)");
  });
  it("recolhido, a zona transparente do topo cobre o título e a linha de abas (56 px)", () => {
    const m = medias(layout, "(max-width: 860px) and (min-height: 501px)").find((x) => rules(x).some((r) => r.prelude === ".view[data-collapsed][data-fade-start]:has(.settings-phone)"));
    if (!m) throw new Error("regra de Ajustes não encontrada");
    const b = block(m, ".view[data-collapsed][data-fade-start]:has(.settings-phone)");
    expect(decl(b, "mask-image")).toMatch(/^linear-gradient\(to bottom, transparent 56px, #000 calc\(56px \+ var\(--scroll-fade\)\)/);
    expect(decl(b, "-webkit-mask-image")).toBe(decl(b, "mask-image"));
  });
});

describe("celular: barra fina", () => {
  const phoneBlocks = medias(layout, "(max-width: 860px)");
  const find = (selector: string) => {
    const hit = phoneBlocks.find((m) => rules(m).some((r) => r.depth === 0 && r.prelude === selector));
    if (!hit) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(hit, selector);
  };
  it(".top-bar-title fica numa linha, com reticências", () => {
    const body = find(".top-bar-title");
    expect(decl(body, "white-space")).toBe("nowrap");
    expect(decl(body, "overflow")).toBe("hidden");
    expect(decl(body, "text-overflow")).toBe("ellipsis");
  });
  it(".top-bar entra com a animação top-bar-in (transform e opacity)", () => {
    expect(decl(find(".top-bar"), "animation")).toContain("top-bar-in");
    expect(styles + layout).toContain("@keyframes top-bar-in");
  });
});

describe("celular: estante da Biblioteca", () => {
  const phoneBlocks = medias(layout, "(max-width: 860px)");
  const find = (selector: string) => {
    const hit = phoneBlocks.find((m) => rules(m).some((r) => r.depth === 0 && r.prelude === selector));
    if (!hit) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(hit, selector);
  };
  it(".shelf-title fica numa linha, com reticências", () => {
    const body = find(".shelf-title");
    expect(decl(body, "white-space")).toBe("nowrap");
    expect(decl(body, "overflow")).toBe("hidden");
    expect(decl(body, "text-overflow")).toBe("ellipsis");
  });
  it(".shelf-card tem 136 px de largura e não encolhe", () => {
    const body = find(".shelf-card");
    expect(decl(body, "width")).toBe("136px");
    expect(decl(body, "flex")).toBe("none");
  });
  it(".shelf rola na horizontal com scroll-snap", () => {
    const body = find(".shelf");
    expect(decl(body, "overflow-x")).toBe("auto");
    expect(decl(body, "scroll-snap-type")).toBe("x proximity");
  });
});

describe("celular: Ajustes", () => {
  const phoneIn = (css: string) => medias(css, "(max-width: 860px)");
  const find = (css: string, selector: string) => {
    const hit = phoneIn(css).find((m) => rules(m).some((r) => r.depth === 0 && r.prelude === selector));
    if (!hit) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(hit, selector);
  };
  it("linha do grupo: 56 px de altura mínima e ícone de 32 px", () => {
    expect(decl(find(layout, ".setting-row-ph"), "min-height")).toBe("56px");
    const ico = find(layout, ".setting-ico");
    expect(decl(ico, "width")).toBe("32px");
    expect(decl(ico, "height")).toBe("32px");
  });
  it("grupo: raio de 20 px", () => {
    expect(decl(find(layout, ".setting-card"), "border-radius")).toBe("20px");
  });
  it("abas viram chips que rolam para o lado", () => {
    expect(decl(find(layout, ".settings-phone .tabs-scroll"), "overflow-x")).toBe("auto");
  });
  it("amostra: 36 px redonda, com área de toque de 44 px e anel na escolhida", () => {
    const dot = find(background, ".bg-dot");
    expect(decl(dot, "width")).toBe("36px");
    expect(decl(dot, "height")).toBe("36px");
    expect(decl(dot, "border-radius")).toBe("50%");
    expect(decl(find(background, ".bg-option.bg-swatch-opt"), "min-height")).toBe("var(--hit)");
    expect(find(background, ".bg-radio:checked + .bg-dot")).toContain("box-shadow");
  });
  it("caminho da pasta: fonte normal e quebra em qualquer ponto se preciso", () => {
    const body = find(layout, ".settings-phone .folder-setting .num");
    expect(decl(body, "font-family")).toBe("var(--font)");
    expect(decl(body, "overflow-wrap")).toBe("anywhere");
  });
});

describe("celular: Tocando agora", () => {
  const phoneIn = (css: string) => medias(css, "(max-width: 860px)");
  const find = (css: string, selector: string) => {
    const hit = phoneIn(css).find((m) => rules(m).some((r) => r.depth === 0 && r.prelude === selector));
    if (!hit) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(hit, selector);
  };
  it("CD pela fórmula do mockup, sobre o véu da seda", () => {
    const overlay = find(layout, ".np-overlay.is-phone");
    expect(squash(decl(overlay, "--cd") ?? "")).toBe("min(340px, calc(100vw - 50px), calc(100dvh * 0.39))");
    expect(decl(overlay, "background")).toBe("var(--scrim)");
  });
  it("sem desfoque na tela nem no cartão da letra", () => {
    const css = phoneIn(layout).join("\n");
    for (const sel of [".np-overlay.is-phone", ".np-phone", ".np-lyrics-card"]) expect(find(layout, sel)).not.toContain("backdrop-filter");
    expect(css).not.toMatch(/\.np-[\w-]+[^{]*\{[^}]*backdrop-filter/);
  });
  it("alvos de toque de 44 px no topo, nos controles e na linha de baixo", () => {
    for (const sel of [".np-top .player-btn", ".np-bottom .player-btn", ".np-heart"]) {
      expect(decl(find(layout, sel), "width")).toBe("44px");
      expect(decl(find(layout, sel), "height")).toBe("44px");
    }
  });
  it("deitado: o CD fica ao lado do resto", () => {
    const land = medias(layout, "(max-width: 860px) and (max-height: 500px)").find((m) => rules(m).some((r) => r.prelude === ".np-phone"));
    expect(land).toBeDefined();
    expect(decl(block(land ?? "", ".np-phone"), "display")).toBe("grid");
  });
});

describe("celular: conferir e trocar áudio", () => {
  const phoneIn = (css: string) => medias(css, "(max-width: 860px)");
  const find = (css: string, selector: string) => {
    const hit = phoneIn(css).find((m) => rules(m).some((r) => r.depth === 0 && r.prelude === selector));
    if (!hit) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(hit, selector);
  };
  it("a opção é uma linha de 64 px", () => {
    expect(decl(find(layout, ".ac-opt"), "min-height")).toBe("64px");
  });
  it("o Ouvir tem 44x44 px", () => {
    expect(decl(find(layout, ".ac-opt .ac-listen"), "width")).toBe("44px");
    expect(decl(find(layout, ".ac-opt .ac-listen"), "height")).toBe("44px");
  });
  it("a escolhida usa --row-on", () => {
    expect(decl(find(layout, ".ac-opt.is-selected"), "background")).toBe("var(--row-on)");
  });
  it("a duração que foge usa --warn", () => {
    expect(decl(find(layout, ".ac-dur.is-off"), "color")).toBe("var(--warn)");
  });
  it("as janelas de áudio abrem como folha, e o Descartar fica acima da folha (camada 39)", () => {
    expect(raw["./components/AudioBatch.tsx"].match(/sheet="audio"/g)?.length).toBe(1);
    expect(raw["./components/AudioChoice.tsx"].match(/sheet="audio"/g)?.length).toBe(2);
    expect(Number(decl(block(styles, ".ac-backdrop"), "z-index"))).toBeGreaterThan(Number(decl(block(layout, ".sheet"), "z-index")));
  });
  it("a rejeitada usa --danger", () => {
    expect(find(layout, ".ac-opt.is-rejected")).toContain("var(--danger)");
  });
});

describe("celular: avisos de troca", () => {
  const phoneBlocks = medias(styles, "(max-width: 860px)");
  const shared = phoneBlocks.flatMap((m) => rules(m)).find((r) => r.depth === 0 && /\.swap-notice/.test(r.prelude) && r.prelude.includes(".update-toast"));
  it("saem do mesmo bloco do aviso de versão: mesmo vidro e raio", () => {
    expect(shared).toBeDefined();
    expect(decl(shared!.body, "background")).toBe("var(--glass)");
    expect(decl(shared!.body, "backdrop-filter")).toBe("blur(30px) saturate(160%)");
    expect(decl(shared!.body, "-webkit-backdrop-filter")).toBe("blur(30px) saturate(160%)");
    expect(decl(shared!.body, "border-radius")).toBe("var(--card-r)");
  });
  it("ficam logo acima da barra de baixo e sobem a altura do aviso de versão mais 8 px", () => {
    const body = phoneBlocks.map((m) => rules(m).find((r) => r.depth === 0 && r.prelude === ".swap-notices")).find(Boolean)!.body;
    expect(decl(body, "bottom")).toContain("var(--dock-h");
    expect(decl(body, "bottom")).toContain("var(--update-h, -8px) + 8px");
    expect(decl(body, "top")).toBe("auto");
  });
  it("o vidro mora só na regra comum: a .update-toast antiga não declara mais o desfoque", () => {
    const own = medias(styles, "(max-width: 860px)")
      .flatMap((m) => rules(m))
      .find((r) => r.depth === 0 && r.prelude === ".update-toast");
    expect(own).toBeDefined();
    expect(decl(own!.body, "backdrop-filter")).toBeUndefined();
    expect(decl(own!.body, "-webkit-backdrop-filter")).toBeUndefined();
    expect(decl(own!.body, "background")).toBeUndefined();
    expect(decl(own!.body, "border-radius")).toBeUndefined();
  });
  it("somem também com o mini player aberto", () => {
    const hit = phoneBlocks.flatMap((m) => rules(m)).find((r) => r.prelude.includes(":root[data-mini] .swap-notices"));
    expect(hit).toBeDefined();
    expect(decl(hit!.body, "display")).toMatch(/^none/);
  });
  it("somem atrás do Tocando agora", () => {
    const hit = phoneBlocks.flatMap((m) => rules(m)).find((r) => r.prelude.includes(":root[data-nowplaying] .swap-notices"));
    expect(hit).toBeDefined();
    expect(decl(hit!.body, "display")).toMatch(/^none/);
  });
  it("progresso de 3 px e alvos de 44 px no resultado", () => {
    const find = (sel: string) => phoneBlocks.map((m) => rules(m).find((r) => r.depth === 0 && r.prelude === sel)).find(Boolean)!.body;
    expect(decl(find(".swap-notice-bar"), "height")).toBe("3px");
    expect(decl(find(".swap-notice-actions .link-btn, .swap-notice-actions .swap-notice-x"), "min-height")).toBe("var(--hit)");
    expect(decl(find(".swap-notice-actions .link-btn, .swap-notice-actions .swap-notice-x"), "min-width")).toBe("var(--hit)");
  });
  it("o aviso de versão mede --update-h como o dock mede --dock-h", () => {
    const src = raw["./components/UpdateToast.tsx"];
    expect(src).toContain("--update-h");
    expect(src).toContain("ResizeObserver");
    expect(src).toContain('removeProperty("--update-h")');
    expect(src).toContain("onExitComplete");
  });
});

describe("ajustes finais do celular (CSS)", () => {
  const phoneRule = (css: string, sel: string) =>
    medias(css, "(max-width: 860px)")
      .flatMap((m) => rules(m))
      .find((r) => r.depth === 0 && r.prelude === sel);
  it("os avisos de troca ficam na camada dos avisos (30), abaixo das folhas; o desktop segue em 45", () => {
    expect(decl(block(styles, ".swap-notices"), "z-index")).toBe("45");
    const own = phoneRule(styles, ".swap-notices");
    expect(own).toBeDefined();
    expect(decl(own!.body, "z-index")).toBe("30");
    expect(Number(decl(own!.body, "z-index"))).toBeLessThan(Number(decl(block(layout, ".sheet"), "z-index")));
  });
  it("tocar na estante leva o título Músicas para abaixo da barra fina", () => {
    const own = phoneRule(layout, ".songs-head");
    expect(own).toBeDefined();
    expect(decl(own!.body, "scroll-margin-top")).toBe("calc(var(--safe-t) + 44px)");
  });
  it("o cartão de playlist vazia tem fundo", () => {
    expect(decl(phoneRule(layout, ".shelf-art")!.body, "background")).toBe("var(--glass-2)");
  });
  it("sem regras do .np-extras (o NpExtras não existe mais)", () => {
    expect(background).not.toContain("np-extras");
  });
});

describe("celular: arraste da folha", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("folha e véu arrastados ficam sem transição (seguem o dedo)", () => {
    expect(decl(phoneBlock(".sheet[data-dragging], .sheet-veil[data-dragging]"), "transition")).toBe("none");
  });
  it("só a alça e o cabeçalho têm touch-action: none (o corpo rola)", () => {
    expect(decl(phoneBlock(".sheet-handle, .sheet-head"), "touch-action")).toBe("none");
    expect(layout).not.toMatch(/\.sheet-body\s*\{[^}]*touch-action:\s*none/);
  });
  it("a alça tem área de toque de pelo menos 24 px de altura", () => {
    const hit = phoneBlock(".sheet-handle::before");
    const [top] = (decl(hit, "inset") ?? "").split(/\s+/);
    expect(decl(hit, "position")).toBe("absolute");
    expect(5 + 2 * Math.abs(parseFloat(top))).toBeGreaterThanOrEqual(24);
  });
  it("o véu e a folha mantêm as transições de CSS da entrada e da saída", () => {
    expect(decl(block(layout, ".sheet"), "transition")).toContain("var(--sheet-out, 200ms)");
    expect(decl(block(layout, ".sheet.is-on"), "transition")).toContain("320ms");
  });
});

describe("fila: rolar com o dedo e arrastar pela alça", () => {
  it("a linha deixa rolar e a alça segura o toque", () => {
    expect(decl(block(styles, ".queue-item"), "touch-action")).toBe("pan-y");
    expect(decl(block(styles, ".queue-grip"), "touch-action")).toBe("none");
    expect(decl(block(styles, ".queue-item.is-current .queue-grip"), "touch-action")).toBe("pan-y");
  });
  it("no toque, a alça tem pelo menos 44 px de largura", () => {
    const m = medias(styles, "(pointer: coarse)").find((x) => x.includes(".queue-grip::before"));
    if (!m) throw new Error("área de toque da alça não encontrada");
    const [, side] = (decl(block(m, ".queue-grip::before"), "inset") ?? "").split(/\s+/);
    expect(parseFloat(decl(block(styles, ".queue-grip"), "width") ?? "") + 2 * Math.abs(parseFloat(side))).toBeGreaterThanOrEqual(44);
  });
  it("na folha, a música na mão tem folga em volta para não sair cortada, e a lista não muda de lugar", () => {
    const room = parseFloat((decl(block(layout, ".sheet"), "padding") ?? "").split(/\s+/)[1]); // o recuo lateral da folha
    expect(decl(block(styles, ".sheet[data-queue] .sheet-body"), "margin")).toBe(`-${room}px`);
    expect(decl(block(styles, ".queue-sheet"), "padding")).toBe(`${room}px`);
    expect(rubber(9999, 0, 500) - 500).toBeLessThan(room);
  });
});

describe("celular: arraste do mini player", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("a linha do mini player tem touch-action: none", () => {
    expect(decl(phoneBlock(".mini-dock .mini-row"), "touch-action")).toBe("none");
  });
  it("a capa e o texto seguem o dedo sem transição", () => {
    expect(decl(phoneBlock(".mini-row[data-dragging] .mini-open"), "transition")).toBe("none");
  });
  it("fora do arraste, a troca de música tem transição de 170 ms", () => {
    expect(decl(phoneBlock(".mini-dock .mini-open"), "transition")).toContain("170ms");
  });
});

describe("celular: arraste do CD", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("o host do CD é uma caixa com touch-action: none", () => {
    expect(decl(phoneBlock(".holo-disc-host"), "display")).toBe("block");
    expect(decl(phoneBlock(".holo-disc-host"), "touch-action")).toBe("none");
  });
  it("o CD segue o dedo sem transição e volta em 170 ms", () => {
    expect(decl(phoneBlock(".holo-disc-host[data-dragging]"), "transition")).toBe("none");
    expect(decl(phoneBlock(".holo-disc-host"), "transition")).toContain("170ms");
  });
});

describe("celular: movimento reduzido nas voltas do mini player e do CD", () => {
  it("a transição de soltar dura no máximo 150 ms", () => {
    const m = medias(layout, "(max-width: 860px) and (prefers-reduced-motion: reduce)").find((x) => x.includes(".holo-disc-host"));
    if (!m) throw new Error("bloco de movimento reduzido do celular não encontrado");
    expect(decl(block(m, ".mini-dock .mini-open, .holo-disc-host"), "transition-duration")).toBe("150ms");
  });
});

describe("celular: linha da lista e aviso do topo", () => {
  const phoneBlock = (selector: string) => {
    const m = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === selector));
    if (!m) throw new Error(`regra não encontrada no celular: ${selector}`);
    return block(m, selector);
  };
  it("a linha com deslize tem touch-action: pan-y", () => {
    expect(decl(phoneBlock(".track[data-swipe]"), "touch-action")).toBe("pan-y");
  });
  it("a linha segue o dedo sem transição", () => {
    expect(decl(phoneBlock(".track[data-swipe][data-dragging], .track[data-swipe][data-dragging] .track-action-face"), "transition")).toBe("none");
  });
  it("a linha mantém o fundo no transition e o recorte não cria rolagem", () => {
    expect(decl(phoneBlock(".track[data-swipe]"), "transition")).toContain("background-color");
    expect(layout).toMatch(/\.track-scroll \{\s*overflow-x: clip;/);
  });
  it("o fundo da ação volta com a mesma curva e para de animar no arraste", () => {
    expect(decl(phoneBlock(".track-action-face"), "transition")).toBe("transform 350ms var(--ease-out)");
    expect(decl(phoneBlock(".track[data-swipe][data-dragging], .track[data-swipe][data-dragging] .track-action-face"), "transition")).toBe("none");
  });
  it("puxar a linha só move camadas: sem clip-path animado, linha e fundo com camada própria", () => {
    expect(decl(phoneBlock(".track-action"), "transition")).toBeUndefined();
    expect(decl(phoneBlock(".track-action"), "clip-path")).toBeUndefined();
    expect(decl(phoneBlock(".track-action"), "overflow")).toBe("hidden");
    expect(decl(phoneBlock(".track-action"), "right")).toBe("100%");
    expect(decl(phoneBlock(".track-action-face"), "left")).toBe("100%");
    expect(decl(phoneBlock(".track[data-swipe][data-pulling]"), "will-change")).toBe("transform");
    expect(decl(phoneBlock(".track[data-pulling] .track-action-face"), "will-change")).toBe("transform");
  });
  it("o mini player ganha camada própria só enquanto arrasta", () => {
    expect(decl(phoneBlock(".mini-row[data-dragging] .mini-open"), "will-change")).toBe("transform, opacity");
  });
  it("o aviso do topo fica acima do aviso de versão (z-index 30)", () => {
    expect(decl(phoneBlock(".top-notice"), "z-index")).toBe("30");
  });
});

describe("insets das barras", () => {
  it("env(safe-area-inset-) só aparece nas 4 definições de --safe-* e nunca no layout.css", () => {
    expect(styles.match(/env\(safe-area-inset-/g)?.length).toBe(4);
    expect(styles).toMatch(/--safe-t: env\(safe-area-inset-top/);
    expect(layout).not.toContain("env(safe-area-inset-");
  });
});

describe("janelas: área segura (tela cheia no APK)", () => {
  it(".modal ac-modal de 640px afasta o topo da barra de status", () => {
    const hit = medias(styles, "(max-width: 640px)").find((m) => m.includes(".modal.ac-modal {"));
    expect(hit).toBeDefined();
    expect(decl(block(hit!, ".modal.ac-modal"), "padding-top")).toBe("calc(16px + var(--safe-t))");
  });
  it(".modal limita a altura sem invadir as barras", () => {
    expect(decl(block(styles, ".modal"), "max-height")).toBe("calc(100dvh - 32px - var(--safe-t) - var(--safe-b))");
  });
});

describe("desk.css só vale no desktop", () => {
  it("todo bloco de primeiro nível é @media (min-width: 861px)", () => {
    const top = rules(desk)
      .filter((r) => r.depth === 0)
      .map((r) => r.prelude);
    expect(top.length).toBeGreaterThan(0);
    for (const prelude of top) expect(prelude).toMatch(/^@media \(min-width: 861px\)( and \([^()]*\))*$/);
  });
});

describe("desk.css e as barras do Android no tablet deitado", () => {
  // primeira regra com esse seletor que declara `prop` (o desk.css repete .shell em outros blocos)
  const val = (selector: string, prop: string) => {
    const want = selector.replace(/\s+/g, " ");
    for (const r of rules(desk)) if (r.prelude === want && decl(r.body, prop) !== undefined) return decl(r.body, prop);
    throw new Error(`regra não encontrada: ${selector} { ${prop} }`);
  };
  it("desk.css soma as áreas seguras", () => {
    expect(val(".shell", "padding")).toBe(
      "calc(16px + var(--safe-t)) calc(16px + var(--safe-r)) calc(16px + var(--safe-b)) calc(16px + var(--safe-l))",
    );
    expect(val(":root[data-side] .now-side", "top")).toBe("calc(16px + var(--safe-t))");
    expect(val(":root[data-side] .now-side", "right")).toBe("calc(16px + var(--safe-r))");
    expect(val(":root[data-side] .now-side", "bottom")).toBe("calc(16px + var(--safe-b))");
    expect(val(".swap-notices", "right")).toBe("calc(6px + var(--safe-r))");
    expect(val(".swap-notices", "bottom")).toContain("+ var(--safe-b))");
    expect(val(".np-full > .np-toolbar", "top")).toBe("calc(20px + var(--safe-t))");
    expect(val(".modal.ac-modal.au-modal", "max-height")).toBe("calc(100dvh - 64px - var(--safe-t) - var(--safe-b))");
  });
});

describe("três vidros no desktop", () => {
  // `pane` é o vidro do shader: lateral, área principal e painel (mais a barra do celular e o aviso de
  // erro do Tocando agora)
  const PANES = [
    "./App.tsx",
    "./components/Sidebar.tsx",
    "./components/NowSide.tsx",
    "./components/MobileDock.tsx",
    "./components/NowPlaying.tsx",
  ];
  // a palavra solta (a classe), não `.pane` citado num comentário, `panel` nem `side-panels`
  const withPane = Object.entries(raw)
    .filter(([f, src]) => !/(\.test|phoneTest)\.tsx$/.test(f) && /(?<![\w.-])pane(?![\w-])/.test(src))
    .map(([f]) => f);

  it("só a lateral, a área principal e o painel têm a classe pane", () => {
    expect(withPane.filter((f) => !PANES.includes(f))).toEqual([]);
    for (const f of PANES) expect(withPane).toContain(f);
  });
  it("o destaque do item do menu não é um vidro dentro do vidro", () => {
    expect(raw["./components/Sidebar.tsx"]).not.toMatch(/nav-active[^"]*(?<![\w-])pane(?![\w-])/);
  });
  it("a área principal só é vidro no desktop, e o controle do download só existe no celular", () => {
    expect(raw["./App.tsx"]).toContain('phone ? "main" : "main glass pane"');
    expect(raw["./App.tsx"]).toContain("phone && showControlRow(view, hasJob)");
  });
});

describe("desktop: casca", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const panel = () => media(desk, "(min-width: 861px) and (min-width: 1200px)");
  const find = (css: string, selector: string) => {
    const hit = rules(css).find((r) => r.prelude === selector);
    if (!hit) throw new Error(`regra não encontrada: ${selector}`);
    return hit.body;
  };
  it("tintas do mockup nos dois temas", () => {
    const dark = find(desk, ':root, :root[data-theme="dark"]');
    expect(decl(dark, "--tinta")).toBe("rgba(255, 255, 255, .075)");
    expect(decl(dark, "--tinta-b")).toBe("rgba(255, 255, 255, .06)");
    expect(decl(dark, "--tinta-2")).toBe("rgba(255, 255, 255, .13)");
    expect(decl(dark, "--linha")).toBe("rgba(255, 255, 255, .08)");
    expect(decl(dark, "--sombra")).toBe("rgba(0, 0, 0, .34)");
    const light = find(desk, ':root[data-theme="light"]');
    expect(decl(light, "--tinta")).toBe("rgba(255, 255, 255, .5)");
    expect(decl(light, "--tinta-b")).toBe("rgba(40, 20, 70, .07)");
    expect(decl(light, "--tinta-2")).toBe("rgba(255, 255, 255, .8)");
    expect(decl(light, "--linha")).toBe("rgba(40, 20, 70, .09)");
    expect(decl(light, "--sombra")).toBe("rgba(70, 40, 110, .14)");
  });
  it("grade lateral | área, vão 14 e margem 16; lateral de 252 px (compacta, 72)", () => {
    const shell = block(wide(), ".shell");
    expect(decl(shell, "display")).toBe("grid");
    expect(decl(shell, "grid-template-columns")).toBe("auto minmax(0, 1fr)");
    expect(decl(shell, "gap")).toBe("14px");
    expect(decl(shell, "padding")).toContain("calc(16px + var(--safe-t))");
    expect(decl(block(wide(), ".sidebar"), "width")).toBe("252px");
    expect(decl(block(wide(), '.shell[data-menu="compact"] .sidebar'), "width")).toBe("72px");
  });
  it("vidros com cantos de 24 px e uma rolagem só, na área principal", () => {
    expect(decl(block(wide(), ".sidebar"), "border-radius")).toBe("24px");
    const main = block(wide(), ".main");
    expect(decl(main, "border-radius")).toBe("24px");
    expect(decl(main, "overflow")).toBe("hidden");
    const view = block(wide(), ".view");
    expect(decl(view, "overflow-y")).toBe("auto");
    expect(decl(view, "padding")).toBe("30px 32px 40px");
    expect(decl(view, "scrollbar-width")).toBe("none");
  });
  it("o que está dentro da área não rola sozinho nem tem fundo, borda, sombra ou margem interna", () => {
    const plain = block(wide(), ".view .panel, .view .list-card, .view .track-scroll, .view .settings-body");
    expect(decl(plain, "overflow")).toBe("visible");
    expect(decl(plain, "padding")).toBe("0");
    expect(decl(plain, "background")).toBe("none");
    expect(decl(plain, "border")).toBe("0");
    expect(decl(plain, "box-shadow")).toBe("none");
  });
  it("janela baixa: nada fixa a altura da lista de músicas", () => {
    const heights = block(wide(), ".view .list-card .song-list, .view .dl-list");
    expect(decl(heights, "flex")).toBe("none");
    expect(decl(heights, "min-height")).toBe("auto");
  });
  it(".soft-card é tinta", () => {
    const card = block(wide(), ".soft-card");
    expect(decl(card, "background")).toBe("var(--tinta)");
    expect(decl(card, "border")).toBe("1px solid var(--tinta-b)");
    expect(decl(card, "border-radius")).toBe("18px");
  });
  it("o painel tem 340 px e a coluna dele só é reservada a partir de 1200 px", () => {
    expect(decl(find(panel(), ":root[data-side] .now-side"), "width")).toBe("340px");
    expect(decl(find(panel(), ':root[data-side="on"] .main'), "margin-right")).toBe("354px"); // 340 + o vão
    expect(wide()).not.toContain("margin-right: 354px");
  });
});

describe("desktop: barra lateral", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  it("nome e linha de baixo da playlist em uma linha, com reticências", () => {
    const text = block(wide(), ".sidebar .side-name, .sidebar .side-sub");
    expect(decl(text, "white-space")).toBe("nowrap");
    expect(decl(text, "overflow")).toBe("hidden");
    expect(decl(text, "text-overflow")).toBe("ellipsis");
    expect(decl(block(wide(), ".sidebar .side-text"), "min-width")).toBe("0");
  });
  it("medidas do mockup: busca de 40, item do menu de 42, playlist de 52 com arte de 36", () => {
    expect(decl(block(wide(), ".side-search"), "height")).toBe("40px");
    expect(decl(block(wide(), ".sidebar .nav-item"), "height")).toBe("42px");
    expect(decl(block(wide(), ".sidebar .nav-active"), "background")).toBe("var(--tinta-2)");
    expect(decl(block(wide(), ".sidebar .side-playlist"), "height")).toBe("52px");
    expect(decl(block(wide(), ".side-art"), "width")).toBe("36px");
  });
  it("só ícones: o aviso de dependência é um alvo de pelo menos 34 px, nas cores de aviso", () => {
    const icon = block(wide(), '.shell[data-menu="compact"] .side-warn');
    expect(parseFloat(decl(icon, "width")!)).toBeGreaterThanOrEqual(34);
    expect(parseFloat(decl(icon, "height")!)).toBeGreaterThanOrEqual(34);
    const warn = block(wide(), ".side-warn");
    expect(decl(warn, "background")).toBe("var(--aviso-bg)");
    expect(decl(warn, "color")).toBe("var(--aviso-t)");
    expect(decl(warn, "border")).toBe("1px solid var(--aviso-b)");
  });
});

describe("desktop: player no painel e mini na base", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const ellipsis = (selector: string) => {
    const hit = rules(wide()).find((r) => r.prelude.split(",").some((p) => p.trim() === selector));
    if (!hit) throw new Error(`regra não encontrada: ${selector}`);
    expect(decl(hit.body, "white-space")).toBe("nowrap");
    expect(decl(hit.body, "overflow")).toBe("hidden");
    expect(decl(hit.body, "text-overflow")).toBe("ellipsis");
  };
  it("título e artista do painel em uma linha, com reticências", () => {
    ellipsis(".ns-title");
    ellipsis(".ns-artist");
    expect(decl(block(wide(), ".ns-track-text"), "min-width")).toBe("0");
  });
  it("título e artista do mini em uma linha, com reticências", () => {
    ellipsis(".desk-mini-title");
    ellipsis(".desk-mini-artist");
    expect(decl(block(wide(), ".desk-mini-text"), "min-width")).toBe("0");
    expect(decl(block(wide(), ".desk-mini-open"), "min-width")).toBe("0");
  });
  it("medidas do mockup: mini de 64 com capa de 44, tocar de 60 no painel, capa de 18 de canto", () => {
    expect(decl(block(wide(), ".desk-mini"), "height")).toBe("64px");
    expect(decl(block(wide(), ".desk-mini-cover"), "width")).toBe("44px");
    expect(decl(block(wide(), ".now-side .player-btn.play-btn"), "width")).toBe("60px");
    expect(decl(block(wide(), ".now-side .ns-cover"), "border-radius")).toBe("18px");
    expect(decl(block(wide(), ".ns-title"), "font-size")).toBe("23px");
  });
  it("anterior e próxima do mini afundam como na barra antiga", () => {
    expect(decl(block(wide(), ".desk-mini .desk-mini-skip"), "--press-scale")).toBe("0.9");
  });
  it("em janela baixa a capa encolhe e, se faltar, o painel rola sem espremer o resto", () => {
    expect(decl(block(wide(), ".now-side .ns-cover"), "width")).toContain("100dvh");
    const panel = media(desk, "(min-width: 861px) and (min-width: 1200px)");
    expect(decl(rules(panel).find((r) => r.prelude === ":root[data-side] .now-side")!.body, "overflow-y")).toBe("auto");
    expect(decl(rules(panel).find((r) => r.prelude === ".now-side > *")!.body, "flex")).toBe("none");
  });
  it("não sobra regra da barra antiga nem do cartão lateral antigo", () => {
    expect(styles).not.toMatch(/\.player-(bar|cover|main|top|info|title|artist|controls|volume|tools|extra)/);
    // `.ns-next-row` continua nas listas do bloco "toque" (afundar no clique, não selecionar o texto)
    expect(styles).not.toMatch(/\.ns-(head|context|cover|track|title|lyrics|next(?!-row))|\.side-toggle/);
    expect(medias(styles, "(min-width: 1280px)")).toEqual([]);
  });
});

describe("desktop: Biblioteca", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const find = (selector: string) => {
    const hit = rules(wide()).find((r) => r.prelude === selector);
    if (!hit) throw new Error(`regra não encontrada: ${selector}`);
    return hit.body;
  };

  it("tabela com as colunas do mockup, linha de 58 px", () => {
    const row = block(wide(), ".library-list .track");
    expect(decl(row, "grid-template-columns")).toBe("minmax(0, 2.4fr) minmax(0, 1.3fr) 112px 72px 40px");
    expect(decl(row, "min-height")).toBe("58px");
    expect(decl(row, "border-radius")).toBe("14px");
  });
  it("área estreita: a coluna Playlist cede o lugar ao título", () => {
    expect(decl(block(wide(), ".library-list"), "container")).toBe("libtable / inline-size");
    const narrow = find("@container libtable (max-width: 620px)");
    expect(decl(block(narrow, ".library-list .track"), "grid-template-columns")).toBe("minmax(0, 1fr) 112px 72px 40px");
    expect(decl(block(narrow, ".library-list .track-playlist"), "display")).toBe("none");
  });
  it("área ainda mais estreita (janela de 1200 px com o painel): a data também cede o lugar ao título", () => {
    const tiny = find("@container libtable (max-width: 520px)");
    expect(decl(block(tiny, ".library-list .song-list:not(.has-count) .track"), "grid-template-columns")).toBe("minmax(0, 1fr) 72px 40px");
    expect(decl(block(tiny, ".library-list .song-list:not(.has-count) .track-added"), "display")).toBe("none");
  });
  it("nas mais tocadas a coluna é a das vezes: fica mesmo na área mais estreita", () => {
    const tiny = find("@container libtable (max-width: 520px)");
    expect(decl(block(tiny, ".library-list .song-list.has-count .track"), "grid-template-columns")).toBe("minmax(0, 1fr) 56px 72px 40px");
    // nenhuma regra solta esconde a coluna
    expect(rules(tiny).some((r) => r.prelude === ".library-list .track-added")).toBe(false);
  });
  it("o cabeçalho das colunas fica visível em janela baixa", () => {
    // layout.css esconde `.track-head` até 700 e 500 px de altura (o cartão que rola sozinho)
    expect(decl(find(".view .library-list .track-head"), "display")).toBe("grid");
  });
  it("até 500 px de altura o cabeçalho continua em coluna (a grade do layout.css é a do campo de busca)", () => {
    const head = find(".view .library > .page-head");
    expect(decl(head, "display")).toBe("flex");
    expect(decl(head, "align-items")).toBe("stretch");
  });
  it("playlist e data em uma linha, com reticências", () => {
    const cell = find(".library-list .track-playlist, .library-list .track-added");
    expect(decl(cell, "white-space")).toBe("nowrap");
    expect(decl(cell, "overflow")).toBe("hidden");
    expect(decl(cell, "text-overflow")).toBe("ellipsis");
  });
  it("a atual em tinta; ao passar o mouse ou focar, tinta mais forte", () => {
    expect(decl(find(".library-list .track.is-current"), "background")).toBe("var(--tinta)");
    expect(decl(find(".library-list .track.playable:is(:focus-visible, :has(:focus-visible))"), "background")).toBe("var(--tinta-2)");
    expect(decl(find(".library-list .track.playable:hover"), "background")).toBe("var(--tinta-2)");
  });
  it("coração: só aparece na linha em uso, ou sempre na favorita; alvo de pelo menos 34 px", () => {
    expect(decl(find(".library-list .track-heart"), "opacity")).toBe("0");
    expect(parseFloat(decl(find(".library-list .track-heart"), "width")!)).toBeGreaterThanOrEqual(34);
    expect(decl(find(".library-list .track-heart.is-fav"), "opacity")).toBe("1");
  });
  it("cabeçalho: aleatório redondo de 46 e tocar redondo de 52", () => {
    const shuffle = find(".view .library .head-actions .act-btn.head-shuffle");
    expect(decl(shuffle, "width")).toBe("46px");
    expect(decl(shuffle, "border-radius")).toBe("50%");
    const play = find(".view .library .head-actions .act-btn.act-primary");
    expect(decl(play, "width")).toBe("52px");
    expect(decl(play, "border-radius")).toBe("50%");
  });
  it("estante: cartões de 156 px", () => {
    expect(decl(find(".view .shelf-card"), "width")).toBe("156px");
    expect(decl(find(".view .shelf-art"), "height")).toBe("156px");
    const title = find(".view .shelf-title");
    expect(decl(title, "text-overflow")).toBe("ellipsis");
    expect(decl(title, "white-space")).toBe("nowrap");
  });
  it("o chip da última playlist não estoura a linha com um nome longo", () => {
    expect(decl(find(".view .library-filters .chip-btn"), "max-width")).toBe("220px");
  });
  it("“Atualizar tudo” é um cartão de tinta, sem desfoque sobre o vidro", () => {
    const card = find(".view .refresh-card");
    expect(decl(card, "background")).toBe("var(--tinta)");
    expect(decl(card, "backdrop-filter")).toBe("none");
    expect(decl(card, "-webkit-backdrop-filter")).toBe("none");
    expect(decl(card, "box-shadow")).toBe("none");
  });
  it("estado vazio é um cartão de tinta", () => {
    expect(decl(find(".view > .list-card.empty, .view .library .list-card.empty"), "background")).toBe("var(--tinta)");
  });
});

describe("desktop: Início", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const find = (selector: string) => {
    const hit = rules(wide()).find((r) => r.prelude === selector);
    if (!hit) throw new Error(`regra não encontrada: ${selector}`);
    return hit.body;
  };

  it("sem cartão: título de 62 px à esquerda e subtítulo de 17 px com até 520 px", () => {
    expect(decl(find(".view .hero"), "text-align")).toBe("left");
    expect(decl(find(".view .hero"), "max-width")).toBe("none");
    expect(decl(find(".view .hero-body"), "padding")).toBe("0");
    const title = find(".view .hero h1");
    expect(decl(title, "font-size")).toBe("62px");
    expect(decl(title, "letter-spacing")).toBe("-.045em");
    const lead = find(".view .hero .lead");
    expect(decl(lead, "font-size")).toBe("17px");
    expect(decl(lead, "max-width")).toBe("520px");
  });
  it("campo de 58 px em tinta, cantos 18, e o Continuar ao lado, até 760 px", () => {
    expect(decl(find(".view .hero .paste-form"), "max-width")).toBe("760px");
    const field = find(".view .paste-form .link-field");
    expect(decl(field, "min-height")).toBe("58px");
    expect(decl(field, "border-radius")).toBe("18px");
    expect(decl(field, "background")).toBe("var(--tinta)");
    // só o botão de enviar: os avisos do Spotify dentro do formulário têm os botões deles
    const submit = find(".view .paste-form > .btn-primary");
    expect(decl(submit, "height")).toBe("58px");
    expect(decl(submit, "border-radius")).toBe("18px");
    // o erro continua marcando o campo, mesmo com o foco nele
    expect(decl(find(".view .paste-form .link-field.has-error"), "border-color")).toBe("var(--danger)");
  });
  it("área estreita: o Colar vira só o ícone e, mais estreita, o Continuar desce", () => {
    expect(decl(find(".view .hero-body"), "container")).toBe("home / inline-size");
    // abaixo de 560 o Continuar desce, o campo ocupa a linha e o rótulo do Colar volta a caber
    const tight = find("@container home (min-width: 560.02px) and (max-width: 640px)");
    expect(decl(block(tight, ".view .paste-btn > span, .view .paste-btn .kbd"), "display")).toBe("none");
    expect(rules(desk).some((r) => r.prelude === "@container home (max-width: 640px)")).toBe(false);
    const stacked = find("@container home (max-width: 560px)");
    expect(decl(block(stacked, ".view .hero .paste-form"), "grid-template-columns")).toBe("minmax(0, 1fr)");
  });
  it("opções sem link: lista de tinta com divisórias, até 760 px, com o foco por dentro", () => {
    const list = find(".view .choices.choices-list");
    expect(decl(list, "max-width")).toBe("760px");
    expect(decl(list, "background")).toBe("var(--tinta)");
    expect(decl(list, "border-radius")).toBe("18px");
    expect(decl(find(".view .choices-list .choice + .choice"), "border-top")).toBe("1px solid var(--linha)");
    expect(decl(find(".view .choices-list .choice:focus-visible"), "outline-offset")).toBe("-2px");
  });
  it("estante: artista longo em uma linha, com reticências", () => {
    const sub = find(".view .home .shelf-sub");
    expect(decl(sub, "white-space")).toBe("nowrap");
    expect(decl(sub, "text-overflow")).toBe("ellipsis");
  });
  it("“Nesta sessão” em tinta, sem desfocar de novo dentro do vidro", () => {
    const card = find(".view .recent .pill, .view .recent-card");
    expect(decl(card, "background")).toBe("var(--tinta)");
    expect(decl(card, "backdrop-filter")).toBe("none");
    expect(decl(card, "-webkit-backdrop-filter")).toBe("none");
    expect(decl(card, "box-shadow")).toBe("none");
  });
  it("Biblioteca: “Playlists” a 30 px dos chips", () => {
    expect(decl(find(".view .library .shelf-section"), "margin-top")).toBe("14px");
  });
});

describe("desktop: Downloads", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const find = (selector: string) => {
    const hit = rules(wide()).find((r) => r.prelude === selector);
    if (!hit) throw new Error(`regra não encontrada: ${selector}`);
    return hit.body;
  };

  it("campo do link em tinta, até 760 px, com o Baixar dentro", () => {
    expect(decl(find(".view .downloads .link-form-stack"), "max-width")).toBe("760px");
    const field = find(".view .downloads .link-form.inline");
    expect(decl(field, "height")).toBe("50px");
    expect(decl(field, "border-radius")).toBe("16px");
    expect(decl(field, "background")).toBe("var(--tinta)");
    expect(decl(find(".view .downloads .link-form.inline .btn-primary"), "height")).toBe("38px");
  });
  it("o cartão, os avisos e a lista de músicas não se encostam", () => {
    const notes = find(".view .downloads > .notes");
    // o vão de cima é o do ::before de layout.css: sem margem negativa, o primeiro aviso fica a 16 px do cartão
    expect(decl(notes, "margin-top")).toBe("0");
    expect(decl(notes, "gap")).toBe("16px");
    expect(decl(find(".view .dl-songs"), "margin-top")).toBe("30px");
  });
  it("a linha da origem quebra em vez de cortar o horário", () => {
    expect(decl(find(".view .dl-origin"), "white-space")).toBe("normal");
  });
  it("cartão do download: tinta com cantos de 20, mosaico de 64, nome de 19 px numa linha, barra de 6", () => {
    const card = find(".view .job-card");
    expect(decl(card, "border-radius")).toBe("20px");
    expect(decl(card, "background")).toBe("var(--tinta)");
    expect(decl(find(".view .dl-mosaic"), "width")).toBe("64px");
    const name = find(".view .dl-name");
    expect(decl(name, "font-size")).toBe("19px");
    expect(decl(name, "white-space")).toBe("nowrap");
    expect(decl(name, "text-overflow")).toBe("ellipsis");
    expect(decl(find(".view .dl-meta"), "min-width")).toBe("0");
    expect(decl(find(".view .dl-bar"), "height")).toBe("6px");
  });
  it("botões do cartão com pelo menos 34 px", () => {
    expect(parseFloat(decl(find(".view .job-btn"), "height")!)).toBeGreaterThanOrEqual(34);
  });
  it("tabela com as colunas do mockup, linha de 58 px", () => {
    const columns = find(".view .dl-list .track");
    expect(decl(columns, "grid-template-columns")).toBe("minmax(0, 2.4fr) minmax(0, 1.6fr) 150px");
    expect(decl(columns, "min-height")).toBe("58px");
  });
  it("o cabeçalho das colunas fica visível em janela baixa", () => {
    expect(decl(find(".view .dl-list .track-head"), "display")).toBe("grid");
  });
  it("situação e áudio numa linha cada, com reticências", () => {
    const line = find(".dl-list .track-sit > span");
    expect(decl(line, "white-space")).toBe("nowrap");
    expect(decl(line, "overflow")).toBe("hidden");
    expect(decl(line, "text-overflow")).toBe("ellipsis");
  });
  it("sem a coluna lateral de progresso, nem o CSS dela", () => {
    expect(raw["./views/Downloads.tsx"]).not.toContain("ProgressPanel job");
    for (const css of [styles, layout, scroll]) expect(css).not.toMatch(/\.(progress-(card|body|format)|side-panels|ring-(label|value|track|fill))\b/);
  });
});

describe("desktop: Ajustes", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const find = (selector: string) => {
    const hit = rules(wide()).find((r) => r.prelude === selector);
    if (!hit) throw new Error(`regra não encontrada: ${selector}`);
    return hit.body;
  };

  it("duas colunas com 22 px de vão; uma só com menos de 620 px de área", () => {
    const cols = find(".view .setting-cols");
    expect(decl(cols, "display")).toBe("grid");
    expect(decl(cols, "grid-template-columns")).toBe("minmax(0, 1fr) minmax(0, 1fr)");
    expect(decl(cols, "column-gap")).toBe("22px");
    expect(decl(find(".view .settings-body"), "container")).toBe("ajustes / inline-size");
    const small = rules(wide()).find((r) => r.prelude === "@container ajustes (max-width: 619.98px)");
    expect(small).toBeDefined();
    expect(decl(block(small!.body, ".view .setting-cols"), "grid-template-columns")).toBe("minmax(0, 1fr)");
  });
  it("pasta: o vão curto é só da linha parada; o formulário de trocar a pasta mantém o dele", () => {
    expect(decl(find(".view .setting-folder div.folder-setting"), "gap")).toBe("4px");
    expect(rules(wide()).some((r) => r.prelude === ".view .setting-folder .folder-setting" && decl(r.body, "gap") !== undefined)).toBe(false);
  });
  it("grupos de tinta com linhas de 58 px, ícone de 32 e divisória de 1 px", () => {
    expect(decl(find(".view .setting-row-ph, .view .setting-card > :is(.kv, .setting-row)"), "min-height")).toBe("58px");
    const ico = find(".view .setting-ico");
    expect(decl(ico, "width")).toBe("32px");
    expect(decl(ico, "height")).toBe("32px");
    expect(decl(find(".view .setting-card > * + *"), "border-top")).toBe("1px solid var(--linha)");
    // os cantos de 18 são os do .soft-card: nada aqui os troca
    expect(selectorsUsing(wide(), "border-radius").filter((s) => /\.setting-card$/.test(s))).toEqual([]);
  });
  it("o grupo não recorta o que passa dele (foco, marca da cor escolhida)", () => {
    expect(selectorsUsing(wide(), "overflow: hidden").filter((s) => /setting-(card|group|col)|music-bg|bg-colors/.test(s))).toEqual([]);
  });
  it("abas em chips de 34 px, a escolhida no claro dos chips", () => {
    const tab = find(".view .settings .tab-btn");
    expect(decl(tab, "height")).toBe("34px");
    expect(decl(tab, "border-radius")).toBe("17px");
    expect(decl(tab, "background")).toBe("var(--tinta)");
    expect(decl(find('.view .settings .tab-btn[aria-selected="true"]'), "background")).toBe("none");
    // a cor do texto da escolhida continua sendo a do layout.css (escuro sobre claro)
    expect(decl(tab, "color")).toBeUndefined();
  });
  it("seletor de tema: botões de pelo menos 34 px, o apertado no claro dos chips", () => {
    expect(parseFloat(decl(find(".view .theme-seg button"), "min-height")!)).toBeGreaterThanOrEqual(34);
    const on = find('.view .theme-seg button[aria-pressed="true"]');
    expect(decl(on, "background")).toBeUndefined(); // o fundo é o destaque que desliza (.seg-active)
    expect(decl(on, "color")).toBe("var(--chip-on-text)");
  });
  it("Cores do fundo em cartões de tinta, com as paletas quebrando em área estreita", () => {
    const card = find(".view .settings .music-bg, .view .settings .bg-colors");
    expect(decl(card, "background")).toBe("var(--tinta)");
    expect(decl(card, "border-radius")).toBe("18px");
    expect(decl(find(".view .settings .bg-options:not(.music-options)"), "grid-template-columns")).toBe("repeat(auto-fill, minmax(112px, 1fr))");
  });
});

describe("desktop: Tocando agora em tela cheia", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const find = (css: string, selector: string) => {
    const hit = rules(css).find((r) => r.prelude === selector);
    if (!hit) throw new Error(`regra não encontrada: ${selector}`);
    return hit.body;
  };

  it("a tela inteira é quem rola, em duas colunas com as medidas do mockup", () => {
    const full = block(wide(), ".np-full");
    expect(decl(full, "position")).toBe("absolute");
    expect(decl(full, "overflow-y")).toBe("auto");
    const cols = block(wide(), ".np-cols");
    expect(decl(cols, "display")).toBe("grid");
    expect(decl(cols, "grid-template-columns")).toBe("minmax(0, 1fr) minmax(420px, 1fr)");
    expect(decl(cols, "padding")).toBe("70px 90px 60px");
    expect(decl(cols, "gap")).toBe("70px");
    expect(decl(block(wide(), ".np-full .np-info"), "max-width")).toBe("520px");
    expect(decl(block(wide(), ".np-full .np-stage"), "width")).toBe("min(100%, 470px, calc(100dvh - 160px))");
  });
  it("com um player, a arte tem as medidas dos mockups: coluna 1,16 : 1 e palco sem o teto de 470 px", () => {
    expect(decl(block(wide(), ".np-cols.has-player"), "grid-template-columns")).toBe("minmax(0, 1.16fr) minmax(420px, 1fr)");
    expect(decl(block(wide(), ".np-full .np-cols.has-player .np-stage"), "width")).toBe("min(100%, calc(100dvh - 160px))");
    const big = block(find(wide(), "@media (min-width: 1200px)"), ".np-cols.has-player");
    expect([decl(big, "gap"), decl(big, "padding-left"), decl(big, "padding-right")]).toEqual(["56px", "60px", "76px"]);
    // a classe vem do componente (sem :has, que recalculava a página inteira ao fechar a tela)
    expect(raw["./components/NowPlaying.tsx"]).toContain('className={`np-cols ${drawn ? "has-player" : ""}`}');
  });
  it("título de 50 px em até duas linhas, artista de 21 px numa só e tocar de 72 px", () => {
    expect(decl(block(wide(), ".np-full .np-title"), "font-size")).toBe("50px");
    expect(decl(block(styles, ".np-title"), "-webkit-line-clamp")).toBe("2");
    const artist = block(wide(), ".np-full .np-artist");
    expect(decl(artist, "font-size")).toBe("21px");
    expect(decl(artist, "white-space")).toBe("nowrap");
    expect(decl(artist, "text-overflow")).toBe("ellipsis");
    const play = block(wide(), ".np-full .np-controls .player-btn.np-play");
    expect(decl(play, "width")).toBe("72px");
    expect(decl(play, "height")).toBe("72px");
  });
  it("nada da coluna encolhe: só a letra inteira cede o espaço e rola", () => {
    expect(decl(block(wide(), ".np-full .np-info > *"), "flex")).toBe("none");
    expect(decl(block(wide(), ".np-full .np-info > .np-lyrics"), "flex")).toBe("1 1 0");
    expect(decl(block(wide(), ".np-full .np-lyrics > .lyrics"), "max-height")).toBe("none");
    expect(parseFloat(decl(block(wide(), ".np-voltar"), "min-height")!)).toBeGreaterThanOrEqual(34);
  });
  it("janela baixa e janela com menos de 1200 px apertam as medidas", () => {
    expect(decl(block(find(wide(), "@media (max-height: 760px)"), ".np-full .np-title"), "font-size")).toBe("40px");
    expect(decl(block(find(wide(), "@media (max-width: 1199.98px)"), ".np-cols"), "gap")).toBe("40px");
  });
  it("véu horizontal sobre a seda nos dois temas; com o fundo da música a seda é escura nos dois", () => {
    const dark = "linear-gradient(90deg, rgba(7, 6, 14, .15), rgba(7, 6, 14, .55) 55%, rgba(7, 6, 14, .7))";
    expect(decl(find(wide(), '.np-full, :root[data-theme="light"][data-music-bg] .np-full'), "background")).toBe(dark);
    expect(decl(find(wide(), ':root[data-theme="light"] .np-full'), "background")).toBe(
      "linear-gradient(90deg, rgba(246, 243, 250, .15), rgba(246, 243, 250, .65) 55%, rgba(246, 243, 250, .8))",
    );
    // o texto fica com as cores do escuro (background.css): as tintas e o vidro dos menus acompanham
    const inks = find(wide(), ':root[data-theme="light"][data-music-bg] .np-full :is(.np-toolbar, .np-info)');
    expect(decl(inks, "--tinta")).toBe("rgba(255, 255, 255, .075)");
    expect(decl(inks, "--glass")).toBe(decl(block(styles, ':root, :root[data-theme="dark"]'), "--glass"));
  });
  it("não sobra regra do cartão antigo", () => {
    expect(styles).not.toMatch(/\.np-(card|toolbar|actions|next|info|lyrics)(?!\w)/);
  });
});

describe("desktop: janelas de áudio, avisos e menus", () => {
  const wide = () => media(desk, "(min-width: 861px)");
  const rule = (selector: string) => block(wide(), selector);
  it("janela de vidro no centro: 700 px (Conferir 1000), cantos 22, e só o miolo rola", () => {
    const box = rule(".modal.ac-modal.au-modal");
    expect(decl(box, "width")).toBe("min(700px, 100%)");
    expect(decl(box, "border-radius")).toBe("22px");
    expect(decl(box, "background")).toBe("var(--glass)");
    expect(decl(box, "max-height")).toBe("calc(100dvh - 64px - var(--safe-t) - var(--safe-b))");
    expect(decl(box, "overflow")).toBe("hidden");
    expect(decl(rule(".modal.ac-modal.au-modal.ab-modal"), "width")).toBe("min(1000px, 100%)");
    expect(decl(rule(".au-modal .ac-scroll"), "overflow-y")).toBe("auto");
    expect(decl(rule(".au-modal .modal-actions"), "position")).toBe("static");
    expect(decl(rule(".au-modal .ab-layout"), "grid-template-columns")).toBe("320px minmax(0, 1fr)");
  });
  it("o Esc fica na altura do X, com ou sem subtítulo", () => {
    expect(decl(rule(".ac-head"), "align-items")).toBe("center");
    expect(decl(rule(".ac-esc"), "align-self")).toBe("center");
  });
  it("janela baixa (Android deitado): a janela inteira rola, sem parte espremida", () => {
    const low = rules(wide()).find((r) => r.prelude === "@media (max-height: 560px)" && r.body.includes(".au-modal"));
    expect(low).toBeDefined();
    expect(decl(block(low!.body, ".modal.ac-modal.au-modal"), "overflow-y")).toBe("auto");
    const parts = block(low!.body, ".au-modal :is(.ac-screens, .ac-screen, .ac-body, .ac-scroll, .ab-layout, .ab-list, .ab-main, .ab-song)");
    expect(decl(parts, "flex")).toBe("none");
    expect(decl(parts, "overflow")).toBe("visible");
  });
  it("na capa como fundo, a letra do cartão também ganha a sombra de leitura", () => {
    const veil = rules(background).find((r) => r.prelude.startsWith(":root[data-music-veil] .np-info > .eyebrow"));
    expect(veil?.prelude).toContain(":root[data-music-veil] .np-info .np-letra-lines :is(.lyric-row, .lyric-note)");
    expect(veil?.prelude).toContain(":root[data-music-veil] .np-info .np-letra-head");
  });
  it("avisos embaixo à direita, acima do mini player e do aviso de versão, e somem no Tocando agora", () => {
    const box = rule(".swap-notices");
    expect(decl(box, "top")).toBe("auto");
    expect(decl(box, "bottom")).toContain("var(--update-h, -10px)");
    expect(decl(box, "overflow-y")).toBe("auto");
    expect(decl(box, "pointer-events")).toBe("none");
    expect(decl(rule("body:has(.desk-mini) .swap-notices"), "--avisos-base")).toBe("100px");
    expect(decl(rule(":root[data-nowplaying] .swap-notices"), "display")).toBe("none");
  });
  it("o aviso de versão mede --update-h também no desktop", () => {
    expect(raw["./components/UpdateToast.tsx"]).not.toContain("if (!phone) {");
  });
  it("menus: 260 px, cantos 16, itens de 38 px; o timer com o mesmo canto", () => {
    const menu = rule(".song-menu");
    expect(decl(menu, "width")).toBe("260px");
    expect(decl(menu, "border-radius")).toBe("16px");
    expect(decl(rule(".song-menu .song-menu-item, .np-more-menu .song-menu-item"), "height")).toBe("38px");
    expect(decl(rule(".menu-pop.glass"), "border-radius")).toBe("16px");
  });
});

describe("modo economia (economy.ts, data-economy no <html>)", () => {
  it("nada desfoca o que está atrás: o vidro vira fundo translúcido simples", () => {
    const all = block(styles, ":root[data-economy] *, :root[data-economy] *::before, :root[data-economy] *::after");
    expect(decl(all, "backdrop-filter")).toBe("none !important");
    expect(decl(all, "-webkit-backdrop-filter")).toBe("none !important");
  });

  it("o vidro fica mais encorpado nos dois temas, para o texto seguir legível sem o fosco", () => {
    const alpha = (value: string | undefined) => Number(value?.match(/rgba\([^)]*,\s*([\d.]+)\)/)?.[1]);
    expect(alpha(decl(block(styles, ":root[data-economy]"), "--glass"))).toBeGreaterThan(alpha(decl(block(styles, ':root, :root[data-theme="dark"]'), "--glass")));
    expect(alpha(decl(block(styles, ':root[data-economy][data-theme="light"]'), "--glass"))).toBeGreaterThan(alpha(decl(block(styles, ':root[data-theme="light"]'), "--glass")));
  });

  it("a capa no lugar do CD: quadrada, de canto arredondado, e desliza com o dedo no celular como o CD", () => {
    const cover = block(styles, ".still-cover");
    expect(decl(cover, "aspect-ratio")).toBe("1");
    expect(decl(cover, "overflow")).toBe("hidden");
    const phone = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === ".still-cover-host"));
    if (!phone) throw new Error("regra não encontrada no celular: .still-cover-host");
    const host = block(phone, ".still-cover-host");
    // o player chapado desliza igual
    expect(decl(block(phone, ".flat-player-host"), "transition")).toBe(decl(block(phone, ".holo-disc-host"), "transition"));
    expect(decl(host, "touch-action")).toBe("none");
    expect(decl(host, "transition")).toBe(decl(block(phone, ".holo-disc-host"), "transition"));
    expect(decl(block(phone, ".still-cover-host[data-dragging]"), "transition")).toBe("none");
    const reduced = medias(layout, "(max-width: 860px) and (prefers-reduced-motion: reduce)").find((x) => x.includes(".still-cover-host"));
    if (!reduced) throw new Error("bloco de movimento reduzido do celular sem a capa");
    expect(decl(block(reduced, ".still-cover-host"), "transition-duration")).toBe("150ms");
  });
});

describe("celular: seletor de Músicas na Biblioteca", () => {
  it("é só o nome e a seta, sem a pílula do destaque por baixo do texto apagado", () => {
    const phone = medias(layout, "(max-width: 860px)").find((x) => rules(x).some((r) => r.depth === 0 && r.prelude === ".songs-head .chip-select.on"));
    if (!phone) throw new Error("regra não encontrada no celular: .songs-head .chip-select.on");
    const select = block(phone, ".songs-head .chip-select.on");
    expect(decl(select, "background")).toBe("none");
    expect(decl(select, "color")).toBe("var(--muted)");
    expect(decl(block(phone, ".songs-head .chip-active"), "display")).toBe("none");
  });
});

describe(":has que recalcula a página inteira", () => {
  // Com estes padrões, cada elemento que entra ou sai do body (menu, aviso, a tela Tocando agora) fazia
  // o navegador recalcular o estilo da página inteira (medido: 1073 elementos ao fechar o Tocando agora).
  const all = [styles, layout, desk, scroll, background];
  it("sem :not ou * dentro de um :has", () => {
    for (const css of all) expect(css).not.toMatch(/:has\([^)]*(:not\(|\*)/);
  });
  it("sem :has seguido de :first-child, :last-child, :nth-* ou :only-child no mesmo seletor", () => {
    for (const css of all) expect(css).not.toMatch(/:has\([^)]*\)[^{},;]*:(first|last|nth|only)-/);
  });
  it("os blocos de aviso do download somem vazios", () => {
    expect(decl(block(media(desk, "(min-width: 861px)"), ".view .job-card .job-notes:has(> .job-notes:empty:only-child)"), "display")).toBe("none");
    expect(decl(block(layout, ".list-card .job-notes:empty, .list-card .job-notes:has(> .job-notes:empty:only-child)"), "display")).toBe("none");
    expect(decl(block(styles, ".job-notes:empty"), "display")).toBe("none");
  });
  it("a linha de atualizar pelo terminal vai embaixo do rótulo pela classe do React", () => {
    const wide = media(desk, "(min-width: 861px)");
    expect(decl(block(wide, ".view .setting-card > .kv.kv-stack"), "flex-direction")).toBe("column");
    expect(decl(block(wide, ".view .setting-card > .kv.kv-stack > :last-child"), "text-align")).toBe("left");
    expect(raw["./views/Settings.tsx"]).toContain('stack ? "kv kv-stack" : "kv"');
  });
});

describe("esmaecer da rolagem", () => {
  it("as variáveis que ligam e desligam com a rolagem não passam para dentro da área", () => {
    // herdadas, ligar um lado (sair do topo) recalculava o estilo de cada linha dentro da área
    for (const name of ["--fade-c0", "--fade-c1", "--fade-s", "--fade-e"]) {
      const body = block(scroll, `@property ${name}`);
      expect(decl(body, "inherits")).toBe("false");
      expect(decl(body, "initial-value")).toBeDefined();
    }
    expect(decl(block(scroll, "@property --fade-s"), "syntax")).toBe('"<length>"');
    expect(decl(block(scroll, "@property --fade-c1"), "syntax")).toBe('"<color>"');
    // quem usa as variáveis é a própria área marcada
    const both = block(scroll, "[data-fade-start], [data-fade-end]");
    expect(decl(both, "mask-image")).toContain("var(--fade-c0)");
  });
});

describe("barras de rolagem", () => {
  // todo o CSS do app, inclusive o dos componentes: uma área nova entra na conta sozinha
  const files = readdirSync(new URL("./", import.meta.url), { recursive: true })
    .filter((f) => f.endsWith(".css"))
    .map((f) => ({ file: f, css: read(`./${f.replaceAll("\\", "/")}`) }));
  const compounds = (selector: string) => selector.split(/[\s>+~]+/).filter(Boolean);
  const split = (prelude: string) => prelude.split(/,(?![^(]*\))/).map(squash);
  /** O seletor aponta para a área `area` (a mesma, com mais classes ou dentro de outra coisa)? */
  const targets = (selector: string, area: string) => {
    const want = compounds(area);
    const have = compounds(selector);
    return have.at(-1)!.includes(want.at(-1)!) && (want.length === 1 || selector.includes(area));
  };
  const own = rules(scroll).find((r) => r.depth === 0 && r.prelude.startsWith(":is(") && r.body.includes("::-webkit-scrollbar"))!;
  const styled = split(own.prelude.slice(":is(".length, -1));
  const hidden = files.flatMap(({ css }) =>
    rules(css)
      .filter((r) => !r.prelude.startsWith("@") && decl(r.body, "scrollbar-width") === "none")
      .flatMap((r) => split(r.prelude)),
  );

  it("toda área que rola tem a barra do app ou nenhuma: a do sistema (com setas, no Windows) nunca aparece", () => {
    const scrollers = files.flatMap(({ file, css }) =>
      rules(css)
        .filter((r) => !r.prelude.startsWith("@") && ["overflow", "overflow-y", "overflow-x"].some((p) => /\b(auto|scroll)\b/.test(decl(r.body, p) ?? "")))
        .flatMap((r) => split(r.prelude).map((selector) => ({ file, selector }))),
    );
    expect(scrollers.length).toBeGreaterThan(30);
    const loose = scrollers.filter(({ selector }) => ![...styled, ...hidden].some((area) => targets(selector, area)));
    expect(loose).toEqual([]);
  });
  it("scrollbar-width: thin só no Firefox: no Chromium ele desliga a barra do app e traz a do sistema", () => {
    const thin = files.flatMap(({ file, css }) =>
      rules(css)
        .filter((r) => !r.prelude.startsWith("@") && (decl(r.body, "scrollbar-width") === "thin" || decl(r.body, "scrollbar-color")))
        .map((r) => `${file}: ${r.prelude}`),
    );
    expect(thin).toEqual([]);
    const firefox = rules(own.body).find((r) => r.prelude === "@supports not selector(::-webkit-scrollbar)")!;
    expect(decl(firefox.body, "scrollbar-width")).toBe("thin");
  });
  it("celular e toque ficam com a barra do sistema, que flutua e some sozinha", () => {
    const outside = rules(own.body).filter((r) => r.depth === 0).map((r) => r.prelude);
    expect(outside).toEqual(["@media (hover: hover) and (pointer: fine)"]);
    const view = rules(scroll).filter((r) => split(r.prelude).some((x) => x === ".view"));
    expect(view).toHaveLength(1);
    expect(medias(scroll, "(hover: hover) and (pointer: fine)").some((m) => rules(m).some((r) => r.prelude === ".view"))).toBe(true);
  });
  it("painel da direita, paleta e playlists da lateral: a barra mora na margem e o conteúdo não anda quando ela aparece", () => {
    const palette = files.find((f) => f.file.endsWith("palette.css"))!.css;
    for (const [css, area, room, value] of [
      [desk, ":root[data-side] .now-side", "padding-right", "6px"], // + 14 da barra = os 20 do outro lado
      [desk, ".sidebar .side-playlists ul", "margin-right", "-14px"],
      [palette, ".palette-list", "padding-right", "0"],
    ] as const) {
      const all = rules(css);
      const own = all.findLast((r) => r.prelude === area && decl(r.body, room) !== undefined)!;
      expect(decl(own.body, "scrollbar-gutter")).toBe("stable");
      expect(decl(own.body, room)).toBe(value);
      // só com mouse e onde a barra é a do app: com a do sistema, que flutua, o respiro fica como era
      const around = all.filter((r) => r.prelude.startsWith("@") && r.start < own.start && r.start + r.body.length > own.start).map((r) => r.prelude);
      expect(around).toContain("@media (hover: hover) and (pointer: fine)");
      expect(around).toContain("@supports selector(::-webkit-scrollbar) and (scrollbar-gutter: stable)");
    }
  });
  it("Ajustes: a nota do rodapé não passa da borda (margem dos lados com 100% de largura fazia a tela rolar para o lado)", () => {
    const foot = rules(layout).find((r) => r.prelude === ".settings-phone .settings-body > .setting-foot")!;
    expect(decl(foot.body, "width")).toBe("auto");
  });
});

describe("destaque da opção escolhida", () => {
  const sources = readdirSync(new URL("./", import.meta.url), { recursive: true })
    .map((f) => String(f).replaceAll("\\", "/"))
    .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
    .map((f) => ({ f, text: read(`./${f}`) }));

  it("só o ActiveMark desliza o destaque: ninguém refaz a animação por fora", () => {
    const loose = sources.filter(({ f, text }) => !f.endsWith("ActiveMark.tsx") && /<motion\.[a-z]+[^>]*layoutId/.test(text));
    expect(loose.map((x) => x.f)).toEqual([]);
  });

  it("todo grupo em que se escolhe uma opção tem o destaque que desliza", () => {
    // o grupo novo entra aqui; as que só trocam de cor (cartões com borda) ficam fora, com transition
    const groups = ["nav-active", "tab-active", "side-playlist-active", "settings-tab-active", "theme-active", "lg-device-active", "eq-preset-active", "ab-item-active"];
    const all = sources.map((x) => x.text).join("\n");
    for (const id of groups) expect(all, id).toContain(`layoutId="${id}"`);
    for (const { f, text } of sources) if (text.includes('role="tab"')) expect(text, f).toContain("<ActiveMark");
  });

  it("o texto do item fica por cima do destaque", () => {
    for (const s of [".nav-item > :not(.nav-active)", ".side-playlist > :not(.side-active)", ".job-tab > :not(.chip-active)", ".ab-item > :not(.ab-active)"])
      expect(decl(block(styles, s), "position"), s).toBe("relative");
  });
});

describe("player por cima da seda e por baixo da interface", () => {
  it("o canvas de um player passa da caixa, mas o texto e os botões ficam por cima dele, sem mudar os menus", () => {
    // depois do palco no documento e posicionados: pintados depois do canvas; sem z-index, os menus de dentro
    // continuam no empilhamento de antes
    const info = block(media(desk, "(min-width: 861px)"), ".np-full .np-info");
    expect(decl(info, "position")).toBe("relative");
    expect(decl(info, "z-index")).toBeUndefined();
    const phone = medias(layout, "(max-width: 860px)").find((m) => m.includes(".np-head {")) ?? "";
    expect(decl(block(phone, ".np-head"), "position")).toBe("relative");
    expect(decl(block(phone, ".np-head"), "z-index")).toBeUndefined();
    // a barra de cima do celular vem antes do palco: precisa do z-index
    expect(decl(block(phone, ".np-top"), "position")).toBe("relative");
    expect(decl(block(phone, ".np-top"), "z-index")).toBe("1");
    // o canvas do player não recebe o ponteiro (a área da caixa é que recebe)
    expect(decl(block(styles, ".holo-disc.is-player"), "pointer-events")).toBe("none");
  });

  it("no documento, a coluna do texto e o título do celular vêm depois do palco", () => {
    const np = raw["./components/NowPlaying.tsx"];
    const desk = np.slice(np.indexOf("className={`np-cols"));
    expect(desk.indexOf('className="np-stage"')).toBeLessThan(desk.indexOf("<Info "));
    const phone = np.slice(np.indexOf('<div className="np-phone"'));
    expect(phone.indexOf('className="np-top"')).toBeLessThan(phone.indexOf('className="np-stage"'));
    expect(phone.indexOf('className="np-stage"')).toBeLessThan(phone.indexOf('className="np-head"'));
  });
});
