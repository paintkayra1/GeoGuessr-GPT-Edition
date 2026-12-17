#!/usr/bin/env python3
"""Synchronize the desktop GeoGuessr GPT Edition assets into the Android app.

Default layout:
    GeoGuessr_GPT_Edition/
        sync_from_exe.py
        data/locations.json
        images/menu_bg.png
        images/panoramas/...
        www/data/locations.json
        www/images/...

Run from any working directory:
    python sync_from_exe.py

Optional custom roots:
    python sync_from_exe.py --desktop-root "C:/Games/GeoGuessr_GPT_Edition"
    python sync_from_exe.py --android-root "C:/Games/GeoGuessr_GPT_Edition"
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path


IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Copy desktop locations.json and the complete images folder into the Android www directory."
    )
    parser.add_argument(
        "--desktop-root",
        type=Path,
        default=Path(__file__).resolve().parent,
        help="Desktop project root containing data/ and images/ (default: this script's folder).",
    )
    parser.add_argument(
        "--android-root",
        type=Path,
        default=None,
        help="Capacitor project root (default: the desktop project root; www/ is updated there).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate and report what would be copied without changing files.",
    )
    return parser.parse_args()


def count_files(folder: Path, extensions: set[str] | None = None) -> int:
    if not folder.exists():
        return 0
    return sum(
        1
        for path in folder.rglob("*")
        if path.is_file() and (extensions is None or path.suffix.casefold() in extensions)
    )


def validate_locations_file(path: Path) -> tuple[int, int]:
    if not path.is_file():
        raise FileNotFoundError(f"Desktop location database was not found: {path}")
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"The desktop locations.json is not valid JSON: {exc}") from exc

    if isinstance(payload, list):
        locations = payload
    elif isinstance(payload, dict):
        locations = payload.get("locations")
    else:
        locations = None

    if not isinstance(locations, list):
        raise ValueError("locations.json must be an object containing a 'locations' array (or a legacy array).")

    seen: set[str] = set()
    playable = 0
    for index, item in enumerate(locations):
        if not isinstance(item, dict):
            raise ValueError(f"Location entry #{index + 1} is not a JSON object.")
        location_id = str(item.get("id", "")).strip()
        if not location_id:
            raise ValueError(f"Location entry #{index + 1} has no id.")
        key = location_id.casefold()
        if key in seen:
            raise ValueError(f"Duplicate location id in locations.json: {location_id}")
        seen.add(key)
        lat, lon = item.get("latitude"), item.get("longitude")
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
            playable += 1
    return len(locations), playable


def copy_file_atomically(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="wb", prefix=f".{destination.name}.", suffix=".tmp", dir=destination.parent, delete=False
    ) as handle:
        temporary = Path(handle.name)
        try:
            with source.open("rb") as source_handle:
                shutil.copyfileobj(source_handle, handle)
            handle.flush()
            os.fsync(handle.fileno())
        except Exception:
            temporary.unlink(missing_ok=True)
            raise
    os.replace(temporary, destination)


def replace_directory(source: Path, destination: Path) -> None:
    """Mirror a directory, removing stale destination files with rollback on failure."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(destination.name + ".sync_tmp")
    backup = destination.with_name(destination.name + ".sync_backup")
    shutil.rmtree(temporary, ignore_errors=True)
    shutil.rmtree(backup, ignore_errors=True)
    try:
        shutil.copytree(source, temporary, dirs_exist_ok=True)
        if destination.exists():
            os.replace(destination, backup)
        os.replace(temporary, destination)
        shutil.rmtree(backup, ignore_errors=True)
    except Exception:
        shutil.rmtree(temporary, ignore_errors=True)
        if backup.exists() and not destination.exists():
            os.replace(backup, destination)
        raise


def main() -> int:
    args = parse_args()
    desktop_root = args.desktop_root.expanduser().resolve()
    android_root = (args.android_root or desktop_root).expanduser().resolve()

    locations_source = desktop_root / "data" / "locations.json"
    images_source = desktop_root / "images"
    web_root = android_root / "www"
    locations_count, playable_count = validate_locations_file(locations_source)

    if not images_source.is_dir():
        raise FileNotFoundError(f"Desktop images folder was not found: {images_source}")

    image_count = count_files(images_source, IMAGE_EXTENSIONS)
    panorama_count = count_files(images_source / "panoramas", IMAGE_EXTENSIONS)
    locations_destination = web_root / "data" / "locations.json"
    images_destination = web_root / "images"

    print("GeoGuessr GPT Edition – Desktop → Android sync")
    print(f"Desktop root : {desktop_root}")
    print(f"Android root : {android_root}")
    print(f"Locations    : {locations_count} total / {playable_count} with coordinates")
    print(f"Image files  : {image_count} total / {panorama_count} panorama(s)")
    print(f"Target JSON  : {locations_destination}")
    print(f"Target images: {images_destination}")

    if args.dry_run:
        print("Dry run complete. No files were changed.")
        return 0

    if not web_root.is_dir():
        raise FileNotFoundError(
            f"Android www directory does not exist: {web_root}\n"
            "Extract the Android project package first, then run this script again."
        )

    copy_file_atomically(locations_source, locations_destination)
    replace_directory(images_source, images_destination)
    (images_destination / "panoramas").mkdir(parents=True, exist_ok=True)

    copied_images = count_files(images_destination, IMAGE_EXTENSIONS)
    copied_panoramas = count_files(images_destination / "panoramas", IMAGE_EXTENSIONS)
    print("\nSync completed successfully.")
    print(f"Verified JSON : {locations_destination.stat().st_size:,} bytes")
    print(f"Verified files: {copied_images} images / {copied_panoramas} panoramas")
    print("The desktop save file is not copied into www: export/import it inside the game so it is not overwritten by asset synchronization.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError) as exc:
        print(f"SYNC ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
