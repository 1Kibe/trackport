# Interface polida, parte 5: desktop — plano de implementação

> **Para quem executa:** use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans, tarefa por tarefa. Os passos usam caixas (`- [ ]`).

**Objetivo:** o desktop (acima de 860 px) ganha a estrutura e as telas do mockup aprovado: três vidros, o player inteiro à direita, janela estreita e as telas novas.

**Arquitetura:**
- **Três vidros:** `aside.sidebar`, o próprio `<main>` e `aside.now-side`. Nada dentro deles é `.pane`; os cartões internos são tinta CSS.
- **CSS novo num arquivo só:** `web/src/desk.css`, todo dentro de `@media (min-width: 861px)`, importado por último. O celular não muda por construção.
- **Marcação:** o que muda no JSX fica atrás de `usePhone()`.
- **Janela estreita:** função pura `deskMode(width)`; abaixo de 1200 px a lateral fica só com ícones e o player vira o mini na base da área principal.

**Stack:** React 19, TypeScript, Vite 8, motion 15, vitest 5 (ambiente `node`, `renderToStaticMarkup`), CSS puro.

**Spec:** `docs/design/specs/2026-12-08-interface-polida-design.md`, seções "Desktop" e "Conferir e trocar áudio". Roteiro: `docs/design/plans/2026-12-08-interface-polida.md`, Parte 5. **A verdade visual é o mockup** `docs/design/mockups/interface-polida/desktop.html` (o CSS dele traz as medidas exatas) e as fotos em `fotos-desktop/`.

## Global Constraints

- Até 860 px nada muda (celular). Marcação nova atrás de `!usePhone()`; CSS novo só em `desk.css`.
- No desktop há três `.pane`: lateral, área principal e painel. Seda, vidro e CD sem mudança de shader.
- Medidas do mockup: colunas `252px minmax(0, 1fr) 340px`, vão 14 px, margem 16 px, cantos dos vidros 24 px; lateral compacta 72 px; conteúdo da área principal com `padding: 30px 32px 40px`.
- Janela estreita: largura menor que 1200 px.
- **Nenhum ouvinte global de teclado novo** (espaço, setas, Esc e Ctrl+K são da parte 6). Não mexer nos ouvintes que já existem.
- A busca da lateral só dispara `window.dispatchEvent(new CustomEvent("tp:open-palette"))`.
- Não editar `web/src/android.ts`, o `useEffect` do componente exportado `NowPlaying` nem as linhas `.ac-modal` de `styles.css` (a parte 4 mexe ali). Ajustes de `.ac-modal` vão em `desk.css`.
- Animações só com `transform` e `opacity`; `prefers-reduced-motion` respeitado.
- Alvos de clique de pelo menos 34 px no desktop; foco de teclado visível em tudo que é clicável.
- Textos em português, com os acentos. Números com a classe `num`.
- Commits em português, no estilo "Desktop: …", sem menção a ferramenta de IA. Sem push e sem PR.
- `npm test`, `npx tsc --noEmit` e `npm run build` passam ao fim de cada tarefa. Se um teste estourar o tempo com a máquina carregada, repetir com `--testTimeout=30000`.
- Teste existente que descreve a estrutura antiga do desktop é atualizado na tarefa que a muda, com a mesma intenção. Teste do celular não muda.

## Decisões

1. **Esconder o menu continua.** O mockup mostra só o botão de recolher; o de esconder já existe no app e fica ao lado. Na janela estreita os dois somem.
2. **Fechar o player continua**, como um ícone a mais na linha do volume do painel (o mockup não tem).
3. **Mini com o painel fechado em janela larga** ganha o botão "Mostrar o painel".
4. **Sem campo de busca na Biblioteca do desktop:** o Ctrl+K (parte 6) faz a busca, como diz o design.
5. **Ordenação:** "Recentes" (a ordem de hoje, que já vem do servidor por data), "Título" e "Artista"; só no desktop, sem guardar.
6. **Painel em todas as telas**, inclusive Downloads (hoje ele sai lá).
7. **`ControlBar` só no celular:** no desktop, Pausar e Cancelar ficam no cartão do job.
8. **Coluna lateral de estatísticas do download sai;** o resto fica no "Detalhes" que o cartão já tem em telas estreitas.
9. **Sem dica "Enter":** não há atalho novo. "Esc" aparece onde o Esc já fecha.
10. **"Só falhas"** em Downloads entra (está no mockup).

## Review Focus

1. **Cruzar os 1200 px com o painel aberto:** o painel some, o mini aparece, e a preferência guardada não muda; voltando, o painel volta. Testes na Task 1 e na Task 3.
2. **Música sem playlist, ou sem data (`added` 0):** a coluna mostra "—", nunca "56 anos". Teste na Task 4.
3. **Título e artista muito longos** na lateral, no painel, no mini e na tabela: uma linha com reticências, sem estourar o vidro. Testes de CSS nas Tasks 2, 3 e 4; fotos na Task 10.
4. **Biblioteca vazia, sem favoritas e sem estatísticas:** lateral e estante não quebram nem mostram mosaico vazio feio. Testes nas Tasks 2 e 4.
5. **Job pausado, terminado, lendo lista ou com falha:** o cartão mostra os botões certos (Retomar quando pausado, nenhum quando terminado). Teste na Task 6.

---

### Task 1: casca do desktop com três vidros e janela estreita

**Arquivos:**
- Criar: `web/src/components/deskMode.ts`, `web/src/components/deskMode.test.ts`, `web/src/desk.css`
- Modificar: `web/src/boot.ts` (importar `desk.css` depois das outras folhas), `web/src/components/phone.ts`, `web/src/App.tsx`, `web/src/components/Sidebar.tsx` (o `pane` do `nav-active`)
- Teste: `web/src/styles.test.ts`, `web/src/components/phone.test.tsx`

**Interfaces:**
- Produz:
  - `export type DeskMode = "full" | "narrow"; export function deskMode(width: number): DeskMode;`
  - `export const NARROW_QUERY = "(max-width: 1199.98px)";`
  - `App` calcula `const narrow = useMedia(NARROW_QUERY) && !phone` e passa `narrow` para `Sidebar` e `PlayerBar`.
  - `glass(phone, card?)` devolve `"soft-card"` quando `card === "soft"` e `""` no resto, nos dois formatos. A assinatura não muda.
  - `<main className={phone ? "main" : "main glass pane"}>`.

- [ ] **Passo 1: testes que falham**
  - `deskMode(1199)` é `"narrow"`; `deskMode(1200)` e `deskMode(1440)` são `"full"`; `deskMode(861)` é `"narrow"`.
  - `glass(false)` é `""`, `glass(false, "soft")` é `"soft-card"` (atualizar `phone.test.tsx`).
  - `styles.test.ts`, "desk.css só vale no desktop": tirando comentários, todo bloco de primeiro nível de `desk.css` é `@media (min-width: 861px)…` (pode combinar com `and (...)`).
  - `styles.test.ts`, "três vidros no desktop": lendo o `raw` dos `.tsx`, os arquivos com a classe `pane` são só `App.tsx`, `Sidebar.tsx`, `NowSide.tsx`, `MobileDock.tsx` e `NowPlaying.tsx` (aviso de erro). Nesta tarefa `PlayerBar.tsx`, `ControlBar.tsx` e `ProgressPanel.tsx` ainda podem aparecer: a lista permitida inclui os três com um comentário "sai na Task 3/6".
- [ ] **Passo 2:** `npx vitest run src/components/deskMode.test.ts src/styles.test.ts src/components/phone.test.tsx`. Esperado: FALHA.
- [ ] **Passo 3: implementar**
  - `deskMode.ts`, `glass()`, `App.tsx` e o `nav-active` sem `pane`. `ControlBar` recebe `job` só quando `phone` (no desktop os botões vão para o cartão na Task 6; até lá o desktop fica sem eles).
  - Na janela estreita a lateral usa o modo `compact` sem gravar a preferência (`mode === "hidden"` continua escondida).
  - `desk.css`:
    - `.shell`: grade com as colunas do mockup (lateral | área), vão 14, margem 16; a coluna do painel continua reservada por `:root[data-side="on"]` (hoje em `styles.css`, "cartão Tocando agora na lateral direita"), agora a partir de 1200 px e com 340 px.
    - `.sidebar` e `.main`: cantos 24 px. `.main` com `overflow: hidden` e coluna flex.
    - `.view`: é a única área que rola (`overflow-y: auto`, barra escondida, `padding: 30px 32px 40px`). `.home`, `.library`, `.downloads`, `.settings` crescem com o conteúdo; `.panel`, `.list-card`, `.track-scroll` e `.settings-body` dentro dela não rolam sozinhos nem têm fundo, borda, sombra ou margem interna.
    - Anular no desktop as regras de `@media (max-height: …)` de `layout.css` que fixam alturas de cartão (`.list-card.job`, `.track-block`, `.track-scroll`).
    - `.soft-card`: tinta (`background` branco a 7,5% no escuro, 50% no claro; borda 1 px a 6%), cantos 18 px.
    - Variáveis `--tinta`, `--tinta-b`, `--tinta-2`, `--linha`, `--sombra` iguais às do mockup, nos dois temas.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: três vidros, uma rolagem só na área principal e janela estreita"

### Task 2: barra lateral

**Arquivos:**
- Criar: `web/src/components/libraryFilter.ts`, `web/src/components/libraryFilter.test.ts`, `web/src/components/Sidebar.test.tsx`
- Modificar: `web/src/components/Sidebar.tsx`, `web/src/App.tsx`, `web/src/views/Library.tsx` (só consumir o filtro pedido), `web/src/components/Shelf.tsx` (exportar o mosaico), `web/src/desk.css`

**Interfaces:**
- Consome: `narrow` (Task 1).
- Produz:
  - `export type LibraryTab = "todas" | "recentes" | "mais"; export function requestLibraryTab(tab: LibraryTab): void; export function takeLibraryTab(): LibraryTab | null; export function subscribeLibraryTab(fn: () => void): () => void;`
  - `Sidebar` ganha as props `narrow: boolean` e `download: { done: number; total: number } | null` (soma dos jobs ativos, calculada no `App`).

- [ ] **Passo 1: testes que falham**
  - `libraryFilter`: pedir e pegar devolve o pedido uma vez só; assinante é avisado; sem pedido devolve `null`.
  - `Sidebar` (desktop, com os provedores falsos no padrão dos testes existentes):
    - botão com "Buscar" e `<kbd>Ctrl K</kbd>`;
    - botão "Baixar uma playlist" (o "+") na seção Playlists;
    - "Ajuda" e o tema no rodapé, e "Ajuda" fora do `nav`;
    - com `download={{ done: 12, total: 40 }}`, aparece "12/40";
    - sem ffmpeg, "Ver como instalar" aponta para `HELP_URL`;
    - sem favoritas nem playlists, não lança e mostra "Favoritas" com "0 músicas";
    - `narrow`: sem os botões de recolher e esconder.
  - CSS: o nome da playlist e o artista têm `text-overflow: ellipsis`.
- [ ] **Passo 2:** `npx vitest run src/components/libraryFilter.test.ts src/components/Sidebar.test.tsx`. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como o `lado()` do mockup:
  - marca (logo 32 px) com os botões de recolher e esconder;
  - botão de busca de 40 px que dispara `tp:open-palette`;
  - navegação de 42 px por item; o item ativo com `--tinta-2`; em Downloads, o anel e "12/40" durante um download (o selo de "esperando escolha" continua);
  - seção "Playlists": "+" leva ao Início; itens de 52 px com arte de 36 px: Favoritas (gradiente com coração), playlists (mosaico de 4 capas), "Recentes" ("Tocadas há pouco") e "Mais tocadas" ("Mais ouvidas") quando há dados. Playlist e Favoritas usam `lib.setOpen`; Recentes e Mais tocadas usam `lib.setOpen(null)` e `requestLibraryTab`. A lista rola sozinha se não couber;
  - rodapé: aviso de dependência com "Ver como instalar", depois "Ajuda" e o botão do tema;
  - compacta: só ícones (busca, navegação, Ajuda, tema), cada um com `title` e nome acessível.
  - `Library.tsx`: no desktop e no celular, aplicar `takeLibraryTab()` ao montar e quando o assinante avisar. Chamar `lib.reloadStats()` também no desktop (a lateral usa).
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: barra lateral com busca, progresso do download e playlists com capa"

### Task 3: player inteiro no painel e mini player na base

**Arquivos:**
- Criar: `web/src/components/DeskMini.tsx`, `web/src/components/DeskPlayer.test.tsx`
- Modificar: `web/src/components/NowSide.tsx`, `web/src/components/PlayerBar.tsx`, `web/src/App.tsx`, `web/src/desk.css`

**Interfaces:**
- Consome: `narrow` (Task 1); `formatBadge(size, duration)` de `nowplaying/npLogic`.
- Produz:
  - `Progress` (exportado de `PlayerBar.tsx`) ganha `remaining?: boolean`: o segundo tempo vira "−3:01".
  - `export function deskPlayerView(o: { phone: boolean; narrow: boolean; side: boolean; song: boolean }): "panel" | "mini" | "none"` em `components/deskMode.ts`.
  - `PlayerBar({ hideBar, narrow })` (sai `hideSide`).
  - `DeskMini({ narrow, onOpen, onShowPanel })`.

- [ ] **Passo 1: testes que falham**
  - `deskPlayerView`: sem música → `"none"`; celular → `"none"`; largo com `side` → `"panel"`; largo sem `side` → `"mini"`; estreito com `side` → `"mini"`.
  - `NowSide`: tem "Tocando de", os botões "Tela cheia" e "Fechar o painel", o selo `MP3 · … kbps`, "Anterior", "Pausar"/"Tocar", "Próxima", "Volume", "Fila", "Timer para dormir", "Fechar o player", "A seguir" com no máximo 2 músicas.
  - `DeskMini`: tem "Mostrar o painel" quando `narrow` é falso e não tem quando é verdadeiro; nunca tem a classe `pane`.
  - CSS: título e artista do painel e do mini com reticências.
- [ ] **Passo 2:** rodar o arquivo novo. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como `direita` e `miniD` do mockup:
  - **Painel:** cabeçalho ("Tocando de" em maiúsculas pequenas e o contexto), capa quadrada com cantos de 18 px (clicar abre a tela cheia), título 23 px e artista, selo, favorita; progresso com tempo restante; aleatório, anterior, tocar (60 px, `--accent`), próxima, repetir; mudo e volume, fila, timer (popover de hoje), mini player (quando houver) e fechar o player; cartão "Letra" com a linha atual em destaque e a próxima apagada (clicar abre a letra na tela cheia; some sem letra, como hoje); "A seguir" com 2 músicas (clicar toca).
  - O painel cabe em 1280×800 sem rolar: a capa encolhe com a altura da janela; se ainda faltar, o painel rola.
  - **Dock no desktop:** sai a `player-bar` inteira. Quando `deskPlayerView` é `"mini"`, o `DeskMini` fica na base da área principal (64 px, capa 44, coração, anterior, tocar, próxima, "Mostrar o painel", "Abrir Tocando agora" e o fio de progresso), fundo em tinta com o tom da cor da capa.
  - O que a `PlayerBar` já faz continua: `NowPlaying`, `mini.element`, `QueuePanel`, erro do player (mostrar `p.error` no lugar do artista, no painel e no mini), atributo `data-side`.
  - Remover o CSS morto da `player-bar` que só o desktop usava.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA. Tirar `PlayerBar.tsx` da lista permitida do teste dos três vidros.
- [ ] **Passo 5: commit** "Desktop: o player inteiro no painel da direita e o mini na base quando ele fecha"

### Task 4: Biblioteca

**Arquivos:**
- Criar: `web/src/views/libraryTable.ts`, `web/src/views/libraryTable.test.ts`
- Modificar: `web/src/views/Library.tsx`, `web/src/desk.css`
- Teste: `web/src/views/SongRow.test.tsx`, `web/src/styles.test.ts`

**Interfaces:**
- Consome: `Shelf` (parte 2), `takeLibraryTab` (Task 2).
- Produz:
  - `export type SortKey = "recentes" | "titulo" | "artista";`
  - `export function sortSongs(songs: LibrarySong[], key: SortKey): LibrarySong[]` (`recentes` mantém a ordem recebida; os outros usam `localeCompare` pt-BR; não altera o original);
  - `export function addedLabel(added: number, now: number): string` (`added` em segundos, `now` em ms);
  - `export function playlistNameOf(id: string, playlists: LibraryPlaylist[]): string` (a primeira que contém; senão `"—"`);
  - `SongRow` ganha as props opcionais `playlist?: string`, `addedText?: string` e `onFavorite?: (song: LibrarySong) => void`, usadas só no desktop.

- [ ] **Passo 1: testes que falham**
  - `addedLabel`: mesmo dia → "hoje"; dia anterior → "ontem"; 3 dias → "3 dias"; 7 a 13 → "1 semana"; 20 → "2 semanas"; 45 → "1 mês"; 100 → "3 meses"; 400 → "1 ano"; `added` 0 ou no futuro → "—" para 0 e "hoje" para o futuro. Os dias são de calendário local, não de 24 h.
  - `sortSongs`: "Árvore" antes de "Bola" em `titulo`; `recentes` devolve a mesma ordem.
  - `playlistNameOf`: sem playlist → "—".
  - `SongRow` no desktop com `playlist="Noites"`, `addedText="ontem"` e `onFavorite`: tem as três células ("Noites", "ontem", duração), um botão "Adicionar às favoritas" com `aria-pressed="false"` e o "⋮"; não tem a coluna de álbum nem o tamanho. No celular a marcação continua a de hoje.
  - CSS: `.library-list .track` em `desk.css` usa `grid-template-columns: minmax(0, 2.4fr) minmax(0, 1.3fr) 112px 72px 40px`.
- [ ] **Passo 2:** rodar os arquivos. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como `TELAS.biblioteca` do mockup:
  - cabeçalho sem vidro: título, linha "N músicas · M playlists · duração · tamanho", ações à direita nesta ordem: atualizar, abrir a pasta, aleatório (redondo, 46 px) e tocar (redondo, 52 px). O menu ⋯ da playlist aberta continua;
  - chips: "Todas N", a última playlist, "Favoritas", "Recentes", "Mais tocadas"; à direita, o seletor de ordenação (reusar `ChipsRow` com o menu). Sem campo de busca;
  - estante "Playlists" com "Ver todas" (mesmos itens do celular, cartões de 156 px), quando não há playlist aberta nem a aba "Playlists";
  - título de seção "Músicas"; tabela com cabeçalho "Título", "Playlist", "Adicionada", "Duração" e a coluna do "⋮". Na aba "Mais tocadas", "Adicionada" vira "Vezes";
  - linha de 58 px; ao passar o mouse ou focar: fundo `--tinta-2`, play sobre a capa, coração e "⋮". A música atual fica com fundo `--tinta`, título em `--accent-text` e "⋮" visível. Favorita mostra o coração cheio sempre;
  - rodapé com `libraryLine(songs)`;
  - playlist aberta, avisos (`failed-note`, `trash-notice`, `RefreshCard`, `ReviewNotice`), grade de playlists e estados vazios continuam, como cartões de tinta.
  - Manter `const below = phone ?` (o teste de trabalho do celular depende) e o celular igual.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: Biblioteca com estante de playlists e tabela nova"

### Task 5: Início

**Arquivos:**
- Modificar: `web/src/views/Home.tsx`, `web/src/components/PasteForm.tsx`, `web/src/components/Favorites.tsx`, `web/src/App.tsx`, `web/src/desk.css`
- Teste: `web/src/views/HomePhone.test.tsx`, `web/src/background/phoneWork.test.ts`

**Interfaces:**
- Produz: `Home` ganha a prop `onLibrary: () => void` ("Ver tudo").

- [ ] **Passo 1: testes que falham** (desktop, mudando os que descreviam a tela antiga):
  - o campo tem o botão "Colar" com `<kbd>Ctrl V</kbd>`;
  - a nota é "Playlists do Spotify por link trazem até 100 músicas. Também dá para arrastar o link para a janela.";
  - com músicas, aparece "Baixadas há pouco" e "Ver tudo";
  - "Não tem um link?" sai como lista com ícone e seta (`choices-list`, `choice-icon`).
  - `phoneWork.test.ts`: atualizar a expectativa de `recentSongs(`, porque o desktop agora mostra a estante.
- [ ] **Passo 2:** rodar os dois arquivos. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como `TELAS.inicio`:
  - sem cartão: título 62 px à esquerda (`letter-spacing: -.045em`), subtítulo de 17 px com no máximo 520 px;
  - campo de 58 px (tinta, cantos 18) com "Colar Ctrl V" dentro e "Continuar" ao lado, largura máxima 760 px;
  - estante "Baixadas há pouco" com cartões de 156 px; opções sem link numa lista de tinta com divisórias (largura máxima 760);
  - "Nesta sessão" continua embaixo, em tinta;
  - o `.hero-body` deixa de rolar sozinho no desktop. Celular igual.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: Início com Colar no campo, baixadas há pouco e opções em lista"

### Task 6: Downloads

**Arquivos:**
- Criar: `web/src/components/JobActions.tsx`, `web/src/components/JobActions.test.tsx`
- Modificar: `web/src/views/Downloads.tsx`, `web/src/components/ControlBar.tsx` (usar os mesmos botões), `web/src/components/TrackList.tsx`, `web/src/components/ProgressPanel.tsx`, `web/src/components/LinkForm.tsx` (rótulo "Baixar" no desktop), `web/src/desk.css`
- Teste: `web/src/components/TrackList.test.tsx`, `web/src/styles.test.ts`

**Interfaces:**
- Produz: `JobActions({ job, labels }: { job: Job; labels?: boolean })` com Pausar/Retomar e Cancelar, com as mesmas regras e chamadas de API que o `ControlBar` tem hoje.

- [ ] **Passo 1: testes que falham**
  - `JobActions`: job baixando → "Pausar" e "Cancelar"; pausado → "Retomar" e "Cancelar"; terminado → nada; resolvendo sem lista → sem "Pausar".
  - `TrackList` no desktop: cabeçalho "Título" e "Situação"; faixa que falhou mostra "Não encontrada" e o botão "Escolher áudio"; baixando mostra "Baixando · 62%"; pronta mostra "Pronta · " e o tamanho; na fila, "Na fila".
  - Só falhas: o filtro deixa apenas as faixas com falha ou não encontradas (função pura exportada, testada à parte).
- [ ] **Passo 2:** rodar. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como `TELAS.downloads`:
  - título; campo "Link de playlist, álbum ou faixa" com "Baixar" dentro (máximo 760 px); "Abrir pasta" no cabeçalho;
  - chips dos jobs (o selecionado claro, com "12/40"; terminados com ✓);
  - cartão do job (tinta, cantos 20): mosaico 64 px, nome 19 px, origem e quantidade, `JobActions` com rótulos, barra de 6 px, "N de T" e "velocidade · ~restante", contagens (prontas, falha, na fila) e o "Detalhes" de hoje;
  - sem a coluna lateral (`ProgressPanel` deixa de ser montado; manter o que `JobDetails` usa);
  - "Músicas" com o botão "Só falhas" (`aria-pressed`) e a tabela `minmax(0, 2.4fr) minmax(0, 1.6fr) 150px`;
  - sem download: o estado vazio pequeno.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Tirar `ProgressPanel.tsx` e `ControlBar.tsx` da lista permitida do teste dos três vidros (o `ControlBar` do celular deixa de pedir `pane` se não for preciso lá; se o celular usa o `pane` dele, ele fica e o comentário explica).
- [ ] **Passo 5: commit** "Desktop: Downloads com Pausar e Cancelar no cartão e lista em tabela"

### Task 7: Ajustes em duas colunas

**Arquivos:**
- Modificar: `web/src/views/Settings.tsx`, `web/src/components/SettingGroup.tsx` (só se precisar), `web/src/desk.css`
- Criar: `web/src/views/SettingsDesk.test.tsx`

**Interfaces:**
- Consome: `SettingGroup`, `SettingRow`, `AboutGroup` (parte 2).

- [ ] **Passo 1: testes que falham** (desktop):
  - Geral tem os grupos "Aparência", "Músicas", "Download" e "Sobre", dentro de `.setting-cols`;
  - o tema é um seletor "Claro | Escuro" com `aria-pressed`;
  - "Sobre" mostra "TrackPort {versão}" e "Novidades".
- [ ] **Passo 2:** rodar. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como `TELAS.ajustes`:
  - abas em chips; `.setting-cols` com duas colunas de 22 px de vão (uma só quando a área principal for menor que 620 px, por container query);
  - Geral: esquerda Aparência e Músicas; direita Download (com a nota do `--bitrate` e `-j`) e Sobre (versão, Novidades, atualização);
  - Sistema com o mesmo padrão; "Cores do fundo" e "Player" como grupos de tinta, sem perder nenhum controle (no desktop `bg-strip` continua);
  - grupos com cantos 18, linhas de 58 px, ícone em quadrado de 32 px e divisória de 1 px;
  - reaproveitar a marcação agrupada que o celular já usa, sem duplicar lógica; celular igual.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: Ajustes em grupos de duas colunas"

### Task 8: Tocando agora em tela cheia

**Arquivos:**
- Modificar: `web/src/components/NowPlaying.tsx` (`DesktopBody` e o que ele usa), `web/src/desk.css`
- Teste: `web/src/components/NowPlaying.test.tsx`

**Interfaces:**
- Consome: `Progress` com `remaining` (Task 3), `formatBadge`.

- [ ] **Passo 1: testes que falham** (desktop):
  - botão "Fechar" com `<kbd>Esc</kbd>` que chama `onClose`;
  - botão "Mais opções" (⋯) com Detalhes, Letra inteira e Mini player (quando houver);
  - "Tocando de {contexto}", título, artista, selo;
  - controles: aleatório, anterior, tocar, próxima, repetir, favorita, fila, timer e volume;
  - cartão da letra com linha anterior, atual e próxima.
- [ ] **Passo 2:** rodar. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como `npf` do mockup:
  - duas colunas: CD à esquerda (até 470 px, menor em janela baixa), informação à direita (até 520 px);
  - "Fechar Esc" no canto de cima à esquerda e "⋯" à direita; o menu do ⋯ abre por clique e fecha ao clicar fora (Esc pelo `useDialog`/`usePopover` que já existem, sem ouvinte novo);
  - título 50 px, artista 21 px; tocar de 72 px;
  - letra num componente próprio (as funções `NowPlayingBody`, `PhoneBody`, `DesktopBody` e `NowPlayingView` não podem usar `usePlayerTime`); clicar abre a letra inteira, que é o modo `has-lyrics` de hoje, com um jeito claro de voltar;
  - véu horizontal sobre a seda como no mockup, nos dois temas;
  - não mudar o `Art`/CD, o `useEffect` do componente exportado, o Esc que já existe nem o `PhoneBody`. Conferir que `discWorker.test.ts` e `phoneWork.test.ts` continuam passando.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: Tocando agora em tela cheia com o CD ao lado e a letra em três linhas"

### Task 9: janelas de áudio, avisos, cartão de trocas e menus

**Arquivos:**
- Modificar: `web/src/components/AudioChoice.tsx`, `AudioOptions.tsx`, `AudioBatch.tsx`, `SwapNotices.tsx`, `SwapQueueCard.tsx`, `SongMenu.tsx`, `QueuePanel.tsx` (só se a marcação precisar), `web/src/desk.css`
- Teste: `web/src/components/AudioBatch.test.tsx`, `AudioChoice.test.tsx`, `SwapQueueCard.test.tsx`

**Interfaces:**
- Consome: as variáveis de tinta (Task 1).

Fluxos, textos e proteções continuam os de hoje: nada vem marcado, nada baixa antes de confirmar e "Trocar N áudios" só aparece na etapa de revisar.

- [ ] **Passo 1: testes que falham** (desktop):
  - `AudioBatch`: "Conferir" em duas colunas (`.ab-layout` com a lista à esquerda), navegação "‹ 2 de 5 ›" com botões de nome acessível "Anterior" e "Próxima", rodapé com "N escolhidas de M", "Decidir depois", "Está certa" e "Revisar trocas";
  - cabeçalho da janela com "Esc" e o X;
  - nenhum botão mostra "Enter".
- [ ] **Passo 2:** rodar. Esperado: FALHA.
- [ ] **Passo 3: implementar**, como `dialogoAudio`, `cartaoTrocasD` e `toasts` do mockup (CSS em `assets/audio.css` do mockup):
  - janela de vidro CSS no centro (700 px; "Conferir" 1000 px com a lista de 320 px à esquerda), cantos 22, cabeçalho, corpo que rola e rodapé fixo com o aviso à esquerda;
  - opções em linhas com o círculo que vira check, selos, diferença de duração em âmbar, rejeitadas em vermelho e "Ouvir";
  - avisos de troca no canto de baixo à direita, na família do aviso de versão (`.update-toast`), empilhados;
  - cartão "Escolhas e trocas de áudio" translúcido sem desfoque, com totais numa linha e ações como chips;
  - menu da música e o da playlist: 260 px, cantos 16, itens de 38 px com ícone; fila e timer com o mesmo visual. Sem ação nova;
  - não editar as linhas `.ac-modal` de `styles.css`.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: janelas de áudio, avisos e menus no vidro novo"

### Task 10: conferência visual

**Arquivos:** só correções que a conferência mostrar.

Ferramentas (fora do git, no checkout principal `C:/GitHub-GitLab/1Kibe/playlist-dl`): `plans/ferramentas-perf/app/{cdp.mjs,serve.mjs,api.sh}` e `plans/mockups/interface-polida/ferramentas/`. Copiar para uma pasta temporária e trocar as portas: **API 8930, web 8931**. Nada de janela visível (Chrome headless, com `--mute-audio`). Não usar o celular nem o adb.

- [ ] **Passo 1:** `npm run build`. Esperado: sem erro.
- [ ] **Passo 2:** subir API e servidor em segundo plano, com uma cópia da biblioteca de demonstração.
- [ ] **Passo 3:** fotografar Biblioteca, playlist aberta, Início, Downloads, Ajustes (4 abas), Tocando agora e menu da música em 1440×900, 1280×800 e 1024×700, temas escuro e claro.
- [ ] **Passo 4:** comparar com o mockup tela por tela. Conferir os quatro cantos e lados de cada vidro e cartão, textos cortados, rolagem horizontal e o número de `.pane` (3 na janela larga, 2 na estreita).
- [ ] **Passo 5:** celular em 390×844: fotografar as mesmas telas no build desta branch e no do commit `e4726f3`, e comparar. Esperado: iguais (fora o que depende do relógio e da seda).
- [ ] **Passo 6:** corrigir, repetir as fotos afetadas, encerrar os processos abertos (só os das portas 8930–8934 e os navegadores que o script abriu).
- [ ] **Passo 7: commit** "Desktop: acertos da conferência visual" (se houver).
