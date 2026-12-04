// @ts-expect-error: o web/ não traz os tipos do Node, mas o Vitest roda no Node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// o Vitest não processa CSS (o import com ?raw chega vazio): lê o arquivo direto
const css: string = readFileSync(new URL("./background.css", import.meta.url), "utf8");

// Cada drop-shadow é um desenho fora da tela, refeito sempre que algo perto muda: com quatro encadeados
// nos ícones e na barra, a troca de faixa (a camada de leitura anda) e a barra de progresso (anda sempre)
// faziam a GPU redesenhar tudo a cada quadro. O mesmo visual sai de um halo em traço mais um filtro só.
describe("sombra de leitura sem filtros encadeados", () => {
  it("nenhum filter encadeia drop-shadow", () => {
    expect(css).not.toMatch(/filter:[^;]*drop-shadow\([^;]*drop-shadow\(/);
  });

  it("ícones com um drop-shadow só", () => {
    expect(css).toContain("filter: drop-shadow(0 0.5px 3px rgb(var(--glyph-shadow) / calc(var(--glyph-a) * 0.9)));");
  });

  it("halo escondido fora da camada de leitura", () => {
    expect(css).toMatch(/^\.icon-halo \{\s*display: none;\s*\}/m);
  });

  it("halo: traço 3,9 (2,2 nos cheios) a 0,55·a", () => {
    expect(css).toMatch(
      /\.icon-halo \{\s*display: inline;\s*fill: none;\s*stroke: rgb\(var\(--glyph-shadow\) \/ calc\(var\(--glyph-a\) \* 0\.55\)\);\s*stroke-width: 3\.9;/,
    );
    expect(css).toMatch(/\.icon-fill \.icon-halo \{\s*stroke-width: 2\.2;/);
  });

  // Especificidade (ids, classes/atributos/pseudo-classes, tipos), só com o que estas regras usam.
  const spec = (sel: string): number => {
    let rest = sel.replace(/:not\(([^)]*)\)/g, " $1");
    const classes = (rest.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
    rest = rest.replace(/\.[\w-]+|\[[^\]]*\]|::?[\w-]+/g, " ");
    const types = (rest.match(/[a-z][\w-]*/gi) ?? []).length;
    return classes * 100 + types;
  };
  const rule = (decl: string) => {
    const i = css.indexOf(decl);
    const start = css.lastIndexOf("}", i) + 1;
    return { at: i, selectors: css.slice(start, css.indexOf("{", start)).replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((x) => x.trim()) };
  };

  it("halo dos ícones cheios (2,2) vence o halo comum (3,9) na cascata", () => {
    const base = rule("stroke-width: 3.9;");
    const fill = rule("stroke-width: 2.2;");
    expect(fill.at).toBeGreaterThan(base.at);
    expect(fill.selectors).toHaveLength(base.selectors.length);
    base.selectors.forEach((b, i) => {
      expect(fill.selectors[i]).toContain(".icon-fill");
      expect(spec(fill.selectors[i])).toBeGreaterThan(spec(b));
    });
  });

  it("barra sem filter: box-shadow na trilha e na bolinha, no Chrome e no Firefox", () => {
    expect(css).not.toMatch(/\.player-range\s*\{[^}]*filter/);
    for (const part of ["::-webkit-slider-runnable-track", "::-webkit-slider-thumb", "::-moz-range-track", "::-moz-range-thumb"]) {
      expect(css).toMatch(new RegExp(`\\.player-range${part}[^{]*\\{[^}]*box-shadow:`));
    }
  });
});
