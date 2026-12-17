#!/usr/bin/env python3
"""Prepare Mapillary street imagery privately during CI builds.

MAPILLARY_ACCESS_TOKEN is used only by this build script. It is never
written into the Android/Windows runtime or the generated location metadata.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "data" / "locations.json"
GRAPH = "https://graph.mapillary.com/images"
GRAPH_ROOT = "https://graph.mapillary.com"
USER_AGENT = "GeoGuessr-GPT-Edition/1.0 (personal family game)"


def api_images(lat: float, lon: float, token: str) -> list[dict]:
    params = {
        "lat": str(lat),
        "lng": str(lon),
        "radius": "50",
        "limit": "10",
        "fields": "id,sequence,thumb_2048_url,thumb_1024_url,creator.username,creator.id,computed_geometry,captured_at,compass_angle,camera_type",
        "access_token": token,
    }
    request = Request(
        GRAPH + "?" + urlencode(params),
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    with urlopen(request, timeout=25) as response:
        payload = json.loads(response.read().decode("utf-8"))
    if isinstance(payload, dict) and payload.get("error"):
        raise RuntimeError("Mapillary API returned an error")
    return payload.get("data", []) if isinstance(payload, dict) else []


def api_sequence_image_ids(sequence_id: str, token: str) -> list[str]:
    if not sequence_id:
        return []
    params = {"sequence_id": sequence_id, "access_token": token}
    request = Request(
        GRAPH_ROOT + "/image_ids?" + urlencode(params),
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    with urlopen(request, timeout=25) as response:
        payload = json.loads(response.read().decode("utf-8"))
    rows = payload.get("data", []) if isinstance(payload, dict) else []
    ids = []
    for row in rows:
        image_id = row.get("id") if isinstance(row, dict) else row
        if image_id is not None and str(image_id).strip():
            ids.append(str(image_id).strip())
    return ids


def download_image(url: str, destination: Path) -> bool:
    if not url.startswith("https://"):
        return False
    request = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(request, timeout=35) as response:
        content_type = response.headers.get("Content-Type", "").lower()
        data = response.read()
    if not content_type.startswith("image/") or len(data) < 2048:
        return False
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(data)
    return True


def main() -> int:
    dataset = json.loads(SOURCE.read_text(encoding="utf-8"))
    locations = dataset.get("locations", [])
    token = os.environ.get("MAPILLARY_ACCESS_TOKEN", "").strip()

    keys = (
        "mapillary_photo", "mapillary_image_id", "mapillary_image_url",
        "mapillary_embed_url", "mapillary_creator", "mapillary_creator_id",
        "mapillary_compass_angle", "mapillary_captured_at", "mapillary_sequence_id",
        "mapillary_sequence_image_ids",
    )
    for item in locations:
        for key in keys:
            item.pop(key, None)

    downloaded = 0
    embedded = 0
    errors = 0
    image_ids_found = 0

    if not token:
        print("Mapillary token missing; building without Mapillary photos.")
    else:
        for index, item in enumerate(locations, start=1):
            try:
                images = api_images(float(item["latitude"]), float(item["longitude"]), token)
                # Prefer a sequence-backed capture so every playable location supports movement.
                selected = next(
                    (candidate for candidate in images if candidate.get("id") and candidate.get("sequence")
                     and (candidate.get("thumb_2048_url") or candidate.get("thumb_1024_url"))),
                    None,
                )
                if selected is None:
                    selected = next((candidate for candidate in images if candidate.get("id") and candidate.get("sequence")), None)
                if selected is None:
                    selected = next(
                        (candidate for candidate in images if candidate.get("id") and
                         (candidate.get("thumb_2048_url") or candidate.get("thumb_1024_url"))), None
                    )
                if selected is None:
                    selected = next((candidate for candidate in images if candidate.get("id")), None)

                if selected:
                    image_id = str(selected.get("id", ""))
                    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", image_id)
                    if not safe_id:
                        continue

                    creator = selected.get("creator") or {}
                    if not isinstance(creator, dict):
                        creator = {}

                    item["mapillary_image_id"] = image_id
                    item["mapillary_image_url"] = "https://www.mapillary.com/app/?pKey=" + image_id
                    item["mapillary_embed_url"] = (
                        "https://www.mapillary.com/embed?image_key=" + image_id
                        + "&map_style=Mapillary+dark&style=classic&x=0.5&y=0.5"
                    )
                    item["mapillary_creator"] = str(creator.get("username") or "Mapillary contributor")
                    item["mapillary_creator_id"] = str(creator.get("id") or "")
                    item["mapillary_compass_angle"] = selected.get("compass_angle")
                    item["mapillary_captured_at"] = selected.get("captured_at")
                    sequence_id = str(selected.get("sequence") or "")
                    item["mapillary_sequence_id"] = sequence_id
                    if sequence_id:
                        try:
                            sequence_ids = api_sequence_image_ids(sequence_id, token)
                            if image_id in sequence_ids:
                                sequence_index = sequence_ids.index(image_id)
                                sequence_ids = sequence_ids[max(0, sequence_index - 20): sequence_index + 21]
                            elif image_id:
                                sequence_ids = [image_id]
                            item["mapillary_sequence_image_ids"] = sequence_ids
                        except Exception as sequence_error:
                            print("Mapillary sequence {}/{} unavailable ({}).".format(index, len(locations), type(sequence_error).__name__))
                            item["mapillary_sequence_image_ids"] = [image_id]
                    else:
                        item["mapillary_sequence_image_ids"] = [image_id]
                    image_ids_found += 1

                    image_url = selected.get("thumb_2048_url") or selected.get("thumb_1024_url")
                    if image_url:
                        relative = "images/mapillary/" + safe_id + ".jpg"
                        if download_image(image_url, ROOT / relative):
                            item["mapillary_photo"] = relative
                            downloaded += 1
                    if "mapillary_photo" not in item:
                        embedded += 1
            except Exception as exc:
                errors += 1
                print("Mapillary lookup {}/{} failed ({}).".format(index, len(locations), type(exc).__name__))
            if index < len(locations):
                time.sleep(0.15)

    # Keep the runtime data identical for Android (www/) and Windows (root).
    output = json.dumps(dataset, ensure_ascii=False, indent=2) + "\n"
    for target in (ROOT / "data" / "locations.json", ROOT / "www" / "data" / "locations.json"):
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(output, encoding="utf-8")

    source_images = ROOT / "images" / "mapillary"
    if source_images.exists():
        target_images = ROOT / "www" / "images" / "mapillary"
        target_images.mkdir(parents=True, exist_ok=True)
        for image in source_images.glob("*.jpg"):
            shutil.copy2(image, target_images / image.name)

    movable = sum(1 for item in locations if len(item.get("mapillary_sequence_image_ids", [])) > 1)
    print(
        "Mapillary results: {} image IDs, {} downloaded photos, {} hosted embeds, {} movable sequences, {} lookup errors.".format(
            image_ids_found, downloaded, embedded, movable, errors
        )
    )
    if token and not image_ids_found:
        print("No nearby Mapillary imagery was found for this location set.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
