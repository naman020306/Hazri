import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

type Detect = (video: HTMLVideoElement) => Promise<string | null>;

/** The browser's own QR reader when it has one (fast, native); else jsQR, loaded only now. */
async function makeDetector(): Promise<Detect> {
  const Native = (window as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } } & {
    BarcodeDetector?: { getSupportedFormats?: () => Promise<string[]> };
  }).BarcodeDetector;
  if (Native) {
    try {
      const formats = (await (Native as unknown as { getSupportedFormats?: () => Promise<string[]> }).getSupportedFormats?.()) ?? [];
      if (formats.includes("qr_code")) {
        const d = new Native({ formats: ["qr_code"] });
        return async (v) => (await d.detect(v))[0]?.rawValue ?? null;
      }
    } catch {
      // fall through to jsQR
    }
  }
  const jsQR = (await import("jsqr")).default;
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  return async (v) => {
    const w = v.videoWidth;
    const h = v.videoHeight;
    if (!w || !h) return null;
    // ~640 px is plenty for a projector QR and keeps each frame cheap on phones.
    const k = Math.min(1, 640 / Math.max(w, h));
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    g.drawImage(v, 0, 0, canvas.width, canvas.height);
    const img = g.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" })?.data ?? null;
  };
}

/**
 * Full-screen camera that reads one QR code, then calls onResult with its text.
 * The camera is released as soon as it closes.
 */
export function QrScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't open the camera. Type the code from the projector instead.");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (stopped) return;
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const detect = await makeDetector();
        const tick = async () => {
          if (stopped || done.current) return;
          const text = await detect(v).catch(() => null);
          if (text && !done.current) {
            done.current = true;
            onResult(text);
            return;
          }
          timer = window.setTimeout(tick, 120);
        };
        void tick();
      } catch (e) {
        const name = (e as { name?: string }).name;
        setError(
          name === "NotAllowedError"
            ? "Camera permission is off. Allow the camera for Hazri, or type the code from the projector."
            : name === "NotFoundError"
              ? "No camera found. Type the code from the projector instead."
              : e instanceof Error
                ? e.message
                : "Couldn't open the camera.",
        );
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult]);

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-black pt-[var(--sat)] text-white">
      <div className="flex items-center justify-between px-4 py-3">
        <p className="text-sm font-semibold">Scan the QR on the projector</p>
        <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full bg-white/10" aria-label="Close camera">
          <X size={20} />
        </button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted className="absolute inset-0 size-full object-cover" />
        {!error && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="size-64 max-w-[75vw] rounded-3xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
          </div>
        )}
        {error && <p className="absolute inset-x-6 top-1/3 rounded-2xl bg-white/10 p-4 text-center text-sm">{error}</p>}
      </div>
      <p className="px-6 py-4 text-center text-[12.5px] text-white/70">Hold steady; it marks you as soon as the code is read.</p>
    </div>
  );
}
