// SPDX-License-Identifier: AGPL-3.0-or-later
// The bar of a python block (preview spec §3.1, §3.3): Run/Stop, Restart, the preview line, the time of the run and one
// polite live region. Shared by the block in Read mode and its block editor.
import { useQuery } from "@tanstack/react-query";
import { LoaderCircle, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { sessionQuery } from "../api/publications";
import { useRunner } from "../queries/fakeRunner";
import type { FromWorker } from "./protocol";
import { MEMORY, sessionFor, type PythonSession, type RunMessage } from "./session";

const STOPPED = "Python was stopped: variables are gone.";

/**
 * Whether this browser can run the Worker: WebAssembly, and module Workers. A browser reads the options' `type` only
 * when it knows module Workers; the URL, which can't be parsed, then fails before anything is fetched or started.
 */
function runsHere(): boolean {
  if (typeof WebAssembly !== "object" || WebAssembly === null || typeof Worker === "undefined") return false;
  let modules = false;
  const options = {
    get type() {
      modules = true;
      return "module" as const;
    },
  };
  try {
    new Worker("http://[", options).terminate();
  } catch {
    // The URL's error, as intended.
  }
  return modules;
}

/**
 * Why Python can't run here, null where it can; undefined until the session says whether the server lets it (spec
 * §7.4), so a block doesn't offer Run only to take it back.
 */
export function useUnavailable(): string | null | undefined {
  const enabled = useQuery({ ...sessionQuery, select: (s) => s.pythonEnabled === true }).data;
  const [here] = useState(runsHere);
  if (enabled === undefined) return undefined;
  if (!enabled) return "switched off on this server";
  return here ? null : "this browser can't run it";
}

/** The line where a block says Python can't run, with the reason. */
export function Unavailable({ reason }: { reason: string }) {
  return <p className="px-3.5 py-2 text-[13px] text-muted">{`Python isn't available here: ${reason.replace(/\.$/, "")}.`}</p>;
}

/** A run's time as the bar shows it: tenths of a second under ten seconds, whole seconds after. */
const seconds = (ms: number) => (ms < 10_000 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000)));

/** The exception's name from the last line of a traceback (`ZeroDivisionError: division by zero`). */
function failureOf(traceback: string): string {
  if (traceback === MEMORY) return MEMORY;
  const last = traceback.trimEnd().split("\n").at(-1) ?? "";
  const name = /^([A-Za-z_][\w.]*)(?::|$)/.exec(last)?.[1];
  return name ? `Failed: ${name}` : "Failed";
}

export type Phase = "idle" | "waiting" | "loading" | "running";

/** How a run through the bar ended; `busy` if one was going already, and nothing was started. */
export type RunEnd = "done" | "failed" | "stopped" | "busy";

/**
 * What a keyboard shortcut and Run all do through the bar: `run` starts a run as Run does, and is nothing while one
 * goes; it settles when the run has ended.
 */
export type BarControl = { run(): Promise<RunEnd> };

const noSession = () => () => {};

/**
 * The polite live region's text. A sentence said again (a second "Finished in 0.8 s") is cleared first and set a
 * moment later, as a screen reader announces only a change.
 */
export function useAnnouncer(): [string, (text: string) => void] {
  const [live, setLive] = useState("");
  const said = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const announce = (text: string) => {
    clearTimeout(timer.current);
    if (text === said.current) {
      setLive("");
      timer.current = setTimeout(() => setLive(text), 100);
    } else setLive(text);
    said.current = text;
  };
  return [live, announce];
}

/**
 * Run/Stop is one button whose label changes, so focus stays on it through a run. `onRun` comes before a run starts
 * (the output is cleared), `onMessage` with each of its messages from the Worker, `onPhase` with each change of phase.
 * A run waits while another of the note's runs goes (its blocks share one Python); its time counts from its turn.
 */
export function PythonBar({
  code,
  notePath,
  frontmatter,
  onRun,
  onMessage,
  onPhase,
  said,
  control,
}: {
  code: string;
  notePath: string;
  frontmatter(): unknown;
  onRun(): void;
  onMessage(m: FromWorker): void;
  onPhase?(phase: Phase): void;
  /** A sentence of the block (Keep output's answer) for the bar's live region, which is the block's only one. */
  said?: string;
  control?: Ref<BarControl>;
}) {
  const runner = useRunner();
  const runnerRef = useRef(runner);
  runnerRef.current = runner;
  const [session, setSession] = useState<PythonSession | null>(null);
  useEffect(() => {
    const held = sessionFor(notePath, (request) => runnerRef.current!(request));
    setSession(held.session);
    return () => {
      setSession(null);
      held.release();
    };
  }, [notePath]);
  // Restart is there while the note has a Python, whichever of its blocks started it.
  const alive = useSyncExternalStore(session ? session.subscribe : noSession, () => session?.alive() ?? false);

  const [phase, setPhase] = useState<Phase>("idle");
  const [since, setSince] = useState(0);
  const [took, setTook] = useState<number | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [live, announce] = useAnnouncer();
  const [, tick] = useState(0);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (said) announce(said);
    // The announcer is stable enough: only a new sentence is said.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [said]);

  const onPhaseRef = useRef(onPhase);
  onPhaseRef.current = onPhase;
  useEffect(() => onPhaseRef.current?.(phase), [phase]);

  useEffect(() => {
    if (phase !== "running") return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const running = () => {
    setPhase("running");
    setSince(Date.now());
    announce("Running");
  };

  const run = async (): Promise<RunEnd> => {
    if (!session) return "busy";
    if (phase !== "idle") {
      session.stop();
      return "busy";
    }
    onRun();
    setLine(null);
    setTook(null);
    // Waiting until the session says the run's turn has come, which it may say at once.
    setPhase("waiting");
    announce("Waiting");
    let failure: string | null = null;
    let unavailable: string | null = null;
    let ms: number | null = null;
    const ended = await session.run(code, frontmatter(), (m: RunMessage) => {
      if ("kind" in m) {
        if (m.kind === "started") {
          if (!m.loading) return running();
          setPhase("loading");
          announce("Loading Python…");
          return;
        }
        if (m.kind === "loaded") running();
        else if (m.kind === "error") failure ??= m.traceback;
        else if (m.kind === "unavailable") unavailable = m.message;
        else if (m.kind === "done") ms = m.ms;
      }
      onMessage(m);
    });
    setPhase("idle");
    if (ended === "stopped") {
      setLine(STOPPED);
      announce("Stopped");
    } else if (unavailable !== null) {
      setLine(`Python isn't available here: ${unavailable}`);
      announce(unavailable);
    } else {
      setTook(ms);
      announce(ended === "done" ? `Finished in ${seconds(ms ?? 0)} s` : failureOf(failure ?? ""));
    }
    return unavailable !== null ? "failed" : ended;
  };

  useImperativeHandle(control, () => ({ run: () => (phase === "idle" ? run() : Promise.resolve<RunEnd>("busy")) }));

  const restart = () => {
    session?.restart();
    setLine(STOPPED);
    announce("Stopped");
    // Restart goes once the note's Python has: focus moves to Run rather than to nowhere.
    button.current?.focus();
  };

  const busy = phase !== "idle";
  const buttonClass = "inline-flex min-h-8 items-center gap-1.5 rounded-[6px] px-2.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  return (
    <div className="border-b border-line text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-1.5">
        <button ref={button} type="button" onClick={() => void run()} className={`${buttonClass} ${busy ? "border border-line bg-surface-2 text-text" : "bg-accent text-on-accent"}`}>
          {busy ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          {busy ? "Stop" : "Run"}
        </button>
        {alive && (
          <button type="button" onClick={restart} className={`${buttonClass} border border-line bg-surface-2 text-text`}>
            <RotateCcw size={14} aria-hidden />
            Restart
          </button>
        )}
        <p className="min-w-0 flex-1 px-1 text-xs text-text-body">
          <span className="font-semibold">Preview.</span> Python runs in your browser.{" "}
          <a href="https://github.com/SCAI-NGO/kumbukumbu/issues" target="_blank" rel="noreferrer" className="text-accent-text underline underline-offset-[3px]">
            Tell us what you need
          </a>
        </p>
        <span className="inline-flex items-center gap-1.5 px-1 text-[13px] text-muted tabular-nums">
          {busy && <LoaderCircle size={14} aria-hidden className="animate-spin text-accent" />}
          {phase === "waiting"
            ? "Waiting for the block before…"
            : phase === "loading"
              ? "Loading Python (30 MB, once)…"
              : phase === "running"
                ? `Running… ${Math.floor((Date.now() - since) / 1000)} s`
                : took !== null && `${seconds(took)} s`}
        </span>
      </div>
      {line && <p className="px-3.5 pb-2 text-[13px] text-muted">{line}</p>}
      <div role="status" aria-live="polite" className="sr-only">
        {live}
      </div>
    </div>
  );
}
