// Ajustes > Cores do fundo (celular): as cores da capa que está aberta, em amostras só de exibição.
// A paleta é a mesma que a seda usa: `loadCover` devolve a que já está no cache, sem tirar as cores de novo.
import { useEffect, useState } from "react";
import { usePhone } from "../components/phone";
import { useLibrary } from "../library";
import { coverUrl, usePlayer } from "../player";
import { type Rgb, rgbToHex } from "./color";
import { loadCover } from "./cover";
import { musicBackground, pickBackdrop } from "./music";

/** Amostras redondas de 36 px, sem ação; some no desktop e quando não há cores. */
export function CoverColors({ palette }: { palette: readonly Rgb[] | null }) {
  const phone = usePhone();
  if (!phone || !palette?.length) return null;
  return (
    <div className="cover-colors" role="img" aria-label="Cores da capa atual">
      {palette.map((c, i) => (
        <i key={i} className="cover-dot" style={{ background: rgbToHex(c) }} />
      ))}
    </div>
  );
}

/** As cores da capa da música aberta (ou da última); `null` sem música, desligado (`enabled` falso: no desktop não há amostras) ou enquanto a capa não chegou. */
export function useCoverPalette(enabled: boolean): readonly Rgb[] | null {
  const player = usePlayer();
  const library = useLibrary();
  const wanted = enabled ? pickBackdrop("palette", player.current, musicBackground.last(), library.data ? library.byId : null) : null;
  const id = wanted?.id ?? null;
  const [state, setState] = useState<{ id: string | null; palette: readonly Rgb[] | null }>({ id: null, palette: null });
  useEffect(() => {
    if (!id) return;
    let alive = true;
    loadCover(coverUrl(id)).then(
      (c) => alive && setState({ id, palette: c.palette }),
      () => alive && setState({ id, palette: null }),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  return id && state.id === id ? state.palette : null;
}
