// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText, GitCompare, Globe, Link2Off } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { crumbOf, titleOf, vaultOf } from "../api/paths";
import {
  fetchLink,
  useAllPublications,
  usePublishEnabled,
  useUpdateCopy,
  useWithdrawAny,
  type PublicationOverviewView,
} from "../api/publications";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import type { MenuItem } from "../components/Menu";
import { ConfirmWithdraw } from "../note/PublicationBar";
import { useNoteHref } from "../shell/openInPane";
import { useSession } from "../state/session";
import { useInWindow } from "../windows/context";
const PublishDialog = lazy(() => import("../shell/PublishDialog"));
const CompareCopy = lazy(() => import("../note/CompareCopy"));

const snapshotTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

type Acting = { kind: "bundle" | "compare" | "withdraw"; publication: PublicationOverviewView };

/**
 * The link on the clipboard, asked for as it is copied: as a promise the clipboard waits for where the browser takes
 * one (so the click still counts as the reason), else once it is there.
 */
async function copyLink(link: Promise<string | null>) {
  const text = link.then((l) => {
    if (!l) throw new Error("No link");
    return l;
  });
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write)
    return navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
  return navigator.clipboard.writeText(await text);
}

/**
 * Everything she has published from her own vaults, a tab of the Me window (publish spec §3.11; UX package spec
 * §10.5), grouped by vault: a copy older than its note on top, "Changed", with Update copy; one up to date with Copy
 * link. The overview never holds a link: Copy link asks for it as it copies, so no screen shows every code at once.
 */
export default function PublishedPage() {
  const publications = useAllPublications();
  const enabled = usePublishEnabled();
  const username = useSession((s) => s.user?.username);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // From the Settings window, the note takes the window's place in the history; in the focused pane, the other kept.
  const inWindow = useInWindow();
  const noteHref = useNoteHref();
  const update = useUpdateCopy();
  const withdraw = useWithdrawAny();
  const [acting, setActing] = useState<Acting | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const list = publications.data;

  const itemOf = (p: PublicationOverviewView): DataItem => {
    const depth = Number(p.depth ?? 0);
    const notes = Number(p.notes ?? 1);
    const older = p.older && enabled === true;
    const folder = crumbOf(p.path).split(" / ").slice(1).join(" / ");
    const meta = [
      folder,
      `snapshot ${snapshotTime.format(new Date(p.snapshotAt))}`,
      ...(depth > 0 && notes > 1 ? [`${notes - 1} linked ${notes === 2 ? "note" : "notes"}`] : []),
      ...(p.publishedBy !== username ? [`by “${p.publishedBy}”`] : []),
    ].filter(Boolean);
    const actions: MenuItem[] = [
      { label: "Open note", icon: FileText, group: "open", onSelect: () => navigate(noteHref(p.path), { replace: inWindow }) },
      ...(enabled
        ? [
            {
              label: "Open public page",
              icon: ExternalLink,
              group: "open",
              onSelect: () => {
                // Opened now, while the click counts, and sent on once the link is there.
                const tab = window.open("", "_blank");
                if (!tab) return;
                tab.opener = null;
                fetchLink(queryClient, p.path).then((link) => (link ? tab.location.replace(link) : tab.close()));
              },
            },
          ]
        : []),
      ...(p.older && p.copied && p.copied.length > 0 ? [{ label: "Compare with the copy", icon: GitCompare, group: "open", onSelect: () => setActing({ kind: "compare", publication: p }) }] : []),
      { label: "Unpublish…", icon: Link2Off, group: "danger", danger: true, onSelect: () => setActing({ kind: "withdraw", publication: p }) },
    ];
    return {
      id: p.path,
      icon: Globe,
      title: titleOf(p.path),
      meta: meta.join(" · "),
      group: vaultOf(p.path),
      searchText: p.path,
      ...(older ? { status: { label: "Changed", tone: "warn" as const } } : {}),
      // A bundle's update walks again: its list is shown first, as on the note's bar.
      primaryAction: !enabled
        ? undefined
        : older
          ? {
              label: "Update copy",
              now: true,
              disabled: update.isPending && update.variables === p.path,
              onSelect: () => (depth > 0 ? setActing({ kind: "bundle", publication: p }) : update.mutate(p.path)),
            }
          : {
              label: "Copy link",
              onSelect: () =>
                copyLink(fetchLink(queryClient, p.path)).then(
                  () => setCopyFailed(false),
                  () => setCopyFailed(true),
                ),
            },
      actions,
    };
  };

  const error = update.error ?? withdraw.error;
  const p = acting?.publication;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-3">
      <p className="text-text-body">The notes of your vaults that anyone with their link can read, as their copy was made.</p>
      {enabled === false && <p className="text-text-body">Publishing is switched off on this server, so the links read nothing until it is on again. Unpublishing still works.</p>}
      {publications.isError && <FormError>{errorText(publications.error)}</FormError>}
      {error && <FormError>{errorText(error)}</FormError>}
      {copyFailed && <FormError>The link couldn't be copied.</FormError>}
      {list && <ListView title="Published" things="published notes" items={list.map(itemOf)} empty="The notes you publish appear here, with their links." />}
      {acting?.kind === "bundle" && p && (
        <Suspense fallback={null}>
          <PublishDialog path={p.path} update={{ depth: Number(p.depth ?? 0), without: p.without ?? [] }} onClose={() => setActing(null)} />
        </Suspense>
      )}
      {acting?.kind === "compare" && p?.copied && (
        <Suspense fallback={null}>
          <CompareCopy start={p.path} copied={p.copied} onClose={() => setActing(null)} />
        </Suspense>
      )}
      {acting?.kind === "withdraw" && p && (
        <ConfirmWithdraw busy={withdraw.isPending} onKeep={() => setActing(null)} onWithdraw={() => withdraw.mutate(p.path, { onSettled: () => setActing(null) })} />
      )}
    </div>
  );
}
