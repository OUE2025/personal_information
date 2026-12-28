"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

export function SiteFooterLinks({ standalone = false }: { standalone?: boolean }) {
  const pathname = usePathname();
  const returnTo = encodeURIComponent(pathname || "/");

  return (
    <nav className="site-footer-links" aria-label="フッター">
      {!standalone && (
        <>
          <Link href={`/privacy-policy?returnTo=${returnTo}`}>プライバシーポリシー</Link>
          <Link href={`/terms-of-service?returnTo=${returnTo}`}>利用規約</Link>
        </>
      )}
    </nav>
  );
}

export function ReturnToPreviousPage() {
  const router = useRouter();

  function returnToSource() {
    const requestedPath = new URLSearchParams(window.location.search).get("returnTo");
    const safePath = requestedPath?.startsWith("/") && !requestedPath.startsWith("//")
      ? requestedPath
      : "/";
    router.push(safePath);
  }

  return (
    <button className="site-return-button" type="button" onClick={returnToSource}>
      ← 移動元のページに戻る
    </button>
  );
}
