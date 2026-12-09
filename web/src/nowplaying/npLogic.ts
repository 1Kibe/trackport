/** Selo do formato no Tocando agora do celular: o bitrate é estimado pelo tamanho e pela duração. */
export function formatBadge(size: number, duration: number): string {
  if (!(size > 0) || !(duration > 0)) return "MP3";
  return `MP3 · ${Math.round((size * 8) / duration / 1000)} kbps`;
}

/** Abaixo desta altura útil (sem as áreas seguras) o cartão da letra sai e o ícone "Letra" vai para a linha de baixo. */
export const NP_SHORT_HEIGHT = 820;
export const npShort = (height: number): boolean => height < NP_SHORT_HEIGHT;

/** O que o Esc faz com o Tocando agora aberto: com folha aberta fecha a folha, sem folha fecha a tela. */
export function npEscape(top: string | null): "sheet" | "close" {
  return top ? "sheet" : "close";
}
