import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GreenMart | Thực phẩm tươi mỗi ngày",
  description: "Chọn thực phẩm sạch, tươi ngon cho bữa cơm gia đình.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
