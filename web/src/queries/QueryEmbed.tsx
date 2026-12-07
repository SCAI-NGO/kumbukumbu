// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import type { Value } from "eidolon-core/query/value";
import { CornerDownRight, Table } from "lucide-react";
import { Fragment } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { titleOf } from "../api/paths";
import { useNoteHref } from "../shell/openInPane";
import { useInWindow } from "../windows/context";
import BaseBlock from "./BaseBlock";
import { blockYaml } from "./edit/baseYaml";
import { embedArgs, type EmbedProblem } from "./embedArgs";
import { callArgs } from "./params";

const code = <code className="rounded-[4px] bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8125rem] text-text" />;

/** What the card says instead of the block, and its one way out (E3, E4). */
function Problem({ problem, onAdd, onJump }: { problem: EmbedProblem; onAdd?(name: string): void; onJump?(name: string): void }) {
  const { t } = useTranslation();
  const p = problem.param;
  const [text, action, run] =
    problem.kind === "missing"
      ? [<Trans i18nKey="queries.embed.missing" values={{ param: p }} components={{ code }} />, t("queries.embed.add", { param: p }), onAdd]
      : problem.kind === "empty"
        ? [<Trans i18nKey="queries.embed.emptyParam" values={{ param: p }} components={{ code }} />, t("queries.embed.goTo", { param: p }), onJump]
        : [
            problem.allowed.length > 0 ? (
              <Trans i18nKey="queries.embed.wrongAllows" values={{ param: p, value: problem.value, allowed: problem.allowed.join(", ") }} components={{ code }} />
            ) : (
              <Trans i18nKey="queries.embed.wrongNeeds" values={{ param: p, value: problem.value, needs: t(`queries.embed.needs.${problem.type}`) }} components={{ code }} />
            ),
            t("queries.embed.edit", { param: p }),
            onJump,
          ];
  return (
    <div className="mx-3.5 mt-1 mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[8px] border border-line bg-bg px-3.5 py-3">
      <p className="min-w-60 flex-1 text-sm leading-relaxed text-text-body">{text}</p>
      {run && (
        <button type="button" onClick={() => run(p)} className="min-h-9 rounded-[6px] bg-accent px-3.5 text-sm font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent">
          {action}
        </button>
      )}
    </div>
  );
}

/**
 * An embedded query (5.3, E1): the results only, in the app's embed card, with "↳ Name" as its link and the argument
 * line under it (E2), each value with its source; a value from this note jumps to its property. A pinned view
 * (`![[Query#View]]`) shows only that one (E5). A missing or wrong argument shows what to do instead of the block.
 */
export default function QueryEmbed(props: {
  path: string;
  view: string | null;
  params: readonly QueryParam[];
  /** The embedding note's own properties, which the parameters bind to by name. */
  own: ReadonlyMap<string, Value>;
  /** Shows that property in the note's properties box (E2, E4). */
  onJump?(name: string): void;
  /** Adds the property, empty and focused, through Add frontmatter where the note has none (E3). */
  onAdd?(name: string): void;
  /** The query note's text, whose first base block's views keep their charts (ADR 0063). */
  content?: string;
}) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const inWindow = useInWindow();
  const { line, args, problem } = embedArgs(props.params, props.own);
  const title = props.view ? `${titleOf(props.path)} › ${props.view}` : titleOf(props.path);
  return (
    <section aria-label={t("queries.embed.label", { title })} className="k-embed my-3 rounded-[10px] border border-line border-l-[3px] border-l-accent/60 bg-surface pt-1">
      <Link
        to={noteHref(props.path)}
        replace={inWindow}
        data-note-path={props.path}
        className="mx-2.5 flex min-h-11 items-center gap-1.5 rounded-[6px] px-1 font-mono text-[0.75rem] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <CornerDownRight size={14} aria-hidden className="flex-none" />
        <span className="truncate">{title}</span>
        <span className="sr-only">{t("queries.embed.open")}</span>
      </Link>
      {line.length > 0 && (
        <p aria-label={t("queries.embed.arguments")} className="mx-3.5 mb-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-[0.78125rem] text-muted">
          {line.map((a, i) => (
            <Fragment key={a.name}>
              {i > 0 && <span aria-hidden className="px-0.5 text-dim">·</span>}
              {a.source === "this note" && props.onJump ? (
                <button type="button" data-print="keep" onClick={() => props.onJump!(a.name)} title={t("queries.embed.editInNote")} className="inline-flex items-baseline gap-1.5 rounded-[4px] focus-visible:outline-2 focus-visible:outline-accent">
                  <code className="font-mono text-text-body">{a.name}</code>
                  <span className={a.value === "" ? "text-dim italic" : "text-text"}>{a.value === "" ? t("queries.embed.empty") : a.value}</span>
                  <span className="underline decoration-dim underline-offset-[3px]">{t("queries.embed.thisNote")}</span>
                </button>
              ) : (
                <span className="inline-flex items-baseline gap-1.5">
                  <code className="font-mono text-text-body">{a.name}</code>
                  <span className="text-text">{a.value}</span>
                  <span>{a.source === "this note" ? t("queries.embed.thisNote") : t("queries.embed.default")}</span>
                </span>
              )}
            </Fragment>
          ))}
        </p>
      )}
      {problem ? (
        <Problem problem={problem} onAdd={props.onAdd} onJump={props.onJump} />
      ) : (
        <div className="border-t border-line">
          <BaseBlock bare pinned={props.view !== null} request={{ path: props.path, ...(props.view ? { view: props.view } : {}), args: callArgs(args) }} yaml={props.content === undefined ? undefined : blockYaml(props.content, 0)} />
        </div>
      )}
    </section>
  );
}

/** A query inside an embedded note, one level down (E7): a compact card to open it, not a bare wikilink. */
export function QueryCard({ path }: { path: string }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const inWindow = useInWindow();
  return (
    <Link
      to={noteHref(path)}
      replace={inWindow}
      data-note-path={path}
      className="my-2 inline-flex min-h-11 items-center gap-2.5 rounded-[8px] border border-line bg-surface-2 px-3 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <Table size={16} aria-hidden className="text-accent" />
      <span className="font-medium text-text">{titleOf(path)}</span>
      <span className="text-[0.8125rem] text-muted">{t("queries.embed.card")}</span>
      <span className="text-[0.8125rem] font-medium text-accent-text">{t("common.open")}</span>
    </Link>
  );
}
