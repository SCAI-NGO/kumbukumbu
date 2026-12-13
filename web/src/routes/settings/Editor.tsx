// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { setAutoRefresh, storedAutoRefresh } from "../../note/autoRefresh";
import { Section } from "./Section";

/** Settings › Editor (UX package spec §11.1): changes made elsewhere for now; the editor's own settings follow with 1.0.0. */
export default function Editor() {
  return (
    <>
      <ElsewhereSection />
    </>
  );
}

/** The person's on every device (settings/account.ts): Write mode is never refreshed by itself, whatever is chosen here. */
function ElsewhereSection() {
  const { t } = useTranslation();
  const id = useId();
  const [on, setOn] = useState(storedAutoRefresh);
  return (
    <Section title={t("settings.editor.title")}>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-text">
        <input
          type="checkbox"
          checked={on}
          aria-describedby={`${id}-what`}
          onChange={(e) => {
            setOn(e.target.checked);
            setAutoRefresh(e.target.checked);
          }}
          className="mt-0.5 size-5 shrink-0 accent-accent"
        />
        {t("settings.editor.refresh")}
      </label>
      <p id={`${id}-what`} className="text-sm text-text-body">
        {t("settings.editor.what")}
      </p>
    </Section>
  );
}
