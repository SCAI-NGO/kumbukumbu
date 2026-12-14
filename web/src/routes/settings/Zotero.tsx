// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useConnectZotero, useDisconnectZotero, useZoteroAccount } from "../../zotero/api";
import { Section } from "./Section";

const KEY_PAGE = "https://www.zotero.org/settings/security#applications";
const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;

/**
 * External › Zotero (Zotero items design §5.1): her read-only key, checked by the server and never shown again; once
 * connected, the account, the libraries it reaches and its access, with what is lost or unneeded. Where the server
 * switched Zotero off (§5.2) and she has a key stored, only Disconnect, so that she can still have it forgotten.
 */
export default function Zotero() {
  const { t } = useTranslation();
  const id = useId();
  const account = useZoteroAccount();
  const connect = useConnectZotero();
  const disconnect = useDisconnectZotero();
  const [key, setKey] = useState("");
  if (!account.data?.offered && !account.data?.connected) return null;
  const view = account.data;
  const disconnectButton = (
    <>
      {disconnect.isError && <FormError>{errorText(disconnect.error)}</FormError>}
      <div>
        <button type="button" disabled={disconnect.isPending} onClick={() => disconnect.mutate()} className={secondaryButtonClass}>
          {t("settings.zotero.disconnect")}
        </button>
      </div>
    </>
  );
  if (!view.offered) {
    return (
      <Section title={t("settings.zotero.title")}>
        <p className="text-text-body">{t("settings.zotero.off")}</p>
        {disconnectButton}
      </Section>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (key.trim()) connect.mutate(key.trim(), { onSuccess: () => setKey("") });
  };

  return (
    <Section title={t("settings.zotero.title")}>
      <p className="text-text-body">{t("settings.zotero.intro")}</p>
      <p>
        <a href={KEY_PAGE} target="_blank" rel="noopener noreferrer" className="text-accent underline">
          {t("settings.zotero.keyPage")}
        </a>
      </p>
      {view.connected ? (
        <div className="flex flex-col gap-2 rounded-[12px] border border-line p-4">
          <p className="font-medium text-text">{t("settings.zotero.connected", { username: view.username ?? "" })}</p>
          <p className="text-sm text-text-body">{t("settings.zotero.libraries", { names: (view.libraries ?? []).map((l) => l.name).join(", ") })}</p>
          <p className="text-sm text-text-body">{view.notes ? t("settings.zotero.accessNotes") : t("settings.zotero.accessLibrary")}</p>
          {view.write && <p className="text-sm text-warning">{t("settings.zotero.writes")}</p>}
          {!view.notes && <p className="text-sm text-warning">{t("settings.zotero.noNotes")}</p>}
          {disconnectButton}
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-key`} className={labelClass}>
              {t("settings.zotero.key")}
            </label>
            <input
              id={`${id}-key`}
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              data-1p-ignore="true"
              data-lpignore="true"
              data-bwignore="true"
              className={`${inputClass} font-mono`}
            />
          </div>
          {connect.isError && <FormError>{errorText(connect.error)}</FormError>}
          <div>
            <button type="submit" disabled={connect.isPending || !key.trim()} className={accentButtonClass}>
              {t("settings.zotero.connect")}
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}
