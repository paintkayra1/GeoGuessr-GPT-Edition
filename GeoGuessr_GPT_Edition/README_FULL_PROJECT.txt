GeoGuessr GPT Edition – Birleşik Proje

İÇERİK
- Masaüstü PyQt6 uygulaması: main.py + game_ui.html + style.css + app.js
- EXE derleme: build_exe.py
- Ortak konum verisi: data/locations.json
- Görseller: images/menu_bg.png ve images/panoramas/
- Android Capacitor uygulaması: www/, package.json, capacitor.config.json
- Android bulut derleme: .github/workflows/build-apk.yml
- Senkronizasyon: sync_from_exe.py

MASAÜSTÜ ÇALIŞTIRMA (Windows)
1. Python 3.10+ kurun ve kurulumda Add Python to PATH seçin.
2. Proje klasöründe terminal açın.
3. python -m pip install -r requirements.txt
4. python main.py
5. EXE üretmek için python build_exe.py
6. Tek klasörlü dağıtım dist/GeoGuessr_GPT_Edition/ içindedir. EXE dosyası bu klasörün içindedir.

ANDROID / GITHUB
1. Tüm proje kökünü bir GitHub deposuna yükleyin.
2. main veya master dalına push yapın.
3. Actions sekmesinde Build GeoGuessr GPT Edition APK iş akışını açın.
4. Tamamlanan çalışmanın Artifacts bölümünden GeoGuessr_GPT_Edition-apk dosyasını indirin.
5. ZIP artifact içindeki GeoGuessr_GPT_Edition.apk dosyasını Android'e aktarın.

MASAÜSTÜNDEN ANDROID'E VERİ AKTARIMI
python sync_from_exe.py
Komut data/locations.json ve images/ ağacını www/data ve www/images içine kopyalar.

NOTLAR
- APK workflow debug APK üretir; mağaza dağıtımı için imzalı release yapılandırması ayrıca gerekir.
- Leaflet harita karoları ve Three.js CDN bağımlılıkları ilk yüklemede internet ister. Yerel panorama fotoğrafları images/panoramas içine eklenebilir.
- Panorama dosyaları 2:1 equirectangular fotoğraf olarak sağlanmalıdır. Mevcut web arayüzünde fotoğraf/yerel panoramanın gerçek Three.js küresine bağlanması sonraki geliştirme adımıdır; mevcut görünüm prosedürel 360 derece sahnedir.
- Ortak kayıt biçimi gpt_edition_save.json adıyla dışa/içe aktarılır. Mobil ve masaüstü tarayıcı depolaması aynı cihazlar arasında otomatik eşitlenmez; dosya aktarımı gerekir.
- Proje kaynak paketi EXE dosyasının kendisini içermez; EXE Windows üzerinde build_exe.py ile derlenir.
