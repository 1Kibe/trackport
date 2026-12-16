# Changelog

Todas as mudanças relevantes para quem usa o TrackPort ficam registradas aqui.
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [0.8.0] - 2026-12-16

### Adicionado

- No **Linux** e no **Mac**, o TrackPort ganhou janela própria, como no Windows, em vez de abrir no navegador. A instalação de uma linha põe o ícone do TrackPort no menu de aplicativos (Linux) ou na pasta Aplicativos (Mac); quem já instalou só precisa rodar a linha de novo. No Linux, a janela baixa uns 200 MB a mais. Pelo terminal, `trackport --app` abre a janela, e `trackport` continua abrindo no navegador.
- A janela do Linux e do Mac também se **atualiza sozinha**, pelo mesmo botão do Windows: baixa a versão nova, confere com a da release, instala por cima e abre o TrackPort de novo.
- No computador, a área principal ganhou uma **barra de rolagem** própria, na borda direita. Ela aparece ao rolar ou com o mouse por cima e some sozinha. Dá para arrastar, e um clique na pista leva direto àquele ponto. Enquanto se arrasta numa lista de músicas, um balão ao lado mostra onde se está: a letra, na ordem por título ou artista; a data, na ordem por data; a duração; ou a posição na lista.
- Os títulos das colunas da tabela de músicas (**Título**, **Adicionada** e **Duração**) ordenam a lista, inclusive numa playlist aberta. Um clique ordena, outro inverte e o terceiro volta à ordem da playlist; outra lista começa sempre na ordem dela. O menu **Ordenar** da Biblioteca também ganhou **Adicionada** e **Duração**.
- A busca (**Ctrl+K**) ganhou **Filtrar a lista**, que deixa na lista da Biblioteca, ou na playlist aberta, só as músicas que a busca acha. Ela só aparece quando a busca acha algo nessa lista e diz quantas músicas ficam. Na Biblioteca, é a primeira opção, e o Enter já filtra. Um botão com o texto buscado, ao lado de "Músicas", tira o filtro, e trocar de lista também.

### Mudado

- A janela do app abre **maximizada**, nos três sistemas. Ao sair do mini player, ela volta a como estava. O tamanho de janela normal agora cabe em telas menores.
- Abrir o TrackPort com ele já aberto traz a janela que já existe para a frente, inclusive de volta da barra de tarefas, em vez de abrir outra cópia em outra porta. Pelo terminal, o `trackport` com ele já aberto abre a mesma página no navegador.
- Listas longas não têm mais o botão **Mostrar mais**: todas as músicas aparecem rolando, e só as linhas perto da área à vista são desenhadas, então uma biblioteca de milhares de músicas rola tão leve quanto uma de cem.
- A busca (**Ctrl+K**) mostra até 40 músicas, antes 6, e diz quantas achou. Cada palavra buscada tem de começar uma palavra do título, do artista ou do álbum: "sol" acha "Sol de Inverno", mas não "Console". Só quando nada começa assim, com três letras ou mais, vale um pedaço no meio da palavra. O título e o artista que batem com a busca vêm primeiro. A busca do celular, na Biblioteca, segue a mesma regra e passou a achar sem acento.
- O **Aleatório** espalha as músicas do mesmo artista pela fila, em vez de deixá-las cair juntas, e o botão Aleatório da playlist agora liga o modo aleatório do player: desligá-lo volta à ordem da playlist.

### Corrigido

- Com o **crossfade** ligado, uma troca sim, outra não, começava tocando uma música que já tinha tocado e logo cortava para a certa. A música seguinte pedida durante a troca era perdida, e o aparelho que saía ficava com a anterior. Agora ela entra assim que a troca acaba, e cada troca já começa na música certa.
- No Windows, a janela abria maior que a tela em notebooks e telas pequenas, com uma parte para fora.
- Na aba **Personalização**, o ícone do CD aparecia com o CD e o CD player desenhados um por cima do outro. Agora aparece só o da escolha feita.
- O aviso de sem conexão mandava rodar `uv run trackport`, que só funciona na pasta do código. Agora diz para abrir o TrackPort de novo pelo ícone ou com `trackport`.

## [0.7.2] - 2026-12-16

### Corrigido

- A **fita cassete** continuava gastando a placa de vídeo com o app atrás de outra janela, cerca de quatro vezes o que gastam os outros players. Sem foco, os carretéis paravam, mas o bolo de fita seguia andando com a música, e a fita era desenhada de novo a cada passo dele. Agora ela para inteira, e quando a janela volta ao foco o bolo de fita já aparece no ponto da música.
- No Linux, o `trackport` aberto pelo terminal deixava lá mensagens do navegador, como "Abrindo em uma sessão de navegador existente." e dois erros do "zygote", que pareciam erros do TrackPort. A página abria normalmente. Agora o navegador e o gerenciador de arquivos abrem sem escrever no terminal.

## [0.7.1] - 2026-12-15

### Mudado

- Com o app atrás de outra janela (sem foco), o player do **Tocando agora** para de girar, como a seda já parava. A música continua, e o player volta a girar quando a janela volta ao foco. No computador, o app parava de esquentar e de acelerar a ventoinha só com a janela coberta. O mini player continua girando.
- O **CD player** gasta cerca de um terço menos da placa de vídeo com o app em foco. A luz que passeava sobre o aparelho enquanto o disco girava agora fica parada, e a cada quadro só a área do disco é desenhada de novo.

### Corrigido

- Abrir o **Tocando agora** no computador travava a tela por mais de um segundo com qualquer player. O player passou a ser montado e desenhado fora da tela principal, e a abertura não engasga mais.
- O **CD player** aparecia em dobro com o ponteiro andando por cima dele: o letreiro e as bordas do aparelho saíam duas vezes, um pouco deslocados.
- O **vinil** podia virar um quadrado preto, só com o braço por cima, numa troca de música logo depois de o app reduzir a resolução do desenho (numa placa de vídeo mais lenta).

## [0.7.0] - 2026-12-15

### Adicionado

- **Ajustes › Personalização** (antes "Cores do fundo") ganha o cartão **Player**, que escolhe o que gira na tela **Tocando agora**, com as cores da capa:
  - **CD**: **Só o CD** (o disco solto sobre a seda, com a capa impressa na prata) ou **CD player** (o disco dentro de um aparelho de plástico na cor da capa). As teclas do aparelho tocam, pausam, voltam, avançam e param, e um clique na tampa a abre.
  - **Vinil**: toca-discos com a arte da capa no disco e o centro de uma cor só. O braço acompanha a música e sobe na pausa.
  - **Fita cassete**: **Cristal**, **Fumê**, **Neon**, **Gravada em casa** ou **Automático** (a capa escolhe, e a mesma música fica sempre com a mesma fita). Fica deitada no computador e em pé no celular, e um clique vira o lado.
  - **Desenho**: **Detalhado** (com volume, luz e sombra; dá para girar e virar o player com o dedo), **Simples** (desenhado chapado e girando, mais leve) ou **Econômico** (o mesmo desenho, parado até a próxima música).

  O mini player continua com o disco. Cada player só é baixado quando alguém o escolhe.

### Mudado

- As escolhas da seda (**Só a seda**, **Cores da capa**, **Capa na seda**, as cores do tema e **Reage à música**) ficam no cartão **Fundo**, ao lado do **Player**. A aba **Player** de **Ajustes** passou a se chamar **Som**.
- No **Modo economia**, o player escolhido aparece parado no lugar da capa quadrada, e as outras opções de **Desenho** ficam apagadas, com um aviso. Sem placa de vídeo, o **Detalhado** vira o **Simples**, no lugar do CD simplificado de antes.
- O **crossfade** mistura as músicas de verdade. Ele contava a partir do fim do arquivo, e as músicas baixadas costumam ter de 3 a 6 segundos mudos no fim: a próxima entrava em cima desse silêncio e quase não havia mistura. Agora a troca começa antes do fim do som, a próxima entra onde o som dela começa, e o volume não afunda no meio da troca. Pular de música no meio da troca corta a troca na hora.

### Corrigido

- Um arquivo preso por um instante por outro programa (antivírus, cópia de segurança) deixava um engano guardado:
  - com duas gravações de mesmo nome (a de estúdio e a ao vivo, por exemplo), a playlist podia apontar para a errada, e a outra não era baixada;
  - na Biblioteca, a música podia ficar sem capa, sem artista e com 0:00, mesmo depois de reabrir o app. Quem já está com uma assim não precisa fazer nada: ela é lida de novo.

## [0.6.2] - 2026-12-14

### Adicionado

- **Adicionar a uma playlist** no menu ⋮ de cada música: escolha uma playlist sua ou crie uma **Nova playlist** ali mesmo. O aviso que aparece tem **Desfazer**. Nas músicas que você colocou à mão, o menu ganha também **Tirar desta playlist**; o arquivo continua em "Todas as músicas". Se a playlist veio de um link, **Atualizar** não tira as músicas que você colocou nem diz que elas saíram da origem.
- Ao baixar o link de uma música só, a janela **Onde guardar?** pergunta o destino: **Sem playlist** (fica em "Todas as músicas"), **Nova playlist** ou **Numa playlist** que você já tem. Antes, cada música avulsa criava uma playlist só para ela. As que já foram criadas assim não mudam.
- **Ignorar música** na janela **Qual é o áudio certo?**. O aviso some, e baixar ou atualizar de novo não pergunta mais por ela. Para voltar atrás: **Desfazer** na hora, **Ver** em "1 música ignorada" na página da playlist, ou baixar o link dessa música.

### Mudado

- As linhas da letra rolam de uma para a outra no painel lateral e nos cartões do **Tocando agora**, em vez de o texto trocar de uma vez.
- O disco não mostra mais a dica "Clique para virar o disco" ao passar o mouse. O clique continua virando.
- Arrastando uma música na fila (**A seguir**) para perto da borda de cima ou de baixo, a lista rola sozinha. Quanto mais perto da borda, mais rápido; longe dela, fica parada. Vale no computador e no celular.
- A opção escolhida agora desliza de uma para a outra em todo o app, como já era no menu: playlists da lateral, seções de **Ajustes** no celular, tema, modos do equalizador, guia de colar lista e a lista de **Conferir áudios**. O conteúdo de **Ajustes** e o download escolhido em **Downloads** entram com um fade curto.

### Corrigido

- Numa fila longa, segurar uma música e rolar para longe deixava a lista vazia.
- Com uma música na mão, o **Esc** fechava a fila. Agora ele só desiste do arraste, e a música volta para o lugar.
- No computador, a barra de rolagem do Windows (cinza, com setas) aparecia por cima dos cantos do painel Tocando agora e empurrava o conteúdo para o lado. O mesmo acontecia na busca (**Ctrl+K**), na letra, nas playlists da lateral, na tela cheia do player, em Trocar áudio e, com a janela estreita, na página inteira. Agora todas usam a barra fina do app, e o conteúdo não anda quando ela aparece; com a janela estreita, a página rola sem barra, como na larga.
- Em **Ajustes › Geral**, no celular e na janela estreita, a tela andava um pouco para o lado e cortava os cartões.

## [0.6.1] - 2026-12-14

### Mudado

- Com a fila (**A seguir**) aberta, a lista acompanha a música: quando uma termina ou você pula, a que está tocando volta para o topo sozinha. Se você tiver rolado para ver outra parte, a lista fica onde está e só volta para a atual na troca de música depois de 10 segundos sem mexer nela. Vale no computador e no celular.

### Corrigido

- No celular, não dava para rolar a fila: o dedo no meio de uma música pegava a música e mudava a ordem. Agora o dedo na linha rola a lista, e para mudar a ordem você arrasta pela alça (os pontinhos à esquerda). No computador nada muda: com o mouse, a linha toda continua arrastando.

## [0.6.0] - 2026-12-13

### Adicionado

- As letras das músicas baixadas funcionam sem internet, mesmo que você nunca tenha aberto a letra antes. Até agora, a letra só ficava guardada no celular ou no computador depois de aparecer uma vez na tela com internet: no avião ou sem sinal, as outras ficavam sem letra. Agora, com o app aberto e internet, o TrackPort busca sozinho a letra de cada música logo depois do download, e também a das músicas que já estavam na biblioteca, uma por vez e das mais novas para as mais antigas. Sem internet, ele tenta de novo mais tarde, e a tela da letra busca de novo assim que a conexão volta. Uma música que nenhuma fonte tem só é procurada de novo depois de 30 dias. Vale no Android, no Windows e na interface pelo terminal.
- **Apoiar** em **Ajustes > Sobre**, para quem quiser ajudar o projeto. O botão abre no navegador a página de apoio do site, que leva ao GitHub Sponsors. O TrackPort continua grátis e o apoio não libera nada a mais.

### Mudado

- Os botões do **Tocando agora** respondem mais rápido:
  - **tocar** troca o ícone no toque. Depois de alguns segundos pausado, ele esperava o áudio do aparelho acordar antes de mudar, e o botão parecia não ter pegado o toque;
  - arrastar o **volume** redesenhava o app inteiro a cada passo; agora só o slider muda;
  - **favoritar** não remonta mais a biblioteca inteira, nem duas vezes (no toque e na resposta do servidor);
  - no computador, a lista de músicas por trás não procura mais a playlist de cada linha a cada toque num botão, e ligar o **aleatório** não redesenha todas as linhas.
- A fila (**A seguir**) abre já na música que está tocando, no computador e no celular. Antes ela abria no começo, e numa playlist longa era preciso rolar por todas as que já tocaram para ver as próximas.
- O topo da fila mostra quantas músicas faltam e quanto tempo elas dão (por exemplo, "12 músicas a seguir · 48 min").
- No celular, **Tocar a seguir** e **Adicionar à fila** pelo menu da música mostram o aviso no topo, como já acontecia ao arrastar a música para a direita.

### Corrigido

- No Android, o aviso "Pronto para baixar e tocar" aparecia na barra de notificações toda vez que o app abria, mesmo sem nada baixando. Agora ele diz "Baixando músicas", só aparece enquanto uma playlist ou música está baixando e sai uns segundos depois que o download termina. O app continua baixando com a tela apagada, e o tempo com o app aberto e parado deixou de gastar o limite diário que o Android 15 dá para downloads em segundo plano. Com a música pausada, a notificação do player segura o app por até 6 horas, para o play da tela de bloqueio tocar na hora.
- No celular, arrastar uma música da lista para a direita (**Tocar a seguir**) perdia fluidez: o fundo colorido que aparece atrás dela era redesenhado a cada quadro e, ao soltar, a fila era atualizada no mesmo instante em que a linha voltava. Agora a linha e o fundo só deslizam, e a fila atualiza sem travar a volta. Arrastar o mini player para o lado também ficou mais leve.
- O aviso de versão nova demorava até 12 horas para aparecer com o app aberto: a busca só se repetia nesse intervalo. Agora o app procura a cada hora e também quando você volta para ele, se a última busca foi há 15 minutos ou mais. Isso também cobre o APK, que chega à release alguns minutos depois do instalador do Windows. Vale no Android, no Windows e na interface pelo terminal.
- Trocando o áudio de várias músicas de uma vez, de vez em quando uma delas dava "Não consegui guardar o áudio antigo" sem motivo. Nada se perdia, mas era preciso tentar de novo.
- No Windows, gravar a lista de pendências ou a de uma playlist podia falhar quando o próprio app a estava lendo naquele instante. Agora ele espera a leitura terminar e grava.
- Na fila, tocar na música atual com o player pausado não fazia nada. Agora ela volta a tocar.
- Com a mesma música duas vezes na fila (a da playlist e a que você pôs com **Tocar a seguir**), tirar uma delas da fila podia apagar a outra da ordem da playlist, e desligar o aleatório podia voltar para a posição errada. Isso também vale depois de fechar e abrir o app.
- O fundo animado podia ficar cinza e parado de vez quando o celular tirava a placa de vídeo do app (por exemplo, depois de um tempo no fundo). Agora o TrackPort cria o fundo de novo, com as cores da capa, assim que o app está na tela; se isso se repetir várias vezes seguidas, fica o fundo simples nas cores do tema.
- No celular, trocar de música arrastando o CD no **Tocando agora** ficou mais fluido: a música troca enquanto o CD está fora da tela e ele volta já com a capa nova, assim que ela fica pronta, sem dar a volta de 360° na sua frente. Passar uma faixa no fim dessa volta (depois de um toque em próxima, por exemplo) também não faz mais a capa nova aparecer de repente: ou ela troca fora da tela, ou ganha a volta dela. No modo economia, a capa parada também volta só depois de a nova estar carregada.
- No Android, com a internet lenta, o app chegava a travar por até 8 segundos enquanto procurava versão nova: a música não passava para a próxima, os botões não respondiam e o fundo e o CD ficavam parados ou cinza. A busca agora corre por fora e a tela segue respondendo enquanto ela espera.
- O CD do **Tocando agora** às vezes sumia e não voltava, quando o celular tirava a placa de vídeo do app (por exemplo, depois de um tempo no fundo). Agora o TrackPort cria outro CD assim que o app está na tela; se isso se repetir várias vezes seguidas, fica a capa simples.

## [0.5.0] - 2026-12-11

### Adicionado

- **Modo economia** em **Ajustes > Geral**, para gastar menos bateria no celular e no notebook. Com ele ligado:
  - o fundo fica parado nas cores do tema, sem a seda em movimento;
  - o **Tocando agora** e o mini player mostram a capa quadrada e parada no lugar do CD;
  - os cartões perdem o desfoque do vidro e ganham um fundo translúcido simples;
  - o fundo que reage à música fica desligado.

  Ele começa desligado e muda na hora, sem recarregar. Vale no navegador, no Windows e no Android.
- O TrackPort passa a ser publicado no PyPI a cada versão, com o mesmo pacote da release: dá para instalar com `uv tool install trackport --with "yt-dlp[deno]"`, o mesmo que a linha do site faz (o ffmpeg precisa estar instalado).

### Mudado

- O APK do Android também sai na release com nome fixo, `TrackPort-android.apk`: o botão **Baixar APK** do site e o link do README baixam o arquivo direto, sem passar pela página da versão.
- O app abre mais rápido, principalmente no celular. O TrackPort guarda o que já leu de cada música e, na abertura seguinte, só confere se o arquivo mudou, em vez de ler as tags de todas; quando precisa ler, lê cada arquivo uma vez só (antes eram duas). No Android, o servidor também começa a subir antes, junto com a tela. Num celular intermediário com 272 músicas, a tela aparece em 3,9 s em vez de 4,4 s e a biblioteca chega 1,5 s antes. No computador, a primeira listagem caiu de cerca de 400 ms para 100 ms.
- No computador, o TrackPort agora baixa até 8 músicas ao mesmo tempo (eram 4), conforme o processador. Num PC de 22 processadores, uma lista de 12 músicas levou cerca de 3/4 do tempo. No Android continuam 4, e a opção `-j` segue valendo.
- Enquanto umas músicas baixam, o TrackPort já procura as próximas, em vez de procurar cada uma só quando chega a vez dela. As listas terminam um pouco antes (de 2 a 4% nas medidas), com o mesmo áudio de antes.
- Uma música que já está na biblioteca é reconhecida mesmo que o arquivo tenha outro nome, pelo código gravado nele (Spotify, ISRC ou vídeo do YouTube). Antes, se o título mudasse na origem (um "- Remaster" a mais, por exemplo) ou você renomeasse o arquivo, o TrackPort a procurava de novo e podia baixar outra cópia ou pedir para você conferir.
- O app gasta menos e trava menos ao tocar, rolar e abrir o **Tocando agora**, principalmente no celular:
  - o fundo em movimento deixa de atualizar a página entre um passo e outro da seda. No celular, com a música pausada, a página passou de 41 para 20 atualizações por segundo;
  - na troca de música, a capa é preparada em segundo plano, sem travar a tela. Com o **Tocando agora** aberto, a próxima música aparece em 66 ms em vez de 137 ms no celular;
  - rolar a **Biblioteca** e sair do topo de uma lista não recalcula mais a lista inteira. Com o processador desacelerado 4×, sair do topo caiu de 19–32 ms para 1–3 ms, e a rolagem ficou sem quadros travados;
  - abrir e fechar o **Tocando agora** não mede mais a página no meio da animação, o que forçava a página a se recalcular duas vezes;
  - fechar o **Tocando agora**, abrir um menu ou mostrar um aviso não recalcula mais o estilo da página inteira. Duas regras de estilo (a dos avisos de um download e a da linha de atualizar pelo terminal, nos **Ajustes**) faziam o navegador refazer os ~1.000 elementos da tela toda vez que algo entrava ou saía dela; no fim do fechar eram 42–86 ms com o processador desacelerado 4×.
- O README ganhou uma versão em inglês, que é a que o GitHub mostra primeiro, com um seletor de idioma no topo. A **Ajuda** do app e o link do site continuam abrindo a versão em português.

### Corrigido

- Celular: o play da tela de bloqueio volta a tocar na hora, mesmo com a música pausada há mais de um minuto e a tela apagada. Antes, o comando só valia ao desbloquear: escondida e sem som, a página do app ficava congelada pelo Android System WebView e o player esperava por ela. Agora, ao receber um comando de mídia, o app acorda a página por um instante; pausada, ela continua congelada e não gasta bateria.
- Celular, tema claro: não aparece mais uma faixa escura em volta da barra de baixo e embaixo dela. Com o fundo conforme a música, a seda é a escura em qualquer tema, e o véu claro parava no topo da barra. Agora o véu continua em volta dela, e só o vidro da barra fica sem ele.
- Celular: na **Biblioteca**, o seletor **Todas** ao lado de **Músicas** quase não se lia. O texto apagado ficava sobre a pílula de destaque, que é clara no tema escuro e escura no claro. Agora ele mostra só o nome e a seta, sem a pílula.
- Celular: a tela **Início** não corre mais para o lado ao arrastar o dedo na horizontal. A estante **Baixadas há pouco** passava 14 px da borda, e isso deixava a tela inteira deslizar.

## [0.4.0] - 2026-12-09

### Adicionado

- Pelo terminal (`trackport`, com a interface no navegador), o TrackPort também avisa quando sai versão nova: no terminal ao abrir e na interface ao abrir e a cada 12 horas, com a linha que atualiza pronta para copiar. Ele só consulta as versões no GitHub, sem baixar nem rodar nada, e o aviso desliga em Configurações, como no app.
- Letras: a tela da letra mostra de onde ela veio e ganhou o botão **Buscar na outra fonte**, que troca pela letra da outra fonte. Serve, por exemplo, quando a letra é de outra gravação e o tempo não bate. Um `.lrc` antigo ou feito à mão só é trocado depois de confirmar.
- No computador (navegador e app do Windows), **Ctrl+K** (⌘K no Mac) abre uma busca de músicas, playlists, telas e ações, e soltar um link ou uma lista de músicas na janela começa o download, como colar no campo do Início. Os atalhos também são novos: ← e → agora trocam de música, e Shift+← e Shift+→ andam 5 s.

### Mudado

- Letras: a busca agora começa pelo YouTube Music, pelo vídeo de onde o áudio veio, e só o id desse vídeo é enviado. Assim a letra vem com o tempo da própria gravação baixada. O LRCLIB, que recebe o artista, o título, o álbum e a duração, só é consultado quando o YouTube Music não tem a letra com tempo ou quando a música não tem esse id (arquivos antigos e áudios do SoundCloud). As letras já salvas não mudam.
- Títulos do YouTube Music escritos em dois idiomas (como "メフィスト - Mephisto") agora são reconhecidos, e mais músicas japonesas, coreanas e chinesas são baixadas sem pedir conferência.
- Listas do Deezer: quando a busca pelo nome não acha a música certa, o TrackPort procura pelo código ISRC da gravação no YouTube Music.
- Downloads do YouTube mais rápidos, principalmente no Android: o áudio vem primeiro por um cliente do YouTube que não pede o desafio JavaScript, que no celular gastava de 16 a 19 segundos de processador por música. O MP3 sai idêntico ao de antes (o mesmo áudio de origem, opus); se esse caminho não servir para algum vídeo, o download segue pelo de sempre. Vale para links, lista colada e troca de áudio.
- Interface com cara de app, primeira parte (vale no navegador, no Windows e no Android): títulos de tela maiores (**Biblioteca**, **Downloads** e **Ajustes**, que antes se chamava Configurações), tempos, tamanhos e contagens na fonte normal com algarismos de mesma largura, e uma linha de música mais alta, sem o número da faixa: a capa é maior, a música que toca ganha fundo suave e barras sobre a capa (paradas quando pausa) e o ⋮ tem 44 px. Os filtros viram chips de 34 px com o escolhido em contraste forte (claro no tema escuro, escuro no tema claro), no lugar do amarelo, e a contagem aparece depois do nome ("Todas 8"). No tema claro, o texto de destaque passa a ser um âmbar fixo (`#8a5a00`), com contraste de 5,2:1 sobre o fundo claro.
- App do Android: a interface passa por trás da barra de status e da barra de navegação, o **Tocando agora** usa a tela inteira (as barras voltam deslizando da borda), e no celular o app fica sempre em pé; em tablet continua girando com o aparelho.
- Celular (até 860 px) com a interface refeita: o mini player e as abas ficam num vidro só embaixo, com um ponto quando há download; o título grande vira uma barra fina ao rolar e a busca abre pela lupa. A **Biblioteca** tem uma estante de playlists com capas, o **Início** tem **Colar** e **Baixadas há pouco**, os **Downloads** mostram o resumo da fila e os **Ajustes** ficam em quatro abas.
- Gestos no celular: as folhas e o **Tocando agora** fecham arrastando para baixo, o mini player e o CD trocam de música deslizando para o lado, deslizar uma música para a direita a coloca para tocar a seguir, segurar abre o menu e o voltar do Android fecha uma camada por vez.
- Computador com a interface refeita: lateral com busca e playlists, o player num painel à direita (em janelas com menos de 1200 px ele vira um mini player), **Biblioteca**, **Início**, **Downloads**, **Ajustes** e o **Tocando agora** em tela cheia redesenhados, e janelas, avisos e menus no vidro novo.
- No computador, ← e → agora trocam de música; Shift+← e Shift+→ andam 5 segundos.

### Corrigido

- App do Windows e do Android: depois de atualizar, a janela podia abrir só com o fundo, sem a interface, até ser fechada e aberta de novo. Ela reaproveitava a página da versão anterior, guardada pelo navegador da janela. Agora a página é conferida a cada abertura e cada versão abre um endereço próprio.
- App do Windows: baixar músicas não abre mais janelas de terminal. A medição do volume de cada faixa chamava o ffmpeg sem esconder a janela.
- Tema, fundo, volume, player e menu não voltam mais ao padrão quando o app abre em outra porta. Isso acontecia no Android a cada abertura do app (inclusive depois de atualizar) e no computador quando a porta 8765 estava ocupada. As preferências da interface agora também ficam guardadas na pasta de dados do TrackPort.

## [0.3.3] - 2026-12-08

### Corrigido

- Colar uma lista de músicas do Spotify no campo da aba **Downloads** (copiada de uma mensagem, por exemplo, com um link por linha) dava **Erro 422**: o campo juntava as linhas num link só. Agora ele entende a lista como o campo do Início, mostra quantas músicas vieram e abre a confirmação. E um pedido que o TrackPort recusa mostra **Pedido inválido** em vez do código do erro.

## [0.3.2] - 2026-12-08

### Adicionado

- Aviso de versão nova no app instalado (Windows e Android): um cartão no canto da tela, acima do player, diz que há uma versão, leva às novidades e atualiza pelo botão **Atualizar**, com o andamento do download no próprio cartão. O app procura sozinho 8 segundos depois de abrir e a cada 12 horas; em Configurações > Sistema, a opção **Avisar quando houver versão nova** (ligada por padrão) desliga essa busca, e o botão **Procurar atualização** segue valendo.
- Ao importar um link do YouTube de uma música que está dentro de uma playlist ou de um Mix (`watch?v=...&list=...`), o TrackPort pergunta antes se você quer só a música ou a lista inteira.
- YouTube: links de Shorts (`youtube.com/shorts/...`) viram o vídeo, e páginas de álbum do YouTube Music (`music.youtube.com/browse/MPREb_...`) agora funcionam como playlist.
- Links curtos do Spotify (`spotify.link/...`, os que o app do celular compartilha) e endereços no formato `spotify:playlist:ID`, `spotify:album:ID` e `spotify:track:ID` agora são aceitos.

### Mudado

- Tema claro e escuro também com o **Fundo conforme a música** ligado: o botão de tema volta a funcionar nos três modos. A seda continua igual em qualquer tema; no claro, só os painéis viram vidro claro, com texto escuro, e a camada de leitura clareia o vidro em vez de escurecer, na medida para o texto mais apagado ler a 4,5:1 sobre o ponto mais escuro da capa. O Tocando agora, que fica direto sobre a seda, mantém as cores do escuro.

### Removido

- A sessão do navegador para o YouTube saiu: a aba "YouTube Music" em Configurações, a opção "Curtidas do YouTube Music" em Início e a opção `--youtube-cookies` da linha de comando. O TrackPort não lê mais cookies de navegador. Para baixar as suas curtidas, coloque as músicas numa playlist "Não listada" no YouTube e cole o link dela. Uma configuração antiga salva no `settings.json` é ignorada.

### Corrigido

- Biblioteca: com o aleatório ligado, o botão **Tocar** de uma playlist (ou das Favoritas, Recentes e Mais tocadas) começava sempre pela primeira música da lista e só embaralhava o resto. Agora a primeira também é sorteada. Tocar uma música da lista continua começando por ela.
- Mensagens de erro de link mais claras, em português: playlist privada, apagada ou link incompleto no YouTube e no Deezer, link curto expirado, páginas de artista, canal ou podcast (que não são playlist, álbum ou faixa) e sites que o TrackPort não aceita.
- Playlists do YouTube e do YouTube Music com vídeos removidos ou privados davam erro na conferência. Agora esses vídeos ficam de fora da lista.
- Playlists do Deezer com mais de 400 faixas vinham cortadas nas 400 primeiras, sem aviso. Agora a lista vem inteira.

### Segurança

- Links do YouTube: o endereço inteiro (esquema, host e caminho) é conferido antes de chegar ao yt-dlp, e a leitura da lista usa só os extratores do YouTube. Antes, o texto de um link do YouTube no meio de outro endereço aceito bastava para o yt-dlp abrir esse endereço.

## [0.3.1] - 2026-12-08

### Adicionado

- App para Android na release: `TrackPort-0.3.1-android.apk`, com o `.sha256` ao lado, para celulares com Android 11 ou mais novo e processador de 64 bits (arm64). A primeira instalação é à mão, pelo arquivo (o Android pede para liberar a instalação desta fonte); depois o app se atualiza por **Configurações > Sistema > Procurar atualização**. Todas as versões saem assinadas com a mesma chave, e o workflow confere o certificado antes de publicar. A 0.3.0 saiu sem o APK: a conferência do certificado não reconheceu a saída da versão nova do `apksigner` no GitHub, e agora usa uma versão fixa.

## [0.3.0] - 2026-12-08

### Mudado

- No celular, com o Tocando agora aberto, a seda do fundo e o CD são desenhados num worker, fora da thread da página, que deixa de acordar a cada quadro: gasta menos processador tocando, com o mesmo visual.
- A imagem Docker passa a usar o Python 3.15.

### Segurança

- App para Android: o APK deixa de levar o brotli 1.1.0, que tem falhas no descompressor (escrita fora dos limites e travamento na descompressão: GHSA-9v8h-qqgm-4m35 e GHSA-2qfp-q593-8484). Ainda não existe versão corrigida compilada para Android, e o yt-dlp funciona sem ele: só deixa de pedir respostas comprimidas em brotli e recebe em gzip.

## [0.2.1] - 2026-12-08

### Adicionado

- Instalação com uma linha, copiada do site: `irm https://1kibe.github.io/trackport/instalar.ps1 | iex` no PowerShell do Windows, ou `curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh` no Terminal do macOS e do Linux. O script instala o que faltar (o uv e o FFmpeg), baixa o pacote Python da última release, confere o SHA-256 publicado junto e instala o comando `trackport` com o Deno do PyPI ao lado, sem precisar clonar o repositório nem ter o Node.js. No Windows, o comando já funciona na mesma janela. A release passa a trazer esse pacote, com a interface já compilada. O site mostra a linha do sistema de quem visita, com uma aba para o outro.
- Configurações reconhece o runtime JS instalado ao lado do Python do TrackPort (o Deno do PyPI), onde o yt-dlp também o procura.

## [0.2.0] - 2026-12-08

### Adicionado

- Atualização pelo app do Windows: em Configurações > Sistema, **Procurar atualização** acha a versão nova na última release, baixa o instalador, confere o tamanho e o SHA-256 publicados junto e instala por cima, sem perguntar de novo; o TrackPort fecha e abre sozinho. Com músicas baixando, a instalação espera elas terminarem. Rodando pelo código, só avisa que há versão nova. A release passa a receber também o APK assinado, que o botão **Atualizar** do Android usa.

## [0.1.0] - 2026-12-07

### Adicionado

- Linha de comando `trackport` para baixar playlists, álbuns e faixas do Spotify, Deezer e YouTube Music em MP3, com tags ID3 e capa.
- Spotify pela página pública, sem credenciais nem login: playlists, álbuns e faixas, até 100 músicas por playlist.
- Capa por faixa nas playlists do Spotify lidas pela embed (oEmbed, 640 px) e capa quadrada do álbum para faixas vindas do YouTube.
- Node.js e Bun aceitos como runtime JS do yt-dlp, além do Deno.
- Imagem Docker e `compose.yaml`.
- Interface visual: `trackport` sem link sobe um servidor local em `127.0.0.1:8765` e abre o navegador. Importa o link, mostra o progresso de cada faixa em tempo real e permite pausar, continuar, cancelar e abrir a pasta. Tema claro e escuro, layout para celular e instalação como app (PWA).
- Vidro líquido nos painéis da interface, com a lente do liquidGL (MIT): o miolo amplia o fundo, a borda refrata com separação de cores (no estilo da demo chromatic-aberration), o vidro é limpo, sem fosco, e painéis dentro de painéis (campo de link, cartão do menu, item ativo) refratam o vidro de fora. Perto do ponteiro, o vidro escorrega alguns pixels com o movimento e volta devagar (só com mouse e caneta; desligado com movimento reduzido). Desenhado no mesmo shader do fundo (WebGPU, com versão em WebGL). `?render=webgl` ou `?render=css` na URL força um modo.
- Capas das faixas do Spotify aparecem na interface logo que a lista é lida, não só depois do download.
- Biblioteca: as músicas ficam por padrão na pasta Músicas do sistema, em `TrackPort/` (Windows, macOS e Linux), com `Todas as músicas/` guardando cada faixa uma vez e uma pasta por playlist com links físicos para ela (cópia se o link não for possível) e uma lista `.m3u8` na ordem da playlist. Faixas repetidas entre playlists não são baixadas de novo, e pastas de playlist antigas entram em "Todas as músicas" sozinhas.
- Tela Biblioteca na interface: todas as músicas e cada playlist, com capa, busca e botão para abrir a pasta.
- Player rápido na Biblioteca: clique numa música (ou em Tocar) e ela toca do próprio computador, com fila na ordem da lista, barra de progresso, volume, espaço para pausar e controles do sistema (teclas de mídia, central de mídia do Windows, tela bloqueada do celular).
- Atualizar playlist: em Biblioteca (ou colando o link de novo), o TrackPort compara a playlist na origem com a pasta e mostra quantas entraram, quantas falharam da outra vez e quantas saíram, e pergunta se tira essas da pasta da playlist (continuam em "Todas as músicas"). As faixas não encontradas aparecem na playlist com o botão Tentar de novo. O link de origem e as falhas ficam num `.trackport.json` na pasta da playlist.
- Lista colada do Spotify, sem o limite de 100: copie a lista no app do Spotify (`Ctrl+A` e `Ctrl+C`) e cole no Início, ou abra um arquivo `.txt`. Serve para playlists grandes, privadas e as Curtidas, sem login e sem Premium. Só os links de música são aproveitados, e o endereço lido é montado com o código de cada uma (nada do que foi colado é acessado); até 10.000 músicas e 1 MB de texto. A leitura usa a página pública de cada música, duas por vez, com pausa compartilhada quando o Spotify recusa, e para depois de 10 bloqueios seguidos; dá para pausar e cancelar. O que já foi lido fica em `spotify_tracks.json` na pasta de dados, e colar de novo lê só as novas. Músicas não lidas aparecem com Tentar de novo e nunca viram remoção; as que saíram da lista só saem da playlist com confirmação, neste computador. Rotas `POST /api/lists`, `/api/jobs/{id}/retry` e `/api/jobs/{id}/remove-missing`.
- Guias do Spotify na tela, escolhidos pelo código do erro: playlist que parece privada (com Tentar de novo e Prefiro colar a lista, e o lembrete de voltar a deixá-la privada quando tudo terminar), playlist que voltou a ser privada, link que chega a 100 músicas (escolher antes de baixar) e o guia compacto para copiar a lista no computador e no celular.
- Favoritas sem link: em Início, "Não tem um link? O que você quer baixar?" com Curtidas do Spotify e Playlist grande ou privada (as duas abrem o guia da lista colada), favoritas do Deezer (pelo link do perfil público, sem login) e curtidas do YouTube Music. Essa última usa a sessão do navegador escolhido em Configurações (ou `--youtube-cookies`), só para listar as faixas, desligada por padrão e nunca com a interface exposta à rede.
- App para Windows: instalador que traz o ffmpeg, o runtime JavaScript do yt-dlp e a interface, sem precisar de Python nem Node. Abre numa janela própria (Edge WebView2); fechar a janela encerra o TrackPort e, com download em andamento, pergunta antes. Montado e publicado nas releases pelo GitHub Actions. `trackport --app` abre a mesma janela pela linha de comando.
- App para Android (Android 11 ou mais novo, 64 bits): o mesmo TrackPort do computador num APK, com o servidor Python e a interface numa tela própria, sem navegador. Baixa com a tela apagada e com o app em segundo plano, toca com a tela apagada, com capa e botões na notificação e na tela de bloqueio, e aparece no **Compartilhar** do Android para links do Spotify, Deezer e YouTube Music. As músicas ficam em `Música/TrackPort`, onde os outros players do celular também as encontram, e cada playlist é um `.m3u8`; favoritas, reproduções e a fila Conferir ficam na área interna do app. O servidor só atende quem tem o token criado a cada abertura, para nenhum outro app do celular usá-lo. Traz um ffmpeg próprio (LGPL) e o QuickJS. Trocar o áudio de uma música e analisar o volume das antigas ficam desligados no Android por enquanto. O APK é montado pelo GitHub Actions e anexado às releases, assinado e com o SHA-256; o botão **Atualizar** baixa a versão nova, confere o SHA-256 e abre o instalador.
- Player completo: aleatório, repetir, fila editável (arrastar, tirar, tocar a seguir, adicionar), continuar de onde parou, atalhos de teclado, timer para dormir, favoritas, recentes e mais tocadas, playlists na barra lateral e tocar direto dos Downloads.
- Tela Tocando agora com um CD holográfico em shader (vgpu): capa impressa girando, inclinação pelo ponteiro, difração de arco-íris que segue a luz e o lado de dados ao clicar, com a posição do "laser" na música. Na troca de música o disco dá uma volta e troca a impressão de costas. Sem WebGPU, um CD em CSS.
- Cartão Tocando agora na lateral direita (telas largas), com a prévia da letra na cor da capa.
- Letras sincronizadas pelo LRCLIB, salvas em `.lrc` ao lado do MP3 para funcionar sem internet.
- Tamanho de cada playlist na barra lateral, ao lado da quantidade de músicas (por exemplo, `94 · 1,4 GB`).
- Mini player por cima das outras janelas, no app do Windows e no Chrome/Edge (Picture-in-Picture).
- Som: volume igualado (ReplayGain medido pelo ffmpeg), transição sem pausa ou crossfade, equalizador e fundo que reage ao grave.
- Cores do fundo em Configurações: Original, Oceano, Floresta, Pôr do sol ou cores próprias (Personalizada), separadas para o tema claro e o escuro. As combinações prontas mantêm as cores vivas e nunca mostram aviso; a Personalizada avisa quando a leitura pode piorar. No app do Windows, a barra de título acompanha a cor Base no tema escuro (a Original e o tema claro ficam como antes), e o mini player, no app e na janela flutuante do Chrome/Edge, usa as cores escolhidas. A tela de abertura continua fixa.
- Pasta das músicas configurável em Configurações, com o seletor de pastas do sistema; `-o` na linha de comando continua valendo para aquela execução.
- Escolha do áudio com conferência: o TrackPort compara título, artista, canal e duração de cada resultado. Só baixa sozinho o que é certo; quando há dúvida, a música fica **Para conferir** (sem baixar nem entrar na biblioteca) e as outras seguem. Até 5 opções (até 10 com "Mostrar mais"), mais o que você buscar à mão ou colar como link, ou decidir depois; a escolha é lembrada. Uma busca que falha por inteiro faz a faixa falhar em vez de ser dada como não encontrada.
- Trocar o áudio de uma música já baixada, com opções, busca e link, só no computador onde o TrackPort está aberto. O áudio novo é preparado antes de mexer em qualquer arquivo e, se algo falhar, tudo volta. Só troca as cópias que são o mesmo arquivo; nome igual com conteúdo diferente e links simbólicos ficam como estão. Título, capa, letra, `.lrc`, nome, favoritas, histórico e posição na playlist não mudam. **Depois de uma troca conferida (hashes do áudio novo em todas as cópias), o áudio antigo é apagado de vez, sem Lixeira, e não dá para recuperá-lo.** Com qualquer dúvida ele fica na pasta `.trackport-audios-antigos` (uma subpasta por troca), que a interface abre por `POST /api/library/open-old-audios`. Se o programa parar no meio de uma troca, a abertura seguinte desfaz o que ficou pela metade, só nas cópias que ainda têm exatamente o áudio novo; uma música apagada depois de uma troca nunca volta.
- Músicas já baixadas com a duração diferente da origem (mais de 3 s) aparecem na conferência da playlist; dá para conferir ou dizer que está certa (o aviso só volta se o áudio do arquivo mudar). Nunca troca sozinho.
- Telas da escolha e da troca de áudio: aviso "N músicas esperam sua escolha" com **Conferir** em Downloads e na Biblioteca, contagem no menu lateral e na barra do celular, janela **Qual é o áudio certo?** (uma música por vez, até 10 opções, **Ouvir**, busca e link, **Decidir depois**), **Trocar áudio** e **Detalhes da música** no menu da música, e músicas com duração diferente (**Conferir** e **Está certa**) ao atualizar uma playlist. O player para e solta a música antes de trocá-la e não a toca até a troca terminar; depois, o endereço do áudio muda para nunca usar o arquivo antigo do cache do navegador.
- Origem gravada em cada MP3: de qual serviço (Spotify, Deezer ou YouTube) e qual código a música veio, e, do áudio baixado, o vídeo, o título, o canal, a duração, se o canal é o do artista e se a escolha foi sua. Detalhes da música pela API (`/api/library/song/{id}`) e resumo do áudio nas músicas concluídas dos downloads. Músicas baixadas antes não têm esse registro e aparecem como "Não registrada". O MP3 não guarda o link colado.
- Tirar da playlist uma música que saiu da origem não apaga mais um arquivo só porque há outro com o mesmo nome em "Todas as músicas": se o áudio for diferente, ele fica na playlist.
- **Excluir playlist** no menu ⋯ da playlist aberta, só no computador onde o TrackPort está aberto. A janela mostra antes o que vai acontecer e oferece duas opções: só a playlist (as músicas continuam em "Todas as músicas"; a que só estava nela entra lá antes) ou a playlist e as músicas que só estão nela, com as letras. Ficam as favoritas, as que estão em outra playlist (mesmo nome, mesmo arquivo ou mesmo código de origem) e as que têm outro áudio com o mesmo nome; na dúvida, a música fica. A segunda opção só roda com tudo parado (downloads, escolhas e trocas de áudio), e o que começar durante ela espera. Tudo vai para a Lixeira do sistema, nunca é apagado de vez: antes, um link físico de segurança guarda cada arquivo, e se o sistema apagar algo em vez de mandar para a Lixeira, o arquivo volta e o TrackPort avisa. O TrackPort recusa, sem tentar, o que não dá para garantir: Lixeira que apaga de vez ou pequena demais, disco sem NTFS no Windows, outro disco, links e caminhos longos demais. Se o programa fechar no meio, a próxima abertura resolve as sobras e mostra um aviso. O espaço só é liberado ao esvaziar a Lixeira. Rotas `POST /api/playlists/delete/preview` e `POST /api/playlists/delete`.
- Link de antes da lista colada: quando uma lista colada passa a atualizar uma playlist que veio de um link do Spotify, Deezer ou YouTube Music, o link antigo fica em `previous_source` no `.trackport.json`, só como registro (nada é baixado nem lido dele), e continua lá nas atualizações seguintes. Na Biblioteca, a playlist aberta mostra "Antes vinha deste link" com **Copiar link**.
- **Fundo conforme a música** em Configurações > Cores do fundo: Desligado (padrão), Cores da capa (a seda ganha a paleta tirada da capa) ou Capa na seda (as dobras da seda deformam a capa, com controle de intensidade). Vale para o app inteiro, em WebGPU e WebGL. A troca de música passa de uma capa para a outra em 0,8 s (na hora com movimento reduzido). Sem música aberta fica a capa da última que tocou, guardada no navegador; se ela saiu da biblioteca, volta a seda de sempre. Uma camada de escurecimento, calculada pela claridade da capa, mantém o texto legível. Com a opção ligada a interface fica no tema escuro e o botão de tema fica desativado; ao desligar, volta o tema escolhido. A capa usada é a que o player já carrega, sem pedido novo de rede.
- Site do projeto em https://1kibe.github.io/trackport/: a capa da música na seda, o CD e o vidro, e os caminhos para baixar e usar pela linha de comando. Publicado pelo GitHub Actions a cada mudança em `site/`.
- Áudio do SoundCloud quando o YouTube Music não tem a música: o YouTube Music continua vindo primeiro, e o SoundCloud só é buscado (pelo yt-dlp, sem conta e sem cookie) quando nenhum resultado dele é certo. As regras são as mesmas (título, artista, duração até 3 s); "publicado pelo artista" é o perfil que publicou a faixa. Uma faixa certa do SoundCloud é baixada sozinha, no melhor formato que ele oferece, quando todas as buscas do YouTube Music responderam (se alguma falhou, ela vai para **Para conferir**); na dúvida, as opções dos dois serviços aparecem juntas em **Para conferir**, cada uma dizendo de onde vem. A prévia de 30 s das faixas Go+ nunca é baixada: é recusada na busca e conferida de novo depois do download.
- **Escolher o áudio** para músicas não encontradas, em Downloads (na lista do download) e na Biblioteca (no aviso das faixas que não foram baixadas). Abre a janela **Qual é o áudio certo?** para buscar com outras palavras ou colar um link, com **Ouvir** e **Decidir depois**; o áudio escolhido é baixado, entra na playlist e fica lembrado. Rotas `POST /api/jobs/{id}/tracks/{n}/choose` e `POST /api/library/failed/choose`.
- Link do SoundCloud na escolha e na troca de áudio: só links de uma faixa, `https://soundcloud.com/<artista>/<faixa>` (também com `www.` ou `m.`). Links com usuário, senha ou porta, playlists (`/sets/`), perfis, links encurtados e outros endereços são recusados, e o endereço aberto é montado de novo só com o artista e a faixa. A busca à mão e a troca de áudio também procuram no SoundCloud, com o texto digitado e, se ele tem partes entre parênteses ou colchetes, também sem elas.
- O serviço do áudio fica gravado: tag `TRACKPORT_AUDIO_SERVICE` (`youtube_music` ou `soundcloud`) no MP3, e o serviço junto de cada escolha lembrada. **Detalhes da música**, as opções e a linha "Áudio:" dos downloads dizem se o áudio veio do YouTube Music ou do SoundCloud, e **Ouvir** e **Abrir** levam ao serviço certo. Músicas e escolhas de antes, sem o serviço, continuam valendo como YouTube Music.

### Alterado

- Fundo conforme a música vem ligado por padrão, em Capa na seda (80%): quem nunca escolheu passa a ver a capa da música que está tocando no fundo; antes da primeira música fica a seda de sempre. Com isso o app abre no tema escuro e o botão de tema fica desativado até desligar a opção. Quem já tinha escolhido Desligado continua assim.
- Fundo conforme a música, Tocando agora: no lugar das manchas escuras atrás do texto e dos ícones (que numa capa branca viravam borrões), cada letra e cada ícone ganha uma sombra fina que acompanha a própria forma; a capa fica limpa e o vidro da letra não muda. Desligado não muda nada.
- Fundo conforme a música, Capa na seda: com a intensidade da capa perto do máximo (de 80% a 100%) a capa aparece quase como ela é, com a sombra da seda bem mais fraca e as dobras deformando menos a imagem; até 80% o visual continua o mesmo. A camada de leitura deixou de escurecer o fundo inteiro (uma capa branca virava cinza): ela agora escurece só o vidro dos painéis e ganha uma mancha suave atrás do texto que fica direto no fundo (Tocando agora: título, controles, letra e ícones). Desligado não muda nada.
- Tocando agora: saiu o botão de parar e fechar o player (o quadrado vazio parecia "ampliar" e fechava tudo). O player continua se fechando pelo X da barra de baixo.
- Lista colada: o guia (Início, computador, celular e "Precisa de ajuda?"), o README e os avisos dizem para copiar no **app do Spotify instalado no computador** e avisam que, pelo navegador, `Ctrl+A` copia a página inteira, sem os links das músicas (e `Shift`+clique também não traz a lista). Quando o texto colado não tem nenhuma música mas parece o texto da página do Spotify (várias linhas com palavras do menu, como "Início", "Buscar" e "Sua Biblioteca", ou durações como `3:41`), aparece um aviso próprio (`list_page_text` na API) em vez de "Não encontramos músicas do Spotify". Isso vale mesmo quando a página traz um link de playlist no rodapé (no campo do Início, ele não começa a baixar essa playlist). O texto com músicas segue como antes, e um link de playlist sozinho continua funcionando.
- A API do Spotify foi removida, junto com as credenciais, o login e a configuração na interface. Os links públicos continuam funcionando (até 100 músicas por playlist). Playlists privadas precisam ficar públicas até o download terminar, ou entram pela lista colada, assim como as Músicas Curtidas, que não são mais lidas pelo link. Na primeira vez que esta versão abre, ela apaga `spotify_app.json` e `spotify_token.json` da pasta de dados (`~/.cache/trackport` ou `TRACKPORT_CACHE`); as playlists que você já baixou continuam na Biblioteca. Saíram também as opções `--spotify-api`, `--no-spotify-api`, `--spotify-login` e `--no-browser`, as variáveis `SPOTIFY_*` e a porta 8888 do Docker.
- A pasta padrão deixou de ser `./Downloads` e passou a ser `Músicas/TrackPort`.
- Vários artistas ficam separados por ", " na tag de artista (antes, "/").
- Logo nova: um pendrive com o play e o plugue de fone. É preta no repositório, nos ícones e no tema escuro, e amarela no tema claro. Nos tamanhos pequenos, o desenho é mais simples.
- A interface aparece de uma vez quando o fundo com o vidro está pronto.
- API local (FastAPI) com eventos em tempo real (SSE), usada pela interface.
- Opções `--host`, `--port`, `--no-open` e `--allow-host` para a interface.
- A interface é compilada sozinha a partir do código-fonte na primeira execução e quando o código dela muda (num `git pull`, por exemplo). As telas anteriores só saem quando as novas estão prontas. Isso acontece se o Node.js estiver instalado; a imagem Docker e o pacote já vêm com ela pronta.
- Site mais leve, com o mesmo visual. A seda anda a 30 quadros por segundo (em escala menor nas telas de toque) e o véu escuro é desenhado junto com ela. O brilho do CD virou um gradiente fora do CD, e o CD passou a ser desenhado pela GPU numa camada só; sem WebGL2, o CD de antes continua valendo. A capa na seda não serrilha mais onde a dobra comprime a imagem. Num celular intermediário (Redmi Note 12), o topo foi de 15 para 36 quadros por segundo parado e de 12 para 25 rolando; o fim da página, de 9 para 32 e de 5 para 25.
- App mais leve e nítido, com o mesmo visual. O vidro dos painéis passou a desenhar a cor da seda e a capa numa resolução maior (0,6 pixel por px de CSS nas telas de toque e 1 no computador, contra 0,5), e a seda só é refeita no ritmo dela. A capa na seda e no CD ganhou mipmaps e não serrilha mais. A sombra de leitura do Tocando agora mantém o desenho, mas sem os quatro filtros encadeados que a GPU refazia a cada quadro. Num celular intermediário (Redmi Note 12), trocar de faixa com o Tocando agora aberto foi de 26 para 52 quadros por segundo, o Tocando agora parado de 46–53 para 60 e a biblioteca ficou em 58–59 (era 59–60). Sem WebGPU, o mesmo desenho sai em WebGL2; sem WebGL2 com ponto flutuante, o fundo fica em CSS.
- Rolar a lista no celular ficou leve: o vidro dos painéis não escorrega mais com o dedo, só com o mouse e a caneta. No toque, o dedo quase sempre está rolando a tela, e o vidro escorregando obrigava a GPU a redesenhar o vidro inteiro a cada quadro. Num celular intermediário (Redmi Note 12), rolar a biblioteca foi de 40–47 para 76–78 quadros por segundo (a tela vai a 120 Hz ao rolar), sem quadros lentos.
- O app gasta menos processador com a tela parada, com o mesmo visual. O fundo deixou de conferir os painéis a cada quadro da tela (120 por segundo num celular) só para ver que nada tinha mudado: entre um quadro e outro da seda ele dorme, e acorda na hora com toque, rolagem, animação ou mudança na tela. O vidro continua acompanhando os painéis quadro a quadro e a seda anda com os mesmos quadros por segundo. Num celular intermediário (Redmi Note 12), com o Início aberto e nada tocando, o app foi de 100% para 76% de um núcleo do processador.
- O ícone da música tocando, na lista, passou a andar no compasso da seda (20 quadros por segundo no celular e 30 no computador), sem obrigar a tela inteira a ser redesenhada a cada quadro só por ele. Com a seda parada (janela sem foco) ou sem GPU, ele anda sozinho como antes. Num celular intermediário (Redmi Note 12), tocando música com a biblioteca aberta, o app foi de 171% para 115% de um núcleo do processador e de 80 para 23 quadros desenhados por segundo.
- O CD do Tocando agora deixou de mandar trabalho à GPU com o disco parado. Antes, mesmo pausado e sem nada se mexendo, ele mandava 60 comandos vazios por segundo e pedia todos os quadros da tela. Agora ele desenha só enquanto algo se mexe (girando, desacelerando, virando, inclinando com o ponteiro ou trocando de capa) e dorme até o próximo toque, capa nova, play ou pausa. Tocando, ele continua com 60 quadros por segundo e o mesmo visual. Num celular intermediário (Redmi Note 12), com o Tocando agora aberto e a música pausada, o app foi de 100% para 62% de um núcleo do processador.
- Com a música pausada, o app deixou de processar silêncio. O equalizador seguia ligado depois da pausa e mantinha a saída de áudio do sistema rodando sem som. Agora ele é suspenso depois de 3 segundos pausado e volta antes do som sair, no botão, na notificação, nos controles do sistema e na troca de música. Pausar e voltar logo não mexe nele. Num celular intermediário (Redmi Note 12), com a música pausada, o app foi de 65% para 55% de um núcleo do processador na tela e de 22% para 2% no fundo.

### Corrigido

- Música falhando com o TrackPort em segundo plano no celular, enquanto outro app usa o processador: o áudio era processado em blocos de 3 ms, e um prazo perdido virava falha no som. Agora são blocos de 21 ms, com 256 ms de folga na saída, e a interface escondida só recebe o tempo da música a cada 5 s, sem se redesenhar à toa.
- Música sem capa quando só se sabia o título e o artista (por exemplo, a escolha feita a partir de um aviso de não encontrada antigo): agora ela ganha a capa do próprio áudio, a quadrada do álbum no YouTube Music ou a capa da faixa no SoundCloud (500 px). A troca de áudio de uma música sem capa também traz a do novo áudio.
- Janela de trocar o áudio: o áudio atual mostra só a duração, sem "Duração desconhecida" ao lado e sem os avisos de diferença; o aviso de que o áudio atual será apagado e o botão **Trocar áudio** só aparecem ativos com outro áudio escolhido. Nas outras opções, sem a duração da faixa para comparar, aparece só a duração do áudio.
- Celular: as abas de Ajustes ficam mais juntas em telas estreitas, e o campo de link de Downloads tem um texto que cabe ("Link de playlist, álbum ou faixa").
- **Detalhes da música** sem a origem gravada diz "O arquivo não diz de onde veio a música" (ou o áudio), sem supor que o arquivo é antigo.
- Troca de faixa com o fundo conforme a música: a sombra de leitura das letras e dos ícones não pula mais no fim. Entre capas parecidas, ela ficava parada durante a troca e mudava de uma vez depois que o vidro já tinha parado. Agora muda em poucos degraus iguais ao longo da troca, e o último cai antes do fim.
- Vidro dos painéis com o fundo conforme a música: a faixa colorida da refração, junto da borda dos cards, não sai mais em degraus. Ali a lente espreme o fundo, e a capa era lida com detalhe demais; agora ela é lida no nível de detalhe da leitura espremida, sem custo a mais.
- Aviso "faixa não foi encontrada" da playlist: ganhou o vidro com a borda holográfica dos outros cards (faltava a classe `pane`), um botão X para dispensar (fica gravado no `.trackport.json` da playlist e não volta ao recarregar; um novo erro de download mostra o aviso de novo) e, quando a música não existe no YouTube Music, um texto dizendo que Tentar de novo não resolve. Rota `POST /api/library/dismiss-failed`.
- Favoritas, reproduções e "Está certa": se o arquivo existe mas não dá para ler (em uso, sem permissão, corrompido), o TrackPort não o trata mais como vazio nem o sobrescreve; a gravação é recusada com um aviso e o arquivo fica intacto.
- "Analisar volume" não grava mais as tags direto no MP3: espera a trava da música, grava numa cópia conferida e a coloca pela troca segura de áudio (links físicos mantidos). Falha, queda ou troca de áudio no meio deixam o MP3 original inteiro.
- "Analisar volume" mantém a data do arquivo (último acesso e modificação), que a Biblioteca mostra como "adicionada": a música analisada não vai mais para o topo da lista. Se o sistema não aceitar a data de volta, o TrackPort só registra um aviso e o volume é gravado do mesmo jeito. A Biblioteca também passa a notar um arquivo trocado que ficou com a mesma data e o mesmo tamanho, para mostrar o volume novo.
- **Ouvir** na janela não tocava nenhuma opção: o processo que baixa a prévia terminava com um erro do Python ao sair, e o TrackPort mostrava "Não consegui preparar a prévia" mesmo com o áudio já baixado (e qualquer outro motivo, como a falta de internet, aparecia como essa mesma falha). Agora a prévia toca, e cada erro mostra o motivo certo. E, se o TrackPort parar de responder no meio, "Preparando…" não fica mais girando para sempre: em 75 segundos a tela avisa que a prévia demorou demais e oferece o YouTube Music.
- **Ouvir o áudio atual**, na janela Conferir, só aparecia depois que as opções carregavam, e sumia se elas falhassem ou se a duração precisasse ser conferida de novo. Agora o botão fica no cartão "Na sua playlist" (também em Trocar áudio) sempre que a música tem arquivo, só no computador onde o TrackPort está aberto, e divide a prévia com as opções: tocar um para o outro. Se o arquivo não tocar, o cartão diz por quê. Cada Ouvir pede o arquivo de novo: depois de uma troca, o navegador não toca mais o áudio antigo que tinha guardado.
- "O TrackPort prefere pular a baixar a música errada" não era bem verdade: ele podia baixar um resultado parecido com outro canal, outra versão ou palavras a mais. Agora só baixa o que é certo e espera a sua escolha nos casos de dúvida (nenhuma comparação é perfeita).
- A conversão para MP3 comprime o áudio de novo, com uma pequena perda que costuma ser difícil de notar; a documentação já não diz que o MP3 "preserva tudo" da fonte, e o TrackPort segue sem anunciar "320 kbps".
- Escolha da faixa não aceita mais um resultado em que nem o artista nem o título batem (antes podia baixar outra música com duração parecida); comparação ignora acentos e pontuação.
- A mesma música não é mais baixada duas vezes ao mesmo tempo (dois downloads, ou a mesma faixa repetida numa lista): um baixa e os outros esperam e usam o arquivo pronto. Quem espera ainda pode pausar e cancelar, e, se o primeiro falhar ou for cancelado, o próximo tenta.
- O MP3 só aparece com o nome final quando está pronto (áudio, tags e volume): o download trabalha numa pasta temporária `.trackport-tmp-*` e nunca sobrescreve um arquivo que já exista. Cancelar ou falhar um download não afeta outro, e as sobras de downloads interrompidos há mais de 24 h são apagadas.
- Gravações diferentes com o mesmo artista e título (versão ao vivo e de estúdio, com durações que diferem em mais de 5 s) ficam em arquivos separados, com a duração no nome, como `Artista - Título (4m12s)`. A mesma gravação com ids diferentes (single e álbum) continua sendo um arquivo só.
- Nomes muito longos (movimentos de obras clássicas) que só diferem depois de 120 caracteres não viram mais o mesmo arquivo: o nome novo termina com um código curto. Os arquivos que você já tem não são renomeados nem baixados de novo, e um arquivo antigo de nome cortado só é reaproveitado se for mesmo a mesma música.
- Um arquivo que só muda nas maiúsculas ou na forma como o acento foi gravado (comum no Linux e em arquivos vindos do macOS) é reconhecido com o nome que já tem, em vez de ser baixado de novo.
- Rodar a mesma lista de novo, em qualquer ordem, não muda nomes nem baixa nada; "Atualizar", a lista `.m3u8` e as faixas que falharam usam os mesmos nomes do download.
- Erro de encoding no Windows com a saída redirecionada para arquivo ou pipe.
- Nomes de arquivo reservados do Windows (`CON`, `NUL`, `COM1`…) e `%` no título não quebram mais o download.
- Bordas dos painéis de vidro mais regulares, com menos serrilhado nos cantos.
- Cantos dos painéis de vidro sem linhas: nem na diagonal, nem perto da borda da tela.

### Segurança

- Pedidos que chegam por um proxy reverso no próprio computador não usam a sessão do YouTube.
- Na rede ou por proxy, a lista de downloads e os eventos ao vivo mostram só o nome da pasta da playlist e de cada arquivo, sem o caminho completo do servidor (antes, só as configurações e a biblioteca escondiam).
- A API local só aceita os nomes de host esperados (contra DNS rebinding) e recusa escrita vinda de outra origem; na rede, exige `--allow-host`.
- Só são aceitos links do Spotify, Deezer e YouTube, e cada redirecionamento de link curto é conferido.
- A biblioteca não segue links simbólicos ao ligar, copiar ou listar faixas, e a sincronização de pastas antigas só usa link físico (não copia em massa). A pasta das músicas não pode ser a pasta pessoal inteira nem uma pasta do sistema. Em modo rede, a API não mostra os caminhos completos do servidor e "abrir pasta" também é recusado atrás de proxy.
- Lista colada: o tamanho do pedido é conferido antes de ler o corpo inteiro (413), e os erros nunca devolvem o texto colado (nem o 422). O texto não é gravado nem vai para os logs; o cache guarda só código, título, artistas e duração. Um nome de playlist que viraria pasta escondida é recusado, e o `.m3u8` e o `.trackport.json` que são links simbólicos não são lidos nem trocados.
