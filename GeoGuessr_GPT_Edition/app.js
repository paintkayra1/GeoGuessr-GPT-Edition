/* GeoGuessr GPT Edition - shared desktop/Android game runtime.
 * Google Street View is loaded only through the official Maps JavaScript API.
 * A user-provided API key is required; no Google imagery is downloaded or cached.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ACHIEVEMENTS = [
    ['first5k', 'İlk 5K', 'İlk kez 5.000 puan kazan.'],
    ['sniper', 'Keskin Nişancı', '1 km altı hata yap.'],
    ['world10', 'Dünya Gezgini', 'Ülke Serisi modunda 10 doğru cevap ver.'],
    ['anadolu', 'Anadolu Uzmanı', 'Türkiye Özel Haritası oyununu tamamla.']
  ];
  const DEFAULT_SAVE = {
    version: 2,
    updatedAt: null,
    stats: {
      gamesPlayed: 0,
      roundsPlayed: 0,
      totalScore: 0,
      bestScore: 0,
      averageScore: 0,
      longestCountryStreak: 0,
      currentCountryStreak: 0,
      totalDistanceKm: 0,
      averageDistanceKm: 0
    },
    achievements: [],
    history: []
  };

  const state = {
    locations: [], mode: 'classic', pool: [], round: 0, total: 0,
    current: null, guess: null, map: null, marker: null, actualMarker: null,
    resultLine: null, mapFallback: false, mapZoom: 1,
    lon: 0, lat: 0, zoom: 1, pointerDown: false, lastPointer: null,
    pinchDistance: 0, panoImage: null, panoRAF: 0, googlePano: null, mapillaryPhotoActive: false,
    googleLoaded: false, bridge: null, timer: null, seconds: 30,
    streak: 0, gameDistanceTotal: 0, gameRounds: 0, gameEnded: false, bridgeReady: null,
    save: structuredCloneSafe(DEFAULT_SAVE),
    multiplayer: { socket: null, roomCode: '', playerId: '', playerName: '', isHost: false, players: [], connected: false, active: false, latestScores: {}, pendingAction: null }
  };

  function structuredCloneSafe(obj) { return JSON.parse(JSON.stringify(obj)); }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function randomItem(items) { return items[Math.floor(Math.random() * items.length)]; }
  function shuffle(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function toast(message) {
    const el = $('toastMessage');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(() => el.classList.remove('show'), 2600);
  }

  function playTone(frequency = 520, duration = 0.09, type = 'sine') {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      const context = new AudioContextClass();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.065, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + duration);
      oscillator.onended = () => context.close().catch(() => {});
    } catch (error) {
      console.debug('Audio unavailable:', error);
    }
  }

  function playPerfectChord() {
    playTone(523.25, 0.30, 'triangle');
    window.setTimeout(() => playTone(659.25, 0.30, 'triangle'), 90);
    window.setTimeout(() => playTone(783.99, 0.40, 'triangle'), 180);
  }

  function vibrate(pattern = 25) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) { /* vibration is optional */ }
  }

  function haversineKm(a, b) {
    const rad = (value) => value * Math.PI / 180;
    const dLat = rad(b.latitude - a.latitude);
    const dLon = rad(b.longitude - a.longitude);
    const lat1 = rad(a.latitude);
    const lat2 = rad(b.latitude);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function scoreForDistance(distanceKm, scaleKm) {
    if (!Number.isFinite(distanceKm)) return 0;
    if (distanceKm < 0.025) return 5000;
    return Math.round(5000 * Math.exp(-10 * distanceKm / scaleKm));
  }

  function bearingDegrees(a, b) {
    const rad = (value) => value * Math.PI / 180;
    const lat1 = rad(a.latitude), lat2 = rad(b.latitude), dLon = rad(b.longitude - a.longitude);
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function normalizeSave(input) {
    const result = structuredCloneSafe(DEFAULT_SAVE);
    if (!input || typeof input !== 'object') return result;
    const stats = input.stats && typeof input.stats === 'object' ? input.stats : {};
    result.version = 2;
    result.updatedAt = input.updatedAt || new Date().toISOString();
    for (const key of Object.keys(result.stats)) {
      const value = Number(stats[key]);
      result.stats[key] = Number.isFinite(value) && value >= 0 ? value : 0;
    }
    // Compatibility with the first desktop prototype's field names.
    if (!result.stats.gamesPlayed && Number(stats.totalGames) > 0) result.stats.gamesPlayed = Number(stats.totalGames);
    if (!result.stats.totalDistanceKm && Number(stats.averageDistanceKm) > 0) {
      result.stats.totalDistanceKm = Number(stats.averageDistanceKm);
    }
    if (Array.isArray(input.achievements)) result.achievements = [...new Set(input.achievements.filter((x) => typeof x === 'string'))];
    if (Array.isArray(input.history)) result.history = input.history.slice(-5000);
    result.stats.averageScore = result.stats.gamesPlayed ? Math.round(result.stats.totalScore / result.stats.gamesPlayed) : 0;
    result.stats.averageDistanceKm = result.stats.roundsPlayed ? result.stats.totalDistanceKm / result.stats.roundsPlayed : 0;
    return result;
  }

  function updateProfile() {
    const stats = state.save.stats;
    $('profileGames').textContent = String(stats.gamesPlayed || 0);
    $('profileBest').textContent = (stats.bestScore || 0).toLocaleString('tr-TR');
    $('profileAverage').textContent = Math.round(stats.averageScore || 0).toLocaleString('tr-TR');
    $('profileStreak').textContent = String(stats.longestCountryStreak || 0);
    $('achievementList').innerHTML = ACHIEVEMENTS.map(([id, name, description]) => {
      const unlocked = state.save.achievements.includes(id);
      return `<div class="achievement-item ${unlocked ? 'unlocked' : ''}"><span>${unlocked ? '🏆' : '🔒'}</span><div><b>${name}</b><small>${description}</small></div></div>`;
    }).join('');
  }

  function persist() {
    state.save.updatedAt = new Date().toISOString();
    state.save.stats.averageScore = state.save.stats.gamesPlayed
      ? Math.round(state.save.stats.totalScore / state.save.stats.gamesPlayed) : 0;
    state.save.stats.averageDistanceKm = state.save.stats.roundsPlayed
      ? state.save.stats.totalDistanceKm / state.save.stats.roundsPlayed : 0;
    try { localStorage.setItem('gpt_edition_save', JSON.stringify(state.save)); } catch (error) { console.warn('Local save unavailable', error); }
    if (state.bridge && typeof state.bridge.saveStats === 'function') {
      try { state.bridge.saveStats(JSON.stringify(state.save)); } catch (error) { console.warn('Desktop save bridge unavailable', error); }
    }
    updateProfile();
  }

  function unlock(id) {
    if (state.save.achievements.includes(id)) return;
    state.save.achievements.push(id);
    persist();
    toast('Başarım açıldı: ' + (ACHIEVEMENTS.find((x) => x[0] === id)?.[1] || id));
  }

  function applyImportedSave(raw) {
    try {
      const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
      state.save = normalizeSave(value);
      persist();
      toast('Kayıt başarıyla içe aktarıldı.');
    } catch (error) {
      toast('Kayıt dosyası okunamadı veya formatı geçersiz.');
    }
  }

  function initializeDesktopBridge() {
    if (!window.qt || !window.qt.webChannelTransport || !window.QWebChannel) return Promise.resolve(false);
    return new Promise((resolve) => {
    try {
      new QWebChannel(window.qt.webChannelTransport, (channel) => {
        state.bridge = channel.objects.desktopBridge;
        if (!state.bridge) { resolve(false); return; }
        resolve(true);
        if (typeof state.bridge.loadSave === 'function') {
          state.bridge.loadSave((raw) => {
            if (raw) {
              try { state.save = normalizeSave(JSON.parse(raw)); localStorage.setItem('gpt_edition_save', JSON.stringify(state.save)); }
              catch (error) { console.warn('Desktop save could not be loaded', error); }
              updateProfile();
            }
          });
        }
        if (state.bridge.saveImported && typeof state.bridge.saveImported.connect === 'function') {
          state.bridge.saveImported.connect((raw) => applyImportedSave(raw));
        }
      });
    } catch (error) {
      console.warn('Qt WebChannel unavailable:', error);
      resolve(false);
    }
    });
  }

  function loadStoredSave() {
    try {
      const value = localStorage.getItem('gpt_edition_save');
      if (value) state.save = normalizeSave(JSON.parse(value));
    } catch (error) {
      console.warn('Stored profile could not be read:', error);
    }
    updateProfile();
  }

  async function loadLocations() {
    if (state.bridgeReady) await state.bridgeReady;
    const bridge = state.bridge;
    if (bridge && typeof bridge.loadLocations === 'function') {
      return new Promise((resolve, reject) => bridge.loadLocations((raw) => {
        try { resolve(JSON.parse(raw)); } catch (error) { reject(error); }
      }));
    }
    return fetch('./data/locations.json', { cache: 'no-store' }).then((response) => {
      if (!response.ok) throw new Error('Konum dosyası alınamadı: ' + response.status);
      return response.json();
    });
  }

  function setModeButtonsEnabled(enabled) {
    document.querySelectorAll('[data-mode]').forEach((button) => { button.disabled = !enabled; });
  }

  function showScreen(screenId) {
    $('menuScreen').hidden = screenId !== 'menuScreen';
    $('gameScreen').hidden = screenId !== 'gameScreen';
  }

  function startGame(mode) {
    if (!state.locations.length) {
      toast('Konum verileri henüz yüklenmedi.');
      return;
    }
    state.multiplayer.active = false;
    state.mode = mode;
    const hasRealImagery = String(window.GOOGLE_MAPS_API_KEY || '').trim().length > 0;
    const imageLocations = state.locations.filter((location) =>
      Boolean(location.mapillary_photo || location.mapillary_image_id) || hasRealImagery
    );
    const candidates = mode === 'turkey'
      ? imageLocations.filter((location) => location.country_code === 'TR' || location.map_scope === 'turkey')
      : imageLocations.slice();
    if (!candidates.length) {
      toast('Gerçek sokak fotoğrafı bulunan konum yok. Mapillary kapsamını kontrol et.');
      return;
    }
    state.pool = shuffle(candidates);
    state.round = 0;
    state.total = 0;
    state.streak = 0;
    state.gameDistanceTotal = 0;
    state.gameRounds = 0;
    state.gameEnded = false;
    $('modeTitle').textContent = ({
      classic: 'Klasik Mod', country: 'Ülke Serisi', blitz: 'Zamana Karşı',
      nmpz: 'NMPZ Modu', turkey: 'Türkiye Özel Haritası'
    })[mode] || 'GeoGuessr GPT Edition';
    $('timerPanel').hidden = mode !== 'blitz';
    $('countryChoices').hidden = mode !== 'country';
    $('openMapButton').hidden = mode === 'country';
    showScreen('gameScreen');
    nextRound();
  }

  function maxRounds() {
    if (state.mode === 'classic' || state.mode === 'turkey') return 5;
    if (state.mode === 'blitz' || state.mode === 'nmpz') return 10;
    return Infinity;
  }

  function nextRound() {
    window.clearInterval(state.timer);
    if (state.mode !== 'country' && state.round >= maxRounds()) {
      finishGame();
      return;
    }
    if (state.mode === 'country' && state.round >= state.pool.length) {
      state.pool = shuffle(state.locations);
    }
    state.current = state.pool[state.round % state.pool.length];
    state.round += 1;
    state.guess = null;
    state.marker = null;
    $('roundLabel').textContent = state.mode === 'country'
      ? `DOĞRU ÜLKE SERİSİ · ${state.streak}`
      : `TUR ${state.round} / ${maxRounds()}`;
    $('scoreValue').textContent = state.total.toLocaleString('tr-TR');
    $('locationHint').textContent = state.current.hint || 'Çevreni incele ve konumu tahmin et.';
    $('panoramaHint').textContent = `${state.current.city || ''}${state.current.region ? ', ' + state.current.region : ''}`;
    $('panoramaHint').hidden = true;
    $('submitGuessButton').disabled = true;
    $('mapInstruction').textContent = 'Tahmin konumunu seç';
    $('mapOverlay').hidden = true;
    $('resultOverlay').hidden = true;
    if (state.map && window.L) {
      if (state.marker) state.map.removeLayer(state.marker);
      if (state.actualMarker) state.map.removeLayer(state.actualMarker);
      if (state.resultLine) state.map.removeLayer(state.resultLine);
      state.marker = state.actualMarker = state.resultLine = null;
      state.map.setView([20, 0], 2);
    }
    if (state.mode === 'country') renderCountryChoices();
    else $('countryChoices').hidden = true;
    resetPanorama();
    loadPanoramaForCurrentLocation();
    if (state.mode === 'blitz') startBlitzTimer();
  }

  function startBlitzTimer() {
    state.seconds = 30;
    $('timerValue').textContent = '30';
    state.timer = window.setInterval(() => {
      state.seconds -= 1;
      $('timerValue').textContent = String(Math.max(0, state.seconds));
      if (state.seconds <= 10 && state.seconds > 0) playTone(150 + (10 - state.seconds) * 11, 0.055, 'square');
      if (state.seconds <= 0) {
        window.clearInterval(state.timer);
        submitGuess(true);
      }
    }, 1000);
  }

  function renderCountryChoices() {
    const choices = $('countryChoices');
    choices.hidden = false;
    const uniqueCountries = [...new Set(state.locations.map((item) => item.country).filter(Boolean))];
    const options = shuffle(uniqueCountries).slice(0, 6);
    if (!options.includes(state.current.country)) options[0] = state.current.country;
    choices.innerHTML = shuffle(options).map((country) => `<button type="button" class="country-choice">${escapeHtml(country)}</button>`).join('');
    choices.querySelectorAll('button').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.disabled || state.gameEnded) return;
        choices.querySelectorAll('button').forEach((item) => { item.disabled = true; });
        if (button.textContent === state.current.country) {
          state.streak += 1;
          state.save.stats.longestCountryStreak = Math.max(state.save.stats.longestCountryStreak, state.streak);
          state.save.stats.currentCountryStreak = state.streak;
          if (state.streak >= 10) unlock('world10');
          playTone(780, 0.12);
          persist();
          toast('Doğru! Ülke serisi: ' + state.streak);
          window.setTimeout(nextRound, 650);
        } else {
          state.save.stats.currentCountryStreak = 0;
          toast('Yanlış ülke. Seri sona erdi. Doğru cevap: ' + state.current.country);
          finishGame();
        }
      });
    });
  }

  function finishGame() {
    if (state.gameEnded) return;
    state.gameEnded = true;
    window.clearInterval(state.timer);
    state.save.stats.gamesPlayed += 1;
    state.save.stats.totalScore += state.total;
    state.save.stats.bestScore = Math.max(state.save.stats.bestScore, state.total);
    state.save.stats.currentCountryStreak = state.mode === 'country' ? state.streak : state.save.stats.currentCountryStreak;
    if (state.mode === 'turkey') unlock('anadolu');
    persist();
    $('resultOverlay').hidden = false;
    $('perfectBadge').hidden = true;
    $('resultTitle').textContent = state.mode === 'country' ? 'Ülke serisi tamamlandı' : 'Oyun tamamlandı';
    $('roundScoreValue').textContent = state.total.toLocaleString('tr-TR');
    $('distanceValue').textContent = state.gameRounds ? `${(state.gameDistanceTotal / state.gameRounds).toFixed(1)} km ort. hata` : '—';
    $('actualLocationValue').textContent = `${state.round - 1} tur`; 
    $('actualCountryValue').textContent = 'Toplam skor';
    $('nextRoundButton').textContent = 'ANA MENÜYE DÖN';
    $('nextRoundButton').onclick = returnToMenu;
  }

  function submitGuess(timedOut = false) {
    if (state.gameEnded || !state.current) return;
    if (!state.guess && !timedOut) {
      toast('Önce haritadan bir tahmin pini bırak.');
      return;
    }
    window.clearInterval(state.timer);
    const distance = state.guess ? haversineKm(state.current, state.guess) : Infinity;
    const scale = state.mode === 'turkey' ? 1650 : 14916;
    const roundScore = Number.isFinite(distance) ? scoreForDistance(distance, scale) : 0;
    state.total += roundScore;
    state.gameRounds += 1;
    if (Number.isFinite(distance)) {
      state.gameDistanceTotal += distance;
      state.save.stats.roundsPlayed += 1;
      state.save.stats.totalDistanceKm += distance;
    }
    $('scoreValue').textContent = state.total.toLocaleString('tr-TR');
    $('roundScoreValue').textContent = roundScore.toLocaleString('tr-TR');
    $('distanceValue').textContent = Number.isFinite(distance)
      ? (distance < 1 ? `${Math.round(distance * 1000)} m` : `${distance.toFixed(1)} km`)
      : 'Süre doldu · Tahmin yok';
    $('actualLocationValue').textContent = state.current.name || state.current.city || 'Bilinmeyen konum';
    $('actualCountryValue').textContent = state.current.country || '';
    const perfect = Number.isFinite(distance) && distance < 0.025;
    $('perfectBadge').hidden = !perfect;
    $('resultTitle').textContent = perfect ? 'Mükemmel isabet!' : (timedOut ? 'Süre doldu' : 'Konum bulundu');
    $('resultOverlay').hidden = false;
    $('nextRoundButton').textContent = 'SONRAKİ TUR →';
    $('nextRoundButton').onclick = () => {
      $('resultOverlay').hidden = true;
      if (state.round >= maxRounds() && state.mode !== 'country') finishGame();
      else nextRound();
    };
    if (perfect) { playPerfectChord(); vibrate([45, 45, 100]); unlock('first5k'); }
    else playTone(440, 0.14);
    if (Number.isFinite(distance) && distance < 1) unlock('sniper');
    state.save.history.push({
      mode: state.mode, round: state.round, score: roundScore,
      distanceKm: Number.isFinite(distance) ? distance : null,
      locationId: state.current.id, at: new Date().toISOString()
    });
    if (state.save.history.length > 5000) state.save.history.splice(0, state.save.history.length - 5000);
    persist();
    reportOnlineScore(roundScore, distance);
    if (state.map && window.L && state.guess) {
      const actual = [state.current.latitude, state.current.longitude];
      const guessed = [state.guess.latitude, state.guess.longitude];
      state.resultLine = window.L.polyline([actual, guessed], { color: '#ffd166', dashArray: '8 8', weight: 3 }).addTo(state.map);
      state.actualMarker = window.L.circleMarker(actual, { radius: 7, color: '#31e3a2', fillColor: '#31e3a2', fillOpacity: 1 }).addTo(state.map);
      state.map.fitBounds([actual, guessed], { padding: [35, 35], maxZoom: 12 });
    }
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  function ensureLeaflet() {
    if (window.L) return Promise.resolve(true);
    if (ensureLeaflet.pending) return ensureLeaflet.pending;
    ensureLeaflet.pending = new Promise((resolve) => {
      const cssUrl = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      if (![...document.styleSheets].some((sheet) => sheet.href && sheet.href.includes('leaflet'))) {
        const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = cssUrl; document.head.appendChild(link);
      }
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => resolve(!!window.L);
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    return ensureLeaflet.pending;
  }

  async function openMap() {
    $('mapOverlay').hidden = false;
    const leafletLoaded = await ensureLeaflet();
    if (leafletLoaded) createLeafletMap(); else createFallbackMap();
    window.setTimeout(() => { if (state.map) state.map.invalidateSize(); }, 180);
  }

  function createLeafletMap() {
    if (!window.L) return createFallbackMap();
    if (state.map) { state.map.invalidateSize(); return; }
    const host = $('leafletMap');
    host.innerHTML = '';
    state.map = window.L.map(host, { worldCopyJump: true, minZoom: 2 }).setView([20, 0], 2);
    window.L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO', maxZoom: 19, subdomains: 'abcd'
    }).addTo(state.map);
    state.map.on('click', (event) => setGuess(event.latlng.lat, event.latlng.lng));
  }

  function createFallbackMap() {
    if (state.mapFallback) return;
    const host = $('leafletMap');
    host.innerHTML = '<div class="fallback-map"><div class="fallback-grid"></div><div class="fallback-equator"></div><div class="fallback-help">Haritaya dokunarak tahmin pini bırak<br><small>Çevrimiçi harita yüklenemedi · Basit dünya koordinat haritası</small></div><div id="fallbackGuessPin" class="fallback-pin" hidden>●</div></div>';
    state.mapFallback = true;
    host.querySelector('.fallback-map').addEventListener('click', (event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const x = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((event.clientY - rect.top) / rect.height, 0, 1);
      setGuess(90 - y * 180, x * 360 - 180, x * rect.width, y * rect.height);
    });
  }

  function setGuess(latitude, longitude, localX, localY) {
    state.guess = { latitude, longitude };
    if (state.map && window.L) {
      if (state.marker) state.map.removeLayer(state.marker);
      state.marker = window.L.marker([latitude, longitude], { title: 'Tahminin' }).addTo(state.map);
    } else {
      const pin = $('fallbackGuessPin');
      if (pin) {
        pin.hidden = false;
        pin.style.left = `${localX ?? (longitude + 180) / 360 * $('leafletMap').clientWidth}px`;
        pin.style.top = `${localY ?? (90 - latitude) / 180 * $('leafletMap').clientHeight}px`;
      }
    }
    $('submitGuessButton').disabled = false;
    $('mapInstruction').textContent = `${latitude.toFixed(3)}°, ${longitude.toFixed(3)}°`;
    playTone(700, 0.07);
    vibrate(20);
  }

  function closeMap() {
    $('mapOverlay').hidden = true;
    if (state.map) window.setTimeout(() => state.map.invalidateSize(), 100);
  }

  function resetPanorama() {
    state.lon = 0; state.lat = 0; state.zoom = 1;
    state.panoImage = null;
    if (state.googlePano) {
      try { state.googlePano.setVisible(false); } catch (_) { }
      state.googlePano = null;
    }
    $('googleStreetView').hidden = true;
    $('mapillaryStreetImage').hidden = true;
    $('mapillaryStreetPhoto').removeAttribute('src');
    $('mapillaryStreetPhoto').hidden = false;
    $('mapillaryStreetFrame').hidden = true;
    $('mapillaryStreetFrame').removeAttribute('src');
    $('previousLocationButton').parentElement.hidden = false;
    $('returnToStartButton').hidden = false;
    $('touchHint').textContent = '360° bakmak için sürükle · Yakınlaştırmak için iki parmak kullan';
    state.mapillaryPhotoActive = false;
    $('panoramaCanvas').hidden = false;
    if (state.panoRAF) cancelAnimationFrame(state.panoRAF);
    drawPanoramaFrame();
  }

  function loadGoogleMapsScript() {
    if (state.googleLoaded && window.google?.maps) return Promise.resolve(true);
    if (loadGoogleMapsScript.pending) return loadGoogleMapsScript.pending;
    const key = String(window.GOOGLE_MAPS_API_KEY || '').trim();
    if (!key || key === 'YOUR_GOOGLE_MAPS_API_KEY') return Promise.resolve(false);
    loadGoogleMapsScript.pending = new Promise((resolve) => {
      const script = document.createElement('script');
      script.async = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async`;
      script.onload = () => { state.googleLoaded = true; resolve(true); };
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    return loadGoogleMapsScript.pending;
  }

  async function loadPanoramaForCurrentLocation() {
    const location = state.current;
    if (!location) return;
    $('panoramaLoading').hidden = false;
    $('streetViewNotice').hidden = true;
    $('panoramaLoading').querySelector('strong').textContent = 'Gerçek sokak fotoğrafı hazırlanıyor…';

    // CI builds cache Mapillary imagery locally; the access token is not shipped.
    const photoPath = String(location.mapillary_photo || '').trim();
    const imageId = String(location.mapillary_image_id || '');
    if (!photoPath && imageId) {
      const frame = $('mapillaryStreetFrame');
      const embedUrl = String(location.mapillary_embed_url || (
        'https://www.mapillary.com/embed?image_key=' + encodeURIComponent(imageId)
        + '&map_style=Mapillary+dark&style=classic&x=0.5&y=0.5'
      ));
      frame.onload = () => {
        state.mapillaryPhotoActive = true;
        $('mapillaryStreetImage').hidden = false;
        frame.hidden = false;
        $('mapillaryStreetPhoto').hidden = true;
        $('googleStreetView').hidden = true;
        $('panoramaCanvas').hidden = true;
        $('panoramaLoading').hidden = true;
        $('streetViewNotice').hidden = true;
        $('previousLocationButton').parentElement.hidden = true;
        $('returnToStartButton').hidden = true;
        $('touchHint').textContent = 'Gerçek Mapillary sokak görüntüsü · Konumu haritada tahmin et';
        const imageLink = $('mapillaryImageLink');
        imageLink.href = location.mapillary_image_url || ('https://www.mapillary.com/app/?pKey=' + encodeURIComponent(imageId));
        imageLink.textContent = (location.city || location.name || 'Mapillary') + ' fotoğrafı';
        const creator = String(location.mapillary_creator || 'Mapillary katkıcısı');
        const creatorId = String(location.mapillary_creator_id || '');
        const creatorLink = $('mapillaryCreatorLink');
        creatorLink.href = creatorId
          ? 'https://www.mapillary.com/app/user/' + encodeURIComponent(creatorId)
          : imageLink.href;
        creatorLink.textContent = creator;
      };
      frame.onerror = () => {
        frame.hidden = true;
        frame.removeAttribute('src');
        loadGoogleOrLocalPanorama(location);
      };
      frame.src = embedUrl;
      return;
    }
    if (photoPath) {
      const photo = $('mapillaryStreetPhoto');
      $('mapillaryStreetFrame').hidden = true;
      photo.hidden = false;
      photo.onload = () => {
        state.mapillaryPhotoActive = true;
        $('mapillaryStreetImage').hidden = false;
        $('googleStreetView').hidden = true;
        $('panoramaCanvas').hidden = true;
        $('panoramaLoading').hidden = true;
        $('streetViewNotice').hidden = true;
        $('previousLocationButton').parentElement.hidden = true;
        $('returnToStartButton').hidden = true;
        $('touchHint').textContent = 'Gerçek Mapillary sokak fotoğrafı · Konumu haritada tahmin et';
        const heading = Number(location.mapillary_compass_angle);
        if (Number.isFinite(heading)) {
          state.lon = heading;
          $('compassDegrees').textContent = Math.round(heading) + '°';
          const directions = ['KUZEY', 'KD', 'DOĞU', 'GD', 'GÜNEY', 'GB', 'BATI', 'KB'];
          $('compassDirection').textContent = directions[Math.round(((heading % 360 + 360) % 360) / 45) % 8];
          $('compassNeedle').style.transform = 'rotate(' + heading + 'deg)';
        }
        const imageId = String(location.mapillary_image_id || '');
        const imageUrl = String(location.mapillary_image_url || (imageId
          ? 'https://www.mapillary.com/app/?pKey=' + encodeURIComponent(imageId)
          : 'https://www.mapillary.com/'));
        const imageLink = $('mapillaryImageLink');
        imageLink.href = imageUrl;
        imageLink.textContent = (location.city || location.name || 'Mapillary') + ' fotoğrafı';
        const creator = String(location.mapillary_creator || 'Mapillary katkıcısı');
        const creatorId = String(location.mapillary_creator_id || '');
        const creatorLink = $('mapillaryCreatorLink');
        creatorLink.href = creatorId
          ? 'https://www.mapillary.com/app/user/' + encodeURIComponent(creatorId)
          : imageUrl;
        creatorLink.textContent = creator;
      };
      photo.onerror = () => {
        photo.removeAttribute('src');
        loadGoogleOrLocalPanorama(location);
      };
      photo.src = './' + photoPath.replace(/^\/+/, '');
      return;
    }
    await loadGoogleOrLocalPanorama(location);
  }

  async function loadGoogleOrLocalPanorama(location) {
    $('panoramaLoading').hidden = false;
    $('panoramaLoading').querySelector('strong').textContent = 'Çevre görüntüsü hazırlanıyor…';
    const keyConfigured = String(window.GOOGLE_MAPS_API_KEY || '').trim().length > 0;
    if (keyConfigured && await loadGoogleMapsScript()) {
      try {
        const library = await window.google.maps.importLibrary('streetView');
        const service = new library.StreetViewService();
        service.getPanorama({ location: { lat: location.latitude, lng: location.longitude }, radius: 700 }, (data, status) => {
          if (status === window.google.maps.StreetViewStatus.OK && data?.location?.pano) {
            const host = $('googleStreetView');
            host.hidden = false;
            $('panoramaCanvas').hidden = true;
            state.googlePano = new library.StreetViewPanorama(host, {
              pano: data.location.pano,
              pov: { heading: 0, pitch: 0 },
              zoom: 0,
              addressControl: false,
              fullscreenControl: false,
              enableCloseButton: false,
              linksControl: state.mode !== 'nmpz',
              panControl: state.mode !== 'nmpz',
              zoomControl: state.mode !== 'nmpz',
              clickToGo: state.mode !== 'nmpz',
              scrollwheel: state.mode !== 'nmpz',
              motionTracking: false
            });
            $('panoramaLoading').hidden = true;
            $('streetViewNotice').hidden = true;
          } else {
            loadLocalOrProceduralPanorama(location);
          }
        });
        return;
      } catch (error) {
        console.warn('Google Street View initialization failed:', error);
      }
    }
    loadLocalOrProceduralPanorama(location);
  }

  function loadLocalOrProceduralPanorama(location) {
    const localPath = location.panorama_file ? './' + String(location.panorama_file).replace(/^\/+/, '') : '';
    if (localPath) {
      const image = new Image();
      image.onload = () => {
        state.panoImage = image;
        $('panoramaLoading').hidden = true;
        $('streetViewNotice').hidden = true;
        drawPanoramaFrame();
      };
      image.onerror = () => {
        state.panoImage = null;
        $('panoramaLoading').hidden = true;
        drawPanoramaFrame();
        $('streetViewNotice').textContent = 'Bu konumun gerçek sokak fotoğrafı bulunamadı.';
        $('streetViewNotice').hidden = false;
      };
      image.src = localPath;
    } else {
      $('panoramaLoading').hidden = true;
      drawPanoramaFrame();
      $('streetViewNotice').textContent = 'Bu konumun gerçek sokak fotoğrafı bulunamadı.';
      $('streetViewNotice').hidden = false;
    }
  }

  function drawPanoramaFrame() {
    const canvas = $('panoramaCanvas');
    if (!canvas || canvas.hidden) return;
    const ctx = canvas.getContext('2d');
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state.panoImage) {
      const image = state.panoImage;
      const cropWidth = image.width / state.zoom;
      const sourceX = ((state.lon / 360 * image.width - cropWidth / 2) % image.width + image.width) % image.width;
      const sourceHeight = image.height / state.zoom;
      const sourceY = clamp((image.height - sourceHeight) / 2 - state.lat / 180 * image.height, 0, image.height - sourceHeight);
      const sx1 = Math.min(cropWidth, image.width - sourceX);
      ctx.drawImage(image, sourceX, sourceY, sx1, sourceHeight, 0, 0, width * sx1 / cropWidth, height);
      if (sx1 < cropWidth) ctx.drawImage(image, 0, sourceY, cropWidth - sx1, sourceHeight, width * sx1 / cropWidth, 0, width * (cropWidth - sx1) / cropWidth, height);
    } else {
      const background = ctx.createLinearGradient(0, 0, 0, height);
      background.addColorStop(0, '#0b1c2b');
      background.addColorStop(1, '#02070c');
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#d8edf6';
      ctx.textAlign = 'center';
      ctx.font = '600 15px Segoe UI, Arial';
      ctx.fillText('GERÇEK SOKAK GÖRÜNTÜSÜ BULUNAMADI', width / 2, height / 2);
      ctx.textAlign = 'start';
    }
    $('compassDegrees').textContent = `${Math.round((state.lon % 360 + 360) % 360)}°`;
    const directions = ['KUZEY', 'KD', 'DOĞU', 'GD', 'GÜNEY', 'GB', 'BATI', 'KB'];
    $('compassDirection').textContent = directions[Math.round(((state.lon % 360 + 360) % 360) / 45) % 8];
    $('compassNeedle').style.transform = `rotate(${state.lon}deg)`;
    state.panoRAF = requestAnimationFrame(drawPanoramaFrame);
  }

  function rotateView(direction) {
    if (state.mode === 'nmpz') return;
    if (state.googlePano) {
      const pov = state.googlePano.getPov();
      state.googlePano.setPov({ ...pov, heading: (pov.heading + direction + 360) % 360 });
    } else {
      state.lon = (state.lon + direction + 360) % 360;
      drawPanoramaFrame();
    }
  }

  function returnToStart() {
    state.lon = 0; state.lat = 0; state.zoom = 1;
    if (state.googlePano) state.googlePano.setPov({ heading: 0, pitch: 0 });
    drawPanoramaFrame();
  }

  function exportSave() {
    const raw = JSON.stringify(state.save, null, 2);
    if (state.bridge && typeof state.bridge.exportSave === 'function') {
      state.bridge.exportSave(raw);
      return;
    }
    const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'gpt_edition_save.json';
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function importSaveFile(file) {
    if (!file) return;
    try { applyImportedSave(await file.text()); }
    finally { $('importSaveInput').value = ''; }
  }

  function returnToMenu() {
    window.clearInterval(state.timer);
    $('resultOverlay').hidden = true;
    $('mapOverlay').hidden = true;
    $('profileOverlay').hidden = true;
    $('achievementsOverlay').hidden = true;
    $('countryChoices').hidden = true;
    showScreen('menuScreen');
    $('nextRoundButton').textContent = 'SONRAKİ TUR →';
  }

  function setOnlineStatus(message, kind = '') {
    const element = $('onlineStatus');
    if (!element) return;
    element.textContent = message;
    element.className = `online-status ${kind}`.trim();
  }

  function renderOnlinePlayers() {
    const host = $('onlinePlayersList');
    if (!host) return;
    host.innerHTML = state.multiplayer.players.map((player) => {
      const points = state.multiplayer.latestScores[player.id];
      return `<div class="online-player"><span>${escapeHtml(player.name)}${player.isHost ? ' · Sunucu' : ''}</span><small>${points == null ? 'Hazır' : `${points.toLocaleString('tr-TR')} puan`}</small></div>`;
    }).join('') || '<small>Henüz oyuncu yok.</small>';
    $('startOnlineGameButton').disabled = !state.multiplayer.isHost || state.multiplayer.players.length < 2;
    $('onlineRoomCode').textContent = state.multiplayer.roomCode || '------';
    $('onlineRoomPanel').hidden = !state.multiplayer.roomCode;
  }

  function sendOnline(message) {
    const socket = state.multiplayer.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setOnlineStatus('Sunucuya bağlı değilsin. Sunucu adresini yapılandırıp yeniden bağlan.', 'error');
      return false;
    }
    socket.send(JSON.stringify(message));
    return true;
  }

  function connectOnline() {
    const address = String(window.GPT_MULTIPLAYER_URL || '').trim();
    if (!address) {
      setOnlineStatus('Çevrim içi oyun sunucusu henüz ayarlanmamış. multiplayer-config.js içine WSS adresini yaz.', 'error');
      return;
    }
    if (state.multiplayer.socket && [WebSocket.OPEN, WebSocket.CONNECTING].includes(state.multiplayer.socket.readyState)) {
      setOnlineStatus(state.multiplayer.connected ? 'Sunucuya bağlı.' : 'Sunucuya bağlanılıyor…', state.multiplayer.connected ? 'ok' : '');
      return;
    }
    setOnlineStatus('Sunucuya bağlanılıyor…');
    try {
      const socket = new WebSocket(address);
      state.multiplayer.socket = socket;
      socket.addEventListener('open', () => {
        state.multiplayer.connected = true;
        setOnlineStatus('Sunucuya bağlandı. Oda oluşturabilir veya kodla katılabilirsin.', 'ok');
        if (state.multiplayer.pendingAction) {
          const pending = state.multiplayer.pendingAction;
          state.multiplayer.pendingAction = null;
          sendOnline(pending);
        }
      });
      socket.addEventListener('message', (event) => {
        let message;
        try { message = JSON.parse(event.data); } catch (_) { return; }
        handleOnlineMessage(message);
      });
      socket.addEventListener('close', () => {
        state.multiplayer.connected = false;
        setOnlineStatus('Sunucu bağlantısı kesildi.', 'error');
      });
      socket.addEventListener('error', () => setOnlineStatus('Sunucuya bağlanılamadı. WSS adresini ve sunucu durumunu kontrol et.', 'error'));
    } catch (error) {
      setOnlineStatus(`Bağlantı hatası: ${error.message}`, 'error');
    }
  }

  function handleOnlineMessage(message) {
    if (message.type === 'error') { setOnlineStatus(message.message || 'Sunucu hatası.', 'error'); return; }
    if (message.type === 'room-created' || message.type === 'room-joined') {
      state.multiplayer.roomCode = message.code;
      state.multiplayer.playerId = message.playerId;
      state.multiplayer.isHost = !!message.isHost;
      state.multiplayer.players = message.players || [];
      $('roomCodeInput').value = message.code;
      setOnlineStatus(message.type === 'room-created' ? 'Oda açıldı. Kodu arkadaşınla paylaş.' : 'Odaya katıldın. Oyun sahibinin başlatmasını bekle.', 'ok');
      renderOnlinePlayers();
      return;
    }
    if (message.type === 'room-update') {
      state.multiplayer.players = message.players || [];
      renderOnlinePlayers();
      return;
    }
    if (message.type === 'player-score') {
      state.multiplayer.latestScores[message.playerId] = Number(message.totalScore || message.score || 0);
      state.multiplayer.players = message.players || state.multiplayer.players;
      renderOnlinePlayers();
      const player = state.multiplayer.players.find((item) => item.id === message.playerId);
      if (player && message.playerId !== state.multiplayer.playerId) toast(`${player.name}: ${Number(message.score || 0).toLocaleString('tr-TR')} puan`);
      return;
    }
    if (message.type === 'game-start') {
      const targets = Array.isArray(message.targets) ? message.targets : [];
      if (!targets.length) { setOnlineStatus('Sunucu geçerli tur konumları göndermedi.', 'error'); return; }
      state.multiplayer.active = true;
      state.multiplayer.latestScores = {};
      state.pool = targets;
      state.mode = message.mode === 'turkey' ? 'turkey' : 'classic';
      state.round = 0; state.total = 0; state.streak = 0;
      state.gameDistanceTotal = 0; state.gameRounds = 0; state.gameEnded = false;
      $('modeTitle').textContent = `Çevrim içi · ${state.multiplayer.roomCode}`;
      $('timerPanel').hidden = true;
      $('countryChoices').hidden = true;
      $('openMapButton').hidden = false;
      showScreen('gameScreen');
      setOnlineStatus('Maç başladı! Aynı 5 konum bütün oyunculara gönderildi.', 'ok');
      renderOnlinePlayers();
      nextRound();
      return;
    }
    if (message.type === 'player-left') {
      state.multiplayer.players = message.players || [];
      renderOnlinePlayers();
      toast(`${message.name || 'Bir oyuncu'} odadan ayrıldı.`);
    }
  }

  function openOnlinePanel() {
    $('onlineOverlay').hidden = false;
    connectOnline();
    renderOnlinePlayers();
  }

  function createOnlineRoom() {
    state.multiplayer.playerName = ($('playerNameInput').value || 'Gezgin').trim().slice(0, 18) || 'Gezgin';
    const action = { type: 'create-room', name: state.multiplayer.playerName };
    if (state.multiplayer.socket && state.multiplayer.socket.readyState === WebSocket.OPEN) sendOnline(action);
    else { state.multiplayer.pendingAction = action; connectOnline(); }
  }

  function joinOnlineRoom() {
    state.multiplayer.playerName = ($('playerNameInput').value || 'Gezgin').trim().slice(0, 18) || 'Gezgin';
    const code = ($('roomCodeInput').value || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) { setOnlineStatus('Oda kodu 6 karakter olmalı.', 'error'); return; }
    const action = { type: 'join-room', code, name: state.multiplayer.playerName };
    if (state.multiplayer.socket && state.multiplayer.socket.readyState === WebSocket.OPEN) sendOnline(action);
    else { state.multiplayer.pendingAction = action; connectOnline(); }
  }

  function startOnlineMatch() {
    if (!state.multiplayer.isHost || state.multiplayer.players.length < 2) return;
    const mode = 'classic';
    const targets = shuffle(state.locations).slice(0, 5).map((item) => ({
      id: item.id, name: item.name, city: item.city, region: item.region,
      country: item.country, country_code: item.country_code,
      latitude: item.latitude, longitude: item.longitude,
      hint: item.hint, map_scope: item.map_scope, panorama_file: item.panorama_file
    }));
    sendOnline({ type: 'start-game', mode, targets });
  }

  function reportOnlineScore(score, distanceKm) {
    if (!state.multiplayer.active) return;
    sendOnline({
      type: 'player-score', round: state.round, score,
      totalScore: state.total, distanceKm: Number.isFinite(distanceKm) ? distanceKm : null,
      playerId: state.multiplayer.playerId
    });
  }

  function bindEvents() {
    document.querySelectorAll('[data-mode]').forEach((button) => {
      button.addEventListener('click', () => startGame(button.dataset.mode));
    });
    $('openMapButton').addEventListener('click', openMap);
    $('closeMapButton').addEventListener('click', closeMap);
    $('submitGuessButton').addEventListener('click', () => submitGuess(false));
    $('nextRoundButton').addEventListener('click', () => {
      if (state.gameEnded) returnToMenu();
      else { $('resultOverlay').hidden = true; nextRound(); }
    });
    $('returnToStartButton').addEventListener('click', returnToStart);
    $('previousLocationButton').addEventListener('click', () => rotateView(-45));
    $('nextLocationButton').addEventListener('click', () => rotateView(45));
    $('backToMenuButton').addEventListener('click', returnToMenu);
    $('openProfileButton').addEventListener('click', () => { updateProfile(); $('profileOverlay').hidden = false; });
    $('openAchievementsButton').addEventListener('click', () => { updateProfile(); $('achievementsOverlay').hidden = false; });
    $('openOnlineButton').addEventListener('click', openOnlinePanel);
    $('createRoomButton').addEventListener('click', createOnlineRoom);
    $('joinRoomButton').addEventListener('click', joinOnlineRoom);
    $('startOnlineGameButton').addEventListener('click', startOnlineMatch);
    document.querySelectorAll('[data-close]').forEach((button) => {
      button.addEventListener('click', () => { const target = $(button.dataset.close); if (target) target.hidden = true; });
    });
    $('exportSaveButton').addEventListener('click', exportSave);
    $('importSaveInput').addEventListener('change', (event) => importSaveFile(event.target.files[0]));
    $('mapSizeButton').addEventListener('click', () => {
      $('mapOverlay').classList.toggle('expanded');
      window.setTimeout(() => { if (state.map) state.map.invalidateSize(); }, 180);
    });
    const canvas = $('panoramaCanvas');
    canvas.addEventListener('pointerdown', (event) => {
      if (state.mode === 'nmpz' || state.googlePano) return;
      state.pointerDown = true; state.lastPointer = [event.clientX, event.clientY];
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!state.pointerDown || !state.lastPointer || state.mode === 'nmpz') return;
      const dx = event.clientX - state.lastPointer[0];
      const dy = event.clientY - state.lastPointer[1];
      state.lastPointer = [event.clientX, event.clientY];
      state.lon = (state.lon - dx * 0.22 + 360) % 360;
      state.lat = clamp(state.lat + dy * 0.16, -75, 75);
    });
    const stopDrag = () => { state.pointerDown = false; state.lastPointer = null; };
    canvas.addEventListener('pointerup', stopDrag);
    canvas.addEventListener('pointercancel', stopDrag);
    canvas.addEventListener('wheel', (event) => {
      if (state.mode === 'nmpz') return;
      event.preventDefault(); state.zoom = clamp(state.zoom - event.deltaY * 0.001, 1, 3);
    }, { passive: false });
    canvas.addEventListener('touchstart', (event) => {
      if (state.mode === 'nmpz') return;
      if (event.touches.length === 2) state.pinchDistance = Math.hypot(
        event.touches[0].clientX - event.touches[1].clientX,
        event.touches[0].clientY - event.touches[1].clientY
      );
    }, { passive: true });
    canvas.addEventListener('touchmove', (event) => {
      if (state.mode === 'nmpz') return;
      if (event.touches.length === 2) {
        const distance = Math.hypot(event.touches[0].clientX - event.touches[1].clientX, event.touches[0].clientY - event.touches[1].clientY);
        if (state.pinchDistance) state.zoom = clamp(state.zoom * distance / state.pinchDistance, 1, 3);
        state.pinchDistance = distance;
      }
    }, { passive: true });
    canvas.addEventListener('touchend', () => { state.pinchDistance = 0; }, { passive: true });
    window.addEventListener('resize', () => drawPanoramaFrame());
  }

  async function initialize() {
    bindEvents();
    state.bridgeReady = initializeDesktopBridge();
    loadStoredSave();
    setModeButtonsEnabled(false);
    $('datasetStatus').textContent = 'Konum verileri yükleniyor…';
    try {
      const data = await loadLocations();
      state.locations = Array.isArray(data) ? data : (data.locations || []);
      if (!state.locations.length) throw new Error('Konum listesi boş.');
      const photoCount = state.locations.filter((location) => Boolean(location.mapillary_photo || location.mapillary_image_id)).length;
      $('datasetStatus').textContent = photoCount
        ? state.locations.length + ' konum · ' + photoCount + ' gerçek fotoğraf'
        : state.locations.length + ' konum · gerçek fotoğraf paketi boş';
      setModeButtonsEnabled(true);
    } catch (error) {
      console.error(error);
      $('datasetStatus').textContent = 'Konum dosyası okunamadı';
      toast('data/locations.json dosyasını kontrol et.');
    }
    if (state.locations.length) drawPanoramaFrame();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize);
  else initialize();
})();
