"""O ícone que abre a janela: menu de aplicativos no Linux, pasta Aplicativos no Mac."""

import plistlib
import struct
import sys

import pytest

from trackport import cli, shortcut

COMMAND = "/home/ana/.local/bin/trackport"


def test_png_from_the_app_icon():
    png = shortcut.ico_png(256)
    assert png.startswith(b"\x89PNG")
    width, height = struct.unpack(">II", png[16:24])  # o IHDR do PNG
    assert (width, height) == (256, 256)


def test_png_of_a_missing_size_is_the_biggest():
    assert shortcut.ico_png(512) == shortcut.ico_png(256)


def test_icns_wraps_the_png():
    png = shortcut.ico_png(256)
    data = shortcut.icns(png)
    assert data[:4] == b"icns" and struct.unpack(">I", data[4:8])[0] == len(data)
    assert data[8:12] == b"ic08" and data[16:] == png


def test_linux_menu_entry(tmp_path):
    made = shortcut.install(platform="linux", home=tmp_path, command=COMMAND, environ={})
    entry = tmp_path / ".local/share/applications/trackport.desktop"
    icon = tmp_path / ".local/share/icons/hicolor/256x256/apps/trackport.png"
    assert made == [entry, icon]
    text = entry.read_text(encoding="utf-8")
    assert f"Exec={COMMAND} --app\n" in text
    assert f"Icon={icon}\n" in text
    assert "Terminal=false\n" in text and "StartupWMClass=trackport\n" in text
    assert icon.read_bytes() == shortcut.ico_png(256)
    assert not list(tmp_path.rglob("*.part"))


def test_linux_follows_xdg_data_home(tmp_path):
    data = tmp_path / "dados"
    shortcut.install(
        platform="linux", home=tmp_path / "casa", command=COMMAND, environ={"XDG_DATA_HOME": str(data)}
    )
    assert (data / "applications/trackport.desktop").is_file()


def test_linux_quotes_a_path_with_spaces(tmp_path):
    command = '/home/ana maria/bin/$track"port'
    shortcut.install(platform="linux", home=tmp_path, command=command, environ={})
    text = (tmp_path / ".local/share/applications/trackport.desktop").read_text(encoding="utf-8")
    # escape das aspas (\\$) e, por cima, o escape de texto do arquivo, que dobra a barra
    assert 'Exec="/home/ana maria/bin/\\\\$track\\\\"port" --app\n' in text


def test_linux_percent_is_not_a_field_code(tmp_path):
    shortcut.install(platform="linux", home=tmp_path, command="/opt/100%/trackport", environ={})
    text = (tmp_path / ".local/share/applications/trackport.desktop").read_text(encoding="utf-8")
    assert "Exec=/opt/100%%/trackport --app\n" in text


def test_linux_refuses_a_path_with_a_line_break(tmp_path):
    with pytest.raises(shortcut.ShortcutError):
        shortcut.install(platform="linux", home=tmp_path, command="/opt/a\nb/trackport", environ={})


def test_install_again_replaces(tmp_path):
    shortcut.install(platform="linux", home=tmp_path, command="/velho/trackport", environ={})
    shortcut.install(platform="linux", home=tmp_path, command=COMMAND, environ={})
    text = (tmp_path / ".local/share/applications/trackport.desktop").read_text(encoding="utf-8")
    assert "/velho/" not in text and COMMAND in text


def test_mac_app(tmp_path):
    made = shortcut.install(platform="darwin", home=tmp_path, command="/Users/ana/.local/bin/trackport")
    app = tmp_path / "Applications/TrackPort.app"
    assert made == [app]
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    assert info["CFBundleExecutable"] == "TrackPort" and info["CFBundleName"] == "TrackPort"
    assert info["CFBundleIconFile"] == "trackport" and info["CFBundlePackageType"] == "APPL"
    launcher = (app / "Contents/MacOS/TrackPort").read_text(encoding="utf-8")
    assert launcher == "#!/bin/sh\nexec /Users/ana/.local/bin/trackport --app\n"
    assert (app / "Contents/Resources/trackport.icns").read_bytes()[:4] == b"icns"


@pytest.mark.skipif(sys.platform == "win32", reason="permissão de execução: Linux e Mac")
def test_launchers_are_executable(tmp_path):
    shortcut.install(platform="darwin", home=tmp_path, command=COMMAND)
    assert (tmp_path / "Applications/TrackPort.app/Contents/MacOS/TrackPort").stat().st_mode & 0o111


def test_windows_has_no_shortcut(tmp_path):
    with pytest.raises(shortcut.ShortcutError):
        shortcut.install(platform="win32", home=tmp_path, command=COMMAND)


def test_command_is_the_running_trackport(tmp_path):
    script = tmp_path / "trackport"
    script.write_text("#!/bin/sh\n")
    assert shortcut.trackport_command(str(script)) == str(script.absolute())


def test_cli_without_the_window_says_how_to_install(monkeypatch, capsys):
    monkeypatch.setattr(shortcut, "window_ready", lambda: False)
    monkeypatch.setattr(shortcut, "install", lambda: pytest.fail("criou o ícone sem a janela"))
    assert cli.main(["--install-shortcut"]) == 2
    assert "instalar.sh" in capsys.readouterr().err


def test_cli_creates_the_shortcut(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(shortcut, "window_ready", lambda: True)
    monkeypatch.setattr(shortcut, "install", lambda: [tmp_path / "trackport.desktop"])
    assert cli.main(["--install-shortcut"]) == 0
    assert "trackport.desktop" in capsys.readouterr().out
