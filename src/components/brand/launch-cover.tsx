import Image from "next/image";

/**
 * The store apps' animated launch cover. Server-rendered as the first
 * thing in the body, and only for app-shell requests (the root layout
 * checks) — web visitors never see this markup at all.
 *
 * It sits on the same cream as the native launch screen and the web
 * view's background, carrying the same app-icon tile, so the open reads
 * as one continuous cover: the static native splash, then this — the
 * mark settling in, a Riviera Blue line drawn under it, the name fading
 * up, about a second in all — then the first screen. The entrance runs
 * only once SplashDismisser adds `play` (the moment the native splash
 * lifts), and the dismisser fades the cover out when the beat completes;
 * the styles and keyframes live in globals.css (.launch-cover*).
 *
 * A CSS lifeline in those styles fades the cover away at 12 seconds no
 * matter what, so no failure — script blocked, plugin missing, a load
 * that never settles — can leave a cover standing over the app.
 */
export function LaunchCover() {
  return (
    <div id="launch-cover" className="launch-cover" aria-hidden="true">
      <div className="launch-cover-tile">
        <Image
          src="/brand/png/tableside-icon-192.png"
          alt=""
          width={192}
          height={192}
          priority
          className="h-full w-full"
        />
      </div>
      <div className="launch-cover-line" />
      <div className="launch-cover-word">TABLESIDE</div>
    </div>
  );
}
