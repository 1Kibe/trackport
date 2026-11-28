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

### Corrigido

- Escolha da faixa não aceita mais um resultado em que nem o artista nem o título batem (antes podia baixar outra música com duração parecida); comparação ignora acentos e pontuação.
- Erro de encoding no Windows com a saída redirecionada para arquivo ou pipe.

### Segurança

- O token do Spotify é criado já com permissão 600, sem intervalo em que outros usuários possam lê-lo.
