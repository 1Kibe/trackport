// Estado das cores do fundo, fora do React: o fundo lê as cores a cada quadro e o CSS reserva
// recebe variáveis no <html>. Mexer no seletor de cor só redesenha o cartão de Configurações,
// o único que assina as mudanças.
import type { Theme } from "../theme";
import { rgbToHex } from "./color";
import {
  barTint,
  type ChoiceId,
  miniGradient,
  miniVeil,
  type Prefs,
  resolve,
  restore,
  select,
  setCustomColor,
  type ThemeColors,
} from "./palette";
import { loadPrefs, type PrefStorage, safeStorage, saveThemeColors } from "./storage";

/** O que os shaders recebem: 4 cores (vec4) de cada tema e se cada um mantém os tons extras. */
export interface ShaderPalette {
  dark: Float32Array;
  light: Float32Array;
  /** [escuro, claro]: 1 mantém os tons extras da Original; 0 tira. */
  tint: Float32Array;
}

/** A parte do <html> usada pelo fundo reserva (background.css). */
export interface RootLike {
  dataset: Record<string, string | undefined>;
  style: { setProperty(name: string, value: string): void; removeProperty(name: string): string };
}

/** O que o mini player usa do <html>: só as variáveis --mini-* (a janela dele não precisa de mais nada). */
export type StyleRoot = Pick<RootLike, "style">;

const THEMES: readonly Theme[] = ["dark", "light"];

function toShader(prefs: Prefs): ShaderPalette {
  const pack = (theme: Theme) => {
    const out = new Float32Array(16);
    resolve(prefs[theme], theme).colors.forEach((rgb, i) => out.set(rgb, i * 4));
    return out;
  };
  const tint = THEMES.map((t) => (resolve(prefs[t], t).original ? 1 : 0));
  return { dark: pack("dark"), light: pack("light"), tint: new Float32Array(tint) };
}

/**
 * O degradê do mini player (styles.css, .mini-body). Na Original não fica nada, e vale o de sempre.
 * A janela flutuante do Chrome e do Edge é outro documento: o <html> dela recebe os mesmos valores
 * por aqui (bindMini), porque as variáveis do <html> da janela principal não passam para lá.
 */
function paintMini(root: StyleRoot, prefs: Prefs) {
  for (const theme of THEMES) {
    const { colors, original } = resolve(prefs[theme], theme);
    const stops = original ? null : miniGradient(colors, theme).map(rgbToHex);
    for (let i = 0; i < 3; i++) {
      const name = `--mini-${theme}-${i}`;
      if (stops) root.style.setProperty(name, stops[i]);
      else root.style.removeProperty(name);
    }
    // o véu do app é escuro nos dois temas: no escuro ele usa as paradas acima; no claro, estas
    if (theme === "light") {
      const veil = original ? null : miniVeil(colors).map(rgbToHex);
      for (let i = 0; i < 2; i++) {
        if (veil) root.style.setProperty(`--mini-veil-light-${i}`, veil[i]);
        else root.style.removeProperty(`--mini-veil-light-${i}`);
      }
    }
  }
}

/** Na Original não fica nada no <html>, e vale o CSS de sempre. */
function paintFallback(root: RootLike, prefs: Prefs) {
  paintMini(root, prefs);
  for (const theme of THEMES) {
    const attr = theme === "dark" ? "bgDark" : "bgLight";
    const { hex, colors, original } = resolve(prefs[theme], theme);
    if (original) delete root.dataset[attr];
    else root.dataset[attr] = prefs[theme].choice;
    if (theme === "dark") {
      // a barra de baixo é um vidro de CSS: no escuro ela precisa da tinta da combinação
      if (original) root.style.removeProperty("--bar-dark");
      else root.style.setProperty("--bar-dark", rgbToHex(barTint(colors)));
    }
    hex.forEach((code, i) => {
      const name = `--bg-${theme}-${i}`;
      if (original) root.style.removeProperty(name);
      else root.style.setProperty(name, code);
    });
  }
}

export function createBackgroundStore(storage: PrefStorage | null) {
  let prefs = loadPrefs(storage);
  let shader = toShader(prefs);
  let root: RootLike | null = null;
  const minis = new Set<StyleRoot>();
  const listeners = new Set<() => void>();

  const update = (theme: Theme, change: (current: ThemeColors) => ThemeColors) => {
    const next = change(prefs[theme]);
    if (next === prefs[theme]) return;
    prefs = { ...prefs, [theme]: next };
    shader = toShader(prefs);
    if (root) paintFallback(root, prefs);
    minis.forEach((mini) => paintMini(mini, prefs));
    saveThemeColors(storage, theme, next);
    listeners.forEach((fn) => fn());
  };

  return {
    get: () => prefs,
    /** O mesmo objeto até as cores mudarem: o fundo compara por referência. */
    shader: () => shader,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** Liga o <html> ao fundo reserva e já aplica as cores guardadas. */
    bind(target: RootLike) {
      root = target;
      paintFallback(root, prefs);
    },
    /**
     * Liga o <html> de outra janela (o mini player em Picture-in-Picture): ela recebe só as variáveis
     * do mini player, agora e a cada troca, até o `stop` que isto devolve.
     */
    bindMini(target: StyleRoot) {
      minis.add(target);
      paintMini(target, prefs);
      return () => void minis.delete(target);
    },
    select: (theme: Theme, choice: ChoiceId) => update(theme, (p) => select(p, theme, choice)),
    setColor: (theme: Theme, index: number, value: string) => update(theme, (p) => setCustomColor(p, theme, index, value)),
    restore: (theme: Theme) => update(theme, restore),
  };
}

export const background = createBackgroundStore(safeStorage());
