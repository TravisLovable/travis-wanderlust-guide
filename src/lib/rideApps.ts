import { Capacitor } from "@capacitor/core";
import { AppLauncher } from "@capacitor/app-launcher";

/**
 * Ride apps on the Transport card. App Store IDs are from Apple's search API
 * (checked Dec 2026). `scheme` opens the installed app; it is set only for
 * apps whose URL scheme is well known. Without one, or when the app isn't
 * installed, the App Store page opens (it shows "Open" if it is installed).
 */
type RideApp = { id: number; scheme?: string };

const APPS: Record<string, RideApp> = {
  uber: { id: 368677368, scheme: "uber://" },
  lyft: { id: 529379082, scheme: "lyft://" },
  bolt: { id: 675033630 },
  grab: { id: 647268330, scheme: "grab://" },
  didi: { id: 1362398401 },
  cabify: { id: 476087442, scheme: "cabify://" },
  careem: { id: 592978487, scheme: "careem://" },
  indrive: { id: 780125801 },
  gojek: { id: 944875099, scheme: "gojek://" },
  "99": { id: 553663691 },
  freenow: { id: 357852748 },
  "kakao t": { id: 981110422 },
  go: { id: 1254341709 },
  "s.ride": { id: 1458325928 },
  hopp: { id: 1471324642 },
  bitaksi: { id: 589500723 },
  tada: { id: 1412329684 },
  "cdg zig": { id: 954951647 },
  maxim: { id: 579985456 },
  g7: { id: 402196027 },
  heetch: { id: 693137280 },
  ittaxi: { id: 527559443 },
};

/** "Uber (licensed taxis)" → the Uber entry. */
export function rideApp(name: string): RideApp | null {
  const base = name.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
  return APPS[base] ?? null;
}

export function appStoreUrl(app: RideApp): string {
  return `https://apps.apple.com/app/id${app.id}`;
}

/** Open the app if it's installed, otherwise its App Store page. */
export async function openRideApp(app: RideApp): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    if (app.scheme) {
      const r = await AppLauncher.openUrl({ url: app.scheme }).catch(() => ({ completed: false }));
      if (r.completed) return;
    }
    // apps.apple.com links open the App Store on a phone (Safari where there's none).
    await AppLauncher.openUrl({ url: appStoreUrl(app) }).catch((e) => console.error("[ride-apps] could not open", app.id, e));
    return;
  }
  window.open(appStoreUrl(app), "_blank", "noopener");
}
