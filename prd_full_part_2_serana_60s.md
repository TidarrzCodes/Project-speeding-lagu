# PRD Full Part 2: Animasi 3D Sinematik 60 Detik — "Serana" (100% One-Take, 11 Scene)

## 1. Ringkasan Proyek & Spesifikasi Utama

Dokumen ini adalah spesifikasi produksi lengkap (*Full PRD*) untuk **Part 2** animasi 3D berbasis Remotion (`@remotion/three`) yang melanjutkan langsung dari akhir Part 1 (pasca tabrakan `2:08–2:25`).

* **Format & Resolusi:** `1080x1920` (9:16 Vertikal IG Reels / TikTok), `60 fps`.
* **Durasi Total:** Tepat **60 detik (`3600 frames`)**.
* **Audio Utama:** **Serana — For Revenge** (file audio penuh di folder `public/`).
* **Gaya Penyutradaraan (WAJIB):** **100% Continuous One-Take (Single Unbroken Shot)**. Dilarang keras menggunakan *hard cut* di seluruh 3.600 frame. Seluruh 11 adegan terhubung mulus melalui satu jalur kamera kontinu dengan *speed-ramping*, *rack focus* (DOF), dan *dynamic FOV*.
* **Prioritas Kualitas #1 (ANTI-KAKU):** Mengatasi masukan *viewer* pada Part 1. Seluruh gerak kendaraan, kamera, dan *micro-motion* karakter Minecraft wajib menerapkan fisika suspensi, *camera inertia*, *organic handheld sway*, dan kurva *easing* non-linear.

## 2. Aset & Sumber Daya (Deterministik via `staticFile()`)

1. **Aset Kendaraan (Re-use Part 1):**
   * `pajero-modified.glb` *(kondisi penyok / vertex crush aktif, lampu hazard berkedip deterministik, satu lampu depan redup/flicker, asap tipis mengepul dari kap mesin, kaca depan retak + serpihan kaca di aspal, serta **pelat nomor custom bertuliskan `@RADITNEX`** yang sedikit kotor/basah terkena cipratan hujan)*.
   * `ferrari-f8.glb` *(melintas di jalur sebelah; rig chassis terpisah dari 4 roda untuk suspensi dinamis, putaran roda sinkron kecepatan, kaca jendela samping transparan dengan efek tetesan air tipis agar karakter di dalam terlihat jelas saat kamera mengarah ke jendela, dan efek water splash ban)*.

2. **Aset Karakter Minecraft (WAJIB `THREE.NearestFilter`, Pixel-Sharp):**
   * `Pengemudi Pajero.png` *(Si A — karakter penuh tergeletak di aspal basah dekat Pajero; detail pada pose tubuh lemas, subtle breathing di torso/bahu, serta lengan dan jari tangan kanan dekat HP yang berkedut tipis di Scene 8)*.
   * `Cewek.png` *(Pacar — duduk di kursi penumpang Ferrari dekat jendela; saat kamera mengarah tepat ke jendela samping di Scene 4, kepalanya menoleh jelas ke arah luar melihat lokasi tabrakan dengan ekspresi dingin/kaget sesaat sebelum mobil tancap gas)*.
   * `Pengemudi Ferrari.png` *(Duduk di kursi pengemudi Ferrari memegang setir; ikut melirik singkat ke arah jendela/tabrakan lalu segera membuang pandangan ke depan dan langsung tancap gas menjauh di Scene 5)*.

3. **Aset Baru (Prosedural 3D):**
   * **Smartphone 3D + Layar Dinamis (`CanvasTexture`):** Model HP tipis tergeletak miring di genangan aspal dekat tangan Si A. Merender UI *lockscreen* malam yang sangat tajam dengan **nama operator `RaditNex 5G` di status bar kiri-atas** (atau footer kecil `@raditnex` di bawah *lockscreen*), serta *banner* notifikasi chat: nama kontak pengirim hanya berupa **ikon love (`❤️`)** (gambar vektor/canvas hati merah tajam agar tidak bergantung pada font emoji sistem) dengan isi pesan: **`Aku udah sama dia. Maaf.`**.
   * **Cracked Glass & Raindrops Overlay:** *NormalMap* + *roughnessMap* retakan kaca laba-laba (*spiderweb crack*) di atas layar yang memantulkan cahaya, ditambah simulasi tetesan air hujan yang jatuh tepat di permukaan kaca layar.
   * **Neon Sign / Baliho Pinggir Jalan (`@raditnex`):** Papan *neon sign* atau baliho gedung di tepi jalan bertuliskan **`@raditnex`** dengan pendaran warna putih/biru muda (*sky-blue*) redup di balik hujan yang ikut memantul samar di genangan aspal basah.
   * **Ambulans (Background Arrival):** Model ambulans di kejauhan dengan *lightbar* sirine merah-biru (`#ff1a1a` & `#1a66ff`) yang memancarkan `pointLight` dinamis menyapu aspal basah, layar HP, dan bodi Pajero.

4. **Lingkungan Fotorealistis (Pertahankan dari Part 1):**
   * Map jalan raya Minecraft malam hujan + aspal basah reflektif (`MeshReflectorMaterial`) + rumput 3D basah (`InstancedMesh`) + *water splash* ban & riak hujan (*micro-splashes*) + awan badai volumetrik 360° (*camera-locked sky dome*, tanpa *seam*).

## 3. Sistem Deteksi Beat Otomatis (`beats_part2.json`)

*Agent* **dilarang** menebak *timestamp* beat secara manual:

1. Buat/jalankan skrip analisis audio lokal terhadap file **Serana — For Revenge** di folder `public/` untuk menghasilkan `src/data/beats_part2.json` berisi `bpm` dan daftar `peaks/transients` (`sec`, `frame`, `strength`).
2. Hubungkan `beats_part2.json` ke `timelinePart2.ts` dengan helper `nearestBeatFrame(targetSec, fps)` untuk mengunci:
   * Momen kamera sejajar jendela Ferrari (orang di dalam melihat) lalu langsung tancap gas menjauh (Scene 4–5).
   * Momen layar HP mendadak menyala (*notification pop-in*) tepat saat *transient* vokal utama masuk (Scene 7).
   * Momen tetesan hujan jatuh menimpa kaca retak (Scene 8).
   * Momen ledakan cahaya sirine merah-biru tepat saat *reff* Serana naik (Scene 9).
   * Pergantian lirik penutup dan *fade to black* di detik ke-60 (Scene 11).

## 4. Arsitektur Kamera One-Take (`CatmullRomCurve3`)

Untuk menjamin pergerakan 60 detik yang sinematik tanpa satu pun *hard cut*:

* **Dual Spline System:** Bangun dua kurva terpisah berbasis `THREE.CatmullRomCurve3`:
  1. `cameraPositionCurve`: Jalur posisi `(x, y, z)` kamera melewati seluruh 11 *visual beat*.
  2. `cameraLookAtCurve`: Jalur target pandang `(x, y, z)` yang bergerak sedikit tertinggal (*damped lag*) agar transisi *pan/tilt* terasa alami seperti operator *gimbal/crane*.
* **Smooth Speed-Ramping:** Pemetaan progres kurva `t` (`0.0` hingga `1.0`) dari `frame` wajib menggunakan segmen `Easing.bezier(...)` (bukan linear) sehingga kamera bisa melambat dramatis saat sejajar jendela Ferrari & saat *push-in* ke HP, lalu meluncur cepat saat *sweep*.
* **Multi-Frequency Handheld Sway:** Tambahkan offset posisi dan rotasi super halus menggunakan kombinasi 3–4 gelombang `sin`/`cos` dengan frekuensi non-harmonik berbasis `frame`.
* **Dynamic FOV & Rack Focus:**
  * `FOV` melebar (`45°–52°`) saat *rain plunge*, *puddle sweep*, dan *crane-up*; menyempit (`28°–36°`) saat mengarah ke jendela Ferrari dan saat *push-in* makro ke layar HP retak.
  * `<DepthOfField>` bergeser mulus (*rack focus*) mengikuti jarak kamera ke subjek aktif (termasuk fokus tajam menembus kaca jendela ke wajah `Cewek.png` di Scene 4).

## 5. Storyboard 11 Scene Kontinu (60 Detik @ 60 FPS)

| # | Segmen | Rentang Waktu | Aksi Visual, Karakter MC & Pergerakan Kamera |
| :--- | :--- | :--- | :--- |
| **1** | **Rain Plunge** | `0:00 – 0:05` | Kamera mulai agak tinggi di tengah hujan & kabut malam, menukik mulus turun ke arah aspal basah reflektif. |
| **2** | **Wreckage & Hazard** | `0:05 – 0:10` | Meluncur rendah melewati bemper `pajero-modified.glb` yang ringsek (terlihat **pelat nomor `@RADITNEX`** basah terkena cipratan hujan), asap tipis dari kap mesin, dan lampu *hazard* berkedip memantul di genangan air. |
| **3** | **Cabin & Debris Orbit** | `0:10 – 0:14` | Mengorbit sempit melewati kaca depan Pajero yang retak dan serpihan kaca di aspal, memberi kesan sepi pasca tabrakan. |
| **4** | **Ferrari Window Gaze (MC Cameo)** | `0:14 – 0:21` | *Pan* dan *tracking* mulus ke jalur sebelah: `ferrari-f8.glb` melambat di samping lokasi tabrakan (memercikkan *water splash* ban). **Kamera mengarah dan mendekat tepat ke jendela samping Ferrari**—melalui kaca yang diterangi cahaya dashboard tipis, terlihat jelas `Cewek.png` dan `Pengemudi Ferrari.png` menoleh keluar melihat kondisi tabrakan selama 1–2 detik hening. |
| **5** | **Cold Gas-Off & Taillights** | `0:21 – 0:26` | Tanpa basa-basi, `Pengemudi Ferrari.png` membuang pandangan ke depan dan **langsung tancap gas pergi** (*acceleration squat* + cipratan air deras). Kamera sedikit tertinggal (*inertia*) mengikuti pendaran *taillight* merah Ferrari yang melesat hilang ke dalam kabut hujan. |
| **6** | **Puddle Sweep ke Si A** | `0:26 – 0:30` | Tanpa *cut*, kamera menyapu rendah di atas genangan aspal mengikuti pantulan lampu merah dan pendaran samar *neon sign* **`@raditnex`** di genangan hingga menemukan `Pengemudi Pajero.png` (Si A) tergeletak di tengah hujan. |
| **7** | **Push-In ke HP & Notifikasi** | `0:30 – 0:36` | Kamera meluncur dari bahu/tangan Si A langsung *push-in* ke HP berlayar retak. **Tepat di *transient* vokal Serana:** layar menyala terang menampilkan *status bar* **`RaditNex 5G`** dan notifikasi dari kontak **`❤️`** dengan isi pesan: **`Aku udah sama dia. Maaf.`** (memantul ke genangan & tangan Si A). |
| **8** | **Micro-Reaction & Timeout** | `0:36 – 0:42` | *Macro drift* halus menangkap tetesan hujan jatuh menimpa kaca retak, lalu geser fokus tipis ke jari `Pengemudi Pajero.png` yang berkedut lemah seolah ingin menggapai HP sebelum kembali lemas saat layar meredup mati. |
| **9** | **Siren Reflection Sweep** | `0:42 – 0:48` | ***Reff* Serana meledak:** Kamera mulai *orbit out* saat cahaya **sirine merah-biru ambulans** menyapu layar HP yang gelap, genangan air, dan tubuh Si A. |
| **10** | **Ambulance Arrival** | `0:48 – 0:54` | Kamera naik (*crane up*) melewati Pajero yang ringsek, memperlihatkan siluet ambulans berhenti di belakang dengan *strobe* merah-biru menyala terang dan *neon sign* **`@raditnex`** berpendar samar di pinggir jalan di tengah hujan. |
| **11** | **Bird's-Eye Pull-Back & Outro** | `0:54 – 1:00` | Kamera terus naik vertikal ke *top-down* persimpangan hujan malam di bawah awan volumetrik 360°, lirik penutup *Serana* muncul bersih di *safe-zone* 9:16, lalu *fade to black* di detik ke-60. |

## 6. Standar Animasi Anti-Kaku & Deterministik

* **100% Deterministik:** Wajib berbasis `useCurrentFrame()`. Dilarang keras menggunakan `useFrame()` untuk update animasi/posisi dan dilarang menggunakan `Math.random()` tanpa *seed*.
* **Fisika Kendaraan (`ferrari-f8.glb`):**
  * Pisahkan *rig* chassis dari 4 roda.
  * Terapkan *braking nose-dive* saat melambat di Scene 4, *acceleration squat* yang tegas saat langsung tancap gas pergi di Scene 5, *body roll* halus, *micro road-bump*, dan rotasi roda sinkron kecepatan aktual (`deltaZ / wheelRadius`).
* **Gerak Karakter Minecraft Natural:**
  * Dilarang menggerakkan sendi secara linear/kaku.
  * Gerakan menoleh `Cewek.png` dan `Pengemudi Ferrari.png` ke arah jendela di Scene 4 (lalu kembali menatap depan di Scene 5) serta *subtle breathing* + kedutan jari `Pengemudi Pajero.png` wajib memakai `Easing.bezier()` atau `spring()` Remotion dengan *overlapping action* (offset 2–4 frame antar sendi kepala/bahu/tangan).

## 7. Spesifikasi Visual, Shader, Diegetic Watermark & Teknis

* **Post-Processing:** `THREE.AgXToneMapping`, `N8AO`, `<Bloom>` (untuk *emissive* layar HP, *taillight* Ferrari, lampu *hazard*, *neon sign*, dan *strobe* ambulans), `<DepthOfField>` dinamis, dan `<Noise opacity={0.03} />`.
* **Pencahayaan Kabin Ferrari:** Tambahkan *interior dashboard fill light* redup di dalam kabin Ferrari agar wajah `Cewek.png` dan `Pengemudi Ferrari.png` terbaca jelas saat kamera mengarah ke jendela di Scene 4 tanpa merusak nuansa malam.
* **Diegetic / In-World Watermark (`@raditnex` — Anti-Crop, Tanpa Overlay 2D):**
  * Jangan gunakan *overlay* teks 2D standar; tanamkan identitas **`@raditnex`** secara organik di dalam dunia 3D pada **3 titik strategis**:
    1. **Pelat Nomor Pajero (Scene 2):** Teks **`@RADITNEX`** tercetak pada tekstur pelat nomor dengan efek basah/kotor halus agar menyatu dengan bodi mobil.
    2. **Status Bar / Lockscreen HP (Scene 7–8):** Nama operator **`RaditNex 5G`** di pojok kiri atas (dan/atau teks kecil `@raditnex` di bagian bawah *lockscreen*) pada `CanvasTexture` layar HP yang retak.
    3. **Neon Sign Pinggir Jalan (Scene 6 & 10–11):** Papan *neon sign* bertuliskan **`@raditnex`** dengan material *emissive* putih/biru muda redup di tepi jalan yang pendarannya ikut memantul di genangan air dan terlihat samar saat *crane-up*.
* **Safe-Zone 9:16:** Teks notifikasi pada layar HP harus tajam dan mudah terbaca di layar ponsel penonton; lirik penutup di Scene 11 wajib berada di *safe-zone* IG Reels/TikTok.
* **Mode Kualitas (`renderQuality.ts`):** Dukung `'preview'` (ringan untuk *scrubbing* 3.600 frame di Remotion Studio) dan `'ultra'` (render final 60 fps via `--gl=angle`).
* **Komposisi Terpisah:** Daftarkan di `Root.tsx` sebagai `Part2Serana60s` (`1080x1920`, `60 fps`, `3600 frames`).

## 8. Checklist Penerimaan (Acceptance Criteria)

* [ ] `src/data/beats_part2.json` terekstrak otomatis dari file audio *Serana — For Revenge* dan mengunci Scene 4–5, Scene 7 (notif HP), dan Scene 9 (sirine).
* [ ] Seluruh 60 detik berjalan **100% One-Take tanpa satu pun hard cut** melalui `CatmullRomCurve3`.
* [ ] Pada Scene 4–5, kamera mengarah jelas ke jendela samping Ferrari, memperlihatkan `Cewek.png` & `Pengemudi Ferrari.png` menoleh melihat keluar, lalu Ferrari langsung tancap gas pergi dengan *acceleration squat* & *water spray*.
* [ ] Seluruh skin Minecraft (`Pengemudi Pajero.png`, `Cewek.png`, `Pengemudi Ferrari.png`) tampil tajam (`NearestFilter`) dengan gerak natural/anti-kaku.
* [ ] Notifikasi dari kontak **`❤️`** dengan pesan **`Aku udah sama dia. Maaf.`** pada kaca retak terbaca jelas dan memantul realistis di aspal basah.
* [ ] **Diegetic watermark `@raditnex`** terpasang alami di dalam dunia 3D pada 3 titik (pelat nomor Pajero, operator `RaditNex 5G` di layar HP, dan *neon sign* pinggir jalan) tanpa merusak nuansa sinematik.
* [ ] Lolos `npx tsc --noEmit` tanpa error TypeScript maupun runtime error di Remotion Studio.