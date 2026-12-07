// SPDX-License-Identifier: AGPL-3.0-or-later
// The devices that keep an offline copy of the user's notes, as rows with Rename… and "Remove offline copy…" in their ⋯
// (design §3a, §4.4; UX package spec §11.5): in Settings, This device, and right after a password change, as a copy
// elsewhere still opens with the old password.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OfflineError, RejectedError } from "eidolon-core/engine/ports";
import type { TFunction } from "i18next";
import { MonitorSmartphone, Pencil, Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import type { DataItem } from "../../components/list/items";
import ListView from "../../components/list/ListView";
import { PasswordField } from "../../components/PasswordField";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale, i18n } from "../../i18n/i18n";
import { ago } from "../../note/AgentBanner";
import { listDeviceCopies, needsPassword, removeDeviceCopy, renameDeviceCopy, type DeviceCopy } from "../../offline/slots";

/** The store's and the slots' errors are the core's, not HttpError: their sentences are shown as errorText shows the API's. */
export function failureText(e: unknown): string {
  if (e instanceof RejectedError) return e.message;
  if (e instanceof OfflineError) return i18n.t("settings.deviceCopies.unreachable");
  return errorText(e);
}

/** "3 changes", for a sentence of its own; called while a component renders. */
export const changes = (n: number) => i18n.t("settings.deviceCopies.changes", { count: n, n: n.toLocaleString(formatLocale()) });

/** The list, and its dialogs; `othersOnly` leaves this browser's own copy out. */
export function DeviceCopies(props: { othersOnly?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const devices = useQuery({ queryKey: ["offline-devices"], queryFn: listDeviceCopies });
  const [removing, setRemoving] = useState<DeviceCopy | null>(null);
  const [renaming, setRenaming] = useState<DeviceCopy | null>(null);
  const [password, setPassword] = useState("");
  const close = () => {
    setRemoving(null);
    setPassword("");
    remove.reset();
  };
  const remove = useMutation({
    mutationFn: (v: { id: string; password?: string }) => removeDeviceCopy(v.id, v.password),
    onSuccess: async () => {
      close();
      await queryClient.invalidateQueries({ queryKey: ["offline-devices"] });
    },
  });
  const shown = devices.data?.filter((d) => !props.othersOnly || !d.current) ?? [];
  const withPassword = removing !== null && needsPassword(removing);
  const items = shown.map(
    (d): DataItem => ({
      id: d.id,
      icon: MonitorSmartphone,
      title: d.label,
      meta: deviceDetail(t, d),
      actions: [
        { label: t("settings.deviceCopies.rename"), icon: Pencil, group: "organise", onSelect: () => setRenaming(d) },
        // This browser's own copy goes under "Remove the copy from this device", which counts what it hasn't uploaded.
        ...(d.current ? [] : [{ label: t("settings.deviceCopies.removeCopy"), icon: Trash2, group: "danger", danger: true, onSelect: () => setRemoving(d) }]),
      ],
    }),
  );
  return (
    <>
      {devices.isError && <p className="text-muted">{t("settings.deviceCopies.needsConnection")}</p>}
      <ListView
        title={t("settings.deviceCopies.title")}
        things={t("settings.deviceCopies.things")}
        items={items}
        searchFrom={8}
        empty={!devices.data ? "" : props.othersOnly ? t("settings.deviceCopies.emptyOthers") : t("settings.deviceCopies.empty")}
      />
      {renaming && (
        <RenameDialog
          device={renaming}
          onClose={() => setRenaming(null)}
          onRenamed={() => queryClient.invalidateQueries({ queryKey: ["offline-devices"] })}
        />
      )}
      {removing && (
        <Confirm
          title={t("settings.deviceCopies.removeTitle", { device: removing.label })}
          text={removalText(t, removing)}
          action={t("common.remove")}
          busy={remove.isPending || (withPassword && password === "")}
          error={remove.isError ? failureText(remove.error) : null}
          onConfirm={() => remove.mutate({ id: removing.id, ...(withPassword ? { password } : {}) })}
          onClose={close}
        >
          {withPassword && <PasswordField label={t("settings.deviceCopies.yourPassword")} value={password} onChange={setPassword} autoComplete="current-password" />}
        </Confirm>
      )}
    </>
  );
}

/** A device's name in the list, as the board renames a column; the copy on that device stays as it is. */
function RenameDialog({ device, onClose, onRenamed }: { device: DeviceCopy; onClose(): void; onRenamed(): Promise<unknown> }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const [name, setName] = useState(device.label);
  const to = name.trim();
  const ready = to !== "" && to !== device.label;
  const rename = useMutation({
    mutationFn: () => renameDeviceCopy(device.id, to),
    onSuccess: async () => {
      await onRenamed();
      onClose();
    },
  });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) rename.mutate();
        }}
        className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {t("settings.deviceCopies.renameTitle", { device: device.label })}
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t("settings.deviceCopies.newName")}
          </label>
          <input
            id={`${id}-name`}
            data-autofocus
            value={name}
            maxLength={64}
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
              rename.reset();
            }}
            className={inputClass}
          />
        </div>
        {rename.isError && <FormError>{failureText(rename.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={!ready || rename.isPending} className={`${primaryButtonClass} flex-1`}>
            {t("common.rename")}
          </button>
        </div>
      </form>
    </div>
  );
}

function removalText(t: TFunction, d: DeviceCopy): string {
  const lost = d.waiting !== null && d.waiting > 0
    ? t("settings.deviceCopies.lost", { count: d.waiting, n: d.waiting.toLocaleString(formatLocale()) })
    : d.waiting === null || d.contactAt === null
      ? t("settings.deviceCopies.lostUnknown")
      : t("settings.deviceCopies.lostNothing");
  return [lost, t("settings.deviceCopies.goes"), ...(needsPassword(d) ? [t("settings.deviceCopies.enterPassword")] : [])].join(" ");
}

/** "This device", or "last online 3 days ago · had 2 changes waiting". */
function deviceDetail(t: TFunction, d: DeviceCopy): string {
  const parts: string[] = [
    d.current
      ? t("settings.deviceCopies.thisDevice")
      : d.contactAt
        ? t("settings.deviceCopies.lastOnline", { ago: ago(d.contactAt) })
        : t("settings.deviceCopies.setUp", { ago: ago(d.createdAt) }),
  ];
  if (!d.current && d.waiting !== null && d.waiting > 0)
    parts.push(t("settings.deviceCopies.hadWaiting", { count: d.waiting, n: d.waiting.toLocaleString(formatLocale()) }));
  return parts.join(" · ");
}

export function Confirm(props: {
  title: string; text: ReactNode; action: string; busy: boolean; error: string | null; onConfirm(): void; onClose(): void; children?: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(props.onClose);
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
          {props.title}
        </h2>
        <p className="text-text-body">{props.text}</p>
        {props.children}
        {props.error && <FormError>{props.error}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={props.onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={props.busy} onClick={props.onConfirm} className={`${primaryButtonClass} flex-1`}>
            {props.action}
          </button>
        </div>
      </div>
    </div>
  );
}
