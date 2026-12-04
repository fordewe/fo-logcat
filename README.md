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

The app discovers connected devices automatically. Select a package to filter its process IDs; use the logcat filter field for plain text or expressions such as `tag:OkHttp level:error`. Log entries are buffered in memory (up to 2,000 lines).
