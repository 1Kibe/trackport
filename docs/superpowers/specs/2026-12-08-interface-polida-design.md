# Interface polida: celular e desktop

Data: 08/12/2026. Situação: aprovado nos mockups, este documento descreve o que construir.

## Intenção

O TrackPort já tem identidade própria: a seda animada no fundo, o vidro por cima e a capa ou o CD da música. No desktop a interface funciona bem. No celular ela parece um site encolhido: cartões dentro de cartões, player e abas ocupando 22% da altura, textos pequenos, fonte mono em números, botões de 32 px. O objetivo é deixar o app com cara de app profissional nos dois ambientes, mantendo o estilo, e fazer o celular e o desktop falarem a mesma língua.

"O app" aqui é a interface `web/` nos três lugares onde ela roda: navegador, exe do Windows e APK do Android. O site (`site/`) fica de fora.

## Referências aprovadas

Os mockups são a fonte da verdade visual. Cada imagem põe o app de hoje ao lado da proposta.

- Celular: `docs/superpowers/mockups/interface-polida/celular.html`, que é clicável e tem gestos, e as fotos em `fotos-celular/`.
- Desktop: `docs/superpowers/mockups/interface-polida/desktop.html`, que é clicável, e as fotos em `fotos-desktop/`.
- Os mockups abrem direto no navegador; `?tela=` e `?tema=claro` escolhem a tela e o tema. As capturas do app de hoje ficam em `hoje/`.
- Conferir e trocar áudio (aprovado em 09/12): as mesmas duas páginas, com o painel "Áudio:", e as fotos `conferir`, `audio-certo`, `trocas` e `audio-andamento` (celular) e `conferir`, `audio-certo`, `audio-estados` e `trocas` (desktop).
- Pesquisa de referências (Mochy, Metrolist, Auxio, Gramophone, Apple Music iOS 26 e outros): `plans/referencias-interface.md`, que fica fora do git, no computador de quem desenhou.

O vidro dos mockups é CSS aproximado. No app, o vidro continua sendo o shader de hoje (`silk/glass.wgsl` em WebGPU, WebGL2 no toque). Seda e CD também continuam os mesmos.

## Objetivos

1. Celular com estrutura de app: lista de ponta a ponta, título grande, mini player e abas num vidro só, folhas (bottom sheets) no lugar de menus soltos.
2. Desktop com a mesma linguagem: mesmos tamanhos de texto, linhas, chips, grupos e cores; menos vidros na tela.
3. Gestos no celular onde poupam toques; mouse e teclado no desktop fazendo o papel dos gestos.
4. Seda passando por trás das barras do Android.
5. Tema claro e escuro conferidos em todas as telas.
6. Desempenho igual ou melhor que o de hoje no Redmi (Adreno 610) e no desktop, sem perder nitidez, quadros nem som.

## Não objetivos

- Ações novas no menu da música. O menu de hoje tem Tocar a seguir, Adicionar à fila, Adicionar às favoritas e Detalhes; continua assim. "Adicionar à playlist", "Apagar do aparelho" e "Mostrar na pasta" aparecem nos mockups, mas ficam para outro trabalho, porque exigem API nova.
- Mudar o shader do vidro, da seda ou do CD.
- Mexer no site público.
- Trocar de fonte. A Geist fica; a Geist Mono deixa de ser usada na interface (os números usam `font-variant-numeric: tabular-nums`). Ela pode continuar em trechos de código, como `--bitrate`.

## Antiobjetivos (seria falha mesmo funcionando)

- Ficar genérico, parecido com qualquer player: a seda, o vidro e o CD têm que continuar sendo o centro.
- Perder quadros ou nitidez no Redmi por causa de efeitos novos.
- Gestos que brigam com a rolagem ou com o "voltar" do Android.
- Desktop e celular parecendo dois apps diferentes.

## Restrições

- O vidro lê a seda, não o DOM (`collectPanes` em `silk/scene.ts` acha os elementos `.pane`). Conteúdo que rola por baixo de um vidro não aparece através dele, então listas devem esmaecer antes de chegar sob o vidro, como nos mockups.
- Cada vidro custa GPU. O passe do vidro leva cerca de 19 ms por quadro no Redmi. A estrutura nova tem menos vidros e não pode ter mais.
- Alvos de toque de no mínimo 44×44 px.
- `prefers-reduced-motion`: gestos continuam (são manipulação direta), mas sem quique nem impulso, e as transições ficam curtas.
- O repositório é MIT. As referências (várias GPL) serviram só de ideia; nenhum código delas entra.

## Caminhos considerados

- **A: refinar sem mudar a estrutura.** Ajusta tamanhos, espaços e fontes e mantém cartões, player e abas separados. É barato, mas não resolve a sensação de site no celular.
- **B: estrutura de app.** É o escolhido: título grande que vira barra fina ao rolar, lista de ponta a ponta, mini player e abas num vidro só, folhas no lugar de popovers. No desktop, menos vidros e o player inteiro no painel da direita.
- **C: B mais a barra do Apple Music iOS 26.** Ao rolar, as abas encolhem e o mini player entra na mesma linha. Foi mostrado no mockup como variante.

Escolha: B. A variante C fica fora desta entrega (decisão minha, ver "Decisões que tomei"); dá para somar depois, porque é só uma transição a mais da barra de baixo.

## Qual estrutura vale onde

- **Até 860 px de largura:** estrutura do celular (barra de baixo, folhas, gestos). É a mesma regra de hoje em `layout.css` e vale no navegador, no exe e no APK.
- **Acima de 860 px:** estrutura do desktop.
- **De 860 a ~1200 px:** desktop estreito (ver "Desktop").
- Os gestos funcionam onde houver toque, mas o desenho segue a largura.

## Base visual (vale para os dois)

- Texto:
  - Título de tela 33 px no celular e 38 px no desktop, peso ~720, letter-spacing −0,03 em.
  - Título de seção 20–21 px.
  - Na linha: título 16 px (15 no desktop) e artista 14 px (13,5).
  - Rótulos de seção em maiúsculas, 12 px.
- Números: `tabular-nums` na fonte normal, inclusive tempos, tamanhos e contagens. Nada de mono.
- Linha de música:
  - 64 px no celular e 58 no desktop, com capa de 48 px (40 no desktop).
  - Título e artista, e um "⋮" de 44 px.
  - Sem número de faixa.
  - A que toca tem fundo suave, título na cor de destaque e barras de equalizador sobre a capa escurecida.
- Chips de filtro: 34 px; o selecionado é claro sobre escuro (no tema claro, o inverso).
- Grupos de opções (Ajustes): cantos de 20 px, ícone em quadrado de 32 px, valor embaixo do nome quando é longo, divisórias finas.
- Estante: cartões de capa de 136 px (156 no desktop). Playlists usam mosaico de 4 capas, e Favoritas usam o gradiente com coração.
- Botão principal de tocar: círculo na cor de destaque `--accent`.
- Tema claro: seda clara, véu claro e texto escuro. A cor de destaque no texto vira `#8a5a00` para ter contraste.

## Celular

### Estrutura

- O conteúdo rola por trás de tudo.
- Título grande no topo; ao rolar uns 56 px, ele sobe e aparece uma barra fina com o nome da tela e a busca.
- Embaixo, um vidro só com o mini player e as abas:
  - **Mini player:** 64 px, com capa de 44, título, artista, coração e play. Uma linha de progresso de 2 px fica na base, e o fundo ganha um leve tom da cor da capa.
  - **Abas:** só ícone. A ativa vira uma pílula com ícone e nome. Um ponto na aba Downloads avisa que há download em andamento quando você está em outra aba.
- Durante um download, na aba Downloads, a primeira linha do vidro vira a barra de controle do download (anel de progresso, "Baixando 12 de 40", pausar, cancelar). É a decisão de 01/12 mantida.
- A lista esmaece antes do vidro de baixo e antes da barra fina de cima.

### Telas

- **Biblioteca:**
  - Título; linha com a contagem e o tamanho, mais os botões de aleatório e tocar.
  - Estante "Playlists": Favoritas, playlists da pasta, Recentes e Mais tocadas. Os dados já existem em `lib.stats`.
  - Seção "Músicas" com a ordenação; depois a lista.
  - No fim da lista, um rodapé com a contagem, a duração e o tamanho.
  - Tocar num cartão da estante escolhe o mesmo filtro do chip correspondente (as abas de hoje em `Library.tsx`: favoritas, playlists, recentes, mais) e rola até "Músicas". Não abre tela nova.
  - Busca: a lupa (no título ou na barra fina) abre um campo no topo que filtra a lista da tela atual, como o filtro de hoje (`query`). Não há busca global no celular nesta entrega.
- **Início:**
  - Marca, título grande à esquerda ("Cole um link. / Leve a playlist.") e campo com o botão **Colar**.
  - Botão "Continuar" e a nota sobre o limite de 100 músicas.
  - Estante "Baixadas há pouco".
  - "Não tem um link?" vira uma lista com setas.
  - O texto diz "direto no seu aparelho" no APK e "computador" no desktop.
- **Downloads:**
  - Título e campo compacto.
  - Chips dos outros jobs.
  - Cartão do job: mosaico, barra, "12 de 40 · 2,4 MB/s · ~3 min" e as contagens (prontas, falha, na fila).
  - Lista com o estado de cada música. A falha mostra o botão "Escolher áudio".
  - Sem download, um estado vazio pequeno.
- **Ajustes:**
  - Título grande e chips para as abas (Geral, Cores do fundo, Player, Sistema).
  - Opções em grupos.
  - "Cores do fundo" mostra as cores da capa atual e as paletas em amostras.
  - "Sobre" ganha a versão e o botão de novidades.
- **Tocando agora** (sobe de baixo):
  - Topo: seta para baixo, "Tocando de …" e "⋯", com uma alça em cima.
  - CD grande.
  - Título com o coração ao lado, artista e o selo do formato ("MP3 · 245 kbps", estimado de tamanho e duração).
  - Barra com os tempos e os controles.
  - Cartão da letra com a linha atual, quando há letra sincronizada; ao tocar, abre a letra inteira.
  - Linha de baixo com fila, timer, detalhes e "⋯".
  - Sem volume (o celular tem botão físico).
  - Em tela baixa (menos de ~820 px de altura útil), o cartão da letra some e a letra vira um ícone na linha de baixo.
  - Fila, letra inteira, timer e detalhes abrem como folha sobre o Tocando agora, uma de cada vez. O "voltar" fecha a folha e depois o Tocando agora.
  - **Vidro:**
    - O Tocando agora não usa o vidro do shader: é tela cheia sobre a seda, com cartões de fundo translúcido simples, sem desfoque.
    - Enquanto ele está aberto, a barra de baixo some e o vidro dela sai da conta.
    - As folhas usam o vidro de CSS (desfoque de 30 px), não o do shader, e no máximo uma fica aberta por vez (ver a decisão 16).
- **Menu da música:** é uma folha (bottom sheet) com a capa e o nome no topo e as ações de hoje. Fecha arrastando para baixo ou tocando fora.

### Gestos

| Onde | Gesto | Faz |
|---|---|---|
| Mini player | deslizar para o lado | próxima / anterior |
| Mini player | deslizar para cima ou tocar | abre o Tocando agora |
| Linha da lista | deslizar para a direita | tocar a seguir (com aviso no topo) |
| Linha da lista | segurar | abre o menu (folha) |
| Tocando agora | arrastar para baixo | fecha |
| CD | deslizar para o lado | próxima / anterior |
| Folha | arrastar para baixo | fecha |
| "Voltar" do Android | — | fecha folha, depois Tocando agora, depois volta de aba |

Regras:
- Enquanto o dedo está na tela, o elemento segue o dedo 1:1, sem animação. Ao soltar, a decisão vem da distância (cerca de 30% do percurso, ou 100 px na lista) ou da velocidade. Depois disso uma mola ou transição termina o movimento, e ela pode ser interrompida.
- Um gesto fecha na direção em que o elemento entrou.
- Use `touch-action` no eixo certo, para não brigar com a rolagem.
- Depois de um arraste, o clique é ignorado.
- A lib `motion` (v15) já está no projeto e pode ser usada.
- Não há troca de aba deslizando para o lado, porque briga com as estantes e com o "voltar" do Android.
- Um deslize na linha que começa nos 24 px da borda esquerda é ignorado: essa faixa fica para o "voltar" do Android.

### Barras do Android

- **Hoje:** o APK é edge-to-edge (`enableEdgeToEdge`, targetSdk 36), mas o `MainActivity` põe padding com os insets das barras, então a seda não passa por trás delas.
- **Novo:**
  - O WebView ocupa a tela inteira.
  - Os insets (topo, base, laterais e teclado) chegam à página como variáveis CSS, e o CSS já usa `--safe-*`.
  - A seda aparece atrás da barra de status e da de navegação.
  - Com navegação por gestos, sobra só o tracinho.
  - Com 3 botões, a barra fica transparente e o vidro de baixo sobe o tamanho dela.
- **Tela cheia** (imersivo, só no Tocando agora): as barras somem e voltam deslizando da borda. A página pede isso pela ponte `android.ts`. No resto do app as barras ficam visíveis, porque a barra de abas fica justamente onde a pessoa desliza para chamar as barras de volta.
- O teclado continua empurrando o conteúdo.

## Desktop

### Estrutura

São três vidros, contra cinco hoje:

1. **Barra lateral:**
   - Marca e botão de recolher.
   - Busca com o atalho Ctrl K.
   - Início, Downloads (com o anel e "12/40" durante um download), Biblioteca e Ajustes.
   - Seção "Playlists" com capas e um "+". Clicar numa playlist abre a Biblioteca com aquele filtro. O "+" leva ao Início, porque hoje uma playlist nasce de um link baixado e não existe um fluxo para criar playlist vazia.
   - Embaixo, o aviso do ffmpeg com o link "Ver como instalar", Ajuda e o tema.
2. **Área principal:** um vidro só, com título grande e conteúdo. Hoje são dois vidros (cabeçalho e lista).
3. **Painel da direita, o player inteiro:**
   - "Tocando de …", tela cheia e fechar.
   - Capa quadrada, título, artista, selo do formato e coração.
   - Progresso e controles.
   - Volume, fila, timer e mini player.
   - Cartão da letra e "A seguir" (2 músicas).

A barra de player de baixo (`PlayerBar`) sai enquanto o painel da direita está aberto, porque repetia a música.

- **Janela estreita (menos de ~1200 px):** a lateral fica só com ícones, o painel da direita fecha e aparece um mini player na base da área principal, igual ao do celular. O mesmo mini player aparece quando a pessoa fecha o painel.
- **O CD:** aparece só no Tocando agora em tela cheia. No painel fica a capa, porque deixar o CD sempre visível custaria GPU (o CD roda no worker só quando está aberto).

### Telas

- **Biblioteca:**
  - Título, contagem, procurar músicas novas na pasta, abrir a pasta, aleatório e tocar.
  - Chips e ordenação.
  - Estante de playlists.
  - Tabela com Título (capa, título, artista), Playlist, Adicionada, Duração e "⋮". A coluna Álbum sai, porque repetia o título nos singles.
  - Ao passar o mouse: fundo na linha, play sobre a capa, coração e "⋮".
- **Início:** o mesmo do celular, mais largo. O campo tem "Colar Ctrl V" e "Continuar" ao lado, e a nota diz que dá para arrastar o link para a janela.
- **Downloads:** o mesmo do celular. O cartão do job tem Pausar e Cancelar, porque no desktop cabe, e a lista vira tabela com a coluna Situação.
- **Ajustes:** grupos em duas colunas.
- **Tocando agora em tela cheia:**
  - CD grande à esquerda.
  - À direita: título, artista, selo, progresso, controles, coração, fila, timer e volume.
  - Letra com as linhas anterior, atual e próxima.
  - Fecha com Esc.

### Mouse e teclado (no lugar dos gestos)

- O botão direito na música abre o mesmo menu (já existe `contextmenu` em `SongMenu`); o visual muda para o novo.
- **Ctrl+K** abre uma busca única. É nova e tem quatro grupos:
  - músicas (Enter toca);
  - playlists (abre a Biblioteca com o filtro);
  - telas (Início, Downloads, Biblioteca, Ajustes);
  - ações: "Colar um link e baixar", "Trocar o tema" e "Abrir a pasta das músicas".
- Fila, letra, timer e detalhes continuam onde estão hoje no desktop (painéis e popovers), só com o visual novo.
- **Atalhos:** espaço toca e pausa, ←/→ trocam a música, Esc fecha (tela cheia, menu, busca).
- **Arrastar** um link ou uma lista de texto para a janela mostra "Solte para baixar" e começa o mesmo fluxo do campo. É novo.

## Conferir e trocar áudio (celular e desktop)

São as janelas de hoje com o visual novo: "Conferir" (`AudioBatch`), "Qual é o áudio certo?" e "Trocar áudio" (`AudioChoice`), os avisos de troca (`SwapNotices`) e o cartão "Escolhas e trocas de áudio" (`SwapQueueCard`). Os fluxos, os textos e as proteções continuam os de hoje: nada vem marcado, nada baixa antes de a pessoa confirmar e "Trocar N áudios" só aparece na etapa de revisar.

- **No celular, folha de baixo.** "Conferir", "Qual é o áudio certo?" e "Trocar áudio" abrem na folha da parte 2 (vidro de CSS, alça, X, véu), uma por vez.
  - **Topo:** capa, título e artista, e "Origem 4:03 · Arquivo 4:18", com a duração que foge em âmbar.
  - **Opções:** cada áudio é uma linha com fonte e canal, duração e a diferença para a origem ("38 s a mais"), os selos de hoje ("Parece ser o certo", "Versão diferente", "Faixa do catálogo", "Áudio atual"), o botão "Ouvir" de 44 px e um círculo que vira check na escolhida. A escolhida ganha o fundo `--row-on`. As rejeitadas ficam em vermelho, com a nota de hoje.
  - **Conferir:** "2 de 5" com anterior e próxima, e o botão "Lista", que troca as opções pela lista das músicas ("Escolhida", "Para depois"). Embaixo, fixos: "N escolhidas de M", "Decidir depois", "Está certa" e "Revisar trocas · N". A etapa "Revisar trocas" lista o que vai mudar, avisa que o áudio atual será apagado e tem "Voltar" e "Trocar N áudios".
  - **Estados:** carregando (linhas-esqueleto e "Procurando opções de áudio…"), nenhuma opção boa (com "Buscar com outras palavras" e "Colar outro link"), erro com "Tentar de novo", e a faixa "N escolhas enviadas" com a barra de progresso.
- **No desktop, janela de vidro no centro.** As mesmas linhas, selos e botões. No "Conferir" a lista das músicas fica à esquerda e as opções à direita, numa janela só, para pular de música e ver o que falta.
- **Avisos de troca:** a mesma família do aviso de versão nova. No celular, o vidro de CSS do aviso de versão (decisão 16), raio `--card-r`, as margens da barra, logo acima dela; no desktop, o canto de baixo à direita. "Trocando o áudio de X" com 3 px de progresso; o resultado ("Áudio trocado: X", "Não consegui trocar o áudio de X") com "Ver" e o X; vários resultados empilham; várias trocas ao mesmo tempo viram um aviso só, com "Ver em Downloads".
- **Cartão de trocas em Downloads:** no celular, `soft-card` (translúcido, sem desfoque); no desktop, o cartão do desktop. Totais numa linha ("2 na fila · 1 baixando · 6 concluídas · 1 com erro"), ações como chips ("Cancelar as da fila", "Limpar concluídas"), cada música numa linha com o estado e "Tentar de novo" na que deu erro.
- **Fora do mockup, mesmo padrão:** "Descartar N escolhas?", o aviso de que mais músicas podem existir e o erro ao reconferir usam o diálogo do mesmo vidro.

## Dados

- Já existem:
  - favoritas;
  - playlists, com os ids das músicas (dá a coluna Playlist);
  - `lib.stats.recent` e as contagens de reprodução (Recentes e Mais tocadas);
  - `added` (coluna Adicionada);
  - letra sincronizada (`synced`);
  - `playNext`;
  - menu com `contextmenu`.
- O selo do formato é estimado: `size × 8 / duration`, arredondado, com "MP3".
- Coisas novas:
  - **Botão Colar:** `navigator.clipboard.readText()`. No APK talvez precise da ponte se o WebView negar; quem constrói verifica.
  - **Ctrl+K e arrastar link para a janela.**
  - **Gestos.**
  - **Insets e tela cheia no Android.**

## Desempenho

- Desktop: de 5 para 3 vidros.
- Celular: o vidro de baixo passa a ser um só, contra player e abas separados hoje. As folhas abertas contam como vidro só enquanto estão abertas.
- Antes de cada parte entrar na `main`, medir no Redmi pelo cabo, com as ferramentas de `plans/ferramentas-perf/` (fora do git, no computador de quem desenhou): tempo de GPU por quadro e quadros perdidos ao rolar a Biblioteca, abrir o Tocando agora e arrastar o mini player. O resultado tem que ser igual ou melhor que o de hoje.
- Animações só com `transform` e `opacity`. Nada de animar `backdrop-filter`, sombra ou tamanho.

## Validação

- Comparar com os mockups, tela por tela:
  - celular em 390×844 e 360×780;
  - desktop em 1440×900, 1280×800 e 1024×700;
  - tema claro e escuro.
- Conferir os quatro cantos e lados de todo cartão e vidro.
- No APK, testar com navegação por gestos e com 3 botões, e a tela cheia no Tocando agora.
- No exe, testar a janela estreita.
- Gestos no aparelho de verdade, não só com o mouse.
- Os testes atuais (`npm test`) passam. Partes com lógica nova têm teste: decisão do gesto por distância e velocidade, regra de janela estreita, atalhos e busca Ctrl+K.

## O que fica com quem constrói

- Divisão em componentes, organização do CSS (hoje `styles.css` tem 4.617 linhas) e nomes.
- Gestos: `motion` ou eventos de ponteiro direto, desde que siga as regras acima.
- Os valores exatos de curva e duração, dentro das regras.
- A ordem de entrega. Sugestão, cada parte num PR:
  1. base visual;
  2. estrutura e telas do celular;
  3. gestos;
  4. barras do Android;
  5. estrutura e telas do desktop;
  6. Ctrl+K e arrastar link.
- A `main` pode ficar com estados intermediários entre esses PRs (por exemplo, o desktop com os textos novos na estrutura antiga). Versão nova só sai quando celular e desktop estiverem completos.

## Decisões que tomei (para conferir)

1. **C fica de fora agora:** a variante em que as abas encolhem ao rolar não entra nesta entrega. Ela pode vir depois sem refazer nada.
2. **Menu sem ações novas:** "Adicionar à playlist", "Apagar" e "Mostrar na pasta", que aparecem nos mockups, não entram (precisam de API nova).
3. **Sem barra de baixo no desktop:** a `PlayerBar` sai quando o painel da direita está aberto.
4. **Janela estreita:** o limite fica em ~1200 px.
5. **CD só em tela cheia** no desktop; no painel fica a capa.
6. **Sem volume** no Tocando agora do celular.
7. **Tela cheia só no Tocando agora**, no Android.
8. **Texto por plataforma** no Início: "aparelho" no APK, "computador" no desktop.
9. **Cartão da estante filtra** a lista, em vez de abrir uma tela nova.
10. **"+" da lateral leva ao Início.**
11. **Busca do celular** filtra só a tela atual; a busca global (Ctrl+K) é só no desktop.
12. **Sem vidro de shader no Tocando agora** do celular, e no máximo uma folha aberta por vez.
13. **Borda de 24 px** fica para o "voltar" do Android.
14. **Versão nova** só quando celular e desktop estiverem prontos.
15. **Avisos de troca no celular** seguem o aviso de versão nova já feito (raio `--card-r` e as margens da barra), e não os 22 px de raio e 10 px de margem do mockup, para os avisos de baixo serem um só desenho.
16. **Folhas e avisos de baixo do celular com vidro de CSS** (desfoque de 30 px), e não com o do shader. O vidro do shader é desenhado no fundo e só enxerga a seda: por cima da lista, deixava o texto de trás aparecer nítido (visto nas fotos da 2a). A barra de baixo segue com o shader, e o véu escuro termina no topo dela.
