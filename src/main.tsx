import React from "react";
import ReactDOM from "react-dom/client";
import { attachConsole, error } from "@tauri-apps/plugin-log";
import App from "./App";

void attachConsole().catch(() => {});
window.addEventListener("error", (event) => {
  void error(`${event.message} (${event.filename}:${event.lineno})`).catch(() => {});
});
window.addEventListener("unhandledrejection", (event) => {
  void error(`Unhandled rejection: ${String(event.reason)}`).catch(() => {});
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
