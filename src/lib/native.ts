/**
 * Running inside the Android app (Capacitor) rather than a browser.
 * Capacitor puts a `Capacitor` object on window before the page's scripts run.
 */
export const IS_NATIVE: boolean = !!(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

/**
 * Android back button: go back a page, or leave the app from the first one.
 * (Only loads the App plugin inside the app; the website never downloads it.)
 */
export async function setupNativeShell(): Promise<void> {
  if (!IS_NATIVE) return;
  const { App } = await import("@capacitor/app");
  await App.addListener("backButton", ({ canGoBack }) => {
    if (canGoBack && window.history.length > 1) window.history.back();
    else void App.exitApp();
  });
}
