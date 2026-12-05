import { motion } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ANDROID, bridge, deviceWord, parseUpdate } from "../android";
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
import { quality } from "../format";
import type { Theme } from "../theme";
import type { Health, Settings as SettingsData } from "../types";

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

/** Android: procura a versão nova pela casca e, havendo uma, oferece instalá-la. */
function UpdateRow() {
  const [state, setState] = useState<{ kind: "idle" | "none" | "error" } | { kind: "found"; latest: string }>({ kind: "idle" });

  function check() {
    try {
      const b = bridge();
      if (!b) return setState({ kind: "error" });
      const res = parseUpdate(b.checkUpdate());
      if (!res) setState({ kind: "error" });
      else setState(res.latest ? { kind: "found", latest: res.latest } : { kind: "none" });
    } catch {
      setState({ kind: "error" });
    }
  }

  return (
    <div className="kv">
      <span className="muted">Atualização</span>
      <span>
        {state.kind === "found" ? (
          <button type="button" className="btn-ghost" onClick={() => bridge()?.installUpdate()}>
            Atualizar para {state.latest}
          </button>
        ) : (
          <button type="button" className="btn-ghost" onClick={check}>
            Procurar atualização
          </button>
        )}
        {state.kind === "none" && <span className="faint small"> Você já está na versão mais recente.</span>}
        {state.kind === "error" && <span className="tone-warn small"> Não deu para procurar atualização agora.</span>}
      </span>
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
                  {ANDROID && <UpdateRow />}
                </div>
              )}
            </section>
          )}
        </div>
      </section>
    </div>
  );
}
