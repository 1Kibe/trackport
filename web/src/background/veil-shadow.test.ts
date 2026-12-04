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

  it("barra sem filter: box-shadow na trilha e na bolinha, no Chrome e no Firefox", () => {
    expect(css).not.toMatch(/\.player-range\s*\{[^}]*filter/);
    for (const part of ["::-webkit-slider-runnable-track", "::-webkit-slider-thumb", "::-moz-range-track", "::-moz-range-thumb"]) {
      expect(css).toMatch(new RegExp(`\.player-range${part}[^{]*\{[^}]*box-shadow:`));
    }
  });
});
