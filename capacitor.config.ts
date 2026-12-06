import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Android app: the built website (dist/) ships inside the APK, so screens open
 * instantly offline-first; data comes from the live API (see .env.android).
 */
const config: CapacitorConfig = {
  appId: "app.hazri.student",
  appName: "Hazri",
  webDir: "dist",
  android: {
    // Inside the app the page is https://localhost; the API allows any origin.
    allowMixedContent: false,
  },
};

export default config;
