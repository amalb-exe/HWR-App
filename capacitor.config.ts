import type { CapacitorConfig } from "@capacitor/cli";

// Android / iOS shell around the same web build (npm run build:mobile → dist/).
// HWR requests use CapacitorHttp (native, no CORS); cookies live in the native cookie store.
const config: CapacitorConfig = {
  appId: "app.unimanager.hwr",
  appName: "UniManager",
  webDir: "dist",
  backgroundColor: "#f2f3f7",
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: "never",
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    CapacitorHttp: { enabled: false },
    CapacitorCookies: { enabled: true },
    LocalNotifications: {
      smallIcon: "ic_stat_unimanager",
      iconColor: "#4f46e5",
    },
  },
};

export default config;
