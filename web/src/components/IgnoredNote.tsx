import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { plural } from "../format";
import { Collapse } from "../motion/Collapse";
import type { IgnoredSong } from "../types";
import { Icon } from "./Icon";

/** As músicas desta playlist que a pessoa mandou ignorar: uma linha discreta, com o caminho de volta. */
export function IgnoredNote({ songs, onChoose }: { songs: IgnoredSong[]; onChoose: (id: string, opener: HTMLElement) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <AnimatePresence initial={false}>
      {songs.length > 0 && (
        <Collapse key="ignoradas">
          <section className="ignored-note small muted" aria-label="Músicas ignoradas">
            <p>
              {plural(songs.length, "música ignorada", "músicas ignoradas")}
              {" · "}
              <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? "Esconder" : "Ver"}
              </button>
            </p>
            <AnimatePresence initial={false}>
              {open && (
                <Collapse key="lista">
                  <ul>
                    {songs.map((s) => {
                      const name = s.artist ? `${s.artist} - ${s.title}` : s.title;
                      return (
                        <li key={s.id}>
                          <span>{name}</span>
                          <button type="button" className="link-btn" aria-label={`Escolher o áudio de ${name}`} onClick={(e) => onChoose(s.id, e.currentTarget)}>
                            <Icon name="headphones" size={14} /> Escolher áudio
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </Collapse>
              )}
            </AnimatePresence>
          </section>
        </Collapse>
      )}
    </AnimatePresence>
  );
}
