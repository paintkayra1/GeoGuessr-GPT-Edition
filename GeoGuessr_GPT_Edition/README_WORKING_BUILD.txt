GEOGUESSR GPT EDITION – FIXED CROSS-PLATFORM SOURCE PACKAGE

1) Desktop button fix
- game_ui.html loads Qt's qwebchannel.js from qrc:///qtwebchannel/qwebchannel.js.
- main.py exposes DesktopBridge.loadLocations(), so the mode buttons receive the dataset.
- For browser testing (without PyQt), serve the folder over HTTP: python -m http.server 8000, then visit http://localhost:8000/game_ui.html.

2) Google Street View
- Edit google-maps-config.js and set GOOGLE_MAPS_API_KEY.
- In Google Cloud enable Maps JavaScript API and billing, then restrict the key.
- The game uses the official interactive StreetViewPanorama viewer. It does not download, scrape, or bundle Street View images. If there is no panorama at a location or no key, a local/procedural fallback is shown.
- Google API usage may be chargeable; set quotas and billing alerts in Google Cloud.

3) Online cross-play (EXE + APK)
- A shared WebSocket room server is included in server/server.js. Deploy the repository as a Node web service (Render supports the included render.yaml; the server has its own lightweight package.json).
- After deploying, set the service's WSS URL in multiplayer-config.js, e.g. wss://YOUR-SERVICE.onrender.com.
- Commit/push the changed config. Both EXE and APK use this same WebSocket server and six-character room codes.
- The room host starts a five-round shared location set. Each player sends scores to the room scoreboard. Maximum 8 players per room.
- The server has no accounts or persistent rankings; room state is in memory and resets if the service restarts.

4) Windows EXE
  py -m venv .venv
  .venv\Scripts\activate
  python -m pip install --upgrade pip
  pip install -r requirements.txt
  python main.py
  python build_exe.py
- The EXE is in dist/GeoGuessr_GPT_Edition/. Keep the whole folder together.

5) Android APK from GitHub Actions
- Push the repository to GitHub. The build-apk.yml workflow creates release/GeoGuessr_GPT_Edition.apk and uploads it as an Actions artifact.
- The workflow uses Node 24 and Java 21. Download the artifact from GitHub Actions after the job passes.

6) Cross-save
- Both apps use gpt_edition_save.json version 2. Use Profile > Export/Import to move saves. The WebSocket server does not sync save files; it only handles multiplayer rooms/scores.

TEST NOTE
- JavaScript syntax, Python compilation, JSON loading and workflow file structure should be validated on the build runner. A Windows EXE and signed/release APK have not been prebuilt in this environment. GitHub Actions must run successfully before describing binaries as verified.

7) Required service/API setup before calling the build fully online:
- A Google Maps Platform API key is not included. Add one to google-maps-config.js and configure Maps JavaScript API + billing. Keep Google attribution visible and apply API restrictions/quotas.
- A multiplayer WebSocket endpoint is not embedded. Deploy server/server.js via render.yaml, then set the wss:// address in multiplayer-config.js.
- After changing either config, run python sync_from_exe.py before building the Android artifact so www contains matching settings.
