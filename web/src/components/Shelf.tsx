import { Icon } from "./Icon";

export interface ShelfItem {
  key: string;
  title: string;
  sub: string;
  /** valores de `background` (url(...) ou gradiente) das capas do mosaico; só as 4 primeiras entram */
  covers: string[];
  kind: "fav" | "playlist" | "recent" | "top";
}

/** A estante do celular: cartões que rolam na horizontal (136 px de playlist; `size="song"`: 120 px de música). */
export function Shelf({ items, onPick, size, label = "Playlists" }: { items: ShelfItem[]; onPick: (key: string) => void; size?: "song"; label?: string }) {
  return (
    <ul className={`shelf${size === "song" ? " shelf-song" : ""}`} aria-label={label}>
      {items.map((it) => {
        const covers = it.covers.slice(0, 4);
        // 2 ou 3 capas: repete as primeiras para o mosaico não ter buraco
        const tiles = covers.length > 1 ? Array.from({ length: 4 }, (_, i) => covers[i % covers.length]) : covers;
        return (
          <li key={it.key}>
            <button type="button" className="shelf-card" aria-label={`${it.title}, ${it.sub}`} onClick={() => onPick(it.key)}>
              {it.kind === "fav" ? (
                <span className="shelf-art shelf-fav" aria-hidden="true">
                  <Icon name="heartFill" size={46} />
                </span>
              ) : (
                <span className={`shelf-art shelf-mosaic${tiles.length === 1 ? " shelf-one" : ""}`} aria-hidden="true">
                  {tiles.map((c, i) => (
                    <i key={i} className="shelf-cover-tile" style={{ background: c }} />
                  ))}
                </span>
              )}
              <b className="shelf-title" title={it.title}>
                {it.title}
              </b>
              <small className="shelf-sub num">{it.sub}</small>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
