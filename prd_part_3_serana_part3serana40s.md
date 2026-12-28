# PRD: Serana Series — Part 3 (`Part3Serana40s`)

## 1. Overview & Spesifikasi Teknis
* **Judul Episode:** Part 3 — Kaca Buram Rumah Sakit
* **Nama Komposisi Remotion:** `Part3Serana40s`
* **Resolusi & Rasio:** `1080 × 1920` (Vertikal 9:16)
* **Frame Rate & Durasi:** `30 FPS` | `1200 frames` (**40 detik**)
* **Gaya Visual:** 3D Minecraft voxel aesthetic (Three.js / React Three Fiber), *moody cinematic lighting*, efek hujan & refleksi di kaca, *diegetic branding* `@raditnex`.
* **Tujuan Emosional:** Menyampaikan rasa sepi, penyesalan, dan momen *"hampir bertemu tapi tidak jadi"* tanpa dialog, diakhiri *cliffhanger* HP retak menyala untuk mengunci penonton ke Part 4.

---

## 2. Daftar Aset & Kontinuitas
* **Bangunan Baru (Modular):** Ruang rawat inap rumah sakit + lorong luar (lihat Bagian 5 untuk prompt pembuatannya).
* **Karakter:**
  * `PengemudiPajero` (si cowok): Berbaring di ranjang pasien dengan selimut biru rumah sakit dan selang infus di tangan kanan.
  * `Cewek` (si cewek): Berdiri di lorong luar, hanya terlihat siluet dan konturnya melalui kaca buram pintu.
* **Properti Wajib:**
  * `CrackedPhone`: HP dengan layar retak di atas meja nakas samping kanan ranjang. Status bar `RaditNex 5G`. **Penting:** Komponen ini harus modular & *reusable* karena akan dipakai terus hingga Part 11.
  * `MedicalMonitor`: Monitor detak jantung (ECG) di samping kiri kepala ranjang dengan teks kecil `@raditnex`.
  * `IVStand`: Tiang infus lengkap dengan kantong cairan dan selang menuju tangan kanan si cowok.

---

## 3. Aturan Animasi & Camera Rig (ANTI-KAKU)
Agar video tidak terlihat seperti *slideshow* 3D yang kaku, aturan berikut **wajib** diterapkan pada seluruh durasi (`frame 0–1200`):

1. **Continuous Camera Rig (No Static Shots):**
   * Gunakan kombinasi `interpolate` + `Easing.bezier(0.25, 0.1, 0.25, 1.0)` atau `Easing.inOut(Easing.sin)` untuk setiap perpindahan posisi dan `lookAt`.
   * Tambahkan **Organic Breathing / Handheld Sway** tipis di seluruh scene menggunakan fungsi trigonometri:
     * `camPos.x += Math.sin(frame * 0.04) * 0.025`
     * `camPos.y += Math.cos(frame * 0.03) * 0.02`
     * `camPos.z += Math.sin(frame * 0.02) * 0.015`
2. **Micro-Animation Wajib pada Setiap Karakter:**
   * **Si Cowok (di ranjang):**
     * Dada/bahu naik-turun perlahan (`scaleY` atau rotasi ringan `0.02 rad` setiap ~90 frames) sebagai animasi napas.
     * Kepala sedikit menoleh lemah ke arah pintu di Scene 3 (saat mendengar/merasakan ada orang), lalu jatuh lemas kembali ke bantal.
     * Jari tangan kanan sesekali bergerak sangat halus di atas sprei.
   * **Si Cewek (di lorong luar balik kaca buram):**
     * Muncul dengan gerakan berjalan masuk (*bobbing* langkah kaki `Math.abs(Math.sin(frame * 0.2)) * 0.04`), tidak langsung *pop-in*.
     * Tangan kanan terangkat pelan menuju gagang pintu, berhenti ragu (sedikit bergetar), lalu turun kembali.
     * Kepala menunduk pelan sebelum memutar badan (`rotation.y`) dan berjalan menjauh sampai menghilang dari kaca.
3. **Animasi Lingkungan (Hidup):**
   * Aliran air hujan di kaca jendela terus bergerak (`uv.offset.y`).
   * Garis gelombang ECG di `MedicalMonitor` terus berjalan (*scrolling*) secara *real-time*.
   * Lampu neon plafon sesekali *flicker* sangat halus (tidak mengganggu mata).
   * Tetesan cairan infus di `IVStand` jatuh perlahan atau kantong sedikit memantul kena cahaya.

---

## 4. Detailed Scene-by-Scene Breakdown (Anti Salah Paham)

### Scene 1: Establishing Shot & Kondisi Kamar (`0:00 – 0:08` | `Frame 0 – 240`)
* **Visual & Komposisi:**
  * Kamar rawat inap gelap dengan nuansa biru dingin (`#8ab4f8` dari jendela kiri) dan lampu plafon redup (`#cfe8ff`).
  * Di luar jendela besar sisi kiri, hujan malam turun deras dan terlihat samar papan neon kecil `@raditnex` di kejauhan.
  * Si cowok terbaring lemah di ranjang, selang infus terhubung ke tangannya. Di meja nakas samping kanan ranjang, `CrackedPhone` tergeletak dalam kondisi layar **mati**.
* **Pergerakan Kamera Rig:**
  * **Start:** `pos: [1.8, 2.5, 4.2]`, `lookAt: [-0.8, 0.9, -0.5]` (sudut *high-angle* agak jauh).
  * **End:** `pos: [0.6, 1.5, 2.4]`, `lookAt: [-0.6, 0.95, -0.8]` (*slow push-in* mendekati ranjang dan dada si cowok).
* **Animasi Karakter:** Si cowok bernapas lambat dan berat (dada naik-turun terlihat jelas), kepala miring tenang ke arah kiri.
* **Audio:** Lagu piano/akustik galau mulai masuk pelan + suara rintik hujan deras di kaca jendela.

### Scene 2: Monitor Jantung & Rack Focus ke Pintu (`0:08 – 0:18` | `Frame 240 – 540`)
* **Visual & Komposisi:**
  * Kamera menyorot lebih dekat ke `MedicalMonitor` di samping kiri kepala ranjang: gelombang ECG hijau/cyan bergerak lambat dan stabil, menampilkan teks kecil `@raditnex`.
  * Di detik `0:13` (`frame 390`), kamera mulai berputar mulus (*panning*) ke kanan-depan mengarah ke **pintu kamar berkaca buram**.
* **Pergerakan Kamera Rig:**
  * **Frame 240–390:** *Arc/glide* ringan ke kiri-bawah (`pos: [-0.4, 1.35, 1.6]`, `lookAt: [-1.4, 1.35, -1.0]`).
  * **Frame 390–540:** *Smooth pan* menuju pintu (`pos: [0.2, 1.45, 2.0]`, `lookAt: [1.5, 1.35, -2.8]`).
* **Animasi Karakter:** Jari tangan kanan si cowok sempat berkedut pelan di atas selimut saat detak monitor berbunyi *beep*.
* **Audio:** Bunyi *beep* monitor jantung pelan (setiap ~1.2 detik), rintik hujan sedikit meredam.

### Scene 3: Siluet di Balik Kaca Buram (`0:18 – 0:30` | `Frame 540 – 900`)
* **Visual & Komposisi:**
  * Fokus penuh ke pintu rumah sakit berkaca buram (*frosted glass*). Di baliknya, lampu lorong berwarna **kuning hangat pucat** (`#ffdca8`) menciptakan kontras kuat dengan kamar yang biru dingin.
  * `Frame 560–650`: Siluet **si cewek** berjalan pelan dari sisi kanan lorong lalu berhenti tepat di depan kaca buram pintu.
  * `Frame 660–750`: Tangan kanannya terangkat perlahan mendekati gagang pintu, sempat gemetar ragu, lalu **batal membuka**.
  * `Frame 760–880`: Kepalanya menunduk sebentar, bahunya turun seolah menghela napas panjang, lalu ia berbalik badan dan berjalan menjauh sampai siluetnya hilang dari kaca buram.
* **Pergerakan Kamera Rig:**
  * *Slow creeping push-in* ke arah kaca buram: **Start** `pos: [0.2, 1.45, 2.0]` → **End** `pos: [0.7, 1.42, 0.8]`, `lookAt: [1.5, 1.35, -2.8]`. Tetap jaga *breathing sway* halus.
* **Animasi Karakter (Cross-cut / Background):** Di sudut kiri bawah frame (atau tepat saat kamera mulai berputar di frame 880), kepala si cowok menoleh pelan ke arah pintu, namun terlambat sepersekian detik karena siluet sudah menghilang.
* **Audio:** Derit langkah kaki samar di luar pintu (frame 560–640 & 800–880), musik sedikit naik secara emosional.

### Scene 4: Cliffhanger — HP Retak Menyala (`0:30 – 0:40` | `Frame 900 – 1200`)
* **Visual & Komposisi:**
  * Kamera melakukan *smooth whip-pan* kembali ke **meja nakas** di samping kanan ranjang tempat `CrackedPhone` berada.
  * Tepat di `frame 960` (`0:32`), layar `CrackedPhone` **menyala terang** (memancarkan cahaya putih/biru ke permukaan meja kayu).
  * Layar menampilkan retakan kaca, *status bar* `RaditNex 5G`, jam malam (mis. `01:42`), dan satu notifikasi: **`1 Pesan Baru`**.
  * Di `frame 1080–1200`, layar mulai *fade to black* secara halus dengan teks penutup berwarna putih bersih di tengah layar:
    > **"Dia nggak jadi masuk... tapi ada satu pesan yang masih menyala."**
* **Pergerakan Kamera Rig:**
  * **Frame 900–960:** *Whip-pan* halus dari pintu kembali ke meja nakas (`pos: [0.7, 1.42, 0.8]` → `pos: [0.55, 1.15, 0.65]`, `lookAt: [0.55, 0.78, -0.45]`).
  * **Frame 960–1200:** *Tight macro push-in* ke layar HP (`pos: [0.55, 1.05, 0.35]`).
* **Animasi Karakter:** Di layar HP, tambahkan efek getaran mikro (`x/z` offset cepat selama 12 frame) saat notifikasi masuk di `frame 960`.
* **Audio:** SFX getar HP (*bzzz*) di `frame 960`, dilanjutkan nada akhir lagu piano yang menggantung sampai fade out.

---

## 5. Prompt Pembuatan Bangunan Baru (Modular Hospital Room & Corridor)

*Salin dan berikan prompt ini ke coding agent sebelum merakit komposisi `Part3Serana40s`:*

```text
Buat komponen 3D modular ruang rawat inap rumah sakit dan lorong luarnya menggunakan Three.js / React Three Fiber dengan gaya Minecraft voxel aesthetic yang sinematik untuk proyek Remotion (1080x1920, 9:16).

Spesifikasi Bangunan & Tata Letak (Grid 1x1x1 voxel, satuan meter):
1. Struktur Ruang Rawat (Lebar 6m x Panjang 7m x Tinggi 3.6m):
   - Lantai: keramik kotak abu-abu kebiruan dingin dengan sedikit refleksi (roughness: 0.35, metalness: 0.1).
   - Dinding: cat putih tulang pucat dengan lis bawah keramik abu-abu gelap.
   - Plafon: grid plafon akustik dengan 1 lampu panel LED persegi panjang yang memancarkan cahaya putih dingin lembut (#cfe8ff) + dukungan prop flicker halus.

2. Jendela & Efek Hujan (Sisi Kiri Ruang):
   - Jendela kaca besar menghadap ke luar malam yang gelap.
   - Tambahkan tekstur aliran hujan / tetesan air bergerak (animated uv.offset.y) pada kaca dan kilatan papan neon kecil "@raditnex" buram di kejauhan luar.

3. Properti Utama di Dalam Kamar (Wajib tanpa floating/clipping):
   - Ranjang Pasien (tengah-kiri): rangka besi abu-abu, sprei putih kusut, bantal, selimut biru rumah sakit.
   - Tiang Infus (samping kanan ranjang): lengkap dengan kantong cairan transparan dan selang tipis mengarah ke area tangan kanan ranjang.
   - MedicalMonitor (samping kiri kepala ranjang): layar gelap dengan garis gelombang ECG hijau/cyan menyala (emissive) yang bergerak/scrolling terus menerus + teks kecil "@raditnex".
   - Meja Nakas (samping kanan ranjang): meja kayu/laminasi kecil. Di atasnya diletakkan prop `CrackedPhone` (HP layar retak dengan status bar `RaditNex 5G` dan notifikasi dinamis).

4. Pintu & Lorong Luar (Sisi Depan / Kanan):
   - Pintu rumah sakit dengan jendela kaca buram (frosted glass, roughness tinggi) di bagian atas pintu.
   - Lorong luar (panjang 6m x lebar 2.5m) di balik pintu dengan lampu lorong kuning hangat pucat (#ffdca8) agar menciptakan kontras kuat dengan kamar yang biru dingin.
   - Pastikan siluet karakter yang berdiri/berjalan di lorong luar tetap terlihat jelas dan dramatis melalui kaca buram pintu.

Ketentuan Arsitektur Kode:
- Pisahkan menjadi 3 komponen modular agar bisa dipakai ulang di Part 4, 7, dan 8:
  1. `HospitalRoom.tsx`
  2. `CrackedPhone.tsx` (ekspos props: `lit: boolean`, `notificationText: string`, `vibrating: boolean`)
  3. `MedicalMonitor.tsx` (ekspos props: `frame: number`, `bpm: number`)
- Pastikan pencahayaan optimal & ringan di-render Remotion (1 directional light biru dari jendela, 1 point light redup plafon kamar, 1 point light hangat lorong luar).
```

---

## 6. Acceptance Criteria
* [ ] Seluruh animasi kamera berjalan mulus (*easing* + *breathing sway*), tidak ada potongan *hard-cut* kaku.
* [ ] Kedua karakter memiliki *micro-animation* aktif (napas & tolehan kepala si cowok, langkah kaki + angkat tangan ragu si cewek).
* [ ] `CrackedPhone` menyala tepat di `frame 960` disertai efek getar dan pantulan cahaya di meja nakas.
* [ ] Tidak ada objek yang melayang (*floating*) atau menembus dinding (*clipping*).
* [ ] Teks penutup terbaca jelas dan kontras sebelum video berakhir di `frame 1200`.