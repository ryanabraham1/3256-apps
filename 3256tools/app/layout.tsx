import type { Metadata, Viewport } from "next";
import { Onest, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import { ContextMenuProvider } from "@/components/context-menu";
import { Analytics } from '@vercel/analytics/next';

const onest = Onest({
  variable: "--font-onest",
  subsets: ["latin"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "3256 Tools",
  description: "Batteries and fab stock for FRC 3256.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "3256 Tools",
  },
  icons: {
    icon: "/icon-192.png?v=wb1",
    apple: "/icon-192.png?v=wb1",
  },
};

export const viewport: Viewport = {
  themeColor: "#f3f2f8",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${onest.variable} ${plexMono.variable} h-full antialiased`}>
      <head>
        {/* Light unless this browser picked dark. Apply the saved appearance before paint, as recommended by the bundled Next.js guide. */}
        <script dangerouslySetInnerHTML={{ __html: `(()=>{let t;try{t=localStorage.getItem("3256-tools-theme")}catch{}t=t==="dark"?t:"light";document.documentElement.dataset.theme=t;document.querySelector('meta[name="theme-color"]')?.setAttribute("content",t==="dark"?"#0f1115":"#f3f2f8")})()` }} />
      </head>
      <body className="min-h-full flex flex-col">
        <ContextMenuProvider>{children}</ContextMenuProvider>
        <Analytics />
      </body>
    </html>
  );
}
