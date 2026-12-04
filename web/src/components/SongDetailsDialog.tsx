// "Detalhes da música": de onde veio a música (o serviço do link) e de onde veio o áudio (o vídeo do
// YouTube Music ou a faixa do SoundCloud que foi baixada). Cada parte pode faltar sozinha em arquivos antigos.
import { useEffect, useId, useState } from "react";
import { api } from "../api";
import { clock } from "../format";
import { type SwapTarget } from "../review/context";
import { SERVICE_NAME, audioServiceName, detailsAudioLabel, isSoundCloudAudio, safeExternalUrl } from "../review/logic";
import type { SongDetails } from "../types";
import { apiMessage } from "./AudioOptions";
import { DialogShell } from "./AudioChoice";
import { DialogScreens } from "./DialogScreens";
import { Icon } from "./Icon";

const NOT_RECORDED = "Não registrada";
const OLD_FILE =
  "Provavelmente o arquivo foi baixado antes de o TrackPort guardar esse dado. As tags também podem ter sido editadas ou escritas por outro programa.";

function OpenLink({ url, label }: { url: string | null | undefined; label: string }) {
  const safe = safeExternalUrl(url);
  if (!safe) return null; // só abre endereços https dos serviços conhecidos
  return (
    <a className="btn-ghost small-btn" href={safe} target="_blank" rel="noreferrer">
      <Icon name="external" size={14} /> {label}
    </a>
  );
}

interface Props {
  songId: string;
  opener: HTMLElement | null;
  onClose: () => void;
  /** sem isto (TrackPort aberto em outro computador), não dá para trocar o áudio */
  onSwap?: (song: SwapTarget) => void;
}

export function SongDetailsDialog({ songId, opener, onClose, onSwap }: Props) {
  const [state, setState] = useState<{ status: "loading" | "ok" | "error"; data?: SongDetails; error?: string }>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const originId = useId();
  const audioId = useId();

  useEffect(() => {
    let alive = true;
    setState({ status: "loading" });
    api
      .songDetails(songId)
      .then((data) => alive && setState({ status: "ok", data }))
      .catch((e) => alive && setState({ status: "error", error: apiMessage(e) }));
    return () => {
      alive = false;
    };
  }, [songId, attempt]);

  const d = state.data;
  const origin = d?.origin ?? null;
  const audio = d?.audio ?? null;
  const name = origin ? SERVICE_NAME[origin.service] : "";

  return (
    <DialogShell title="Detalhes da música" opener={opener} onClose={onClose} announce="">
      <DialogScreens screen={state.status}>
        <div className="ac-body">
          {state.status === "loading" && (
            <p className="ac-done" role="status">
              <Icon name="loader" size={18} className="spin" /> Lendo os dados da música…
            </p>
          )}
          {state.status === "error" && (
            <>
              <p className="tone-danger" role="alert">
                <Icon name="alert" size={16} /> {state.error}
              </p>
              <div className="modal-actions">
                <button type="button" className="btn-ghost" onClick={onClose}>
                  Fechar
                </button>
                <button type="button" className="btn-primary compact" onClick={() => setAttempt((n) => n + 1)} data-autofocus="">
                  Tentar de novo
                </button>
              </div>
            </>
          )}
          {d && (
            <>
              <section className="ac-song" tabIndex={-1} data-autofocus="">
                <strong className="ac-song-title">{d.title}</strong>
                <span className="small muted">
                  {d.artist || "Artista desconhecido"}
                  {d.album ? ` · ${d.album}` : ""}
                  {d.duration > 0 ? ` · ${clock(d.duration)}` : ""}
                </span>
              </section>

              <section className="ac-detail" aria-labelledby={originId}>
                <h3 id={originId} className="ac-sub">
                  Música escolhida em
                </h3>
                {origin ? (
                  <>
                    <p>
                      <strong>{name}</strong>
                    </p>
                    {origin.service !== "youtube" && (
                      <p className="small muted">
                        O {name} informa qual é a música. O áudio vem do{" "}
                        {audio ? audioServiceName(audio.video_id, audio.service) : "YouTube Music ou do SoundCloud"}.
                      </p>
                    )}
                    <OpenLink url={origin.url} label={`Abrir no ${name}`} />
                  </>
                ) : (
                  <>
                    <p>
                      <strong>{NOT_RECORDED}</strong>
                    </p>
                    <p className="small muted">{OLD_FILE}</p>
                  </>
                )}
              </section>

              <section className="ac-detail" aria-labelledby={audioId}>
                <h3 id={audioId} className="ac-sub">
                  Áudio baixado de
                </h3>
                {audio ? (
                  <>
                    <p>
                      <strong>{audioServiceName(audio.video_id, audio.service)}</strong>
                    </p>
                    {audio.title && <p className="ac-wrap">{audio.title}</p>}
                    <p className="small muted ac-wrap">
                      {isSoundCloudAudio(audio)
                        ? audio.channel
                          ? `Publicado por: ${audio.channel}`
                          : "Quem publicou é desconhecido"
                        : audio.channel
                          ? `Canal: ${audio.channel}`
                          : "Canal desconhecido"}
                      {audio.duration > 0 ? ` · ${clock(audio.duration)}` : ""}
                    </p>
                    <p className="small">{detailsAudioLabel(audio)}</p>
                    <OpenLink url={audio.url} label={`Abrir no ${audioServiceName(audio.video_id, audio.service)}`} />
                  </>
                ) : (
                  <>
                    <p>
                      <strong>{NOT_RECORDED}</strong>
                    </p>
                    <p className="small muted">{OLD_FILE}</p>
                    {onSwap && <p className="small muted">Se trocar o áudio, a origem do novo fica registrada.</p>}
                  </>
                )}
              </section>

              <div className="modal-actions">
                <button type="button" className="btn-ghost" onClick={onClose}>
                  Fechar
                </button>
                {onSwap && (
                  <button type="button" className="btn-primary compact" onClick={() => onSwap({ id: d.id, title: d.title, artist: d.artist })}>
                    <Icon name="repeat" size={15} /> Trocar áudio
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </DialogScreens>
    </DialogShell>
  );
}
