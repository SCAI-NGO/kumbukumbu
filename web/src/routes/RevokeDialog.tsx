// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import type { components } from "../api/schema";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";

type ApiKey = components["schemas"]["ApiKeyView"];
type DavShare = components["schemas"]["DavShareView"];

/** "Revoke this key?" or "… this share?": Escape cancels. Whatever uses it stops working at once. */
export default function RevokeDialog(props: ({ apiKey: ApiKey; share?: never } | { share: DavShare; apiKey?: never }) & { onClose(): void }) {
  const { apiKey, share, onClose } = props;
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const revoke = useMutation({
    mutationFn: () =>
      share
        ? call(api.DELETE("/api/dav-shares/{id}", { params: { path: { id: share.id } } }))
        : call(api.DELETE("/api/keys/{id}", { params: { path: { id: apiKey.id } } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [share ? "dav-shares" : "keys"] });
      onClose();
    },
  });
  const consequence = share
    ? t("routes.revoke.share")
    : apiKey.kind === "device"
      ? t("routes.revoke.device")
      : t("routes.revoke.key");

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {t("routes.revoke.title", { name: share ? share.label : apiKey.name })}
        </h2>
        <p className="text-text-body">
          {consequence} {t("routes.revoke.final")}
        </p>
        {revoke.isError && <FormError>{errorText(revoke.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate()} className={`${primaryButtonClass} flex-1`}>
            {t("routes.revoke.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
