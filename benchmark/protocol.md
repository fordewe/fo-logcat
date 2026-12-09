# Protokol Eksperimen — Jalur A (Benchmarking + User Study)

**Dokumen:** `benchmark/protocol.md` · **Versi:** 1.0 (draft untuk preregistrasi OSF)
**Terkait:** `PLAN_JALUR_A.md` §4.2 Task 2.2 (protokol benchmark) & Task 2.3 (user study)
**Status:** spesifikasi eksperimen; seluruh angka di sini adalah **rencana**, bukan hasil.
**Freeze:** dokumen ini dibekukan (hash + timestamp OSF) **sebelum** run terukur pertama. Perubahan setelah freeze hanya boleh sebagai *deviation log* (§12.4).

---

## Daftar Isi

1. [Tujuan dan pertanyaan penelitian](#1-tujuan-dan-pertanyaan-penelitian)
2. [Ringkasan desain](#2-ringkasan-desain)
3. [Desain faktorial benchmark](#3-desain-faktorial-benchmark)
4. [Counterbalancing (Latin/Williams square)](#4-counterbalancing-latinwilliams-square)
5. [Kontrol lingkungan](#5-kontrol-lingkungan)
6. [Workload](#6-workload)
7. [Metrik (variabel dependen)](#7-metrik-variabel-dependen)
8. [Prosedur per run](#8-prosedur-per-run)
9. [Manajemen data](#9-manajemen-data)
10. [Rencana analisis statistik](#10-rencana-analisis-statistik)
11. [User study (Task 2.3)](#11-user-study-task-23)
12. [Preregistrasi](#12-preregistrasi)
13. [Ancaman validitas](#13-ancaman-validitas)
14. [Kesiapan instrumen dan checklist](#14-kesiapan-instrumen-dan-checklist)
15. [Lampiran: jadwal dan beban waktu](#15-lampiran-jadwal-dan-beban-waktu)

---

## 1. Tujuan dan pertanyaan penelitian

Protokol ini mengoperasionalkan RQ dan hipotesis di `PLAN_JALUR_A.md` §1 menjadi desain yang dapat direplikasi dan dipreregistrasi. Klaim utama bukan "menang throughput mutlak", melainkan **trade-off throughput → latency/usability** terhadap baseline GUI yang fair.

| RQ | Pertanyaan | Sumber data | Bagian protokol |
|---|---|---|---|
| RQ1 | Apakah fo-logcat unggul dari Android Studio Logcat & rawer886/Logcat pada throughput, latency, CPU, memori? | Benchmark | §3–§10 |
| RQ2 | Faktor mana (tool, workload, device) yang paling memengaruhi performa? | Benchmark + ANOVA | §3, §10 |
| RQ3 | Bagaimana task completion time dan usability bagi developer? | User study | §11 |
| RQ4 | Seberapa besar overhead dibanding `adb logcat` mentah? | Benchmark (upper bound) | §3.1, §7, §10.5 |

**Hipotesis yang dipreregistrasi** (disalin dari plan, tidak diubah):

| ID | Hipotesis | Arah yang diharapkan | Uji konfirmatori |
|---|---|---|---|
| H1 | fo-logcat lebih hemat CPU/memori dan lebih cepat siap dibanding Android Studio; setara rawer886/Logcat pada throughput/latency. | fo-logcat < AS (CPU/mem); fo-logcat ≈ rawer886 | RM-ANOVA + TOST ekivalensi |
| H2 | Pada task time dan SUS, fo-logcat menang atas Android Studio dan setara/lebih baik tipis atas rawer886/Logcat. | task time ↓, SUS ↑ | ANOVA/Friedman + post-hoc |
| H3 | `adb logcat` mentah menang throughput absolut; fo-logcat menang task time. | ADB > semua GUI | Deskriptif + analisis trade-off |

**Klasifikasi analisis:** H1–H3 = konfirmatori. Semua analisis lain (mis. pengaruh interaksi orde tinggi, subkelompok device) = eksploratori dan dilabeli demikian di paper.

---

## 2. Ringkasan desain

| Aspek | Keputusan |
|---|---|
| Tipe studi | Eksperimen faktorial terkontrol (benchmark) + within-subjects crossover (user study) |
| Faktor benchmark | Tool (5) × Workload (3) × Device (3; fallback 2) |
| Sel | 45 (utama) / 30 (fallback 2 device) |
| Repetisi | 30 run per sel tool×workload×device |
| Unit analisis | Run (pengukuran); *block* (satu putaran 5 tool) sebagai "subject" untuk repeated measures |
| Counterbalance | Williams design 10 urutan, diulang 3× per sel |
| Durasi pengukuran per run | 15 s warm-up (dibuang) + 60 s pengukuran |
| Total run benchmark | 1.350 (utama) / 900 (fallback 2 device) |
| User study | 3 tool GUI × 3 task, n = 18 (rentang 15–20), 6 urutan counterbalanced, SUS + NASA-TLX |
| Alpha | 0,05 (dua sisi), koreksi Holm dalam famili post-hoc |
| Preregistrasi | OSF, sebelum run pertama; seed dan jadwal di-hash |

---

## 3. Desain faktorial benchmark

### 3.1 Faktor dan level

**Faktor A — Tool (5 level, within-block).** Versi/commit di-pin pada `benchmark/baselines.md` (Task 2.1). Level yang dipreregistrasi:

| Kode | Tool | Peran | Catatan komparabilitas |
|---|---|---|---|
| T1 | **fo-logcat** | Objek studi | Build rilis, commit dicatat |
| T2 | **rawer886/Logcat** | Baseline terdekat (stack identik) | Build dari source, commit di-pin |
| T3 | **Android Studio Logcat** | Baseline industri | Versi IDE + SDK di-pin |
| T4 | **Eagly** | Pembanding platform | Release di-pin |
| T5 | **`adb logcat` mentah** | Referensi upper bound | `adb logcat -v epoch`, platform-tools di-pin |

> T5 bukan baseline GUI utama dan tidak diuji dalam model latency render (lihat §7.3); ia adalah titik atas throughput dan pembanding RQ4.

**Faktor B — Workload (3 level, between-block).** Detail di §6:

| Kode | Workload | Target laju | Tujuan |
|---|---|---|---|
| W1 | Idle | ~10 baris/detik | Beban rendah, baseline resource |
| W2 | App launch | 300–500 baris/detik (ramp) | Beban realistis, burst saat start |
| W3 | Stress | ≥2.000 baris/detik (target 2.500) | Batas atas, uji drop rate |

**Faktor C — Device (3 level, between-block; fallback 2).**

| Kode | Kelas | Spesifikasi minimum yang dicatat |
|---|---|---|
| D1 | Low-end | Android 10/11, RAM ≤ 3 GB, SoC entry |
| D2 | Mid-range | Android 12/13, RAM 4–6 GB |
| D3 | High-end | Android 14+, RAM ≥ 8 GB, flagship |

Semua device: kabel/port USB sama, layar menyala, mode pesawat **tidak** diaktifkan (konsisten), DND aktif, auto-rotate mati, animasi sistem dimatikan (0×) untuk seluruh tool.

**Fallback (dipreregistrasi):** bila hanya 2 device tersedia saat freeze, faktor Device menjadi 2 level (D1, D3) → 30 sel, 900 run. Repetisi **tidak boleh** dikurangi di bawah 30. Keputusan fallback diambil sebelum run pertama dan dicatat di OSF.

### 3.2 Sel, blok, dan unit analisis

- **Sel** = kombinasi (Tool × Workload × Device). Utama: 5 × 3 × 3 = **45 sel**; fallback: **30 sel**.
- **Run** = satu eksekusi terukur satu tool pada satu workload/device (60 s pengukuran).
- **Block** = satu putaran berurutan dari 5 tool pada workload/device yang sama, dengan urutan sesuai Williams design (§4). Satu block menghasilkan 5 run.
- **Repetisi** = 30 run per sel ⇒ 30 block per kombinasi (Workload × Device) ⇒ 150 run per kombinasi W×D.
- **Unit "subject" untuk repeated measures** = block (tool = within-block, workload & device = between-block).

| Workload × Device | Jumlah block | Run per block | Run per kombinasi | Tool-run per tool |
|---|---:|---:|---:|---:|
| 3 × 3 = 9 | 30 | 5 | 150 | 30 |
| **Total** | **270** | — | **1.350** | **30/sel** |

Fallback 2 device: 3 × 2 = 6 kombinasi W×D → 180 block → 900 run.

### 3.3 Mengapa 30 repetisi

- Efek yang ditargetkan: **sedang** (Cohen's f = 0,25 untuk faktor Tool 5 level).
- Perkiraan daya RM-ANOVA (within factor, 5 level, α = 0,05, korelasi antar-pengukuran ρ = 0,5):

| n block per sel | Daya (f = 0,25) |
|---:|---:|
| 15 | ≈ 0,64 |
| 18 | ≈ 0,74 |
| 20 | ≈ 0,79 |
| 24 | ≈ 0,87 |
| **30** | **≈ 0,94** |

- 30 dipilih sebagai **margin** untuk: (a) koreksi nonsferisitas, (b) kemungkinan run invalid yang tidak dapat diulang (§8.4), (c) model penuh 3 arah yang lebih kompleks.
- Verifikasi final: (1) hitung ulang di **G*Power 3.1** dengan parameter di atas; (2) **Monte Carlo power simulation** untuk model penuh 5 × 3 × 3 (script di `analysis/power_sim.py`, dijalankan pada data simulasi, bukan data hasil). Keduanya dilampirkan ke OSF sebelum freeze.

### 3.4 Struktur faktor

| Faktor | Level | Peran | Alasan |
|---|---|---|---|
| Tool | 5 | Within-block | Setiap block menguji semua tool pada kondisi device/workload identik → mengontrol drift termal/state |
| Workload | 3 | Between-block | Tidak mungkin mengganti workload di tengah block tanpa mereset device |
| Device | 3 | Between-block | Device fisik berbeda; replikasi lintas device meningkatkan generalisasi |

---

## 4. Counterbalancing (Latin/Williams square)

### 4.1 Prinsip

Urutan tool di setiap block mengikuti **Williams design** (varian Latin square yang menyeimbangkan *first-order carryover*: setiap tool mendahului setiap tool lain dengan frekuensi sama). Untuk jumlah level ganjil (5), digunakan **dua square** (10 baris), karena satu square 5×5 tidak dapat menyeimbangkan seluruh pasangan berurutan.

### 4.2 Sepuluh urutan Williams untuk 5 tool

| Blok urutan | Posisi 1 | Posisi 2 | Posisi 3 | Posisi 4 | Posisi 5 |
|---|---|---|---|---|---|
| O1 | T1 | T2 | T5 | T3 | T4 |
| O2 | T2 | T3 | T1 | T4 | T5 |
| O3 | T3 | T4 | T2 | T5 | T1 |
| O4 | T4 | T5 | T3 | T1 | T2 |
| O5 | T5 | T1 | T4 | T2 | T3 |
| O6 | T4 | T3 | T5 | T2 | T1 |
| O7 | T5 | T4 | T1 | T3 | T2 |
| O8 | T1 | T5 | T2 | T4 | T3 |
| O9 | T2 | T1 | T3 | T5 | T4 |
| O10 | T3 | T2 | T4 | T1 | T5 |

- O1–O5 adalah square pertama; O6–O10 adalah cermin (reverse) setiap baris O1–O5.
- Setiap tool muncul tepat 1× per baris dan seimbang di setiap posisi.

### 4.3 Alokasi ke 30 block per sel

- 10 urutan × **3 siklus** = 30 block per kombinasi (Workload × Device).
- Alokasi akhir: setiap urutan dipakai **3×** per sel, sehingga setiap tool menempati setiap posisi 6× per sel.
- Urutan baris O1–O10 **diacak** di dalam sel dengan seed tetap (lihat §4.4); isi baris tetap.
- Penjadwalan dibuat **sebelum** pengambilan data oleh `benchmark/run.py` → `data/benchmark/schedule.csv`, lalu di-hash SHA-256 dan dicantumkan di OSF.

### 4.4 Seed dan auditabilitas

| Item | Nilai |
|---|---|
| Seed penjadwalan | `20261208` (ditetapkan saat preregistrasi) |
| Algoritma | `random.Random(seed).shuffle` (Python 3.12) |
| File jadwal | `data/benchmark/schedule.csv` |
| Integritas | SHA-256 jadwal + hash protokol dicatat di OSF |
| Perubahan jadwal setelah freeze | Hanya via deviation log; jalankan ulang seluruh sel terdampak bila urutan berubah |

### 4.5 Counterbalance urutan sel (Workload/Device)

- Urutan sel dalam satu sesi diacak dengan seed yang sama, dengan batasan: **tidak ada dua block berturut-turut pada device yang sama** bila >1 device tersedia.
- Setiap sesi menyelesaikan block utuh (5 run) sebelum pindah sel, agar reset device efisien dan kondisi antar-tool dalam block identik.

---

## 5. Kontrol lingkungan

### 5.1 Checklist host (mesin eksperimen)

| Item | Nilai/kebijakan | Dicek kapan |
|---|---|---|
| OS | Windows 11 (versi build dicatat) | Awal sesi |
| Power plan | High performance, sleep/hibernate off | Awal sesi |
| Aplikasi lain | Ditutup; browser/IDE lain tidak berjalan | Awal sesi & antar block |
| Update otomatis | Windows Update, antivirus scan, driver update dimatikan sementara | Awal hari eksperimen |
| Layar host | Resolusi tetap 1920×1080, skala 100%, brightness 100% | Awal sesi |
| Kabel/port USB | Sama untuk semua run; hub bertenaga | Setiap sambung device |
| ADB | `adb kill-server; adb start-server` sebelum sesi; versi di-pin | Awal sesi |
| Background load | CPU idle < 5% selama 60 s sebelum mulai | Sebelum setiap block |
| Suhu ruang | Dicatat (target 20–26 °C) | Awal & akhir sesi |

### 5.2 Setup device

1. Device di-charge ke **70–85%**, lalu **dicabut** dari charger selama pengukuran (status pengisian konstan di semua run).
2. `adb shell settings put global window_animation_scale 0` (idem `transition_animation_scale`, `animator_duration_scale`).
3. Layar menyala, brightness tetap (capture nilai `settings get system screen_brightness`), auto-rotate off, DND on.
4. Force-stop aplikasi non-target; pastikan tidak ada update/Play Store berjalan.
5. Set buffer logcat: `adb logcat -b all -G 16M` dan `adb logcat -b all -c`.
6. Catat baseline termal & baterai (§5.3) sebelum block.

### 5.3 Monitoring suhu dan baterai

| Metrik | Sumber | Ambang valid | Aksi bila dilanggar |
|---|---|---|---|
| Suhu baterai | `adb shell dumpsys battery` (`temperature`, 0,1 °C) | ≤ 38 °C dan dalam ±3 °C dari baseline sesi | Cooldown 5–10 menit; run invalid bila tetap di luar ambang |
| Suhu thermal zone | `adb shell cat /sys/class/thermal/thermal_zone*/temp` (ambil maksimum) | ≤ 45 °C | Cooldown; catat di metadata |
| Baterai | `adb shell dumpsys battery` (`level`) | 60–90% dan tidak berubah >2% selama run | Recharge ke pita, ulangi block |
| Status charger | `dumpsys battery` (`AC powered`) | Konstan (default: tidak tercolok) | Run invalid bila berubah |

Nilai suhu/baterai dicatat **sebelum dan sesudah setiap run** di `runs.jsonl`.

### 5.4 Reset dan cache antar run

Reset dilakukan **sebelum setiap run**, dengan urutan tetap:

| Langkah | Perintah/aksi | Tujuan |
|---|---|---|
| 1 | Tutup total tool (termasuk proses WebView/JVM turunannya), tunggu 10 s | Cold start |
| 2 | `adb shell am force-stop <app-under-test>` (workload W2) | State app bersih |
| 3 | `adb logcat -b all -c` | Buffer kosong |
| 4 | `adb logcat -b all -G 16M` | Ukuran buffer identik |
| 5 | Hapus cache tool: direktori cache Tauri/WebView/JVM (kecuali `app_data_dir` tempat `benchmark_runs.jsonl` disimpan) | Cache dingin |
| 6 | Tunggu 10 s hingga CPU host idle <5% | Menghilangkan sisa beban |
| 7 | Catat suhu/baterai | Metadata |

Catatan:
- **Tidak** menggunakan `pm clear` pada aplikasi pihak ketiga yang tidak diuji.
- Cache Android Studio (index) **tidak** dihapus antar run (menghapus akan mengubah perilaku startup secara tidak realistis); yang dihapus hanya cache proses/JVM dengan menutup IDE sepenuhnya. Kebijakan ini identik untuk semua tool.
- Untuk W2 (app launch), app under test adalah aplikasi uji yang sama untuk semua tool; versionCode dicatat dan tidak diubah selama eksperimen.

### 5.5 State UI yang dibekukan

| Parameter | Nilai |
|---|---|
| Ukuran jendela | 1920×1080, maximized, monitor utama |
| Theme | Default tool (light/dark sesuai default) — tidak diubah |
| Filter aktif saat mulai | Tidak ada (semua log) |
| Posisi scroll | Paling atas |
| Panel tambahan | Ditutup (kecuali panel yang tampil default) |
| Interaksi selama run | Tidak ada input pengguna; hanya `run.py` yang mengontrol start/stop |
| Notifikasi host | DND aktif, notifikasi OS disembunyikan |

### 5.6 Kriteria run valid (dicek otomatis oleh `run.py`)

Run dinyatakan **valid** hanya bila semua kondisi terpenuhi:

1. Laju workload terukur berada dalam toleransi §6 (W1 ±30%, W2 ±25%, W3 ±15%).
2. Tidak ada proses lain yang menghasilkan >5% volume log selama run (dicek dari tag dominan).
3. Tool tidak crash/hang; tidak ada dialog error; first-entry diterima < 10 s setelah start.
4. Suhu & baterai dalam ambang §5.3.
5. Drift offset jam device–host < 20 ms (diukur sebelum & sesudah run, §7.1).
6. Durasi pengukuran 60 s ± 0,5 s.
7. Tidak ada input pengguna/aktivitas jendela selama run.

Run invalid → diulang pada slot yang sama (maksimum 3 percobaan). Bila tetap invalid, sel ditandai `missing` dan dilaporkan; tidak ada imputasi nilai performa.

---

## 6. Workload

Workload dihasilkan oleh `benchmark/generator.py` (Task 1.3) dan harus deterministik. Protokol menetapkan **parameter**, bukan detail CLI; perintah persis didokumentasikan di header skrip dan disalin ke `data/benchmark/sessions.csv` saat eksekusi. Semua workload menulis ke buffer `main` (dan `crash` bila relevan) dengan format `adb logcat -v epoch`.

### 6.1 Definisi tiga workload

| Kode | Nama | Target laju | Profil | Durasi | Perkiraan baris (60 s) |
|---|---|---|---:|---|---:|
| W1 | Idle | 10 baris/s | Konstan, tag bervariasi, 1% WARN | 75 s (15 s warm-up + 60 s) | ≈ 600 |
| W2 | App launch | 300–500 baris/s selama 20 s pertama pengukuran, lalu 50 baris/s | Burst saat app start (awal pengukuran), lalu steady | 75 s (15 s warm-up + 60 s) | ≈ 10.000 |
| W3 | Stress | 2.500 baris/s | Burst kontinu, 5% ERROR/CRASH | 75 s | ≈ 150.000 |

### 6.2 Komposisi log (semua workload)

- Format: `-v epoch` (timestamp detik.desimal, presisi ms) untuk perhitungan latency.
- **Sequence marker wajib**: setiap baris membawa `seq=<n>` unik yang naik monoton, agar drop rate dan duplikasi terukur tanpa ambiguitas.
- Distribusi tag: 8 tag sintetis (mis. `SyncWorker`, `NetClient`, `UiThread`, `Cache`, `Auth`, `Db`, `Push`, `Render`) dengan proporsi tetap per seed.
- Level: 70% I/D, 25% W, 4% E, 1% F (W3: 5% E/F).
- Panjang pesan: distribusi tetap (median ≈ 80 karakter, P95 ≈ 220 karakter); dicatat di generator.
- Seed workload: `20261208` untuk semua run (komposisi identik); **urutan** baris deterministik dari seed.

### 6.3 Sumber beban

| Workload | Mekanisme | Catatan |
|---|---|---|
| W1 | Generator device-side menulis via `adb shell` loop (atau `log` builtin) dengan laju terjadwal | Tidak butuh app; stabil |
| W2 | `adb shell cmd activity start` aplikasi uji pada akhir warm-up (tepat saat pengukuran mulai) + generator burst 300–500 baris/s selama 20 s | App uji sama untuk semua tool |
| W3 | Generator device-side multi-proses (≥2 proses penulis) | Uji batas; pastikan device tidak throttle CPU |

Untuk W3, bila device low-end tidak mampu menghasilkan 2.000 baris/s secara berkelanjutan, **laju aktual** dicatat dan dianalisis sebagai *covariate*; sel tidak diinvalidasi selama laju ≥1.500 baris/s (ambang dipreregistrasi).

### 6.4 Kalibrasi dan validasi laju

Sebelum sesi pertama (dan sekali per device), lakukan **run kalibrasi** (tidak masuk dataset):

1. Kosongkan buffer, jalankan workload 30 s.
2. Hitung baris dari `adb logcat -d -v epoch` (buffer 16M, tidak overflow pada W1/W2; W3 dipantau).
3. Bandingkan dengan hitungan emitter (jumlah `seq`); selisih >10% → perbaiki workload/throttle device, ulangi kalibrasi.
4. Catat laju aktual per device di `sessions.csv` sebagai *achieved rate*.

Selama run terukur, laju aktual dihitung dari `seq` yang diterima tool (denominator drop rate) dan dari timestamp emitter (untuk throughput ground truth). Laju emitter dicatat oleh `run.py` via file counter yang di-pull setelah run.

### 6.5 Batasan yang dijaga konstan

| Parameter | Nilai |
|---|---|
| Buffer logcat | 16 MB per buffer (`-G 16M`), di-set sebelum setiap run |
| Buffer yang dibaca tool | Default tool (tidak diubah); workload hanya ke `main`/`crash` |
| Ukuran batch emit | Default tool (tidak diubah) |
| Format log | `epoch` untuk pengukuran; `threadtime` hanya untuk debugging, tidak untuk dataset |
| Durasi | 15 s warm-up (dibuang) + 60 s pengukuran |

---

## 7. Metrik (variabel dependen)

### 7.1 Rantai instrumentasi dan timestamp

| Hop | Simbol | Apa yang dicatat | Sumber | Status instrumen |
|---|---|---|---|---|
| 0 | `t0` | Timestamp log di device (epoch ms) | Baris log (`-v epoch`) | Tersedia |
| 1 | `t1` | `Instant` saat baris dibaca dari stdout adb | Rust `read_line` | Perlu ditambahkan (Task 1.2) |
| 2 | `t2` | `Instant` setelah parse selesai, sebelum `emit` | Rust | Perlu ditambahkan |
| 3 | `t3` | `performance.now()` saat listener `log-batch` menerima payload | JS (`App.tsx`) | Perlu ditambahkan |
| 4 | `t4` | `performance.now()` setelah batch di-commit ke React (setelah paint) | JS | Perlu ditambahkan |

**Sinkronisasi jam:** offset device–host diperkirakan dari `adb shell date +%s%N` (5 sampel sebelum dan 5 sesudah run, buang min/max, ambil median). `Δt = (t_host_after − t_host_before) − (t_device_after − t_device_before)` per sampel; offset = median `t_host − t_device`. Latency memakai `t0 + offset`. Run invalid bila drift antar-estimasi > 20 ms.

**Segmen latency** yang dilaporkan (untuk diagnosis, bukan semua diuji):

| Segmen | Rumus | Arti |
|---|---|---|
| Device→ingest | `t1 − t0 − offset` | Waktu adb + OS |
| Parse | `t2 − t1` | Biaya parsing Rust |
| Transport | `t3 − t2` | Emit Tauri → WebView |
| Render | `t4 − t3` | React commit + paint |
| **End-to-end** | `t4 − t0 − offset` | Latency total GUI |

Untuk T5 (`adb logcat` mentah), hanya ada hop 0–1: latency = `t1 − t0 − offset` (ingest-to-stdout). Tidak ada render, karena itu T5 dianalisis terpisah (§7.3).

### 7.2 Definisi variabel dependen

| Kode | Metrik | Definisi operasional | Unit | Level | Peran |
|---|---|---|---|---|---|
| M1 | Throughput | `N_entries_received_unik / durasi_pengukuran` | baris/s | Run | Primer (RQ1, RQ4) |
| M2 | Latency P50 | Persentil ke-50 latency end-to-end seluruh entry dalam run | ms | Run | Primer (RQ1) |
| M3 | Latency P95 | Persentil ke-95 latency end-to-end | ms | Run | Primer (RQ1) |
| M4 | Latency P99 | Persentil ke-99 latency end-to-end | ms | Run | Sekunder |
| M5 | Drop rate | `1 − N_received_unik / N_emitted(seq)`; nilai <0 di-set 0 dan duplikasi dilaporkan terpisah | proporsi | Run | Primer (RQ1) |
| M6 | CPU mean | Rata-rata `cpu_percent` sampel 1 Hz untuk **pohon proses** tool selama 60 s | % (1 core = 100%) | Run | Primer (RQ1, H1) |
| M7 | CPU P95 | Persentil 95 sampel CPU | % | Run | Sekunder |
| M8 | RSS mean | Rata-rata RSS pohon proses | MB | Run | Sekunder |
| M9 | RSS peak | Maksimum RSS pohon proses | MB | Run | Primer (H1) |
| M10 | Parse batch avg | Rata-rata `avg_batch_parse_ms` harness | ms | Run | Sekunder (diagnostik) |
| M11 | Max batch | `max_batch_entries` | baris | Run | Sekunder (diagnostik) |
| M12 | Startup (first entry) | Waktu dari proses diluncurkan hingga entry pertama diterima | ms | Run | Sekunder (H1) |
| M13 | Duplikasi | `(N_received − N_unik) / N_unik` | proporsi | Run | Sekunder |

**Agregasi:** setiap metrik dihitung **per run**; untuk sel dilaporkan median (dan IQR) dari 30 run. Uji statistik memakai nilai per run (bukan rata-rata sel) untuk mempertahankan variabilitas.

**Persentil:** metode interpolasi linear (Hyndman–Fan tipe 7, setara default NumPy). Didefinisikan agar P95/P99 tidak bias pada jumlah sampel besar maupun kecil.

**Pohon proses:** CPU/RSS menjumlahkan proses tool + seluruh anaknya (WebView, renderer, GPU process, JVM bila ada). Snapshot 1 Hz via `psutil` di `run.py`; PID root dicatat. Untuk Android Studio, proses `studio64.exe` + child JVM. Metode agregasi identik untuk semua tool.

### 7.3 Perlakuan khusus ADB mentah (T5)

| Isu | Keputusan |
|---|---|
| Latency | Diukur ingest→stdout (tanpa hop render); **tidak** dimasukkan ke model latency GUI |
| Throughput/CPU/RSS | Dimasukkan ke model M1, M6, M9 (5 level) |
| Drop rate | Diukur dengan `seq` yang sama bila T5 membaca seluruh buffer |
| Interpretasi | Upper bound throughput absolut (RQ4); bukan pesaing GUI |

Model utama untuk M2–M4 adalah **4 tool GUI** (T1–T4); model 5 level dilaporkan sebagai analisis sekunder. Keputusan ini dipreregistrasi untuk mencegah perbandingan latency yang tidak setara.

### 7.4 Cakupan instrumen saat ini vs yang dibutuhkan

| Metrik | Status di repo | Gap yang harus ditutup sebelum freeze |
|---|---|---|
| M10, M11 | Tersedia (`benchmark_report`) | — |
| M1 | Dapat diturunkan (`total_entries` + durasi run) | Timer run & pencatatan di `run.py` |
| M6–M9 | Tersedia via `resource_usage` (CPU/mem per PID) | Agregasi pohon proses + sampler 1 Hz di `run.py` |
| M2–M4, M12 | **Belum** (hanya `batchStartMs` per batch) | Timestamp per-entry di Rust + JS (`t1`–`t4`), panel metrik menampilkan P50/P95/P99 |
| M5, M13 | **Belum** | Parser `seq` di tool/harness + counter emitter |
| M7, M12 | Sebagian | Sampel CPU P95; timestamp peluncuran proses |

> Protokol ini menetapkan definisi metrik. Sesuai `PLAN_JALUR_A.md` Task 1.2, gap di atas ditutup sebelum dataset dibekukan; bila tidak dapat ditutup untuk suatu tool, metrik tersebut ditandai `NA` untuk tool itu dan dianalisis terpisah (bukan diimputasi).

---

## 8. Prosedur per run

### 8.1 Urutan operasi (dijalankan otomatis oleh `benchmark/run.py`)

1. **Precheck**: baca suhu/baterai, CPU host idle, ADB terhubung, tidak ada proses tool tersisa; catat timestamp sesi.
2. **Reset**: jalankan §5.4 langkah 1–7.
3. **Cold start tool** (definisi per tool di §8.2), catat `t_launch`.
4. **Siapkan workload**: mulai emitter device-side, tunggu sinyal siap.
5. **Warm-up 15 s**: tool menerima log; data dibuang; verifikasi laju dalam toleransi. Untuk W2, warm-up memakai laju steady 50 baris/s (app belum di-start).
6. **Reset harness**: `benchmark_reset` (menyimpan run sebelumnya bila ada); mulai sampler CPU/RSS 1 Hz; tandai `t_start`. Untuk W2, `adb shell cmd activity start` dipicu tepat pada `t_start`.
7. **Ukur 60 s**: tidak ada interaksi; `run.py` menunggu timer.
8. **Stop**: hentikan workload, tandai `t_end`; panggil `benchmark_report`, `benchmark_flush`; hentikan sampler.
9. **Pull ground truth**: ambil counter emitter (`seq` terakhir) dan `adb logcat -d` bila diperlukan untuk validasi laju.
10. **Tulis artefak**: CSV run + entri `runs.jsonl`; hitung metrik; evaluasi kriteria valid §5.6.
11. **Teardown**: tutup tool, cooldown bila suhu mendekati ambang; lanjut ke run berikutnya sesuai jadwal.

### 8.2 Cold start per tool (definisi eksplisit)

| Tool | Cold start |
|---|---|
| T1 fo-logcat | Matikan proses + semua child WebView; tunggu 10 s; luncurkan exe; tunggu jendela siap |
| T2 rawer886/Logcat | Sama (proses Tauri + child) |
| T3 Android Studio | Tutup IDE sepenuhnya (bukan minimize); verifikasi tidak ada `studio64.exe`/JVM; luncurkan; tunggu splash hilang + Logcat tool window siap; **tidak** menunggu indexing selesai (dibatasi 90 s) |
| T4 Eagly | Tutup total; luncurkan; tunggu UI siap |
| T5 `adb logcat` | Tidak ada GUI; proses adb baru per run; "startup" = waktu hingga baris pertama |

Untuk T3, waktu tunggu siap yang lebih lama dicatat sebagai bagian M12; bila >90 s, run dimulai setelah 90 s dan dicatat `startup_capped=true`.

### 8.3 Posisi alat ukur

- `run.py` adalah satu-satunya pengendali start/stop/measurement; eksperimenter tidak menyentuh mouse/keyboard selama run.
- Window tool difokuskan otomatis sebelum start (agar paint tetap berjalan), tetapi tanpa klik di area konten.
- Log eksperimen (stdout `run.py`, event) disimpan di `data/benchmark/logs/<run_id>.log`.

### 8.4 Kebijakan run invalid dan penggantian

| Situasi | Tindakan |
|---|---|
| Gagal kriteria §5.6 | Ulangi slot yang sama, maks 3×; catat `attempt` |
| Crash/hang tool | Restart sesi; ulangi; bila 3× gagal → `missing` |
| Workload gagal (laju di luar toleransi) | Perbaiki generator/kalibrasi; ulangi; bila device tidak mampu → turunkan target sesuai §6.3 dan catat |
| Device terputus/ADB mati | Restart ADB; ulangi run; run sebelumnya invalid |
| Perubahan environment tak terduga | Catat; bila memengaruhi >1 run dalam block → ulangi seluruh block |

Tidak ada penghapusan data setelah run valid. Run invalid tetap disimpan dengan `invalid_reason` (audit), tetapi dikecualikan dari analisis.

---

## 9. Manajemen data

### 9.1 Struktur direktori

```
data/
  benchmark/
    schedule.csv            # jadwal + seed, di-hash
    sessions.csv            # sesi: tanggal, device, suhu ruang, versi tool
    runs.jsonl              # metadata per run (1 baris/run, termasuk invalid)
    csv/
      <run_id>.csv          # ringkasan metrik per run (1 baris)
    logs/
      <run_id>.log          # log eksperimen mentah
  user_study/
    participants.csv        # ID anonim, demografi
    trials.csv              # task time, success, error, tool, order
    sus.csv                 # 10 item × tool × peserta
    tlx.csv                 # 6 subskala × task × tool × peserta
    interviews/             # transkrip anonim
```

`run_id` = `<tool>_<workload>_<device>_<block>_<pos>_<attempt>` (contoh: `T1_W2_D2_b17_p3_a1`).

### 9.2 Skema `runs.jsonl` (wajib)

| Field | Tipe | Keterangan |
|---|---|---|
| `run_id` | string | Unik |
| `tool`, `tool_version` | string | Level + versi/commit pin |
| `workload`, `device` | string | Level |
| `block_id`, `order_row`, `position` | int/string | Untuk cek counterbalance |
| `attempt` | int | 1–3 |
| `start_iso`, `end_iso` | string | ISO 8601 host |
| `duration_s` | float | Durasi pengukuran |
| `entries_received`, `entries_emitted` | int | Denominator/numerator |
| `throughput_lps` | float | M1 |
| `latency_p50_ms`, `latency_p95_ms`, `latency_p99_ms` | float | M2–M4 |
| `drop_rate`, `duplicate_rate` | float | M5, M13 |
| `cpu_mean_pct`, `cpu_p95_pct` | float | M6–M7 |
| `rss_mean_mb`, `rss_peak_mb` | float | M8–M9 |
| `avg_batch_parse_ms`, `max_batch_entries` | float/int | M10–M11 |
| `startup_first_entry_ms` | float | M12 |
| `thermal_start_c`, `thermal_end_c`, `battery_start_pct`, `battery_end_pct` | float | Kontrol |
| `clock_offset_ms`, `clock_drift_ms` | float | Validitas |
| `achieved_rate_lps` | float | Kalibrasi workload |
| `valid` | bool | Hasil §5.6 |
| `invalid_reason` | string/null | Audit |
| `seed_schedule`, `seed_workload` | int | Reproduksi |
| `host_id`, `adb_version` | string | Konteks |

### 9.3 Integritas dan retensi

- Setiap run: SHA-256 file CSV + log dicatat di `runs.jsonl` (`sha256` field, ditambahkan saat finalisasi).
- Backup harian ke drive kedua; dataset final di-freeze dengan hash manifest.
- Data mentah disimpan minimal 5 tahun; data peserta dianonimkan (ID `P01`…).
- Paket reproduksi (Zenodo) memuat protokol, jadwal, generator, `run.py`, skrip analisis, data mentah agregat (bukan log mentah berukuran besar bila tidak memungkinkan — kebijakan dicatat di OSF).

### 9.4 Dataset yang dilaporkan

| Tingkat | Isi | Akses |
|---|---|---|
| Raw run | 1 baris/run (semua field) | Zenodo |
| Cell summary | median/IQR per sel, n valid | Paper + Zenodo |
| Metadata sesi | device, suhu, versi | Zenodo |
| Log mentah | `<run_id>.log` | Zenodo bila ukuran memungkinkan; jika tidak, sampel + skrip pembangkit |

---

## 10. Rencana analisis statistik

Semua analisis ditetapkan **sebelum** data dikumpulkan; urutan dan model di bawah adalah kontrak.

### 10.1 Praproses

1. Filter: hanya `valid = true`; run invalid dilaporkan jumlahnya per sel (tidak diimputasi).
2. Transformasi: M2–M4 (latency) dan M9 (RSS peak) diuji normalitas residual; bila perlu, `log10` transform (keputusan berdasarkan Shapiro–Wilk pada residual, α = 0,01). Hasil dilaporkan pada skala asli (median/CI) dan skala analisis.
3. Outlier: nilai dengan |z| > 3,5 pada skala analisis **tidak dihapus**; diselidiki dan dilaporkan sebagai sensitivitas (analisis dengan/tanpa). Penghapusan hanya bila terbukti artefak instrumen (dengan alasan tertulis).
4. Agregasi sel: median + IQR; CI 95% via bootstrap (10.000 resample, seed tetap).

### 10.2 Uji asumsi

| Asumsi | Uji | Ambang/tindakan |
|---|---|---|
| Normalitas residual | Shapiro–Wilk per sel | α = 0,01; bila gagal → ART-ANOVA atau transformasi |
| Homoskedastisitas | Levene | α = 0,05; bila gagal → Welch/ART |
| Sferisitas (tool) | Mauchly | α = 0,05; bila gagal → Greenhouse–Geisser (ε); bila ε < 0,75 pakai GG, jika tidak Huynh–Feldt |
| Linearitas/aditivitas | Plot residual vs fitted | Inspeksi; pelanggaran ekstrem → transformasi |

### 10.3 Model per metrik

| Metrik | Model utama | Post-hoc | Effect size |
|---|---|---|---|
| M1 throughput | RM-ANOVA campuran: Tool (within) × Workload (between) × Device (between), block = subject | Tukey HSD pada EMM | partial η² + 95% CI |
| M2–M4 latency | Model yang sama, **4 tool GUI** (T1–T4) | Tukey HSD | partial η² |
| M5 drop rate | RM-ANOVA (5 tool) | Tukey HSD | partial η² |
| M6 CPU mean, M9 RSS peak | RM-ANOVA (5 tool) | Tukey HSD | partial η² |
| M7, M8, M10–M13 | Eksploratori: model sama, dilabeli eksploratori | — | deskriptif + CI |

- Derajat kebebasan: Kenward–Roger (atau Satterthwaite) untuk model campuran.
- Jika asumsi gagal parah: **ART-ANOVA** (aligned rank transform) sebagai analisis utama untuk metrik tersebut, dengan Wilcoxon–Holm sebagai sensitivitas.
- Software: R 4.4 (`afex`, `emmeans`, `ARTool`) atau Python (`pingouin` 0.5, `statsmodels`); hasil diverifikasi silang pada 1 metrik.

### 10.4 Post-hoc dan ukuran efek

- Post-hoc hanya dijalankan bila efek omnibus signifikan (α = 0,05) **atau** dipreregistrasi sebagai kontras terencana (H1: T1 vs T3; H2: T1 vs T2).
- Kontras terencana H1/H2 diuji tanpa prasyarat omnibus, dengan Holm dalam famili 2 kontras.
- Tukey HSD untuk seluruh pasangan tool dalam satu metrik.
- Effect size: partial η² (ambang: 0,01 kecil, 0,06 sedang, 0,14 besar), Cohen's d_z untuk kontras berpasangan, CI 95% bootstrap.
- Arah dan besaran dilaporkan, bukan hanya nilai p.

### 10.5 Uji ekivalensi (penting untuk H1/H2)

Klaim "setara rawer886/Logcat" diuji dengan **TOST** pada skala log:

| Perbandingan | Metrik | Margin ekivalensi (δ) | Justifikasi |
|---|---|---|---|
| T1 vs T2 | Throughput | ±10% (ln 1,10 = 0,095) | Perbedaan <10% tidak terlihat oleh pengguna pada streaming log |
| T1 vs T2 | Latency P95 | ±15% (ln 1,15 = 0,140) | Variabilitas UI render |
| T1 vs T2 | CPU mean | ±10% | — |

Bila TOST signifikan (CI 90% berada dalam margin) → "setara"; bila tidak → "tidak dapat disimpulkan setara" (bukan otomatis "berbeda").

### 10.6 Multiplisitas dan alpha

| Keluarga | Uji | Koreksi |
|---|---|---|
| Omnibus per metrik (M1, M2, M3, M5, M6, M9) | 6 ANOVA | Alpha 0,05 per metrik; dilaporkan semua (tidak ada seleksi) |
| Post-hoc Tukey per metrik | 10 pasangan | Sudah mengontrol FWER |
| Kontras terencana H1/H2 | 2 per metrik | Holm |
| Analisis eksploratori | bebas | Dilabeli eksploratori; tidak diklaim konfirmatori |

Tidak ada analisis interim berbasis hasil; tidak ada penghentian dini karena hasil.

### 10.7 Interpretasi hasil (aturan keputusan)

| Temuan | Interpretasi yang diizinkan |
|---|---|
| T1 > T3 pada CPU/RSS (signifikan, η² ≥ 0,06) | Mendukung H1 (resource) |
| T1 ≈ T2 (TOST lolos) pada throughput & latency | Mendukung H1 (paritas stack) |
| T5 > semua GUI pada throughput | Mendukung H3 (upper bound); bukan kegagalan tool |
| T1 > T3 pada task time & SUS | Mendukung H2 |
| Tidak ada perbedaan signifikan | Laporkan CI; jangan klaim superioritas |

### 10.8 Reproduksi analisis

- Skrip: `analysis/benchmark_analysis.py` (atau `.R`), menerima `data/benchmark/runs.jsonl` → tabel + gambar.
- Sebelum freeze: jalankan skrip pada **data simulasi** (bukan data nyata) untuk memvalidasi pipeline; hasil simulasi tidak dilaporkan sebagai temuan.
- Semua parameter (alpha, margin, transformasi) ada di satu file konfigurasi `analysis/config.yaml`.

---

## 11. User study (Task 2.3)

### 11.1 Desain

| Aspek | Keputusan |
|---|---|
| Tipe | Within-subjects crossover, terkontrol |
| Tool | 4 GUI: T1 fo-logcat, T2 rawer886/Logcat, T3 Android Studio Logcat, T4 Eagly |
| Alasan subset | "Semua tool" dioperasionalkan sebagai semua **tool GUI**; CLI (RustyCat/pidcat) dan ADB mentah diuji di benchmark, bukan user study, karena interaksinya bukan GUI dan tidak sebanding untuk task yang sama |
| Task | 3 task standar (§11.3), setiap peserta mengerjakan semua task di semua tool |
| n | Target 16; minimum 15; maksimum 20. Bila <15, tetap dianalisis tetapi dilaporkan sebagai *underpowered* |
| Counterbalance | 8 urutan (square siklik + cermin, seimbang first-order carryover), 2 peserta per urutan pada n=16 |
| Urutan task | Dirotasi 3 pola (A-B-C, B-C-A, C-A-B) untuk mengontrol kelelahan/belajar |
| Sesi | 90–110 menit (maksimum 120 menit), satu peserta per sesi |
| Kompensasi | Sesuai kebijakan institusi (dicatat di OSF) |

> **Gerbang kelayakan (dipreregistrasi):** bila pilot (§11.7) membuktikan T4 (Eagly) tidak memiliki tampilan logcat sehingga UT1–UT3 tidak dapat dikerjakan, desain turun ke **3 tool** (T1–T3), 6 urutan, n=15–18, 9 trial; amendment dicatat di OSF sebelum peserta utama pertama. Ini satu-satunya perubahan desain user study yang diizinkan setelah freeze.

### 11.2 Urutan tool (counterbalanced)

**Desain utama — 4 tool (8 urutan):**

| Urutan | Posisi 1 | Posisi 2 | Posisi 3 | Posisi 4 |
|---|---|---|---|---|
| U1 | T1 | T2 | T3 | T4 |
| U2 | T2 | T3 | T4 | T1 |
| U3 | T3 | T4 | T1 | T2 |
| U4 | T4 | T1 | T2 | T3 |
| U5 | T4 | T3 | T2 | T1 |
| U6 | T1 | T4 | T3 | T2 |
| U7 | T2 | T1 | T4 | T3 |
| U8 | T3 | T2 | T1 | T4 |

Alokasi peserta: `((i − 1) mod 8) + 1`, dengan i = nomor peserta; pada n=16 setiap urutan dipakai tepat 2×. Untuk n>16, peserta tambahan dialokasikan ke urutan dengan pemakaian paling sedikit (round-robin), dan urutan dimasukkan sebagai kovariat sensitivitas.

**Fallback — 3 tool (6 urutan):**

| Urutan | Posisi 1 | Posisi 2 | Posisi 3 |
|---|---|---|---|
| F1 | T1 | T2 | T3 |
| F2 | T2 | T3 | T1 |
| F3 | T3 | T1 | T2 |
| F4 | T3 | T2 | T1 |
| F5 | T1 | T3 | T2 |
| F6 | T2 | T1 | T3 |

### 11.3 Tiga task standar

Semua task menggunakan perangkat uji dan dataset log yang sama untuk semua tool (log yang sudah direkam, dimuat ulang; atau live stream dengan skrip identik). Instruksi dibacakan dari skrip; tidak ada bantuan eksperimenter selama task.

| Kode | Task | Instruksi (verbatim) | Kriteria sukses | Batas waktu |
|---|---|---|---|---|
| UT1 | Cari error spesifik | "Temukan baris ERROR **pertama** dari tag `SyncWorker` pada sesi ini dan tuliskan pesannya." | Peserta menyebut pesan yang cocok dengan ground truth (±10 karakter) dalam ≤5 menit | 300 s |
| UT2 | Filter crash | "Tampilkan hanya entri crash/exception pada sesi ini, lalu hitung berapa banyak crash yang berbeda." | Angka = ground truth (dihitung otomatis dari dataset) | 300 s |
| UT3 | Ekspor 5 menit terakhir | "Ekspor log 5 menit terakhir ke sebuah file di Desktop, lalu laporkan nama file-nya." | File ada, berisi ≥95% baris yang diharapkan (toleransi 5%) | 300 s |

**Cadangan pra-ditetapkan untuk UT3:** bila uji coba (pilot, §11.7) membuktikan UT3 tidak dapat diselesaikan di salah satu tool yang diuji karena fitur tidak ada, UT3 diganti dengan **UT3-alt**: "Tentukan PID proses yang menghasilkan ERROR terbanyak pada sesi ini." Kriteria sukses: PID = ground truth. Penggantian hanya boleh terjadi **sebelum** data peserta utama, dicatat di OSF sebagai amendment.

**Kontrol kesulitan:** ground truth dan dataset identik; urutan task dirotasi; tidak ada petunjuk selain cheat sheet tool (1 halaman, sama isinya untuk semua tool, hanya menjelaskan cara membuka jendela logcat dan mencari teks).

### 11.4 Prosedur sesi

| Fase | Durasi | Isi |
|---|---|---|
| 1. Penyambutan & consent | 10 min | Informasi studi, informed consent, hak withdraw, perekaman (audio bila setuju) |
| 2. Demografi | 5 min | Pengalaman Android (tahun), frekuensi pakai logcat, tool yang pernah dipakai |
| 3. Training | 8 min | Latihan singkat 2 menit per tool pada dataset latih terpisah; tidak dinilai |
| 4. Task | 12 trial × ≤5 min | 4 tool × 3 task; urutan tool sesuai §11.2, urutan task sesuai rotasi |
| 5. SUS | setelah tiap tool | 10 item, skala 1–5, diisi setelah menyelesaikan 3 task tool tersebut |
| 6. NASA-TLX | setelah tiap trial | 6 subskala 0–20; Raw TLX |
| 7. Wawancara | 10 min | 3 pertanyaan post-task (§11.6) |
| 8. Penutup | 5 min | Debrief, terima kasih, kompensasi |

Catatan durasi: total maksimum ≈118 menit (semua task mencapai batas waktu); durasi tipikal 90–100 menit karena task biasanya selesai <3 menit. Bila sesi melebihi 120 menit, sisa trial dijadwalkan pada sesi kedua di hari berbeda (dicatat; periode dimasukkan sebagai faktor sensitivitas).

**Instruksi standar (dibacakan):** "Kerjakan task secepat dan seakurat mungkin. Tidak ada penalti untuk berhenti; Anda boleh bertanya hanya tentang prosedur, bukan isi task. Waktu dimulai saat saya bilang 'mulai' dan berhenti saat Anda menyatakan jawaban."

### 11.5 Instrumen

**SUS (Brooke, 1996)** — 10 item, skala Likert 1–5 (1 = sangat tidak setuju, 5 = sangat setuju), versi Bahasa Indonesia (terjemahan diuji coba pada pilot §11.7). Skor: item ganjil → `skor − 1`; item genap → `5 − skor`; jumlah × 2,5 → 0–100.

**NASA-TLX (Hart & Staveland, 1988; Raw TLX)** — 6 subskala, masing-masing 0–20 (atau 0–100 dengan konversi):

| Subskala | Pertanyaan (ringkas) |
|---|---|
| Mental demand | Seberapa besar aktivitas mental/perceptual yang dibutuhkan? |
| Physical demand | Seberapa besar aktivitas fisik yang dibutuhkan? |
| Temporal demand | Seberapa besar tekanan waktu yang dirasakan? |
| Performance | Seberapa sukses Anda mencapai tujuan task? |
| Effort | Seberapa keras Anda harus bekerja? |
| Frustration | Seberapa frustrasi/tertekan Anda? |

Skor TLX = rata-rata 6 subskala (Raw TLX). Pairwise weighting tidak dipakai untuk mengurangi beban; dicatat sebagai keterbatasan.

**Data demografi:** tahun pengalaman Android, peran (mahasiswa/profesional), frekuensi penggunaan logcat (harian/mingguan/bulanan), tool yang pernah dipakai (multi-select), usia (opsional, rentang).

### 11.6 Wawancara post-task (3 pertanyaan)

1. "Tool mana yang paling mungkin Anda pakai sehari-hari, dan mengapa?"
2. "Apa hambatan terbesar yang Anda alami saat memakai masing-masing tool tadi?"
3. "Apa satu hal yang akan membuat Anda berpindah dari tool yang biasa Anda pakai?"

Wawancara direkam (bila diizinkan) dan ditranskrip; analisis tematik oleh 2 coder independen, koefisien Cohen's κ dilaporkan.

### 11.7 Pilot

- 2 peserta pilot (tidak dihitung dalam analisis) untuk memvalidasi: kejelasan instruksi, kelayakan UT3, durasi sesi, pemahaman SUS/TLX.
- Perubahan setelah pilot dicatat sebagai amendment OSF sebelum peserta utama pertama.

### 11.8 Analisis user study

| Metrik | Uji utama | Post-hoc | Effect size |
|---|---|---|---|
| Task completion time (per task & rata-rata) | RM-ANOVA 1 arah (tool) atau Friedman bila asumsi gagal | Paired t / Wilcoxon + Holm (6 pasangan; 3 pada fallback) | Cohen's d_z / Cliff's delta + CI |
| Task success (biner) | Cochran's Q | McNemar + Holm | Odds ratio |
| SUS | RM-ANOVA / Friedman | Paired t / Wilcoxon + Holm | d_z / Cliff's delta |
| NASA-TLX (total & per subskala) | RM-ANOVA / Friedman | Sama | d_z |
| Preferensi (ranking) | Deskriptif + uji binomial/χ² | — | Proporsi |
| Wawancara | Tematik | — | Kutipan + κ |

- Normalitas: Shapiro–Wilk per sel; bila gagal → Wilcoxon/Friedman (dipreregistrasi).
- CI 95% bootstrap (10.000 resample) untuk selisih rata-rata/median.
- **Daya**: n=16, paired design, α=0,05 dua sisi, mendeteksi d_z ≈ 0,7 dengan daya ≈0,77; d_z = 0,8 → ≈0,87. Bila n=15, daya ≈0,73 untuk d_z=0,7; dilaporkan.
- Data hilang: peserta yang tidak menyelesaikan semua tool tetap dianalisis bila ≥2 tool selesai (within-subject); jumlah dan alasan dilaporkan. Tidak ada imputasi.
- Urutan dan periode (first/second/third) dimasukkan sebagai faktor kontrol dalam model sensitivitas untuk mendeteksi carryover/fatigue.

### 11.9 Etika

- Persetujuan etis institusi (nomor dicatat di OSF) sebelum rekrutmen.
- Informed consent tertulis; partisipasi sukarela; boleh berhenti kapan saja tanpa penalti.
- Data dianonimkan (ID `P01`…); file pemetaan disimpan terpisah dan dihapus setelah analisis.
- Rekaman audio opsional; transkrip menghapus nama/identitas.
- Tidak ada penipuan; tujuan studi dijelaskan di debrief.

### 11.10 Rekrutmen

| Kriteria | Inklusi | Eksklusi |
|---|---|---|
| Pengalaman | ≥1 tahun pengembangan Android **atau** lulus mata kuliah pengembangan mobile lanjutan | Belum pernah memakai logcat sama sekali |
| Peran | Mahasiswa tingkat akhir / profesional / junior–mid | Kontributor fo-logcat atau rawer886/Logcat |
| Ketersediaan | Mampu mengikuti sesi 90 menit | Gangguan penglihatan/gerak yang menghambat penggunaan mouse/keyboard tanpa bantuan |
| Lain | — | Sudah mengikuti pilot |

Rekrutmen: undangan terarah + snowball; catat kanal rekrutmen (tidak dianalisis).

---

## 12. Preregistrasi

### 12.1 Platform dan waktu

- Platform: **OSF Registries** (template: *OSF Preregistration*).
- Waktu: sebelum run benchmark terukur pertama dan sebelum peserta user study pertama.
- Artefak yang dilampirkan: protokol ini (hash), `benchmark/baselines.md`, `benchmark/generator.py`, `benchmark/run.py`, `data/benchmark/schedule.csv` (hash), skrip analisis, kuesioner SUS/TLX, skrip task.

### 12.2 Isi registrasi (checklist)

| Bagian OSF | Isi yang dipetakan |
|---|---|
| Research questions | §1 (RQ1–RQ4) |
| Hypotheses | §1 (H1–H3), arah dan uji |
| Design | §2, §3 (faktor, level, 30 rep, 45 sel) |
| Sampling plan | §3.3 (power), §11.1 (n user study), kriteria inklusi |
| Randomization | §4 (Williams, seed, hash jadwal), §11.2 |
| Variables | §7 (M1–M13), §11.8 |
| Analysis plan | §10, §11.8 |
| Exclusion criteria | §5.6, §8.4, §11.8 |
| Stopping rule | Tidak ada interim; selesai setelah 30 rep/sel atau batas kalender yang dinyatakan |
| Deviations | Prosedur §12.4 |

### 12.3 Freeze dan versi

| Item | Nilai |
|---|---|
| Versi protokol | 1.0 |
| Hash protokol | dihitung saat registrasi (SHA-256) |
| Tanggal freeze | diisi saat registrasi |
| OSF DOI | diisi setelah registrasi |
| Perubahan | hanya via amendment bernomor (v1.1, v1.2, …) |

### 12.4 Deviation log

Setiap penyimpangan (jadwal, alat, jumlah run, kriteria) dicatat dengan: tanggal, deskripsi, alasan, dampak, siapa yang memutuskan, dan apakah data terdampak dijalankan ulang. Bila deviasi memengaruhi analisis konfirmatori, laporkan **kedua** analisis (sesuai protokol dan sesuai praktik) di paper. Tidak ada perubahan hipotesis atau metrik primer setelah freeze.

---

## 13. Ancaman validitas

| Tipe | Ancaman | Mitigasi |
|---|---|---|
| Construct | Throughput harness ≠ persepsi pengguna | Latency end-to-end + user study task time |
| Construct | CPU/RSS pohon proses berbeda antar stack (JVM vs WebView) | Definisi agregasi eksplisit (§7.2); laporkan komposisi proses |
| Internal | Urutan tool menyebabkan learning/warm-up | Williams counterbalance + warm-up 15 s + cold start |
| Internal | Thermal throttling | Monitor suhu, cooldown, ambang validasi |
| Internal | Drift jam device–host | Estimasi offset sebelum/sesudah; ambang 20 ms |
| Internal | Eksperimenter bias | Otomasi `run.py`, UI beku, tanpa interaksi |
| External | Hanya 2–3 device, satu host | Laporkan konfigurasi; replikasi device; jangan generalisasi berlebihan |
| External | Workload sintetis | Gunakan W2 app launch realistis + kalibrasi laju |
| Conclusion | Multiple comparisons | Model & koreksi dipreregistrasi; eksploratori dilabeli |
| Conclusion | Klaim ekivalensi tanpa TOST | TOST dengan margin eksplisit (§10.5) |
| User study | Carryover/fatigue | 6 urutan counterbalanced; rotasi task; faktor periode dalam sensitivitas |
| User study | Task tidak fair antar tool | Pilot + cheat sheet identik + UT3-alt pra-ditetapkan |

---

## 14. Kesiapan instrumen dan checklist

### 14.1 Checklist sebelum freeze (Task 2.2)

- [ ] Semua baseline terinstall dan versi/commit di-pin di `benchmark/baselines.md`
- [ ] Device D1–D3 tersedia dan spesifikasi dicatat (atau fallback 2 device diputuskan)
- [ ] `benchmark/generator.py` menghasilkan W1–W3 deterministik + `seq`
- [ ] `benchmark/run.py` menjalankan satu run end-to-end dan menulis `runs.jsonl` + CSV
- [ ] Timestamp `t1`–`t4` terpasang (Rust + JS) dan P50/P95/P99 terhitung
- [ ] Drop rate & duplikasi terukur via `seq`
- [ ] Sampler CPU/RSS pohon proses 1 Hz berjalan
- [ ] Kriteria valid §5.6 diimplementasikan otomatis
- [ ] Jadwal 30 block/sel dihasilkan, di-hash, dan direview
- [ ] Power analysis (G*Power + Monte Carlo) dilampirkan
- [ ] Skrip analisis diuji pada data simulasi
- [ ] Protokol ini di-hash dan diregistrasi di OSF

### 14.2 Checklist user study (Task 2.3)

- [ ] 3 task + ground truth siap; UT3 pilot-verified (atau UT3-alt diputuskan)
- [ ] Dataset latih dan dataset task terpisah
- [ ] Kuesioner SUS & NASA-TLX versi Bahasa Indonesia siap
- [ ] Skrip instruksi, cheat sheet 1 halaman per tool, lembar consent
- [ ] 6 urutan counterbalanced + rotasi task
- [ ] Form demografi & wawancara
- [ ] Persetujuan etis
- [ ] Rekrutmen 18 peserta (min 15) terjadwal

### 14.3 Peta acceptance ke bagian

| Acceptance `PLAN_JALUR_A.md` | Bagian |
|---|---|
| Desain faktorial Tool (5) × Workload (3) × Device (2–3) | §3 |
| 30 repetisi/sel, power ≥ 0,80 | §3.3, §10.6 |
| Counterbalance Latin square | §4 |
| Environment control (reset, cache, suhu/baterai) | §5 |
| Metrik throughput, P50/P95/P99, drop, CPU/mem | §7 |
| ANOVA + Tukey + partial η² | §10 |
| Preregistrasi OSF | §12 |
| User study 3 task, SUS + NASA-TLX, n=15–20, crossover | §11 |

---

## 15. Lampiran: jadwal dan beban waktu

### 15.1 Estimasi waktu benchmark

| Komponen | Nilai |
|---|---:|
| Run terukur | 60 s |
| Warm-up (dibuang) | 15 s |
| Reset + cold start + teardown | ≈ 45 s |
| **Total per run** | **≈ 120 s** |
| Run utama (45 sel × 30) | 1.350 |
| **Total waktu utama** | **≈ 45 jam** |
| Fallback 2 device (30 sel × 30) | 900 run ≈ 30 jam |

Pembagian: sesi ≤4 jam, maksimum 2 sesi per hari, total 12–15 hari kerja (utama). Plan memperkirakan ≈20 jam untuk runtime murni (30 × 40 × 60 s); selisih berasal dari reset/cold start. Run overnight tidak dilakukan untuk menjaga kontrol termal.

### 15.2 Estimasi waktu user study

| Komponen | Nilai |
|---|---:|
| Sesi per peserta | 75–90 menit (maks. 100) |
| n target | 18 |
| Pilot | 2 × 60 menit |
| **Total** | **≈ 25–30 jam** (termasuk buffer no-show 15%) |

### 15.3 Urutan pelaksanaan

| Fase | Aktivitas | Keluaran |
|---|---|---|
| F0 | Pin baseline, siapkan device, tutup gap instrumen (§14.1) | Semua checklist §14.1 |
| F1 | Kalibrasi workload per device | `sessions.csv` achieved rate |
| F2 | Generate & hash jadwal; registrasi OSF | DOI + hash |
| F3 | Jalankan 30 rep/sel (utama) | `runs.jsonl` lengkap |
| F4 | Analisis benchmark | Tabel ANOVA + boxplot |
| F5 | Pilot user study + amendment bila perlu | Instrumen final |
| F6 | Jalankan user study n=18 | `data/user_study/` lengkap |
| F7 | Analisis user study + konsolidasi | Tabel RQ3 |
| F8 | Freeze dataset + paket Zenodo | DOI dataset |

---

*Dokumen ini adalah protokol, bukan laporan hasil. Semua angka performa akan dilaporkan setelah eksperimen sesuai §10 dan §11.*
