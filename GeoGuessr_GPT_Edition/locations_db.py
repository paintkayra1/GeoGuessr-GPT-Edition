"""Shared JSON location database for GeoGuessr GPT Edition.

The JSON schema is deliberately platform-neutral so the Android project can read the
same data/locations.json file. Paths stored in JSON are relative to the project root.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any, Iterable

SUPPORTED_PANORAMA_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
SCHEMA_VERSION = 1


def _application_root() -> Path:
    """Return the writable application folder (next to main.py / the EXE)."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def _bundled_root() -> Path:
    """Return PyInstaller's resource root when frozen, otherwise the source root."""
    candidate = getattr(sys, "_MEIPASS", None)
    return Path(candidate).resolve() if candidate else Path(__file__).resolve().parent


def slugify(value: str) -> str:
    """Convert a name or filename stem to a stable, case-insensitive slug."""
    normalized = unicodedata.normalize("NFKD", str(value))
    ascii_value = normalized.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", ascii_value).strip("-")


def _empty_payload() -> dict[str, Any]:
    return {
        "schema_version": SCHEMA_VERSION,
        "dataset_id": "geoguessr-gpt-edition-shared-locations",
        "description": "Shared location dataset for desktop and Android builds.",
        "coordinate_system": "WGS84",
        "locations": [],
    }


class LocationsDB:
    """Read, validate, update, and persist the shared locations.json file.

    Panorama discovery rules:
      * A panorama whose filename matches a location id or name is attached to it.
      * An unmatched panorama is added as a pending, non-playable location. This is
        intentional: the program must not invent GPS coordinates for a photograph.
      * Rename a pending image to a known location id (for example
        ``paris-eiffel-tower.jpg``) to attach it to that known record automatically.
    """

    def __init__(
        self,
        project_root: str | Path | None = None,
        json_path: str | Path | None = None,
        panoramas_dir: str | Path | None = None,
        auto_scan: bool = True,
    ) -> None:
        self.project_root = Path(project_root).resolve() if project_root else _application_root()
        self.bundled_root = _bundled_root()
        self.json_path = Path(json_path).resolve() if json_path else self.project_root / "data" / "locations.json"
        self.panoramas_dir = Path(panoramas_dir).resolve() if panoramas_dir else self.project_root / "images" / "panoramas"
        self.locations: list[dict[str, Any]] = []
        self._ensure_directories()
        self._ensure_json_file()
        self.load()
        if auto_scan:
            self.scan_panoramas()

    def _ensure_directories(self) -> None:
        self.json_path.parent.mkdir(parents=True, exist_ok=True)
        self.panoramas_dir.mkdir(parents=True, exist_ok=True)

    def _ensure_json_file(self) -> None:
        if self.json_path.exists():
            return
        bundled_json = self.bundled_root / "data" / "locations.json"
        if bundled_json.exists() and bundled_json.resolve() != self.json_path.resolve():
            self.json_path.write_bytes(bundled_json.read_bytes())
        else:
            self._atomic_write(_empty_payload())

    def _atomic_write(self, payload: dict[str, Any]) -> None:
        self.json_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.json_path.with_suffix(self.json_path.suffix + ".tmp")
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.json_path)

    @staticmethod
    def _as_number(value: Any) -> bool:
        return isinstance(value, (int, float)) and not isinstance(value, bool)

    def _validate_location(self, raw: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(raw, dict):
            raise ValueError("Each location entry must be a JSON object.")
        location = dict(raw)
        location_id = str(location.get("id", "")).strip()
        if not location_id:
            raise ValueError("Location entry is missing a non-empty 'id'.")
        location["id"] = location_id
        location.setdefault("name", location_id.replace("-", " ").title())
        location.setdefault("city", "")
        location.setdefault("region", "")
        location.setdefault("country", "")
        location.setdefault("country_code", "")
        location.setdefault("hint", "")
        location.setdefault("map_scope", "world")
        location.setdefault("panorama_file", f"images/panoramas/{location_id}.jpg")
        location.setdefault("online_fallback_url", "")
        location.setdefault("online_reference_url", "")
        location.setdefault("online_fallback_type", "")
        location.setdefault("playable", True)

        lat = location.get("latitude")
        lon = location.get("longitude")
        if lat is None or lon is None:
            location["latitude"] = None
            location["longitude"] = None
            location["playable"] = False
        else:
            if not self._as_number(lat) or not self._as_number(lon):
                raise ValueError(f"Location '{location_id}' has non-numeric coordinates.")
            lat, lon = float(lat), float(lon)
            if not -90.0 <= lat <= 90.0:
                raise ValueError(f"Location '{location_id}' latitude must be between -90 and 90.")
            if not -180.0 <= lon <= 180.0:
                raise ValueError(f"Location '{location_id}' longitude must be between -180 and 180.")
            location["latitude"] = lat
            location["longitude"] = lon
        return location

    def load(self) -> list[dict[str, Any]]:
        """Load and validate JSON. Legacy top-level arrays are upgraded in memory."""
        try:
            payload = json.loads(self.json_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSON in {self.json_path}: {exc}") from exc
        if isinstance(payload, list):
            raw_locations = payload
            metadata = _empty_payload()
        elif isinstance(payload, dict):
            raw_locations = payload.get("locations", [])
            if not isinstance(raw_locations, list):
                raise ValueError("locations.json must contain a 'locations' array.")
            metadata = {
                "schema_version": SCHEMA_VERSION,
                "dataset_id": payload.get("dataset_id", "geoguessr-gpt-edition-shared-locations"),
                "description": payload.get("description", "Shared desktop and Android location dataset."),
                "coordinate_system": payload.get("coordinate_system", "WGS84"),
            }
        else:
            raise ValueError("locations.json root must be an object or a legacy array.")

        validated = [self._validate_location(item) for item in raw_locations]
        seen: set[str] = set()
        for item in validated:
            key = item["id"].casefold()
            if key in seen:
                raise ValueError(f"Duplicate location id: {item['id']}")
            seen.add(key)
        self.locations = validated
        self._metadata = metadata
        return self.locations

    def save(self) -> None:
        payload = dict(getattr(self, "_metadata", _empty_payload()))
        payload["schema_version"] = SCHEMA_VERSION
        payload["locations"] = self.locations
        self._atomic_write(payload)

    def all_locations(self, playable_only: bool = False) -> list[dict[str, Any]]:
        if not playable_only:
            return [dict(item) for item in self.locations]
        return [dict(item) for item in self.locations if self.is_playable(item)]

    @staticmethod
    def is_playable(location: dict[str, Any]) -> bool:
        return (
            bool(location.get("playable", True))
            and isinstance(location.get("latitude"), (int, float))
            and isinstance(location.get("longitude"), (int, float))
        )

    def get_location(self, location_id: str) -> dict[str, Any] | None:
        wanted = str(location_id).casefold()
        for location in self.locations:
            if location["id"].casefold() == wanted:
                return dict(location)
        return None

    def by_scope(self, scope: str) -> list[dict[str, Any]]:
        scope = scope.casefold()
        return [dict(x) for x in self.locations if self.is_playable(x) and str(x.get("map_scope", "world")).casefold() == scope]

    def add_location(self, location: dict[str, Any]) -> dict[str, Any]:
        normalized = self._validate_location(location)
        existing = self.get_location(normalized["id"])
        if existing:
            raise ValueError(f"Location id already exists: {normalized['id']}")
        self.locations.append(normalized)
        self.save()
        return dict(normalized)

    def scan_panoramas(self) -> dict[str, int]:
        """Attach matching local images and register unknown files as pending entries."""
        self.panoramas_dir.mkdir(parents=True, exist_ok=True)
        changed = 0
        added_pending = 0
        by_slug: dict[str, dict[str, Any]] = {}
        for item in self.locations:
            for value in (item.get("id", ""), item.get("name", "")):
                slug = slugify(str(value))
                if slug:
                    by_slug[slug] = item

        files = sorted(
            (p for p in self.panoramas_dir.rglob("*") if p.is_file() and p.suffix.casefold() in SUPPORTED_PANORAMA_EXTENSIONS),
            key=lambda p: p.as_posix().casefold(),
        )
        for image_path in files:
            stem_slug = slugify(image_path.stem)
            relative_path = image_path.relative_to(self.project_root).as_posix()
            match = by_slug.get(stem_slug)
            if match is not None:
                if match.get("panorama_file") != relative_path:
                    match["panorama_file"] = relative_path
                    changed += 1
                continue

            # Keep a stable pending record for an unknown image; no GPS is guessed.
            pending_id = f"pending-{stem_slug or 'panorama'}"
            existing = self.get_location(pending_id)
            if existing is None:
                pending = self._validate_location({
                    "id": pending_id,
                    "name": image_path.stem.replace("_", " ").replace("-", " ").title(),
                    "city": "",
                    "region": "",
                    "country": "",
                    "country_code": "",
                    "latitude": None,
                    "longitude": None,
                    "hint": "New local panorama. Add its real GPS coordinates to make it playable.",
                    "map_scope": "pending",
                    "panorama_file": relative_path,
                    "online_fallback_url": "",
                    "online_reference_url": "",
                    "online_fallback_type": "",
                    "playable": False,
                    "pending_coordinate_assignment": True,
                })
                self.locations.append(pending)
                by_slug[stem_slug] = pending
                added_pending += 1
            elif existing.get("panorama_file") != relative_path:
                for item in self.locations:
                    if item["id"] == pending_id:
                        item["panorama_file"] = relative_path
                        changed += 1
                        break

        if changed or added_pending:
            self.save()
        return {"files_found": len(files), "locations_updated": changed, "pending_added": added_pending}

    def resolve_panorama_path(self, location: dict[str, Any]) -> Path | None:
        """Resolve a stored relative panorama path without allowing root traversal."""
        relative = str(location.get("panorama_file", "")).strip()
        if not relative:
            return None
        candidate = (self.project_root / relative).resolve()
        try:
            candidate.relative_to(self.project_root)
        except ValueError:
            return None
        return candidate if candidate.is_file() else None

    def summary(self) -> dict[str, int]:
        playable = [x for x in self.locations if self.is_playable(x)]
        return {
            "total_locations": len(self.locations),
            "playable_locations": len(playable),
            "turkey_locations": sum(x.get("map_scope") == "turkey" for x in playable),
            "world_locations": sum(x.get("map_scope") == "world" for x in playable),
            "pending_panorama_locations": sum(not self.is_playable(x) for x in self.locations),
        }


if __name__ == "__main__":
    database = LocationsDB()
    print(json.dumps({"database": str(database.json_path), **database.summary()}, ensure_ascii=False, indent=2))
