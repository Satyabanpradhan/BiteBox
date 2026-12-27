import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bite Box | Local food, delivered better",
  description: "Find nearby restaurants, compare clear prices, and order your favourites with Bite Box.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
