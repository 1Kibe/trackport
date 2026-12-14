import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useId, useState } from "react";
import { clock, plural } from "../format";
import { useLibrary } from "../library";
import { Collapse } from "../motion/Collapse";
import { collapseMotion } from "../motion/collapseMotion";
import type { PlaylistCheck, SaveDest } from "../types";
import { ActiveMark, useMarkSpot } from "./ActiveMark";
import { DialogScroll, DialogShell } from "./AudioChoice";
import { AudioCover } from "./AudioOptions";
import { Icon, type IconName } from "./Icon";
import { NAME_MAX, PlaylistThumb } from "./PlaylistPicker";

export type Where = "loose" | "existing" | "new";

/** O que a escolha vira no pedido; null enquanto falta escolher a playlist ou dar um nome. */
export function destOf(where: Where, playlist: string, name: string): SaveDest | null {
  if (where === "loose") return { loose: true };
  if (where === "existing") return playlist ? { playlist } : null;
  return name.trim() ? { new_playlist: name.trim() } : null;
}

interface Props {
  check: PlaylistCheck;
  opener: HTMLElement | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (dest: SaveDest) => void;
}

/** Link de uma música só: onde ela fica, antes de baixar. Começa em "Sem playlist". */
export function WhereToSave({ check, opener, busy, error, onClose, onConfirm }: Props) {
  const lib = useLibrary();
  const playlists = lib.data?.playlists ?? [];
  const [where, setWhere] = useState<Where>("loose");
  const [playlist, setPlaylist] = useState("");
  const [name, setName] = useState("");
  const spot = useMarkSpot(playlist || null);
  const id = useId();
  const dest = destOf(where, playlist, name);
  const confirm = () => dest && !busy && onConfirm(dest);

  const option = (value: Where, icon: IconName, title: string, text: string, more?: ReactNode) => (
    <div className="where-item">
      <label className="where-opt">
        <ActiveMark on={where === value} layoutId={`${id}-onde`} className="where-active" radius={16} />
        <input
          type="radio"
          name={`${id}-onde`}
          value={value}
          checked={where === value}
          disabled={busy}
          data-autofocus={value === "loose" ? "" : undefined}
          onChange={() => setWhere(value)}
        />
        <span className="where-icon" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
        <span className="where-text">
          <span className="where-title">{title}</span>
          <span className="small muted">{text}</span>
        </span>
      </label>
      <AnimatePresence initial={false}>{where === value && more && <Collapse key="mais">{more}</Collapse>}</AnimatePresence>
    </div>
  );

  return (
    <DialogShell title="Onde guardar?" opener={opener} onClose={onClose} announce="Escolha onde guardar a música." className="where-modal" sheet="where">
      <div className="ac-body">
        <section className="where-song">
          <AudioCover src={check.cover_url ?? ""} />
          <div className="where-text">
            <strong className="where-title">{check.title || check.name}</strong>
            <span className="small muted">
              {check.artist || "Artista desconhecido"}
              {check.duration ? ` · ${clock(check.duration)}` : ""}
            </span>
          </div>
        </section>
        <DialogScroll>
          <div className="where-list" role="radiogroup" aria-label="Onde guardar">
            {option("loose", "music", "Sem playlist", "Fica em Todas as músicas")}
            {option(
              "new",
              "plus",
              "Nova playlist",
              "Cria uma com esta música",
              <div className="where-name">
                <label className="sr-only" htmlFor={`${id}-nome`}>
                  Nome da playlist
                </label>
                <input
                  id={`${id}-nome`}
                  className="field-input"
                  value={name}
                  maxLength={NAME_MAX}
                  placeholder="Nome da playlist"
                  autoFocus
                  autoComplete="off"
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) confirm();
                  }}
                />
              </div>,
            )}
            {/* por último: a lista se abre embaixo dela e, comprida, não empurra as outras opções */}
            {playlists.length > 0 &&
              option(
                "existing",
                "queue",
                "Numa playlist",
                "Entra numa que você já tem",
                <ul className="pick-list where-pick" role="radiogroup" aria-label="Playlist">
                  {playlists.map((p) => (
                    <li key={p.name}>
                      <label className="pick-row">
                        <ActiveMark on={spot.key === p.name} spot={spot} layoutId={`${id}-qual`} className="where-chosen" radius={12} />
                        <input type="radio" name={`${id}-qual`} checked={playlist === p.name} disabled={busy} onChange={() => setPlaylist(p.name)} />
                        <PlaylistThumb playlist={p} byId={lib.byId} />
                        <span className="pick-text">
                          <span className="pick-name">{p.name}</span>
                          <span className="pick-sub">{plural(p.songs.length, "música", "músicas")}</span>
                        </span>
                        {playlist === p.name && <Icon name="check" size={18} className="tone-accent" />}
                      </label>
                    </li>
                  ))}
                </ul>,
              )}
          </div>
        </DialogScroll>
        <div className="modal-actions">
          <AnimatePresence initial={false}>
            {error && (
              <motion.p key="erro" className="ac-foot tone-danger small" role="alert" {...collapseMotion({ margin: 8 })}>
                <Icon name="alert" size={14} /> {error}
              </motion.p>
            )}
          </AnimatePresence>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="button" className="btn-primary compact" onClick={confirm} disabled={busy || !dest}>
            {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="download" size={15} />} Baixar
          </button>
        </div>
      </div>
    </DialogShell>
  );
}
