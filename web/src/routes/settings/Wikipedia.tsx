// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { FormError, secondaryButtonClass } from "../../components/form";
import LanguagePicker, { languageNamer } from "../../wikipedia/LanguagePicker";
import { useWikipediaAccount } from "../../wikipedia/api";
import { Section } from "./Section";

/**
 * Settings › Wikipedia (external notes design §5.4): her languages, in her order, on every device. The first stored one is
 * the language she reads each article in; the vaults she is in store them at their next update.
 */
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
          <div>
            <button type="button" onClick={() => setPicking(true)} className={secondaryButtonClass}>
              {t("settings.wikipedia.change")}
            </button>
          </div>
          {picking && <LanguagePicker languages={languages ?? []} known={account.data.all} onClose={() => setPicking(false)} />}
        </>
      )}
    </Section>
  );
}
