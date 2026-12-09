use serde::Serialize;
use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Instant;
use sysinfo::{get_current_pid, ProcessRefreshKind, ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_store::StoreExt;

#[derive(Default)]
struct LogcatProcess(Mutex<Option<Child>>);
struct ResourceSampler(Mutex<System>);

fn runs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|error| error.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    serial: String,
    state: String,
    model: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LogEntry {
    time: String,
    pid: u32,
    level: String,
    tag: String,
    message: String,
    raw: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LogBatch {
    entries: Vec<LogEntry>,
    batch_parse_ms: u128,
    batch_interval_ms: u128,
}


fn adb_path(app: &AppHandle) -> Result<PathBuf, String> {
    let store = app.store("settings.json").map_err(|error| error.to_string())?;
    if let Some(path) = store.get("adbPath").and_then(|value| value.as_str().map(str::to_owned)) {
        let path = PathBuf::from(path);
        if !path.as_os_str().is_empty() { return Ok(path); }
    }
    Ok(PathBuf::from(if cfg!(windows) { "adb.exe" } else { "adb" }))
}

fn adb(app: &AppHandle, args: &[&str]) -> Result<std::process::Output, String> {
    Command::new(adb_path(app)?).args(args).output()
        .map_err(|error| format!("Gagal menjalankan ADB: {error}. Atur lokasi adb di ⚙ Settings."))
}

#[tauri::command]
fn set_adb_path(app: AppHandle, path: Option<String>) -> Result<(), String> {
    if let Some(path) = path.as_deref() {
        if !path.trim().is_empty() {
            let output = Command::new(path).arg("version").output()
                .map_err(|error| format!("File ADB tidak bisa dijalankan: {error}"))?;
            if !output.status.success() { return Err("File yang dipilih bukan Android Debug Bridge yang valid".to_owned()); }
        }
    }
    let store = app.store("settings.json").map_err(|error| error.to_string())?;
    if let Some(path) = path.filter(|path| !path.trim().is_empty()) {
        log::info!("ADB path set to {path}");
        store.set("adbPath", path);
    } else {
        log::info!("ADB path reset to PATH lookup");
        store.delete("adbPath");
    }
    store.save().map_err(|error| error.to_string())
}

#[tauri::command]
fn get_adb_path(app: AppHandle) -> Result<Option<String>, String> {
    let store = app.store("settings.json").map_err(|error| error.to_string())?;
    Ok(store.get("adbPath").and_then(|value| value.as_str().map(str::to_owned)))
}

#[tauri::command]
fn list_devices(app: AppHandle) -> Result<Vec<Device>, String> {
    let output = adb(&app, &["devices", "-l"])?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    let text = String::from_utf8_lossy(&output.stdout);
    Ok(text.lines().skip(1).filter_map(|line| {
        let mut fields = line.split_whitespace();
        let serial = fields.next()?;
        let state = fields.next()?;
        if serial.is_empty() { return None; }
        let model = fields.find_map(|field| field.strip_prefix("model:").map(str::to_owned));
        Some(Device { serial: serial.to_owned(), state: state.to_owned(), model })
    }).collect())
}

#[tauri::command]
fn list_packages(app: AppHandle, serial: String) -> Result<Vec<String>, String> {
    let output = adb(&app, &["-s", &serial, "shell", "pm", "list", "packages"])?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    let mut packages: Vec<String> = String::from_utf8_lossy(&output.stdout).lines()
        .filter_map(|line| line.strip_prefix("package:"))
        .map(str::to_owned)
        .collect();
    packages.sort_unstable();
    Ok(packages)
}


#[tauri::command]
fn start_logcat(serial: String, app: AppHandle, process: State<'_, LogcatProcess>) -> Result<(), String> {
    log::debug!("starting logcat for {serial}");
    let mut child_slot = process.0.lock().map_err(|_| "Status proses logcat rusak".to_owned())?;
    if let Some(mut child) = child_slot.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let mut child = Command::new(adb_path(&app)?)
        .args(["-s", &serial, "logcat", "-v", "threadtime"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Gagal memulai adb logcat: {error}. Periksa lokasi ADB di Settings."))?;
    let stdout = child.stdout.take().ok_or_else(|| "Tidak dapat membaca output logcat".to_owned())?;
    let stderr = child.stderr.take();
    log::info!("logcat stream active for {serial}");
    *child_slot = Some(child);
    drop(child_slot);

    std::thread::spawn(move || {
        if let Some(stderr) = stderr {
            let app_for_error = app.clone();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stderr);
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    let message = line.trim().to_owned();
                    if !message.is_empty() { let _ = app_for_error.emit("logcat-error", message); }
                    line.clear();
                }
            });
        }
        let reader = BufReader::new(stdout);
        let mut batch: Vec<LogEntry> = Vec::with_capacity(100);
        let mut batch_parse_start = Instant::now();
        let mut last_emit = Instant::now();
        for line in reader.lines() {
            match line {
                Ok(raw) => {
                    if let Some(entry) = parse_log_line(raw) { batch.push(entry); }
                    if batch.len() >= 100 || (!batch.is_empty() && last_emit.elapsed().as_millis() >= 50) {
                        let parse_ms = batch_parse_start.elapsed().as_millis();
                        let interval_ms = last_emit.elapsed().as_millis();
                        let payload = LogBatch { entries: std::mem::take(&mut batch), batch_parse_ms: parse_ms, batch_interval_ms: interval_ms };
                        let _ = app.emit("log-batch", &payload);
                        batch = Vec::with_capacity(100);
                        batch_parse_start = Instant::now();
                        last_emit = Instant::now();
                    }
                }
                Err(error) => { let _ = app.emit("logcat-error", error.to_string()); break; }
            }
        }
        if !batch.is_empty() {
            let parse_ms = batch_parse_start.elapsed().as_millis();
            let interval_ms = last_emit.elapsed().as_millis();
            let payload = LogBatch { entries: std::mem::take(&mut batch), batch_parse_ms: parse_ms, batch_interval_ms: interval_ms };
            let _ = app.emit("log-batch", &payload);
        }
    });
    Ok(())
}

fn parse_log_line(raw: String) -> Option<LogEntry> {
    let mut fields = raw.split_whitespace();
    let date = fields.next()?;
    let time = fields.next()?;
    let pid = fields.next()?.parse().ok()?;
    let _tid = fields.next()?;
    let priority = fields.next()?;
    let level = match priority {
        "V" => "Verbose", "D" => "Debug", "I" => "Info", "W" => "Warn", "E" | "F" => "Error", _ => return None,
    };
    let header_end = raw.find(priority)? + priority.len();
    let (tag, message) = raw[header_end..].trim().split_once(':')?;
    Some(LogEntry { time: format!("{date} {time}"), pid, level: level.to_owned(), tag: tag.trim().to_owned(), message: message.trim().to_owned(), raw })
}
#[tauri::command]
fn package_pids(app: AppHandle, serial: String, package: String) -> Result<Vec<u32>, String> {
    let output = adb(&app, &["-s", &serial, "shell", "pidof", &package])?;
    if !output.status.success() { return Ok(Vec::new()); }
    Ok(String::from_utf8_lossy(&output.stdout).split_whitespace().filter_map(|pid| pid.parse().ok()).collect())
}


#[tauri::command]
fn stop_logcat(process: State<'_, LogcatProcess>) -> Result<(), String> {
    let mut child_slot = process.0.lock().map_err(|_| "Status proses logcat rusak".to_owned())?;
    if let Some(mut child) = child_slot.take() {
        log::info!("logcat stream stopping");
        let _ = child.kill();
        let _ = child.wait();
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResourceUsage {
    cpu_percent: f32,
    memory_bytes: u64,
}

#[tauri::command]
fn resource_usage(sampler: State<'_, ResourceSampler>) -> Result<ResourceUsage, String> {
    let pid = get_current_pid().map_err(|error| error.to_string())?;
    let mut system = sampler.0.lock().map_err(|_| "Sampler resource tidak tersedia".to_owned())?;
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid]),
        false,
        ProcessRefreshKind::nothing().with_cpu().with_memory(),
    );
    let process = system.process(pid).ok_or_else(|| "Proses aplikasi belum tersedia".to_owned())?;
    Ok(ResourceUsage { cpu_percent: process.cpu_usage(), memory_bytes: process.memory() })
}

#[derive(Default)]
struct BenchmarkMetrics(Mutex<BatchStats>);

#[derive(Default)]
struct BatchStats {
    batches: u64,
    total_entries: u64,
    max_batch_entries: u64,
    total_batch_parse_ms: u128,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BenchmarkReport {
    batches: u64,
    total_entries: u64,
    max_batch_entries: u64,
    avg_batch_parse_ms: f64,
}

#[tauri::command]
fn benchmark_flush(app: AppHandle, metrics: State<'_, BenchmarkMetrics>) -> Result<(), String> {
    let stats = {
        let mut guard = metrics.0.lock().map_err(|_| "Harness state rusak".to_owned())?;
        std::mem::take(&mut *guard)
    };
    if stats.batches == 0 { return Ok(()); }
    let dir = runs_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let path = dir.join("benchmark_runs.jsonl");
    let mut file = OpenOptions::new().create(true).append(true).open(&path).map_err(|error| error.to_string())?;
    let record = serde_json::json!({
        "ts": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        "batches": stats.batches,
        "total_entries": stats.total_entries,
        "max_batch_entries": stats.max_batch_entries,
        "avg_batch_parse_ms": stats.total_batch_parse_ms as f64 / stats.batches as f64,
    });
    writeln!(file, "{record}").map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn benchmark_list_runs(app: AppHandle) -> Result<Vec<serde_json::Value>, String> {
    let path = runs_dir(&app)?.join("benchmark_runs.jsonl");
    if !path.exists() { return Ok(Vec::new()); }
    let content = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    Ok(content.lines().filter_map(|line| serde_json::from_str(line).ok()).collect())
}

#[tauri::command]
fn benchmark_reset(app: AppHandle, metrics: State<'_, BenchmarkMetrics>) -> Result<(), String> {
    let stats = {
        let mut guard = metrics.0.lock().map_err(|_| "Harness state rusak".to_owned())?;
        std::mem::take(&mut *guard)
    };
    if stats.batches > 0 {
        let dir = runs_dir(&app)?;
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let path = dir.join("benchmark_runs.jsonl");
        let mut file = OpenOptions::new().create(true).append(true).open(&path).map_err(|error| error.to_string())?;
        let record = serde_json::json!({
            "ts": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
            "batches": stats.batches,
            "total_entries": stats.total_entries,
            "max_batch_entries": stats.max_batch_entries,
            "avg_batch_parse_ms": stats.total_batch_parse_ms as f64 / stats.batches as f64,
        });
        writeln!(file, "{record}").map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn benchmark_record(
    metrics: State<'_, BenchmarkMetrics>,
    entries: u64,
    batch_parse_ms: u128,
) -> Result<(), String> {
    let mut guard = metrics.0.lock().map_err(|_| "Harness state rusak".to_owned())?;
    guard.batches += 1;
    guard.total_entries += entries;
    guard.max_batch_entries = guard.max_batch_entries.max(entries);
    guard.total_batch_parse_ms += batch_parse_ms;
    Ok(())
}

#[tauri::command]
fn benchmark_report(metrics: State<'_, BenchmarkMetrics>) -> Result<BenchmarkReport, String> {
    let guard = metrics.0.lock().map_err(|_| "Harness state rusak".to_owned())?;
    Ok(BenchmarkReport {
        batches: guard.batches,
        total_entries: guard.total_entries,
        max_batch_entries: guard.max_batch_entries,
        avg_batch_parse_ms: if guard.batches > 0 { guard.total_batch_parse_ms as f64 / guard.batches as f64 } else { 0.0 },
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir { file_name: None }),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Webview),
                ])
                .level(log::LevelFilter::Debug)
                .max_file_size(5_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .build(),
        )
        .manage(LogcatProcess::default())
        .manage(ResourceSampler(Mutex::new(System::new())))
        .manage(BenchmarkMetrics::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .invoke_handler(tauri::generate_handler![list_devices, list_packages, package_pids, start_logcat, stop_logcat, resource_usage, get_adb_path, set_adb_path, benchmark_reset, benchmark_record, benchmark_report, benchmark_flush, benchmark_list_runs])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
