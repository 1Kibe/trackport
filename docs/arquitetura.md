# Arquitetura

## Visão geral

```
link ─► sources ─► matcher ─► downloader ─► tagger
        (lista)    (YT Music)  (yt-dlp +     (ID3 +
                               ffmpeg)        capa)
```

| Módulo | Responsabilidade |
|---|---|
| `trackport/cli.py` | Linha de comando: argumentos, downloads em paralelo, resumo |
| `trackport/sources/` | Lê a lista de faixas de cada serviço. `resolve(link)` escolhe a fonte pelo formato do link |
| `trackport/sources/spotify.py` | Página embed pública (sem credenciais), oEmbed (capa por faixa) e conversão dos dados da Web API |
| `trackport/sources/spotify_api.py` | Cliente da Spotify Web API: client credentials e login do usuário (Authorization Code + PKCE), com cache e renovação do token |
| `trackport/sources/deezer.py` | API pública do Deezer, com paginação |
| `trackport/sources/youtube.py` | Playlists e vídeos do YouTube/YouTube Music via yt-dlp, sem baixar |
| `trackport/matcher.py` | Compara os resultados do YouTube Music (duração, artista, título, versões alternativas) e separa o que é certo do que a pessoa precisa conferir |
| `trackport/downloader.py` | Baixa o melhor áudio com yt-dlp e converte para MP3 com ffmpeg |
| `trackport/tagger.py` | Grava as tags ID3 v2.3 e escolhe a melhor capa disponível |
| `trackport/ytmusic.py` | Cliente único do ytmusicapi (busca e capa quadrada do álbum) |
| `trackport/net.py` | Ponto único das requisições HTTP simples (facilita testes) |

### Escolha da faixa

`matcher.find()` compara cada resultado do YouTube Music com a faixa e dá um veredito:

- **certa** (`sure`): quase todas as palavras do título nos dois sentidos (80%), números iguais, artista no canal e duração até 3 s de diferença. Só essa é baixada sem perguntar;
- **conferir** (`review`): pelo menos 60% das palavras pedidas e duração até 10 s de diferença (ou até 3 s se o artista não aparece). Não baixa: espera a escolha da pessoa;
- **recusada** (`rejected`): o resto. Nunca entra na lista automática.

Versões alternativas (ao vivo, cover, karaokê, remix, 8D, slowed, sped up, nightcore e outras) no resultado, e não na faixa, recusam o resultado. Carinhas (`</3`) e ruído entre parênteses ("official video", "feat.") não contam no título. As comparações ignoram maiúsculas, acentos e pontuação e consideram palavras inteiras.

### Capa

Em ordem de preferência:

1. origem YouTube: capa quadrada do álbum no YouTube Music (1200 px), quando existe;
2. capa informada pela fonte (Deezer 1000 px, Spotify API 640 px, álbum da embed);
3. playlist pela embed do Spotify: capa por faixa via oEmbed, pedindo 640 px e caindo para 300 px.

## Interface visual (planejada)

O TrackPort vai continuar sendo um programa local, que cada pessoa roda no próprio computador. A interface é um app web servido pelo próprio TrackPort.

### Como vai funcionar para quem usa

```bash
uv run trackport           # sem link: abre a interface
uv run trackport <link>    # com link: linha de comando, como hoje
```

1. O comando sobe um servidor local em `http://127.0.0.1:<porta>`, acessível só pelo próprio computador.
2. A interface abre sozinha no navegador padrão; com Chrome ou Edge, em janela própria, sem barra de endereço.
3. O terminal também mostra o endereço, clicável, caso o navegador não abra (`--no-open` desliga a abertura automática).
4. `Ctrl+C` no terminal encerra o TrackPort.

Na interface, o navegador oferece **Instalar app** (PWA). Instalado, o TrackPort ganha ícone no menu Iniciar, no Dock ou no lançador, e abre em janela própria. Se o servidor não estiver rodando, o app mostra como iniciá-lo. Os executáveis planejados (bandeja do sistema, com opção de iniciar junto com o computador) eliminam esse passo.

Para usar em outros dispositivos da rede (um servidor doméstico acessado pelo celular, por exemplo), o servidor escuta em todas as interfaces com `--host 0.0.0.0`. Nesse caso, instalar como app e os efeitos com WebGPU exigem HTTPS, que os navegadores só dispensam em `localhost`: use um proxy reverso com certificado (Caddy, Tailscale Serve ou similar).

### Componentes

| Parte | Tecnologia |
|---|---|
| Backend | FastAPI reaproveitando os módulos atuais; progresso por faixa via Server-Sent Events; login do Spotify com o retorno do PKCE como rota do próprio backend |
| Frontend | App web estático servido pelo backend; fundo de seda e vidro líquido dos painéis num único shader em [vgpu](https://github.com/vercel-labs/vgpu) (WebGPU), com versão em WebGL e alternativas em CSS quando nenhum dos dois estiver disponível, e respeito a `prefers-reduced-motion` |
| PWA | Manifesto + service worker (instalação e tela de "servidor parado") |
| Distribuição | `uv run trackport` a partir do código, imagem Docker e, depois, executáveis por sistema |
