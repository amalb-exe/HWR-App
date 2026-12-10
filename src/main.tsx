import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { IS_CAPACITOR, IS_TAURI } from "./core/platform";
import { applyTheme } from "./lib/platform";

applyTheme(undefined);

// The service worker (offline cache + background sync) is only used by the web/PWA build;
// inside Tauri the app is served from the bundle anyway.
if (!IS_TAURI && !IS_CAPACITOR && import.meta.env.MODE !== "mobile" && "serviceWorker" in navigator && import.meta.env.PROD) {
  import("virtual:pwa-register").then(({ registerSW }) => registerSW({ immediate: true }));
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
