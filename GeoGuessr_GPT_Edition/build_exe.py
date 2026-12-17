from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main() -> int:
    required = [ROOT / "main.py", ROOT / "game_ui.html", ROOT / "style.css", ROOT / "app.js", ROOT / "data" / "locations.json", ROOT / "images"]
    missing = [str(path) for path in required if not path.exists()]
    if missing:
        raise FileNotFoundError("Eksik proje dosyaları:\n" + "\n".join(missing))

    for folder in (ROOT / "build", ROOT / "dist"):
        if folder.exists():
            shutil.rmtree(folder)

    separator = ";" if sys.platform.startswith("win") else ":"
    command = [
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--windowed",
        "--name", "GeoGuessr_GPT_Edition", "--onedir",
        "--distpath", str(ROOT / "dist"), "--workpath", str(ROOT / "build"),
        "--specpath", str(ROOT),
        "--add-data", f"{ROOT / 'game_ui.html'}{separator}.",
        "--add-data", f"{ROOT / 'style.css'}{separator}.",
        "--add-data", f"{ROOT / 'app.js'}{separator}.",
        "--add-data", f"{ROOT / 'data'}{separator}data",
        "--add-data", f"{ROOT / 'images'}{separator}images",
        "--add-data", f"{ROOT / 'google-maps-config.js'}{separator}.",
        "--add-data", f"{ROOT / 'multiplayer-config.js'}{separator}.",
        "--hidden-import", "PyQt6.QtWebChannel",
        "--hidden-import", "PyQt6.QtWebEngineWidgets",
        "--collect-all", "PyQt6.QtWebChannel",
        "--collect-all", "PyQt6.QtWebEngineCore",
        "--collect-all", "PyQt6.QtWebEngineWidgets",
        str(ROOT / "main.py"),
    ]
    subprocess.run(command, cwd=ROOT, check=True)
    exe = ROOT / "dist" / "GeoGuessr_GPT_Edition" / "GeoGuessr_GPT_Edition.exe"
    if not exe.is_file():
        raise RuntimeError("PyInstaller tamamlandı fakat EXE dosyası bulunamadı.")
    print(f"EXE hazır: {exe}")
    print("Dağıtırken dist/GeoGuessr_GPT_Edition klasörünün tamamını taşı.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
