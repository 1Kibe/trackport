// Como a janela de áudio mostra a duração da origem e a do arquivo no celular. Sem React.
import { clock } from "../format";

/** Segundos de diferença aceitos: o mesmo valor do `TOLERANCE` do servidor (src/trackport/identity.py, linha 23). */
export const TOLERANCE_S = 5;

/** `true` quando as duas durações são conhecidas e diferem em mais de `TOLERANCE_S`. */
export const durationOff = (origin: number, file: number): boolean =>
  origin > 0 && file > 0 && Math.abs(origin - file) > TOLERANCE_S;

/** "Origem 4:03 · Arquivo 4:18"; sem a duração do arquivo, só "Origem 4:03". */
export function originFileLine(origin: number, file: number): string {
  const o = `Origem ${clock(origin)}`;
  return file > 0 ? `${o} · Arquivo ${clock(file)}` : o;
}
