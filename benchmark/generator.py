#!/usr/bin/env python3
"""Workload generator untuk benchmark fo-logcat (Jalur A, Task 1.3).

Menghasilkan tiga workload terkontrol di device Android dan mengukur log yang
diterima lewat `adb -s SERIAL logcat -v threadtime`:

- idle       : aplikasi diam, trickle log ~10 baris/detik.
- app-launch : aplikasi dibuka berulang, ~400 baris/detik (300-500).
- stress     : burst log paralel, target >2000 baris/detik.

Setiap run menulis CSV ke `data/benchmark/` dengan kolom:
`elapsed_s,lines_received,lines_per_sec,batch_count,avg_batch_ms`.

Contoh:
    python benchmark/generator.py --help
    python benchmark/generator.py --workload idle --duration 60 --serial emulator-5554
    python benchmark/generator.py --workload app-launch --package com.android.settings
    python benchmark/generator.py --workload stress --duration 60 --workers 8

Hanya memakai stdlib (subprocess, csv, threading, ...), tanpa dependency berat.
"""

from __future__ import annotations

import argparse
import csv
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = PROJECT_ROOT / "data" / "benchmark"

CSV_HEADER = ["elapsed_s", "lines_received", "lines_per_sec", "batch_count", "avg_batch_ms"]
READ_CHUNK_BYTES = 65536
TAG_PATTERN = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,22}$")

NO_DEVICE_HELP = (
    "Tidak ada device Android yang terdeteksi.\n"
    "  1. Sambungkan device via USB dan aktifkan USB debugging.\n"
    "  2. Jalankan `adb devices`; status harus `device` (bukan `unauthorized`/`offline`).\n"
    "  3. Untuk emulator: jalankan emulator terlebih dahulu, lalu ulangi perintah ini."
)


class BenchmarkError(RuntimeError):
    """Kesalahan yang bisa dijelaskan ke pengguna (device, adb, atau argumen)."""


@dataclass(frozen=True)
class WorkloadSpec:
    """Definisi satu workload terkontrol."""

    label: str
    target_rate: float
    workers: int
    tag: str
    description: str
    launches_app: bool = False


WORKLOADS: dict[str, WorkloadSpec] = {
    "idle": WorkloadSpec(
        label="idle",
        target_rate=10.0,
        workers=1,
        tag="BENCH_IDLE",
        description="Aplikasi diam; trickle log terkontrol ~10 baris/detik.",
    ),
    "app-launch": WorkloadSpec(
        label="app_launch",
        target_rate=400.0,
        workers=4,
        tag="BENCH_APP",
        description="Cold start aplikasi berulang + log chatter ~400 baris/detik.",
        launches_app=True,
    ),
    "stress": WorkloadSpec(
        label="stress",
        target_rate=2500.0,
        workers=8,
        tag="BENCH_STRESS",
        description="Burst log paralel >2000 baris/detik.",
    ),
}

WORKLOAD_ALIASES = {"app_launch": "app-launch"}


# ---------------------------------------------------------------------------
# Helper umum
# ---------------------------------------------------------------------------


def positive_float(raw: str) -> float:
    """Argparse type: float > 0."""
    try:
        value = float(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"bukan angka: {raw!r}") from exc
    if not math.isfinite(value) or value <= 0:
        raise argparse.ArgumentTypeError("harus angka finite > 0")
    return value


def positive_int(raw: str) -> int:
    """Argparse type: integer >= 1."""
    try:
        value = int(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"bukan integer: {raw!r}") from exc
    if value < 1:
        raise argparse.ArgumentTypeError("harus >= 1")
    return value


def sanitize_component(value: str) -> str:
    """Bersihkan bagian nama file agar aman di semua filesystem."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", value.strip())
    return cleaned or "run"


def resolve_workload(raw: str) -> WorkloadSpec:
    """Petakan nama workload (termasuk alias `app_launch`) ke spesifikasinya."""
    key = WORKLOAD_ALIASES.get(raw, raw)
    try:
        return WORKLOADS[key]
    except KeyError as exc:
        raise BenchmarkError(f"Workload tidak dikenal: {raw!r}") from exc


# ---------------------------------------------------------------------------
# adb & device
# ---------------------------------------------------------------------------


def resolve_adb(adb_cmd: str) -> str:
    """Kembalikan path executable adb atau angkat BenchmarkError yang jelas."""
    looks_like_path = Path(adb_cmd).is_absolute() or any(sep in adb_cmd for sep in ("/", "\\"))
    if looks_like_path:
        path = Path(adb_cmd)
        if not path.is_file():
            raise BenchmarkError(
                f"adb tidak ditemukan di '{adb_cmd}'. Install Android platform-tools "
                "atau berikan path yang benar lewat --adb."
            )
        if not os.access(path, os.X_OK):
            raise BenchmarkError(f"File '{adb_cmd}' tidak executable. Periksa permission-nya.")
        return str(path)
    found = shutil.which(adb_cmd)
    if not found:
        raise BenchmarkError(
            "adb tidak ditemukan di PATH. Install Android platform-tools "
            "(developer.android.com/studio/releases/platform-tools), tambahkan ke PATH, "
            "lalu pastikan `adb version` berjalan."
        )
    return found


def run_adb(
    adb: str,
    args: list[str],
    *,
    serial: str | None = None,
    timeout: float = 20.0,
) -> subprocess.CompletedProcess[str]:
    """Jalankan perintah adb dan tangkap outputnya."""
    cmd = [adb] + (["-s", serial] if serial else []) + args
    try:
        return subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except OSError as exc:
        raise BenchmarkError(f"adb tidak bisa dijalankan ({adb}): {exc}") from exc
    except subprocess.TimeoutExpired as exc:
        raise BenchmarkError(f"Perintah adb timeout setelah {timeout:.0f}s: {' '.join(cmd)}") from exc


def list_devices(adb: str) -> list[tuple[str, str]]:
    """Kembalikan daftar (serial, state) dari `adb devices`."""
    proc = run_adb(adb, ["devices"])
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip() or "tanpa pesan"
        raise BenchmarkError(f"`adb devices` gagal (exit {proc.returncode}): {detail}")
    devices: list[tuple[str, str]] = []
    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line or line.startswith("List of devices") or line.startswith("*"):
            continue
        parts = line.split(None, 1)
        if len(parts) < 2:
            continue
        devices.append((parts[0], parts[1].strip()))
    return devices


def resolve_serial(adb: str, requested: str | None) -> str:
    """Pilih serial device yang siap dipakai, dengan pesan error yang actionable."""
    devices = list_devices(adb)
    if not devices:
        raise BenchmarkError(NO_DEVICE_HELP)

    if requested:
        for serial, state in devices:
            if serial != requested:
                continue
            if state != "device":
                raise BenchmarkError(
                    f"Device '{requested}' berstatus '{state}', bukan 'device'. "
                    "Izinkan USB debugging di device (terima prompt RSA) atau tunggu "
                    "hingga statusnya `device` di `adb devices`."
                )
            return serial
        available = ", ".join(f"{serial} ({state})" for serial, state in devices)
        raise BenchmarkError(
            f"Device '{requested}' tidak ditemukan. Device terdeteksi: {available}."
        )

    ready = [serial for serial, state in devices if state == "device"]
    if len(ready) == 1:
        return ready[0]
    if not ready:
        states = ", ".join(f"{serial} ({state})" for serial, state in devices)
        raise BenchmarkError(
            "Tidak ada device berstatus 'device' (siap dipakai). "
            f"Status saat ini: {states}."
        )
    serials = ", ".join(ready)
    raise BenchmarkError(
        f"Lebih dari satu device siap ({serials}). Pilih satu dengan --serial."
    )


def check_log_tool(adb: str, serial: str) -> None:
    """Pastikan perintah shell `log` tersedia di device (dipakai injector)."""
    proc = run_adb(adb, ["shell", "log", "-t", "BENCH_PREFLIGHT", "preflight"], serial=serial)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip() or "tanpa pesan"
        raise BenchmarkError(
            "Perintah `log` tidak tersedia di device "
            f"(exit {proc.returncode}): {detail}. "
            "Generator membutuhkan device Android standar/emulator dengan toybox `log`."
        )


# ---------------------------------------------------------------------------
# Driver workload
# ---------------------------------------------------------------------------


def build_injector_script(tag: str, worker: int, count: int, sleep_s: float) -> str:
    """Bangun script shell device yang memancarkan `count` baris log.

    `sleep_s` < 5 ms berarti loop ketat tanpa pacing; laju dibatasi oleh biaya
    spawn perintah `log` di device.
    """
    message = f"bench {tag.lower()}-{worker} line $i"
    script = (
        "i=0; "
        f"while [ $i -lt {count} ]; do "
        f'log -t {tag} "{message}"; '
        "i=$((i+1)); "
    )
    if sleep_s >= 0.005:
        script += f"sleep {sleep_s:.3f}; "
    script += "done"
    return script


def start_injectors(
    adb: str,
    serial: str,
    tag: str,
    rate: float,
    workers: int,
    duration: float,
) -> list[subprocess.Popen[bytes]]:
    """Jalankan `workers` shell loop di device yang memancarkan log terkontrol."""
    total_lines = max(1, round(rate * duration))
    per_worker = max(1, math.ceil(total_lines / workers))
    sleep_s = workers / rate
    pace = f"{sleep_s * 1000:.2f} ms/baris" if sleep_s >= 0.005 else "tanpa sleep (loop ketat)"
    print(f"[injector] {workers} worker x {per_worker} baris, pace {pace}, tag {tag}")
    procs: list[subprocess.Popen[bytes]] = []
    try:
        for worker in range(workers):
            script = build_injector_script(tag, worker, per_worker, sleep_s)
            procs.append(
                subprocess.Popen(
                    [adb, "-s", serial, "shell", script],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            )
    except OSError as exc:
        stop_processes(procs)
        raise BenchmarkError(f"Gagal menjalankan injector log: {exc}") from exc
    return procs


def start_app_launcher(
    adb: str,
    serial: str,
    package: str,
    interval: float,
    stop_event: threading.Event,
    warn,
) -> threading.Thread:
    """Thread yang force-stop lalu cold-start `package` tiap `interval` detik."""

    def loop() -> None:
        warned: set[tuple[str, str]] = set()
        while not stop_event.is_set():
            steps = (
                ("force-stop", ["am", "force-stop", package]),
                ("launch", ["monkey", "-p", package, "-c", "android.intent.category.LAUNCHER", "1"]),
            )
            for stage, command in steps:
                if stop_event.is_set():
                    break
                try:
                    proc = subprocess.run(
                        [adb, "-s", serial, "shell", *command],
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        timeout=15,
                    )
                except (OSError, subprocess.TimeoutExpired) as exc:
                    key = (stage, str(exc))
                    if key not in warned:
                        warned.add(key)
                        warn(f"app launch ({stage}) gagal: {exc}")
                    continue
                output = f"{proc.stdout}\n{proc.stderr}"
                no_activity = stage == "launch" and "No activities found" in output
                if proc.returncode != 0 or no_activity:
                    lines = output.strip().splitlines()
                    detail = lines[-1] if lines else "tanpa pesan"
                    key = (stage, detail)
                    if key not in warned:
                        warned.add(key)
                        warn(
                            f"app launch ({stage}) exit {proc.returncode}: {detail}. "
                            "Periksa --package."
                        )
            stop_event.wait(interval)

    thread = threading.Thread(target=loop, name="app-launcher", daemon=True)
    thread.start()
    return thread


@dataclass
class WorkloadRuntime:
    """Proses/thread yang harus dihentikan setelah pengukuran."""

    procs: list[subprocess.Popen[bytes]] = field(default_factory=list)
    stop_event: threading.Event = field(default_factory=threading.Event)
    launcher: threading.Thread | None = None


def stop_processes(procs: list[subprocess.Popen[bytes]]) -> None:
    """Terminate (lalu kill bila perlu) kumpulan proses adb."""
    for proc in procs:
        if proc.poll() is None:
            try:
                proc.terminate()
            except OSError:
                pass
    for proc in procs:
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
            except OSError:
                pass


def kill_injectors(adb: str, serial: str, tag: str) -> None:
    """Hentikan sisa loop injector di device agar run berikutnya bersih."""
    command = f"pkill -f 'bench {tag.lower()}-'"
    try:
        run_adb(adb, ["shell", command], serial=serial, timeout=10)
    except BenchmarkError:
        pass


# ---------------------------------------------------------------------------
# Pembacaan logcat & sampling
# ---------------------------------------------------------------------------


def spawn_logcat(adb: str, serial: str) -> subprocess.Popen[bytes]:
    """Mulai `adb -s SERIAL logcat -v threadtime` tanpa buffering."""
    cmd = [adb, "-s", serial, "logcat", "-v", "threadtime"]
    try:
        return subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
        )
    except OSError as exc:
        raise BenchmarkError(f"Gagal menjalankan logcat: {exc}") from exc


def start_stream_reader(
    proc: subprocess.Popen[bytes],
    state: dict,
    lock: threading.Lock,
    stderr_lines: list[str],
) -> tuple[threading.Thread, threading.Thread]:
    """Baca stdout logcat di thread terpisah, catat baris dan batch.

    Satu batch = satu chunk `os.read()` yang berisi minimal satu baris utuh.
    `gap_ms` menjumlahkan jarak waktu antar-batch, termasuk jarak batch pertama
    dari awal pengukuran.
    """

    def drain_stderr() -> None:
        stream = proc.stderr
        if stream is None:
            return
        for raw in stream:
            text = raw.decode("utf-8", "replace").strip()
            if not text:
                continue
            with lock:
                if len(stderr_lines) < 12:
                    stderr_lines.append(text)

    def read_stdout() -> None:
        stream = proc.stdout
        if stream is None:
            with lock:
                state["eof"] = True
            return
        fd = stream.fileno()
        try:
            while True:
                try:
                    chunk = os.read(fd, READ_CHUNK_BYTES)
                except OSError:
                    break
                if not chunk:
                    break
                received_at = time.monotonic()
                complete_lines = chunk.count(b"\n")
                with lock:
                    if complete_lines:
                        state["lines"] += complete_lines
                        state["batches"] += 1
                        state["gap_ms"] += (received_at - state["last_batch_t"]) * 1000.0
                        state["last_batch_t"] = received_at
        finally:
            with lock:
                state["eof"] = True

    stdout_thread = threading.Thread(target=read_stdout, name="logcat-stdout", daemon=True)
    stderr_thread = threading.Thread(target=drain_stderr, name="logcat-stderr", daemon=True)
    stdout_thread.start()
    stderr_thread.start()
    return stdout_thread, stderr_thread


def snapshot(state: dict, lock: threading.Lock) -> tuple[int, int, float, bool]:
    """Ambil snapshot konsisten (lines, batches, gap_ms, eof)."""
    with lock:
        return state["lines"], state["batches"], state["gap_ms"], state["eof"]


def collect_samples(
    *,
    state: dict,
    lock: threading.Lock,
    duration: float,
    sample_interval: float,
    t0: float,
    on_sample,
) -> tuple[float, tuple[int, int, float]]:
    """Sampel metrik tiap `sample_interval` sampai `duration`.

    Kembalikan (puncak lines/detik, snapshot kumulatif (lines, batches, gap_ms)
    pada sampel terakhir) agar ringkasan konsisten dengan isi CSV.
    """
    deadline = t0 + duration
    prev_lines, prev_batches, prev_gap, _ = snapshot(state, lock)
    prev_t = t0
    peak = 0.0
    index = 0

    while True:
        index += 1
        boundary = min(t0 + index * sample_interval, deadline)
        remaining = boundary - time.monotonic()
        if remaining > 0:
            time.sleep(remaining)

        now = time.monotonic()
        lines, batches, gap_ms, eof = snapshot(state, lock)
        window = now - prev_t
        rate = (lines - prev_lines) / window if window > 0 else 0.0
        peak = max(peak, rate)

        window_batches = batches - prev_batches
        avg_batch_ms = (gap_ms - prev_gap) / window_batches if window_batches else 0.0

        on_sample(now - t0, lines, rate, batches, avg_batch_ms)
        prev_lines, prev_batches, prev_gap, prev_t = lines, batches, gap_ms, now

        if boundary >= deadline or eof or now >= deadline:
            break

    return peak, (prev_lines, prev_batches, prev_gap)


# ---------------------------------------------------------------------------
# Orkestrasi satu run
# ---------------------------------------------------------------------------


def unique_csv_path(out_dir: Path, tool: str, workload: str, repetition: int) -> Path:
    """Buat path CSV unik `{tool}_{workload}_{rep}_{timestamp}.csv`."""
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    base = f"{sanitize_component(tool)}_{sanitize_component(workload)}_{repetition}_{stamp}"
    path = out_dir / f"{base}.csv"
    suffix = 1
    while path.exists():
        path = out_dir / f"{base}-{suffix}.csv"
        suffix += 1
    return path


def run_workload(args: argparse.Namespace) -> int:
    """Jalankan satu workload: siapkan device, ukur, tulis CSV, cetak ringkasan."""
    spec = resolve_workload(args.workload)
    adb = resolve_adb(args.adb)
    serial = resolve_serial(adb, args.serial)

    rate = args.rate if args.rate is not None else spec.target_rate
    workers = args.workers if args.workers is not None else spec.workers
    tag = args.tag or spec.tag
    if not TAG_PATTERN.fullmatch(tag):
        raise BenchmarkError(
            f"--tag tidak valid: {tag!r}. Gunakan huruf/angka/underscore, "
            "diawali huruf, maksimal 23 karakter."
        )

    check_log_tool(adb, serial)

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = unique_csv_path(out_dir, args.tool, spec.label, args.repetition)

    print(f"[run] tool={args.tool} workload={spec.label} repetition={args.repetition}")
    print(f"[device] {serial} via {adb}")
    print(f"[workload] {spec.description}")
    print(f"[workload] target={rate:.0f} baris/detik workers={workers} durasi={args.duration:.1f}s")
    if spec.launches_app:
        print(f"[workload] package={args.package} launch setiap {args.launch_interval:.1f}s")
    print(f"[output] {csv_path}")

    # Buffer lama dibersihkan agar run tidak menghitung log sebelumnya.
    clear = run_adb(adb, ["logcat", "-c"], serial=serial)
    if clear.returncode != 0:
        detail = (clear.stderr or clear.stdout).strip() or "tanpa pesan"
        print(f"[warn] `logcat -c` gagal: {detail}; lanjut tanpa clear buffer", file=sys.stderr)

    logcat = spawn_logcat(adb, serial)
    lock = threading.Lock()
    state: dict = {
        "lines": 0,
        "batches": 0,
        "gap_ms": 0.0,
        "last_batch_t": 0.0,
        "eof": False,
    }
    stderr_lines: list[str] = []

    t0 = time.monotonic()
    # Jarak batch pertama dihitung dari awal pengukuran.
    state["last_batch_t"] = t0
    stdout_thread, stderr_thread = start_stream_reader(logcat, state, lock, stderr_lines)

    runtime = WorkloadRuntime()
    stats: dict = {"peak": 0.0, "last": (0.0, 0, 0.0, 0, 0.0), "final": None}
    interrupted = False
    failure = ""

    runtime.stop_event = threading.Event()
    try:
        if spec.launches_app:
            runtime.launcher = start_app_launcher(
                adb,
                serial,
                args.package,
                args.launch_interval,
                runtime.stop_event,
                lambda message: print(f"[warn] {message}", file=sys.stderr),
            )
        runtime.procs = start_injectors(adb, serial, tag, rate, workers, args.duration)

        with open(csv_path, "w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle)
            writer.writerow(CSV_HEADER)
            handle.flush()

            def on_sample(
                elapsed: float,
                lines: int,
                line_rate: float,
                batches: int,
                avg_batch_ms: float,
            ) -> None:
                writer.writerow(
                    [
                        f"{elapsed:.2f}",
                        lines,
                        f"{line_rate:.1f}",
                        batches,
                        f"{avg_batch_ms:.2f}",
                    ]
                )
                handle.flush()
                stats["last"] = (elapsed, lines, line_rate, batches, avg_batch_ms)
                stats["peak"] = max(stats["peak"], line_rate)

            stats["peak"], stats["final"] = collect_samples(
                state=state,
                lock=lock,
                duration=args.duration,
                sample_interval=args.sample_interval,
                t0=t0,
                on_sample=on_sample,
            )
    except KeyboardInterrupt:
        interrupted = True
    except BenchmarkError as exc:
        failure = str(exc)
    finally:
        runtime.stop_event.set()
        stop_processes(runtime.procs)
        kill_injectors(adb, serial, tag)
        if runtime.launcher is not None:
            runtime.launcher.join(timeout=2 if interrupted else 16)
        if spec.launches_app:
            # Best effort: jangan tinggalkan aplikasi uji berjalan.
            run_adb(adb, ["shell", "am", "force-stop", args.package], serial=serial, timeout=10)
        stop_processes([logcat])
        stdout_thread.join(timeout=3)
        stderr_thread.join(timeout=3)

    elapsed, lines, _last_rate, batches, _last_batch_ms = stats["last"]
    if stats["final"] is None:
        final_lines, final_batches, gap_ms = snapshot(state, lock)[:3]
        lines = max(lines, final_lines)
        batches = max(batches, final_batches)
    else:
        lines, batches, gap_ms = stats["final"]
    eof = snapshot(state, lock)[3]
    average = lines / elapsed if elapsed > 0 and lines else 0.0
    overall_batch_ms = gap_ms / batches if batches else 0.0

    print(
        f"[result] {lines} baris dalam {elapsed:.2f}s "
        f"({average:.1f} baris/detik rata-rata, puncak {stats['peak']:.1f}/detik)"
    )
    print(f"[result] {batches} batch, avg batch {overall_batch_ms:.2f} ms")
    print(f"[csv] {csv_path}")

    if stderr_lines:
        print(f"[logcat stderr] {stderr_lines[-1]}", file=sys.stderr)

    if failure:
        print(f"ERROR: {failure}", file=sys.stderr)
        return 1
    if interrupted:
        print("Run dibatalkan; CSV berisi sampel yang sempat tercatat.", file=sys.stderr)
        return 130

    if eof and elapsed < args.duration - 0.5:
        print(
            f"[warn] Stream logcat berakhir lebih awal ({elapsed:.2f}s dari "
            f"{args.duration:.1f}s). Periksa koneksi device.",
            file=sys.stderr,
        )
        if lines == 0:
            return 1

    if elapsed >= 2.0 and average < rate * 0.7:
        print(
            f"[warn] Throughput {average:.1f}/detik di bawah target {rate:.0f}/detik. "
            "Untuk stress, coba naikkan --workers; untuk app-launch, pastikan package ada.",
            file=sys.stderr,
        )

    return 0


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    """Susun parser CLI beserta help yang menjelaskan tiap workload."""
    parser = argparse.ArgumentParser(
        prog="generator.py",
        description="Workload generator + pengukur throughput logcat untuk benchmark fo-logcat.",
        epilog=(
            "Workload:\n"
            "  idle       ~10 baris/detik, aplikasi diam\n"
            "  app-launch ~300-500 baris/detik, cold start aplikasi berulang\n"
            "  stress     >2000 baris/detik, burst log paralel\n\n"
            "Contoh:\n"
            "  python benchmark/generator.py --workload idle --duration 60 --serial emulator-5554\n"
            "  python benchmark/generator.py --workload app-launch --package com.android.settings\n"
            "  python benchmark/generator.py --workload stress --duration 60 --workers 8\n"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--workload",
        required=True,
        choices=sorted(WORKLOADS) + ["app_launch"],
        help="Jenis workload yang dijalankan.",
    )
    parser.add_argument(
        "--duration",
        type=positive_float,
        default=60.0,
        help="Lama pengukuran dalam detik (default: 60).",
    )
    parser.add_argument("--serial", help="Serial device; default otomatis bila hanya satu device.")
    parser.add_argument(
        "--adb",
        default="adb",
        help="Path/command adb (default: `adb` dari PATH).",
    )
    parser.add_argument(
        "--tool",
        default="fo-logcat",
        help="Nama tool untuk nama file CSV (default: fo-logcat).",
    )
    parser.add_argument(
        "--repetition",
        type=positive_int,
        default=1,
        help="Nomor repetisi untuk nama file CSV (default: 1).",
    )
    parser.add_argument(
        "--out-dir",
        default=str(DEFAULT_OUT_DIR),
        help=f"Direktori output CSV (default: {DEFAULT_OUT_DIR}).",
    )
    parser.add_argument(
        "--sample-interval",
        type=positive_float,
        default=1.0,
        help="Interval sampel CSV dalam detik (default: 1.0).",
    )
    parser.add_argument(
        "--rate",
        type=positive_float,
        default=None,
        help="Override target baris/detik (default: sesuai workload).",
    )
    parser.add_argument(
        "--workers",
        type=positive_int,
        default=None,
        help="Jumlah injector paralel (default: idle=1, app-launch=4, stress=8).",
    )
    parser.add_argument(
        "--tag",
        default=None,
        help="Log tag untuk baris sintetis (default: sesuai workload).",
    )
    parser.add_argument(
        "--package",
        default="com.android.settings",
        help="Package yang di-cold-start pada app-launch (default: com.android.settings).",
    )
    parser.add_argument(
        "--launch-interval",
        type=positive_float,
        default=5.0,
        help="Jarak antar cold start pada app-launch, detik (default: 5).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """Entry point CLI; kembalikan exit code."""
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return run_workload(args)
    except BenchmarkError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nDibatalkan oleh pengguna.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
