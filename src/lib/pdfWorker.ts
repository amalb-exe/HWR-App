// Module worker for pdf.js. Bundled by Vite into its own .js file (correct MIME type on every
// platform – Tauri, Capacitor and the relay – unlike the raw .mjs worker shipped by pdf.js).
// The pdf.js worker initialises itself when loaded inside a worker scope.
import "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
