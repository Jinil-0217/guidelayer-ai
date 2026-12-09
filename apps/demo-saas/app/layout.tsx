import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GuideLayer Demo SaaS",
  description: "Demo application for the GuideLayer support agent",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}