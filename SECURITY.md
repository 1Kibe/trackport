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

- vazamento ou permissão incorreta do token do Spotify (`~/.cache/trackport/spotify_token.json`) ou do `.env`;
- falhas no fluxo de login OAuth/PKCE (state, redirect, servidor de retorno);
- escrita de arquivos fora da pasta de saída (nomes de faixa ou playlist maliciosos);
- na interface web (quando lançada): acesso indevido ao servidor local, CSRF e exposição na rede.

Problemas em dependências (yt-dlp, ytmusicapi, mutagen, ffmpeg) devem ser reportados aos respectivos projetos; o Dependabot mantém as versões atualizadas aqui.
