import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ANDROID, deviceWord } from "../android";
import { api } from "../api";
import { BackgroundColors } from "../background/BackgroundColors";
import { MusicBackground } from "../background/MusicBackground";
import { FolderSetting } from "../components/FolderSetting";
import { ActiveMark } from "../components/ActiveMark";
import { AboutGroup } from "../components/AboutGroup";
import { CopyButton } from "../components/CopyButton";
import { Icon } from "../components/Icon";
import { usePhone } from "../components/phone";
import { PageHead } from "../components/PageHead";
import { PlayerSettings } from "../components/PlayerSettings";
import { SettingGroup, SettingRow } from "../components/SettingGroup";
import { ThemeToggle } from "../components/ThemeToggle";
import { useScrollFade } from "../components/scrollFade";
import { useSwapFade } from "../components/swapFade";
import { readStoredTab, SETTINGS_TAB_KEY, tabIndexFor, tabKeyAction } from "../components/tabsLogic";
import { DESKTOP } from "../desktop";
import { useEconomy } from "../economy";
import { quality } from "../format";
import type { Theme } from "../theme";
import type { Health, Settings as SettingsData } from "../types";
import { percent } from "../update";
import { checksUpdates, useNoticeSetting, useUpdate } from "../useUpdate";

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

const THEMES = [
  { id: "light", label: "Claro" },
  { id: "dark", label: "Escuro" },
] as const;

/** Tema no desktop: as duas opções lado a lado. Só troca quando se escolhe a outra, e a troca nasce do botão. */
export function ThemeChoice({ theme, onToggle }: { theme: Theme; onToggle: (origin: HTMLElement | null) => void }) {
  return (
    <span className="theme-seg" role="group" aria-label="Tema">
      {THEMES.map((t) => (
        <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={(e) => theme !== t.id && onToggle(e.currentTarget)}>
          <ActiveMark on={theme === t.id} layoutId="theme-active" className="seg-active" radius={9} />
          <span>{t.label}</span>
        </button>
      ))}
    </span>
  );
}

/** Abre a pasta das músicas no gerenciador de arquivos deste computador (o mesmo pedido da Biblioteca). */
function OpenFolder() {
  const [error, setError] = useState("");
  const open = () => {
    setError("");
    api.openLibrary().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <span className="setting-val">
      <button type="button" className="btn-ghost setting-link" aria-label="Abrir a pasta das músicas" onClick={open}>
        Abrir
      </button>
      {error && (
        <span className="tone-danger small" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

/** Desktop: os grupos em duas colunas (uma só quando a área é estreita, ver desk.css). */
function Columns({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="setting-cols">
      <div className="setting-col">{left}</div>
      <div className="setting-col">{right}</div>
    </div>
  );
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
        <span className="small faint">Procura sozinho ao abrir, a cada hora e quando você volta para o app, e {how}.</span>
      </label>
      <input id={id} type="checkbox" role="switch" className="switch" checked={on} onChange={(e) => setOn(e.target.checked)} />
    </div>
  );
}

/** Modo economia (economy.ts): fundo parado, a capa no lugar do CD e o vidro sem desfoque. Muda na hora. */
function EconomySetting() {
  const id = useId();
  const [on, setOn] = useEconomy();
  return (
    <SettingRow icon="leaf" label="Modo economia" hint="Fundo parado, capa no lugar do CD e vidro simples. Gasta menos bateria." labelFor={id}>
      <input id={id} type="checkbox" role="switch" className="switch" checked={on} onChange={(e) => setOn(e.target.checked)} />
    </SettingRow>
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

  // a linha do terminal é comprida: a linha vai embaixo do rótulo (classe, não :has no CSS: veja desk.css)
  const stack = state.kind === "found" && !state.install && !!state.command;
  return (
    <div className={stack ? "kv kv-stack" : "kv"}>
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
  const card = useRef<HTMLElement>(null);
  useSwapFade(card, tab);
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

  // os grupos são os mesmos no celular (um embaixo do outro) e no desktop (em duas colunas)
  const appearance = (
    <SettingGroup title="Aparência">
      <SettingRow icon={theme === "dark" ? "moon" : "sun"} label="Tema">
        {phone ? <ThemeToggle theme={theme} onToggle={onToggleTheme} /> : <ThemeChoice theme={theme} onToggle={onToggleTheme} />}
      </SettingRow>
      <EconomySetting />
    </SettingGroup>
  );
  const music = settings && (
    <SettingGroup title="Músicas">
      {phone ? (
        <div className="setting-pad">
          <FolderSetting settings={settings} onChange={onSettingsChange} />
        </div>
      ) : (
        // no desktop, a linha com o ícone como as outras; o caminho (ou o formulário) fica onde vai o nome
        <div className="setting-row-ph setting-folder">
          <span className="setting-ico" aria-hidden="true">
            <Icon name="folder" size={18} />
          </span>
          <div className="setting-name">
            <FolderSetting settings={settings} onChange={onSettingsChange} />
          </div>
          {/* pasta editável: o formulário já enche a linha, e a Biblioteca tem o "Abrir pasta" */}
          {!settings.output_editable && health?.local && !ANDROID && <OpenFolder />}
        </div>
      )}
    </SettingGroup>
  );
  const download = settings && (
    <>
      <SettingGroup title="Download">
        <SettingRow icon="headphones" label="Formato">
          <span className="num">{quality(settings.bitrate)}</span>
        </SettingRow>
        {/* no celular não há como mudar: só o formato fica, que diz como as músicas saem */}
        {!ANDROID && (
          <SettingRow icon="download" label={phone ? "Downloads em paralelo" : "Em paralelo"}>
            <span className="num">{settings.workers}</span>
          </SettingRow>
        )}
      </SettingGroup>
      {/* no celular não há linha de comando */}
      {!ANDROID && (
        <p className="setting-foot faint small">
          Formato e downloads em paralelo vêm do comando que iniciou o TrackPort (<code>--bitrate</code> e <code>-j</code>).
        </p>
      )}
    </>
  );
  // no celular, ffmpeg e o runtime JS vêm dentro do app: nada a conferir
  const system = health && (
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
  );
  // o app instalado (APK ou Windows), ou pelo terminal neste computador, procura versão nova
  const about = health && <AboutGroup version={health.version}>{checksUpdates(health.local) && <UpdateRow />}</AboutGroup>;
  const notices = checksUpdates(health?.local ?? false) && (
    <SettingGroup title="Avisos">
      <NoticeSetting />
    </SettingGroup>
  );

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
                <ActiveMark on={tab === t.id} layoutId="settings-tab-active" className={phone ? "chip-active" : "nav-active"} radius={999} />
                <span className={phone ? "chip-text" : "tab-text"}>{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </PageHead>

      <section ref={card} className="list-card settings-card">
        <div
          key={tab}
          ref={body}
          data-swap=""
          className="settings-body"
          role="tabpanel"
          id={`${base}-panel-${tab}`}
          aria-labelledby={`${base}-tab-${tab}`}
          tabIndex={0}
        >
          {tab === "geral" &&
            (phone ? (
              <>
                {appearance}
                {settings && (
                  <>
                    {music}
                    {download}
                  </>
                )}
              </>
            ) : (
              <Columns
                left={
                  <>
                    {appearance}
                    {music}
                  </>
                }
                right={
                  <>
                    {download}
                    {about}
                  </>
                }
              />
            ))}
          {tab === "cores" && (
            <>
              <MusicBackground />
              <BackgroundColors theme={theme} />
            </>
          )}
          {tab === "player" && <PlayerSettings local={health?.local ?? true} />}
          {tab === "sistema" &&
            (phone ? (
              <>
                {health && (
                  <>
                    {system}
                    {about}
                  </>
                )}
                {notices}
              </>
            ) : (
              // no desktop o "Sobre" (versão e atualização) mora em Geral
              <Columns left={system} right={notices} />
            ))}
        </div>
      </section>
    </div>
  );
}
