import { motion } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ANDROID, deviceWord } from "../android";
import { BackgroundColors } from "../background/BackgroundColors";
import { MusicBackground } from "../background/MusicBackground";
import { FolderSetting } from "../components/FolderSetting";
import { AboutGroup } from "../components/AboutGroup";
import { CopyButton } from "../components/CopyButton";
import { Icon } from "../components/Icon";
import { glass, usePhone } from "../components/phone";
import { PageHead } from "../components/PageHead";
import { PlayerSettings } from "../components/PlayerSettings";
import { SettingGroup, SettingRow } from "../components/SettingGroup";
import { ThemeToggle } from "../components/ThemeToggle";
import { useScrollFade } from "../components/scrollFade";
import { readStoredTab, SETTINGS_TAB_KEY, tabIndexFor, tabKeyAction } from "../components/tabsLogic";
import { DESKTOP } from "../desktop";
import { quality } from "../format";
import type { Theme } from "../theme";
import type { Health, Settings as SettingsData } from "../types";
import { percent } from "../update";
import { checksUpdates, useNoticeSetting, useUpdate } from "../useUpdate";

function Row({ label, value, num = false }: { label: string; value: React.ReactNode; num?: boolean }) {
  return (
    <div className="kv">
      <span className="muted">{label}</span>
      <span className={num ? "num" : ""}>{value}</span>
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
  { id: "sistema", label: "Sistema" },
] as const;
type TabId = (typeof ALL_TABS)[number]["id"];
const TABS = ALL_TABS;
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
  onToggleTheme: (origin: HTMLElement | null) => void;
}

/** Liga e desliga a busca automática de versão nova (o botão "Procurar atualização" segue valendo). */
function NoticeSetting() {
  const id = useId();
  const [on, setOn] = useNoticeSetting();
  // pelo terminal não há botão de atualizar: o aviso traz a linha que atualiza (e o terminal também avisa)
  const how = ANDROID || DESKTOP ? "mostra um aviso com o botão de atualizar" : "avisa aqui e no terminal, com a linha que atualiza";
  return (
    <div className="setting-row">
      <label htmlFor={id} className="setting-text">
        <span>Avisar quando houver versão nova</span>
        <span className="small faint">Procura sozinho ao abrir e a cada 12 horas, e {how}.</span>
      </label>
      <input id={id} type="checkbox" role="switch" className="switch" checked={on} onChange={(e) => setOn(e.target.checked)} />
    </div>
  );
}

/**
 * App instalado (APK ou Windows): procura a versão nova e, havendo uma, oferece instalá-la. No
 * Android quem mostra o andamento é o próprio app; na janela do Windows ele aparece aqui. Pelo
 * terminal, mostra a linha que atualiza, para copiar. O estado vem de useUpdate, o mesmo do aviso
 * flutuante.
 */
function UpdateRow() {
  const { snap, check, install } = useUpdate();
  const state = snap.state;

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
  } else if (state.kind === "found" && state.command) {
    // pelo terminal (instalação de uma linha): a mesma linha atualiza por cima
    body = (
      <span className="small update-row-command">
        Versão {state.latest} disponível. Para atualizar, rode no terminal: <code>{state.command}</code>{" "}
        <CopyButton key={state.command} text={state.command} className="btn-ghost" />
        {state.url && (
          <>
            {" "}
            <a href={state.url} target="_blank" rel="noreferrer">
              Ver no GitHub
            </a>
          </>
        )}
      </span>
    );
  } else if (state.kind === "found") {
    // rodando pelo código (git, pip, Docker): a versão nova vem de lá, não do instalador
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

export function Settings({ health, settings, onSettingsChange, theme, onToggleTheme }: Props) {
  const phone = usePhone();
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
    <div className={phone ? "settings settings-phone" : "settings"}>
      <PageHead title="Ajustes">
        <div className="tabs-scroll" ref={row}>
          <div className={phone ? "tabs chips" : "tabs"} role="tablist" aria-label="Seções dos ajustes" ref={list} onKeyDown={onKey}>
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`${base}-tab-${t.id}`}
                type="button"
                role="tab"
                className={phone ? `chip-btn tab-chip${tab === t.id ? " on" : ""}` : "tab-btn"}
                aria-selected={tab === t.id}
                aria-controls={`${base}-panel-${t.id}`}
                tabIndex={tabIndexFor(t.id, tab)}
                onClick={() => pick(t.id)}
              >
                {!phone && tab === t.id && (
                  <motion.span layoutId="settings-tab-active" className="nav-active" transition={{ type: "spring", stiffness: 500, damping: 40 }} />
                )}
                <span className={phone ? "chip-text" : "tab-text"}>{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </PageHead>

      <section className={phone ? "list-card settings-card" : `list-card ${glass(phone, "soft")} settings-card`}>
        <div
          key={tab}
          ref={body}
          className="settings-body"
          role="tabpanel"
          id={`${base}-panel-${tab}`}
          aria-labelledby={`${base}-tab-${tab}`}
          tabIndex={0}
        >
          {tab === "geral" && phone && (
            <>
              <SettingGroup title="Aparência">
                <SettingRow icon={theme === "dark" ? "moon" : "sun"} label="Tema">
                  <ThemeToggle theme={theme} onToggle={onToggleTheme} />
                </SettingRow>
              </SettingGroup>
              {settings && (
                <>
                  <SettingGroup title="Músicas">
                    <div className="setting-pad">
                      <FolderSetting settings={settings} onChange={onSettingsChange} />
                    </div>
                  </SettingGroup>
                  <SettingGroup title="Download">
                    <SettingRow icon="headphones" label="Formato">
                      <span className="num">{quality(settings.bitrate)}</span>
                    </SettingRow>
                    {!ANDROID && (
                      <SettingRow icon="download" label="Downloads em paralelo">
                        <span className="num">{settings.workers}</span>
                      </SettingRow>
                    )}
                  </SettingGroup>
                  {!ANDROID && (
                    <p className="setting-foot faint small">
                      Formato e downloads em paralelo vêm do comando que iniciou o TrackPort (<code>--bitrate</code> e <code>-j</code>).
                    </p>
                  )}
                </>
              )}
            </>
          )}
          {tab === "geral" && !phone && (
            <section className="settings-section">
              <h2>Geral</h2>
              <div className="kv theme-row">
                <span className="muted">Tema</span>
                <ThemeToggle theme={theme} onToggle={onToggleTheme} />
              </div>
              {settings && (
                <>
                  <FolderSetting settings={settings} onChange={onSettingsChange} />
                  <div className="kv-list">
                    <Row label="Formato" value={quality(settings.bitrate)} num />
                    {/* no celular não há como mudar: só o formato fica, que diz como as músicas saem */}
                    {!ANDROID && <Row label="Downloads em paralelo" value={settings.workers} num />}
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
          {tab === "sistema" && phone && (
            <>
              {health && (
                <>
                  <SettingGroup title="Sistema">
                    {!ANDROID && (
                      <>
                        <SettingRow icon="check" label="ffmpeg">
                          <Ok ok={health.dependencies.ffmpeg} yes="instalado" no="não encontrado" />
                        </SettingRow>
                        <SettingRow icon="alert" label="Runtime JS">
                          <Ok ok={!!health.dependencies.js_runtime} yes={health.dependencies.js_runtime ?? ""} no="instale Deno ou Node.js 20+" />
                        </SettingRow>
                        <SettingRow icon="link" label="Endereço">
                          <span className="num">{location.host}</span>
                        </SettingRow>
                      </>
                    )}
                    <SettingRow icon="headphones" label="Acesso">
                      {health.local ? `neste ${deviceWord()}` : "pela rede"}
                    </SettingRow>
                  </SettingGroup>
                  <AboutGroup version={health.version}>{checksUpdates(health.local) && <UpdateRow />}</AboutGroup>
                </>
              )}
              {checksUpdates(health?.local ?? false) && (
                <SettingGroup title="Avisos">
                  <NoticeSetting />
                </SettingGroup>
              )}
            </>
          )}
          {tab === "sistema" && !phone && (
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
                  {!ANDROID && <Row label="Endereço" value={location.host} num />}
                  <Row label="Acesso" value={health.local ? `neste ${deviceWord()}` : "pela rede"} />
                  <Row label="Versão" value={health.version} num />
                  {/* o app instalado (APK ou Windows), ou pelo terminal neste computador */}
                  {checksUpdates(health.local) && <UpdateRow />}
                </div>
              )}
              {checksUpdates(health?.local ?? false) && <NoticeSetting />}
            </section>
          )}
        </div>
      </section>
    </div>
  );
}
