import json
import re
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
COMMONS = "https://commons.wikimedia.org/wiki/File:"
NAMES = [
    ("Noite Sem Fim", "Aurora Vesper"),
    ("Mesa Para Dois", "Os Lampiões"),
    ("Céu de Março", "Lina Arvoredo"),
    ("Ilha Quieta", "Cipreste"),
    ("Manhã Vermelha", "Kaio Nami"),
    ("Vapor e Luar", "Os Trilhos"),
    ("Doze Casas", "Íris Valente"),
    ("Órbita Lenta", "Orquestra Nebulosa"),
]
FONTS = ["geist-latin.woff2", "geist-latin-ext.woff2", "geist-mono-latin.woff2", "geist-mono-latin-ext.woff2"]


def test_covers_are_eight_small_jpegs():
    names = sorted(p.name for p in (SITE / "capas").iterdir())
    assert names == [f"{i:02d}.jpg" for i in range(1, 9)]
    for name in names:
        data = (SITE / "capas" / name).read_bytes()
        assert data[:2] == b"\xff\xd8", name
        assert len(data) <= 150_000, name


def test_fonts_ship_with_ofl_license():
    for name in FONTS:
        assert (SITE / "fontes" / name).read_bytes()[:4] == b"wOF2", name
    for lic in ("LICENSE-geist.txt", "LICENSE-geist-mono.txt"):
        assert "open font license" in (SITE / "fontes" / lic).read_text(encoding="utf-8").lower()


def test_favicon_is_brand_icon():
    assert (SITE / "favicon.svg").read_bytes() == (ROOT / "assets/brand/trackport-icon.svg").read_bytes()


def test_credits_file_lists_every_cover():
    text = (SITE / "creditos.txt").read_text(encoding="utf-8")
    assert text.count(COMMONS) == 8
    for title, artist in NAMES:
        assert f"{title} — {artist}" in text
    assert "fictícios" in text


HTML = SITE / "index.html"
# a linha de cada sistema: cada uma baixa o instalador servido pelo próprio site (site/instalar.*)
CLI_WINDOWS = "irm https://1kibe.github.io/trackport/instalar.ps1 | iex"
CLI_UNIX = "curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh"
# schema.org só nomeia o vocabulário dos dados estruturados: nada é baixado de lá
HOSTS_OK = {"github.com", "commons.wikimedia.org", "1kibe.github.io", "open.spotify.com", "schema.org"}
URL = "https://1kibe.github.io/trackport/"


def page() -> str:
    return HTML.read_text(encoding="utf-8")


def test_head():
    h = page()
    assert '<html lang="pt-BR">' in h
    assert '<link rel="icon" href="favicon.svg" type="image/svg+xml">' in h
    assert '<meta property="og:image" content="https://1kibe.github.io/trackport/og.jpg">' in h
    assert '<meta name="description"' in h and '<meta name="theme-color"' in h
    assert h.count("@font-face") == 4


def test_local_refs_are_relative_and_exist():
    h = page()
    assert not re.search(r"""(?:src|href)=["']/(?!/)|url\(["']?/(?!/)""", h)
    refs = set(re.findall(r"""["'(]((?:capas|fontes)/[\w.-]+|favicon\.svg)""", h))
    assert {f"capas/{i:02d}.jpg" for i in range(1, 9)} <= refs
    for ref in refs:
        assert (SITE / ref).is_file(), ref


def test_no_external_loads():
    h = page()
    for bad in ("fetch(", "XMLHttpRequest", "@import", "sendBeacon", "localStorage", "document.cookie"):
        assert bad not in h, bad
    assert not re.search(r"<script[^>]+src=", h)
    assert not re.search(r"""(?:src=|url\()["']?https?:""", h)
    # o canonical só diz aos buscadores qual é o endereço da página: o navegador não baixa nada dele
    assert not re.search(r'<link(?![^>]*rel="canonical")[^>]+href="https?:', h)
    hosts = set(re.findall(r"https://([^/\"'\s)]+)", h))
    assert hosts <= HOSTS_OK, hosts - HOSTS_OK


def test_search_engines():
    h = page()
    assert f'<link rel="canonical" href="{URL}">' in h
    # o título é o que o Google mais usa e mostra no resultado: as palavras que as pessoas buscam, curto
    # o bastante para não ser cortado (~60 caracteres). O slogan fica no og:title e no h1
    title = re.search(r"<title>(.+?)</title>", h).group(1)
    assert all(word in title for word in ("TrackPort", "playlists", "Spotify", "Deezer", "YouTube", "MP3"))
    assert len(title) <= 65, len(title)
    assert '<meta property="og:title" content="TrackPort — sua música, de volta pra você">' in h
    assert '<link rel="sitemap" type="application/xml" href="sitemap.xml">' in h
    blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', h, re.S)
    assert len(blocks) == 1
    app = json.loads(blocks[0])
    assert app["@type"] == "SoftwareApplication" and app["name"] == "TrackPort" and app["url"] == URL
    assert app["offers"]["price"] == "0"
    # nota inventada para ganhar estrelinha no Google é proibida pelas regras de dados estruturados
    assert "aggregateRating" not in app and "review" not in app
    # prova ao Google Search Console que o site é do dono: o Google pede para nunca apagar
    google = "googled74f23bec3258fd4.html"
    assert (SITE / google).read_text(encoding="utf-8") == f"google-site-verification: {google}"
    assert '<meta name="google-site-verification" content="4TZsp-ggOL1VjQ_qrHktOp2a2A7v_X8qToIJvfBc8xo">' in h
    sitemap = ElementTree.parse(SITE / "sitemap.xml").getroot()
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    assert [loc.text for loc in sitemap.findall("s:url/s:loc", ns)] == [URL, f"{URL}apoiar/"]


def test_no_draft_leftovers():
    h = page()
    for bad in ("ascunho", "draftbar", "data-k=", "/files/", "capas-", "37i9dQ", "Clarion", "Hello Juliet"):
        assert bad not in h, bad


def test_covers_embedded_in_order_with_credits():
    h = page()
    assert re.findall(r'src:\s*"(capas/\d\d\.jpg)"', h) == [f"capas/{i:02d}.jpg" for i in range(1, 9)]
    assert h.count(COMMONS) == 8
    for title, artist in NAMES:
        assert f'"{title}"' in h and f'"{artist}"' in h


def test_release_flag_and_download_links():
    h = page()
    # Windows: download direto do instalador da última release (nome fixo publicado pelo windows.yml)
    exe = "https://github.com/1Kibe/trackport/releases/latest/download/TrackPort-windows-x64.exe"
    assert f'<a class="btn gold" href="{exe}">Baixar .exe</a>' in h
    # Android: download direto do APK assinado da última release (nome fixo publicado pelo android.yml);
    # sem JavaScript, o botão fica com o "Em breve" do HTML
    assert re.search(r"\bconst RELEASED = true;", h)
    assert '<a class="btn glass" data-dl="android" data-label="Baixar APK"' in h and "Em breve" in h
    apk = "https://github.com/1Kibe/trackport/releases/latest/download/TrackPort-android.apk"
    assert f'const APK = "{apk}";' in h and "a.href=APK;" in h


def test_android_release_publishes_the_fixed_name_the_site_downloads():
    flow = (Path(__file__).parents[1] / ".github/workflows/android.yml").read_text(encoding="utf-8")
    assert 'cp "$apk" TrackPort-android.apk' in flow
    # o app atualiza pelo nome com versão e o .sha256 dele; o nome fixo é só para o site e o README
    assert 'gh release upload "$TAG" "$apk" "$apk.sha256" TrackPort-android.apk' in flow


def test_readmes_download_the_apk_directly():
    root = Path(__file__).parents[1]
    apk = "https://github.com/1Kibe/trackport/releases/latest/download/TrackPort-android.apk"
    for name in ("README.md", "README.pt-BR.md"):
        assert f"[APK]({apk})" in (root / name).read_text(encoding="utf-8")


def test_windows_release_publishes_the_fixed_name_the_site_downloads():
    flow = (Path(__file__).parents[1] / ".github/workflows/windows.yml").read_text(encoding="utf-8")
    assert 'cp "${versioned[0]}" TrackPort-windows-x64.exe' in flow
    # o pacote Python dos instaladores de uma linha vai junto, com a linha dele no SHA256SUMS.txt
    assert "sha256sum TrackPort-*.exe trackport-*-py3-none-any.whl > SHA256SUMS.txt" in flow
    assert 'gh release create "$TAG" TrackPort-*.exe trackport-*-py3-none-any.whl SHA256SUMS.txt' in flow
    assert "uses: ./.github/workflows/pacote.yml" in flow and "needs: [build, pacote]" in flow


def test_cli_block_tabs_and_copy_button():
    h = page()
    # sem JavaScript, fica a linha do Windows; as abas trocam a linha e onde colar
    pre = re.search(r'<pre id="cli" role="tabpanel">(.*?)</pre>', h)
    assert pre and pre[1].replace("<wbr>", "") == CLI_WINDOWS
    assert f'data-cmd="{CLI_WINDOWS}" data-where="no PowerShell">Windows</button>' in h
    assert f'data-cmd="{CLI_UNIX}" data-where="no Terminal">macOS e Linux</button>' in h
    assert h.count('<button type="button" role="tab"') == 2
    assert h.count('role="tab" aria-selected="true"') == 1
    assert "Copiar comando" in h and "Use Ctrl+C" in h and "Copiar comandos" not in h
    for name in ("instalar.ps1", "instalar.sh"):
        assert (SITE / name).is_file(), name


def test_menu():
    h = page()
    for href, label in (
        ("#s1", "Como funciona"),
        ("#s4", "Baixar"),
        ("apoiar/", "Apoiar"),
        ("https://github.com/1Kibe/trackport", "Código no GitHub"),
    ):
        assert f'<a href="{href}">{label}</a>' in h
    footer = re.search(r"<footer>.*?</footer>", h, re.S).group(0)
    assert '<a href="apoiar/">Apoiar</a>' in footer


SUPPORT = SITE / "apoiar"


def support_page() -> str:
    return (SUPPORT / "index.html").read_text(encoding="utf-8")


def test_support_page_sends_to_github_sponsors():
    """O caminho de apoio é um só: o GitHub Sponsors, o mesmo do botão Sponsor do repositório."""
    h = support_page()
    sponsors = re.findall(r'<a class="sp" href="([^"]+)" target="_blank" rel="noreferrer">', h)
    assert sponsors == ["https://github.com/sponsors/1Kibe"]
    assert (ROOT / ".github/FUNDING.yml").read_text(encoding="utf-8").strip() == "github: 1Kibe"
    # o apoio não compra nada: a página diz que o app continua grátis
    assert "O app é grátis e vai continuar assim, com ou sem apoio." in h
    assert "The app is free and will stay that way, with or without support." in h
    assert f'<link rel="canonical" href="{URL}apoiar/">' in h
    assert '<a class="back" href="../">' in h


def test_support_page_is_light_and_loads_nothing_external():
    h = support_page()
    for bad in ("fetch(", "XMLHttpRequest", "@import", "sendBeacon", "localStorage", "document.cookie"):
        assert bad not in h, bad
    assert "<iframe" not in h  # o botão oficial do GitHub é um iframe de 113 KB com cookies
    assert not re.search(r"<script[^>]+src=", h) and not re.search(r"""(?:src=|url\()["']?https?:""", h)
    assert set(re.findall(r"https://([^/\"'\s)]+)", h)) == {"github.com", "1kibe.github.io"}
    refs = set(re.findall(r"""(?:src=|href=|url\()["']?((?:\.\./)?[\w/-]+\.(?:svg|woff2|webp))""", h))
    assert refs == {"../favicon.svg", "../fontes/geist-latin.woff2", "seda.webp", "seda-cel.webp"}
    for ref in refs:
        assert (SUPPORT / ref).is_file(), ref
    # cada tela baixa uma imagem só: tudo junto fica abaixo de 80 KB
    common = [SUPPORT / "index.html", SITE / "favicon.svg", SITE / "fontes/geist-latin.woff2"]
    for silk in ("seda.webp", "seda-cel.webp"):
        assert sum(f.stat().st_size for f in (*common, SUPPORT / silk)) <= 80_000, silk


def test_support_page_has_both_languages():
    """Português por padrão (e sem JavaScript); com o navegador em outra língua, tudo em inglês."""
    h = support_page()
    assert '<html lang="pt-BR">' in h and "html:not(.fora) .en,.fora .pt{display:none!important}" in h
    body = h[h.index("<body>") :]
    pt = re.findall(r'class="(?:\w+ )?pt"', body)
    en = re.findall(r'class="(?:\w+ )?en" lang="en"', body)
    assert len(pt) == len(en) > 0
    # a escolha sai antes do <body>: a página não pisca em português para quem lê em inglês
    assert h.index('classList.add("fora")') < h.index("<body>")


def test_motion_guards():
    h = page()
    assert "prefers-reduced-motion" in h and "visibilitychange" in h and "dataset.gl" in h


def test_page_weight():
    files = [HTML, SITE / "favicon.svg", *(SITE / "capas").iterdir(), *(SITE / "fontes").glob("*.woff2")]
    assert sum(f.stat().st_size for f in files) <= 1_500_000


def _jpeg_size(data: bytes) -> tuple[int, int]:
    """Lê largura e altura do primeiro marcador SOF0/SOF1/SOF2."""
    i = 2
    while i + 9 < len(data):
        marker, length = data[i + 1], int.from_bytes(data[i + 2 : i + 4], "big")
        if marker in (0xC0, 0xC1, 0xC2):
            return int.from_bytes(data[i + 7 : i + 9], "big"), int.from_bytes(data[i + 5 : i + 7], "big")
        i += 2 + length
    raise ValueError("sem marcador SOF")


def test_og_image():
    data = (SITE / "og.jpg").read_bytes()
    assert _jpeg_size(data) == (1200, 630)
    assert len(data) <= 250_000


def test_gl_failure_falls_back_to_gradient():
    """Contexto WebGL criado que falha depois (shader, capas ou perda) não pode deixar a tela preta."""
    h = page()
    assert re.search(r"function noGL\(\)\{", h)
    assert re.search(r"catch\(e\)\{\s*noGL\(\);", h)
    assert re.search(r"if\(!COVERS\.length\)\{\s*noGL\(\);", h)
    assert re.search(r"""addEventListener\("webglcontextlost",\s*noGL\)""", h)


def _frame(h):
    return re.search(r"function frame\(now\)\{(.*?)\nraf=requestAnimationFrame\(frame\);", h, re.S).group(1)


def test_cd_turns_without_repaint():
    """O CD gira por transform: gradiente fixo e girado, sem variável que redesenha a cada quadro."""
    h = page()

    def css(sel):
        return re.search(re.escape(sel) + r"\{[^}]*\}", h).group(0)

    assert "var(--ha" not in css(".cd-holo") and "conic-gradient(from 0deg" in css(".cd-holo")
    assert "var(--spin" not in css(".cd-label") and "var(--wx" not in css(".word")
    for v in ("--spin", "--ha", "--wx"):
        assert f'"{v}"' not in h


def test_frame_writes_style_through_cache():
    """O laço só grava estilo quando o valor muda (put/putVar guardam o último valor)."""
    h = page()
    f = _frame(h)
    assert "function put(" in h and "function putVar(" in h
    assert not re.search(r"\.style\.(transform|opacity)\s*=", f)
    assert ".style.setProperty(" not in f


def test_glow_without_blur_filter():
    """O brilho atrás do CD é um gradiente radial na cor da capa: sem blur e sem máscara."""
    h = page()
    rule = re.search(r"\.cd-glow\{[^}]*\}", h).group(0)
    assert "filter:" not in rule and "mask" not in rule
    assert "radial-gradient(closest-side,color-mix(in srgb,currentColor" in rule
    assert "transition:color 1s" in rule
    assert '$("glow").style.color=' in h  # a cor da capa continua vindo do ui()
    # o perfil do disco borrado depende do tamanho do CD: recalculado a cada resize, não a cada quadro
    assert "function glowFill(){" in h and 'addEventListener("resize",glowFill)' in h
    assert "glowFill" not in _frame(h)


def test_glow_outside_cd_group():
    """O brilho fica fora do grupo do CD (opacidade e mistura), que senão vira uma tela à parte
    do tamanho do brilho; segue o CD em posição, escala, inclinação e opacidade."""
    h = page()
    cd = re.search(r'<div class="cdwrap" id="cdwrap".*?\n</div>', h, re.S).group(0)
    assert "cd-glow" not in cd
    assert re.search(
        r'<div class="cdwrap" id="glowwrap" aria-hidden="true"><div class="cd-glow" id="glow"></div></div>\s*'
        r'<div class="cdwrap" id="cdwrap"',
        h,
    )
    f = _frame(h)
    for w in ('put(glowwrap,"transform",', 'put(glow,"opacity",', 'put(glow,"transform",'):
        assert w in f
    # anel atrás do disco transparente (o furo continua mostrando o brilho): o CD meio apagado do fim
    # da página não mostra o brilho através dele; no mesmo plano do CD, o anel casa em qualquer inclinação
    assert '"transparent "+rh' in h and '"transparent "+rc' in h
    assert "translateZ(-40px)" not in h


def test_veil_drawn_by_silk_with_css_fallback():
    """Com WebGL o véu escuro sai no shader (uma camada de tela cheia a menos); sem WebGL, o véu em CSS."""
    h = page()
    assert "uniform float VO;" in h and "gl.uniform1f(U.VO," in h
    assert 'html[data-gl="1"] .veil{display:none}' in h
    assert re.search(r"if\(!hasGL\)\s*putVar\(root,\s*\"--vo\"", h)  # sem WebGL o véu em CSS segue a capa


def test_silk_paced_and_scaled_for_touch():
    """A seda anda devagar: 30 qps bastam; em tela de toque o canvas usa 0,75 px por px CSS."""
    h = page()
    assert re.search(r"const SILK_FPS=30\b", h) and "now-lastDraw>=1000/SILK_FPS-4" in h
    assert 'matchMedia("(pointer: coarse)")' in h
    assert "coarse.matches?.75:Math.min(devicePixelRatio||1,1.5)" in h
    fit = re.search(r"function fit\(\)\{.*?\n", h).group(0)
    assert "lastDraw=-1e9" in fit  # canvas limpo no resize redesenha no quadro seguinte


def test_cover_in_silk_picks_mip_by_compression():
    """Onde a torção espreme a capa, o mip sobe e desfoca em vez de serrilhar; nunca abaixo do 1."""
    h = page()
    assert "textureLod(C0, tc, 1.0)" not in h
    assert "dFdx(tu)" in h and "dFdy(tu)" in h and "max(1.0, log2(" in h


def test_cd_drawn_by_webgl_with_css_fallback():
    """O CD vira uma camada só (canvas WebGL2) sob o vidro; sem WebGL2 ou sem contexto, o CD em CSS."""
    h = page()
    cd = re.search(r'<div class="cdwrap" id="cdwrap".*?\n</div>', h, re.S).group(0)
    assert '<canvas class="cd-gl" id="cdgl"' in cd
    assert h.count('getContext("webgl2"') == 2
    assert 'html[data-cdgl="1"] .cd>*{display:none}' in h
    assert "function useCdGL(on){" in h
    # contexto perdido desliga o programa também: senão o initCovers religaria um canvas morto
    assert 'cdgl.addEventListener("webglcontextlost",()=>{ CU.ok=false; useCdGL(false); })' in h


def test_cd_projection_from_css_matrix():
    """A inclinação sai da mesma matriz que o CSS usaria: frente em z=0 e as 4 bordas em z=-1..-4."""
    h = page()
    assert 'new DOMMatrix("perspective(1400px) "+tilt)' in h
    assert "uniform mat3 HP[5];" in h


def test_cd_front_layers_in_shader():
    """As misturas da frente do CD (sulcos, holo e reflexo) são as fórmulas do CSS, no shader."""
    h = page()
    for f in ("vec3 overlay(", "vec3 screenB(", "vec3 softLight("):
        assert f in h
    assert "drawCD(" in _frame(h)


def test_cd_gl_draws_only_visible_part():
    """No fim o CD a 1,9× sai da tela: o shader roda só na parte visível e o rótulo B só na troca."""
    h = page()
    assert "cg.enable(cg.SCISSOR_TEST)" in h
    assert re.search(r"cg\.scissor\(", h)
    assert "if (LBO > 0.0) over(P, A, textureGrad(LB" in h


def test_cd_gl_pixel_cap_on_touch():
    """No toque o canvas do CD tem até 1280 px de lado: no fim (1,9×) a densidade cheia pesava."""
    h = page()
    assert "Math.min(coarse.matches?1280:2048," in h


def test_cd_gl_scissor_from_layout_viewport():
    """O recorte usa o centro do bloco fixo, não innerWidth: no zoom de pinça ele encolhe sem resize."""
    h = page()
    assert "cdCX=cdwrap.offsetLeft+cdW/2" in h
    assert "innerWidth*(.5+smooth.x/100)" not in h


def test_cd_gl_canvas_square_on_first_draw():
    """O canvas nasce 300x150: com um CD de 300 px, só a largura igual deixava a altura em 150."""
    h = page()
    assert "cdgl.width!==n||cdgl.height!==n" in h


def test_hero_bars_move_on_compositor():
    """As barras do herói andam por transform, no compositor: width refazia estilo, layout e pintura
    a cada quadro."""
    h = page()
    for name in ("prog", "fill", "fillg"):
        kf = re.search(r"@keyframes " + name + r"\{.*?\}\}", h).group(0)
        assert "width" not in kf and "transform:" in kf, name
    assert '<div class="bar"><span><i></i></span></div>' in h
    assert re.search(r"\.bar span\{[^}]*overflow:hidden[^}]*animation:fill ", h)
    assert re.search(r"\.bar i\{[^}]*transform-origin:100% 0;animation:fillg ", h)


def test_offscreen_chapters_pause_css_animations():
    """Capítulo longe da tela: as animações do CSS dele param (o Blink refazia o estilo delas
    a cada quadro)."""
    h = page()
    assert "section.fora *,section.fora ::after{animation-play-state:paused!important}" in h
    toggle = 'e.target.classList.toggle("fora",!e.isIntersecting)'
    assert "new IntersectionObserver(es=>es.forEach(e=>" + toggle + ")" in h


def test_hidden_css_cd_not_written_each_frame():
    """Com o CD em WebGL, as camadas do CD em CSS ficam escondidas e não recebem o giro a cada quadro."""
    f = _frame(page())
    guarded = f[f.index("if(!cdOn){") :]
    for w in ('put(lblA,"transform"', 'put(holo,"transform"', 'putVar(cdEl,"--gx"', 'putVar(cdEl,"--ga"'):
        assert w in guarded and f.index(w) > f.index("if(!cdOn){"), w


def test_silk_reads_incoming_cover_only_during_fade():
    """A capa que entra (C1) só é lida durante a troca: fora dela o mix daria a mesma cor de C0."""
    h = page()
    assert "if (MIXV > 0.0) cov = mix(cov, textureLod(C1, tc, lod).rgb, MIXV);" in h


def test_covers_start_with_open_chapter():
    """A seda começa com a capa do capítulo aberto, sem esperar as 8; as outras sobem para a GPU uma por vez,
    conforme chegam (antes eram as 8 numa trava só); capa que ainda não chegou fica pendente."""
    h = page()
    init = re.search(r"async function initCovers\(\)\{.*?\n\}", h, re.S).group(0)
    start = init.index("cur=nxt=coverAt(active)")
    assert "await Promise.all" not in init[:start] and "await all" in init
    # a do capítulo aberto baixa primeiro, sozinha; as outras esperam ela (em rede lenta dividiam a banda)
    assert "first=loadImg(COVERS[k0].src)" in init and "first.then(()=>loadImg(c.src))" in init
    # o Image de sempre: a decodificação em RGB mudava 1 nível em 10% dos pixels
    assert "createImageBitmap" not in h
    assert "requestIdleCallback(run" in h and "gl.activeTexture(gl.TEXTURE2)" in h
    assert "if(!coverIms[i]){ pendingCover=i; return; }" in h
    assert "function dropFailed(ims){" in h  # capa que falhar sai da lista, como antes
    # miniatura só ganha a capa que já chegou: presa a uma JPEG baixando, o Chrome decodificava
    # por outro caminho
    lists = re.search(r"function rebuildLists\(\)\{.*?\n\}", h, re.S).group(0)
    assert "backgroundImage" not in lists and "thumbs(i)" in lists
    assert "function thumbs(i){ if(!coverIms[i]) return;" in h and "upload(); thumbs(i);" in init
