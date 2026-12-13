// SPDX-License-Identifier: AGPL-3.0-or-later
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { i18n } from "../i18n/i18n";
import { api, call, HttpError } from "./client";
import { vaultChanged } from "./history";
import { inVault, shownPath, vaultOf } from "./paths";
import type { components } from "./schema";

export type ActivityRow = components["schemas"]["ActivityRowView"];
export type VaultEvent = components["schemas"]["VaultEventView"];
export type ActivityFile = components["schemas"]["ActivityFileView"];

/**
 * The vault's changesets, newest first, a page at a time (sessions only): the next page asks for the rows after the
 * last one shown (its end and its key, as rows can end at the same instant), while the server says there are more.
 */
export const useActivity = (vault: string) =>
  useInfiniteQuery({
    queryKey: ["activity", vault],
    queryFn: ({ pageParam }) => call(api.GET("/api/vaults/{vault}/activity", { params: { path: { vault }, query: pageParam ?? {} } })),
    initialPageParam: null as { before: string; key: string } | null,
    getNextPageParam: (last) => {
      const end = last.rows.at(-1);
      return last.more && end ? { before: end.to, key: end.key } : undefined;
    },
  });

/** A row of the activity: a changeset, or a sharing event with the server's sentence. */
export type ActivityItem = { type: "row"; at: string; row: ActivityRow } | { type: "event"; at: string; event: VaultEvent };

/**
 * The rows and the events of every page loaded, newest first. The server gives each page the events of the span of
 * its rows (the oldest page, everything older), so the pages' events never overlap; one sort by time orders them all.
 * At the same instant a row precedes the event.
 */
export function mergeActivity(pages: { rows: ActivityRow[]; events?: VaultEvent[] | null }[]): ActivityItem[] {
  const items: ActivityItem[] = pages.flatMap((p) => [
    ...p.rows.map((row): ActivityItem => ({ type: "row", at: row.to, row })),
    ...(p.events ?? []).map((event): ActivityItem => ({ type: "event", at: event.at, event })),
  ]);
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/**
 * A note's text now, read once each time a comparison asks for it (not again on refocus or reconnect), and kept
 * apart from the open note's cache: the open note never changes under the reader, and a comparison opened later
 * never shows an old "now".
 */
export const useNoteNow = (path: string, enabled: boolean) =>
  useQuery({
    queryKey: ["activity", "now", path],
    queryFn: () => call(api.GET("/api/notes/{vault}/{path}", { params: { path: { vault: vaultOf(path), path: inVault(path) } } })),
    enabled,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

const pairedInfix = " – Obsidian ";

/**
 * The device of a key paired from Obsidian, named "<vault> – Obsidian <device>" ("Work – Obsidian Laptop" is
 * "Laptop", "Work – Obsidian My Obsidian Phone" is "My Obsidian Phone"); the whole label for any other name.
 */
export function deviceOf(writer: string): string {
  const at = writer.indexOf(pairedInfix);
  return at < 0 ? writer : writer.slice(at + pairedInfix.length);
}

/**
 * Who wrote, for a person: "You" (the server's kind `self`, never a name compared here), "You in Obsidian (Laptop)"
 * (the device the key was paired from), "Agent liz", "Wikipedia" (a mount vault's source), or the writer as the server
 * renders it (the server, another user, or a key that no longer exists).
 */
export function writerText({ writer, writerKind }: Pick<ActivityRow, "writer" | "writerKind">): string {
  switch (writerKind) {
    case "self":
      return i18n.t("api.writer.you");
    case "device":
      return i18n.t("api.writer.device", { device: deviceOf(writer) });
    case "agent":
      // The owner's agent says so itself; the two anonymous writers read as whose agent it is.
      if (writer.endsWith("'s agent")) return writer;
      if (writer === "another user") return i18n.t("api.writer.agentOfAnother");
      if (writer === "a former member") return i18n.t("api.writer.agentOfFormer");
      return i18n.t("api.writer.agent", { writer });
    // A mount vault's source by its own name ("Wikipedia"), which needs no translation.
    case "source":
    default:
      return writer;
  }
}

const kinds = ["changed", "added", "renamed", "deleted", "restored"] as const;

/** "3 changed · 1 added · 2 deleted · 1 restored · 2 folders": the row's files by kind, only the kinds it has; folders are counted apart. */
export const countsText = (files: Pick<ActivityFile, "kind" | "fileKind">[]) => {
  const folders = files.filter((f) => f.fileKind === "folder").length;
  const others = files.filter((f) => f.fileKind !== "folder");
  return [
    ...kinds.flatMap((kind) => {
      const count = others.filter((f) => f.kind === kind).length;
      return count > 0 ? [i18n.t(`api.counts.${kind}`, { count })] : [];
    }),
    ...(folders > 0 ? [i18n.t("api.counts.folders", { count: folders })] : []),
  ].join(" · ");
};

export type RevertPreview = components["schemas"]["RevertPreviewView"];
export type RevertChange = RevertPreview["changes"][number];
export type RevertSkip = RevertPreview["skipped"][number];

/** A revert refused because files changed since the preview (`changed`), or its plan ran out or was used (none named): nothing was reverted. */
export class RevertRefused extends HttpError {
  constructor(
    message: string,
    readonly changed: string[],
  ) {
    super(409, message);
  }
}

const revertPreviewKey = "revert-preview";

/**
 * What reverting the changeset `id` would do, and the plan that does exactly that; nothing is written yet. Made once
 * per dialog, never again behind the user's back (a preview reads the vault's whole history and holds a plan for an
 * hour), and asked again only when told: after a refused revert.
 */
export const useRevertPreview = (vault: string, id: string, enabled = true) =>
  useQuery({
    queryKey: [revertPreviewKey, vault, id],
    queryFn: () => call(api.POST("/api/vaults/{vault}/changesets/{id}/preview", { params: { path: { vault, id } } })),
    enabled,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });

/**
 * Applies a revert's plan: all of it in one step, or nothing. After it, everything the vault's change touches is read
 * again, the activity too; a 409 fails with `RevertRefused` and previews again.
 */
export function useRevertChangeset(vault: string, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (plan: string) => {
      const answer = await api.POST("/api/vaults/{vault}/changesets/{id}/revert", { params: { path: { vault, id } }, body: { plan } });
      if (answer.response.status === 409 && answer.error && "changed" in answer.error) throw new RevertRefused(answer.error.error, answer.error.changed);
      return call(Promise.resolve(answer));
    },
    onSuccess: () => {
      vaultChanged(queryClient, vault, { versions: true });
      void queryClient.invalidateQueries({ queryKey: ["activity", vault] });
    },
    onError: (error) => {
      if (error instanceof RevertRefused) void queryClient.invalidateQueries({ queryKey: [revertPreviewKey, vault, id] });
    },
  });
}

/** What the revert does to a file: "gets its earlier state back", "moves back from Drafts/old.md". */
export function revertChangeText(change: Pick<RevertChange, "kind" | "from" | "fileKind">): string {
  const folder = change.fileKind === "folder";
  switch (change.kind) {
    case "back":
      return i18n.t("shell.activity.revert.change.back");
    case "trash":
      return i18n.t(folder ? "shell.activity.revert.change.folderTrash" : "shell.activity.revert.change.trash");
    case "restore":
      return i18n.t(folder ? "shell.activity.revert.change.folderRestore" : "shell.activity.revert.change.restore");
    default:
      return i18n.t("shell.activity.revert.change.move", { from: change.from ? inVault(shownPath(change.from)) : "" });
  }
}

const reasons = ["changed", "moved", "deleted", "taken", "lost"] as const;

/** Why the revert leaves a file as it is, with who did it as the user is shown writers: "changed since by Agent liz". */
export function revertSkipText(skip: Pick<RevertSkip, "reason" | "by" | "byKind">): string {
  const reason = (reasons as readonly string[]).includes(skip.reason) ? (skip.reason as (typeof reasons)[number]) : "changed";
  if (reason === "lost" || !skip.by) return i18n.t(`shell.activity.revert.reason.${reason}`);
  return i18n.t(`shell.activity.revert.reason.${reason}By`, { who: writerText({ writer: skip.by, writerKind: skip.byKind ?? null }) });
}
