import { useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { JsonInspector } from "./JsonInspector";
import "./App.css";

type Level = "Verbose" | "Debug" | "Info" | "Warn" | "Error";
type Device = { serial: string; state: string; model: string | null };
type LogEntry = { time: string; pid: number; tid: number; level: Level; tag: string; message: string; raw: string };

/** First line of a (possibly merged multi-line) message, plus how many lines follow it. */
function summarizeMessage(message: string): { firstLine: string; extraLines: number } {
  const newlineIndex = message.indexOf("\n");
  if (newlineIndex === -1) return { firstLine: message, extraLines: 0 };
  return { firstLine: message.slice(0, newlineIndex), extraLines: message.split("\n").length - 1 };
}
type ResourceUsage = { cpuPercent: number; memoryBytes: number };
type LogBatch = { entries: LogEntry[]; batchParseMs: number; batchIntervalMs: number };
type BenchmarkReport = { batches: number; totalEntries: number; maxBatchEntries: number; avgBatchParseMs: number };
type BenchmarkRun = { ts: number; batches: number; totalEntries: number; maxBatchEntries: number; avgBatchParseMs: number };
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
  const [benchmarkReport, setBenchmarkReport] = useState<BenchmarkReport | null>(null);
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [harnessRuns, setHarnessRuns] = useState<BenchmarkRun[]>([]);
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
    void refreshHarnessHistory();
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
      listen<LogBatch>("log-batch", ({ payload }) => {
        if (pausedRef.current || payload.entries.length === 0) return;
        void invoke("benchmark_record", { entries: payload.entries.length, batchParseMs: payload.batchParseMs }).catch(() => {});
        const pending = pendingLogsRef.current;
        pending.push(...payload.entries);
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
      void invoke("benchmark_flush").catch(() => {});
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
    const selection = await openDialog({ multiple: false, directory: false, title: "Pilih executable ADB" });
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

  type FilterClause = { negate: boolean; field: string; op: ":" | "~:" | ":=" | ">=" | "<=" | ">" | "<" ; value: string; raw: string };

  function splitOrGroups(query: string): string[] {
    // Split on `|` only at top level (not inside () or quotes)
    const groups: string[] = [];
    let current = "";
    let depth = 0;
    let inQuote: string | null = null;
    for (let i = 0; i < query.length; i++) {
      const ch = query[i];
      if (inQuote) {
        current += ch;
        if (ch === inQuote) inQuote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { inQuote = ch; current += ch; continue; }
      if (ch === "(") { depth++; current += ch; continue; }
      if (ch === ")") { depth--; current += ch; continue; }
      if (ch === "|" && depth === 0) {
        if (current.trim()) groups.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }
    if (current.trim()) groups.push(current.trim());
    return groups.length ? groups : [query];
  }

  function parseFilterQuery(raw: string): FilterClause[] {
    const tokens = raw.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
    return tokens.filter(Boolean).map((token) => {
      let negate = false;
      let s = token;
      if (s.startsWith("-") && s.length > 1 && s[1] !== "-") { negate = true; s = s.slice(1); }
      const fieldMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)(~:|:=|>=|<=|:)/.exec(s);
      if (!fieldMatch) {
        const value = s.replace(/^["']|["']$/g, "").toLowerCase();
        return { negate, field: "", op: ":" as const, value, raw: token };
      }
      const field = fieldMatch[1].toLowerCase();
      const op = fieldMatch[2] as FilterClause["op"];
      let value = s.slice(fieldMatch[0].length).replace(/^["']|["']$/g, "");
      // Keep original case for regex; lowercase for include/compare
      if (op !== "~:") value = value.toLowerCase();
      return { negate, field, op, value, raw: token };
    });
  }

  function levelRank(level: string): number { const i = levels.indexOf(level as Level); return i === -1 ? -1 : i; }

  function matchClause(log: LogEntry, clause: FilterClause): boolean {
    const tagLc = log.tag.toLowerCase();
    const msgLc = log.message.toLowerCase();
    const rawLc = log.raw.toLowerCase();
    let result = false;
    if (!clause.field) {
      result = tagLc.includes(clause.value) || msgLc.includes(clause.value) || rawLc.includes(clause.value);
    } else if (clause.field === "tag") {
      if (clause.op === "~:") { try { result = new RegExp(clause.value, "i").test(log.tag); } catch { result = tagLc.includes(clause.value); } }
      else if (clause.op === ":=") result = tagLc === clause.value.toLowerCase();
      else result = tagLc.includes(clause.value);
    } else if (clause.field === "level") {
      const logRank = levelRank(log.level);
      const targetRank = levelRank(clause.value.charAt(0).toUpperCase() + clause.value.slice(1));
      if (clause.op === ">=") result = logRank >= targetRank;
      else if (clause.op === "<=") result = logRank <= targetRank;
      else if (clause.op === ">") result = logRank > targetRank;
      else if (clause.op === "<") result = logRank < targetRank;
      else if (clause.op === ":=") result = log.level.toLowerCase() === clause.value.toLowerCase();
      else result = log.level.toLowerCase() === clause.value.toLowerCase() || log.level.toLowerCase().startsWith(clause.value.toLowerCase());
    } else if (clause.field === "is") {
      if (clause.value === "crash") result = log.level === "Error" && (rawLc.includes("fatal exception") || rawLc.includes("force finishing") || rawLc.includes("androidruntime") || msgLc.includes("fatal"));
      else if (clause.value === "error") result = log.level === "Error";
      else if (clause.value === "warn") result = log.level === "Warn" || log.level === "Error";
      else result = rawLc.includes(clause.value);
    } else if (clause.field === "message") {
      if (clause.op === "~:") { try { result = new RegExp(clause.value, "i").test(log.message); } catch { result = msgLc.includes(clause.value); } }
      else result = msgLc.includes(clause.value);
    } else {
      result = clause.raw.toLowerCase().split(":").every((part) => tagLc.includes(part) || msgLc.includes(part) || rawLc.includes(part));
    }
    return clause.negate ? !result : result;
  }

  function matchesFilter(log: LogEntry, rawQuery: string): boolean {
    const q = rawQuery.trim();
    if (!q) return true;
    const orGroups = splitOrGroups(q);
    return orGroups.some((group) => parseFilterQuery(group).every((clause) => matchClause(log, clause)));
  }



   const filteredLogs = useMemo(() => {
     return logs.filter((log) => {
       if (levels.indexOf(log.level) < levels.indexOf(minimumLevel)) return false;
       if (selectedPackage && !packagePids.includes(log.pid)) return false;
       return matchesFilter(log, query);
     });
   }, [logs, minimumLevel, query, selectedPackage, packagePids]);

   const [exporting, setExporting] = useState(false);
   async function exportLogs() {
     if (filteredLogs.length === 0) { setError("Tidak ada log untuk diekspor."); return; }
     setExporting(true);
     try {
       const selection = await save({ title: "Export logcat", filters: [{ name: "JSONL", extensions: ["jsonl"] }] });
       if (typeof selection !== "string") return;
       const lines = filteredLogs.map((log) => JSON.stringify(log)).join("\n");
       await writeTextFile(selection, lines);
     } catch (reason) { setError(String(reason)); }
     finally { setExporting(false); }
   }

   async function resetHarness() {
     try { await invoke("benchmark_reset"); setBenchmarkReport(null); void refreshHarnessHistory(); }
     catch (reason) { setError(String(reason)); }
   }

   async function refreshHarnessReport() {
     try {
       const report = await invoke<BenchmarkReport>("benchmark_report");
       setBenchmarkReport(report);
       setHarnessOpen(true);
     } catch (reason) { setError(String(reason)); }
   }

   async function refreshHarnessHistory() {
     try {
       const runs = await invoke<BenchmarkRun[]>("benchmark_list_runs");
       setHarnessRuns(runs);
     } catch (reason) { setError(String(reason)); }
   }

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
        <label className="search-box" title="Syntax: tag:xxx (contains) | tag~:regex | tag:=exact | level:>=Error | level:Error | is:crash | is:error | -tag:Ads (NOT) | tag:A | tag:B | message:xxx. See PLAN_JALUR_A.md"><span className="search-icon">⌕</span><input aria-label="Filter logcat" placeholder="tag:OkHttp level:>=Warn | -tag:Ads | is:crash" value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>⌘ K</kbd></label>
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
        <button className="toolbar-button" disabled={filteredLogs.length === 0 || exporting} onClick={() => void exportLogs()} title="Export filtered logs as JSONL"><span>⤓</span>{exporting ? "Exporting…" : "Export"}</button>
        <button className="toolbar-button" onClick={() => void refreshHarnessReport()} title="Lihat hasil benchmark harness"><span>⏱</span> Harness</button>
      </section>

      {harnessOpen && benchmarkReport && <div className="harness-panel" role="region" aria-label="Benchmark harness">
        <div className="harness-heading"><span>HARNESS</span><button aria-label="Tutup harness" onClick={() => setHarnessOpen(false)}>×</button></div>
        <div className="harness-grid">
          <div><span>BATCHES</span><code>{benchmarkReport.batches}</code></div>
          <div><span>ENTRIES</span><code>{benchmarkReport.totalEntries}</code></div>
          <div><span>MAX BATCH</span><code>{benchmarkReport.maxBatchEntries}</code></div>
          <div><span>AVG PARSE (ms)</span><code>{benchmarkReport.avgBatchParseMs.toFixed(2)}</code></div>
        </div>
        {harnessRuns.length > 0 && <div className="harness-history">
          <span>RIWAYAT RUN</span>
          <ul>{harnessRuns.map((run, index) => <li key={index}>{new Date(run.ts * 1000).toLocaleTimeString()} — batches {run.batches}, entries {run.totalEntries}, avg {run.avgBatchParseMs.toFixed(2)} ms</li>)}</ul>
        </div>}
        <button className="toolbar-button" onClick={() => void resetHarness()}><span>↺</span> Reset</button>
      </div>}

      {error && <div className="error-banner" role="alert">{error}</div>}
      <section className="log-panel" aria-label="Daftar log">
        <div className="table-header"><span>TIME</span><span>PID</span><span>LEVEL</span><span>TAG</span><span>MESSAGE</span></div>
        <div className="log-list" ref={logListRef} onScroll={handleLogScroll}>
          <div className="virtual-spacer" style={{ height: firstVisibleLog * LOG_ROW_HEIGHT }} />
          {visibleLogs.map((log, index) => <button className={`log-row ${selectedLog === log ? "selected" : ""} ${isPaused ? "paused" : ""}`} key={`${log.time}-${log.pid}-${firstVisibleLog + index}`} style={{ height: LOG_ROW_HEIGHT }} onClick={() => setSelectedLog(selectedLog === log ? null : log)}>
            <span className="log-time">{log.time}</span><span className="log-pid">{log.pid}</span><span><span className={`level-badge level-${log.level.toLowerCase()}`}>{log.level.slice(0, 1)}</span></span><span className="log-tag">{log.tag}</span><LogMessageCell message={log.message} isError={log.level === "Error"} />
          </button>)}
          <div className="virtual-spacer" style={{ height: afterVisibleCount * LOG_ROW_HEIGHT }} />
          {filteredLogs.length === 0 && <div className="empty-state">{device ? "Waiting for logs or no logs match this filter." : "Connect an Android device with USB debugging enabled."}</div>}
        </div>
        <div className="log-overlay">
        <button className="jump-latest" onClick={() => { const list = logListRef.current; if (list) list.scrollTo({ top: 0, behavior: "smooth" }); }} aria-label="Lompat ke log terbaru"><span aria-hidden="true">↑</span> Terbaru</button>
        {selectedLog && <div className="detail-panel">
          <div className="detail-heading"><span>LOG DETAILS</span><button aria-label="Tutup detail" onClick={() => setSelectedLog(null)}>×</button></div>
          <div className="detail-fields">
            <div><span>TIME</span><code>{selectedLog.time}</code></div>
            <div><span>PID / TID</span><code>{selectedLog.pid} / {selectedLog.tid}</code></div>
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
          <JsonInspector message={selectedLog.message} onError={setError} />
        </div>}
        </div>
        <div className="empty-watermark" aria-hidden="true">⌁</div>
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

function LogMessageCell({ message, isError }: { message: string; isError: boolean }) {
  const { firstLine, extraLines } = summarizeMessage(message);
  return <span className={`log-message ${isError ? "error-message" : ""}`}>
    {extraLines > 0 && <span className="line-count-badge" title={`${extraLines + 1} baris digabung`}>+{extraLines}</span>}
    {firstLine}
  </span>;
}

export default App;
