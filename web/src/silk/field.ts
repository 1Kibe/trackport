// A seda é desenhada em duas camadas. O campo (silk.wgsl) é a parte cara, o ruído fractal deformado:
// por ser suave, ele fica em baixa resolução e só é refeito no compasso da seda. O vidro (glass.wgsl)
// lê o campo e compõe a cor, a capa e a lente numa resolução maior, onde aparecem os detalhes finos.

/** Resolução do campo, em pixels por px de CSS. */
export const FIELD_SCALE = 0.5;

/**
 * Resolução do vidro, em pixels por px de CSS: 0,6 nas telas de toque (no celular, a mesma fluidez de
 * antes, com 0,5, e sem os degraus da capa) e 1 no computador.
 */
export function glassScale(touch: boolean): number {
  return touch ? 0.6 : 1;
}

/**
 * Meia largura da rampa de antialias da borda dos painéis e quanto ela entra no card, em px de CSS: meio
 * pixel do vidro e um quarto de pixel. Assim a borda tem a mesma suavidade em qualquer resolução; a 0,5
 * dá os valores de antes (1 e 0,5).
 */
export function edgeOf(scale: number): [number, number] {
  return [0.5 / scale, 0.25 / scale];
}

/** Tamanho do campo, em pixels, para uma tela de `width` × `height` px de CSS. */
export function fieldSize(width: number, height: number): [number, number] {
  return [Math.max(1, Math.round(width * FIELD_SCALE)), Math.max(1, Math.round(height * FIELD_SCALE))];
}

/** Diz quando o campo precisa ser refeito: o tempo da seda andou ou a tela mudou de tamanho. */
export function createFieldGate() {
  let key = "";
  return {
    due(time: number, width: number, height: number): boolean {
      const next = `${time}|${width}|${height}`;
      if (next === key) return false;
      key = next;
      return true;
    },
    /** Esquece o último campo (o alvo dele foi recriado). */
    reset() {
      key = "";
    },
  };
}
