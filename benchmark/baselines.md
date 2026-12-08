# Baselines — Jalur A Benchmarking

Pin versi semua tool pembanding di mesin eksperimen (Windows). Update setelah install.

| Tool | Peran | Tech | Versi/Commit pin | Cara install (Windows) | Catatan |
|---|---|---|---|---|---|
| **Android Studio Logcat** | Baseline industri utama | JVM/IDE | Android Studio 2024.x + SDK | `winget install Google.AndroidStudio` atau download dari developer.android.com | Buka Logcat via View > Tool Windows > Logcat. Catat versi build (`Help > About`). |
| **rawer886/Logcat** | Baseline terdekat / rival utama | Tauri 2 + Rust + React | Latest main (tanpa release; pin commit `HEAD` saat eksperimen) | `git clone https://github.com/rawer886/Logcat` → `npm install` → `npm run tauri build` | Tidak ada release resmi — build dari source, catat commit hash. |
| **Eagly** | Pembanding platform besar | Flutter + Rust | Release `1.x` (download .exe) | Download `eagly-windows-setup.exe` dari [releases](https://github.com/ShreyashKore/eagly/releases) | Universal (Android+iOS), fitur luas. |
| **RustyCat** | Referensi CLI ringan | Rust | `0.2.0` (commit `c56691b`) | `cargo install rustycat-android` atau download binary dari [releases](https://github.com/cesarferreira/rustycat/releases/tag/0.2.0) | CLI colored viewer, segmen beda. |
| **ADB mentah** | Referensi throughput murni | — | Platform-tools `1.0.41` | `winget install Google.PlatformTools` atau download dari developer.android.com | `adb logcat -v threadtime` sebagai titik atas throughput. |

## Instruksi pin (Task 2.1)

1. Install semua tool di atas di mesin eksperimen (Windows).
2. Catat versi/commit di kolom "Versi/Commit pin" tabel ini.
3. Simpan screenshot awal tiap tool (1 screenshot per tool) untuk dokumentasi.
4. Catat hardware mesin eksperimen (CPU, RAM, device Android yang dipakai).

## Mesin eksperimen

| Komponen | Nilai |
|---|---|
| OS | Windows 11 (verifikasi saat install) |
| CPU | (isi) |
| RAM | (isi) |
| Device Android | (isi — serial, model, Android version) |
| ADB | 1.0.41 |

## Status

- [ ] Android Studio terinstall + versi dicatat
- [ ] rawer886/Logcat di-build + commit dicatat
- [ ] Eagly terinstall + versi dicatat
- [ ] RustyCat terinstall + versi dicatat
- [ ] ADB terverifikasi + versi dicatat
- [ ] Hardware + device dicatat
- [ ] Screenshot awal semua tool
