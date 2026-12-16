import type { Metadata } from "next";
import { Inter, Playfair_Display, Noto_Serif_Bengali, Hind_Siliguri } from "next/font/google";
import ThemeProvider from "@/components/ThemeProvider";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["300", "400", "600", "700"],
});

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["400", "700"],
  style: ["normal", "italic"],
});

// Used by the Bengali guest-list ledger page (admin) — printed, traditional look.
const notoSerifBengali = Noto_Serif_Bengali({
  variable: "--font-noto-serif-bengali",
  subsets: ["bengali"],
  weight: ["700"],
});

const hindSiliguri = Hind_Siliguri({
  variable: "--font-hind-siliguri",
  subsets: ["bengali"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Rocky & Swarupa | The Union",
  description: "Join us as we celebrate the union of Rocky Karmakar and Swarupa Sarkar. November 25-27, 2026, West Bengal.",
  keywords: ["wedding", "Rocky", "Swarupa", "wedding invitation", "West Bengal"],
  authors: [{ name: "Rocky & Swarupa" }],
  openGraph: {
    title: "Rocky & Swarupa | The Union",
    description: "Join us as we celebrate our wedding",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${inter.variable} ${playfair.variable} ${notoSerifBengali.variable} ${hindSiliguri.variable} antialiased`}
      >
        <ThemeProvider>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
