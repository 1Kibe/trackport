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

// Os pontos do menu (⋮) são traços de comprimento quase zero: com o traço fino dos outros ícones eles somem.
describe("ícone de pontos", () => {
  it("⋮ vertical existe e ganha o traço grosso", () => {
    const html = renderToStaticMarkup(<Icon name="moreV" />);
    expect(html).toContain("icon-dots");
    expect(html).toContain('d="M12 6h.01M12 12h.01M12 18h.01"');
  });
  it("os outros ícones não", () => {
    expect(renderToStaticMarkup(<Icon name="play" />)).not.toContain("icon-dots");
  });
});
