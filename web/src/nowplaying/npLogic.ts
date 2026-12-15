import { releaseDecision, type Release, type Rule } from "../components/gesture";
import type { Stage } from "../look/look";
import type { DiscSignal } from "./discLoop";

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

/** O nome do CD para o leitor de tela: diz o que o clique faz em cada desenho. */
export function discLabel(title: string, stage?: Stage) {
  if (stage?.kind === "cd-player") return `CD player com ${title}. As teclas do aparelho tocam, pausam, voltam, avançam e param; um clique na tampa a abre.`;
  if (stage?.kind === "vinyl") return `Toca-discos com ${title}. O braço acompanha o andamento da música e sobe na pausa.`;
  if (stage?.kind === "tape") return `Fita cassete com ${title}. Os carretéis giram tocando; um clique na fita vira o lado.`;
  return `CD de ${title}. Clique para virar o disco.`;
}

/** As teclas do CD player (DiscSignal). */
export type DiscKey = Extract<DiscSignal, { key: unknown }>["key"];

/** O que cada tecla do CD player faz no player da página. Parar = pausar e voltar ao começo da música. */
export function pressKey(key: DiscKey, p: { playing: boolean; toggle(): void; prev(): void; next(): void; seek(t: number): void }) {
  if (key === "toggle") p.toggle();
  else if (key === "prev") p.prev();
  else if (key === "next") p.next();
  else {
    if (p.playing) p.toggle();
    p.seek(0);
  }
}
