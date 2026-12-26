import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Suspense } from "react";

export const maxDuration = 300;

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Patient Compiler",
  description: "Medical patient record compilation tool",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

import { Toaster } from "@/components/ui/sonner";
import { GlobalLoadingIndicator } from "@/components/global-loading-indicator";
import { AiJobQueueProvider } from "@/components/ai-job-queue-provider";
import { LocalModeChrome } from "@/components/local-mode-ui";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <LocalModeChrome />
        <Suspense fallback={null}>
          <GlobalLoadingIndicator />
        </Suspense>
        <AiJobQueueProvider>
          {children}
        </AiJobQueueProvider>
        <Toaster />
      </body>
    </html>
  );
}

