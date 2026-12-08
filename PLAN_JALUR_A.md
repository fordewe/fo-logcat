# PLAN JALUR A — Benchmarking Empiris + User Study untuk Lightweight Logcat Tool

**Target:** Paper Q1 (Scopus/Scimago) — kandidat: *Journal of Systems and Software*, *Information and Software Technology*, *Empirical Software Engineering*, *Software Quality Journal*.
**Framing:** Bukan "kami lebih cepat dari ADB mentah" — melainkan **"kami mengorbankan throughput mentah demi task-time dan usability yang terukur, dibanding baseline GUI yang fair (Android Studio + rawer886/Logcat)"**.
**Judul kandidat:** *Trade-Offs in Lightweight Android Logcat Viewers: Throughput, Latency, and Usability — An Empirical Benchmarking Study*

---

## 1. RQ & Hipotesis

| RQ | Pertanyaan | Metrik |
|---|---|---|
| **RQ1** | Apakah fo-logcat unggul dari Android Studio Logcat & rawer886/Logcat dalam throughput/latency/resource? | lines/sec, P50/P95 latency, CPU %, mem MB |
| **RQ2** | Faktor apa (tool, beban, device) paling memengaruhi performa? | ANOVA (tool × beban × device) + partial η² |
| **RQ3** | Bagaimana task completion time & usability bagi developer? | Task time (detik), SUS score, NASA-TLX |
| **RQ4** | Seberapa besar overhead dibanding ADB mentah (referensi murni)? | Drop rate & latency ADB vs GUI tools |

**Hipotesis:**
- H1: fo-logcat mengalahkan Android Studio dalam CPU/mem/startup, tapi performa vs rawer886/Logcat imbang (stack sama).
- H2: Pada metrik task-time & SUS, fo-logcat menang atas Android Studio dan imbang/menang tipis atas rawer886/Logcat.
- H3: ADB mentah menang throughput mutlak; klaim paper adalah **trade-off throughput→usability**, bukan menang mutlak.

> Preregister hipotesis ini (OSF) sebelum kumpul data. Nilai plus di Q1 sekarang.

---

## 2. Roadmap 6 Bulan

| Bulan | Fokus | Output |
|---|---|---|
| **1** | Kuatkan fo-logcat + benchmark harness | Virtual scroll, filter lanjutan, harness ukur latency/throughput |
| **2** | Setup baseline tools + workload design | Android Studio, rawer886/Logcat, rustycat/pidcat terinstall; workload generator |
| **3** | Eksperimen benchmark | 30 repetisi per sel (tool × beban × device), data mentah |
| **4** | User study | n=15-20 developer, within-subjects crossover, SUS + task time |
| **5** | Analisis + tulis paper | ANOVA + Tukey + CI + effect size; draft v1 |
| **6+** | Review cycle Q1 | Revisi + reproducibility package (Zenodo) |

> Jangan tambah fitur UI di luar yang dibutuhkan benchmark. Bulan 1-2 = 70% teknis, 30% protokol.

---

## 3. Baseline Tools (dari riset GitHub)

| Tool | Peran di paper | Tech | Alasan |
|---|---|---|---|
| **Android Studio Logcat** | Baseline industri utama | JVM/IDE | Pasti diuji reviewer; berat (JVM) → fo-logcat menang resource |
| **rawer886/Logcat** ([repo](https://github.com/rawer886/Logcat)) | **Baseline terdekat / rival utama** | Tauri 2 + Rust + React (identik) | Stack sama, fitur lebih matang (virtual scroll, filter worker, regex `tag~:`) — pertarungan paling fair & paling sulit |
| **Eagly** ([repo](https://github.com/ShreyashKore/eagly)) | Pembanding platform besar | Flutter + Rust | Universal (Android+iOS), luas — menunjukkan "lightweight vs platform" |
| **RustyCat** / **pidcat** | Referensi CLI ringan | Rust/Python | Segmen beda (CLI) — untuk konteks throughput, bukan pembanding GUI utama |
| **ADB mentah** (`adb logcat`) | **Referensi throughput murni**, bukan baseline utama | — | Akan menang throughput (aritmetika) — ukur sebagai titik atas (upper bound) untuk trade-off |

**Catatan penting:** Sebelum benchmark, fo-logcat harus setara fitur dasar dengan rawer886/Logcat (virtualized list sudah ada sebagian di `App.tsx:216-218`, filter lanjutan + export belum ada). Kalau fitur timpang, benchmark tidak fair dan reviewer akan menolak.

---

## 4. Pekerjaan Rinci

### 4.1 Bulan 1 — Kuatkan fo-logcat + Harness

**Task 1.1 — Fitur yang hilang dibanding rawer886/Logcat**
- Filter lanjutan: `tag~:` (regex), `level:` >= , `is:crash`, OR (`|`), NOT (`-`) — saat ini hanya `tag:` + `level:` sederhana (`App.tsx:200-215`).
- Export log ke file (JSONL/CSV).
- Virtualized list: pastikan render hanya viewport yang terlihat (sudah ada slice `visibleLogs` — verifikasi tidak ada leak).
- Terima: fitur setara baseline rival.

**Task 1.2 — Benchmark harness**
- Tambahkan timestamp di setiap hop: `adb stdout → Rust parse → Tauri emit → JS receive → React render`.
  - Rust: catat `Instant` saat `read_line` dan `emit` (`lib.rs:138-145`).
  - JS: catat waktu saat listener `log-batch` menerima dan selesai render.
- Script: `benchmark/run.py` — jalankan tool dengan workload tertentu, kumpulkan metrik ke `data/benchmark/{tool}_{workload}_{repetition}.csv`.
- Metrik per run: throughput (lines/sec), end-to-end latency P50/P95/P99, drop rate, CPU/mem (dari `resource_usage`).
- Terima: 1 command → baris metrik lengkap per run.

**Task 1.3 — Workload generator**
- 3 workload terkontrol:
  - **Idle:** aplikasi diam, log ~10 baris/detik.
  - **App launch:** buka aplikasi, ~300-500 baris/detik.
  - **Stress:** burst log dari tools test (monkey / script log generator), >2000 baris/detik.
- Gunakan `adb shell cmd activity start` atau script generator Python untuk reproduksibel.
- Terima: script workload yang bisa dijalankan ulang di device mana pun.

### 4.2 Bulan 2 — Setup Baseline + Protokol

**Task 2.1 — Install & pin versi baseline**
- Android Studio (versi pin), rawer886/Logcat (commit pin), Eagly (release pin), rustycat (pin).
- Dokumentasi di `benchmark/baselines.md`: versi, commit hash, cara install.
- Terima: semua baseline bisa dijalankan di mesin eksperimen.

**Task 2.2 — Protokol eksperimen tertulis**
- Desain faktorial: **Tool (5) × Workload (3) × Device (2-3)** = 30-45 sel.
- Repetisi: **30 per sel** (untuk power ≥0.80, efek sedang).
- Urutan di-counterbalance (Latin square) untuk hindari learning effect.
- Environment: device di-reset antar run, cache di-clear, suhu/baterai dipantau.
- Terima: `benchmark/protocol.md` siap preregister di OSF.

**Task 2.3 — Persiapan user study**
- Tulis 3 task standar (contoh: "cari error dari tag X", "filter crash session", "ekspor 5 menit terakhir").
- Siapkan instrumen: SUS (System Usability Scale) + NASA-TLX + post-task interview 3 pertanyaan.
- Rekrutmen: n=15-20 Android developer (mahasiswa akhir/profesional/junior mix).
- Terima: protokol user study + soal task + lembar informed consent.

### 4.3 Bulan 3 — Eksperimen Benchmark

**Task 3.1 — Jalankan eksperimen**
- Jalankan semua sel (30 rep) — estimasi waktu: 30 × 40 sel × 60 detik/run ≈ 20 jam runtime. Bagi ke beberapa hari, jangan sekaligus.
- Simpan data mentah + log eksperimen (`data/benchmark/`).
- Terima: dataset benchmark lengkap, tanpa missing rep.

**Task 3.2 — Analisis awal**
- Plot distribusi per metrik per tool (boxplot).
- Cek asumsi statistik (normalitas, homoskedastisitas).
- Terima: grafik awal untuk tahu arah hasil.

### 4.4 Bulan 4 — User Study

**Task 4.1 — Jalankan user study**
- Within-subjects crossover: setiap peserta coba semua tool (urutan counterbalanced).
- Ukur: task completion time (detik), task success (ya/tidak), SUS (0-100), NASA-TLX, preferensi kualitatif.
- Terima: `data/user_study/` lengkap, tanpa missing peserta.

**Task 4.2 — Analisis user study**
- Paired Wilcoxon / paired t-test untuk SUS & task time antar tool.
- Laporkan CI 95% + effect size (Cliff's delta).
- Tematik coding untuk interview singkat.
- Terima: tabel user study siap masuk paper.

### 4.5 Bulan 5-6 — Analisis Penuh + Paper

**Task 5.1 — Analisis benchmark penuh**
- **Repeated-measures ANOVA** (Tool × Workload × Device) untuk tiap metrik.
- Tukey HSD post-hoc untuk perbandingan berpasangan.
- **Partial η²** untuk ukuran efek tiap faktor (jawab RQ2).
- Perbandingan vs ADB mentah: tampilkan sebagai bar "upper bound throughput" — akui fo-logcat kalah di sini, menang di task-time (jawab RQ4).
- Terima: tabel ANOVA lengkap (F, p, η², CI).

**Task 5.2 — Struktur paper**
1. Intro (masalah: IDE berat vs CLI mentah; celah: GUI ringan yang terukur)
2. Related Work (logcat tools landscape — tabel dari riset GitHub di atas)
3. Methodology (RQ, baseline, workload, harness, user study protocol, preregistration)
4. Evaluation (RQ1: benchmark; RQ2: ANOVA; RQ3: user study; RQ4: trade-off analysis)
5. Threats to Validity (construct/internal/external/conclusion)
6. Conclusion + Future Work

**Task 5.3 — Reproducibility package**
- Kode fo-logcat + harness + workload generator + data mentah + script analisis.
- Arsip Zenodo, DOI disit di paper.
- Terima: link Zenodo aktif.

---

## 5. Definition of Done per Bulan

| Bulan | DoD |
|---|---|
| 1 | Fitur setara rival, harness 1-command, workload generator jalan. |
| 2 | Semua baseline terinstall + pin versi, protokol preregistered. |
| 3 | 30 rep × semua sel selesai, data mentah utuh. |
| 4 | n=15-20 peserta selesai, SUS + task time lengkap. |
| 5 | Tabel ANOVA + user study siap, draft paper v1 lengkap. |
| 6 | Zenodo DOI + submit ke jurnal Q1. |

---

## 6. Risiko & Mitigasi

| Risiko | Mitigasi |
|---|---|
| fo-logcat kalah dari rawer886/Logcat (stack sama, fitur mereka lebih matang) | Tambah fitur di Bulan 1; kalau tetap kalah, fokus klaim di task-time/SUS, bukan throughput. |
| ADB mentah menang throughput (dijamin) | Jangan jadikan baseline utama; tampilkan sebagai upper bound. Klaim = trade-off, bukan menang mutlak. |
| User study susah rekrut | Turun ke n=12 tapi perkuat within-subjects power; tambah kualitatif interview. |
| Waktu benchmark panjang | Bagi workload ke overnight run; kurang device kalau perlu (2, bukan 3). |
| Reviewer bilang "ini engineering report" | User study + ANOVA + effect size + preregistration membedakan dari engineering report. |

---

## 7. Jalur A vs Jalur B — Perbandingan Berdampingan

| Aspek | Jalur A (Benchmarking) | Jalur B (Inferensi) |
|---|---|---|
| **Kontribusi** | Sistem + evaluasi empiris (trade-off terukur) | Algoritmik + ML (akurasi inferensi) |
| **Pertanyaan inti** | Seberapa cepat/ringan & seberapa usable tool ini? | Bisakah log dipakai menyimpulkan crash? |
| **Dataset** | Workload sintetis + device farm (30 rep/sel) | 100+ sesi crash/normal berlabel |
| **Baseline** | Android Studio, rawer886/Logcat, Eagly, ADB mentah | Keyword-match, rule-based, Isolation Forest, RF |
| **Metrik utama** | Throughput, latency, CPU/mem, SUS, task time | Precision, Recall, F1, FP/jam, detection latency |
| **Statistik** | Repeated-measures ANOVA + Tukey + η² | Wilcoxon + bootstrap CI + ablation |
| **User study** | Wajib (n=15-20) | Opsional (bisa tanpa) |
| **Risiko terbesar** | Kalah dari rival stack-identik / ADB mentah | Dataset labeling & generalisasi model |
| **Timeline** | 5-8 bulan | 6-9 bulan |
| **Target Q1** | *J. Systems & Software*, *IST*, *ESE*, *SQJ* | *IEEE TSE*, *ASE Journal*, *TOSEM* |
| **Prestise** | Q1 solid | Q1 top-tier (lebih prestisius kalau berhasil) |
| **Data reuse** | Workload bisa dipakai ulang untuk B | Dataset crash bisa dipakai ulang untuk A |

**Rekomendasi strategi:**
- **Deadline ketat / mau cepat Q1:** Jalur A. Tool sudah ada, harness tinggal dibuat, user study bisa jalan paralel dengan benchmark.
- **Ambisisi tinggi / suka ML:** Jalur B. Lebih prestisius, tapi dataset-nya berat.
- **Strategi dua tahap (ideal):** Kerjakan Jalur A dulu (5-8 bulan → Q1 pertama). Data workload & harness dari A bisa dipakai ulang sebagai fondasi dataset logcat untuk Jalur B (paper kedua, target top-tier).

---

## 8. Langkah Pertama (Minggu Ini)

1. **Tambah fitur yang hilang** dibanding rawer886/Logcat (filter `tag~:`, export, verifikasi virtual scroll).
2. **Buat benchmark harness** (timestamp per hop di Rust + JS).
3. **Install baseline** (Android Studio + rawer886/Logcat) dan catat versi/commit.

Tiga ini tidak butuh user study sama sekali, tapi tanpa ketiganya eksperimen tidak bisa jalan.
