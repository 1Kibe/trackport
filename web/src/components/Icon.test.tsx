import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Icon } from "./Icon";

// Com a camada de leitura (capa clara no Tocando agora), o ícone ganha um traço escuro por baixo, com o
// mesmo desenho: é o que dá a força da sombra junto da linha, sem empilhar filtros (ver background.css).
describe("ícone com halo de leitura", () => {
  it("desenha um halo com o mesmo traço por baixo do ícone", () => {
    const paths = [...renderToStaticMarkup(<Icon name="skipForward" />).matchAll(/<path([^>]*)><\/path>/g)].map((m) => m[1]);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain('class="icon-halo"');
    expect(paths[0].replace(' class="icon-halo"', "")).toBe(paths[1]);
  });
});
