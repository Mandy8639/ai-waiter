import type { Metadata } from "next";
import { DM_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import { SITE_URL } from "@/lib/seo/metadata";
import { WebAnalytics } from "@/components/analytics/web-analytics";
import { ReloadGuard } from "@/components/reload-guard";
import { SplashDismisser } from "@/components/kitchen/splash-dismisser";
import { LaunchCover } from "@/components/brand/launch-cover";
import { getAppShell } from "@/lib/app-shell/server";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
});

// Only a few screens use the monospace face (setup keys, invite links, code
// in AI replies), so it isn't preloaded on every page; it still loads, with
// a size-matched fallback, wherever it is used.
const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  weight: ["400", "500"],
  subsets: ["latin"],
  preload: false,
});

export const metadata: Metadata = {
  // Canonical, Open Graph and image URLs resolve against the production
  // domain on every host the app answers on (src/lib/seo/metadata.ts).
  metadataBase: new URL(SITE_URL),
  title: "Tableside",
  description: "An AI waiter for restaurants.",
  // Added to an iPhone or iPad home screen, it opens full screen and is
  // labelled "Tableside". The icon itself is app/apple-icon.png.
  appleWebApp: {
    title: "Tableside",
    statusBarStyle: "default",
  },
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The launch cover belongs to the store apps alone: it is rendered
  // only when this request comes from one (see src/lib/app-shell), and
  // web visitors never get the markup.
  const appShell = await getAppShell();
  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${plexMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        {appShell ? <LaunchCover /> : null}
        {children}
        <ReloadGuard />
        <WebAnalytics />
        <SplashDismisser />
      </body>
    </html>
  );
}
