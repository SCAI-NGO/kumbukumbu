// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { errorText } from "../api/error-text";
import type { NoteAt } from "../api/paths";
import { useDiscreet } from "../discreet/state";
import { Chip } from "../flags/FlagChips";
import { useOffline } from "../offline/mode";
import { useNoteHref } from "../shell/openInPane";
import WindowFrame from "../windows/WindowFrame";
import { useCallouts, type CalloutItem, type CalloutState } from "./api";
import { keepChoice, readChoice, type CalloutChoice } from "./choice";

const STATES: { state: CalloutState; label: string }[] = [
  { state: "open", label: "Not answered" },
  { state: "answered", label: "Answered" },
  { state: "all", label: "Both" },
];

/**
 * `/callouts` (callouts and tour design §2a): the callouts of every vault the session shows, as `sh callouts` finds them.
 * A pill per type with its count, several on at once (none on: every type), and for questions a status. The choice is
 * kept per device; it holds only types, never a vault's name. It shows and leads to the note; it never writes (U3).
 */
export default function CalloutsPage() {
  const queryClient = useQueryClient();
  const offline = useOffline();
  const [choice, setChoice] = useState<CalloutChoice>(readChoice);
  const choose = (next: CalloutChoice) => {
    setChoice(next);
    keepChoice(next);
  };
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
  const callouts = useCallouts(choice.types, choice.state, !offline);
  const view = callouts.data;
  const questions = choice.types.includes("question");
  // A type chosen that no longer occurs keeps its pill, so it can be let go.
  const pills = view ? [...new Set([...Object.keys(view.types), ...choice.types])].sort() : [];
  const toggle = (type: string) =>
    choose({ ...choice, types: choice.types.includes(type) ? choice.types.filter((t) => t !== type) : [...choice.types, type] });
  const everyType = () => choose({ ...choice, types: [] });

  return (
    <WindowFrame kind="light" title="Callouts">
      <div className="px-3 py-3 lg:px-4">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {offline ? (
            <p role="status" className="text-text-body">
              Callouts need a connection. They're back when you are.
            </p>
          ) : (
            <>
              {pills.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div role="group" aria-label="Types" className="flex flex-wrap gap-x-1">
                    {pills.map((type) => (
                      <Chip key={type} pressed={choice.types.includes(type)} onClick={() => toggle(type)}>
                        {type} <span className="text-muted">{view!.types[type] ?? 0}</span>
                      </Chip>
                    ))}
                  </div>
                  {questions && (
                    <div role="group" aria-label="Status" className="flex flex-wrap gap-x-1">
                      {STATES.map((s) => (
                        <Chip key={s.state} pressed={choice.state === s.state} onClick={() => choose({ ...choice, state: s.state })}>
                          {s.label}
                        </Chip>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {callouts.isPending && <p className="text-sm text-muted">Loading …</p>}
              {callouts.isError && <p className="text-text">{errorText(callouts.error)}</p>}
              {view && (
                <>
                  {view.callouts.length === 0 ? (
                    <Empty view={view.types} choice={choice} onAnswered={() => choose({ ...choice, state: "answered" })} onEveryType={everyType} />
                  ) : (
                    <ul aria-label="Callouts" className="flex flex-col">
                      {view.callouts.map((c) => (
                        <Row key={`${c.path}:${c.line}`} callout={c} />
                      ))}
                    </ul>
                  )}
                  {view.more > 0 && (
                    <p role="status" className="text-sm text-muted">
                      {view.more} more. Choose fewer types to see them.
                    </p>
                  )}
                  {view.near.length > 0 && (
                    <section aria-labelledby="callouts-near" className="flex flex-col gap-1">
                      <h2 id="callouts-near" className="text-[13px] text-muted">
                        These lines look like a callout but lack '&gt;'
                      </h2>
                      <ul aria-label="Not callouts" className="flex flex-col">
                        {view.near.map((c) => (
                          <Row key={`${c.path}:${c.line}`} callout={c} near />
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </WindowFrame>
  );
}

/** Nothing at all says how a callout is written (U1); no open question offers the answered ones (U2). */
function Empty({ view, choice, onAnswered, onEveryType }: { view: Record<string, number>; choice: CalloutChoice; onAnswered(): void; onEveryType(): void }) {
  const button =
    "flex min-h-12 items-center justify-center rounded-full border border-line px-5 text-[15px] font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent";
  if (Object.keys(view).length === 0)
    return (
      <p role="status" className="text-text-body">
        Write <code>&gt; [!question] …</code> in a note, and it shows up here.
      </p>
    );
  const openQuestions = choice.types.length === 1 && choice.types[0] === "question" && choice.state === "open";
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="status" className="text-text-body">
        {openQuestions ? "No open questions." : "Nothing matches that."}
      </p>
      <div className="flex flex-wrap gap-2">
        {openQuestions && (
          <button type="button" onClick={onAnswered} className={button}>
            Show answered
          </button>
        )}
        {choice.types.length > 0 && (
          <button type="button" onClick={onEveryType} className={button}>
            Show every type
          </button>
        )}
      </div>
    </div>
  );
}

/** Opens the note at the callout's line, in the focused pane, as a search hit opens; replaces the window. */
function Row({ callout, near }: { callout: CalloutItem; near?: boolean }) {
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
        <span className="mt-0.5 flex-none rounded-full border border-line px-2 font-mono text-[12px] text-text-body">{callout.type}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="min-w-0 truncate text-[15px] text-text">{callout.title || "(no title)"}</span>
          <span className="flex min-w-0 text-[13px] text-muted">
            <span className="min-w-0 truncate">
              {note} · {folder}
            </span>
            {near && <span className="flex-none whitespace-pre">{` · line ${callout.line}`}</span>}
            {callout.writer && <span className="flex-none whitespace-pre">{` · ${callout.writer}`}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}
