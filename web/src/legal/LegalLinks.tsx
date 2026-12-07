// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useLegal } from "./legal";

/**
 * "Imprint · Privacy" under the sign-in and join forms (ADR 0092); nothing while the server shows neither. In a tab of
 * their own, so that what is typed, and an invitation's code, which the join page keeps only in its state, stay.
 */
export default function LegalLinks() {
  const { t } = useTranslation();
  const legal = useLegal();
  if (!legal) return null;
  const link = "flex min-h-11 items-center text-sm text-muted underline-offset-4 hover:text-text hover:underline";
  return (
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
  );
}
