"use client";
import { Inter as InterFont, Geist, Geist_Mono } from "next/font/google";
import "@/app/globals.css";
import "sonner/dist/styles.css";
import AppShell from "@/app/components/AppShell";
// Straight to the module, not the `lib/utils` barrel: the barrel carries
// WebGL and file helpers into every window's first chunk list.
import cn from "./lib/utils/cn";
import { THEME_STORAGE_KEY } from "./lib/theme";
import { APP_GROUND_CLASS } from "./components/shell/appGround";

/**
 * Pre-hydration theme boot: applies the stored System/Light/Dark
 * preference to <html> before the body paints, so a forced theme never
 * flashes the OS theme first. Must mirror the rules in app/lib/theme.ts
 * (missing or invalid stored value means "system"). Runs as the first
 * child of <body> — the same placement next-themes uses — which is why
 * <html> carries suppressHydrationWarning: the script mutates the class
 * list before React hydrates.
 */
const themeBootScript = `try{var p=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});var d=p==="dark"||(p!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";}catch(e){}`;

const inter = InterFont({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="scroll-smooth" suppressHydrationWarning>
      <body
        className={cn(
          inter.variable,
          geistSans.variable,
          geistMono.variable,
          geistSans.className,
          // The app's ground in either theme, so an uncovered pixel
          // (overscroll, a resize gap) never flashes white in dark mode.
          // Transparent windows (tray, capture) override it in their CSS.
          APP_GROUND_CLASS,
          "text-grey-10 antialiased font-geist",
        )}
      >
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
        {/* AppShell decides which provider tree to mount per window:
         *  the full app for the main window, or a minimal self-contained
         *  tree for the borderless system-tray popover (the `/tray-panel`
         *  route). See app/components/AppShell.tsx. */}
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
