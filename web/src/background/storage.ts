// Grava a escolha no navegador, como o tema. A opção e as cores próprias ficam em chaves
// separadas, em cada tema. Qualquer valor estranho vale como Original.
import type { Theme } from "../theme";
import { normalizeHex } from "./color";
import { CHOICES, type ChoiceId, type Four, type Prefs, type ThemeColors } from "./palette";

export type PrefStorage = Pick<Storage, "getItem" | "setItem">;

const choiceKey = (theme: Theme) => `trackport-bg-choice-${theme}`;
const customKey = (theme: Theme) => `trackport-bg-custom-${theme}`;

/** O localStorage, ou null se o navegador bloquear o acesso. */
export function safeStorage(): PrefStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function read(storage: PrefStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function parseCustom(raw: string | null): Four<string> | null {
  if (!raw) return null;
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list) || list.length !== 4) return null;
    const codes = list.map(normalizeHex);
    return codes.every((c) => c !== null) ? (codes as unknown as Four<string>) : null;
  } catch {
    return null;
  }
}

function loadTheme(storage: PrefStorage | null, theme: Theme): ThemeColors {
  const custom = parseCustom(read(storage, customKey(theme)));
  const saved = read(storage, choiceKey(theme));
  const known = CHOICES.includes(saved as ChoiceId) ? (saved as ChoiceId) : "original";
  return { choice: known === "custom" && !custom ? "original" : known, custom };
}

export function loadPrefs(storage: PrefStorage | null): Prefs {
  return { dark: loadTheme(storage, "dark"), light: loadTheme(storage, "light") };
}

export function saveThemeColors(storage: PrefStorage | null, theme: Theme, value: ThemeColors): void {
  try {
    storage?.setItem(choiceKey(theme), value.choice);
    if (value.custom) storage?.setItem(customKey(theme), JSON.stringify(value.custom));
  } catch {
    /* sem armazenamento: vale só enquanto o app está aberto */
  }
}
