// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText, GitCompare, Globe, Link2Off, RefreshCw, RefreshCwOff } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { crumbOf, titleOf, vaultOf } from "../api/paths";
import {
  fetchLink,
  useAllPublications,
  useFollow,
  usePublishEnabled,
  useUpdateCopy,
  useWithdrawAny,
  type PublicationOverviewView,
} from "../api/publications";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import type { MenuItem } from "../components/Menu";
import { formatLocale } from "../i18n/i18n";
import { ConfirmWithdraw } from "../note/PublicationBar";
import { useNoteHref } from "../shell/openInPane";
import { useSession } from "../state/session";
import { useInWindow } from "../windows/context";
const PublishDialog = lazy(() => import("../shell/PublishDialog"));
const CompareCopy = lazy(() => import("../note/CompareCopy"));

const snapshotTime = () =>
  new Intl.DateTimeFormat(formatLocale(), {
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
  const { t } = useTranslation();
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
  const follow = useFollow();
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
      t("published.snapshot", { when: snapshotTime().format(new Date(p.snapshotAt)) }),
      ...(depth > 0 && notes > 1 ? [t("published.linked", { count: notes - 1, n: (notes - 1).toLocaleString(formatLocale()) })] : []),
      ...(p.publishedBy !== username ? [t("published.by", { name: p.publishedBy })] : []),
      ...(p.auto ? [t("published.autoOn")] : []),
    ].filter(Boolean);
    const actions: MenuItem[] = [
      { label: t("published.openNote"), icon: FileText, group: "open", onSelect: () => navigate(noteHref(p.path), { replace: inWindow }) },
      ...(enabled
        ? [
            {
              label: t("published.openPublic"),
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
      ...(p.older && p.copied && p.copied.length > 0 ? [{ label: t("published.compare"), icon: GitCompare, group: "open", onSelect: () => setActing({ kind: "compare", publication: p }) }] : []),
      // Off works while publishing is switched off, as Unpublish does; on only while it is on.
      ...(p.auto
        ? [{ label: t("published.autoOff"), icon: RefreshCwOff, group: "edit", onSelect: () => follow.mutate({ path: p.path, auto: false }) }]
        : enabled
          ? [{ label: t("published.autoTurnOn"), icon: RefreshCw, group: "edit", onSelect: () => follow.mutate({ path: p.path, auto: true }) }]
          : []),
      { label: t("published.unpublish"), icon: Link2Off, group: "danger", danger: true, onSelect: () => setActing({ kind: "withdraw", publication: p }) },
    ];
    return {
      id: p.path,
      icon: Globe,
      title: titleOf(p.path),
      meta: meta.join(" · "),
      group: vaultOf(p.path),
      searchText: p.path,
      ...(older ? { status: { label: t("published.changed"), tone: "warn" as const } } : {}),
      // A bundle's update walks again: its list is shown first, as on the note's bar.
      primaryAction: !enabled
        ? undefined
        : older
          ? {
              label: t("published.updateCopy"),
              now: true,
              disabled: update.isPending && update.variables === p.path,
              onSelect: () => (depth > 0 ? setActing({ kind: "bundle", publication: p }) : update.mutate(p.path)),
            }
          : {
              label: t("published.copyLink"),
              onSelect: () =>
                copyLink(fetchLink(queryClient, p.path)).then(
                  () => setCopyFailed(false),
                  () => setCopyFailed(true),
                ),
            },
      actions,
    };
  };

  const error = update.error ?? withdraw.error ?? follow.error;
  const p = acting?.publication;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-3">
      <p className="text-text-body">{t("published.lead")}</p>
      {enabled === false && <p className="text-text-body">{t("published.off")}</p>}
      {publications.isError && <FormError>{errorText(publications.error)}</FormError>}
      {error && <FormError>{errorText(error)}</FormError>}
      {copyFailed && <FormError>{t("published.copyFailed")}</FormError>}
      {list && <ListView title={t("published.title")} things={t("published.things")} items={list.map(itemOf)} empty={t("published.empty")} />}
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
