// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, EyeOff, Fingerprint, KeyRound, Lock, Monitor, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { useVaults } from "../../api/notes";
import { usePreferences } from "../../attachments/downloadFiles";
import ConfirmTyped from "../../components/ConfirmTyped";
import { dangerButtonClass, dangerGhostButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import { StatusPill } from "../../components/list/ListRow";
import ListView from "../../components/list/ListView";
import { PasswordField } from "../../components/PasswordField";
import { RecoveryKeyReveal } from "../../components/RecoveryKeyReveal";
import { useMarkDiscreet } from "../../discreet/api";
import SetPinDialog from "../../discreet/SetPinDialog";
import { useDiscreet } from "../../discreet/state";
import { ago } from "../../note/AgentBanner";
import { date } from "../dates";
import ChangePasswordDialog from "./ChangePasswordDialog";
import { Confirm, plural } from "./DeviceCopies";
import { goneThroughText, mayHaveGoneThrough, useReencrypt } from "./reencrypt";
import { Row, rowButtonClass, RowDialog } from "./Row";
import { Done } from "./Section";

/** When the password was set and the recovery key made: dates, never either. */
const useCredentials = () => useQuery({ queryKey: ["credentials"], queryFn: () => call(api.GET("/api/account/credentials")) });

export function PasswordRow() {
  const credentials = useCredentials();
  const [changing, setChanging] = useState(false);
  const changed = credentials.data?.passwordChangedAt;
  return (
    <Row
      icon={Lock}
      title="Password"
      status={changed ? `Last changed ${date(changed)}` : undefined}
      action={
        <button type="button" onClick={() => setChanging(true)} className={rowButtonClass}>
          Change password…
        </button>
      }
    >
      {changing && <ChangePasswordDialog onClose={() => setChanging(false)} />}
    </Row>
  );
}

export function PasskeysRow() {
  return <Row icon={Fingerprint} title="Passkeys" later status="Sign in with your device's lock instead of a password." />;
}

/** A session within the last few minutes is in use now: its last use is kept to the minute. */
const ACTIVE_NOW_MS = 5 * 60_000;

const activeText = (iso: string, now = Date.now()) => (now - Date.parse(iso) < ACTIVE_NOW_MS ? "active now" : `last active ${ago(iso, now)}`);

/**
 * The signed-in sessions as rows (UX package spec §11.9): the device, when it was last active, "This device" for this
 * one, and "Sign out" for every other. This one signs out from the account menu, which asks about the copy here.
 */
export function SessionsList() {
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => call(api.GET("/api/sessions")) });
  const [confirming, setConfirming] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sessions"] });
  const endOne = useMutation({ mutationFn: (id: string) => call(api.POST("/api/sessions/{id}/end", { params: { path: { id } } })), onSettled: refresh });
  const endOthers = useMutation({
    mutationFn: () => call(api.POST("/api/sessions/end-others")),
    onSuccess: () => setConfirming(false),
    onSettled: refresh,
  });
  const others = sessions.data?.filter((s) => !s.current).length ?? 0;
  const items = (sessions.data ?? []).map(
    (s): DataItem => ({
      id: s.id,
      icon: Monitor,
      title: s.device ?? "A browser",
      meta: activeText(s.lastActiveAt),
      // Not a status to filter by: there is one such session, and it is this one.
      badge: s.current ? <StatusPill label="This device" tone="neutral" /> : undefined,
      primaryAction: s.current ? undefined : { label: "Sign out", disabled: endOne.isPending, onSelect: () => endOne.mutate(s.id) },
    }),
  );
  return (
    <>
      <ListView
        title="Sessions"
        things="sessions"
        items={items}
        searchFrom={8}
        empty={sessions.data ? "No session is signed in." : ""}
        action={
          others > 0 && (
            <button type="button" onClick={() => (endOthers.reset(), setConfirming(true))} className={rowButtonClass}>
              Sign out all others…
            </button>
          )
        }
      />
      {sessions.isError && <FormError>{errorText(sessions.error)}</FormError>}
      {endOne.isError && <FormError>{errorText(endOne.error)}</FormError>}
      {endOthers.isSuccess && (
        <Done>Every other session has ended. Every other device's offline copy stays until you remove it in Settings, This device.</Done>
      )}
      {confirming && (
        <Confirm
          title="Sign out every other session?"
          text="Every other browser signed in to your account signs out at once. This one stays, and so does each device's offline copy, until you remove it in Settings, This device."
          action={`Sign out ${plural(others, "session", "sessions")}`}
          busy={endOthers.isPending}
          error={endOthers.isError ? errorText(endOthers.error) : null}
          onConfirm={() => endOthers.mutate()}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export function RecoveryRow() {
  const credentials = useCredentials();
  const [making, setMaking] = useState(false);
  const [replaced, setReplaced] = useState(false);
  const made = credentials.data?.recoveryKeyMadeAt;
  return (
    <Row
      icon={KeyRound}
      title="Recovery key"
      status={`${made ? `Made ${date(made)}. ` : ""}A new one replaces it at once.`}
      action={
        <button type="button" onClick={() => (setReplaced(false), setMaking(true))} className={rowButtonClass}>
          Make a new one…
        </button>
      }
    >
      {replaced && <Done>Your new recovery key is in place; the old one no longer works.</Done>}
      {making && (
        <RecoveryKeyDialog
          onClose={() => setMaking(false)}
          onDone={() => {
            setMaking(false);
            setReplaced(true);
          }}
        />
      )}
    </Row>
  );
}

function RecoveryKeyDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  // The new key lives here, in component state only, until the reveal is done.
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const regenerate = useMutation({
    mutationFn: () => call(api.POST("/api/recovery-key", { body: { currentPassword: password } })),
    // The result carries the recovery key: it goes into component state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: (view) => {
      setPassword("");
      setRecoveryKey(view.recoveryKey);
      void queryClient.invalidateQueries({ queryKey: ["credentials"] });
    },
  });
  if (recoveryKey)
    return (
      // Shown once: neither Esc nor Cancel closes the dialog before it is stored.
      <RowDialog title="Your new recovery key" onSubmit={() => {}}>
        <RecoveryKeyReveal
          value={recoveryKey}
          onContinue={() => {
            regenerate.reset();
            setRecoveryKey(null);
            onDone();
          }}
        />
      </RowDialog>
    );
  return (
    <RowDialog title="Make a new recovery key" onSubmit={() => password && !regenerate.isPending && regenerate.mutate()} onClose={onClose} busy={regenerate.isPending}>
      <p className="text-text-body">A new recovery key replaces your current one: the old one stops working at once. It is shown only once.</p>
      <PasswordField label="Current password" value={password} onChange={setPassword} autoComplete="current-password" />
      {regenerate.isError && <FormError>{errorText(regenerate.error)}</FormError>}
      <div className="flex gap-3">
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          Cancel
        </button>
        <button type="submit" disabled={regenerate.isPending || !password} className={`${primaryButtonClass} flex-1`}>
          Make a new one
        </button>
      </div>
    </RowDialog>
  );
}

export function ReencryptRow() {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <Row
      icon={ShieldAlert}
      title="Re-encrypt all my vaults"
      danger
      status={
        <>
          New keys for your account and every vault. One vault only: <Link to="/settings/vaults" className="text-accent-text underline underline-offset-2">its page</Link> ›
          Danger.
        </>
      }
      action={
        <button type="button" onClick={() => (setDone(false), setAsking(true))} className={dangerGhostButtonClass}>
          Re-encrypt…
        </button>
      }
    >
      {done && <Done>Your vaults are being re-encrypted with new keys, and your new recovery key is in place. The vault list shows each until it is done.</Done>}
      {asking && (
        <ReencryptDialog
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            setDone(true);
          }}
        />
      )}
    </Row>
  );
}

function ReencryptDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const [password, setPassword] = useState("");
  // As for a new recovery key: the key lives in component state only, until the reveal is done.
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const { reencrypt, letSessionGo } = useReencrypt((key) => {
    setPassword("");
    setRecoveryKey(key);
  });
  if (recoveryKey)
    return (
      <RowDialog title="Your vaults have new keys" onSubmit={() => {}}>
        <RecoveryKeyReveal
          value={recoveryKey}
          onContinue={() => {
            reencrypt.reset();
            setRecoveryKey(null);
            letSessionGo();
            onDone();
          }}
        />
      </RowDialog>
    );
  return (
    <RowDialog
      title="Re-encrypt all my vaults?"
      alert
      onSubmit={() => password && !reencrypt.isPending && reencrypt.mutate(password)}
      onClose={reencrypt.isPending ? undefined : onClose}
      busy={reencrypt.isPending}
    >
      <p className="text-text-body">
        New keys for your account and every vault. API keys, connected apps and WebDAV shares lose access and need to be set up or reconnected; you get a
        new recovery key. If you think your password leaked, change it too.
      </p>
      <PasswordField label="Current password" value={password} onChange={setPassword} autoComplete="current-password" />
      {reencrypt.isError && (
        <FormError>
          {errorText(reencrypt.error)}
          {mayHaveGoneThrough(reencrypt.error) && goneThroughText}
        </FormError>
      )}
      <div className="flex gap-3">
        <button type="button" disabled={reencrypt.isPending} onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          Cancel
        </button>
        <button type="submit" disabled={reencrypt.isPending || !password} className={`${dangerButtonClass} flex-1`}>
          {reencrypt.isPending ? "Re-encrypting…" : "Re-encrypt all my vaults"}
        </button>
      </div>
    </RowDialog>
  );
}

/**
 * The same for everyone (discreet spec §3.1), so that it tells nobody whether a PIN or discreet vaults exist: the way
 * to set or change the PIN, and no "PIN set" pill. Only while the discreet vaults are shown, a switch per vault marks
 * it, the vault Skills excepted.
 */
export function DiscreetRow() {
  const [setting, setSetting] = useState(false);
  const [set, setSet] = useState(false);
  const revealed = useDiscreet((s) => s.revealed);
  const { hash } = useLocation();
  const row = useRef<HTMLDivElement>(null);
  // More vaults… links here (`/settings/account/privacy#discreet-vaults`), as the install hint does to its section.
  useEffect(() => {
    if (hash === "#discreet-vaults") row.current?.scrollIntoView?.({ block: "start" });
  }, [hash]);
  return (
    <div ref={row}>
      <Row
        icon={EyeOff}
        title="Discreet vaults"
        anchor="discreet-vaults"
        status="A PIN of its own shows the vaults you marked as discreet, from More vaults… in the vault menu, for the time you choose. Agents, synced devices, keys, WebDAV and connections see them as before."
        action={
          <button
            type="button"
            onClick={() => {
              setSet(false);
              setSetting(true);
            }}
            className={rowButtonClass}
          >
            Set or change PIN…
          </button>
        }
      >
        {revealed && <DiscreetSwitches />}
        {set && <Done>The PIN is set.</Done>}
        {setting && (
          <SetPinDialog
            onDone={() => {
              setSetting(false);
              setSet(true);
            }}
            onClose={() => setSetting(false)}
          />
        )}
      </Row>
    </div>
  );
}

/** A switch per vault, while the mode is on; a vault marked now stays shown until it ends. */
function DiscreetSwitches() {
  const vaults = useVaults();
  const mark = useMarkDiscreet();
  const listed = vaults.data?.filter((v) => v.kind !== "skills") ?? [];
  return (
    <>
      <p className="text-text-body">Marked vaults stay shown until discreet mode ends.</p>
      {listed.length > 0 && (
        <ul aria-label="Discreet vaults" className="flex flex-col gap-1">
          {listed.map((vault) => (
            <li key={vault.name}>
              <label className="flex min-h-11 items-center gap-3 text-text">
                <span className="min-w-0 flex-1 break-words">{vault.name}</span>
                <span className="text-sm text-muted" aria-hidden>
                  Discreet
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Discreet: ${vault.name}`}
                  checked={!!vault.discreet}
                  disabled={mark.isPending}
                  onChange={(e) => mark.mutate({ vault: vault.name, discreet: e.target.checked })}
                  className="size-5 shrink-0 accent-discreet"
                />
              </label>
            </li>
          ))}
        </ul>
      )}
      {mark.isError && <FormError>{errorText(mark.error)}</FormError>}
    </>
  );
}

const DOWNLOADS = "Ask for my password before downloading several files";

/**
 * Whether several files downloaded at once (the gallery's ZIP) need the password, as an export does. On by default;
 * turning it off takes the password (a stolen session alone can't), turning it back on none. One file never needs it.
 */
export function DownloadsRow() {
  const queryClient = useQueryClient();
  const preferences = usePreferences();
  const [asking, setAsking] = useState(false);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const [password, setPassword] = useState("");
  const set = useMutation({
    mutationFn: (ask: boolean) =>
      call(api.PUT("/api/account/preferences", { body: ask ? { askPasswordForDownloads: true } : { askPasswordForDownloads: false, password } })),
    onSuccess: (view) => {
      queryClient.setQueryData(["preferences"], view);
      setPassword("");
      setAsking(false);
    },
  });
  const on = preferences.data?.askPasswordForDownloads ?? true;
  const close = () => {
    set.reset();
    setPassword("");
    setAsking(false);
  };

  return (
    <Row
      icon={Download}
      title={DOWNLOADS}
      status="Several images or PDFs from the gallery come as one ZIP, outside Kumbu²'s encryption. A single file never asks."
      action={
        <input
          type="checkbox"
          role="switch"
          aria-label={DOWNLOADS}
          checked={on}
          disabled={!preferences.data || set.isPending}
          onChange={(e) => (e.target.checked ? set.mutate(true) : setAsking(true))}
          className="size-5 flex-none accent-accent"
        />
      }
    >
      {preferences.isError && <FormError>{errorText(preferences.error)}</FormError>}
      {set.isError && !asking && <FormError>{errorText(set.error)}</FormError>}
      {asking && (
        <ConfirmTyped
          title="Download several files without the password?"
          text="Anyone with this session could then take many files at once. Your password confirms it."
          action="Turn off"
          pending={set.isPending}
          error={set.isError ? errorText(set.error) : null}
          password={password}
          onPasswordChange={setPassword}
          onConfirm={() => set.mutate(false)}
          onClose={close}
        />
      )}
    </Row>
  );
}
