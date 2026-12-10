import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LintelFi — Policy-Enforced Smart Treasury on Cardano",
  description:
    "Business and DAO smart treasury on Cardano with on-chain rolling spend caps, cryptographic allowlists, verifiable NFT invoice batch settlement, and continuous payroll streaming.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans min-h-screen antialiased">{children}</body>
    </html>
  );
}
