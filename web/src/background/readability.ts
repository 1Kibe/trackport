// Aviso de leitura: o contraste do texto mais apagado sobre a seda, já com o vidro por cima, ao
// longo de todo o degradê (e não só nas 4 cores: entre duas cores a mistura pode ficar bem mais
// clara ou escura que as duas, como o verde entre o azul-petróleo e o dourado).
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

const STEPS = 100;

function smoothstep(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A cor da seda no ponto de brilho b (0 a 1), com as mesmas paradas de silk.wgsl. */
function silkColor(colors: Four<Rgb>, b: number): Rgb {
  let c = mix(colors[0], colors[1], smoothstep(0.04, 0.4, b));
  c = mix(c, colors[2], smoothstep(0.38, 0.72, b));
  return mix(c, colors[3], smoothstep(0.68, 0.98, b));
}

/**
 * A Original como ela aparece: no claro, o shader tinge a base de lilás. (O dourado do escuro e o
 * branco do claro, no fim da mistura, não chegam a aparecer: o limiar deles não é alcançado.)
 */
function originalColor(theme: Theme, b: number): Rgb {
  const c = silkColor(ORIGINAL_RGB[theme], b);
  if (theme === "dark") return c;
  return mix(c, [c[0] * 0.86, c[1] * 0.85, c[2] * 0.98], 1 - smoothstep(0, 0.3, b));
}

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

/** O brilho que deixa o texto pior: no escuro ele clareia o fundo; no claro, o pior é sem ele. */
const worstHighlight = (theme: Theme, amount: number) => (theme === "dark" ? amount : 0);

export interface ReadingRisk {
  /** As duas cores (0 Base, 1 Onda, 2 Transição, 3 Brilho) entre as quais fica o pior ponto. */
  colors: readonly [number, number];
  /** Contraste do texto mais apagado nesse ponto, com as cores escolhidas. */
  contrast: number;
  /** O contraste da Original no mesmo ponto. */
  original: number;
}

/**
 * Onde a leitura pode piorar: pontos do degradê em que o texto mais apagado fica abaixo de 4,5:1 e
 * também abaixo do que a Original chega a dar ali, contando o brilho do vidro no mais forte (a
 * Original já varia tanto quanto isso sozinha). Devolve o ponto em que a perda é maior, ou null.
 * Só o primeiro critério avisaria na própria Original, cujo ponto mais claro já fica perto de 2:1.
 *
 * Só a Personalizada é medida. A Original e as outras combinações prontas são aprovadas como estão,
 * com as cores vivas, e nunca avisam, em nenhum tema.
 */
export function readingRisk(resolved: Resolved, theme: Theme): ReadingRisk | null {
  if (!resolved.custom) return null;
  const typical = worstHighlight(theme, GLASS_HIGHLIGHT.typical);
  const strongest = worstHighlight(theme, GLASS_HIGHLIGHT.strongest);
  let worst: { b: number; value: number; original: number; loss: number } | null = null;
  for (let step = 0; step <= STEPS; step++) {
    const b = step / STEPS;
    const value = textContrast(silkColor(resolved.colors, b), theme, typical);
    const reference = originalColor(theme, b);
    if (value >= MIN_CONTRAST || value >= textContrast(reference, theme, strongest)) continue;
    const original = textContrast(reference, theme, typical);
    if (!worst || value / original < worst.loss) worst = { b, value, original, loss: value / original };
  }
  if (!worst) return null;
  const colors = worst.b < 0.4 ? ([0, 1] as const) : worst.b < 0.72 ? ([1, 2] as const) : ([2, 3] as const);
  return { colors, contrast: worst.value, original: worst.original };
}

/** O máximo de escurecimento da camada de leitura do fundo conforme a música (0 a 1). */
export const MAX_VEIL = 0.75;

/**
 * Fundo conforme a música: quanto escurecer a seda (cada canal multiplicado por 1 − d) para que o
 * texto mais apagado continue lendo, no tema escuro (o único que vale com essa opção), sobre uma
 * cor do fundo tão clara quanto `worst`. Devolve o menor d que chega a 4,5:1 com o brilho mais forte
 * do vidro, ou MAX_VEIL se nem ele chega.
 */
export function veilFor(worst: Rgb): number {
  const reads = (d: number) => {
    const k = 1 - d;
    return textContrast([worst[0] * k, worst[1] * k, worst[2] * k], "dark", GLASS_HIGHLIGHT.strongest) >= MIN_CONTRAST;
  };
  if (reads(0)) return 0;
  if (!reads(MAX_VEIL)) return MAX_VEIL;
  let lo = 0;
  let hi = MAX_VEIL;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (reads(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** O máximo do leite da camada de leitura no tema claro (0 a 1). */
export const MAX_LIGHT_VEIL = 0.85;

/**
 * Fundo conforme a música no tema claro: a seda continua a do escuro e os painéis são de vidro
 * claro, com texto escuro. Quanto misturar de branco na seda sob o vidro (cada canal vai para
 * c + (1 − c) * d) para que o texto mais apagado continue lendo sobre uma cor tão escura quanto
 * `darkest`. No claro o pior caso é sem o brilho do vidro. Devolve o menor d que chega a 4,5:1, ou
 * MAX_LIGHT_VEIL se nem ele chega.
 */
export function lightVeilFor(darkest: Rgb): number {
  const reads = (d: number) => {
    const at = (k: number) => darkest[k] + (1 - darkest[k]) * d;
    return textContrast([at(0), at(1), at(2)], "light", 0) >= MIN_CONTRAST;
  };
  if (reads(0)) return 0;
  if (!reads(MAX_LIGHT_VEIL)) return MAX_LIGHT_VEIL;
  let lo = 0;
  let hi = MAX_LIGHT_VEIL;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (reads(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}
