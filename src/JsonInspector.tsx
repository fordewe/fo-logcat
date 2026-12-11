import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type JsonStatus = "valid" | "repaired" | "invalid";

type JsonInspection = {
  status: JsonStatus;
  formatted: string | null;
  repairs: string[];
  error: { message: string; line: number; column: number; context: string } | null;
  trailingChars: number;
};

const STATUS_LABEL: Record<JsonStatus, string> = {
  valid: "JSON valid",
  repaired: "JSON diperbaiki",
  invalid: "JSON tidak valid",
};
const COPY_FEEDBACK_MS = 1500;

interface JsonInspectorProps {
  message: string;
  onError: (message: string) => void;
}

/** Validates JSON found in a log message (backend `inspect_json`) and offers a cleansed, formatted copy. */
export function JsonInspector({ message, onError }: JsonInspectorProps) {
  const [inspection, setInspection] = useState<JsonInspection | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    setInspection(null);
    setIsExpanded(false);
    invoke<JsonInspection | null>("inspect_json", { message })
      .then((result) => { if (isCurrent) setInspection(result); })
      .catch((error: unknown) => { if (isCurrent) onError(`Gagal memeriksa JSON: ${String(error)}`); });
    return () => { isCurrent = false; };
  }, [message, onError]);

  if (!inspection) return null;
  const { status, formatted, repairs, error, trailingChars } = inspection;

  function copyFormatted() {
    if (!formatted) return;
    void navigator.clipboard.writeText(formatted).then(() => {
      setIsCopied(true);
      window.setTimeout(() => setIsCopied(false), COPY_FEEDBACK_MS);
    }).catch(() => onError("Tidak dapat menyalin JSON ke clipboard."));
  }

  return (
    <div className="json-inspector">
      <div className="json-inspector-heading">
        <span className={`json-status json-status-${status}`}>{STATUS_LABEL[status]}</span>
        {formatted && <span className="json-actions">
          <button onClick={() => setIsExpanded(!isExpanded)}>{isExpanded ? "Sembunyikan JSON" : "Lihat JSON rapi"}</button>
          <button onClick={copyFormatted}>{isCopied ? "Copied" : status === "repaired" ? "Copy JSON (diperbaiki)" : "Copy JSON"}</button>
        </span>}
      </div>
      {repairs.length > 0 && <ul className="json-notes">{repairs.map((repair) => <li key={repair}>{repair}</li>)}</ul>}
      {trailingChars > 0 && <p className="json-note">Ada {trailingChars} karakter setelah JSON yang tidak ikut diperiksa.</p>}
      {error && <p className="json-error">Baris {error.line}, kolom {error.column}: {error.message}<code>{error.context}</code></p>}
      {isExpanded && formatted && <pre className="json-formatted">{formatted}</pre>}
    </div>
  );
}
