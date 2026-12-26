# PRD: Alur Animasi 3D Sinematik — "Jakarta Hari Ini" (Remotion)

## 1. Ringkasan Proyek & Konsep

Membuat video animasi 3D sinematik bergaya *story-driven edit* untuk platform **TikTok (9:16, 60 fps)** menggunakan **Remotion (`@remotion/three`)**, React Three Fiber, dan Drei. Animasi ini memadukan **3 aset kendaraan `.glb` realistis** ke dalam **dunia/map bergaya Minecraft (Jakarta malam hari saat hujan)** dengan karakter Minecraft ber-skin kustom.

* **Format Video:** `1080 x 1920` (9:16 Vertikal), `60 fps`.
* **Total Durasi:** `67 detik` (`4.020 frames`) — *seluruh timestamp diparameterisasi di `timeline.ts` agar mudah disesuaikan presisi ke file audio*.
* **Audio:** Lagu **"Jakarta Hari Ini" — For Revenge** (menggunakan `<Audio>` Remotion dengan `startFrom` di detik `1:26` / `86 * 60 = 5160 frames`).

## 2. Daftar Aset & Mapping Folder Remotion

Salin aset dari folder proyek lokal (`3D Model/` dan `Skin Minecraft/`) ke dalam folder `public/` Remotion lalu panggil menggunakan `staticFile()`:

1. **Model Kendaraan 3D (`.glb`) — `public/models/`:**
   * `public/models/pajero-modified.glb` *(20,1 MB)* — **Wajib optimasi:** kompres tekstur/geometri via `gltf-transform` (Draco + WebP max 2K) sebelum render agar tidak *out-of-memory* saat render 60 fps.
   * `public/models/ferrari-f8.glb` *(6,87 MB)*
   * `public/models/truk-pengangkut.glb` *(6,74 MB)*

2. **Karakter Minecraft & Skin — `public/skins/`:**
   * 3 karakter rigged prosedural gaya Minecraft (kepala, badan, tangan kiri/kanan, kaki kiri/kanan ber-pivot untuk animasi deterministik) menggunakan mapping UV standar skin Minecraft (`64x64` PNG):
     * **Si A (Pengemudi Pajero):** `public/skins/Pengemudi Pajero.png`
     * **Pacar (Penumpang Ferrari):** `public/skins/Cewek.png`
     * **Cowo Lain (Pengemudi Ferrari):** `public/skins/Pengemudi Ferrari.png`
   * **Sistem Ekspresi Wajah:** Layer *overlay* tipis di depan wajah karakter (`CanvasTexture` transparan dengan `polygonOffset`) agar ekspresi wajah `Cewek.png` bisa berubah mulus (dari santai/senyum → kaget/bersalah) tanpa merusak tekstur skin aslinya.

3. **Audio — `public/audio/`:**
   * `public/audio/jakarta-hari-ini-for-revenge.mp3` (atau `.wav`).

4. **Map Minecraft (Prosedural):**
   * Jalan raya multi-lajur bergaya blok Minecraft (aspal gelap basah, marka jalan putih/kuning, trotoar blok, persimpangan lampu merah fungsional, tiang lampu jalan, dan siluet gedung-gedung blok khas Jakarta di kiri-kanan).
   * Menggunakan teknik **infinite scrolling / tiling chunks** berbasis `frame` selama adegan *speeding* agar jalan terasa panjang tanpa membebani memori.

## 3. Timeline & Storyboard Detail (60 FPS)

| Act | Timestamp Lagu | Durasi | Range Frame | Ringkasan Adegan & Fokus Kamera |
| :--- | :--- | :--- | :--- | :--- |
| **Act 1: Lampu Merah** | `1:26 – 1:34` | `8 detik` | `0 – 480` | Pajero berhenti di lampu merah sebelah Ferrari. Si A melihat Pacar bersama Cowo Lain → tangan Si A berekspresi sabar → Pacar menoleh & wajah berubah kaget → Lampu berubah **HIJAU**. |
| **Act 2: Speeding Cinematic** | `1:34 – 2:08` | `34 detik` | `480 – 2520` | Si A langsung tancap gas di jalan raya hujan. Mode *cinematic* multi-angle (rolling shot, low angle ban, POV kaca depan, drone chase) dengan eskalasi kecepatan menuju puncak emosi. |
| **Act 3: Tabrakan & Slow-Mo** | `2:08 – 2:25` | `17 detik` | `2520 – 3540` | **Tepat di `2:08` (Frame 2520):** Pajero menghantam Truk Pengangkut. Waktu melambat drastis (*extreme slow-motion*): bodi depan Pajero penyok, mobil & Si A terpental berputar di udara dikelilingi pecahan kaca, percikan api, dan rintik hujan beku. |
| **Act 4: Terdampar & Lirik** | `2:25 – 2:33` | `8 detik` | `3540 – 4020` | Si A terdampar di aspal basah dekat bangkai Pajero berasap. Kamera *zoom-out* perlahan naik vertikal ke atas (*top-down pull-back*) sambil **lirik "Jakarta Hari Ini"** muncul sinematik di layar. |

## 4. Rincian Koreografi per Act

### Act 1: Pertemuan di Lampu Merah (`1:26 – 1:34` | Frame `0–480`)
* **Frame `0–150`:** *Establishing shot* persimpangan lampu merah hujan malam. Pajero berhenti di lajur kiri, Ferrari berhenti tepat di sebelahnya (lajur kanan). Lampu lalu lintas menyala **Merah** (`emissive`).
* **Frame `150–270`:** Kamera *cut/pan* masuk ke sudut bahu Si A (`Pengemudi Pajero.png`) melihat ke samping kanan (kaca Ferrari terbuka/transparan). Terlihat Pacar (`Cewek.png`) sedang tertawa bersama Cowo Lain (`Pengemudi Ferrari.png`).
* **Frame `270–360`:** *Close-up* tangan Si A di dalam Pajero: mengangkat tangan pelan mengusap dada / mencengkeram setir dengan tenang (**ekspresi sabar**), bahu sedikit turun (menghela napas).
* **Frame `360–440`:** *Close-up* wajah Pacar di dalam Ferrari: kepala menoleh ke arah Pajero, layer ekspresi wajah berubah dari senyum → **kaget/terdiam**.
* **Frame `440–480`:** Lampu lalu lintas berubah **HIJAU**. Kamera *push-in* cepat ke ban belakang Pajero yang mulai berputar kencang dengan percikan air hujan.

### Act 2: Speeding Cinematic (`1:34 – 2:08` | Frame `480–2520`)
* Gunakan perpindahan 4–5 sudut kamera sinematik yang dipotong mengikuti *beat* lagu For Revenge:
  1. **Low-Angle Front 3/4 Rolling Shot:** Menyorot lampu depan Pajero menembus hujan dan pantulan aspal basah.
  2. **Interior / Dashboard POV:** Menampilkan Si A menyetir dengan tatapan kosong, rintik hujan di kaca depan, dan lampu jalan melesat cepat di luar.
  3. **Rear Chase & Wheel Shot:** Efek kecepatan tinggi (*speed lines* / rintik hujan miring ke belakang) saat Pajero menyalip di jalanan kosong.
  4. **Build-up (`2:03 – 2:08`):** Kamera menyorot dari depan Pajero yang melaju kencang, lalu memotong singkat (*flash cut*) ke siluet **Truk Pengangkut** yang melintang/masuk jalur di depan dengan lampu sorot terang.

### Act 3: Tabrakan & Slow-Mo (`2:08 – 2:25` | Frame `2520–3540`)
* **Impact Trigger (Tepat Frame `2520` / `2:08`):**
  * *Camera shake* kuat selama `18 frames` + *white/amber impact flash* singkat (`4 frames`).
* **Efek Pajero Penyok (*Procedural Vertex Crush*):**
  * Karena `.glb` tidak memiliki *soft-body physics*, saat `frame >= 2520`, jalankan deformasi vertex deterministik pada mesh bagian depan Pajero (`z > threshold`): dorong vertex ke arah dalam/belakang dengan *seeded noise* agar kap mesin dan bumper terlihat **penyok/ringsek**.
* **Slow-Motion Physics (`Frame 2520–3540`):**
  * Kurva waktu diperlambat menggunakan `interpolate` (skala waktu ~`0.08x`).
  * Pajero melayang miring/terbalik pelan di udara; karakter **Si A** terpental keluar melayang dalam pose *ragdoll* lambat.
  * **Partikel Deterministik (`InstancedMesh`):** Pecahan kaca berkilau, percikan api oranye (`emissive`), dan gumpalan asap kelabu keluar dari titik benturan.
  * Kamera mengorbit perlahan `120°` mengelilingi momen tabrakan *slow-mo* tersebut.

### Act 4: Terdampar, Zoom-Out & Lirik (`2:25 – 2:33` | Frame `3540–4020`)
* **Visual 3D:** Si A terbaring diam di tengah aspal basah (pose terdampar), beberapa meter dari Pajero yang sudah terhenti ringsek dengan satu lampu depan berkedip lemah (*flicker* deterministik) dan asap naik perlahan. Truk berhenti di kejauhan dengan lampu hazard berkedip.
* **Pergerakan Kamera:** Mulai dari *medium shot* di atas tubuh Si A (`Y = 3.5`), lalu **zoom-out vertikal lurus ke atas (*top-down pull-back*)** hingga ketinggian `Y = 22` dengan *easing* halus (`Easing.out(Easing.quad)`), memperlihatkan kesendirian Si A di jalan raya hujan.
* **Overlay Lirik (Remotion HTML/CSS Layer):**
  * Muncul tepat selama Act 4 (`Frame 3540–4020`), diposisikan rapi di *safe zone* TikTok (area tengah-atas atau bawah di atas tombol UI TikTok).
  * Array teks lirik dan timing per baris disimpan di `timeline.ts` agar mudah disesuaikan dengan potongan lirik **"Jakarta Hari Ini" — For Revenge** pada detik `2:25–2:33`.
  * Tipografi minimalis sinematik (font *sans-serif* tipis / *serif* elegan, warna putih dengan *soft glow*, animasi *fade-in* + *letter-spacing* halus).

## 5. Pencahayaan Malam Hujan & Visibilitas Kamera (KRITIS)

Karena setting **malam hari + hujan** berisiko membuat video terlalu gelap di layar HP (TikTok), wajib terapkan strategi pencahayaan berikut:

1. **Ambient & Moonlight Base:** `<ambientLight intensity={0.45} color="#4a6382" />` + `directionalLight` biru malam (`#6b8cc7`, `intensity={1.1}`) sebagai *rim light* agar siluet mobil dan karakter selalu terpisah dari latar gelap.
2. **Camera-Rigged Soft Fill Light:** Pasang `pointLight` lembut (`intensity={1.2}`, `distance={10}`, `color="#dce8ff"`) yang mengikuti posisi kamera aktif. Ini menjamin wajah karakter Minecraft, ekspresi Pacar, dan detail bodi Pajero/Ferrari tetap terang dan terbaca jelas di setiap sudut kamera.
3. **Practical Lights (Sumber Cahaya Nyata di Scene):**
   * Lampu jalan kuning hangat (`#ffb86c`) berderet sepanjang jalan Minecraft.
   * Lampu depan (*headlight* putih) & lampu rem (*taillight* merah) pada Pajero, Ferrari, dan Truk.
   * Lampu lalu lintas (Merah/Hijau) yang memantul di aspal basah.
4. **Efek Hujan & Aspal Basah:**
   * **Hujan (`InstancedMesh`):** 800–1.200 garis hujan tipis transparan yang posisinya dihitung secara deterministik dari `frame` (ikut melambat otomatis saat *slow-mo* di Act 3!).
   * **Aspal Basah:** Material jalan dengan `roughness: 0.18`, `metalness: 0.25` agar memantulkan cahaya lampu merah, lampu jalan, dan lampu mobil.

## 6. Struktur File & Arsitektur Kode

```text
src/
└── jakarta-hari-ini/
    ├── timeline.ts           # Konstanta FPS (60), timestamp detik -> frame, config lirik
    ├── assets.ts             # Preload useGLTF (Pajero, Ferrari, Truk) & skin loader PNG
    ├── MinecraftWorld.tsx    # Jalan raya blok, lampu merah, gedung Jakarta, infinite scroll
    ├── MinecraftChar.tsx     # Karakter rigged (Si A, Pacar, Cowo) + layer ekspresi wajah
    ├── WeatherFX.tsx         # Hujan InstancedMesh, pecahan kaca, percikan api, asap
    ├── VehicleRig.tsx        # Wrapper GLB + fungsi deformasi vertex penyok untuk Pajero
    ├── CameraDirector.tsx    # Koreografi kamera deterministik Act 1–4 + camera shake
    ├── LyricsOverlay.tsx     # Overlay teks lirik sinematik di Act 4 (safe-zone TikTok)
    └── MainComposition.tsx   # Penggabungan ThreeCanvas, Audio, Lighting, dan Overlay
```

## 7. Aturan Teknis & Kriteria Penerimaan (Acceptance Criteria)

* **100% Deterministik:** Dilarang menggunakan `useFrame()` untuk mengubah posisi/animasi atau `Math.random()` tanpa *seed*. Semua gerakan, hujan, partikel tabrakan, dan *camera shake* wajib dihitung murni dari `useCurrentFrame()`.
* **Kriteria Penerimaan:**
  * [ ] Format output `1080x1920` @ `60 fps` berjalan mulus dan tersinkronisasi tepat dengan lagu **Jakarta Hari Ini — For Revenge** pada detik `1:34` (lampu hijau & *speeding*), `2:08` (benturan Pajero vs Truk), dan `2:25` (terdampar + *zoom-out* + lirik).
  * [ ] Ketiga skin (`Pengemudi Pajero.png`, `Cewek.png`, `Pengemudi Ferrari.png`) ter-render tajam (*pixelated / NearestFilter*) tanpa blur.
  * [ ] Ekspresi tangan sabar Si A dan perubahan wajah Pacar di Act 1 terlihat terang dan jelas berkat *camera-rigged fill light*.
  * [ ] Hujan dan partikel pecahan kaca ikut melambat secara mulus saat *slow-motion* Act 3 (`2:08–2:25`), dan bagian depan Pajero terlihat penyok setelah frame benturan.
  * [ ] Lirik pada Act 4 terbaca jelas, tidak tertutup area UI TikTok, dan sinkron dengan gerakan kamera *zoom-out* ke atas.