// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block's kept output in Read mode (Python read mode spec §3): what Keep output wrote, framed as the block's
// own, right under it, with the time of the run that made it. Not folded with the code: the output is what the note says.
// A marker that says more (ADR 0105) adds Info, what made the output, and a line when it is out of date (kept output and
// runs spec §3, §4).
import { useQueries } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { titleOf } from "../api/paths";
import { timeText } from "../components/Sheet";
import { splitFrontmatter } from "../note/properties";
import { offlineSource } from "../offline/source";
import { useNoteQuery } from "../queries/noteQuery";
import { endMarker } from "./keepOutput";
import { ownTables, staleness, type Source, type Stale } from "./provenance";
import { markStale, useChangedAbove } from "./runAll";

/** The vaults' version lists the sources need, by vault: undefined for one not read (yet, offline, or refused). */
function useVersions(vaults: string[], enabled: boolean): (vault: string) => Map<string, string> | undefined {
  const offline = offlineSource() !== null;
  const answers = useQueries({
    queries: vaults.map((vault) => ({
      queryKey: ["vault-versions", vault],
      queryFn: async () => {
        const answer = await call(api.GET("/api/vaults/{vault}/versions", { params: { path: { vault }, query: { attachments: "1", text: "1" } } }));
        return new Map(answer.notes.map((n) => [n.path, n.version]));
      },
      enabled: enabled && !offline,
      staleTime: 30_000,
      retry: false,
    })),
  });
  return (vault) => {
    const i = vaults.indexOf(vault);
    return i === -1 ? undefined : answers[i]?.data;
  };
}

/** A source as Info names it. */
function sourceText(t: TFunction, s: Source): { text: string; title?: string } {
  if (s.kind === "query") return { text: t("python.kept.readQuery", { name: titleOf(s.path) }), title: s.path };
  if (s.kind === "this" && s.ref === null) return { text: t("python.kept.readText") };
  if (s.kind === "this") return { text: s.ref === "*" ? t("python.kept.readTables") : t("python.kept.readTable", { ref: s.ref }) };
  return { text: titleOf(s.path), title: s.version === null ? s.path : `${s.path} @ ${s.version}` };
}

function staleText(t: TFunction, stale: Stale): string {
  if (stale.kind === "code") return t("python.kept.staleCode");
  const name = stale.kind === "table" ? t("python.kept.readTable", { ref: stale.name }) : stale.name;
  if (stale.more > 0) return t("python.kept.staleMore", { name, count: stale.more });
  return t(stale.kind === "gone" ? "python.kept.staleGone" : "python.kept.staleChanged", { name });
}

export default function KeptOutput({
  ran,
  marker = null,
  codeNow = null,
  block = null,
  compare = false,
  lines,
  children,
}: {
  ran: string | null;
  /** The end marker as written, where it says more than the time (remarkPythonOutput). */
  marker?: string | null;
  /** The hash of the block's code now. */
  codeNow?: string | null;
  /** The block's number among the note's python blocks. */
  block?: number | null;
  /**
   * Whether to say if it is out of date: only in the note shown in the app, whose own tables and vaults these are; not
   * in an embedded note, a published page or anywhere without the signed-in reader's note around it.
   */
  compare?: boolean;
  lines: Record<string, unknown>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const nq = useNoteQuery();
  const comparing = compare && nq !== null;
  const about = useMemo(() => (marker ? endMarker(marker) : null), [marker]);
  const sources = about?.read ?? [];
  const vaults = [...new Set(sources.flatMap((s) => (s.kind === "read" && s.version !== null ? [s.path.split("/")[1] ?? ""] : [])))];
  const versions = useVersions(vaults, comparing);
  const content = nq?.content ?? null;
  const stale =
    comparing && about && codeNow
      ? staleness({
          code: about.code,
          codeNow,
          sources,
          versions,
          tables: () => ownTables(splitFrontmatter(content ?? "").body, sources.flatMap((s) => (s.kind === "this" && s.ref !== null ? [s.ref] : []))),
        })
      : null;
  // A stale output of the note shown offers its block to Run out-of-date blocks; so does one a parameter above changed
  // under since it ran (ADR 0141).
  const path = nq?.path ?? null;
  const above = useChangedAbove(comparing ? path : null, block);
  const isStale = stale !== null || above !== null;
  useEffect(() => (isStale && path && block !== null ? markStale(path, block) : undefined), [isStale, path, block]);
  const [open, setOpen] = useState(false);
  const infoId = useId();
  const hasInfo = about !== null && (about.with.length > 0 || sources.length > 0);
  return (
    <div
      {...lines}
      role="group"
      aria-label={t("python.block.keptOutput")}
      data-python-output
      className="mb-3 rounded-b-[10px] border border-t-0 border-line px-3 pt-2 pb-1 [&>pre]:my-2 [&>div]:my-2"
    >
      <p className="text-[0.75rem] text-muted">
        <span className="font-medium text-text-body">{t("python.block.keptOutput")}</span>
        {ran && ` · ${t("python.block.keptRan", { time: timeText(ran) })}`}
        {hasInfo && (
          <>
            {" · "}
            <button
              type="button"
              aria-expanded={open}
              aria-controls={infoId}
              onClick={() => setOpen(!open)}
              className="underline decoration-dotted underline-offset-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              {t("python.kept.info")}
            </button>
          </>
        )}
      </p>
      {stale ? <p className="text-[0.75rem] text-accent-text">{staleText(t, stale)}</p> : above && <p className="text-[0.75rem] text-accent-text">{t("python.kept.staleParam", { name: above })}</p>}
      {hasInfo && about && (
        <div id={infoId} hidden={!open} className="text-[0.75rem] text-muted">
          {about.with.length > 0 && <p>{t("python.kept.madeWith", { list: about.with.map(([name, version]) => `${name} ${version}`).join(", ") })}</p>}
          {sources.length > 0 && (
            <p>
              {t("python.kept.read")}{" "}
              {sources.map((s, i) => {
                const { text, title } = sourceText(t, s);
                return (
                  <span key={i}>
                    {i > 0 && ", "}
                    <span title={title}>{text}</span>
                  </span>
                );
              })}
            </p>
          )}
        </div>
      )}
      {children}
    </div>
  );
}
