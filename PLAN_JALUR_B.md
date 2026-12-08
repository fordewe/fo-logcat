# PLAN JALUR B — Real-Time Android Crash Inference dari Logcat Streams

**Target:** Paper Q1 (Scopus/Scimago) — kandidat: *Journal of Systems and Software*, *Information and Software Technology*, *Empirical Software Engineering*.
**Framing:** Bukan "viewer logcat" — melainkan **sistem inferensi crash real-time** yang berjalan di atas stream logcat fo-logcat, dengan evaluasi empiris kuantitatif.
**Judul kandidat:** *Real-Time Android Crash Root-Cause Inference from Logcat Streams: A Lightweight On-Device Detector for Developer Feedback*

---

## 1. RQ & Hipotesis (tulis dulu, sebelum kode)

| RQ | Pertanyaan | Bukti (metrik) |
|---|---|---|
| **RQ1** | Bisakah pola logcat dipakai mendeteksi crash secara real-time? | Precision, Recall, F1 vs baseline |
| **RQ2** | Feature apa yang paling berkontribusi? | Ablation study / feature importance |
| **RQ3** | Berapa latency deteksi vs manusia / Android Studio? | Detection latency (detik), CPU/mem overhead |

**Hipotesis:**
- H1: Model mengungguli keyword-baseline ≥15 poin F1 pada skenario Leave-One-App-Out.
- H2: Fitur semantic (tag/level) lebih berkontribusi daripada fitur temporal.

> Semua desain di bawah diturunkan dari RQ ini. Jangan tambah fitur UI tanpa menjawab RQ.

---

## 2. Roadmap 6 Bulan (B1 — Crash Anomaly)

| Bulan | Fokus | Output |
|---|---|---|
| **1** | Dataset pipeline | `start_logcat` log ke JSONL + skema fitur sliding window |
| **2** | Kumpulkan data | 100+ sesi (50 crash, 50 normal) + labeling dual-annotator |
| **3** | Model v1 + evaluator | Baseline + Isolation Forest / RF + metrik otomatis |
| **4** | Evaluasi penuh | Leave-One-App-Out, bootstrap CI, Wilcoxon test, ablation |
| **5** | Tulis paper | Draft v1 lengkap (metode + evaluasi + threats) |
| **6+** | Review cycle Q1 | Revisi + reproducibility package (Zenodo) |

> Anggaran waktu: Bulan 1-2 = 70% teknis, 30% protokol. Bulan 3-4 = 100% evaluasi. Jangan loncat.

---

## 3. Arsitektur Sistem (Yang Harus Dibangun)

```
adb logcat -v threadtime
      │
      ▼
parse_log_line()              ← SUDAH ADA (lib.rs:156)
      │
      ▼
JSONL logger (BARU)           ← Bulan 1, prioritas 1
  {time, pid, level, tag, message, raw, app, device, scenario, label}
      │
      ▼
Ring buffer sliding window    ← Bulan 1, prioritas 2
  window 10s, step 2s → vektor fitur causal
      │
      ▼
Inference engine (BARU)        ← Bulan 3, kontribusi utama
  alert + root-cause tag penyebab
      │
      ▼
Evaluator (Python) (BARU)      ← Bulan 3-4
  precision/recall/F1, latency, false-positive/jam
```

**Tiga komponen baru ini adalah paper-nya.** Viewer yang ada sekarang hanya fondasi.

---

## 4. Pekerjaan Rinci

### 4.1 Bulan 1 — Dataset Pipeline (Fondasi, jangan ditawar)

**Task 1.1 — JSONL logger di Rust**
- File: `src-tauri/src/lib.rs`, di dalam thread `start_logcat` (baris 122).
- Setiap `LogEntry` yang di-parse juga ditulis ke file JSONL (path: `data/raw/{app}_{scenario}_{timestamp}.jsonl`).
- Metadata per file: `app_package`, `app_version`, `device_model`, `android_version`, `scenario_id`, `label` (diisi manual setelah sesi).
- Tambahkan Tauri command `start_recording` / `stop_recording` atau flag di `start_logcat`, supaya UI bisa start/stop recording per sesi.
- Terima: 1 sesi logcat = 1 file JSONL utuh, tanpa truncate (sekarang UI hanya simpan 2000 baris di memori).

**Task 1.2 — Skema fitur sliding window**
- Hapus asumsi "fitting": fitur untuk window W (detik) harus causal — hanya pakai log < timestamp label.
- Definisikan 3 grup fitur (ini bahan RQ2):
  - **Temporal:** log rate/detik, burst E/F, jeda antar error, window count level.
  - **Semantic:** TF-IDF tag, frekuensi level, presence `AndroidRuntime` / `FATAL EXCEPTION` / `Force finishing`.
  - **Contextual:** PID churn, jumlah tag unik, rasio error/total.
- Output: `data/features/{sesi_id}.parquet` (atau CSV dulu, Parquet belakangan).
- Terima: 1 window = 1 baris fitur, label = label sesi (atau label per-window kalau ada annotation per-window).

**Task 1.3 — Script repro crash**
- Pilih 8-12 app open-source di F-Droid (pin versi).
- Untuk tiap app, tulis skenario normal dan skenario crash-inducing (input/spesifik).
- Simpan sebagai `scenarios/{app}_{scenario}.md`.
- Terima: daftar app + skenario yang bisa diulang orang lain.

### 4.2 Bulan 2 — Kumpulkan & Label Data

**Task 2.1 — Koleksi sesi**
- Minimal 100 sesi: 50 crash (ANR + FATAL + force-close), 50 normal.
- Distribusi: ≥2 skenario per app, ≥2 device/emulator kalau bisa.
- Setiap sesi: 30-60 detik logcat + metadata lengkap.
- Terima: `data/raw/` terisi, `data/metadata.csv` lengkap.

**Task 2.2 — Labeling dual-annotator**
- 2 annotator independen beri label per sesi: `crash` / `anr` / `normal`.
- Hitung **Cohen's kappa ≥ 0.80**. Selesaikan beda lewat diskusi. Simpan guideline-nya (`data/labeling_guideline.md`).
- Terima: kappa terlaporkan, guideline tertulis, label final di metadata.

**Task 2.3 — Dataset split protocol**
- Split stratifikasi (jangan random buta).
- Siapkan 2 skema: **5-fold CV** dan **Leave-One-App-Out** (train di app A-J, test di app belum pernah dilihat).
- Terima: `data/splits/` berisi daftar sesi per fold.

### 4.3 Bulan 3 — Model & Evaluator

**Task 3.1 — Baseline wajib**
- **Baseline 0:** keyword match (`FATAL EXCEPTION`, `Force finishing`, `AndroidRuntime.*E`).
- **Baseline 1:** rule-based threshold (error rate > T dalam window).
- **Model A:** Isolation Forest (unsupervised, tanpa label banyak).
- **Model B:** Logistic Regression / Random Forest (supervised, pembanding utama).
- Semua model di Python (`sklearn`), baca dari `data/features/`.

**Task 3.2 — Evaluator**
- Python script: `eval/evaluate.py` — input prediksi + ground truth, output: Precision, Recall, F1, FP/hour, detection latency.
- Detection latency = waktu dari log pertama sinyal (pertama E/F dalam window crash) sampai alert.
- Juga ukur overhead sistem lewat `resource_usage` yang sudah ada (CPU/mem app Tauri).
- Terima: 1 command menghasilkan tabel metrik lengkap (siap masuk paper).

**Task 3.3 — Inference engine di Rust**
- Port model terpilih ke Rust (atau panggil via ONNX/FFI) supaya jalan real-time di app.
- Alert muncul di UI + tampilkan tag penyebab top-3 (explainability sederhana).
- Terima: app Tauri bisa tampilkan alert crash saat streaming.

### 4.4 Bulan 4 — Evaluasi Penuh

**Task 4.1 — Jalankan semua eksperimen**
- 5-fold CV + Leave-One-App-Out untuk semua baseline/model.
- Bootstrap 95% CI untuk semua metrik (1000 resample).
- Paired Wilcoxon signed-rank vs baseline + Cliff's delta (effect size).
- Terima: tabel utama paper siap isi.

**Task 4.2 — Ablation (jawab RQ2)**
- Hapus satu grup fitur (temporal/semantic/contextual) satu per satu, ukur drop F1.
- Hitung SHAP / permutation importance untuk Model B.
- Terima: grafik ablation, jawab H2.

**Task 4.3 — Analisis error**
- Kategorikan false positive dan false negative (jenis apa yang salah deteksi).
- Terima: tabel error analysis untuk paper.

### 4.5 Bulan 5-6 — Paper & Reproducibility

**Task 5.1 — Struktur paper**
1. Intro (masalah + kontribusi)
2. Related Work (logcat tools, crash prediction, log anomaly detection)
3. Methodology (DSRM: RQ, dataset protocol, fitur, model, evaluasi)
4. Evaluation (hasil RQ1-3, ablation, error analysis)
5. Threats to Validity (construct/internal/external/conclusion)
6. Conclusion + Future Work

**Task 5.2 — Reproducibility package**
- Kode + dataset (atau generator) + script evaluasi + environment (Dockerfile / `Cargo.lock` + `package-lock.json`).
- Arsip di Zenodo, DOI disit di paper.
- Terima: link Zenodo aktif.

---

## 5. Kriteria Selesai (Definition of Done) per Bulan

| Bulan | DoD |
|---|---|
| 1 | JSONL logger jalan, 1 sesi = 1 file utuh. Skema fitur tertulis. Daftar app+skenario final. |
| 2 | 100+ sesi di `data/raw/`, kappa ≥0.80, split protocol tertulis. |
| 3 | 4 baseline/model jalan, evaluator 1 command, inference engine tampil di UI. |
| 4 | Tabel metrik lengkap dengan CI + uji statistik + ablation. |
| 5 | Draft paper v1 lengkap semua bab. |
| 6 | Zenodo DOI + submit ke jurnal Q1. |

---

## 6. Risiko & Mitigasi

| Risiko | Mitigasi |
|---|---|
| Dataset kecil / crash tidak reproducible | Pilih app yang crash-nya konsisten di versi pin; tambah skenario, jangan tambah app baru. |
| Model tidak beat baseline | Laporkan jujur + fokus ke latency/explainability sebagai kontribusi. Paper null-result juga bisa Q1 kalau metodologinya kuat. |
| Reviewer tuduh data leakage | Fitur causal + Leave-One-App-Out + dokumentasi split. |
| Waktu molor | Bulan 1-2 jangan ditambah fitur. Kalau 100 sesi susah, turun ke 60 sesi tapi perkuat CI. |

---

## 7. Langkah Pertama (Minggu Ini)

1. **Tambah JSONL logger** di `start_logcat` (Task 1.1).
2. **Tulis skema fitur** sebagai dokumen (Task 1.2) — sebelum coding.
3. **Kunci daftar app + skenario** (Task 1.3).

Tiga ini tidak butuh model ML sama sekali, tapi tanpa ketiganya Bulan 2-4 tidak bisa jalan.
