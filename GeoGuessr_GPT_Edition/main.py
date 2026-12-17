from __future__ import annotations

import json
import shutil
import sqlite3
import sys
from pathlib import Path

from PyQt6.QtCore import QObject, QUrl, pyqtSignal, pyqtSlot
from PyQt6.QtWebChannel import QWebChannel
from PyQt6.QtWebEngineCore import QWebEngineSettings
from PyQt6.QtWebEngineWidgets import QWebEngineView
from PyQt6.QtWidgets import QApplication, QFileDialog, QMainWindow, QMessageBox


APP_NAME = "GeoGuessr GPT Edition"
SAVE_NAME = "gpt_edition_save.json"


def resource_root() -> Path:
    """Return bundled-resource directory in PyInstaller or source directory in dev."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS).resolve()
    return Path(__file__).resolve().parent


def app_root() -> Path:
    """Writable directory beside the EXE, or project root during development."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def find_project_file(relative: str) -> Path:
    writable = app_root() / relative
    bundled = resource_root() / relative
    return writable if writable.exists() else bundled


class DesktopBridge(QObject):
    saveImported = pyqtSignal(str)

    def __init__(self) -> None:
        super().__init__()
        self.root = app_root()
        self.root.mkdir(parents=True, exist_ok=True)
        self.save_path = self.root / SAVE_NAME
        self.database_path = self.root / "gpt_edition_stats.db"
        self._initialize_database()

    def _initialize_database(self) -> None:
        with sqlite3.connect(self.database_path) as connection:
            connection.execute(
                "CREATE TABLE IF NOT EXISTS profile ("
                "id INTEGER PRIMARY KEY CHECK(id = 1), "
                "data TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
            )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS game_history ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT, score INTEGER, "
                "distance_km REAL, location_id TEXT, played_at TEXT)"
            )

    @pyqtSlot(result=str)
    def loadLocations(self) -> str:
        path = find_project_file("data/locations.json")
        if not path.exists():
            return json.dumps({"locations": []}, ensure_ascii=False)
        return path.read_text(encoding="utf-8")

    @pyqtSlot(result=str)
    def loadSave(self) -> str:
        if self.save_path.exists():
            return self.save_path.read_text(encoding="utf-8")
        with sqlite3.connect(self.database_path) as connection:
            row = connection.execute("SELECT data FROM profile WHERE id = 1").fetchone()
        return row[0] if row else ""

    @pyqtSlot(str)
    def saveStats(self, raw: str) -> None:
        try:
            data = json.loads(raw)
            if not isinstance(data, dict) or not isinstance(data.get("stats"), dict):
                raise ValueError("Geçersiz kayıt yapısı")
            normalized = json.dumps(data, ensure_ascii=False, indent=2)
            self.save_path.write_text(normalized, encoding="utf-8")
            with sqlite3.connect(self.database_path) as connection:
                connection.execute(
                    "INSERT INTO profile(id, data, updated_at) VALUES(1, ?, CURRENT_TIMESTAMP) "
                    "ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=CURRENT_TIMESTAMP",
                    (normalized,),
                )
                history = data.get("history", [])
                if isinstance(history, list):
                    connection.execute("DELETE FROM game_history")
                    for item in history[-5000:]:
                        if not isinstance(item, dict):
                            continue
                        connection.execute(
                            "INSERT INTO game_history(mode, score, distance_km, location_id, played_at) "
                            "VALUES(?, ?, ?, ?, ?)",
                            (
                                str(item.get("mode", "")),
                                int(item.get("score", 0) or 0),
                                item.get("distanceKm"),
                                str(item.get("locationId", "")),
                                str(item.get("at", "")),
                            ),
                        )
        except Exception as exc:  # Keep the running game alive if a disk write fails.
            print(f"Kayıt yazma hatası: {exc}", file=sys.stderr)

    @pyqtSlot(str)
    def exportSave(self, raw: str) -> None:
        try:
            json.loads(raw)
            filename, _ = QFileDialog.getSaveFileName(
                None, "GeoGuessr GPT Edition – Kaydı dışa aktar",
                str(self.root / SAVE_NAME), "JSON kayıt dosyası (*.json)"
            )
            if filename:
                Path(filename).write_text(json.dumps(json.loads(raw), ensure_ascii=False, indent=2), encoding="utf-8")
                QMessageBox.information(None, APP_NAME, "Kayıt dosyası başarıyla dışa aktarıldı.")
        except Exception as exc:
            QMessageBox.critical(None, APP_NAME, f"Kayıt dışa aktarılamadı:\n{exc}")

    @pyqtSlot()
    def importSave(self) -> None:
        filename, _ = QFileDialog.getOpenFileName(
            None, "GeoGuessr GPT Edition – Kayıt dosyasını içe aktar",
            str(self.root), "JSON kayıt dosyası (*.json)"
        )
        if not filename:
            return
        try:
            data = json.loads(Path(filename).read_text(encoding="utf-8"))
            if not isinstance(data, dict) or not isinstance(data.get("stats"), dict):
                raise ValueError("Bu dosya GeoGuessr GPT Edition kayıt dosyası değil.")
            raw = json.dumps(data, ensure_ascii=False, indent=2)
            self.save_path.write_text(raw, encoding="utf-8")
            self.saveStats(raw)
            self.saveImported.emit(raw)
            QMessageBox.information(None, APP_NAME, "Kayıt başarıyla içe aktarıldı.")
        except Exception as exc:
            QMessageBox.critical(None, APP_NAME, f"Kayıt içe aktarılamadı:\n{exc}")


class GameWindow(QMainWindow):
    def __init__(self) -> None:
        super().__init__()
        self.setWindowTitle(APP_NAME)
        self.resize(1440, 900)
        self.setMinimumSize(900, 600)

        # User-editable panorama and save locations beside the EXE.
        for folder in (app_root() / "images" / "panoramas", app_root() / "data"):
            folder.mkdir(parents=True, exist_ok=True)

        html_path = find_project_file("game_ui.html")
        if not html_path.exists():
            raise FileNotFoundError(f"Arayüz dosyası bulunamadı: {html_path}")

        self.web = QWebEngineView(self)
        settings = self.web.settings()
        settings.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessRemoteUrls, True)
        settings.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessFileUrls, True)
        settings.setAttribute(QWebEngineSettings.WebAttribute.JavascriptCanOpenWindows, False)
        self.setCentralWidget(self.web)

        self.bridge = DesktopBridge()
        self.channel = QWebChannel(self.web.page())
        self.channel.registerObject("desktopBridge", self.bridge)
        self.web.page().setWebChannel(self.channel)
        self.web.load(QUrl.fromLocalFile(str(html_path)))


def main() -> int:
    QApplication.setApplicationName(APP_NAME)
    application = QApplication(sys.argv)
    try:
        window = GameWindow()
    except Exception as exc:
        QMessageBox.critical(None, APP_NAME, f"Uygulama başlatılamadı:\n{exc}")
        return 1
    window.show()
    return application.exec()


if __name__ == "__main__":
    raise SystemExit(main())
