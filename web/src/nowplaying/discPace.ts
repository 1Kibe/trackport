// Ritmo do CD holográfico: até 60 quadros por segundo enquanto algo nele se mexe e nenhum quando
// ele fica parado. O laço do vgpu (frameLoop) pedia um quadro à tela a cada atualização dela (120 por
// segundo num celular) e mandava um comando à GPU em cada passo, mesmo vazio, com o CD parado.

/** Intervalo entre dois passos do CD (60 por segundo, como antes). */
export const FRAME_MS = 1000 / 60;
/** Folga do horário dos quadros da tela, a mesma do frameLoop do vgpu: a 120 Hz, um passo a cada dois quadros. */
const SLACK_MS = 1;
/** Diferença que muda a imagem do CD. */
export const EPS = 1e-4;

/** O CD já pode dar mais um passo neste quadro da tela. */
export function frameDue(ts: number, lastTs: number | undefined): boolean {
  return lastTs === undefined || ts - lastTs >= FRAME_MS - SLACK_MS;
}

/** O estado mudou desde o quadro desenhado: desenha de novo. */
export function changed(state: readonly number[], drawn: readonly number[]): boolean {
  return drawn.length === 0 || state.some((v, i) => Math.abs(v - drawn[i]) > EPS);
}

/**
 * Cada valor já está, junto com o ponto onde vai parar, a menos de `EPS` do quadro desenhado: as
 * transições só se aproximam do fim, então nenhum passo seguinte mudaria a imagem. O laço dorme até
 * um evento (ponteiro, capa, tocar ou pausar, tamanho) acordá-lo.
 */
export function atRest(drawn: readonly number[], ends: readonly number[]): boolean {
  return drawn.length === ends.length && ends.every((v, i) => Math.abs(v - drawn[i]) <= EPS);
}
