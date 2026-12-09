# fo-logcat

Desktop Logcat viewer using Tauri 2, React, and Android Debug Bridge.

## Requirements

- Node.js and npm
- Rust toolchain and Tauri desktop prerequisites
- Android SDK Platform-Tools (`adb`) on `PATH`
- Android device or emulator with USB debugging enabled and authorized

Jika ADB tidak terdeteksi dari `PATH`, buka ⚙ **Settings** di aplikasi, pilih executable `adb` (`adb.exe` di Windows), lalu pilih file tersebut. Path disimpan lokal untuk aplikasi; gunakan **Reset to PATH** untuk kembali ke pencarian `PATH`.

## Run

```sh
npm install
npm run tauri:dev:clean
```

Gunakan `npm run tauri:dev:clean` untuk development atau `npm run tauri:build:clean` untuk membuat bundle lalu menghapus `src-tauri/target`. Cleanup berjalan setelah command selesai, termasuk ketika gagal; build berikutnya mengompilasi ulang Rust dan bisa lebih lambat. Jika ingin menyimpan cache agar rebuild cepat, jalankan `npm run tauri dev` atau `npm run tauri build` seperti biasa.

## Debug logs

`tauri-plugin-log` menulis log level Debug ke stdout, console WebView (lewat `attachConsole`), dan file `fo-logcat.log` di direktori log aplikasi. Lokasi macOS: `~/Library/Logs/com.fo.logcat/fo-logcat.log`; Windows/Linux mengikuti direktori log Tauri untuk identifier `com.fo.logcat`. File dibatasi 5 MB dan menyimpan satu rotasi lama. Logcat tidak dicatat per baris—hanya siklus start/stop dan perubahan konfigurasi—supaya tidak mengganggu pengukuran benchmark.


## Benchmark (Jalur A)

Proyek ini menyiapkan jalur riset Q1: benchmarking empiris + user study. Dokumentasi:
- `PLAN_JALUR_A.md` — plan lengkap (RQ, roadmap, metodologi).
- `PLAN_JALUR_B.md` — alternatif (inferensi crash + ML).
- `benchmark/baselines.md` — daftar baseline + cara install + pin versi.
The app discovers connected devices automatically. Select a package to filter its process IDs; use the logcat filter field for plain text or expressions such as `tag:OkHttp level:error`. Log entries are buffered in memory (up to 2,000 lines).
