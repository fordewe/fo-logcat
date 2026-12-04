import { useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import "./App.css";

type Level = "Verbose" | "Debug" | "Info" | "Warn" | "Error";
type Device = { serial: string; state: string; model: string | null };
type LogEntry = { time: string; pid: number; level: Level; tag: string; message: string; raw: string };
type ResourceUsage = { cpuPercent: number; memoryBytes: number };
const levels: Level[] = ["Verbose", "Debug", "Info", "Warn", "Error"];
const LOG_ROW_HEIGHT = 37;

function App() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [device, setDevice] = useState("");
  const [packages, setPackages] = useState<string[]>([]);
  const [selectedPackage, setSelectedPackage] = useState("");
  const [packageSearch, setPackageSearch] = useState("");
  const packagePickerRef = useRef<HTMLDetailsElement>(null);
  const packageSearchRef = useRef<HTMLInputElement>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [query, setQuery] = useState("");
  const [minimumLevel, setMinimumLevel] = useState<Level>("Verbose");
  const [isPaused, setIsPaused] = useState(false);
  const [selectedLog, setSelectedLog] = useState<LogEntry | null>(null);
  const [copiedLog, setCopiedLog] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adbPath, setAdbPath] = useState("");
  const [settingsError, setSettingsError] = useState("");

  const [packagePids, setPackagePids] = useState<number[]>([]);
  const [resources, setResources] = useState<ResourceUsage | null>(null);
  const pausedRef = useRef(false);
  const pendingLogsRef = useRef<LogEntry[]>([]);
  const logFlushTimerRef = useRef<number | null>(null);
  const logListRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const scrollTopRef = useRef(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  useEffect(() => {
    void invoke<string | null>("get_adb_path").then((path) => setAdbPath(path ?? "")).catch((reason) => setSettingsError(String(reason)));
  }, []);
  const matchingPackages = useMemo(() => {
    const search = packageSearch.trim().toLowerCase();
    return packages.filter((item) => item.toLowerCase().includes(search));
  }, [packages, packageSearch]);
  useEffect(() => {
    let active = true;
    const sample = async () => {
      try {
        const usage = await invoke<ResourceUsage>("resource_usage");
        if (active) setResources(usage);
      } catch {
        if (active) setResources(null);
      }
    };
    void sample();
    const timer = window.setInterval(() => { void sample(); }, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  useEffect(() => {
    const list = logListRef.current;
    if (!list) return;
    const observer = new ResizeObserver(() => setViewportHeight(list.clientHeight));
    observer.observe(list);
    setViewportHeight(list.clientHeight);
    return () => observer.disconnect();
  }, []);
  const handleLogScroll = (event: UIEvent<HTMLDivElement>) => {
    const top = event.currentTarget.scrollTop;
    if (Math.floor(top / LOG_ROW_HEIGHT) !== Math.floor(scrollTopRef.current / LOG_ROW_HEIGHT)) {
      scrollTopRef.current = top;
      setScrollTop(top);
    }
  };



  useEffect(() => {
    let unlisten: UnlistenFn[] = [];
    let active = true;
    const flushPendingLogs = () => {
      const batch = pendingLogsRef.current;
      pendingLogsRef.current = [];
      if (batch.length > 0) {
        batch.reverse();
        setLogs((current) => [...batch, ...current].slice(0, 2000));
      }
    };
    void Promise.all([
      listen<LogEntry[]>("log-batch", ({ payload }) => {
        if (pausedRef.current || payload.length === 0) return;
        const pending = pendingLogsRef.current;
        pending.push(...payload);
        if (pending.length > 500) pending.splice(0, pending.length - 500);
        if (logFlushTimerRef.current === null) {
          logFlushTimerRef.current = window.setTimeout(() => {
            logFlushTimerRef.current = null;
            flushPendingLogs();
          }, 100);
        }
      }),
      listen<string>("logcat-error", ({ payload }) => setError(payload)),
    ]).then((listeners) => {
      if (active) unlisten = listeners;
      else listeners.forEach((stop) => stop());
    });
    void refreshDevices();
    const timer = window.setInterval(() => { void refreshDevices(); }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      unlisten.forEach((stop) => stop());
      if (logFlushTimerRef.current !== null) window.clearTimeout(logFlushTimerRef.current);
      logFlushTimerRef.current = null;
      pendingLogsRef.current = [];
      void invoke("stop_logcat");
    };
  }, []);

  async function refreshDevices() {
    try {
      const found = await invoke<Device[]>("list_devices");
      setDevices(found);
      setDevice((current) => found.some((item) => item.serial === current && item.state === "device")
        ? current : (found.find((item) => item.state === "device")?.serial ?? ""));
      setError("");
    } catch (reason) { setError(String(reason)); }
  }

  async function saveAdbPath(path: string | null) {
    try {
      await invoke("set_adb_path", { path });
      setAdbPath(path ?? "");
      setSettingsError("");
      const found = await invoke<Device[]>("list_devices");
      setDevices(found);
      const currentDeviceAvailable = found.some((item) => item.serial === device && item.state === "device");
      setDevice((current) => found.some((item) => item.serial === current && item.state === "device")
        ? current : (found.find((item) => item.state === "device")?.serial ?? ""));
      await invoke("stop_logcat");
      if (currentDeviceAvailable) {
        await invoke("start_logcat", { serial: device });
        setConnected(true);
      } else {
        setConnected(false);
      }
    } catch (reason) { setSettingsError(String(reason)); }
  }

  async function browseAdbPath() {
    const selection = await open({ multiple: false, directory: false, title: "Pilih executable ADB" });
    if (typeof selection === "string") await saveAdbPath(selection);
  }

  useEffect(() => {
    setPackages([]);
    setSelectedPackage("");
    setPackagePids([]);
    setLogs([]);
    setSelectedLog(null);
    setConnected(false);
    void invoke("stop_logcat");
    if (!device || !devices.some((item) => item.serial === device && item.state === "device")) return;
    void invoke<string[]>("list_packages", { serial: device }).then(setPackages).catch((reason) => setError(String(reason)));
    if (!pausedRef.current) {
      void invoke("start_logcat", { serial: device }).then(() => setConnected(true)).catch((reason) => setError(String(reason)));
    }
  }, [device]);

  async function togglePause() {
    if (!isPaused) {
      pausedRef.current = true;
      setIsPaused(true);
      pendingLogsRef.current = [];
      if (logFlushTimerRef.current !== null) window.clearTimeout(logFlushTimerRef.current);
      logFlushTimerRef.current = null;
      try { await invoke("stop_logcat"); }
      catch (reason) { setError(String(reason)); }
      return;
    }

    if (device && devices.some((item) => item.serial === device && item.state === "device")) {
      try { await invoke("start_logcat", { serial: device }); }
      catch (reason) { setError(String(reason)); return; }
    }
    pausedRef.current = false;
    setIsPaused(false);
  }

  useEffect(() => {
    if (!device || !selectedPackage) { setPackagePids([]); return; }
    void invoke<number[]>("package_pids", { serial: device, package: selectedPackage })
      .then(setPackagePids).catch((reason) => setError(String(reason)));
  }, [device, selectedPackage]);

  const filteredLogs = useMemo(() => {
    const clauses = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return logs.filter((log) => {
      if (levels.indexOf(log.level) < levels.indexOf(minimumLevel)) return false;
      if (selectedPackage && !packagePids.includes(log.pid)) return false;
      return clauses.every((clause) => {
        const [field, ...rest] = clause.split(":");
        const value = rest.join(":");
        if (!value) return `${log.tag} ${log.message} ${log.raw}`.toLowerCase().includes(clause);
        if (field === "tag") return log.tag.toLowerCase().includes(value);
        if (field === "level") return log.level.toLowerCase() === value || log.level.toLowerCase().startsWith(value);
        if (field === "package") return selectedPackage.toLowerCase().includes(value);
        return clause.split(":").every((part) => `${log.tag} ${log.message} ${log.raw}`.toLowerCase().includes(part));
      });
    });
  }, [logs, minimumLevel, query, selectedPackage, packagePids]);
  const firstVisibleLog = Math.max(0, Math.floor(scrollTop / LOG_ROW_HEIGHT) - 8);
  const visibleCount = Math.ceil(viewportHeight / LOG_ROW_HEIGHT) + 16;
  const visibleLogs = filteredLogs.slice(firstVisibleLog, firstVisibleLog + visibleCount);
  const afterVisibleCount = Math.max(0, filteredLogs.length - firstVisibleLog - visibleLogs.length);
  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">⌁</span><span>logcat<span className="brand-dot">.</span></span></div>
        <div className="device-select"><span className={`device-indicator ${connected ? "device-connected" : ""}`} /><select aria-label="Perangkat Android" value={device} onChange={(event) => setDevice(event.target.value)}><option value="">Pilih perangkat</option>{devices.map((item) => <option key={item.serial} value={item.serial}>{item.model ?? item.serial} ({item.state})</option>)}</select><span className="chevron" aria-hidden="true" /></div>
        <button className="toolbar-button refresh-button" onClick={() => void refreshDevices()}>↻ Refresh</button>
        <div className="topbar-spacer" />
        <span className="connection-state"><span className={`state-dot ${connected ? "connected" : ""}`} /> {connected ? "CONNECTED" : "DISCONNECTED"}</span>
        <button className="icon-button" aria-label="Pengaturan" title="Pengaturan" onClick={() => { setSettingsError(""); setSettingsOpen(true); }}>⚙</button>
      </header>

      <section className="toolbar" aria-label="Kontrol log">
        <label className="search-box"><span className="search-icon">⌕</span><input aria-label="Filter logcat" placeholder="Filter logcat… (contoh: tag:OkHttp level:error)" value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>⌘ K</kbd></label>
        <span className="toolbar-divider" />
        <label className="level-select"><span>LEVEL</span><select value={minimumLevel} onChange={(event) => setMinimumLevel(event.target.value as Level)}>{levels.map((level) => <option key={level}>{level}</option>)}</select></label>
        <div className="package-select">
          <span>PACKAGE</span>
          <details className="package-picker" ref={packagePickerRef}>
            <summary aria-label="Cari dan pilih package" onClick={() => window.setTimeout(() => packageSearchRef.current?.focus(), 0)}><span>{selectedPackage || "All packages"}</span><span className="picker-chevron" aria-hidden="true" /></summary>
            <div className="package-menu" onClick={(event) => event.stopPropagation()}>
              <input ref={packageSearchRef} aria-label="Cari package" placeholder="Search packages…" value={packageSearch} onChange={(event) => setPackageSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") packagePickerRef.current?.removeAttribute("open"); }} />
              <div className="package-options">
                <button className={!selectedPackage ? "selected" : ""} onClick={() => { setSelectedPackage(""); setPackageSearch(""); packagePickerRef.current?.removeAttribute("open"); }}>All packages</button>
                {matchingPackages.map((item) => <button key={item} className={selectedPackage === item ? "selected" : ""} onClick={() => { setSelectedPackage(item); setPackageSearch(""); packagePickerRef.current?.removeAttribute("open"); }}>{item}</button>)}
                {matchingPackages.length === 0 && <span className="package-no-results">No packages found</span>}
              </div>
            </div>
          </details>
        </div>
        <div className="toolbar-spacer" />
        <button className={`toolbar-button ${isPaused ? "active" : ""}`} onClick={() => void togglePause()}><span>{isPaused ? "▶" : "Ⅱ"}</span>{isPaused ? "Resume" : "Pause"}</button>
        <button className="toolbar-button" onClick={() => { setLogs([]); setSelectedLog(null); }}><span>⌫</span> Clear</button>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      <section className="log-panel" aria-label="Daftar log">
        <div className="table-header"><span>TIME</span><span>PID</span><span>LEVEL</span><span>TAG</span><span>MESSAGE</span></div>
        <div className="log-list" ref={logListRef} onScroll={handleLogScroll}>
          <div className="virtual-spacer" style={{ height: firstVisibleLog * LOG_ROW_HEIGHT }} />
          {visibleLogs.map((log, index) => <button className={`log-row ${selectedLog === log ? "selected" : ""} ${isPaused ? "paused" : ""}`} key={`${log.time}-${log.pid}-${firstVisibleLog + index}`} style={{ height: LOG_ROW_HEIGHT }} onClick={() => setSelectedLog(selectedLog === log ? null : log)}>
            <span className="log-time">{log.time}</span><span className="log-pid">{log.pid}</span><span><span className={`level-badge level-${log.level.toLowerCase()}`}>{log.level.slice(0, 1)}</span></span><span className="log-tag">{log.tag}</span><span className={`log-message ${log.level === "Error" ? "error-message" : ""}`}>{log.message}</span>
          </button>)}
          <div className="virtual-spacer" style={{ height: afterVisibleCount * LOG_ROW_HEIGHT }} />
          {filteredLogs.length === 0 && <div className="empty-state">{device ? "Waiting for logs or no logs match this filter." : "Connect an Android device with USB debugging enabled."}</div>}
        </div>
        {selectedLog && <div className="detail-panel">
          <div className="detail-heading"><span>LOG DETAILS</span><button aria-label="Tutup detail" onClick={() => setSelectedLog(null)}>×</button></div>
          <div className="detail-fields">
            <div><span>TIME</span><code>{selectedLog.time}</code></div>
            <div><span>PID</span><code>{selectedLog.pid}</code></div>
            <div><span>LEVEL</span><span className={`level-badge level-${selectedLog.level.toLowerCase()}`}>{selectedLog.level}</span></div>
            <div><span>TAG</span><code>{selectedLog.tag}</code></div>
          </div>
          <div className="detail-message-heading"><span>LOG</span><button aria-label="Copy log message to clipboard" onClick={() => {
            void navigator.clipboard.writeText(selectedLog.message).then(() => {
              setCopiedLog(true);
              window.setTimeout(() => setCopiedLog(false), 1500);
            }).catch(() => setError("Tidak dapat menyalin log ke clipboard."));
          }}>{copiedLog ? "Copied" : "Copy"}</button></div>
          <pre>{selectedLog.message}</pre>
        </div>}
        <div className="empty-watermark" aria-hidden="true">⌁</div>
        <button className="jump-latest" onClick={() => { const list = logListRef.current; if (list) list.scrollTo({ top: 0, behavior: "smooth" }); }} aria-label="Lompat ke log terbaru"><span aria-hidden="true">↑</span> Terbaru</button>
      </section>
      {settingsOpen && <div className="settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
        <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <div className="settings-heading"><h2 id="settings-title">Settings</h2><button aria-label="Tutup settings" onClick={() => setSettingsOpen(false)}>×</button></div>
          <label className="settings-label" htmlFor="adb-path">ADB executable path</label>
          <div className="settings-path-row"><input id="adb-path" value={adbPath} readOnly placeholder="adb from PATH" /><button className="toolbar-button" onClick={() => void browseAdbPath()}>Browse…</button></div>
          <p className="settings-help">Pilih file <code>adb</code> atau <code>adb.exe</code>. Kosongkan untuk memakai ADB dari PATH.</p>
          {settingsError && <p className="settings-error" role="alert">{settingsError}</p>}
          <div className="settings-actions"><button className="toolbar-button" onClick={() => void saveAdbPath(null)}>Reset to PATH</button><button className="toolbar-button active" onClick={() => setSettingsOpen(false)}>Done</button></div>
        </section>
      </div>}

      <footer className="statusbar"><span><span className="status-dot" /> {connected ? "Connected · Android Debug Bridge" : error ? "ADB unavailable" : "Waiting for device"}</span><span>{filteredLogs.length} lines</span>{resources && <span className="resource-usage" title="Penggunaan proses utama fo-logcat (sampler 3 detik)">CPU {resources.cpuPercent.toFixed(1)}% · RAM {(resources.memoryBytes / 1024 / 1024).toFixed(0)} MB</span>}<span>UTF-8</span></footer>
    </main>
  );
}

export default App;
