import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackgroundColors } from "../background/BackgroundColors";
import { AboutGroup } from "./AboutGroup";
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
});

describe("amostras de cor", () => {
  it("celular: amostras redondas com rádio e marca da escolhida", () => {
    const html = renderPhone(<BackgroundColors theme="dark" />);
    expect(html).toContain("bg-dot");
    expect(html).toContain('type="radio"');
    expect(html).toContain("bg-dot-mark");
  });
  it("desktop: continua com os cartões", () => {
    const html = renderToStaticMarkup(<BackgroundColors theme="dark" />);
    expect(html).toContain("bg-strip");
    expect(html).not.toContain("bg-dot");
  });
});
