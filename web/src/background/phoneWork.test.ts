import { expect, it } from "vitest";
import cover from "./CoverColors.tsx?raw";
import backdrop from "../look/BackdropLook.tsx?raw";
import home from "../views/Home.tsx?raw";
import library from "../views/Library.tsx?raw";
import np from "../components/NowPlaying.tsx?raw";

// o desktop não paga pelo que só o celular usa
it("a paleta da capa só é tirada com o parâmetro ligado: no cartão Fundo, só com Cores da capa escolhido", () => {
  expect(cover).toMatch(/export function useCoverPalette\(enabled: boolean\)/);
  expect(cover).toMatch(/if \(!id\) return;/);
  expect(backdrop).toMatch(/useCoverPalette\(mode === "palette"\)/);
});
it("Home ordena as recentes uma vez por biblioteca (a estante é do celular e do desktop)", () => {
  expect(home).toMatch(/useMemo\(\(\) => recentSongs\(/);
});
it("Biblioteca só monta a linha da biblioteca no celular", () => {
  expect(library).toMatch(/const below = phone \?/);
});
it("o Tocando agora só mede a altura enquanto aparece", () => {
  expect(np).toMatch(/useNpShort\(show\)/);
});
