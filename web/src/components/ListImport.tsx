// Lista colada do Spotify: o guia para copiar as músicas (compacto, com abas para computador e celular)
// e a confirmação antes de baixar (nome, contagem e tempo estimado). O texto colado vai só para o
// TrackPort, que lê dele os ids das músicas; nada do que foi colado é acessado.
import { useId, useMemo, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { plural } from "../format";
import { browserWarning, combo, COPY_FROM, defaultDevice, type Device, guideSub, looksCut, modKeys, pasteAnswer, readEstimate } from "../lists/logic";
import { MAX_BYTES } from "../lists/parse";
import type { Job } from "../types";
import { DialogShell } from "./AudioChoice";
import { ActiveMark } from "./ActiveMark";
import { Icon } from "./Icon";
import { useRefocus } from "./useDialog";

const KEYS = modKeys(typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent);
// app Android (WebView): escolher um arquivo ainda não funciona lá, então o botão não aparece
const CAN_OPEN_FILE = typeof navigator === "undefined" || !/; wv\)/.test(navigator.userAgent);
const TOO_LONG = "A lista é grande demais: o limite é de 10.000 músicas e 1 MB de texto.";
const SHOW_INVALID = 50; // linhas inválidas listadas antes do "e mais N"

function startDevice(): Device {
  return defaultDevice(typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
}

/** Desenho de um passo: três músicas; no 1, só a do meio marcada, com o ponteiro; no 2 e no 3, todas. */
function Drawing({ step }: { step: number }) {
  return (
    <svg viewBox="0 0 120 84" className="lg-draw" aria-hidden="true" focusable="false">
      {[0, 1, 2].map((i) => {
        const y = 8 + i * 24;
        return (
          <g key={i}>
            <rect x="6" y={y} width="108" height="18" rx="5" className={step > 1 || i === 1 ? "lg-row on" : "lg-row"} />
            <rect x="12" y={y + 5} width="8" height="8" rx="2" className="lg-cover" />
            <rect x="26" y={y + 5} width="40" height="3.5" rx="1.75" className="lg-line" />
            <rect x="26" y={y + 10.5} width="26" height="3" rx="1.5" className="lg-line dim" />
          </g>
        );
      })}
      {step === 1 && <path d="M86 36v17l4.2-4 3.2 7 3.2-1.5-3.2-6.8h5.8z" className="lg-pointer" />}
      {step === 3 && (
        <g className="lg-copy">
          <rect x="88" y="58" width="16" height="18" rx="3" />
          <rect x="82" y="52" width="16" height="18" rx="3" />
        </g>
      )}
    </svg>
  );
}

/** Os três passos lado a lado. `both`: mostra as teclas dos dois sistemas (guia do celular). */
function Steps({ both }: { both: boolean }) {
  const otherSystem = KEYS.main === "⌘" ? "no Windows" : "no Mac";
  const keyOf = (letter: string) => (
    <>
      <kbd className="lg-key">{combo(both ? "Ctrl" : KEYS.main, letter)}</kbd>
      {both ? (
        <>
          {" ou "}
          <kbd className="lg-key">{combo("⌘", letter)}</kbd>
        </>
      ) : (
        <span className="faint">
          {" "}
          · {combo(KEYS.other, letter)} {otherSystem}
        </span>
      )}
    </>
  );
  return (
    <ol className="lg-steps">
      <li className="lg-step">
        <Drawing step={1} />
        <span className="lg-step-title">1. Clique em uma música</span>
        <span className="small muted">num espaço vazio</span>
      </li>
      <li className="lg-step">
        <Drawing step={2} />
        <span className="lg-step-title">2. Selecione todas</span>
        <span className="small muted">{keyOf("A")}</span>
      </li>
      <li className="lg-step">
        <Drawing step={3} />
        <span className="lg-step-title">3. Copie</span>
        <span className="small muted">{keyOf("C")}</span>
      </li>
    </ol>
  );
}

function Help({ onOpenFile }: { onOpenFile: (() => void) | null }) {
  const key = (letter: string) => `${combo("Ctrl", letter)} (no Mac, ${combo("⌘", letter)})`;
  return (
    <details className="lg-help">
      <summary>Precisa de ajuda?</summary>
      <div className="lg-help-body small">
        <strong>No computador</strong>
        <ol>
          <li>
            Abra o <strong>{COPY_FROM}</strong> (não o Spotify no navegador) e entre nas Curtidas ou em uma playlist.
          </li>
          <li>Clique uma vez em uma música, num espaço vazio da linha, fora do nome e do artista (eles podem abrir outra página). A linha fica marcada.</li>
          <li>Aperte {key("A")}. Todas as linhas ficam marcadas.</li>
          <li>Aperte {key("C")}. Pode não aparecer nada na tela.</li>
          <li>Cole aqui, ou abra um arquivo .txt.</li>
        </ol>
        <p className="muted">{browserWarning()}</p>
        <strong>No celular</strong>
        <p className="muted">
          Com um computador (traz todas as músicas, sem o limite de 100): faça os passos 1 a 4 nele, no {COPY_FROM}, e mande a
          lista para você por mensagem ou e-mail (se for longa, em um arquivo .txt). No celular, copie a mensagem ou baixe o
          arquivo, volte ao TrackPort e cole a lista ou abra o .txt.
        </p>
        <p className="muted">
          Só com o celular: cada playlist pública traz até 100 músicas; se tiver mais, divida em playlists menores. Para as
          Curtidas, adicione as músicas a uma playlist nova. Deixe a playlist pública, copie o link dela e cole no Início.
          Enquanto estiver pública, outras pessoas podem ver. Mantenha pública até tudo baixar; depois, pode voltar para
          privada.
        </p>
        {onOpenFile && (
          <button type="button" className="btn-ghost small-btn" onClick={onOpenFile}>
            <Icon name="folder" size={14} /> Abrir arquivo .txt
          </button>
        )}
      </div>
    </details>
  );
}

export interface ListImportOptions {
  /** nome já preenchido ("Músicas Curtidas") */
  name?: string;
  /** atualizar uma playlist: o nome fica fixo e a lista precisa vir inteira */
  update?: boolean;
  /** lista já colada no Início: abre direto na confirmação */
  text?: string;
}

interface Props extends ListImportOptions {
  opener: HTMLElement | null;
  onClose: () => void;
  onCreated: (job: Job) => void;
  /** "Usar o link": o link da playlist colado no lugar da lista; null: "Só o celular" (volta ao campo do Início) */
  onUseLink: (link: string | null) => void;
}

export function ListImport({ name: startName = "", update = false, text: startText = "", opener, onClose, onCreated, onUseLink }: Props) {
  const [text, setText] = useState(startText);
  const [name, setName] = useState(startName);
  const [step, setStep] = useState<"guide" | "confirm">(() => (startText && pasteAnswer(startText).parsed?.ids.length ? "confirm" : "guide"));
  const [device, setDevice] = useState<Device>(startDevice);
  const [hasComputer, setHasComputer] = useState<"" | "yes" | "no">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  const [showInvalid, setShowInvalid] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const nameId = useId();
  useRefocus(step); // o botão clicado some com a troca de tela: o foco vai para o principal da nova

  const answer = useMemo(() => pasteAnswer(text, KEYS.main), [text]);
  const parsed = answer.parsed;
  const count = parsed?.ids.length ?? 0;
  const canContinue = answer.kind === "ok" || answer.kind === "one";
  const openFile = CAN_OPEN_FILE ? () => fileRef.current?.click() : null;
  const showField = device === "computer" || hasComputer === "yes";
  // só o celular, pelo link da playlist: o limite de 100 músicas vale
  const phoneOnly = device === "phone" && hasComputer === "no";

  const readFile = async (file: File | undefined) => {
    setFileError("");
    if (!file) return;
    if (file.size > MAX_BYTES) return setFileError(TOO_LONG);
    try {
      setText(await file.text()); // lido só aqui, no aparelho
    } catch {
      setFileError("Não consegui abrir esse arquivo.");
    }
  };

  const submit = async () => {
    if (!name.trim() || !count || busy) return;
    setBusy(true);
    setError("");
    try {
      onCreated(await api.createList(name.trim(), text, update));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Não consegui falar com o TrackPort.");
      if (e instanceof ApiError && (e.code === "playlist_exists" || e.status === 422)) nameRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const field = (
    <div className="lg-field">
      <label htmlFor={fieldId} className="sr-only">
        Lista de músicas do Spotify
      </label>
      <textarea
        id={fieldId}
        className="lg-text"
        rows={2}
        spellCheck={false}
        autoComplete="off"
        placeholder="Cole aqui a lista copiada"
        value={text}
        onChange={(e) => setText(e.target.value)}
        data-autofocus=""
      />
      {answer.message && (
        <p className={`lg-answer ${answer.kind === "ok" ? "tone-ok" : answer.kind === "one" ? "muted" : "tone-warn"}`}>
          <Icon name={answer.kind === "ok" ? "check" : "alert"} size={15} /> {answer.message}
        </p>
      )}
      {answer.kind === "playlist" && answer.link && (
        <div>
          <button type="button" className="btn-ghost small-btn" onClick={() => onUseLink(answer.link ?? null)}>
            <Icon name="link" size={14} /> Usar o link
          </button>
        </div>
      )}
      {openFile && looksCut(text) && (
        <p className="lg-answer muted">
          A lista parece cortada.{" "}
          <button type="button" className="link-btn" onClick={openFile}>
            Abrir arquivo .txt
          </button>
        </p>
      )}
      {fileError && (
        <p className="lg-answer tone-danger" role="alert">
          <Icon name="alert" size={15} /> {fileError}
        </p>
      )}
    </div>
  );

  const guide = (
    <div className="ac-body">
      {update && (
        <p className="small tone-warn">
          Cole a lista <strong>inteira</strong> de {startName}.
        </p>
      )}
      <div className="job-tabs lg-tabs" role="tablist" aria-label="Onde você está">
        {(["computer", "phone"] as const).map((d) => (
          <button key={d} type="button" role="tab" className="job-tab" aria-selected={device === d} onClick={() => setDevice(d)}>
            <ActiveMark on={device === d} layoutId="lg-device-active" className="chip-active" radius={999} />
            <span>{d === "computer" ? "No computador" : "No celular"}</span>
          </button>
        ))}
      </div>
      {device === "computer" ? (
        <>
          <p className="small">
            Use o <strong>{COPY_FROM}</strong>. Abra a lista e faça assim:
          </p>
          <Steps both={false} />
          <p className="lg-answer tone-warn">
            <Icon name="alert" size={15} /> {browserWarning(KEYS.main)}
          </p>
        </>
      ) : (
        <>
          <p className="small">Você tem um computador?</p>
          <div className="lg-choice">
            <button type="button" className={hasComputer === "yes" ? "btn-primary compact" : "btn-ghost"} aria-pressed={hasComputer === "yes"} onClick={() => setHasComputer("yes")}>
              Sim
            </button>
            <button type="button" className={hasComputer === "no" ? "btn-primary compact" : "btn-ghost"} aria-pressed={hasComputer === "no"} onClick={() => setHasComputer("no")}>
              Só o celular
            </button>
          </div>
          {hasComputer === "yes" && (
            <>
              <p className="small">
                Use o <strong>{COPY_FROM}</strong>, e não o Spotify no navegador: lá a cópia não traz os links das músicas.
              </p>
              <Steps both />
              <p className="small muted">Mande a lista para você e cole aqui.</p>
            </>
          )}
          {hasComputer === "no" && (
            <>
              <p className="small muted">
                Só com o celular, cada playlist traz até 100 músicas; se tiver mais, divida em playlists menores. Para as Curtidas,
                crie uma playlist nova e adicione as músicas a ela. Deixe a playlist pública e cole o link.
              </p>
              <div>
                <button type="button" className="btn-primary compact" onClick={() => onUseLink(null)}>
                  <Icon name="link" size={15} /> Usar o link da playlist
                </button>
              </div>
            </>
          )}
        </>
      )}
      {showField && field}
      <Help onOpenFile={openFile} />
      {/* Continuar só aparece com músicas válidas; fechar fica no X e no Esc */}
      {canContinue && showField && (
        <div className="modal-actions">
          <button type="button" className={answer.kind === "ok" ? "btn-primary compact" : "btn-ghost"} onClick={() => setStep("confirm")}>
            Continuar <Icon name="arrowRight" size={15} />
          </button>
        </div>
      )}
    </div>
  );

  const invalid = parsed?.invalid ?? [];
  const confirm = (
    <div className="ac-body">
      <div className="lg-name">
        <label htmlFor={nameId} className="small muted">
          Nome da playlist
        </label>
        <input
          ref={nameRef}
          id={nameId}
          className="lg-input"
          value={name}
          maxLength={120}
          readOnly={update}
          aria-readonly={update}
          placeholder="Por exemplo, Músicas Curtidas"
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          data-autofocus={!update && !startName ? "" : undefined}
        />
      </div>
      <p className="lg-count">
        <strong>{plural(count, "música encontrada", "músicas encontradas")}</strong>
      </p>
      {(parsed?.duplicates ?? 0) > 0 && <p className="small muted">{plural(parsed?.duplicates ?? 0, "repetida ignorada", "repetidas ignoradas")}</p>}
      {invalid.length > 0 && (
        <div className="small muted">
          {plural(invalid.length, "linha não é link de música do Spotify", "linhas não são links de músicas do Spotify")}.{" "}
          <button type="button" className="link-btn" aria-expanded={showInvalid} onClick={() => setShowInvalid((v) => !v)}>
            {showInvalid ? "Esconder" : "Ver quais"}
          </button>
          {showInvalid && (
            <>
              <ul className="update-list lg-invalid">
                {invalid.slice(0, SHOW_INVALID).map((line, i) => (
                  <li key={i}>{line.length > 120 ? `${line.slice(0, 120)}…` : line}</li>
                ))}
                {invalid.length > SHOW_INVALID && <li>e mais {invalid.length - SHOW_INVALID}</li>}
              </ul>
              <p className="faint">Essas linhas ficam de fora e nunca são acessadas.</p>
            </>
          )}
        </div>
      )}
      <p className="small muted">
        Ler {plural(count, "música", "músicas")} deve levar {readEstimate(count)}.
      </p>
      {update && <p className="small tone-warn">Músicas que não estiverem na lista só saem da playlist se você confirmar.</p>}
      {error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => setStep("guide")}>
          Voltar
        </button>
        <button type="button" className="btn-primary compact" disabled={busy || !name.trim() || !count} onClick={submit} data-autofocus={update || startName ? "" : undefined}>
          {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="download" size={15} />} Baixar{" "}
          {plural(count, "música", "músicas")}
        </button>
      </div>
    </div>
  );

  return (
    <DialogShell
      title={step === "guide" ? "Copie suas músicas do Spotify" : update ? `Atualizar ${startName}` : "Sua lista do Spotify"}
      sub={step === "guide" ? guideSub(phoneOnly) : undefined}
      opener={opener}
      onClose={onClose}
      announce={step === "guide" ? answer.message : ""}
      className="lg-modal"
    >
      {step === "guide" ? guide : confirm}
      <input
        ref={fileRef}
        type="file"
        accept=".txt,text/plain"
        hidden
        onChange={(e) => {
          void readFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </DialogShell>
  );
}
