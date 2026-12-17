GEOGUESSR GPT EDITION – ANDROID PHASE 1
======================================

This is the shared desktop + Android project root. The Capacitor Android source
is intentionally staged: Phase 1 supplies the synchronization bridge, npm
manifest, Capacitor configuration, and mobile HTML structure. Phase 2 supplies
the full mobile CSS/JavaScript runtime and GitHub Actions APK workflow.

FILES ADDED IN THIS PHASE
-------------------------
sync_from_exe.py         Copies desktop data/locations.json and images/ to www/.
package.json             Capacitor 9 + Three.js + Leaflet + native plugin packages.
capacitor.config.json    App identity and web output configuration.
www/index.html           Mobile-first app shell and all required UI elements.
www/data/locations.json  Initial synchronized copy of the shared location set.
www/images/menu_bg.png   Initial synchronized copy of the desktop menu image.

DEFAULT FOLDER STRUCTURE
------------------------
GeoGuessr_GPT_Edition/
  data/locations.json
  images/menu_bg.png
  images/panoramas/
  sync_from_exe.py
  package.json
  capacitor.config.json
  www/
    index.html
    style.css                 (Phase 2)
    app.js                    (Phase 2)
    data/locations.json
    images/menu_bg.png
    images/panoramas/
  .github/workflows/
    build-apk.yml             (Phase 2)

SYNCHRONIZE ASSETS
------------------
From the project root, run:
    python sync_from_exe.py

Validate without copying:
    python sync_from_exe.py --dry-run

The script mirrors the complete images/ directory, so stale files are removed
from www/images. It validates the JSON before writing and replaces the images
folder with rollback protection. It deliberately does not copy the save game:
players must use the in-game JSON Export/Import feature so a device's progress
is never overwritten by a static asset sync.

CAPACITOR APP IDENTITY
----------------------
App name:    GeoGuessr GPT Edition
App ID:      com.gptedition.geoguessr
Web folder:  www
Output APK:  GeoGuessr_GPT_Edition.apk (produced by the Phase 2 workflow)

IMPORTANT STATUS
----------------
This Phase 1 bundle is not yet a complete installable Android app. The HTML
references style.css and app.js, and the build workflow is supplied in Phase 2.
The previously delivered desktop Phase 1 also does not yet contain its main.py,
game_ui.html or build_exe.py; those desktop runtime files must be completed
before claiming desktop executable / cross-save parity. The next development
phase will align both clients to one explicit gpt_edition_save.json schema.
