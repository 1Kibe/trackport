// De onde o player chapado tira a capa: a imagem da música ou, sem ela, o degradê das cores dela (como o CD de volume).
import { coverColors } from "../../components/covers";

export const FLAT_COVER = 512;

export interface CoverSource {
  /** o endereço da capa; nulo quando a música não tem */
  url: string | null;
  /** o degradê: fundo da capa, e a capa inteira quando não há imagem */
  colors: [string, string];
}

/** Nunca vazia: sem capa, vale o degradê de `coverColors`. */
export function coverSource(song: { id: string; has_cover: boolean }, urlOf: (id: string) => string = (id) => `/api/library/cover/${id}`): CoverSource {
  return { url: song.has_cover ? urlOf(song.id) : null, colors: coverColors(song.id) };
}

/** Desenha a capa num canvas quadrado: o degradê e, por cima, a imagem (se ela não carregar, fica o degradê). */
export async function loadCover(source: CoverSource): Promise<HTMLCanvasElement> {
  const c = document.createElement("canvas");
  c.width = c.height = FLAT_COVER;
  const g = c.getContext("2d");
  if (!g) throw new Error("sem canvas 2D");
  const grad = g.createLinearGradient(0, 0, FLAT_COVER, FLAT_COVER);
  grad.addColorStop(0, source.colors[0]);
  grad.addColorStop(1, source.colors[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, FLAT_COVER, FLAT_COVER);
  if (source.url) {
    try {
      const img = new Image();
      img.src = source.url;
      await img.decode();
      g.drawImage(img, 0, 0, FLAT_COVER, FLAT_COVER);
    } catch {
      /* sem capa: fica o degradê */
    }
  }
  return c;
}

/** Cada pedido leva um número: só o último usa o resultado, os velhos que chegam depois são largados. */
export function latestOnly() {
  let n = 0;
  return <T>(promise: Promise<T>, use: (value: T) => void): Promise<void> => {
    const ask = ++n;
    return promise.then((value) => {
      if (ask === n) use(value);
    });
  };
}
