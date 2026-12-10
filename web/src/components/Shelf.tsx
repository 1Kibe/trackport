import { Icon } from "./Icon";

export interface ShelfItem {
  key: string;
  title: string;
  sub: string;
  /** valores de `background` (url(...) ou gradiente) das capas do mosaico; só as 4 primeiras entram */
  covers: string[];
  kind: "fav" | "playlist" | "recent" | "top";
}

/**
 * Mosaico de capas (2×2), da estante e da lista de playlists da barra lateral: até 4 capas; com 2 ou 3,
 * repete as primeiras para não ter buraco; com 1, ganha `oneClass` e a capa ocupa tudo.
 */
export function Mosaic({ covers, className, oneClass }: { covers: string[]; className: string; oneClass: string }) {
  const first = covers.slice(0, 4);
  const tiles = first.length > 1 ? Array.from({ length: 4 }, (_, i) => first[i % first.length]) : first;
  return (
    <span className={tiles.length === 1 ? `${className} ${oneClass}` : className} aria-hidden="true">
      {tiles.map((c, i) => (
        <i key={i} className="shelf-cover-tile" style={{ background: c }} />
      ))}
    </span>
  );
}

/** A estante do celular: cartões que rolam na horizontal (136 px de playlist; `size="song"`: 120 px de música). */
export function Shelf({ items, onPick, size, label = "Playlists" }: { items: ShelfItem[]; onPick: (key: string) => void; size?: "song"; label?: string }) {
  return (
    <ul className={`shelf${size === "song" ? " shelf-song" : ""}`} aria-label={label}>
      {items.map((it) => (
        <li key={it.key}>
          <button type="button" className="shelf-card" aria-label={`${it.title}, ${it.sub}`} onClick={() => onPick(it.key)}>
            {it.kind === "fav" ? (
              <span className="shelf-art shelf-fav" aria-hidden="true">
                <Icon name="heartFill" size={46} />
              </span>
            ) : (
              <Mosaic covers={it.covers} className="shelf-art shelf-mosaic" oneClass="shelf-one" />
            )}
            <b className="shelf-title" title={it.title}>
              {it.title}
            </b>
            <small className="shelf-sub num">{it.sub}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}
