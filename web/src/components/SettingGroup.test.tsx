import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackgroundColors } from "../background/BackgroundColors";
import { AboutGroup } from "./AboutGroup";
import { CoverColors } from "../background/CoverColors";
import { PathText } from "./FolderSetting";
import { releaseUrl } from "../update";
import { renderPhone } from "./phoneTest";
import { SettingGroup, SettingRow } from "./SettingGroup";

describe("releaseUrl", () => {
  it("devolve o endereço da tag da versão", () => {
    expect(releaseUrl("0.3.3")).toBe("https://github.com/1Kibe/trackport/releases/tag/v0.3.3");
  });
});

describe("SettingGroup", () => {
  const html = renderPhone(
    <SettingGroup title="Aparência">
      <SettingRow icon="moon" label="Tema">
        <span>x</span>
      </SettingRow>
    </SettingGroup>,
  );
  it("título como h2 e cartão suave, sem vidro do shader", () => {
    expect(html).toMatch(/<h2[^>]*>Aparência<\/h2>/);
    expect(html).toContain("soft-card");
    expect(html).not.toMatch(/\bpane\b/);
  });
  it("a linha tem ícone, nome e controle", () => {
    expect(html).toContain("setting-ico");
    expect(html).toContain("Tema");
  });
});

describe("Sobre", () => {
  const html = renderPhone(<AboutGroup version="0.3.3" />);
  it("mostra a versão e o botão Novidades como link externo", () => {
    expect(html).toContain("TrackPort 0.3.3");
    expect(html).toContain('href="https://github.com/1Kibe/trackport/releases/tag/v0.3.3"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain("Novidades");
  });
  it("Apoiar leva à página de apoio do site, pelo navegador", () => {
    expect(html).toContain(">Apoiar<");
    expect(html).toContain(">GitHub Sponsors<");
    expect(html).toMatch(/<a [^>]*href="https:\/\/1kibe\.github\.io\/trackport\/apoiar\/" target="_blank" rel="noreferrer">Ver como</);
  });
});

describe("amostras de cor", () => {
  it("celular: amostras redondas com rádio e marca da escolhida", () => {
    const html = renderPhone(<BackgroundColors theme="dark" />);
    expect(html).toContain("bg-dot");
    expect(html).toContain('type="radio"');
    expect(html).toContain("bg-dot-mark");
  });
  it("o outro tema se troca em Geral no desktop; no celular, pelo botão do alto", () => {
    const desk = renderToStaticMarkup(<BackgroundColors theme="dark" />);
    expect(desk).toContain("para mudar o outro, troque o tema na aba Geral, em Aparência.");
    expect(desk).not.toContain("lá de cima");
    expect(renderPhone(<BackgroundColors theme="dark" />)).toContain("para mudar o outro, troque o tema no botão lá de cima.");
  });
  it("desktop: continua com os cartões", () => {
    const html = renderToStaticMarkup(<BackgroundColors theme="dark" />);
    expect(html).toContain("bg-strip");
    expect(html).not.toContain("bg-dot");
  });
});

describe("cores da capa atual", () => {
  const palette = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 1],
  ] as const;
  it("celular: amostras só de exibição, sem botões", () => {
    const html = renderPhone(<CoverColors palette={palette} />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Cores da capa atual"');
    expect(html.match(/cover-dot/g)).toHaveLength(4);
    expect(html).toContain("#ff0000");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<input");
  });
  it("sem cores (nada tocando): nada aparece", () => {
    expect(renderPhone(<CoverColors palette={null} />)).toBe("");
  });
  it("desktop: nada aparece", () => {
    expect(renderToStaticMarkup(<CoverColors palette={palette} />)).toBe("");
  });
});

// texto visível do PathText: tira só as marcas que ele mesmo gera (span e wbr)
const pathTextOf = (html: string) => ["<span>", "</span>", "<wbr/>"].reduce((s, t) => s.split(t).join(""), html);

describe("PathText", () => {
  it("quebra depois de barra e de barra invertida, sem perder texto", () => {
    const win = renderToStaticMarkup(<PathText path={"C:\\Users\\x\\Music"} backslash />);
    expect(pathTextOf(win)).toBe("C:\\Users\\x\\Music");
    expect(win.match(/<wbr\/>/g)).toHaveLength(3);
    const nix = renderToStaticMarkup(<PathText path="/home/x/Music" backslash />);
    expect(pathTextOf(nix)).toBe("/home/x/Music");
    expect(nix.match(/<wbr\/>/g)).toHaveLength(3);
  });
});

describe("Sobre sem versão", () => {
  it("não mostra o link Novidades", () => {
    const html = renderPhone(<AboutGroup version="" />);
    expect(html).not.toContain("Novidades");
    expect(html).not.toContain("/tag/v");
    expect(html).toContain(">Apoiar<");
  });
});
