// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { withdrawnSentence } from "../api/sharing";
import { FormError, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { PasswordField } from "../components/PasswordField";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { contact } from "../offline/mode";

/** What loses access is listed first; only then is the password asked. The answer waits for the vault to be done. */
export default function RekeyVaultDialog({ vault, onDone, onClose }: { vault: string; onDone(message: string): void; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLFormElement>(onClose);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const [password, setPassword] = useState("");
  const access = useQuery({
    queryKey: ["vault-access", vault],
    queryFn: () => call(api.GET("/api/vaults/{vault}/access", { params: { path: { vault } } })),
    // Always as it is now: a key made a moment ago must be on the list.
    staleTime: 0,
    gcTime: 0,
  });
  const rekey = useMutation({
    mutationFn: () => call(api.POST("/api/vaults/{vault}/rekey", { params: { path: { vault } }, body: { password } })),
    onSuccess: async (view) => {
      setPassword("");
      const keys = Number(view.revokedApiKeys);
      const apps = Number(view.disconnectedApps);
      const shares = Number(view.revokedShares ?? 0);
      const n = (count: number) => ({ count, n: count.toLocaleString(formatLocale()) });
      onDone(
        (keys + apps === 0
          ? t("vaults.rekey.done", { vault })
          : t("vaults.rekey.doneLost", { vault, keys: t("vaults.rekey.keys", n(keys)), apps: t("vaults.rekey.apps", n(apps)) })) +
          (shares === 0 ? "" : ` ${t("vaults.rekey.shares", n(shares))}`) +
          withdrawnSentence(view),
      );
      await Promise.all(["vaults", "keys", "connections", "dav-shares"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
      // The vault's tag changed: the copy here brings that vault in line now, while online.
      void contact();
      onClose();
    },
  });
  const lists = access.data;
  // Members' keys and apps lose the vault too; the owner sees their names under Access already.
  const membersWith = lists?.members.filter((m) => m.credentials.length > 0) ?? [];
  const nothing = lists && lists.apiKeys.length === 0 && lists.connections.length === 0 && lists.shares.length === 0 && membersWith.length === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <form
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-busy={rekey.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          if (lists && password) rekey.mutate();
        }}
        className="flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {t("vaults.rekey.title", { vault })}
        </h2>
        <p className="text-text-body">{t("vaults.rekey.lead")}</p>
        {access.isPending && <p className="text-muted">{t("vaults.rekey.looking")}</p>}
        {access.isError && <FormError>{errorText(access.error)}</FormError>}
        {nothing && <p className="text-text-body">{t("vaults.rekey.nothing")}</p>}
        {lists && lists.apiKeys.length > 0 && <Losing title={t("vaults.rekey.apiKeys")} names={lists.apiKeys} />}
        {lists && lists.connections.length > 0 && <Losing title={t("vaults.rekey.connectedApps")} names={lists.connections} />}
        {lists && lists.shares.length > 0 && <Losing title={t("vaults.rekey.webdavShares")} names={lists.shares} />}
        {membersWith.length > 0 && <Losing title={t("vaults.rekey.members")} names={membersWith.map((m) => `${m.label}: ${m.credentials.map((c) => c.name).join(", ")}`)} />}
        {lists && <PasswordField label={t("vaults.rekey.password")} value={password} onChange={setPassword} autoComplete="current-password" />}
        {rekey.isPending && <p className="text-muted">{t("vaults.rekey.pending")}</p>}
        {rekey.isError && <FormError>{errorText(rekey.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={!lists || !password || rekey.isPending} className={`${primaryButtonClass} flex-1`}>
            {t("vaults.rekey.confirm")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** One kind of what loses access, by name. */
function Losing({ title, names }: { title: string; names: string[] }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <h3 id={id} className={labelClass}>
        {title}
      </h3>
      <ul aria-labelledby={id} className="list-disc pl-5 text-text">
        {names.map((name) => (
          <li key={name} className="break-words">
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}
