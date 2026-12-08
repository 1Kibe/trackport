import { motion } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ANDROID, deviceWord } from "../android";
import { BackgroundColors } from "../background/BackgroundColors";
import { MusicBackground } from "../background/MusicBackground";
import { FolderSetting } from "../components/FolderSetting";
import { Icon } from "../components/Icon";
import { PageHead } from "../components/PageHead";
import { PlayerSettings } from "../components/PlayerSettings";
import { ThemeToggle } from "../components/ThemeToggle";
import { useScrollFade } from "../components/scrollFade";
import { readStoredTab, SETTINGS_TAB_KEY, tabIndexFor, tabKeyAction } from "../components/tabsLogic";
import { YouTubeSetup } from "../components/YouTubeSetup";
import { DESKTOP } from "../desktop";
import { quality } from "../format";
import type { Theme } from "../theme";
import type { Health, Settings as SettingsData } from "../types";
import { inProgress, parseStatus, parseUpdate, percent, updater, type UpdateStatus } from "../update";

function Row({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="kv">
      <span className="muted">{label}</span>
      <span className={mono ? "mono" : ""}>{value}</span>
    </div>
  );
}

function Ok({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span className={ok ? "tone-ok" : "tone-warn"}>
      <Icon name={ok ? "check" : "alert"} size={14} /> {ok ? yes : no}
    </span>
  );
}

const ALL_TABS = [
  { id: "geral", label: "Geral" },
  { id: "cores", label: "Cores do fundo" },
  { id: "player", label: "Player" },
  { id: "youtube", label: "YouTube Music" },
  { id: "sistema", label: "Sistema" },
] as const;
type TabId = (typeof ALL_TABS)[number]["id"];
// no celular, a conta do YouTube Music não se configura por aqui (YouTubeSetup não aparece)
const TABS = ALL_TABS.filter((t) => !(ANDROID && t.id === "youtube"));
const TAB_IDS = TABS.map((t) => t.id);

function loadTab(): TabId {
  return readStoredTab(TAB_IDS, () => localStorage.getItem(SETTINGS_TAB_KEY));
}

function saveTab(id: TabId) {
  try {
    localStorage.setItem(SETTINGS_TAB_KEY, id);
  } catch {
    /* sem armazenamento: a aba vale só até recarregar */
  }
}

interface Props {
  health: Health | null;
  settings: SettingsData | null;
  onSettingsChange: (s: SettingsData) => void;
  theme: Theme;
  themeLocked?: boolean;
  onToggleTheme: (origin: HTMLElement | null) => void;
}

type UpdateRowState =
  | { kind: "idle" | "checking" | "none" | "error" | "not-started" }
  | { kind: "found"; latest: string; install: boolean; url: string | null }
  | { kind: "progress"; status: UpdateStatus };

/**
 * App instalado (APK ou Windows): procura a versão nova e, havendo uma, oferece instalá-la. No
 * Android quem mostra o andamento é o próprio app; na janela do Windows ele aparece aqui.
 */
function UpdateRow() {
  const [state, setState] = useState<UpdateRowState>({ kind: "idle" });
  const polling = state.kind === "progress" && inProgress(state.status);

  async function check() {
    const u = updater(ANDROID, DESKTOP);
    if (!u) return setState({ kind: "error" });
    setState({ kind: "checking" });
    try {
      const res = parseUpdate(await u.check());
      if (!res) setState({ kind: "error" });
      else setState(res.latest ? { kind: "found", latest: res.latest, install: res.install, url: res.url } : { kind: "none" });
    } catch {
      setState({ kind: "error" });
    }
  }

  async function install() {
    const u = updater(ANDROID, DESKTOP);
    if (!u) return setState({ kind: "error" });
    try {
      const started = await u.install();
      if (!u.status) return; // Android: o app avisa que está baixando e abre o instalador
      const status = parseStatus(await u.status());
      if (status && (started || inProgress(status))) setState({ kind: "progress", status });
      else setState({ kind: "not-started" });
    } catch {
      setState({ kind: "not-started" });
    }
  }

  // janela do Windows: acompanha o download até o instalador abrir
  useEffect(() => {
    if (!polling) return;
    const u = updater(ANDROID, DESKTOP);
    if (!u?.status) return;
    const ask = u.status;
    let alive = true;
    const timer = window.setInterval(() => {
      ask()
        .then((value) => {
          const status = parseStatus(value);
          if (alive && status) setState({ kind: "progress", status });
        })
        .catch(() => {
          /* a janela está fechando para instalar */
        });
    }, 500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [polling]);

  const searchButton = (
    <button type="button" className="btn-ghost" onClick={check} disabled={state.kind === "checking"}>
      {state.kind === "checking" ? "Procurando…" : "Procurar atualização"}
    </button>
  );

  let body: React.ReactNode;
  if (state.kind === "found" && state.install) {
    body = (
      <button type="button" className="btn-ghost" onClick={install}>
        Atualizar para {state.latest}
      </button>
    );
  } else if (state.kind === "found") {
    // rodando pelo código: a versão nova vem pelo git, não pelo instalador
    body = (
      <span className="small">
        Versão {state.latest} disponível.{" "}
        {state.url && (
          <a href={state.url} target="_blank" rel="noreferrer">
            Ver no GitHub
          </a>
        )}
      </span>
    );
  } else if (state.kind === "progress") {
    const { status } = state;
    const v = status.version ?? "nova";
    if (status.state === "downloading") body = <span className="small">Baixando a versão {v}… {percent(status)}%</span>;
    else if (status.state === "waiting")
      body = <span className="small">Versão {v} baixada. Ela é instalada quando os downloads de música terminarem.</span>;
    else if (status.state === "installing")
      body = <span className="small">Instalando a versão {v}. O TrackPort fecha e abre de novo sozinho.</span>;
    else
      body = (
        <>
          {searchButton}
          <span className="tone-warn small"> A atualização não deu certo. Tente de novo mais tarde.</span>
        </>
      );
  } else {
    body = (
      <>
        {searchButton}
        {state.kind === "none" && <span className="faint small"> Você já está na versão mais recente.</span>}
        {state.kind === "error" && <span className="tone-warn small"> Não deu para procurar atualização agora.</span>}
        {state.kind === "not-started" && <span className="tone-warn small"> Não deu para começar a atualização. Procure de novo.</span>}
      </>
    );
  }

  return (
    <div className="kv">
      <span className="muted">Atualização</span>
      <span aria-live="polite">{body}</span>
    </div>
  );
}

export function Settings({ health, settings, onSettingsChange, theme, themeLocked = false, onToggleTheme }: Props) {
  const [tab, setTab] = useState<TabId>(loadTab);
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  useScrollFade(row, "x");
  const body = useRef<HTMLDivElement>(null);
  useScrollFade(body, "y", tab);
  const pick = useCallback((id: TabId) => {
    setTab(id);
    saveTab(id);
  }, []);

  // a aba escolhida fica à vista na linha que rola para o lado
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [tab]);

  const onKey = (e: React.KeyboardEvent) => {
    const next = tabKeyAction(e.key, TAB_IDS.indexOf(tab), TABS.length);
    if (next === null) return;
    // o player ouve as setas na janela: a tecla que a lista de abas tratou fica nela
    e.preventDefault();
    e.stopPropagation();
    pick(TABS[next].id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="settings">
      <PageHead eyebrow="Ajustes" title="Configurações">
        <div className="tabs-scroll" ref={row}>
          <div className="tabs" role="tablist" aria-label="Seções das configurações" ref={list} onKeyDown={onKey}>
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`${base}-tab-${t.id}`}
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={tab === t.id}
                aria-controls={`${base}-panel-${t.id}`}
                tabIndex={tabIndexFor(t.id, tab)}
                onClick={() => pick(t.id)}
              >
                {tab === t.id && (
                  <motion.span layoutId="settings-tab-active" className="nav-active" transition={{ type: "spring", stiffness: 500, damping: 40 }} />
                )}
                <span className="tab-text">{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </PageHead>

      <section className="list-card glass pane settings-card">
        <div
          key={tab}
          ref={body}
          className="settings-body"
          role="tabpanel"
          id={`${base}-panel-${tab}`}
          aria-labelledby={`${base}-tab-${tab}`}
          tabIndex={0}
        >
          {tab === "geral" && (
            <section className="settings-section">
              <h2>Geral</h2>
              <div className="kv theme-row">
                <span className="muted">Tema</span>
                <ThemeToggle theme={theme} onToggle={onToggleTheme} locked={themeLocked} />
              </div>
              {themeLocked && (
                <p className="faint small">
                  Claro e escuro ficam de lado enquanto “Fundo conforme a música” está ligado. Desligue em Cores do fundo para escolher de
                  novo.
                </p>
              )}
              {settings && (
                <>
                  <FolderSetting settings={settings} onChange={onSettingsChange} />
                  <div className="kv-list">
                    <Row label="Formato" value={quality(settings.bitrate)} mono />
                    {/* no celular não há como mudar: só o formato fica, que diz como as músicas saem */}
                    {!ANDROID && <Row label="Downloads em paralelo" value={settings.workers} mono />}
                  </div>
                  {/* no celular não há linha de comando */}
                  {!ANDROID && (
                    <p className="faint small">
                      Formato e downloads em paralelo vêm do comando que iniciou o TrackPort (<code>--bitrate</code> e{" "}
                      <code>-j</code>).
                    </p>
                  )}
                </>
              )}
            </section>
          )}
          {tab === "cores" && (
            <>
              <MusicBackground />
              <BackgroundColors theme={theme} />
            </>
          )}
          {tab === "player" && <PlayerSettings local={health?.local ?? true} />}
          {tab === "youtube" && settings && <YouTubeSetup settings={settings} onChange={onSettingsChange} />}
          {tab === "sistema" && (
            <section className="settings-section">
              <h2>Sistema</h2>
              {health && (
                <div className="kv-list">
                  {/* no celular, ffmpeg e o runtime JS vêm dentro do app: nada a conferir */}
                  {!ANDROID && (
                    <>
                      <Row label="ffmpeg" value={<Ok ok={health.dependencies.ffmpeg} yes="instalado" no="não encontrado" />} />
                      <Row
                        label="Runtime JS"
                        value={<Ok ok={!!health.dependencies.js_runtime} yes={health.dependencies.js_runtime ?? ""} no="instale Deno ou Node.js 20+" />}
                      />
                    </>
                  )}
                  {!ANDROID && <Row label="Endereço" value={location.host} mono />}
                  <Row label="Acesso" value={health.local ? `neste ${deviceWord()}` : "pela rede"} />
                  <Row label="Versão" value={health.version} mono />
                  {/* o app instalado (APK ou Windows); no navegador não há o que atualizar por aqui */}
                  {(ANDROID || DESKTOP) && <UpdateRow />}
                </div>
              )}
            </section>
          )}
        </div>
      </section>
    </div>
  );
}
