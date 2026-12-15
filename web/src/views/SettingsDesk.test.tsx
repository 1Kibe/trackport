import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderPhone } from "../components/phoneTest";
import type { Health, Settings as SettingsData } from "../types";

const device = vi.hoisted(() => ({ android: false }));
vi.mock("../android", async (original) => ({
  ...(await original<object>()),
  get ANDROID() {
    return device.android;
  },
}));
vi.mock("../desktop", () => ({ DESKTOP: false }));
vi.mock("../useUpdate", () => ({
  useUpdate: () => ({ snap: { state: { kind: "idle" } }, check: () => {}, install: () => {}, dismiss: () => {} }),
  useNoticeSetting: () => [true, () => {}],
  checksUpdates: (local: boolean) => device.android || local,
}));
vi.mock("../player", () => ({
  EQ_PRESETS: { flat: { label: "Normal", eq: [0, 0, 0, 0, 0, 0] } },
  coverUrl: () => "",
  usePlayer: () => ({
    current: null,
    webAudio: true,
    setSettings: () => {},
    settings: { normalize: true, crossfade: 3, eqPreset: "flat", eq: [0, 0, 0, 0, 0, 0], reactive: true },
  }),
}));
vi.mock("../library", () => ({ useLibrary: () => ({ data: null, byId: () => undefined }) }));

const { Settings, ThemeChoice } = await import("./Settings");
const { economy } = await import("../economy");
const { musicBackground, DEFAULT_MODE } = await import("../background/music");

afterEach(() => {
  device.android = false;
  economy.set(false);
  vi.unstubAllGlobals();
});

const settings = (over: Partial<SettingsData> = {}): SettingsData => ({
  output_dir: "D:/Musicas/TrackPort",
  output_locked: true,
  output_editable: false,
  default_output_dir: "C:/Users/x/Music/TrackPort",
  all_songs_dir: "D:/Musicas/TrackPort/Todas as músicas",
  can_pick_folder: false,
  bitrate: "0",
  workers: 4,
  ...over,
});
const editable = () => settings({ output_locked: false, output_editable: true, can_pick_folder: true });

const health = (local = true) =>
  ({ status: "ok", version: "0.3.3", local, dependencies: { ffmpeg: true, js_runtime: "node 22" } }) as Health;

interface Options {
  tab?: "geral" | "cores" | "player" | "sistema";
  local?: boolean;
  values?: SettingsData;
  theme?: "dark" | "light";
}

function view({ tab = "geral", local = true, values = settings(), theme = "dark" }: Options = {}) {
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "trackport.settings.tab" ? tab : null), setItem: () => {} });
  vi.stubGlobal("location", { host: "127.0.0.1:8765" });
  return <Settings health={health(local)} settings={values} onSettingsChange={() => {}} theme={theme} onToggleTheme={() => {}} />;
}
const desk = (options?: Options) => renderToStaticMarkup(view(options));

const titles = (html: string) => [...html.matchAll(/<h2 class="setting-cap">([^<]+)<\/h2>/g)].map((m) => m[1]);
/** As duas colunas de `.setting-cols`, separadas. */
function columns(html: string): string[] {
  const [before, ...cols] = html.split('<div class="setting-col">');
  expect(before).toContain('<div class="setting-cols">');
  return cols;
}

describe("Ajustes no desktop: Geral", () => {
  it("Aparência e Músicas à esquerda, Download e Sobre à direita, em duas colunas", () => {
    const [left, right, ...rest] = columns(desk());
    expect(rest).toEqual([]);
    expect(titles(left)).toEqual(["Aparência", "Músicas"]);
    expect(titles(right)).toEqual(["Download", "Sobre"]);
    // grupos de tinta, sem vidro do shader dentro do vidro
    expect(desk()).toContain("soft-card");
    expect(desk()).not.toMatch(/class="[^"]*(?<![\w-])pane(?![\w-])/);
  });

  it("as abas continuam sendo quatro, com a escolhida marcada", () => {
    const html = desk();
    expect([...html.matchAll(/role="tab"/g)]).toHaveLength(4);
    expect(html).toMatch(/aria-selected="true"[^>]*>(<[^>]*>)*Geral</);
    expect(html).toMatch(/aria-selected="false"[^>]*>(<[^>]*>)*Sistema</);
  });

  it("o tema é um seletor Claro | Escuro, com o atual apertado", () => {
    const dark = desk({ theme: "dark" });
    expect(dark).toMatch(/aria-pressed="false"[^>]*><span>Claro<\/span><\/button><button[^>]*aria-pressed="true"[^>]*><span class="seg-active"[^>]*><\/span><span>Escuro<\/span><\/button>/);
    expect(dark).not.toContain("theme-toggle");
    const light = desk({ theme: "light" });
    expect(light).toMatch(/aria-pressed="true"[^>]*><span class="seg-active"[^>]*><\/span><span>Claro<\/span><\/button><button[^>]*aria-pressed="false"[^>]*><span>Escuro<\/span><\/button>/);
  });

  it("o seletor só troca o tema quando se escolhe o outro, a partir do botão tocado", () => {
    const onToggle = vi.fn();
    const buttons = ThemeChoice({ theme: "dark", onToggle }).props.children as { props: { onClick: (e: unknown) => void } }[];
    buttons[1].props.onClick({ currentTarget: "escuro" }); // já é o escuro
    expect(onToggle).not.toHaveBeenCalled();
    buttons[0].props.onClick({ currentTarget: "claro" });
    expect(onToggle).toHaveBeenCalledWith("claro");
  });

  it("Sobre: versão, Novidades e a atualização", () => {
    const right = columns(desk())[1];
    expect(right).toContain("TrackPort 0.3.3");
    expect(right).toContain("Novidades");
    expect(right).toContain('href="https://github.com/1Kibe/trackport/releases/tag/v0.3.3"');
    expect(right).toContain(">Procurar atualização<");
    // aberto de outro aparelho, quem atualiza é quem roda o servidor
    expect(desk({ local: false })).not.toContain("Procurar atualização");
  });

  it("Músicas fixas pelo comando: caminho, o porquê e o botão Abrir", () => {
    const left = columns(desk())[0];
    expect(left).toContain("Pasta das músicas");
    expect(left).toContain("D:/<wbr/>");
    expect(left).toContain("Definida pelo comando (-o).");
    expect(left).toMatch(/<button[^>]*>[^]*?Abrir<\/button>/);
    // o grupo Músicas, sem campo (a Aparência, acima dele, tem o interruptor do modo economia)
    expect(left.slice(left.indexOf(">Músicas<"))).not.toContain("<input");
  });

  it("Abrir só neste computador (no celular e em outro aparelho não há pasta a abrir)", () => {
    expect(desk({ local: false })).not.toMatch(/>Abrir<\/button>/);
    device.android = true;
    expect(desk()).not.toMatch(/>Abrir<\/button>/);
  });

  it("Músicas editáveis: o campo, Escolher… e Salvar pasta continuam", () => {
    const left = columns(desk({ values: editable() }))[0];
    expect(left).toContain("<form");
    expect(left).toContain("field-input");
    expect(left).toContain("Escolher…");
    expect(left).toContain("Salvar pasta");
    expect(left).not.toMatch(/>Abrir<\/button>/);
  });

  it("Download: formato, em paralelo e a nota do comando; no Android, só o formato", () => {
    const right = columns(desk())[1];
    expect(right).toContain("Formato");
    expect(right).toContain("Em paralelo");
    expect(right).toContain("--bitrate");
    expect(right).toContain("-j");
    device.android = true;
    const android = desk();
    expect(android).toContain("Formato");
    expect(android).not.toContain("Em paralelo");
    expect(android).not.toContain("--bitrate");
  });
});

describe("Ajustes no desktop: Sistema, Som e Personalização", () => {
  it("Sistema: o que o computador tem à esquerda, os avisos à direita", () => {
    const [left, right] = columns(desk({ tab: "sistema" }));
    expect(titles(left)).toEqual(["Sistema"]);
    expect(titles(right)).toEqual(["Avisos"]);
    for (const text of ["ffmpeg", "instalado", "Runtime JS", "node 22", "Endereço", "127.0.0.1:8765", "Acesso", "neste computador"]) expect(left).toContain(text);
    expect(right).toContain("Avisar quando houver versão nova");
    expect(right).toContain('role="switch"');
  });

  it("Sistema aberto de outro aparelho: sem o aviso de versão", () => {
    const html = desk({ tab: "sistema", local: false });
    expect(html).toContain("pela rede");
    expect(html).not.toContain("Avisar quando houver versão nova");
    expect(titles(html)).toEqual(["Sistema"]);
  });

  it("Som: só o som, sem perder nenhum controle; o Reage à música foi para Personalização", () => {
    const html = desk({ tab: "player" });
    expect(html).toContain(">Som</span>");
    expect(titles(html)).toEqual(["Som"]);
    for (const text of ["Volume igualado", "Medir</button>", "Crossfade", "Equalizador", 'role="radiogroup"', 'aria-label="Equalizador de 6 faixas"']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("reage à música");
    expect([...html.matchAll(/role="switch"/g)]).toHaveLength(1);
  });

  it("Personalização: os cartões Player e Fundo lado a lado, com o Reage à música no Fundo", () => {
    const html = desk({ tab: "cores" });
    expect(html).toContain(">Personalização</span>");
    expect(html).toContain('class="look-cols"');
    expect(html.indexOf(">Player</h2>")).toBeLessThan(html.indexOf(">Fundo</h2>"));
    for (const text of ["Player da tela Tocando agora", ">CD<", "Só a seda", "Cores da capa", "Capa na seda", "Intensidade", "Reage à música"]) expect(html).toContain(text);
    // o padrão de quem nunca escolheu: CD (o rádio dele marcado)
    expect(html).toMatch(/<input type="radio" class="bg-radio" name="[^"]+-player" checked="" value="cd"/);
    expect([...html.matchAll(/role="switch"/g)]).toHaveLength(1);
  });

  it("Personalização: a linha Desenho com os três níveis e a dica do escolhido, sem 3D nem NOVO", () => {
    const html = desk({ tab: "cores" });
    const at = html.indexOf(">Desenho<");
    expect(at).toBeGreaterThan(-1);
    const row = html.slice(at);
    expect(row.indexOf(">Detalhado<")).toBeGreaterThan(-1);
    expect(row.indexOf(">Detalhado<")).toBeLessThan(row.indexOf(">Simples<"));
    expect(row.indexOf(">Simples<")).toBeLessThan(row.indexOf(">Econômico<"));
    expect(html).toContain("Com volume, luz e sombra. Dá para girar e virar o player com o dedo.");
    expect(html).not.toContain("3D");
    expect(html).not.toContain("NOVO");
    expect(html).not.toContain("mostra só a capa");
  });

  it("Personalização: Só a seda abre as combinações de cores e a Personalizada", () => {
    musicBackground.setMode("off");
    try {
      const html = desk({ tab: "cores" });
      for (const text of ["look-strip", "Original", "Personalizada"]) expect(html).toContain(text);
      expect(html).not.toContain("Intensidade");
    } finally {
      musicBackground.setMode(DEFAULT_MODE);
    }
  });
});

describe("Ajustes no celular continua como estava", () => {
  it("sem colunas, sem o seletor de tema e sem o Sobre em Geral", () => {
    const html = renderPhone(view());
    expect(html).not.toContain("setting-cols");
    expect(html).not.toContain("theme-seg");
    expect(html).toContain("theme-toggle");
    expect(titles(html)).toEqual(["Aparência", "Músicas", "Download"]);
    expect(html).toContain("Downloads em paralelo");
  });

  it("Som no celular: sem grupos", () => {
    const html = renderPhone(view({ tab: "player" }));
    expect(titles(html)).toEqual([]);
    expect(html).toContain("<h2>Som</h2>");
  });

  it("Personalização no celular: os dois cartões um embaixo do outro", () => {
    const html = renderPhone(view({ tab: "cores" }));
    expect(html).toContain('class="look-cols"');
    expect([...html.matchAll(/look-card soft-card/g)]).toHaveLength(2);
  });
});

describe("Ajustes: modo economia", () => {
  /** O interruptor de uma linha pelo rótulo dela (o nome é um <label for> do interruptor). */
  const toggle = (html: string, label: string) => {
    const at = html.indexOf(`>${label}<`);
    expect(at).toBeGreaterThan(-1);
    const id = html.slice(0, at + 1).match(/<label for="([^"]+)"[^>]*>(?:<[^>]*>)*$/)?.[1];
    expect(id).toBeTruthy();
    return html.match(new RegExp(`<input id="${id}"[^>]*>`))?.[0] ?? "";
  };

  it("Geral > Aparência, logo abaixo do tema, no desktop e no celular; começa desligado", () => {
    for (const html of [desk(), renderPhone(view())]) {
      const appearance = html.slice(html.indexOf(">Aparência<"), html.indexOf(">Músicas<"));
      expect(appearance).toContain("Modo economia");
      expect(appearance).toContain("Fundo parado, player parado e vidro simples. Gasta menos bateria.");
      expect(appearance.indexOf("Tema")).toBeLessThan(appearance.indexOf("Modo economia"));
      const sw = toggle(appearance, "Modo economia");
      expect(sw).toContain('role="switch"');
      expect(sw).not.toContain("checked");
    }
  });

  it("ligado: o interruptor aparece ligado", () => {
    economy.set(true);
    expect(toggle(desk(), "Modo economia")).toContain('checked=""');
  });

  it("ligado: Reage à música aparece desligado e travado, dizendo por quê", () => {
    expect(toggle(desk({ tab: "cores" }), "Reage à música")).toContain('checked=""');
    economy.set(true);
    const html = desk({ tab: "cores" });
    const sw = toggle(html, "Reage à música");
    expect(sw).not.toContain("checked");
    expect(sw).toContain('disabled=""');
    expect(html).toContain("Desligado no modo economia (Ajustes &gt; Geral).");
  });

  it("ligado: o cartão Fundo avisa que o fundo fica parado, e o Player não diz mais que fica só a capa", () => {
    const note = "Com o modo economia ligado";
    expect(desk({ tab: "cores" })).not.toContain(note);
    economy.set(true);
    const html = desk({ tab: "cores" });
    expect(html).toContain(note);
    expect(html).not.toContain("mostra só a capa");
  });

  it("ligado: a linha Desenho mostra o Econômico escolhido, trava os outros dois e diz por quê", () => {
    const radio = (html: string, value: string) => html.match(new RegExp(`<input type="radio" class="bg-radio"[^>]*name="[^"]+-drawing"[^>]*value="${value}"[^>]*>`))?.[0] ?? "";
    const off = desk({ tab: "cores" });
    expect(radio(off, "detailed")).toContain('checked=""');
    expect(radio(off, "simple")).not.toContain("disabled");
    expect(off).not.toContain("Desligue lá para escolher outro.");
    economy.set(true);
    const on = desk({ tab: "cores" });
    expect(radio(on, "economy")).toContain('checked=""');
    expect(radio(on, "economy")).not.toContain("disabled");
    expect(radio(on, "detailed")).not.toContain("checked");
expect(radio(on, "detailed")).toContain('disabled=""');
    expect(radio(on, "simple")).toContain('disabled=""');
    expect(on).toContain("O Modo economia, em Geral, deixa o player no Econômico. Desligue lá para escolher outro.");
    expect(on).toContain("is-disabled");
  });
});
