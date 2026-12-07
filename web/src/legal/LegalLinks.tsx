// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useLegal } from "./legal";

/**
 * Under the sign-in and join forms (ADR 0092): why there is no cookie banner, true of every instance, so always shown;
 * then "Imprint · Privacy" where the server shows them. In a tab of their own, so that what is typed, and an
 * invitation's code, which the join page keeps only in its state, stay.
 */
export default function LegalLinks() {
  const { t } = useTranslation();
  const legal = useLegal();
  const link = "flex min-h-11 items-center text-sm text-muted underline-offset-4 hover:text-text hover:underline";
  return (
    <footer className="flex flex-col gap-1">
      <p className="text-sm text-muted">{t("legal.noBanner")}</p>
      {legal && (
        <nav aria-label={t("legal.label")} className="flex gap-4">
          {legal.imprint && (
            <a href="/legal#imprint" target="_blank" rel="noopener" className={link}>
              {t("legal.imprint")}
            </a>
          )}
          <a href="/legal#privacy" target="_blank" rel="noopener" className={link}>
            {t("legal.privacy")}
          </a>
        </nav>
      )}
    </footer>
  );
}
