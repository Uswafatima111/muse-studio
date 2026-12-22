import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Muse Studio — Your imagination, in motion.", description: "A thoughtful creative workspace for images, motion, and everything in between." };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
