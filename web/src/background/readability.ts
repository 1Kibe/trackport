// Aviso de leitura: o contraste do texto mais apagado sobre cada cor, já com o vidro por cima.
//
// A conta do vidro repete a de silk/glass.wgsl (finish) mais o véu de styles.css (--veil), e foi
// conferida com os pixels que o shader desenha (readability.test.ts). A seda sob o vidro leva uma
// tinta no escuro e um leite no claro; por cima passeiam dois brilhos fracos.
import type { Theme } from "../theme";
import { contrast, hexToRgb, type Rgb } from "./color";
import { type Four, ORIGINAL_RGB, type Resolved } from "./palette";

/** Quanto os brilhos que passeiam somam à cor: medido em um painel inteiro, em vários instantes. */
export const GLASS_HIGHLIGHT = {
  /** 95% da área do vidro fica até aqui. */
  typical: 9 / 255,
  /** O ponto mais claro medido. */
  strongest: 20 / 255,
};

const VEIL: Record<Theme, { color: Rgb; alpha: number }> = {
  dark: { color: [10 / 255, 12 / 255, 34 / 255], alpha: 0.1 },
  light: { color: [1, 1, 1], alpha: 0.12 },
};

/** --faint de styles.css: o texto mais apagado sobre o vidro (dicas e legendas). */
const FAINT_TEXT: Record<Theme, Rgb> = { dark: hexToRgb("#bdbacd"), light: hexToRgb("#5e5870") };

/** Mínimo do WCAG 2 (nível AA) para texto pequeno. */
const MIN_CONTRAST = 4.5;

/** O que o shader desenha sob um painel, para uma seda de cor chapada. */
export function underShaderGlass(color: Rgb, theme: Theme, highlight: number): Rgb {
  // escuro: mix(c, c * (0.1, 0.11, 0.26), 0.3) · claro: mix(c, branco, 0.12)
  const tinted = (v: number, k: number) => (theme === "dark" ? v * (0.7 + 0.3 * [0.1, 0.11, 0.26][k]) : v * 0.88 + 0.12);
  const at = (k: number) => Math.min(1, tinted(color[k], k) + highlight);
  return [at(0), at(1), at(2)];
}

function textContrast(color: Rgb, theme: Theme, highlight: number): number {
  const { color: veil, alpha } = VEIL[theme];
  const glass = underShaderGlass(color, theme, highlight);
  const at = (k: number) => glass[k] * (1 - alpha) + veil[k] * alpha;
  return contrast(FAINT_TEXT[theme], [at(0), at(1), at(2)]);
}

/**
 * A Original como ela aparece: no claro, o shader tinge a Base de lilás. (O dourado do escuro e o
 * branco do claro, no fim da mistura, não chegam a aparecer: o limiar deles não é alcançado.)
 */
function originalAsDrawn(theme: Theme): Four<Rgb> {
  const [base, ...rest] = ORIGINAL_RGB[theme];
  const tintedBase: Rgb = theme === "light" ? [base[0] * 0.86, base[1] * 0.85, base[2] * 0.98] : base;
  return [tintedBase, ...rest] as unknown as Four<Rgb>;
}

/** O brilho que deixa o texto pior: no escuro ele clareia o fundo; no claro, o pior é sem ele. */
const worstHighlight = (theme: Theme, amount: number) => (theme === "dark" ? amount : 0);

export interface ReadingRisk {
  /** Posição da cor: 0 Base, 1 Onda, 2 Transição, 3 Brilho. */
  index: number;
  /** Contraste do texto mais apagado com a cor escolhida. */
  contrast: number;
  /** O mesmo contraste com a Original, no mesmo ponto. */
  original: number;
}

/**
 * Cores em que a leitura pode piorar: o texto mais apagado fica abaixo de 4,5:1 e pior do que a
 * Original chega a ficar no mesmo ponto (com o brilho do vidro no mais forte). Só o primeiro
 * critério avisaria na própria Original, cujo Brilho no escuro já fica perto de 2:1.
 */
export function readingRisks(resolved: Resolved, theme: Theme): ReadingRisk[] {
  if (resolved.original) return [];
  const typical = worstHighlight(theme, GLASS_HIGHLIGHT.typical);
  const strongest = worstHighlight(theme, GLASS_HIGHLIGHT.strongest);
  const reference = originalAsDrawn(theme);
  return resolved.colors.flatMap((color, index) => {
    const value = textContrast(color, theme, typical);
    if (value >= MIN_CONTRAST || value >= textContrast(reference[index], theme, strongest)) return [];
    return [{ index, contrast: value, original: textContrast(reference[index], theme, typical) }];
  });
}
