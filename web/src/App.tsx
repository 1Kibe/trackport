import { backStack } from "./components/backStack";
import { AnimatePresence, MotionConfig, motion, useIsPresent } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { api } from "./api";
import { musicBackground } from "./background/music";
import { ScrollContext, TOP_BAR_QUERY, TopSlotContext, collapsedFor } from "./components/collapseTitle";
import { ControlBar } from "./components/ControlBar";
import { CommandPalette } from "./components/CommandPalette";
import { NARROW_QUERY, shownSideMode } from "./components/deskMode";
import { downloadProgress, showControlRow } from "./components/dockLogic";
import { DockContext } from "./components/Dock";
import { DropLink } from "./components/DropLink";
import { MobileDock } from "./components/MobileDock";
import { PlayerBar } from "./components/PlayerBar";
import { PHONE_QUERY, PhoneContext } from "./components/phone";
import { Icon } from "./components/Icon";
import { useScrollFade } from "./components/scrollFade";
import { ViewScrollbar } from "./components/ViewScrollbar";
import { UpdateToast } from "./components/UpdateToast";
import { SideReveal, Sidebar, type View } from "./components/Sidebar";
import { useSideMode } from "./components/useSideMode";
import { sendLink } from "./dropLink";
import { LibraryProvider } from "./library";
import { EASE_IN, EASE_OUT, reducedMotion } from "./motion/tokens";
import { PreviewProvider, emitPreview } from "./preview/context";
import { emitRefresh } from "./refresh/useRefresh";
import { useReview } from "./review/context";
import { ReviewProvider, useReviewData } from "./review/store";
import { PlayerProvider } from "./player";
import { SilkBackground } from "./silk/SilkBackground";
import { sortedJobs, useJobs } from "./store";
import { useTheme } from "./theme";
import { useMedia } from "./useMedia";
import { bridge } from "./android";
import { syncWindowTheme } from "./desktop";
import { ACTIVE_JOB, type Health, type Job, type Settings as SettingsData } from "./types";
import { TopNotice } from "./components/NoticePill";
import { UndoNotice } from "./components/UndoNotice";
import { Downloads } from "./views/Downloads";
import { Home } from "./views/Home";
import { Library } from "./views/Library";
import { Settings } from "./views/Settings";

const VIEWS: View[] = ["inicio", "downloads", "biblioteca", "config"];

function viewFromHash(): View {
  const v = location.hash.replace(/^#\/?/, "") as View;
  return VIEWS.includes(v) ? v : "inicio";
}

/**
 * Aviso de conexão: cresce de altura zero (o espaço até a tela de baixo vem junto), em vez de empurrar
 * o conteúdo de uma vez. Com movimento reduzido, só o fade.
 */
function bannerMotion() {
  if (reducedMotion()) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: 0.15 } },
      exit: { opacity: 0, transition: { duration: 0.12 } },
    };
  }
  return {
    initial: { opacity: 0, height: 0 },
    animate: { opacity: 1, height: "auto", transition: { duration: 0.2, ease: EASE_OUT } },
    exit: { opacity: 0, height: 0, transition: { duration: 0.14, ease: EASE_IN } },
  };
}

/**
 * A área de uma tela: esmaece o conteúdo na borda em que ainda há o que rolar (só vale onde ela rola) e
 * diz às telas se o título grande já encolheu (`ScrollContext`). Cada tela tem a sua (a chave é a tela).
 */
function ViewFrame(props: ComponentProps<typeof motion.div>) {
  const ref = useRef<HTMLDivElement>(null);
  // a barra fina só existe com o celular em pé; ao girar, o `collapsed` é recalculado com a rolagem atual
  const topBar = useMedia(TOP_BAR_QUERY);
  const [collapsed, setCollapsed] = useState(() => collapsedFor(0, topBar));
  useScrollFade(ref);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // só grava o estado quando o título muda de lado, não a cada pixel rolado
    const update = () => setCollapsed(collapsedFor(el.scrollTop, topBar));
    update();
    el.addEventListener("scroll", update, { passive: true });
    return () => el.removeEventListener("scroll", update);
  }, [topBar]);
  const toTop = useCallback(() => ref.current?.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }), []);
  const present = useIsPresent();
  const scroll = useMemo(() => ({ collapsed, toTop, present }), [collapsed, toTop, present]);
  // a barra própria só no layout do computador e com mouse: no celular (ou na janela estreita, que usa o
  // layout dele) vale a do sistema, que aparece ao rolar
  const mouse = useMedia("(hover: hover) and (pointer: fine)");
  const narrowLayout = useMedia(PHONE_QUERY);
  return (
    <ScrollContext.Provider value={scroll}>
      <motion.div ref={ref} data-collapsed={collapsed ? "" : undefined} {...props} />
      {mouse && !narrowLayout && present && <ViewScrollbar target={ref} />}
    </ScrollContext.Provider>
  );
}

/** A barra de baixo do celular, com a contagem de pendências (que mora no ReviewProvider). */
function PhoneDock(props: Omit<ComponentProps<typeof MobileDock>, "waiting">) {
  const { total } = useReview();
  return <MobileDock {...props} waiting={total} />;
}

export function App() {
  // com o fundo conforme a música ligado, a seda fica a do escuro e só o vidro dos painéis segue o tema
  const music = useSyncExternalStore(musicBackground.subscribe, musicBackground.get);
  const { theme, toggle } = useTheme();
  useEffect(() => {
    document.documentElement.toggleAttribute("data-music-bg", music.mode !== "off");
  }, [music.mode]);
  useEffect(() => syncWindowTheme(theme), [theme]);
  useEffect(() => bridge()?.theme(theme), [theme]);
  const review = useReviewData();
  const { jobs, connection } = useJobs({ onReview: review.setList, onReviewProgress: review.progress, onPreview: emitPreview, onRefresh: emitRefresh, onOpen: () => { void review.reload(); emitRefresh(null); } });
  const side = useSideMode();
  const phone = useMedia(PHONE_QUERY);
  const narrow = useMedia(NARROW_QUERY) && !phone;
  // na janela estreita o menu fica só com ícones, sem mudar a escolha guardada
  const menu = shownSideMode(side.mode, narrow);
  // a pilha do voltar nasce com o app: pula entrada de camada que sobrou de antes de recarregar
  useEffect(() => {
    if (phone) backStack();
  }, [phone]);
  const [view, setView] = useState<View>(viewFromHash);
  const [selected, setSelected] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  // o espaço do player no fim da coluna principal (ver components/Dock.tsx)
  const [dock, setDock] = useState<HTMLElement | null>(null);
  // o encaixe fixo no topo do celular, onde entra a barra fina (ver components/TopBar.tsx)
  const [topSlot, setTopSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (connection !== "open") return;
    api.health().then(setHealth).catch(() => setHealth(null));
    api.settings().then(setSettings).catch(() => setSettings(null));
  }, [connection]);

  const navigate = useCallback((v: View) => {
    location.hash = `/${v}`;
    setView(v);
  }, []);
  // link solto na janela: abre o Início, e o campo de lá pega o texto
  const startLink = useCallback((text: string) => {
    navigate("inicio");
    sendLink(text);
  }, [navigate]);

  const list = useMemo(() => sortedJobs(jobs), [jobs]);
  const current: Job | null = (selected && jobs[selected]) || list[0] || null;
  const activeCount = list.filter((j) => ACTIVE_JOB.includes(j.status)).length;
  const download = useMemo(() => downloadProgress(list), [list]);
  const finishedCount = list.filter((j) => !ACTIVE_JOB.includes(j.status)).length; // a biblioteca relê quando muda
  const hasJob = !!current && ACTIVE_JOB.includes(current.status);
  // no celular, o controle do download toma o lugar do player na aba Downloads (a PlayerBar não precisa do
  // `playing` aqui). No desktop não há essa barra, e o player fica onde está
  const showControls = phone && showControlRow(view, hasJob);

  const onCreated = (job: Job) => {
    setSelected(job.id);
    navigate("downloads");
  };

  return (
    <MotionConfig reducedMotion="user">
      <PhoneContext.Provider value={phone}>
      <PlayerProvider>
      <DockContext.Provider value={dock}>
      <TopSlotContext.Provider value={topSlot}>
      <LibraryProvider finished={finishedCount}>
      <PreviewProvider local={health?.local ?? false}>
      <ReviewProvider data={review} local={health?.local ?? false}>
      <SilkBackground theme={theme} />
      <div className="scrim" aria-hidden="true" />
      <div className="shell" data-menu={menu} data-last={narrow ? "compact" : side.last}>
        {!phone && (
          <>
            <Sidebar
              mode={menu}
              narrow={narrow}
              onToggleCompact={side.onToggleCompact}
              onHide={side.onHide}
              toggleRef={side.toggleRef}
              view={view}
              onNavigate={navigate}
              activeCount={activeCount}
              download={download}
              health={health}
              theme={theme}
              onToggleTheme={toggle}
            />
            <SideReveal onShow={side.onShow} revealRef={side.revealRef} />
          </>
        )}
        <main className={phone ? "main" : "main glass pane"} id="conteudo">
          <div className="topbar">
            <AnimatePresence>
              {connection === "lost" && (
                <motion.div key="lost" className="banner-wrap" {...bannerMotion()}>
                  <div className="banner glass" role="alert">
                    <Icon name="wifiOff" size={18} />
                    <span>
                      Sem conexão com o TrackPort. Ele ainda está aberto? Abra de novo pelo ícone ou com <code>trackport</code> no terminal.
                    </span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* presenceAffectsLayout: sem ele, cada render daqui redesenharia todos os componentes
              animados da tela (as linhas da lista de 2000 faixas, a cada evento do download) */}
          <AnimatePresence mode="wait" initial={false} presenceAffectsLayout={false}>
            <ViewFrame
              key={view}
              className="view"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE_OUT } }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.12, ease: EASE_IN } }}
            >
              {view === "inicio" && (
                <Home
                  jobs={list}
                  onCreated={onCreated}
                  onOpen={(job) => {
                    setSelected(job.id);
                    navigate("downloads");
                  }}
                  onLibrary={() => navigate("biblioteca")}
                />
              )}
              {view === "downloads" && (
                <Downloads
                  job={current}
                  jobs={list}
                  health={health}
                  settings={settings}
                  onCreated={onCreated}
                  onSelect={setSelected}
                />
              )}
              {view === "biblioteca" && <Library local={health?.local ?? true} trash={health?.trash ?? false} onCreated={onCreated} onDownloads={() => navigate("downloads")} />}
              {view === "config" && <Settings health={health} settings={settings} onSettingsChange={setSettings} theme={theme} onToggleTheme={toggle} />}
            </ViewFrame>
          </AnimatePresence>
          {!phone && <div className="dock" ref={setDock} />}
        </main>
      </div>
      <ControlBar job={showControls ? current : null} />
      <PlayerBar hideBar={showControls} narrow={narrow} />
      {phone && <div className="top-slot" ref={setTopSlot} />}
      {phone && <PhoneDock view={view} onNavigate={navigate} activeCount={activeCount} setDock={setDock} />}
      <UpdateToast downloads={activeCount} local={health?.local ?? false} />
      {!phone && <DropLink onLink={startLink} />}
      {!phone && <CommandPalette view={view} local={health?.local ?? false} theme={theme} onNavigate={navigate} onToggleTheme={toggle} onPaste={startLink} />}
      {phone && <TopNotice />}
      <UndoNotice />
      </ReviewProvider>
      </PreviewProvider>
      </LibraryProvider>
      </TopSlotContext.Provider>
      </DockContext.Provider>
      </PlayerProvider>
      </PhoneContext.Provider>
    </MotionConfig>
  );
}
