// As cores dos players chapados: as mesmas da capa que os players de volume usam (players/palette.ts).
import type { CoverSamples } from "../../nowplaying/coverSamples";
import type { TapeStyle } from "../../look/look";
import { centerColor, cdInk, palette, tapeStyleFor, tapeTheme, vinylTheme, type CenterColor, type Palette, type RGB, type TapeTheme, type VinylTheme } from "../palette";

export interface FlatColors {
  palette: Palette;
  center: CenterColor;
  /** a tinta do CD (a cor do plástico do CD player) */
  ink: RGB;
  vinyl: VinylTheme;
  tape: TapeTheme;
}

/** Todas as cores de uma capa. No estilo "auto" a capa escolhe a fita; nos outros, vale o estilo pedido. */
export function flatColors(samples: CoverSamples, tape: TapeStyle): FlatColors {
  const p = palette(samples.groups);
  return {
    palette: p,
    center: centerColor(p, samples.center),
    ink: cdInk(p),
    vinyl: vinylTheme(p),
    tape: tapeTheme(tape === "auto" ? tapeStyleFor(p) : tape, p),
  };
}
