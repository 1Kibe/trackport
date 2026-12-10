import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { deviceWord } from "../android";
import { Favorites } from "../components/Favorites";
import { Icon } from "../components/Icon";
import { Logo } from "../components/Logo";
import { PasteForm } from "../components/PasteForm";
import { recentSongs } from "../components/pasteLogic";
import { usePlaylistUpdate } from "../components/PlaylistUpdate";
import { Shelf, type ShelfItem } from "../components/Shelf";
import { coverBackground } from "../components/covers";
import { useLibrary } from "../library";
import { usePlayer } from "../player";
import { useScrollFade } from "../components/scrollFade";
import { plural } from "../format";
import { CARD, enterWith, staggerNew } from "../motion/presence";
import type { Job } from "../types";
import { glass, usePhone } from "../components/phone";

const STATUS_TEXT: Record<Job["status"], string> = {
  resolving: "preparando",
  running: "baixando",
  paused: "pausado",
  done: "concluído",
  failed: "falhou",
  cancelled: "cancelado",
};

interface Props {
  jobs: Job[];
  onCreated: (job: Job) => void;
  onOpen: (job: Job) => void;
  /** desktop: o "Ver tudo" das baixadas há pouco */
  onLibrary: () => void;
}

export function Home({ jobs, onCreated, onOpen, onLibrary }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const focusField = () => field.current?.focus();
  // um fluxo só para o campo e para as opções: os avisos e o guia aparecem logo abaixo do campo
  const update = usePlaylistUpdate(onCreated, { onFocusLink: focusField });
  // celular: a lista da sessão entra no card, com uma rolagem só na tela
  const phone = usePhone();
  // no desktop quem rola (e esmaece a borda) é a área principal, nunca o card de cima
  const heroBody = useRef<HTMLDivElement>(null);
  useScrollFade(heroBody, "y", undefined, phone);
  const recent = jobs.length > 0 && <Recent jobs={jobs} onOpen={onOpen} />;
  // as últimas músicas baixadas, numa estante de capas; some com a biblioteca vazia
  const lib = useLibrary();
  const player = usePlayer();
  const songs = useMemo(() => recentSongs(lib.data?.songs ?? []), [lib.data]);
  const shelf: ShelfItem[] = songs.map((s) => ({ key: s.id, title: s.title, sub: s.artist, covers: [coverBackground(s.id, s.has_cover)], kind: "recent" }));
  // "Ver tudo": a Biblioteca inteira, e não a playlist que ficou aberta nela
  const seeAll = () => {
    lib.setOpen(null);
    onLibrary();
  };
  // Celular: o que não cabe rola dentro do card de cima. Desktop: sem card, a área principal rola inteira.
  return (
    <div className="home">
      <section className={`hero ${glass(phone)}`}>
        <div className="hero-body" ref={heroBody}>
          {phone && (
            <div className="home-brand">
              <Logo size={30} />
              TrackPort
            </div>
          )}
          <h1>
            Cole um link.
            <br />
            Leve a playlist.
          </h1>
          <p className="muted lead">Spotify, Deezer ou YouTube Music em MP3, com capa e tags, salvos direto no seu {deviceWord()}.</p>
          <PasteForm update={update} fieldRef={field} />
          {songs.length > 0 && (
            <section className={phone ? "home-recent" : "home-recent shelf-section"} aria-labelledby="home-recent-title">
              {phone ? (
                <h2 id="home-recent-title" className="home-sec">
                  Baixadas há pouco
                </h2>
              ) : (
                <div className="sec-head">
                  <h2 id="home-recent-title">Baixadas há pouco</h2>
                  <button type="button" className="sec-link" onClick={seeAll}>
                    Ver tudo <Icon name="chevronRight" size={16} />
                  </button>
                </div>
              )}
              <Shelf items={shelf} size={phone ? "song" : undefined} label="Baixadas há pouco" onPick={(id) => player.playList(songs, songs.findIndex((s) => s.id === id), "Baixadas há pouco")} />
            </section>
          )}
          <Favorites update={update} onFocusLink={focusField} />
          {phone && recent}
        </div>
      </section>

      {!phone && recent}
    </div>
  );
}

// cards que já entraram nesta sessão: voltar ao Início (ou a lista mudar de lugar no celular) não
// repete a entrada; só um download novo entra
const entered = new Set<string>();

/** As listas desta sessão. Componente próprio: o esmaecimento das bordas liga de novo quando a lista
 * aparece ou muda de lugar (no celular ela fica dentro do card de cima). */
function Recent({ jobs, onOpen }: { jobs: Job[]; onOpen: (job: Job) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useScrollFade(list);
  // escalonado só entre os novos, e com espera limitada numa lista longa
  const delays = staggerNew(jobs.map((j) => j.id), entered);
  useEffect(() => {
    for (const job of jobs) entered.add(job.id);
  }, [jobs]);
  return (
    <section className="recent" aria-labelledby="recent-title">
      <h2 id="recent-title" className="eyebrow pill glass">
        Nesta sessão
      </h2>
      <ul ref={list} className="recent-grid">
        {/* Presença própria: o App abre a primeira tela sem animação, e isso bloqueava também a entrada
            de tudo que monta dentro dela depois (os cards chegam pelo servidor, depois da tela). */}
        <AnimatePresence>
          {jobs.map((job, i) => (
            <motion.li
              key={job.id}
              initial={delays[i] === null ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: { ...enterWith(CARD), delay: delays[i] ?? 0 } }}
            >
              <motion.button type="button" className="recent-card glass" onClick={() => onOpen(job)} whileTap={{ scale: 0.98 }}>
                <span className="recent-icon">
                  <Icon name={job.status === "done" ? "check" : job.status === "failed" ? "alert" : "download"} />
                </span>
                <span className="recent-text">
                  <span className="recent-name">{job.name || job.link}</span>
                  <span className="small muted">
                    {job.summary.total ? `${plural(job.summary.done, "faixa", "faixas")} de ${job.summary.total} · ` : ""}
                    {job.reading && job.status === "resolving" ? "lendo a lista" : STATUS_TEXT[job.status]}
                  </span>
                </span>
                <Icon name="arrowRight" size={16} className="faint" />
              </motion.button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}
