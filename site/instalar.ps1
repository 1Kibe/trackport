# Instala o TrackPort no Windows, com uma linha no PowerShell (5.1 ou 7):
#
#   irm https://1kibe.github.io/trackport/instalar.ps1 | iex
#
# 1. instala o que faltar: o uv (instalador oficial da Astral) e o FFmpeg (winget);
# 2. baixa o pacote Python da ultima release e confere o SHA-256 dele no SHA256SUMS.txt da release;
# 3. instala o TrackPort como comando com o uv, junto com o Deno do PyPI (o runtime JS que o
#    YouTube exige);
# 4. atualiza o PATH desta janela, para o comando trackport funcionar sem abrir outra.
#
# Texto todo em ASCII (sem acentos): o site nao manda charset, e o irm do PowerShell 5.1 leria os
# acentos errado. Nada de "exit": o script roda dentro da janela de quem colou a linha, e o exit a
# fecharia. Tudo fica dentro de um bloco, para nao deixar variaveis na janela.
# TRACKPORT_RELEASES troca o endereco das releases (os testes do CI usam um servidor local).

& {
    # 'Continue': com 'Stop', o PowerShell 5.1 pode tratar o progresso que o uv e o winget escrevem no
    # stderr como erro. Os cmdlets que importam levam -ErrorAction Stop; os programas, $LASTEXITCODE.
    $ErrorActionPreference = 'Continue'
    $PSNativeCommandUseErrorActionPreference = $false
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $releases = 'https://github.com/1Kibe/trackport/releases'
    if ($env:TRACKPORT_RELEASES) { $releases = $env:TRACKPORT_RELEASES.TrimEnd('/') }
    $wheelLine = '^([0-9a-fA-F]{64}) [ *](trackport-(\d{1,4}\.\d{1,4}\.\d{1,4})-py3-none-any\.whl)$'

    function Write-Step([string] $text) { Write-Host "==> $text" -ForegroundColor Cyan }
    function Write-Warn([string] $text) { Write-Host "  ! $text" -ForegroundColor Yellow }
    function Stop-Install([string] $text) {
        Write-Host "  x $text" -ForegroundColor Red
        throw 'O TrackPort ficou sem instalar.'
    }
    function Test-Command([string] $name) {
        [bool] (Get-Command $name -CommandType Application -ErrorAction SilentlyContinue)
    }
    function Get-PathList([string] $value) { @($value -split ';' | Where-Object { $_ }) }
    function Update-SessionPath {
        # o que os instaladores acabaram de gravar no PATH do Windows passa a valer nesta janela
        $known = Get-PathList $env:Path
        foreach ($scope in 'Machine', 'User') {
            foreach ($dir in Get-PathList ([Environment]::GetEnvironmentVariable('Path', $scope))) {
                if ($known -notcontains $dir) { $env:Path = "$env:Path;$dir"; $known += $dir }
            }
        }
    }
    function Save-Url([string] $url, [string] $file) {
        try {
            Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing -ErrorAction Stop
        } catch {
            Stop-Install "Falha ao baixar $url ($($_.Exception.Message))"
        }
    }

    if ($env:OS -ne 'Windows_NT') {
        Stop-Install 'Este instalador e para o Windows. No macOS e no Linux, use: curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh'
    }
    Write-Host ''
    Write-Host 'TrackPort: instalando' -ForegroundColor White

    # 1. uv e FFmpeg
    if (-not (Test-Command 'uv')) {
        Write-Step 'Instalando o uv (gerenciador de Python da Astral)'
        & powershell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://astral.sh/uv/install.ps1 | iex'
        if ($LASTEXITCODE -ne 0) { Stop-Install "O instalador do uv falhou (erro $LASTEXITCODE)." }
        Update-SessionPath
        $uvHome = Join-Path $HOME '.local\bin'
        if ((Test-Path $uvHome) -and (Get-PathList $env:Path) -notcontains $uvHome) { $env:Path = "$env:Path;$uvHome" }
        if (-not (Test-Command 'uv')) { Stop-Install 'O uv foi instalado, mas o comando uv sumiu do PATH. Abra outro PowerShell e rode esta linha de novo.' }
    }

    if (-not (Test-Command 'ffmpeg')) {
        if (Test-Command 'winget') {
            Write-Step 'Instalando o FFmpeg (winget)'
            & winget install --id Gyan.FFmpeg --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity
            if ($LASTEXITCODE -ne 0) { Write-Warn "O winget falhou ao instalar o FFmpeg (erro $LASTEXITCODE)." }
            Update-SessionPath
        } else {
            Write-Warn 'Falta o winget (Instalador de Aplicativo, na Microsoft Store) para instalar o FFmpeg.'
        }
    }

    # 2. pacote Python da ultima release, conferido pelo SHA-256
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('trackport-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp -ErrorAction Stop | Out-Null
    try {
        Write-Step 'Baixando o TrackPort'
        $sumsFile = Join-Path $tmp 'SHA256SUMS.txt'
        Save-Url "$releases/latest/download/SHA256SUMS.txt" $sumsFile
        $found = @(Get-Content -LiteralPath $sumsFile -ErrorAction Stop | ForEach-Object { $_.Trim() } | Where-Object { $_ -match $wheelLine })
        if ($found.Count -ne 1) { Stop-Install 'Falta o pacote Python na release mais recente do TrackPort.' }
        $null = $found[0] -match $wheelLine
        $expected, $name, $version = $Matches[1].ToLower(), $Matches[2], $Matches[3]

        $wheel = Join-Path $tmp $name
        Save-Url "$releases/download/v$version/$name" $wheel
        $hash = (Get-FileHash -LiteralPath $wheel -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
        if ($hash -ne $expected) { Stop-Install "O SHA-256 do pacote baixado difere do publicado na release ($hash). Nada foi instalado." }

        # 3. o comando trackport, com o Deno do PyPI ao lado (sem Deno para este Windows, vai sem ele)
        Write-Step "Instalando o TrackPort $version"
        & uv tool install --force --with 'yt-dlp[deno]' $wheel
        if ($LASTEXITCODE -ne 0) {
            Write-Warn 'Sem o Deno do PyPI para este Windows; instalando o TrackPort sem ele.'
            & uv tool install --force $wheel
            if ($LASTEXITCODE -ne 0) { Stop-Install "O uv falhou ao instalar o TrackPort (erro $LASTEXITCODE)." }
        }
    } finally {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }

    # 4. PATH: grava para as proximas janelas e vale ja nesta. O uv responde em UTF-8; sem trocar a
    # codificacao, o PowerShell 5.1 estragaria a pasta de um usuario com acento no nome.
    $encoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        $bin = (& uv tool dir --bin | Select-Object -First 1).Trim()
    } finally {
        [Console]::OutputEncoding = $encoding
    }
    if ((Get-PathList $env:Path) -notcontains $bin) {
        & uv tool update-shell | Out-Null
        $env:Path = "$env:Path;$bin"
    }
    $exe = Join-Path $bin 'trackport.exe'
    & $exe --version
    if ($LASTEXITCODE -ne 0) { Stop-Install 'O comando trackport foi instalado, mas falhou ao abrir.' }

    if (-not (Test-Command 'ffmpeg')) {
        Write-Warn 'Falta o FFmpeg: o TrackPort precisa dele para gravar as musicas. Instale com: winget install Gyan.FFmpeg'
    }
    Write-Host ''
    Write-Host 'Pronto! Use:' -ForegroundColor Green
    Write-Host '  trackport                  abre o TrackPort no navegador'
    Write-Host '  trackport "link"           baixa uma playlist pela linha de comando'
    Write-Host ''
}
