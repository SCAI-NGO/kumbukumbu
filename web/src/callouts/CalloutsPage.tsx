// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { paneUrl, type NoteAt } from "../api/paths";
import FormDialog from "../board/FormDialog";
import { inputClass } from "../components/form";
import ListView, { filterChipClass } from "../components/list/ListView";
import { useDiscreet } from "../discreet/state";
import { formatLocale } from "../i18n/i18n";
import { useOffline } from "../offline/mode";
import { useNoteHref } from "../shell/openInPane";
import { useCallouts, type CalloutItem } from "./api";
import { discoveryKey, keepOpenOnly, readOpenOnly, useSeen } from "./choice";
import { askFor, calloutItems, DISCOVERED, TypeLabel } from "./rows";

/**
 * `/me/callouts`, a tab of the Me window: the callouts of every vault the session shows, as an inbox (UX package spec
 * §11.12). What needs the person first (conflict copies, open questions, comments that mention her), then what
 * `synthesize-knowledge` discovered for her, then the rest for reference; the types as chips, Open only (kept per
 * device) leaving answered questions out.
 * It shows and leads to the note; it never writes (U3).
 */
export default function CalloutsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const offline = useOffline();
  const navigate = useNavigate();
  const noteHref = useNoteHref();
  const seen = useSeen((s) => s.seen);
  const see = useSeen((s) => s.see);
  const [openOnly, setOpenOnly] = useState(readOpenOnly);
  const [asking, setAsking] = useState<CalloutItem | null>(null);
  // Hiding the discreet vaults drops what was answered before: its rows may lie in one hidden now.
  useEffect(
    () =>
      useDiscreet.subscribe((s, previous) => {
        const hidden =
          (previous.revealed && !s.revealed) || [...previous.names].some((name) => !s.names.has(name)) || [...s.gone].some((name) => !previous.gone.has(name));
        if (hidden) void queryClient.resetQueries({ queryKey: ["callouts"] });
      }),
    [queryClient],
  );
  const callouts = useCallouts(openOnly, !offline);
  const view = callouts.data;
  const toggle = () => {
    setOpenOnly(!openOnly);
    keepOpenOnly(!openOnly);
  };
  // As a search hit opens: in the focused pane, in the window's place; a conflict with its original on the left.
  const open = (c: CalloutItem, beside?: string) => {
    if (c.type === "inferred") see(discoveryKey(c.path, c.heading ?? c.title));
    if (beside) void navigate(paneUrl(beside, c.path), { replace: true });
    else void navigate(noteHref(c.path), { replace: true, state: { line: c.line } satisfies NoteAt });
  };

  if (offline)
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
        <p role="status" className="text-text-body">
          {t("callouts.page.offline")}
        </p>
      </div>
    );

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
      {callouts.isPending && <p className="text-sm text-muted">{t("callouts.page.loading")}</p>}
      {callouts.isError && <p className="text-text">{errorText(callouts.error)}</p>}
      {view && (
        <>
          <ListView
            title={t("callouts.page.title")}
            things={t("callouts.page.things")}
            items={calloutItems(view.callouts, { href: noteHref, open, ask: setAsking, seen })}
            empty={t("callouts.page.empty")}
            tagLabel={(type) => <TypeLabel type={type} />}
            groupHeading={(group) =>
              group === t(DISCOVERED) ? (
                <span className="flex flex-col gap-0.5">
                  {group}
                  <span className="font-sans text-[0.75rem] normal-case tracking-normal">{t("callouts.page.discoveredHint")}</span>
                </span>
              ) : (
                group
              )
            }
            action={
              <button type="button" aria-pressed={openOnly} onClick={toggle} className={filterChipClass}>
                {t("callouts.page.openOnly")}
              </button>
            }
          />
          {view.more > 0 && (
            <p role="status" className="text-sm text-muted">
              {t("callouts.page.more", { count: view.more, n: view.more.toLocaleString(formatLocale()) })}
            </p>
          )}
          {view.near.length > 0 && (
            <section aria-labelledby="callouts-near" className="flex flex-col gap-1">
              <h2 id="callouts-near" className="text-[0.8125rem] text-muted">
                {t("callouts.page.near")}
              </h2>
              <ul aria-label={t("callouts.page.notCallouts")} className="flex flex-col">
                {view.near.map((c) => (
                  <NearRow key={`${c.path}:${c.line}`} callout={c} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {asking && <AskDialog callout={asking} onClose={() => setAsking(null)} />}
    </div>
  );
}

/** Kumbu² has no agent of its own: the request, in words to copy into the person's agent. */
function AskDialog({ callout, onClose }: { callout: CalloutItem; onClose(): void }) {
  const { t } = useTranslation();
  const request = askFor(callout);
  return (
    <FormDialog
      title={t("callouts.ask.title")}
      submitLabel={t("common.copy")}
      ready
      onCancel={onClose}
      onSubmit={async () => {
        await navigator.clipboard.writeText(request);
        onClose();
      }}
    >
      <p className="text-[0.875rem] text-text-body">{t("callouts.ask.lead")}</p>
      <textarea readOnly aria-label={t("callouts.ask.request")} value={request} rows={3} className={inputClass} />
    </FormDialog>
  );
}

/** A line that lacks its '>': it opens the note at that line, in the window's place. */
function NearRow({ callout }: { callout: CalloutItem }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const segments = callout.path.split("/").slice(1);
  const note = segments.at(-1)!.replace(/\.md$/, "");
  const folder = segments.slice(0, -1).join("/");
  return (
    <li>
      <Link
        to={noteHref(callout.path)}
        replace
        state={{ line: callout.line } satisfies NoteAt}
        className="flex min-h-12 items-start gap-3 rounded-[10px] px-2 py-2 hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="mt-0.5 flex-none rounded-full border border-line px-2 font-mono text-[0.75rem] text-text-body">{callout.type}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="min-w-0 truncate text-[0.9375rem] text-text">{callout.title || t("callouts.noTitle")}</span>
          <span className="min-w-0 truncate text-[0.8125rem] text-muted">
            {t("callouts.page.nearMeta", { note, folder, line: callout.line })}
            {callout.writer && ` · ${callout.writer}`}
          </span>
        </span>
      </Link>
    </li>
  );
}
