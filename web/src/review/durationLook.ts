// Como a janela de áudio mostra a duração da origem e a do arquivo no celular. Sem React.
import { clock } from "../format";

/** Segundos de diferença aceitos: o mesmo valor do `TOLERANCE` do servidor (src/trackport/identity.py, linha 23). */
export const TOLERANCE_S = 5;

/** `true` quando as duas durações são conhecidas e diferem em mais de `TOLERANCE_S`. */
export const durationOff = (origin: number, file: number): boolean =>
  origin > 0 && file > 0 && Math.abs(origin - file) > TOLERANCE_S;

/** Os dois textos da linha: "Origem 4:03" e "Arquivo 4:18". Origem sem duração diz "Origem desconhecida"; arquivo sem duração é `null`. */
export function originFile(origin: number, file: number): { origin: string; file: string | null } {
  return {
    origin: origin > 0 ? `Origem ${clock(origin)}` : "Origem desconhecida",
    file: file > 0 ? `Arquivo ${clock(file)}` : null,
  };
}
