// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings › This device (offline mode design §3a, "Settings, Offline"; UX package spec §11.5): only what belongs to the
// device, a tab each: Overview (the browser's storage, and where the rest is), Offline (the copy on this device and
// whether new vaults come into it), Attachments (their budget, and what is kept offline whole), Devices (those with a
// copy) and Danger (removing this one's). Which vaults it keeps is each vault page's choice.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { attachmentsUsed, BUDGETS } from "eidolon-core/store/choice";
import type { SealedMirror } from "eidolon-core/store/mirror";
import { useEffect, useId, useReducer, useState } from "react";
import { Link } from "react-router-dom";
import { errorText } from "../../api/error-text";
import { useVaults } from "../../api/notes";
import { storageText } from "../../api/storage";
import ConfirmTyped from "../../components/ConfirmTyped";
import { FormError, inputClass, secondaryButtonClass } from "../../components/form";
import { useOfflineCopy } from "../../offline/copy";
import { chooseOffline } from "../../offline/engines";
import { keepNewVaults } from "../../offline/onDevice";
import { storageUse } from "../../offline/ports";
import { listDeviceCopies } from "../../offline/slots";
import { NEEDS_CONNECTION, openCopy, switchCutShort, useOffline } from "../../offline/mode";
import { turnOff, turnOn } from "../../offline/turnOn";
import { useSession } from "../../state/session";
import { isStandalone } from "../../update/InstallHint";
import { changes, Confirm, DeviceCopies, failureText, plural } from "./DeviceCopies";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import { Section } from "./Section";

/** The copy changes under the page (downloads, other tabs): read again every second while it is open. */
function useEverySecond(on: boolean) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [on]);
}

/** Changes the choice and shows it at once, rather than at the next second. */
function useChoose(mirror: SealedMirror) {
  const [, shown] = useReducer((n: number) => n + 1, 0);
  return (change: Parameters<typeof chooseOffline>[1]) => chooseOffline(mirror, change).finally(shown);
}

export default function Offline() {
  const user = useSession((s) => s.user);
  const header = useOfflineCopy((s) => s.header);
  const mirror = useOfflineCopy((s) => s.mirror);
  const open = mirror !== null && !mirror.locked ? mirror : null;
  useEverySecond(open !== null);
  // A copy kept from an earlier visit opens with the slot's key: signed in, nothing to ask.
  useEffect(() => {
    if (user && header === null) void openCopy(user.id).catch(() => {});
  }, [user, header]);
  // A tab each (fixes after 0.9.0-pre.1), as the vault page: one page was too long to find a setting in. They need no
  // connection, as the page didn't: offline, this is the one settings page that works.
  const tabs: RouteTab[] = [
    { id: "overview", label: "Overview", panel: () => <OverviewTab mirror={open} /> },
    { id: "offline", label: "Offline", panel: () => <KeepSection mirror={open} /> },
    {
      id: "attachments",
      label: "Attachments",
      panel: () => (
        <>
          <AttachmentsSection mirror={open} />
          {open && <KeptSection mirror={open} />}
        </>
      ),
    },
    // "Devices", not "Other devices": the list has this device's own row too.
    { id: "devices", label: "Devices", panel: () => <DevicesSection /> },
    { id: "danger", label: "Danger", danger: true, panel: () => <RemoveSection mirror={open} /> },
  ];
  return <RouteTabs label="This device" base="/settings/this-device" tabs={tabs} />;
}

/**
 * Overview, as a vault page's: the browser's storage as tiles, as it concerns the whole device rather than one tab, then a
 * line on each other tab with its state.
 */
function OverviewTab({ mirror }: { mirror: SealedMirror | null }) {
  const header = useOfflineCopy((s) => s.header);
  const use = useQuery({ queryKey: ["offline-storage"], queryFn: storageUse, refetchInterval: 5000 });
  const devices = useQuery({ queryKey: ["offline-devices"], queryFn: listDeviceCopies });
  const tiles: [string, string][] = [
    ["Used", use.data?.usage != null ? storageText(use.data.usage) : "…"],
    ["Allowed", use.data?.quota != null ? `about ${storageText(use.data.quota)}` : "…"],
    // Only a copy is kept or removed.
    ...(header && use.data ? [["When space runs short", use.data.persisted ? "Kept" : "May be removed"] as [string, string]] : []),
  ];
  const lines: [string, string, string][] = [
    [
      "offline",
      "Offline",
      !header ? "Off: your notes open only while you're online." : mirror ? "On: your notes open here offline too." : "On: the copy opens when you sign in.",
    ],
    [
      "attachments",
      "Attachments",
      mirror
        ? `${storageText(mirror.choice.budget)} for opened ones; ${storageText(attachmentsUsed(mirror.held()))} here.`
        : header
          ? "Kept with the copy, which opens when you sign in."
          : "Kept with the copy on this device, once it is on.",
    ],
    [
      "devices",
      "Devices",
      devices.data ? `${plural(devices.data.length, "device keeps", "devices keep")} a copy of your notes.` : devices.isError ? "The list needs a connection." : "…",
    ],
    ["danger", "Danger", "Remove the copy from this device."],
  ];
  return (
    <>
      <ul aria-label="This device at a glance" className={`grid grid-cols-1 gap-3 ${tiles.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {tiles.map(([label, value]) => (
          <li key={label} className="flex flex-col gap-1 rounded-[12px] border border-line bg-surface p-4">
            <span className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">{label}</span>
            <span className="text-[1.25rem] font-medium text-text">{value}</span>
          </li>
        ))}
      </ul>
      {header && isSafari() && !isStandalone() && (
        <p className="text-text-body">
          Safari removes the copy after 7 days without a visit. <Link to="/settings/about#install" className="text-accent underline">Add Kumbu² to your Home Screen</Link> to
          keep it.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {lines.map(([to, label, text]) => (
          <li key={to} className="text-text-body">
            <Link to={`/settings/this-device/${to}`} replace className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
              {label}
            </Link>
            {` · ${text}`}
          </li>
        ))}
      </ul>
    </>
  );
}

function KeepSection({ mirror }: { mirror: SealedMirror | null }) {
  const user = useSession((s) => s.user);
  const header = useOfflineCopy((s) => s.header);
  const [asking, setAsking] = useState<"on" | "off" | null>(null);
  const on = header !== null;
  const [cutShort, setCutShort] = useState(false);
  useEffect(() => {
    if (user === null || on) return setCutShort(false);
    let live = true;
    void switchCutShort(user.id).then((cut) => live && setCutShort(cut));
    return () => {
      live = false;
    };
  }, [user, on]);
  return (
    <Section title="Offline">
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1">Keep my notes on this device</span>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={!user && !on}
          onChange={() => setAsking(on ? "off" : "on")}
          className="size-5 shrink-0 accent-accent"
        />
      </label>
      <p className="text-text-body">
        Your notes stay readable and writable here when you're offline. The copy is sealed with your password: someone who finds the device can only try to guess
        it.
      </p>
      {mirror && <NewVaults mirror={mirror} />}
      {header && !mirror && <p className="text-muted">The copy on this device opens when you sign in.</p>}
      {cutShort && <p className="text-muted">Keeping your notes on this device didn't finish. Turn it on again.</p>}
      {asking === "on" && user && <TurnOnDialog user={user} onClose={() => setAsking(null)} />}
      {asking === "off" && header && <RemoveCopyDialog waiting={mirror?.waiting() ?? null} onClose={() => setAsking(null)} />}
    </Section>
  );
}

const UNCOUNTED = "Changes that haven't uploaded go with the copy.";

function RemoveSection({ mirror }: { mirror: SealedMirror | null }) {
  const header = useOfflineCopy((s) => s.header);
  const [asking, setAsking] = useState(false);
  if (!header)
    return (
      <Section title="Remove the copy from this device">
        <p className="text-text-body">This device keeps no copy of your notes.</p>
      </Section>
    );
  // Locked, the copy's count can't be read: it may hold changes, and says so rather than none.
  const waiting = mirror?.waiting() ?? null;
  return (
    <Section title="Remove the copy from this device">
      <p className="text-text-body">
        {waiting === null
          ? UNCOUNTED
          : waiting > 0
            ? `${changes(waiting)} haven't uploaded yet: they go with the copy.`
            : "Everything on this device is uploaded."}
      </p>
      <button type="button" onClick={() => setAsking(true)} className={`${secondaryButtonClass} self-start`}>
        Remove the copy
      </button>
      {asking && <RemoveCopyDialog waiting={mirror?.waiting() ?? null} onClose={() => setAsking(false)} />}
    </Section>
  );
}

function TurnOnDialog({ user, onClose }: { user: { id: string; username: string }; onClose(): void }) {
  const [password, setPassword] = useState("");
  const queryClient = useQueryClient();
  const on = useMutation({
    mutationFn: () => turnOn(user, password),
    // The list was read before this device had a copy: read again, it names this one too.
    onSuccess: () => {
      onClose();
      return queryClient.invalidateQueries({ queryKey: ["offline-devices"] });
    },
  });
  return (
    <ConfirmTyped
      title="Keep your notes on this device"
      text="Your password seals the copy, and opens it when you're offline."
      action="Keep them here"
      pending={on.isPending}
      error={on.isError ? failureText(on.error) : null}
      password={password}
      onPasswordChange={setPassword}
      onConfirm={() => on.mutate()}
      onClose={onClose}
    />
  );
}

function RemoveCopyDialog({ waiting, onClose }: { waiting: number | null; onClose(): void }) {
  const header = useOfflineCopy((s) => s.header);
  const off = useMutation({ mutationFn: () => turnOff(header!), onSuccess: onClose });
  const lost = waiting === null ? "The locked copy's changes can't be counted; any that haven't uploaded will be lost. " : waiting > 0 ? `${changes(waiting)} haven't uploaded yet and will be lost. ` : "";
  return (
    <Confirm
      title="Remove the copy from this device?"
      text={`${lost}Your notes stay in Kumbu²; this device no longer has them offline.`}
      action="Remove"
      busy={off.isPending}
      error={off.isError ? failureText(off.error) : null}
      onConfirm={() => off.mutate()}
      onClose={onClose}
    />
  );
}

/**
 * Keep new vaults on this device (UX package spec §11.5), the switch "All my vaults" became: the vaults there are keep
 * their place either way, each chosen on its page's On this device.
 */
function NewVaults({ mirror }: { mirror: SealedMirror }) {
  const vaults = useVaults();
  const chosen = useChoose(mirror);
  const [error, setError] = useState<string | null>(null);
  // What this device keeps is the server's word: offline, the choice waits for a connection.
  const offline = useOffline();
  // Never a discreet vault, shown or not (§4.3); nor one still being set up.
  const listed = vaults.data?.filter((v) => !v.discreet && !v.pending).map((v) => v.id) ?? [];
  return (
    <>
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1">Keep new vaults on this device</span>
        <input
          type="checkbox"
          role="switch"
          checked={mirror.choice.all}
          // Read once the list is here: turned on or off, the vaults there are keep their place by name.
          disabled={offline || !vaults.data}
          title={offline ? NEEDS_CONNECTION : undefined}
          onChange={(e) => {
            const on = e.target.checked;
            void chosen((c) => keepNewVaults(c, listed, on)).catch((e: unknown) => setError(failureText(e)));
          }}
          className="size-5 shrink-0 accent-accent disabled:opacity-40"
        />
      </label>
      {offline && <p className="text-sm text-muted">{NEEDS_CONNECTION}</p>}
      <p className="text-text-body">
        New vaults, and vaults shared with you later, come here too. Each vault's page says whether it is kept here: open it under{" "}
        <Link to="/settings/vaults" className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
          Vaults
        </Link>
        .
      </p>
      {/* Offline, and while coming back, the bar is the one word on the connection: the list's read failing then is no news. */}
      {vaults.isError && !offline && <FormError>{errorText(vaults.error)}</FormError>}
      {error && <FormError>{error}</FormError>}
    </>
  );
}

/** The attachments' explanation, and without an open copy what it waits for: they are kept with the copy. */
function AttachmentsSection({ mirror }: { mirror: SealedMirror | null }) {
  const header = useOfflineCopy((s) => s.header);
  return (
    <Section title="Attachments">
      <p className="text-text-body">
        Images and PDFs up to 1 MB come with the notes. Larger ones are kept once you open them online, up to the space below; the ones opened longest ago make
        room first.
      </p>
      {mirror ? (
        <AttachmentSpace mirror={mirror} />
      ) : (
        <p className="text-muted">
          {header ? "The copy on this device opens when you sign in." : "They are kept with the copy on this device: turn it on under Offline."}
        </p>
      )}
    </Section>
  );
}

function AttachmentSpace({ mirror }: { mirror: SealedMirror }) {
  const id = useId();
  const choice = mirror.choice;
  const choose = useChoose(mirror);
  const offline = useOffline();
  return (
    <>
      <p className="text-text">Attachments here: {storageText(attachmentsUsed(mirror.held()))}</p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-text">
          Space for opened attachments
        </label>
        <select
          id={id}
          value={choice.budget}
          disabled={offline}
          title={offline ? NEEDS_CONNECTION : undefined}
          onChange={(e) => {
            // Read now: the change runs later, once the copy's lock is held.
            const budget = Number(e.target.value);
            void choose((c) => ({ ...c, budget }));
          }}
          className={inputClass}
        >
          {BUDGETS.map((b) => (
            <option key={b} value={b}>
              {storageText(b)}
            </option>
          ))}
        </select>
        {offline && <p className="text-sm text-muted">{NEEDS_CONNECTION}</p>}
      </div>
    </>
  );
}

function KeptSection({ mirror }: { mirror: SealedMirror }) {
  const vaults = useVaults();
  const choose = useChoose(mirror);
  // Only the vaults the session lists: no line hints at one it doesn't show.
  const names = new Map(vaults.data?.map((v) => [v.id, v.name]));
  const kept = Object.entries(mirror.choice.kept)
    .filter(([vault]) => names.has(vault))
    .flatMap(([vault, folders]) => folders.map((folder) => ({ vault, folder })));
  const name = (id: string) => names.get(id)!;
  return (
    <Section title="Kept offline">
      <p className="text-text-body">Every attachment in these folders stays on this device, whatever its size. Choose Keep offline in a folder's or vault's menu.</p>
      {kept.length === 0 && <p className="text-muted">Nothing is kept offline whole.</p>}
      {kept.length > 0 && (
        <ul aria-label="Kept offline" className="flex flex-col gap-1">
          {kept.map(({ vault, folder }) => (
            <li key={`${vault}/${folder}`} className="flex min-h-11 items-center gap-3 text-text">
              <span className="min-w-0 flex-1 break-words">{folder === "" ? name(vault) : `${name(vault)} / ${folder}`}</span>
              <button
                type="button"
                onClick={() =>
                  void choose((c) => ({ ...c, kept: { ...c.kept, [vault]: (c.kept[vault] ?? []).filter((f) => f !== folder) } }))
                }
                className={secondaryButtonClass}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

const isSafari = () => /Safari\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\/|Firefox\//.test(navigator.userAgent);

/** The devices as a list of its own: its header names and counts them, as a section's would. */
function DevicesSection() {
  return (
    <div className="rounded-[14px] border border-line bg-surface p-4">
      <DeviceCopies />
    </div>
  );
}

