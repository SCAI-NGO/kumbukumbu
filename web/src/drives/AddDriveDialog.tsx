// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { driveErrorText } from "../api/drives";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import FolderPicker from "./FolderPicker";
import { cancelFlow, SignInWaiting, useNextcloudSignIn } from "./signIn";

/** A server Kumbu² reached: the connection the picker browses through, its host, and the name the drive defaults to. */
type Connected = { connection: string; host: string; name: string };

const hostOf = (address: string | null | undefined) => {
  try {
    return new URL(address ?? "").host;
  } catch {
    return "";
  }
};

/**
 * "Add a drive" (WebDAV drives design §3, §10): step 1 the server's address and Sign in with Nextcloud, the username and
 * app password below for any other WebDAV server; step 2 the folder picker and the drive's name. The server checks the
 * address and says why it refuses one; the browser holds the password only until Connect sends it.
 */
export default function AddDriveDialog({ onClose, onAdded }: { onClose(): void; onAdded(name: string): void }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLDivElement>(() => close());
  const [address, setAddress] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [connected, setConnected] = useState<Connected | null>(null);
  // A sign-in's flow, once it signed in, until its connection becomes a drive: closing the dialog before that ends it,
  // and the server revokes the app password it was granted (§3.4, step 7).
  const granted = useRef<string | null>(null);
  const signIn = useNextcloudSignIn((poll, flow) => {
    granted.current = flow;
    setConnected({ connection: poll.connection!, host: hostOf(poll.server), name: poll.name ?? "" });
  });
  useEffect(
    () => () => {
      if (granted.current) cancelFlow(granted.current);
    },
    [],
  );
  const close = () => {
    if (granted.current) cancelFlow(granted.current);
    granted.current = null;
    onClose();
  };
  const connect = useMutation({
    mutationFn: () => call(api.POST("/api/drives/connect", { body: { address: address.trim(), username: username.trim(), password } })),
    onSuccess: (c) => {
      setPassword("");
      setConnected({ connection: c.connection, host: hostOf(c.server), name: c.name });
    },
  });
  const error = signIn.error ?? connect.error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    signIn.reset();
    connect.mutate();
  };
  const startSignIn = () => {
    connect.reset();
    void signIn.start(() => call(api.POST("/api/drives/nextcloud", { body: { address: address.trim() } })));
  };
  const add = async (picks: string[], name: string) => {
    const vault = await call(api.POST("/api/drives", { body: { connection: connected!.connection, name: name || null, picks } }));
    granted.current = null;
    await queryClient.invalidateQueries({ queryKey: ["vaults"] });
    onAdded(vault.name);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/55 px-4 py-8 sm:py-12">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t("drives.add.title")}
        className="flex w-full max-w-3xl flex-col gap-4 rounded-[14px] border border-line bg-surface p-5 sm:p-6"
      >
        {connected ? (
          <FolderPicker target={{ connection: connected.connection }} host={connected.host} name={connected.name} onFinish={add} onCancel={close} />
        ) : (
          <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
            <p className="text-[0.8125rem] text-kind-drive">{t("drives.add.step1")}</p>
            <h2 className="text-[1.375rem] font-bold text-text">{t("drives.add.title")}</h2>
            <p className="text-text-body">{t("drives.add.lead")}</p>
            {signIn.waiting ? (
              <SignInWaiting loginUrl={signIn.waiting.loginUrl} onCancel={signIn.cancel} />
            ) : (
              <>
                {/* An example address, the same in every language: i18n-ignore */}
                <Field id={`${id}-address`} label={t("drives.add.address")} value={address} onChange={setAddress} type="url" placeholder="https://cloud.example.org" first />
                <button type="button" onClick={startSignIn} disabled={!address.trim() || signIn.starting} className={primaryButtonClass}>
                  {t("drives.add.signIn")}
                </button>
                <h3 className="mt-2 border-t border-line pt-4 font-medium text-text">{t("drives.add.manual")}</h3>
                <Field id={`${id}-username`} label={t("drives.add.username")} value={username} onChange={setUsername} />
                <Field id={`${id}-password`} label={t("drives.add.password")} value={password} onChange={setPassword} type="password" />
                <p className="text-sm text-muted">{t("drives.add.hint")}</p>
                {error != null && <FormError>{driveErrorText(error)}</FormError>}
                <div className="flex flex-wrap justify-end gap-3">
                  <button type="button" onClick={close} className={secondaryButtonClass}>
                    {t("common.cancel")}
                  </button>
                  <button type="submit" disabled={connect.isPending || !address.trim() || !username.trim() || !password} className={secondaryButtonClass}>
                    {t("drives.add.connect")}
                  </button>
                </div>
              </>
            )}
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A labelled field; an app password is typed into a field password managers leave alone, as it isn't Kumbu²'s. */
export function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  first,
}: {
  id: string;
  label: string;
  value: string;
  onChange(value: string): void;
  type?: "text" | "url" | "password";
  placeholder?: string;
  first?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        data-autofocus={first ? true : undefined}
        {...(type === "password" && { "data-bwignore": "true", "data-1p-ignore": "true", "data-lpignore": "true" })}
        className={inputClass}
      />
    </div>
  );
}
