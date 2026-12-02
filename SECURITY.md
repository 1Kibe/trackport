# Política de segurança

## Versões com suporte

O TrackPort ainda não tem versões estáveis: correções de segurança entram sempre na `main` e na versão mais recente.

## Como reportar uma vulnerabilidade

**Não abra uma issue pública.** Use o reporte privado do GitHub:
[Security → Report a vulnerability](https://github.com/1Kibe/trackport/security/advisories/new).

Inclua, se puder:

- o que pode ser explorado e qual o impacto;
- passos para reproduzir ou uma prova de conceito;
- versão e sistema operacional.

Você recebe uma resposta assim que possível. Depois de corrigida, a falha é divulgada num aviso de segurança, com crédito a quem reportou (se quiser).

## Escopo

Interessam especialmente:

- vazamento ou permissão incorreta do token do Spotify (`~/.cache/trackport/spotify_token.json`), das credenciais salvas pela interface (`spotify_app.json`, na mesma pasta) ou do `.env`;
- falhas no fluxo de login OAuth/PKCE (state, redirect, servidor de retorno);
- escrita de arquivos fora da pasta de saída (nomes de faixa ou playlist maliciosos);
- na interface web: acesso indevido ao servidor local, CSRF, DNS rebinding e exposição na rede;
- uso indevido da sessão do navegador para o YouTube (`--youtube-cookies` ou Configurações).

## Limites conhecidos

- A API local não tem senha. Ela só escuta em `127.0.0.1`, confere o cabeçalho Host e recusa escrita vinda de outro site, mas num computador compartilhado qualquer usuário logado nele consegue chamá-la. Use o TrackPort numa conta só sua.
- Exposto à rede ou a um proxy reverso (`--host 0.0.0.0` ou qualquer `--allow-host`), o TrackPort não abre pastas, não troca a pasta das músicas, não abre o seletor de pastas, não deixa configurar o Spotify nem a sessão do YouTube pela interface, não usa a sessão de login salva do Spotify (a menos que você passe `--spotify-login`) não troca o áudio das músicas (a troca apaga o antigo) e nunca usa a sessão do navegador para o YouTube. Também não mostra os caminhos completos do servidor. Quem alcança o servidor consegue baixar músicas, escolher o áudio das que estão para conferir e ver a lista da biblioteca: proteja o acesso no proxy.
- Pedidos que chegam com cabeçalhos de proxy (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`), mesmo com o TrackPort em `127.0.0.1`, são tratados como de fora: não mudam configurações e não usam as sessões do Spotify nem do YouTube. Um proxy que não manda esses cabeçalhos não é detectado; nesse caso, use `--allow-host` para o TrackPort saber que está exposto.
- A biblioteca não segue links simbólicos: um symlink colocado na pasta das músicas (por uma pasta sincronizada ou um zip extraído) não faz o TrackPort sobrescrever nem trazer arquivos de fora. A pasta das músicas não pode ser a pasta pessoal inteira nem uma pasta do sistema.
- A sessão do YouTube (curtidas e playlists privadas) vem dos cookies do navegador escolhido, lidos pelo yt-dlp a cada vez que uma lista do YouTube é lida. Esses cookies dão acesso à conta Google: o TrackPort guarda só o nome do navegador, não copia os cookies e não os usa nos downloads, mas qualquer programa rodando com o seu usuário consegue ler os mesmos cookies. Deixe desligado se não precisar.
- No Windows, os arquivos de credencial não recebem uma ACL própria: quem os protege é a pasta do perfil do usuário. O Client Secret fica em texto, legível só pelo seu usuário.

Problemas em dependências (yt-dlp, ytmusicapi, mutagen, ffmpeg) devem ser reportados aos respectivos projetos; o Dependabot mantém as versões atualizadas aqui.
