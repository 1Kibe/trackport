# Changelog

Todas as mudanças relevantes para quem usa o TrackPort ficam registradas aqui.
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

### Adicionado

- Linha de comando `trackport` para baixar playlists, álbuns e faixas do Spotify, Deezer e YouTube Music em MP3, com tags ID3 e capa.
- Spotify sem credenciais (página embed pública) ou pela Web API oficial, com login PKCE para playlists privadas e Músicas Curtidas.
- Capa por faixa nas playlists do Spotify lidas pela embed (oEmbed, 640 px) e capa quadrada do álbum para faixas vindas do YouTube.
- Node.js e Bun aceitos como runtime JS do yt-dlp, além do Deno.
- Imagem Docker e `compose.yaml`.
- Interface visual: `trackport` sem link sobe um servidor local em `127.0.0.1:8765` e abre o navegador. Importa o link, mostra o progresso de cada faixa em tempo real e permite pausar, continuar, cancelar e abrir a pasta. Tema claro e escuro, layout para celular e instalação como app (PWA).
- Vidro líquido nos painéis da interface, com a lente do liquidGL (MIT): o miolo amplia o fundo, a borda refrata com separação de cores (no estilo da demo chromatic-aberration), o vidro é limpo, sem fosco, e painéis dentro de painéis (campo de link, cartão do menu, item ativo) refratam o vidro de fora. Perto do ponteiro, o vidro escorrega alguns pixels com o movimento e volta devagar (desligado com movimento reduzido). Desenhado no mesmo shader do fundo (WebGPU, com versão em WebGL). `?render=webgl` ou `?render=css` na URL força um modo.
- API local (FastAPI) com eventos em tempo real (SSE), usada pela interface.
- Opções `--host`, `--port`, `--no-open` e `--allow-host` para a interface.
- A interface é compilada sozinha na primeira execução a partir do código-fonte, se o Node.js estiver instalado; a imagem Docker e o pacote já vêm com ela pronta.

### Corrigido

- Escolha da faixa não aceita mais um resultado em que nem o artista nem o título batem (antes podia baixar outra música com duração parecida); comparação ignora acentos e pontuação.
- Erro de encoding no Windows com a saída redirecionada para arquivo ou pipe.
- Nomes de arquivo reservados do Windows (`CON`, `NUL`, `COM1`…) e `%` no título não quebram mais o download.

### Segurança

- O token do Spotify é criado já com permissão 600, sem intervalo em que outros usuários possam lê-lo.
- A API local só aceita os nomes de host esperados (contra DNS rebinding) e recusa escrita vinda de outra origem; na rede, exige `--allow-host`.
- Só são aceitos links do Spotify, Deezer e YouTube, e cada redirecionamento de link curto é conferido.
