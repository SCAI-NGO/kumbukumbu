// SPDX-License-Identifier: AGPL-3.0-or-later
import { checkArgument, type QueryParam } from "eidolon-core/query/query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { ChangeKind } from "./ParamForm";
import { argOf, argsOfSearch, missingParam, searchOfArgs } from "./params";

/** Typing runs the query after this pause (G3); a choice, a switch, a date or Enter at once. */
export const TYPING_MS = 300;

/** A parameter's values checked as a call would check them: the message, or null when they're fine. */
export type CheckArgument = (param: QueryParam, values: readonly string[]) => string | null;

/** The engine's own check of an argument (G7), so the form's messages are a run's; an empty field is no value. */
export const engineCheck: CheckArgument = (p, values) => {
  const given = values.filter((v) => v !== "");
  return given.length === 0 ? null : checkArgument(p, given);
};

/** Why the block doesn't run: a required parameter has no value (G4), or one has a wrong one (G5, G7). */
export type Blocked = { verb: "Fill in" | "Fix"; param: string };

const firstInvalid = (params: readonly QueryParam[], args: Record<string, string[]>, check: CheckArgument) =>
  params.find((p) => argOf(args, p.name).length > 0 && check(p, argOf(args, p.name)) !== null)?.name ?? null;

/**
 * A query note's arguments (5.2): the address is the truth (G5) where `inUrl`, else the form's own state (a query note
 * in the right pane, whose address the left one's holds). Typing replaces the address and runs after a pause; a choice,
 * Enter or leaving the field runs at once and makes a history entry, so Back doesn't undo keystrokes. What the link
 * gave that the query doesn't take is ignored and named (`ignored`), not refused: a link is not code.
 */
export function useQueryArgs(params: readonly QueryParam[], { inUrl, check = engineCheck }: { inUrl: boolean; check?: CheckArgument }) {
  const [search, setSearch] = useSearchParams();
  const fromUrl = useMemo(() => (inUrl ? argsOfSearch(params, search) : { args: {}, ignored: [] }), [inUrl, params, search]);
  const [draft, setDraft] = useState(fromUrl.args);
  const [settled, setSettled] = useState(fromUrl.args);
  // Fields whose message shows: those left, and those a link filled (its wrong value says so at once).
  const [shown, setShown] = useState<Set<string>>(() => new Set(Object.keys(fromUrl.args)));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Typing since the last commit: its first keystroke makes the history entry, the rest replace it.
  const typing = useRef(false);
  const own = useRef<string | null>(null);

  // The address changed from outside (Back, a link): the form follows it.
  const key = search.toString();
  useEffect(() => {
    if (!inUrl || key === own.current) return;
    setDraft(fromUrl.args);
    setSettled(fromUrl.args);
    setShown(new Set(Object.keys(fromUrl.args)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, inUrl]);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const write = (next: Record<string, string[]>, replace: boolean) => {
    if (!inUrl) return;
    const to = searchOfArgs(params, next, search);
    if (to.toString() === key) return;
    own.current = to.toString();
    setSearch(to, { replace });
  };

  const onChange = (name: string, values: string[], kind: ChangeKind) => {
    const next = { ...draft, [name]: values };
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    if (kind === "typing") {
      write(next, typing.current);
      typing.current = true;
      timer.current = setTimeout(() => setSettled(next), TYPING_MS);
    } else {
      write(next, typing.current);
      typing.current = false;
      setShown((s) => new Set(s).add(name));
      setSettled(next);
    }
  };

  const onLeave = (name: string) => {
    typing.current = false;
    if (timer.current) clearTimeout(timer.current);
    setSettled(draft);
    setShown((s) => new Set(s).add(name));
  };

  const errors = Object.fromEntries(params.map((p) => [p.name, shown.has(p.name) && argOf(draft, p.name).length > 0 ? check(p, argOf(draft, p.name)) : null]));
  const invalid = firstInvalid(params, settled, check);
  const missing = missingParam(params, settled);
  const blocked: Blocked | null = invalid ? { verb: "Fix", param: invalid } : missing ? { verb: "Fill in", param: missing } : null;

  return { values: draft, args: settled, errors, blocked, highlight: missing, ignored: fromUrl.ignored, onChange, onLeave };
}
