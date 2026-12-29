import type { Metadata } from "next";
import MaskingClient from "./masking-client";

export const metadata: Metadata = {
  title: "ファイル内の個人情報をマスキング",
  description: "文章やファイルに含まれる個人情報をSensitive Data Protectionで検出し、マスキングする専用ページです。",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    noimageindex: true,
    googleBot: {
      index: false,
      follow: false,
      noarchive: true,
      nosnippet: true,
      noimageindex: true,
    },
  },
};

export default function MaskingPage() {
  return <MaskingClient />;
}
