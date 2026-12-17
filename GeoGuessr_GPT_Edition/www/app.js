/* GeoGuessr GPT Edition - shared desktop/Android game runtime.
 * Street imagery is loaded from Mapillary photos bundled during the build.
 * No Google Maps API key is required.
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
    pinchDistance: 0, panoImage: null, panoRAF: 0, mapillaryPhotoActive: false,
    mapillarySequenceIds: [], mapillarySequenceIndex: 0, mapillaryRequestId: 0,
    roundSubmitted: false, transitionLocked: false,
    bridge: null, timer: null, seconds: 30,
    streak: 0, gameDistanceTotal: 0, gameRounds: 0, gameEnded: false, bridgeReady: null,
    save: structuredCloneSafe(DEFAULT_SAVE),
    multiplayer: { peer: null, connections: [], hostConnection: null, roomCode: '', playerId: '', playerName: '', isHost: false, players: [], connected: false, active: false, latestScores: {} }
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

  const PROFILE_KEY = 'gpt_edition_player_profile';
  const playerProfile = { name: 'Gezgin', photo: '' };
  function loadPlayerProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}');
      if (typeof saved.name === 'string' && saved.name.trim()) playerProfile.name = saved.name.trim().slice(0, 18);
      if (typeof saved.photo === 'string' && saved.photo.startsWith('data:image/')) playerProfile.photo = saved.photo;
    } catch (_) { /* keep defaults */ }
    const nameInput = $('profileNameInput');
    const avatar = $('profileAvatarPreview');
    if (nameInput) nameInput.value = playerProfile.name;
    if (avatar && playerProfile.photo) avatar.src = playerProfile.photo;
    const roomName = $('playerNameInput');
    if (roomName) roomName.value = playerProfile.name;
  }
  function savePlayerProfile() {
    const field = $('profileNameInput');
    playerProfile.name = (field && field.value.trim() || 'Gezgin').slice(0, 18);
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(playerProfile)); } catch (_) { toast('Profil fotoğrafı çok büyük. Daha küçük bir fotoğraf seç.'); return; }
    const roomName = $('playerNameInput');
    if (roomName) roomName.value = playerProfile.name;
    toast('Profil kaydedildi.');
  }
  function readProfilePhoto(file) {
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > 5 * 1024 * 1024) { toast('Fotoğraf en fazla 5 MB olabilir.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 320 / Math.max(image.width, image.height));
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        playerProfile.photo = canvas.toDataURL('image/jpeg', 0.78);
        $('profileAvatarPreview').src = playerProfile.photo;
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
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
    const imageLocations = state.locations.filter((location) =>
      Boolean(location.mapillary_image_id) && Array.isArray(location.mapillary_sequence_image_ids)
      && location.mapillary_sequence_image_ids.length > 1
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
    playGeoGuessrTransition('İLK KONUM YÜKLENİYOR', nextRound);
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
    state.roundSubmitted = false;
    $('roundLabel').textContent = state.mode === 'country'
      ? `DOĞRU ÜLKE SERİSİ · ${state.streak}`
      : `TUR ${state.round} / ${maxRounds()}`;
    $('scoreValue').textContent = state.total.toLocaleString('tr-TR');
    $('locationHint').textContent = 'Yol, tabelalar ve çevredeki ayrıntılara bak. Konumu bul!';
    $('panoramaHint').textContent = 'Konumu tahmin et';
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
          playGeoGuessrTransition('SERİ DEVAM EDİYOR', nextRound);
        } else {
          state.save.stats.currentCountryStreak = 0;
          toast('Yanlış ülke. Seri sona erdi. Doğru cevap: ' + state.current.country);
          playGeoGuessrTransition('DOĞRU CEVAP AÇILIYOR', finishGame);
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
  }

  function playGeoGuessrTransition(message, onComplete) {
    if (state.transitionLocked) return;
    const overlay = $('roundTransition');
    const label = $('transitionMessage');
    if (!overlay || !label) { if (typeof onComplete === 'function') onComplete(); return; }
    state.transitionLocked = true;
    label.textContent = message;
    overlay.hidden = false;
    overlay.classList.remove('active');
    void overlay.offsetWidth;
    overlay.classList.add('active');
    window.setTimeout(() => {
      overlay.hidden = true;
      overlay.classList.remove('active');
      state.transitionLocked = false;
      if (typeof onComplete === 'function') onComplete();
    }, 760);
  }

  function continueAfterResult() {
    if (state.transitionLocked) return;
    if (state.gameEnded) { returnToMenu(); return; }
    playGeoGuessrTransition('YENİ TUR HAZIRLANIYOR', () => {
      $('resultOverlay').hidden = true;
      if (state.round >= maxRounds() && state.mode !== 'country') finishGame();
      else nextRound();
    });
  }

  function submitGuess(timedOut = false) {
    if (state.gameEnded || state.roundSubmitted || !state.current) return;
    if (!state.guess && !timedOut) {
      toast('Önce haritadan bir tahmin pini bırak.');
      return;
    }
    window.clearInterval(state.timer);
    state.roundSubmitted = true;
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
    $('resultOverlay').hidden = true;
    $('mapOverlay').hidden = true;
    $('nextRoundButton').textContent = 'SONRAKİ TUR →';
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
    playGeoGuessrTransition('TAHMİNİN KONTROL EDİLİYOR', () => { $('resultOverlay').hidden = false; });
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
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      minZoom: 2,
      noWrap: false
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
    state.mapillarySequenceIds = [];
    state.mapillarySequenceIndex = 0;
    $('mapillaryStreetFrame').hidden = true;
    $('mapillaryStreetFrame').removeAttribute('src');
    $('mapillaryStreetImage').hidden = true;
    $('mapillaryStreetPhoto').removeAttribute('src');
    $('mapillaryStreetPhoto').hidden = false;
    $('previousLocationButton').parentElement.hidden = false;
    $('returnToStartButton').hidden = false;
    $('touchHint').textContent = '360° bakmak için sürükle · Yakınlaştırmak için iki parmak kullan';
    state.mapillaryPhotoActive = false;
    $('panoramaCanvas').hidden = false;
    if (state.panoRAF) cancelAnimationFrame(state.panoRAF);
    drawPanoramaFrame();
  }

  function mapillaryEmbedUrl(imageId) {
    return 'https://www.mapillary.com/embed?image_key=' + encodeURIComponent(imageId)
      + '&map_style=Mapillary+dark&style=classic&x=0.5&y=0.5';
  }

  function moveMapillarySequence(direction) {
    const ids = state.mapillarySequenceIds;
    if (!Array.isArray(ids) || ids.length < 2) { toast('Bu konumda hareketli sekans bulunmuyor.'); return; }
    const nextIndex = clamp(state.mapillarySequenceIndex + direction, 0, ids.length - 1);
    if (nextIndex === state.mapillarySequenceIndex) {
      toast(direction < 0 ? 'Sekansın başlangıcındasın.' : 'Sekansın sonundasın.');
      return;
    }
    state.mapillarySequenceIndex = nextIndex;
    const imageId = ids[nextIndex];
    const frame = $('mapillaryStreetFrame');
    frame.hidden = false;
    $('mapillaryStreetPhoto').hidden = true;
    $('mapillaryStreetImage').hidden = false;
    $('panoramaCanvas').hidden = true;
    $('panoramaLoading').hidden = true;
    $('mapillaryImageLink').href = 'https://www.mapillary.com/app/?pKey=' + encodeURIComponent(imageId);
    $('mapillaryImageLink').textContent = (state.current.city || state.current.name || 'Mapillary') + ' · ' + (nextIndex + 1) + '/' + ids.length;
    $('touchHint').textContent = 'Sokak boyunca ilerle · ' + (nextIndex + 1) + '/' + ids.length;
    frame.src = mapillaryEmbedUrl(imageId);
  }

  async function loadPanoramaForCurrentLocation() {
    const location = state.current;
    if (!location) return;
    state.mapillarySequenceIds = Array.isArray(location.mapillary_sequence_image_ids)
      ? [...new Set(location.mapillary_sequence_image_ids.map(String).filter(Boolean))] : [];
    const initialImageId = String(location.mapillary_image_id || '');
    if (initialImageId && !state.mapillarySequenceIds.includes(initialImageId)) state.mapillarySequenceIds.push(initialImageId);
    state.mapillarySequenceIndex = Math.max(0, state.mapillarySequenceIds.indexOf(initialImageId));
    $('panoramaLoading').hidden = false;
    $('streetViewNotice').hidden = true;
    $('panoramaLoading').querySelector('strong').textContent = 'Hareketli sokak görüntüsü hazırlanıyor…';

    const frame = $('mapillaryStreetFrame');
    const photo = $('mapillaryStreetPhoto');
    const embedUrl = initialImageId ? mapillaryEmbedUrl(initialImageId) : String(location.mapillary_embed_url || '').trim();
    const photoPath = String(location.mapillary_photo || '').trim();

    const showPhotoFallback = () => {
      if (!photoPath) {
        loadLocalOrProceduralPanorama(location);
        return;
      }
      frame.hidden = true;
      frame.removeAttribute('src');
      photo.hidden = false;
      photo.onload = () => {
        state.mapillaryPhotoActive = true;
        $('mapillaryStreetImage').hidden = false;
        $('panoramaCanvas').hidden = true;
        $('panoramaLoading').hidden = true;
        $('streetViewNotice').hidden = true;
        $('touchHint').textContent = state.mapillarySequenceIds.length > 1
          ? 'Okları kullanarak aynı sokak sekansında ilerle · ' + (state.mapillarySequenceIndex + 1) + '/' + state.mapillarySequenceIds.length
          : 'Bu tek kare fotoğraf; bu noktada devam eden sokak sekansı yok.';
        $('previousLocationButton').parentElement.hidden = state.mapillarySequenceIds.length < 2;
        $('returnToStartButton').hidden = true;
      };
      photo.onerror = () => {
        photo.removeAttribute('src');
        loadLocalOrProceduralPanorama(location);
      };
      photo.src = './' + photoPath.replace(/^\/+/, '');
    };

    if (embedUrl && /^https:\/\/www\.mapillary\.com\/embed\?/.test(embedUrl)) {
      frame.hidden = false;
      photo.hidden = true;
      frame.onload = () => {
        state.mapillaryPhotoActive = true;
        $('mapillaryStreetImage').hidden = false;
        $('panoramaCanvas').hidden = true;
        $('panoramaLoading').hidden = true;
        $('streetViewNotice').hidden = true;
        $('touchHint').textContent = state.mapillarySequenceIds.length > 1
          ? 'Sokak içinde ilerle · ' + (state.mapillarySequenceIndex + 1) + '/' + state.mapillarySequenceIds.length
          : 'Bu noktada devam eden bir Mapillary sokak sekansı bulunamadı.';
        $('previousLocationButton').parentElement.hidden = state.mapillarySequenceIds.length < 2;
        $('returnToStartButton').hidden = true;
      };
      frame.onerror = showPhotoFallback;
      frame.src = embedUrl;
      window.setTimeout(() => {
        if ($('panoramaLoading').hidden) return;
        if (frame.hidden || !frame.src) return;
        if (!state.mapillaryPhotoActive) showPhotoFallback();
      }, 14000);
    } else {
      showPhotoFallback();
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
    const heading = Number(location.mapillary_compass_angle);
    if (Number.isFinite(heading)) {
      state.lon = heading;
      $('compassDegrees').textContent = Math.round(heading) + '°';
      const directions = ['KUZEY', 'KD', 'DOĞU', 'GD', 'GÜNEY', 'GB', 'BATI', 'KB'];
      $('compassDirection').textContent = directions[Math.round(((heading % 360 + 360) % 360) / 45) % 8];
      $('compassNeedle').style.transform = 'rotate(' + heading + 'deg)';
    }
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
    state.lon = (state.lon + direction + 360) % 360;
    drawPanoramaFrame();
  }

  function returnToStart() {
    state.lon = 0; state.lat = 0; state.zoom = 1;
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

  function sendToParty(message) {
    const mp = state.multiplayer;
    if (mp.isHost) {
      mp.connections.forEach((connection) => {
        if (connection.open) connection.send(message);
      });
      return true;
    }
    if (mp.hostConnection && mp.hostConnection.open) {
      mp.hostConnection.send(message);
      return true;
    }
    setOnlineStatus('Parti bağlantısı kesildi. Yeniden bağlanmayı dene.', 'error');
    return false;
  }

  function updatePartyPlayers() {
    renderOnlinePlayers();
    if (state.multiplayer.isHost) sendToParty({ type: 'room-update', players: state.multiplayer.players });
  }

  function handleOnlineMessage(message, connection) {
    const mp = state.multiplayer;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'join') {
      if (!mp.isHost || mp.players.length >= 2) {
        connection.send({ type: 'error', message: 'Bu parti dolu. En fazla 2 kişi oynayabilir.' });
        connection.close();
        return;
      }
      const player = { id: String(message.playerId || Math.random().toString(36).slice(2, 10)), name: String(message.name || 'Misafir').slice(0, 18), isHost: false };
      connection.metadata = { playerId: player.id };
      mp.connections.push(connection);
      mp.players.push(player);
      connection.send({ type: 'welcome', code: mp.roomCode, playerId: player.id, players: mp.players });
      updatePartyPlayers();
      setOnlineStatus(player.name + ' partiye katıldı.', 'ok');
      return;
    }
    if (message.type === 'room-update') {
      mp.players = message.players || mp.players;
      renderOnlinePlayers();
      return;
    }
    if (message.type === 'game-start') {
      const targets = Array.isArray(message.targets) ? message.targets : [];
      if (!targets.length) return;
      mp.active = true;
      mp.latestScores = {};
      state.pool = targets;
      state.mode = 'classic';
      state.round = 0; state.total = 0; state.streak = 0;
      state.gameDistanceTotal = 0; state.gameRounds = 0; state.gameEnded = false;
      $('modeTitle').textContent = `Parti · ${mp.roomCode}`;
      $('timerPanel').hidden = true;
      $('countryChoices').hidden = true;
      $('openMapButton').hidden = false;
      showScreen('gameScreen');
      setOnlineStatus('Parti başladı! İkiniz de aynı 5 konumu oynuyorsunuz.', 'ok');
      renderOnlinePlayers();
      nextRound();
      return;
    }
    if (message.type === 'player-score') {
      if (mp.isHost) {
        mp.latestScores[message.playerId] = Number(message.totalScore || 0);
        renderOnlinePlayers();
        sendToParty({ type: 'score-update', playerId: message.playerId, totalScore: Number(message.totalScore || 0), players: mp.players });
      } else if (message.playerId) {
        mp.latestScores[message.playerId] = Number(message.totalScore || 0);
        renderOnlinePlayers();
      }
      return;
    }
    if (message.type === 'score-update') {
      mp.latestScores[message.playerId] = Number(message.totalScore || 0);
      renderOnlinePlayers();
      const player = mp.players.find((item) => item.id === message.playerId);
      if (player && message.playerId !== mp.playerId) toast(player.name + ': ' + Number(message.totalScore || 0).toLocaleString('tr-TR') + ' toplam puan');
      return;
    }
    if (message.type === 'error') setOnlineStatus(message.message || 'Parti hatası.', 'error');
  }

  function openOnlinePanel() {
    $('onlineOverlay').hidden = false;
    renderOnlinePlayers();
    setOnlineStatus('6 haneli parti kodu oluştur veya annenin gönderdiği kodu gir.');
  }

  function closePartyPeer() {
    const mp = state.multiplayer;
    try { if (mp.peer && !mp.peer.destroyed) mp.peer.destroy(); } catch (_) {}
    mp.peer = null; mp.connections = []; mp.hostConnection = null;
    mp.connected = false; mp.roomCode = ''; mp.playerId = '';
    mp.isHost = false; mp.players = []; mp.latestScores = {}; mp.active = false;
  }

  function createOnlineRoom() {
    if (typeof window.Peer !== 'function') {
      setOnlineStatus('Parti bağlantı kütüphanesi yüklenemedi. İnternet bağlantısını kontrol et.', 'error');
      return;
    }
    closePartyPeer();
    const mp = state.multiplayer;
    mp.playerName = ($('playerNameInput').value || 'Gezgin').trim().slice(0, 18) || 'Gezgin';
    mp.roomCode = String(Math.floor(100000 + Math.random() * 900000));
    mp.playerId = 'host';
    mp.isHost = true;
    mp.players = [{ id: 'host', name: mp.playerName, isHost: true }];
    setOnlineStatus('6 haneli parti oluşturuluyor…');
    const peer = new window.Peer('gptgeo-' + mp.roomCode);
    mp.peer = peer;
    peer.on('open', () => {
      mp.connected = true;
      $('roomCodeInput').value = mp.roomCode;
      renderOnlinePlayers();
      setOnlineStatus('Partin hazır! 6 haneli kodu annene gönder.', 'ok');
    });
    peer.on('connection', (connection) => {
      connection.on('data', (message) => handleOnlineMessage(message, connection));
      connection.on('close', () => {
        const id = connection.metadata && connection.metadata.playerId;
        mp.connections = mp.connections.filter((item) => item !== connection);
        if (id) mp.players = mp.players.filter((player) => player.id !== id);
        updatePartyPlayers();
      });
    });
    peer.on('error', (error) => {
      const detail = error && error.type === 'unavailable-id'
        ? 'Bu kod zaten kullanılıyor. Yeniden ODA OLUŞTUR’a bas.'
        : 'Parti sunucusuna bağlanılamadı: ' + (error && error.type || 'bağlantı hatası');
      setOnlineStatus(detail, 'error');
    });
  }

  function joinOnlineRoom() {
    if (typeof window.Peer !== 'function') {
      setOnlineStatus('Parti bağlantı kütüphanesi yüklenemedi. İnternet bağlantısını kontrol et.', 'error');
      return;
    }
    const code = ($('roomCodeInput').value || '').replace(/\D/g, '').slice(0, 6);
    if (!/^\d{6}$/.test(code)) { setOnlineStatus('Parti kodu tam 6 rakam olmalı.', 'error'); return; }
    closePartyPeer();
    const mp = state.multiplayer;
    mp.playerName = ($('playerNameInput').value || 'Gezgin').trim().slice(0, 18) || 'Gezgin';
    mp.roomCode = code;
    mp.playerId = 'p-' + Math.random().toString(36).slice(2, 9);
    setOnlineStatus('Partiye bağlanılıyor…');
    const peer = new window.Peer();
    mp.peer = peer;
    peer.on('open', () => {
      const connection = peer.connect('gptgeo-' + code, { reliable: true });
      mp.hostConnection = connection;
      connection.on('open', () => {
        mp.connected = true;
        connection.send({ type: 'join', name: mp.playerName, playerId: mp.playerId });
        setOnlineStatus('Partiye bağlandın. Oyunun başlamasını bekle.', 'ok');
      });
      connection.on('data', (message) => {
        if (message.type === 'welcome') {
          mp.players = message.players || [];
          mp.roomCode = message.code;
          mp.playerId = message.playerId;
          renderOnlinePlayers();
          $('onlineRoomCode').textContent = code;
          $('onlineRoomPanel').hidden = false;
          setOnlineStatus('Partiye katıldın! Bilgisayardaki oyuncu başlatınca oyun açılacak.', 'ok');
        } else handleOnlineMessage(message, connection);
      });
      connection.on('error', () => setOnlineStatus('Parti bulunamadı. Kodu kontrol edip tekrar dene.', 'error'));
      connection.on('close', () => setOnlineStatus('Parti bağlantısı kapandı.', 'error'));
    });
    peer.on('error', (error) => setOnlineStatus(error && error.type === 'peer-unavailable' ? 'Bu kodla açık bir parti bulunamadı.' : 'Bağlantı kurulamadı: ' + (error && error.type || 'hata'), 'error'));
  }

  function startOnlineMatch() {
    const mp = state.multiplayer;
    if (!mp.isHost || mp.players.length < 2) return;
    const targets = shuffle(state.locations.filter((item) => item.mapillary_image_id && Array.isArray(item.mapillary_sequence_image_ids) && item.mapillary_sequence_image_ids.length > 1)).slice(0, 5).map((item) => ({
      id: item.id, name: item.name, city: item.city, region: item.region,
      country: item.country, country_code: item.country_code,
      latitude: item.latitude, longitude: item.longitude,
      hint: item.hint, map_scope: item.map_scope, panorama_file: item.panorama_file,
      mapillary_photo: item.mapillary_photo, mapillary_image_id: item.mapillary_image_id,
      mapillary_image_url: item.mapillary_image_url, mapillary_creator: item.mapillary_creator,
      mapillary_creator_id: item.mapillary_creator_id, mapillary_compass_angle: item.mapillary_compass_angle,
      mapillary_embed_url: item.mapillary_embed_url, mapillary_sequence_image_ids: item.mapillary_sequence_image_ids
    }));
    if (targets.length < 5) { setOnlineStatus('Parti için en az 5 fotoğraflı konum gerekli.', 'error'); return; }
    mp.active = true;
    const message = { type: 'game-start', mode: 'classic', targets };
    sendToParty(message);
    handleOnlineMessage(message);
  }

  function reportOnlineScore(score, distanceKm) {
    if (!state.multiplayer.active) return;
    sendToParty({
      type: 'player-score', round: state.round, score,
      totalScore: state.total, distanceKm: Number.isFinite(distanceKm) ? distanceKm : null,
      playerId: state.multiplayer.playerId
    });
    if (state.multiplayer.isHost) {
      state.multiplayer.latestScores[state.multiplayer.playerId] = state.total;
      renderOnlinePlayers();
      sendToParty({ type: 'score-update', playerId: state.multiplayer.playerId, totalScore: state.total });
    }
  }

  function bindEvents() {
    document.querySelectorAll('[data-mode]').forEach((button) => {
      button.addEventListener('click', () => startGame(button.dataset.mode));
    });
    $('openMapButton').addEventListener('click', openMap);
    $('closeMapButton').addEventListener('click', closeMap);
    $('submitGuessButton').addEventListener('click', () => submitGuess(false));
    $('nextRoundButton').addEventListener('click', continueAfterResult);
    $('returnToStartButton').addEventListener('click', returnToStart);
    $('previousLocationButton').addEventListener('click', () => moveMapillarySequence(-1));
    $('nextLocationButton').addEventListener('click', () => moveMapillarySequence(1));
    $('backToMenuButton').addEventListener('click', returnToMenu);
    $('openProfileButton').addEventListener('click', () => { loadPlayerProfile(); updateProfile(); $('profileOverlay').hidden = false; });
    $('saveProfileButton').addEventListener('click', savePlayerProfile);
    $('profilePhotoInput').addEventListener('change', (event) => readProfilePhoto(event.target.files[0]));
    $('openAchievementsButton').addEventListener('click', () => { updateProfile(); $('achievementsOverlay').hidden = false; });
    $('openOnlineButton').addEventListener('click', openOnlinePanel);
    $('createRoomButton').addEventListener('click', createOnlineRoom);
    loadPlayerProfile();
    $('playerNameInput').value = playerProfile.name;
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
      if (state.mode === 'nmpz') return;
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
    loadPlayerProfile();
    bindEvents();
    state.bridgeReady = initializeDesktopBridge();
    loadStoredSave();
    setModeButtonsEnabled(false);
    $('datasetStatus').textContent = 'Konum verileri yükleniyor…';
    try {
      const data = await loadLocations();
      state.locations = Array.isArray(data) ? data : (data.locations || []);
      if (!state.locations.length) throw new Error('Konum listesi boş.');
      const photoCount = state.locations.filter((location) => Boolean(location.mapillary_image_id)).length;
      const moveCount = state.locations.filter((location) => Array.isArray(location.mapillary_sequence_image_ids) && location.mapillary_sequence_image_ids.length > 1).length;
      $('datasetStatus').textContent = photoCount
        ? state.locations.length + ' konum · ' + photoCount + ' gerçek görüntü · ' + moveCount + ' hareketli sokak'
        : state.locations.length + ' konum · gerçek görüntü paketi boş';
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
