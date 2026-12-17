GeoGuessr GPT Edition - Phase 1
================================

Included:
- requirements.txt: PyQt6, PyQt6-WebEngine and PyInstaller dependencies.
- data/locations.json: 54 WGS84 location records (37 global, 17 in Türkiye).
- locations_db.py: shared JSON reader/writer, validation and panorama discovery.
- math_engine.py: Haversine distance, exponential scoring, compass bearing and stats.
- images/menu_bg.png: the user's uploaded main-menu image converted to PNG.
- images/panoramas/: folder for local 2:1 equirectangular panorama files.

Panorama naming:
- For automatic matching, name a file after a location id, for example:
  images/panoramas/paris-eiffel-tower.jpg
- Supported extensions: .jpg, .jpeg, .png, .webp
- An unrecognized panorama is registered as a pending non-playable entry.
  It is not assigned fabricated coordinates. Add its real latitude/longitude
  and set playable=true in data/locations.json to make it available in rounds.

Online fallback:
- Each record contains a coordinate-specific OpenStreetMap static-map image URL
  plus an OpenStreetMap reference URL. These are internet fallbacks, not 360-degree
  panorama images; the desktop panorama renderer in Phase 2 can use its procedural
  environment when no local 360 image is present.

The Android app should consume the same JSON field names and WGS84 coordinates.
Keep ids stable between desktop and Android releases.
