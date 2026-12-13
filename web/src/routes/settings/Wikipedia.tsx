// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { FormError, secondaryButtonClass } from "../../components/form";
import LanguagePicker, { languageNamer } from "../../wikipedia/LanguagePicker";
import { useWikipediaAccount } from "../../wikipedia/api";
import { Section } from "./Section";

/** Settings › Wikipedia (mount vaults design §4.2): her languages, which hold for every Wikipedia vault action on every device. */
export default function Wikipedia() {
  const { t } = useTranslation();
  const account = useWikipediaAccount();
  const [picking, setPicking] = useState(false);
  const name = useMemo(languageNamer, []);
  const languages = account.data?.languages ?? null;
  return (
    <Section title={t("settings.wikipedia.title")}>
      {account.isError && <FormError>{errorText(account.error)}</FormError>}
      {account.data && (
        <>
          <p className="text-sm text-text-body">{t("settings.wikipedia.lead")}</p>
          <p className="text-text">{languages?.length ? t("settings.wikipedia.languages", { names: languages.map(name).join(", ") }) : t("settings.wikipedia.none")}</p>
          {/* What the server said of showing her articles again: the vault is read-only, or changed meanwhile. */}
          {account.data.note && (
            <p role="status" className="text-text">
              {account.data.note}
            </p>
          )}
          <div>
            <button type="button" onClick={() => setPicking(true)} className={secondaryButtonClass}>
              {t("settings.wikipedia.change")}
            </button>
          </div>
          {picking && <LanguagePicker languages={languages ?? []} known={account.data.known} onClose={() => setPicking(false)} />}
        </>
      )}
    </Section>
  );
}
