# Desenvolvimento

Rodar pelo código-fonte, testes, a interface com recarga automática e o build do app do Windows. Para só usar o TrackPort, veja [como instalar](../README.pt-BR.md#como-instalar).

## Rodar pelo código-fonte

Para mexer no TrackPort ou acompanhar a `main`. Você precisa de três coisas instaladas: o [uv](https://docs.astral.sh/uv/) (gerencia o Python e as dependências sozinho), o **ffmpeg** e o **Node.js 20+**. O Node é o runtime JavaScript que o yt-dlp usa para lidar com o YouTube e também compila a interface na primeira execução. Deno ou Bun também servem para o yt-dlp, mas aí a interface precisa do Node para ser compilada.

<details open>
<summary><b>Windows</b> (PowerShell)</summary>

```powershell
winget install astral-sh.uv Gyan.FFmpeg OpenJS.NodeJS.LTS
```
</details>

<details>
<summary><b>macOS</b> (Homebrew)</summary>

```bash
brew install uv ffmpeg node
```
</details>

<details>
<summary><b>Linux</b></summary>

```bash
# Debian/Ubuntu: ffmpeg pelo apt e uv pelo instalador oficial
sudo apt install ffmpeg
curl -LsSf https://astral.sh/uv/install.sh | sh
```
Instale o Node.js 20+ pelo [guia oficial](https://nodejs.org/en/download) (as versões do apt costumam ser antigas). Outras distribuições: instale `ffmpeg`, [uv](https://docs.astral.sh/uv/getting-started/installation/) e Node.js pelo gerenciador de pacotes da sua distro.
</details>

Depois, em qualquer sistema:

```bash
git clone https://github.com/1Kibe/trackport.git
cd trackport
uv run trackport
```

A interface abre no navegador. Na primeira vez o uv baixa o Python certo e as dependências e a interface é compilada (cerca de um minuto); depois é instantâneo. Se a interface mudar (num `git pull` ou numa troca de branch), basta abrir de novo: ela é recompilada sozinha. Se algo falhar, o TrackPort avisa e abre com as telas anteriores. As músicas, as pastas e a atualização de playlists funcionam como na [instalação com uma linha](guia.md#instalação-com-uma-linha). Nos exemplos do [Uso](guia.md#uso), troque `trackport` por `uv run trackport`; para atualizar, `git pull`.

## Testes e interface

```bash
uv sync                    # cria o ambiente com as dependências de desenvolvimento
uv run pytest              # testes (sem internet)
uv run ruff check          # lint
uv run ruff format         # formatação
```

A interface fica em `web/` (React, Vite e TypeScript). Para desenvolver com recarga automática, deixe a API rodando num terminal e o Vite em outro; ele repassa `/api` para a porta 8765:

```bash
uv run trackport --no-open   # API em 127.0.0.1:8765
cd web
npm ci
npm run dev                  # interface em http://localhost:5173
npm test                     # testes da interface
npm run build                # compila para src/trackport/web/static
```

### App do Windows

O instalador é montado pelo workflow [App do Windows](../.github/workflows/windows.yml): em pull request que mexe em `packaging/windows/`, ele só monta e guarda como artefato; numa tag `v*` igual à versão do `pyproject.toml`, publica a release. Para montar no seu Windows:

```powershell
uv sync --extra desktop --group build
cd web; npm ci; npm run build; cd ..
# build\bin precisa ter ffmpeg.exe, ffprobe.exe (com as DLLs, se for a versão "shared") e deno.exe
uv run pyinstaller packaging/windows/trackport.spec --noconfirm   # dist\TrackPort\TrackPort.exe
iscc "/DAppVersion=$(uv version --short)" packaging\windows\trackport.iss   # dist\TrackPort-<versão>-windows-x64.exe (Inno Setup 6)
```

O ícone (`src/trackport/assets/trackport.ico`) sai de `web/public/icon.svg` e, até 24 px, de `assets/brand/trackport-icon-mini.svg`: `node packaging/windows/make-icon.mjs`.

### Contador de downloads

O selo do README e a tabela por versão saem de [`.github/contagem/contar.py`](../.github/contagem/contar.py), rodado a cada 6 horas pelo workflow [Site](https://github.com/1Kibe/trackport/actions/workflows/pages.yml): abra a execução mais recente e veja o resumo. Ele lê só o total que o GitHub já guarda por arquivo da release, e o app não envia nada. Para ver agora:

```bash
gh api --paginate --slurp repos/1Kibe/trackport/releases | python .github/contagem/contar.py
```

Baixar um arquivo da release para testar entra na conta. Para conferir uma versão sem isso, use o artefato do workflow que a montou e compare com o SHA-256 que o GitHub guarda:

```bash
gh run download <id da execução>   # o mesmo arquivo, sem somar download
gh api repos/1Kibe/trackport/releases/latest --jq '.assets[] | "\(.digest) \(.name)"'
```

Se precisar mesmo baixar da release, some em [`nossos.json`](../.github/contagem/nossos.json), que o contador desconta.

Veja o [guia de contribuição](../CONTRIBUTING.md) e o [histórico de mudanças](../CHANGELOG.md).
