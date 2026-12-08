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

- apagar ou ler arquivos fora do que deveria: na primeira abertura, o TrackPort apaga só `spotify_app.json` e `spotify_token.json` da pasta de dados (restos de versões antigas), pelo nome exato, sem ler o conteúdo e sem seguir links simbólicos;
- escrita de arquivos fora da pasta de saída (nomes de faixa ou playlist maliciosos);
- na interface web: acesso indevido ao servidor local, CSRF, DNS rebinding e exposição na rede;

## Limites conhecidos

- A API local não tem senha. Ela só escuta em `127.0.0.1`, confere o cabeçalho Host e recusa escrita vinda de outro site, mas num computador compartilhado qualquer usuário logado nele consegue chamá-la. Use o TrackPort numa conta só sua.
- Exposto à rede ou a um proxy reverso (`--host 0.0.0.0` ou qualquer `--allow-host`), o TrackPort não abre pastas, não troca a pasta das músicas, não abre o seletor de pastas, não troca o áudio das músicas (a troca apaga o antigo). Também não mostra os caminhos completos do servidor. Quem alcança o servidor consegue baixar músicas, escolher o áudio das que estão para conferir e ver a lista da biblioteca: proteja o acesso no proxy.
- Pedidos que chegam com cabeçalhos de proxy (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`), mesmo com o TrackPort em `127.0.0.1`, são tratados como de fora: não mudam configurações. Um proxy que não manda esses cabeçalhos não é detectado; nesse caso, use `--allow-host` para o TrackPort saber que está exposto.
- A biblioteca não segue links simbólicos: um symlink colocado na pasta das músicas (por uma pasta sincronizada ou um zip extraído) não faz o TrackPort sobrescrever nem trazer arquivos de fora. A pasta das músicas não pode ser a pasta pessoal inteira nem uma pasta do sistema.
- O TrackPort não lê cookies nem a sessão de nenhuma conta (o yt-dlp roda sem `cookiesfrombrowser`): só playlists públicas ou "Não listadas" do YouTube.
- No Windows, os arquivos de configuração não recebem uma ACL própria: quem os protege é a pasta do perfil do usuário.

Problemas em dependências (yt-dlp, ytmusicapi, mutagen, ffmpeg) devem ser reportados aos respectivos projetos; o Dependabot mantém as versões atualizadas aqui.
