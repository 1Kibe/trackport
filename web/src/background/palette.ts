// As cores do fundo: as combinações prontas, a Personalizada e o que cada escolha desenha.
// A seda mistura 4 cores por tema (silk/silk.wgsl e silk/webgl.ts), que chegam daqui.
import type { Theme } from "../theme";
import { hexToRgb, normalizeHex, type Rgb } from "./color";

export type Four<T> = readonly [T, T, T, T];
export type PresetId = "original" | "ocean" | "forest" | "sunset";
export type ChoiceId = PresetId | "custom";

/** Nome de cada uma das 4 cores, na ordem em que o shader mistura. */
export const ROLES: Four<string> = ["Base", "Onda", "Transição", "Brilho"];

/**
 * A Original, com os números de sempre do shader. Passar por hexadecimal arredondaria e mudaria
 * o fundo; os códigos em PRESETS só aparecem na tela e servem de começo para a Personalizada.
 */
export const ORIGINAL_RGB: Record<Theme, Four<Rgb>> = {
  dark: [
    [0.008, 0.01, 0.06],
    [0.05, 0.06, 0.31],
    [0.36, 0.15, 0.54],
    [0.92, 0.7, 0.22],
  ],
  light: [
    [0.74, 0.77, 0.97],
    [0.85, 0.81, 0.99],
    [0.91, 0.84, 0.96],
    [1.0, 0.89, 0.58],
  ],
};

export interface Preset {
  id: PresetId;
  name: string;
  hex: Record<Theme, Four<string>>;
}

export const PRESETS: readonly Preset[] = [
  {
    id: "original",
    name: "Original",
    hex: { dark: ["#02030f", "#0d0f4f", "#5c268a", "#ebb338"], light: ["#bdc4f7", "#d9cffc", "#e8d6f5", "#ffe394"] },
  },
  {
    id: "ocean",
    name: "Oceano",
    hex: { dark: ["#020a12", "#06304a", "#0f6e7a", "#8fe3d0"], light: ["#b7d9ee", "#cdeaf5", "#d3f1ec", "#b9f0dc"] },
  },
  {
    id: "forest",
    name: "Floresta",
    hex: { dark: ["#030c08", "#0b3322", "#3f6b2c", "#e0c35a"], light: ["#c3dfc9", "#d9efd6", "#e8f2cf", "#ffe9a0"] },
  },
  {
    id: "sunset",
    name: "Pôr do sol",
    hex: { dark: ["#10040c", "#4a0f33", "#a33a3a", "#ffb35c"], light: ["#f2c3cf", "#fbd6d6", "#fde3cf", "#ffdc96"] },
  },
];

export const CHOICES: readonly ChoiceId[] = [...PRESETS.map((p) => p.id), "custom"];

/** A opção escolhida e as cores próprias de um tema (as próprias ficam mesmo sem estar em uso). */
export interface ThemeColors {
  choice: ChoiceId;
  custom: Four<string> | null;
}

export type Prefs = Record<Theme, ThemeColors>;

export interface Resolved {
  colors: Four<Rgb>;
  hex: Four<string>;
  /** Original: o shader mantém os tons extras (dourado no escuro, lilás no claro). */
  original: boolean;
}

function presetById(id: ChoiceId): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

function toRgb(hex: Four<string>): Four<Rgb> {
  return [hexToRgb(hex[0]), hexToRgb(hex[1]), hexToRgb(hex[2]), hexToRgb(hex[3])];
}

/** O que a escolha de um tema desenha de verdade. */
export function resolve(pref: ThemeColors, theme: Theme): Resolved {
  if (pref.choice === "custom" && pref.custom) {
    return { colors: toRgb(pref.custom), hex: pref.custom, original: false };
  }
  const preset = presetById(pref.choice);
  const original = preset.id === "original";
  return { colors: original ? ORIGINAL_RGB[theme] : toRgb(preset.hex[theme]), hex: preset.hex[theme], original };
}

// As três mudanças abaixo devolvem o mesmo objeto quando não há nada a mudar.

/** Na primeira vez, a Personalizada começa com as cores em uso; depois, com as guardadas. */
export function select(pref: ThemeColors, theme: Theme, choice: ChoiceId): ThemeColors {
  const custom = choice === "custom" && !pref.custom ? resolve(pref, theme).hex : pref.custom;
  return choice === pref.choice && custom === pref.custom ? pref : { choice, custom };
}

export function setCustomColor(pref: ThemeColors, theme: Theme, index: number, value: string): ThemeColors {
  const code = normalizeHex(value);
  if (!code || index < 0 || index > 3) return pref;
  const current = resolve(pref, theme).hex;
  if (pref.choice === "custom" && current[index] === code) return pref;
  const next = [...current] as [string, string, string, string];
  next[index] = code;
  return { choice: "custom", custom: next };
}

/** Volta para a Original sem apagar as cores próprias. */
export function restore(pref: ThemeColors): ThemeColors {
  return pref.choice === "original" ? pref : { choice: "original", custom: pref.custom };
}
