import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Same Error",
  description: "A live error board for coding workshops. Paste your error, see who else has it, get the fix when the host writes it.",
};
export const viewport: Viewport = { themeColor: "#e9eae7" };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
