"""TrackPort: baixa playlists do Spotify, Deezer e YouTube Music em MP3 com tags e capa."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("trackport")
except PackageNotFoundError:  # rodando direto do código, sem instalar
    __version__ = "0.0.0"
