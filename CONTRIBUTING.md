# Como contribuir

Obrigado pelo interesse! Bugs, ideias e pull requests são bem-vindos.

## Reportar um problema

Antes de abrir uma issue, confira se já não existe uma parecida e se o yt-dlp está atualizado (cole de novo a [linha de instalação](docs/guia.md#instalação-com-uma-linha), use **Procurar atualização** no app do Windows ou, pelo código-fonte, rode `uv sync --upgrade-package yt-dlp`): muitos erros do YouTube se resolvem assim.

Use os [modelos de issue](https://github.com/1Kibe/trackport/issues/new/choose) e informe:

- sistema operacional e versão do TrackPort (`trackport --version`; pelo código-fonte, `uv run trackport --version`);
- o comando que você rodou e a saída completa;
- se possível, um link público que reproduza o problema.

Falhas de segurança **não** vão em issue pública: veja [SECURITY.md](SECURITY.md).

## Ambiente de desenvolvimento

Requisitos: [uv](https://docs.astral.sh/uv/), ffmpeg e Node.js 20+ (runtime JS do yt-dlp e build da interface). Veja o [guia de desenvolvimento](docs/desenvolvimento.md#rodar-pelo-código-fonte).

```bash
git clone https://github.com/1Kibe/trackport.git
cd trackport
uv sync
uv run pytest
```

Os testes não acessam a internet: as respostas dos serviços são simuladas. O teste de ponta a ponta usa um áudio gerado pelo ffmpeg no lugar do YouTube e é pulado se o ffmpeg não estiver instalado.

A interface fica em `web/` (React, Vite e TypeScript); o fluxo com recarga automática está no [guia de desenvolvimento](docs/desenvolvimento.md#testes-e-interface).

## Enviando um pull request

1. Crie um branch a partir da `main`.
2. Faça mudanças pequenas e focadas, com testes para o que mudou ou corrigiu.
3. Antes de enviar:
   ```bash
   uv run ruff format
   uv run ruff check
   uv run pytest
   # se mexeu na interface, em web/:
   npx tsc --noEmit
   npm test
   npm run build
   ```
4. Descreva no PR o que mudou e por quê. A CI roda lint e testes no Linux, Windows e macOS, e tipagem, testes e build da interface.

## Convenções

- Código e identificadores em inglês; comentários, mensagens e documentação em português.
- Mensagens de commit em português, no imperativo e curtas (ex.: "Corrige capa de playlists do Spotify").
- Registre mudanças visíveis para quem usa no [CHANGELOG.md](CHANGELOG.md), na seção "Não lançado".
- Nada de promessas enganosas de qualidade (ex.: "320 kbps" a partir de uma fonte de ~160 kbps).

Ao contribuir, você concorda que sua contribuição seja licenciada sob a [licença MIT](LICENSE) e com o [código de conduta](CODE_OF_CONDUCT.md).
