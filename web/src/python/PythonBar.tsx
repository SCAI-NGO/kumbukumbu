// SPDX-License-Identifier: AGPL-3.0-or-later
// The bar of a python block (preview spec §3.1, §3.3): Run/Stop, Restart, the preview line, the time of the run and one
// polite live region. Shared by the block in Read mode and its block editor.
import { useQuery } from "@tanstack/react-query";
import { LoaderCircle, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { sessionQuery } from "../api/publications";
import { useRunner } from "../queries/fakeRunner";
import type { FromWorker } from "./protocol";
import { MEMORY, sessionFor, type PythonSession } from "./session";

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

type Phase = { kind: "idle" } | { kind: "loading" | "running"; since: number };

/**
 * Run/Stop is one button whose label changes, so focus stays on it through a run. `onRun` comes before a run starts
 * (the output is cleared), `onMessage` with each of its messages.
 */
export function PythonBar({
  code,
  notePath,
  frontmatter,
  onRun,
  onMessage,
}: {
  code: string;
  notePath: string;
  frontmatter(): unknown;
  onRun(): void;
  onMessage(m: FromWorker): void;
}) {
  const runner = useRunner();
  const runnerRef = useRef(runner);
  runnerRef.current = runner;
  const held = useRef<PythonSession | null>(null);
  useEffect(() => {
    const { session, release } = sessionFor(notePath, (request) => runnerRef.current!(request));
    held.current = session;
    return () => {
      held.current = null;
      release();
    };
  }, [notePath]);

  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [took, setTook] = useState<number | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [live, setLive] = useState("");
  const [ran, setRan] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    if (phase.kind !== "running") return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [phase.kind]);

  const run = async () => {
    const session = held.current;
    if (!session) return;
    if (phase.kind !== "idle") return session.stop();
    onRun();
    setLine(null);
    setTook(null);
    setRan(true);
    let failure: string | null = null;
    let unavailable: string | null = null;
    let ms: number | null = null;
    const result = session.run(code, frontmatter(), (m) => {
      if ("kind" in m) {
        if (m.kind === "loaded") {
          setPhase({ kind: "running", since: Date.now() });
          setLive("Running");
        } else if (m.kind === "error") failure ??= m.traceback;
        else if (m.kind === "unavailable") unavailable = m.message;
        else if (m.kind === "done") ms = m.ms;
      }
      onMessage(m);
    });
    const loading = session.state() === "loading";
    setPhase({ kind: loading ? "loading" : "running", since: Date.now() });
    setLive(loading ? "Loading Python…" : "Running");
    const ended = await result;
    setPhase({ kind: "idle" });
    if (ended === "stopped") {
      setLine(STOPPED);
      setLive("Stopped");
    } else if (unavailable !== null) {
      setLine(`Python isn't available here: ${unavailable}`);
      setLive(unavailable);
    } else {
      setTook(ms);
      setLive(ended === "done" ? `Finished in ${seconds(ms ?? 0)} s` : failureOf(failure ?? ""));
    }
  };

  const restart = () => {
    held.current?.restart();
    setLine(STOPPED);
    setLive(STOPPED);
  };

  const busy = phase.kind !== "idle";
  const button = "inline-flex min-h-8 items-center gap-1.5 rounded-[6px] px-2.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  return (
    <div className="border-b border-line text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-1.5">
        <button type="button" onClick={() => void run()} className={`${button} ${busy ? "border border-line bg-surface-2 text-text" : "bg-accent text-on-accent"}`}>
          {busy ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          {busy ? "Stop" : "Run"}
        </button>
        {ran && (
          <button type="button" onClick={restart} className={`${button} border border-line bg-surface-2 text-text`}>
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
          {phase.kind === "loading"
            ? "Loading Python (30 MB, once)…"
            : phase.kind === "running"
              ? `Running… ${Math.floor((Date.now() - phase.since) / 1000)} s`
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
