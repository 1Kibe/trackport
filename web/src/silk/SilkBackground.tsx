import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Cover, coverLightVeil, coverVeil, forgetCovers, silkLightVeil, lerpPalette, loadCover, toShaderPalette } from "../background/cover";
import { musicBackground, pickBackdrop } from "../background/music";
import { background, type ShaderPalette } from "../background/store";
import { useLibrary } from "../library";
import { canTransfer, drawClient } from "../draw/client";
import { useEconomy } from "../economy";
import { coverUrl, usePlayer } from "../player";
import { chooseRender, type RenderMode } from "../renderBackend";
import { afterFirstPaint, isRevealed, reveal } from "../reveal";
import type { Theme } from "../theme";
import { whenVisible } from "../whenVisible";
import { createBackdrop, type Look, veilAt } from "./backdrop";
import { glassScale } from "./field";
import { createFluid } from "./fluid";
import { createHandover, due, MAX_STEP_MS, movesPanes, nextFrameIn, noteVsync, onlyVarsChanged, type PacedScene, pacedTime, silkFps, silkTime, syncEq, WAKE_MS } from "./pace";
import { createRemoteRenderer, type RemoteRenderer } from "./remote";
import { collectPanes, createScene, type Renderer, resetPaneCache } from "./scene";
import { createWebGLRenderer } from "./webgl";

const OPENING_MS = 4000; // até aqui, depois de abrir o app, a primeira capa entra sem troca suave
const LIGHT_EASE_MS = 260; // troca de tema: a seda acompanha a revelação em círculo
// o celular tira a GPU da página (por exemplo, com o app no fundo): o canvas da seda fica vazio e o
// fundo aparece cinza. Ele é trocado por um novo; perder de novo antes de LOST_QUICK_MS conta como
// perda seguida, e com LOST_GIVE_UP seguidas o fundo fica no CSS
const LOST_QUICK_MS = 15_000;
const LOST_GIVE_UP = 3;

type Mode = RenderMode;

/** A base cinza da capa na seda (a mesma do mockup): a luz e a sombra da seda iluminam a capa sem tingi-la. */
const GREY = toShaderPalette([
  [0.02, 0.02, 0.02],
  [0.1, 0.1, 0.11],
  [0.3, 0.3, 0.32],
  [0.66, 0.66, 0.68],
]);

/** `?render=webgpu`, `?render=webgl` ou `?render=css` força um modo; sem isso, a escolha é a de renderBackend.ts (a mesma do CD). */
function initialMode(): Mode {
  return chooseRender();
}

/**
 * Seda em movimento lento atrás da interface, com o vidro líquido dos painéis (`.pane`)
 * desenhado no mesmo shader. Tenta vgpu (WebGPU), cai para WebGL e, sem nenhum dos dois,
 * ficam o degradê e o vidro do CSS (também o caminho do modo economia). Com a pessoa parada, a seda anda com menos quadros (no
 * mesmo ritmo); com a janela sem foco ou movimento reduzido, ela fica parada e só redesenha
 * quando um painel se move ou o tema muda (ver `pace.ts`).
 * Cada modo usa um canvas próprio: um canvas que pegou contexto WebGPU não aceita WebGL.
 * Em WebGL (o celular), há um segundo canvas por cima, desenhado no worker de desenho junto com o CD
 * (draw/host.ts): com o Tocando agora aberto (o CD no worker) e os painéis parados, a cena vai para ele e a
 * página para de entregar quadros. No primeiro quadro em que um painel se mexe, a seda volta para o canvas
 * da página, então o vidro nunca anda atrás dos painéis. Medido no celular: cada quadro entregue custa
 * parecido, venha da página ou do worker; o worker só compensa quando a página deixa de entregar quadros.
 */
export function SilkBackground({ theme }: { theme: Theme }) {
  const [gpuMode, setMode] = useState<Mode>(initialMode);
  // modo economia (Ajustes > Geral): o mesmo caminho de quando não há GPU, com a seda parada nas cores do tema
  const [saving] = useEconomy();
  const mode: Mode = saving ? "css" : gpuMode;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // o canvas do worker: só em WebGL e com OffscreenCanvas (nasce uma vez; transferido, não serve de novo)
  const [twin] = useState(canTransfer);
  const twinRef = useRef<HTMLCanvasElement>(null);
  const lightTarget = useRef(theme === "light" ? 1 : 0);
  // muda quando o canvas da seda perde o contexto da GPU: nasce outro canvas (um contexto perdido não volta sozinho)
  const [round, setRound] = useState(0);
  const quickLosses = useRef(0);
  // acorda o laço de quadros, que dorme quando nada muda (o tema e a capa mudam por aqui)
  const wakeRef = useRef(() => {});
  // a seda reage à música: com o grave mais forte, ela corre mais rápido (Configurações > Player)
  const player = usePlayer();
  const pulse = useRef({ on: false, analyser: player.analyser });
  pulse.current = { on: player.settings.reactive && player.playing, analyser: player.analyser };

  useEffect(() => {
    lightTarget.current = theme === "light" ? 1 : 0;
    wakeRef.current();
  }, [theme]);

  // Fundo conforme a música: qual música aparece (a que está aberta, ou a última guardada) e a capa
  // dela, preparada uma vez. O laço de quadros lê `desired` e faz a troca suave.
  const music = useSyncExternalStore(musicBackground.subscribe, musicBackground.get);
  // a seda: com o fundo conforme a música ligado, igual em qualquer tema (o vidro segue o tema acima)
  const silkLightTarget = useRef(theme === "light" && music.mode === "off" ? 1 : 0);
  useEffect(() => {
    silkLightTarget.current = theme === "light" && music.mode === "off" ? 1 : 0;
    wakeRef.current();
  }, [theme, music.mode]);
  const library = useLibrary();
  const current = player.current;
  const wanted = pickBackdrop(music.mode, current, musicBackground.last(), library.data ? library.byId : null);
  const wantedId = wanted?.id ?? null;
  const desired = useRef<{ cover: Cover | null; version: number }>({ cover: null, version: 0 });
  useEffect(() => {
    if (music.mode !== "off" && current) musicBackground.remember(current.id);
  }, [music.mode, current]);
  useEffect(() => {
    let alive = true;
    const push = (cover: Cover | null) => {
      if (!alive) return;
      desired.current = { cover, version: desired.current.version + 1 };
      wakeRef.current();
    };
    if (!wantedId) push(null);
    // capa que não carrega: a seda padrão, sem erro na tela; resposta de música que já passou é descartada (`alive`)
    else loadCover(coverUrl(wantedId)).then(push, () => push(null));
    return () => {
      alive = false;
    };
  }, [wantedId, round]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (mode === "css") return reveal(); // sem WebGPU nem WebGL: não há o que esperar
    if (!canvas) return;
    const root = document.documentElement;
    const scene = createScene();
    scene.light = lightTarget.current;
    scene.silkLight = silkLightTarget.current;
    let renderer: Renderer | null = null;
    // o desenho no worker (canvas `twin`) e para onde vai a cena: página, indo para o worker (esperando o
    // primeiro quadro de lá) ou worker
    const twinCanvas = mode === "webgl" ? twinRef.current : null;
    let remote: RemoteRenderer | null = null;
    let route: "page" | "going" | "worker" = "page";
    const covers: (HTMLCanvasElement | null)[] = []; // as duas últimas capas, para o worker chegar igual
    let size: [number, number] | null = null;
    const showTwin = (on: boolean) => {
      if (!twinCanvas) return;
      if (on) twinCanvas.dataset.on = "";
      else delete twinCanvas.dataset.on;
    };
    // a troca para o canvas do worker e o último compasso mandado para ele
    const handover = createHandover();
    let sent: PacedScene | null = null;
    /** A cena volta para o canvas da página (este quadro já é desenhado nele). */
    const toPage = () => {
      // o worker andou a seda desde a última cena que recebeu: a página segue de onde ele chegou, sem voltar
      if (sent) {
        clock = Math.max(clock, pacedTime(sent, performance.now()));
        scene.time = silkTime({ tick: true, still: motion.matches, clock, time: scene.time });
        sent = null;
      }
      route = "page";
      handover.cancel();
      showTwin(false);
      remote?.hold();
    };
    // o canvas do worker recebe a cena que a página mostra e só aparece depois que os quadros dele
    // chegaram à tela (sem isso, aparecia vazio ou com a cena da vez anterior). Se a página desenhou
    // outra enquanto isso, manda a nova e espera de novo
    const handOver = (target: RemoteRenderer) => {
      target.draw(scene);
      void target.flush?.().then(() => {
        const ready = handover.landed();
        if (route !== "going" || remote !== target) return;
        if (!ready) {
          if (handover.drew()) handOver(target);
          return;
        }
        route = "worker";
        showTwin(true);
      });
    };
    const dropRemote = () => {
      if (route !== "page") {
        toPage();
        dirty = true; // a da página estava parada: redesenha já
        wake(0);
      }
      remote?.dispose();
      remote = null;
    };
    let raf = 0;
    let timer = 0; // o próximo compasso da seda, com o laço dormindo
    let glassTimer = 0;
    let stopped = false;
    let cancelTwin = () => {}; // o worker que ainda espera a primeira pintura para ligar
    let dirty = true;
    let last = -Infinity;
    let prev = performance.now();
    const start = prev - 45_000; // começa num ponto já "dobrado" da seda
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const touch = window.matchMedia("(hover: none) and (pointer: coarse)");
    const scale = glassScale(touch.matches); // resolução do vidro: 0,6 no toque, 1 no computador
    let focused = document.hasFocus();
    let lastInput = prev;
    let awakeUntil = prev + WAKE_MS; // até aqui, o laço confere os painéis em todo quadro da tela
    // o ícone da música tocando anda no compasso da seda enquanto ela anima (ver `syncEq`)
    let eqSynced = false;
    let eqLive = false;
    const fluid = createFluid();
    // fundo conforme a música: a troca suave entre capas; `applied` é a versão de `desired` já enviada
    const backdrop = createBackdrop();
    let applied = -1;
    let lastMode: "palette" | "cover" = "cover"; // o modo que valia por último: a capa que sai ainda o usa
    let lastPrefs = musicBackground.get();
    let coverFading = false;
    let lastVeil = 0;
    // a sombra das letras só existe com a camada de leitura ligada: tira a variável e o marcador juntos
    const clearVeil = () => {
      root.style.removeProperty("--music-veil");
      delete root.dataset.musicVeil;
    };
    let firstCover = true;
    const applyCover = (now: number, immediate: boolean) => {
      const { cover, version } = desired.current;
      applied = version;
      const look: Look = { cover };
      if (backdrop.go(look, now, immediate || motion.matches)) {
        const image = cover?.canvas ?? null;
        renderer?.setCover(image);
        remote?.setCover(image);
        covers.push(image);
        if (covers.length > 2) covers.shift();
      }
    };
    /** As cores, a quantidade de capa e a camada de leitura deste instante da troca. */
    const updateBackdrop = (now: number) => {
      const prefs = musicBackground.get();
      if (prefs !== lastPrefs) {
        lastPrefs = prefs;
        dirty = true;
      }
      if (prefs.mode !== "off") lastMode = prefs.mode;
      if (desired.current.version !== applied) {
        // a primeira capa que chega logo depois de abrir o app entra sem troca (não passa pelo padrão antes)
        const opening = firstCover && !!desired.current.cover && now < OPENING_MS;
        if (desired.current.cover) firstCover = false;
        applyCover(now, opening);
      }
      const s = backdrop.sample(now);
      coverFading = s.fading;
      const paletteOf = (l: Look): ShaderPalette =>
        !l.cover ? background.shader() : lastMode === "cover" ? GREY : l.cover.shader;
      const amountOf = (l: Look) => (l.cover && lastMode === "cover" ? prefs.intensity : 0);
      // o texto direto na seda lê o véu do escuro (a seda é a do escuro em qualquer tema); o vidro, o do tema
      const veilOf = (l: Look) => (l.cover ? coverVeil(l.cover, lastMode, prefs.intensity) : 0);
      // no claro, o leite que deixa o texto escuro ler sobre a seda do escuro; na troca de tema, a mistura dos dois
      const lightVeilOf = (l: Look) =>
        prefs.mode === "off" ? 0 : l.cover ? coverLightVeil(l.cover, lastMode) : silkLightVeil();
      const glassVeilOf = (l: Look) => {
        const dark = veilOf(l);
        return scene.light <= 0 ? dark : dark + (lightVeilOf(l) - dark) * scene.light;
      };
      const from = paletteOf(s.from);
      const to = paletteOf(s.to);
      const palette = s.t >= 1 || from === to ? to : lerpPalette(from, to, s.t);
      if (palette !== scene.palette) {
        scene.palette = palette;
        dirty = true;
      }
      const c = scene.cover;
      const veilFrom = veilOf(s.from);
      const veilTo = veilOf(s.to);
      const glassFrom = glassVeilOf(s.from);
      const glassTo = glassVeilOf(s.to);
      const next = {
        from: amountOf(s.from),
        to: amountOf(s.to),
        t: s.t,
        veil: s.t >= 1 ? glassTo : glassFrom + (glassTo - glassFrom) * s.t,
      };
      if (next.from !== c.from || next.to !== c.to || next.t !== c.t || next.veil !== c.veil) {
        scene.cover = next;
        dirty = true;
      }
      // o texto que fica direto no fundo (sem painel) lê o mesmo valor: só escreve quando ele muda, e na
      // troca de capa em poucos degraus (cada escrita redesenha as sombras de todas as letras)
      const text = s.fading ? veilAt(veilFrom, veilTo, s.t) : veilTo;
      if (text !== lastVeil) {
        lastVeil = text;
        if (text > 0) {
          root.style.setProperty("--music-veil", text.toFixed(3));
          root.dataset.musicVeil = "";
        } else clearVeil();
      }
    };
    let clock = (prev - start) / 1000; // tempo da seda: anda mais rápido com o grave da música
    let energy = 0;
    let bins: Uint8Array<ArrayBuffer> | null = null;
    const bass = () => {
      const a = pulse.current.on ? pulse.current.analyser() : null;
      if (!a) return 0;
      if (!bins || bins.length !== a.frequencyBinCount) bins = new Uint8Array(a.frequencyBinCount);
      a.getByteFrequencyData(bins);
      let sum = 0;
      for (let i = 1; i < 7; i++) sum += bins[i];
      return sum / (6 * 255);
    };

    const fit = () => {
      scene.width = Math.max(1, canvas.clientWidth);
      scene.height = Math.max(1, canvas.clientHeight);
      if (mode === "webgl") {
        size = [Math.max(1, Math.round(scene.width * scale)), Math.max(1, Math.round(scene.height * scale))];
        renderer?.resize(size[0], size[1]);
        remote?.resize(size[0], size[1]);
      }
      dirty = true;
      wake();
    };
    const onResize = () => {
      resetPaneCache();
      dirty = true;
      wake();
    };
    /**
     * Algo pode mover os painéis (toque, rolagem, animação, mudança na página): o laço volta a
     * conferir em todo quadro da tela por `ms`. Com 0, confere só o próximo quadro; se algo se mexeu,
     * ele continua sozinho enquanto mudar.
     */
    function wake(ms = WAKE_MS) {
      awakeUntil = Math.max(awakeUntil, performance.now() + ms);
      if (stopped || !renderer || document.hidden || raf) return;
      clearTimeout(timer);
      timer = 0;
      raf = requestAnimationFrame(onRaf);
    }
    const onTimer = () => {
      timer = 0;
      if (stopped || document.hidden || raf) return;
      // seda no worker: ele marca o compasso (no quadro do CD), e a página só manda a cena, sem pedir
      // quadro da tela
      if (route === "worker") frame(performance.now());
      else raf = requestAnimationFrame(onRaf);
    };
    /** O próximo quadro: no próximo da tela se algo muda, no compasso da seda, ou quando acordarem. */
    const schedule = (now: number, fps: number, changing: boolean) => {
      const busy = changing || now < awakeUntil || document.getAnimations().some(movesPanes);
      // a espera conta da hora de agora, não da hora do quadro: o quadro já gastou parte dela
      // seda no worker e nada mudando: só o timer, perto do compasso (quem acerta o quadro da tela é o
      // worker). O setTimeout corta a espera para ms inteiros e dispararia antes: arredonda para cima
      const relaxed = route === "worker" && !busy;
      const wait = nextFrameIn({ busy, now: performance.now(), last, fps, early: relaxed ? 0 : undefined, vsync });
      clearTimeout(timer);
      timer = 0;
      if (wait === null) return;
      if (relaxed) timer = window.setTimeout(onTimer, Math.ceil(wait) + 1);
      else if (wait === 0) raf = requestAnimationFrame(onRaf);
      else timer = window.setTimeout(onTimer, wait);
    };
    const onChange = () => wake(0);
    // mudança no DOM pode mover painel; a barra de progresso trocando só variáveis CSS, não
    const mutations = new MutationObserver((records) => {
      const moves = (r: MutationRecord) =>
        r.attributeName !== "style" || !onlyVarsChanged(r.oldValue, (r.target as Element).getAttribute("style"));
      if (records.some(moves)) onChange();
    });

    // Página escondida (outra aba, janela minimizada, app do celular em segundo plano ou tela
    // apagada): o laço de quadros para de vez, sem depender de o navegador pausá-lo. A música
    // continua; o fundo volta a desenhar quando a página aparece.
    const onVisibility = () => {
      if (stopped || !renderer) return;
      cancelAnimationFrame(raf);
      raf = 0;
      clearTimeout(timer);
      timer = 0;
      if (!document.hidden) {
        dirty = true;
        awakeUntil = performance.now() + WAKE_MS;
        // o tempo escondido não conta: a seda e o vidro seguem de onde estavam, sem salto
        prev = performance.now();
        raf = requestAnimationFrame(onRaf);
      }
    };

    // mouse, toque, rolagem ou tecla: a seda volta aos quadros de quem está mexendo
    const onInput = () => {
      lastInput = performance.now();
      wake();
    };
    // Sem foco (outra janela por cima, a cortina de notificações do celular), a seda para no
    // quadro atual; o vidro continua acompanhando a rolagem.
    const onFocus = () => {
      focused = true;
      lastInput = performance.now();
      wake();
    };
    const onBlur = () => {
      focused = false;
      wake();
    };
    const INPUTS = ["pointermove", "pointerdown", "wheel", "keydown", "touchstart", "scroll"] as const;
    const listen = { passive: true, capture: true } as const;
    // transição ou animação começando: o laço confere os painéis enquanto ela pode movê-los
    const STARTS = ["transitionrun", "animationstart"] as const;
    const onStart = () => wake();

    // GPU perdida: o canvas fica vazio (sem erro ao desenhar). Um canvas novo pega outro contexto
    const madeAt = performance.now();
    let stopWaiting = () => {};
    const onLost = () => {
      if (stopped) return;
      quickLosses.current = performance.now() - madeAt < LOST_QUICK_MS ? quickLosses.current + 1 : 1;
      if (quickLosses.current >= LOST_GIVE_UP) return fail();
      stopped = true;
      // com o app no fundo, o Android tiraria a GPU do canvas novo também: ele nasce quando a tela volta
      stopWaiting = whenVisible(() => {
        // a capa pronta pode ter se apagado junto com a GPU (o fundo voltava cinza): ela é preparada de novo
        forgetCovers();
        desired.current = { cover: null, version: desired.current.version + 1 };
        setRound((n) => n + 1);
      });
    };

    const fail = () => {
      stopped = true;
      cancelTwin();
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      clearTimeout(glassTimer);
      delete root.dataset.glass;
      delete root.dataset.eq;
      dropRemote();
      renderer?.dispose();
      renderer = null;
      clearVeil();
      setMode(mode === "webgpu" ? "webgl" : "css");
    };

    // Lê os painéis a cada quadro da tela enquanto algo pode movê-los, para o vidro acompanhar
    // rolagem e animações; a seda em si avança no ritmo de `silkFps` (30, 20 no celular, 15 com a
    // pessoa parada, 0 sem foco). Entre um compasso e outro, com nada mudando, o laço dorme.
    // o intervalo entre os quadros da tela, para o laço acordar só no quadro do compasso (nextFrameIn)
    let vsync = 0;
    let rafAt = Number.NaN;
    const onRaf = (now: number) => {
      vsync = noteVsync(vsync, now - rafAt);
      rafAt = now;
      frame(now);
    };
    const frame = (now: number) => {
      raf = 0;
      if (stopped || document.hidden) return; // escondida: onVisibility religa o laço
      const dt = now - prev;
      const step = Math.min(dt, MAX_STEP_MS);
      prev = now;
      const moved = collectPanes(scene);
      // as cores mudaram em Configurações, ou a capa da música: redesenha na hora, mesmo com a seda parada
      updateBackdrop(now);
      const ease = 1 - Math.exp(-step / LIGHT_EASE_MS);
      const target = lightTarget.current;
      const silkTarget = silkLightTarget.current;
      const fading = Math.abs(target - scene.light) > 0.001 || Math.abs(silkTarget - scene.silkLight) > 0.001;
      scene.light = Math.abs(target - scene.light) > 0.001 ? scene.light + (target - scene.light) * ease : target;
      scene.silkLight = Math.abs(silkTarget - scene.silkLight) > 0.001 ? scene.silkLight + (silkTarget - scene.silkLight) * ease : silkTarget;
      const still = motion.matches;
      const fps = silkFps({
        reduced: still,
        focused,
        idleMs: now - lastInput,
        reacting: pulse.current.on || eqLive, // o ícone da música tocando anda no compasso da seda
        touch: touch.matches,
      });
      // parada, a seda não anda: ao voltar, segue de onde estava
      const running = fps > 0;
      // seda parada (sem foco, movimento reduzido): o ícone da música tocando volta a andar sozinho
      if (running !== eqSynced) {
        eqSynced = running;
        if (running) root.dataset.eq = "silk";
        else delete root.dataset.eq;
      }
      const beat = running ? bass() : 0;
      energy += (beat - energy) * (1 - Math.exp(-dt / 140));
      if (running) clock += (dt / 1000) * (1 + energy * energy * 2.4);
      // o vidro escorrega com o ponteiro: enquanto isso, desenha em todo quadro
      let flowing = false;
      if (still) fluid.reset(scene);
      else flowing = fluid.update(scene, step, now);
      const tick = due(now, last, fps);
      // CD no worker e nada se mexendo: a cena vai para o canvas do worker; um painel se mexeu (ou o CD saiu):
      // volta para a página neste mesmo quadro. Mudar de canvas também pede um quadro (a seda pode estar parada)
      const parked = !!remote && drawClient.isLive("disc") && !moved && !flowing;
      const reroute = parked === (route === "page");
      const changing = moved || fading || dirty || flowing || coverFading || reroute;
      if (!tick && !changing) return schedule(now, fps, false);
      if (tick) {
        last = now;
        eqLive = syncEq(document.getAnimations(), now);
      }
      dirty = false;
      // rolar e trocar de capa redesenham só o vidro: a seda anda no compasso dela
      scene.time = silkTime({ tick, still, clock, time: scene.time });
      const going = parked && route === "page";
      if (!parked && route !== "page") toPage();
      else if (going) route = "going";
      // indo para o worker, o canvas da página segue na tela até o do worker mostrar a mesma cena
      try {
        if (route !== "worker") renderer?.draw(scene);
        if (route === "worker") {
          // nada mudando além da seda: o worker marca o compasso dela, com o ritmo do grave de agora
          if (tick && !changing) {
            const pace = { period: 1000 / fps, rate: (1 + energy * energy * 2.4) / 1000 };
            remote?.pace(scene, pace);
            sent = { base: scene.time, at: performance.now(), ...pace };
          } else remote?.draw(scene);
        } else if (route === "going" && remote && handover.drew()) handOver(remote);
      } catch {
        return fail();
      }
      schedule(now, fps, changing);
    };

    (async () => {
      try {
        if (mode === "webgpu") {
          const { createWebGPURenderer } = await import("./webgpu");
          renderer = await createWebGPURenderer(canvas, scale);
        } else {
          renderer = createWebGLRenderer(canvas, scale);
        }
      } catch {
        renderer = null;
      }
      if (stopped) return renderer?.dispose();
      if (!renderer) return fail();
      fit();
      applyCover(performance.now(), true); // a capa que já estava pronta entra sem troca
      updateBackdrop(performance.now());
      // desenha o primeiro quadro já com os painéis e só então mostra o canvas; o vidro do CSS
      // sai quando o canvas termina de aparecer (o fade dura 0,6 s, ou 0,2 s com movimento reduzido)
      collectPanes(scene);
      scene.time = motion.matches ? 45 : (performance.now() - start) / 1000;
      try {
        renderer.draw(scene);
      } catch {
        return fail();
      }
      dirty = false;
      awakeUntil = performance.now() + WAKE_MS;
      if (!raf) raf = requestAnimationFrame(onRaf); // `fit` já pode ter acordado o laço
      // no worker, o primeiro quadro chega depois: o canvas só aparece quando ele já foi desenhado
      await renderer.flush?.();
      if (stopped) return;
      // o canvas do worker: pronto, recebe as capas e o tamanho e espera o CD entrar no worker. Liga só
      // depois da primeira pintura da tela: no celular a GPU atende um pedido por vez, e o worker subindo
      // (contexto, shaders e o primeiro quadro) junto com ela atrasava a tela em ~0,1 s. Até ele chegar, a
      // cena fica na página, como quando o worker não existe
      if (twinCanvas && twin && twinCanvas.dataset.worker === undefined) {
        cancelTwin = afterFirstPaint(() => {
          if (stopped || twinCanvas.dataset.worker !== undefined) return;
          twinCanvas.dataset.worker = ""; // transferido uma vez só, mesmo que o efeito rode de novo
          createRemoteRenderer(twinCanvas, scale, dropRemote).then(
            (r) => {
              if (stopped) return r.dispose();
              for (const image of covers) r.setCover(image);
              if (size) r.resize(size[0], size[1]);
              remote = r;
              wake(0);
            },
            () => {},
          );
        });
      }
      requestAnimationFrame(() => {
        if (stopped) return;
        canvas.dataset.ready = "true";
        if (isRevealed()) {
          // a interface já apareceu com o vidro do CSS (a GPU demorou): ele só sai depois que o
          // canvas terminar de aparecer
          glassTimer = window.setTimeout(() => (root.dataset.glass = "gpu"), motion.matches ? 200 : 600);
        } else {
          // primeira carga: tudo aparece de uma vez, já com o vidro líquido
          root.dataset.glass = "gpu";
          reveal();
        }
      });
    })();

    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    canvas.addEventListener("webglcontextlost", onLost);
    window.addEventListener("resize", onResize);
    motion.addEventListener("change", onResize);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    for (const type of INPUTS) window.addEventListener(type, onInput, listen);
    for (const type of STARTS) window.addEventListener(type, onStart, listen);
    // imagem ou fonte que chegou e pode empurrar os painéis (o `load` de um elemento não passa pela window)
    document.addEventListener("load", onChange, listen);
    document.fonts?.addEventListener("loadingdone", onChange);
    // a página mudou: um painel pode ter aparecido, sumido ou mudado de tamanho
    mutations.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ["class", "style", "open", "hidden"],
    });
    // cores e capa mudadas em Configurações
    const unsubscribe = [musicBackground.subscribe(onChange), background.subscribe(onChange), drawClient.watch(onChange)];
    wakeRef.current = onChange;
    return () => {
      stopped = true;
      cancelTwin();
      wakeRef.current = () => {};
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      clearTimeout(glassTimer);
      delete root.dataset.glass;
      delete root.dataset.eq;
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      stopWaiting();
      mutations.disconnect();
      for (const off of unsubscribe) off();
      window.removeEventListener("resize", onResize);
      motion.removeEventListener("change", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      for (const type of INPUTS) window.removeEventListener(type, onInput, listen);
      for (const type of STARTS) window.removeEventListener(type, onStart, listen);
      document.removeEventListener("load", onChange, listen);
      document.fonts?.removeEventListener("loadingdone", onChange);
      fluid.dispose();
      clearVeil();
      dropRemote();
      renderer?.dispose();
    };
  }, [mode, round]);

  if (mode === "css") return null;
  return (
    <>
      <canvas key={`${mode}-${round}`} ref={canvasRef} className="silk" data-mode={mode} aria-hidden="true" />
      {mode === "webgl" && twin && <canvas key={`worker-${round}`} ref={twinRef} className="silk silk-twin" aria-hidden="true" />}
    </>
  );
}
