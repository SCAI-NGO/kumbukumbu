// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import Opening from "../components/Opening";
import { useLegal } from "./legal";
import LegalText from "./LegalText";

/**
 * `/legal`, signed in or not: the imprint and the privacy statement on a page of their own, which the sign-in and
 * join pages link to (`#imprint`, `#privacy`). Signed in, the same text is in Settings.
 */
export default function LegalPage() {
  const { t } = useTranslation();
  const legal = useLegal();
  const { hash } = useLocation();
  // A link to one of the two scrolls to it once the text is there; the router doesn't by itself.
  useEffect(() => {
    if (legal && hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
  }, [legal, hash]);

  if (legal === undefined) return <Opening />;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-4 py-10">
      <header className="flex items-baseline justify-between gap-4">
        <p className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-accent-text">Kumbu²</p>
        <Link to="/" className="flex min-h-11 items-center text-accent-text underline-offset-4 hover:underline">
          {t("legal.back")}
        </Link>
      </header>
      {legal ? <LegalText legal={legal} /> : <p className="text-text-body">{t("legal.none")}</p>}
    </main>
  );
}

/** Settings › Imprint & privacy: the same text, inside the app. */
export function LegalSettings() {
  const { t } = useTranslation();
  const legal = useLegal();
  if (legal === undefined) return null;
  return legal ? <LegalText legal={legal} /> : <p className="text-text-body">{t("legal.none")}</p>;
}
