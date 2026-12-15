// As amostras pequenas da capa de onde os players novos tiram as cores (players/palette.ts), lidas na página, de
// uma imagem comum: é a leitura que a página dos mockups fazia. O worker de desenho só tem ImageBitmap, que o
// navegador reduz de outro jeito, e aí as capas que ficam num empate entre duas cores mudam de cor (o centro de uma
// capa saía amarelo onde o mockup tinha escuro; a etiqueta da fita Neon, pêssego onde era rosa).
// O canvas fica na memória (willReadFrequently): ler pixels de um canvas na GPU faria a página esperar a placa de
// vídeo, ocupada com a seda e o disco.

/** Lado da amostra dos grupos de cor. */
export const GROUP_SAMPLE = 56;
/** Lado da amostra da cor do centro. */
export const CENTER_SAMPLE = 64;

export interface CoverPixels {
  data: Uint8ClampedArray;
  width: number;
}

export interface CoverSamples {
  groups: CoverPixels;
  center: CoverPixels;
}

/** As duas amostras de uma imagem que já está pronta (a capa decodificada, ou um canvas com o degradê). */
export function samplesFrom(img: CanvasImageSource): CoverSamples {
  const read = (n: number): CoverPixels => {
    const c = new OffscreenCanvas(n, n);
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) throw new Error("sem canvas 2D");
    g.drawImage(img, 0, 0, n, n);
    return { data: g.getImageData(0, 0, n, n).data, width: n };
  };
  return { groups: read(GROUP_SAMPLE), center: read(CENTER_SAMPLE) };
}

/** Lê as duas amostras da capa em `url`. Falha se a imagem não carregar: quem chama segue sem elas. */
export async function readCoverSamples(url: string): Promise<CoverSamples> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return samplesFrom(img);
}
