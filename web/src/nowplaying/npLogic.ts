import { releaseDecision, type Release, type Rule } from "../components/gesture";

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

/** Fecha o Tocando agora arrastando para baixo: 28% da altura dele, ou 0,6 px/ms. */
export function npCloseRule(height: number): Rule {
  return { axis: "y", distance: 0.28 * height, velocity: 0.6 };
}

/** Posição da tela durante o arraste: de onde ela estava quando o dedo a pegou, nunca acima do topo. */
export function dragOffset(base: number, dy: number): number {
  return Math.max(0, base + dy);
}

/** Troca de música arrastando o CD para o lado: 30% da largura dele, ou 0,5 px/ms, nos dois sentidos. */
export function discRule(width: number): Rule {
  return { axis: "x", distance: 0.3 * width, velocity: 0.5, both: true };
}

/** O que o arraste do CD faz ao soltar: esquerda = próxima, direita = anterior. */
export function discSwipe(r: Release, width: number): "next" | "prev" | null {
  const rule = discRule(width);
  if (releaseDecision(r, rule) !== "commit") return null;
  // passou da distância: vale o sentido do arraste; senão, o do arremesso
  const dir = Math.abs(r.dx) >= rule.distance ? r.dx : r.vx;
  return dir < 0 ? "next" : "prev";
}
