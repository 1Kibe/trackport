import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlayerIcon, type PlayerIconName } from "./PlayerIcon";

// O Vitest entrega CSS vazio até com `?raw`, e o projeto não tem os tipos do Node: o arquivo é lido
// por um import dinâmico do módulo `node:fs`.
const { readFileSync } = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as {
  readFileSync(path: URL, encoding: "utf8"): string;
};
const css = readFileSync(new URL("./look.css", import.meta.url), "utf8");

const NAMES: PlayerIconName[] = ["cd", "cdPlayer", "vinyl", "tape"];
const PARTS = new Set(["pi-turn", "pi-fill", "pi-dot", "pi-arm"]); // pedaços dentro dos ícones, não ícones
const iconClass = (name: PlayerIconName) => {
  const svg = renderToStaticMarkup(createElement(PlayerIcon, { name }));
  return /class="player-icon (pi-[\w-]+)"/.exec(svg)?.[1];
};

describe("ícones dos players", () => {
  it("cada ícone tem a classe pi- com o nome dele", () => {
    expect(NAMES.map(iconClass)).toEqual(["pi-cd", "pi-cdPlayer", "pi-vinyl", "pi-tape"]);
  });

  it("o CSS só fala de classes que os ícones têm, com as mesmas maiúsculas", () => {
    // a classe diferencia maiúsculas: .pi-cdplayer não pegava o pi-cdPlayer, e no card do CD os dois
    // ícones ficavam um por cima do outro
    const used = new Set(css.match(/\.pi-[\w-]+/g)?.map((s) => s.slice(1)));
    const icons = new Set(NAMES.map(iconClass));
    for (const name of used) if (!PARTS.has(name)) expect(icons, name).toContain(name);
  });

  it("no card do CD, cada escolha esconde o ícone da outra", () => {
    expect(css).toContain(".look-swap:not([data-player]) .pi-cdPlayer");
    expect(css).toContain(".look-swap[data-player] .pi-cd ");
  });
});
