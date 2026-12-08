// SPDX-License-Identifier: AGPL-3.0-or-later
// The bar of a python block (preview spec §3.1, §3.3): Run/Stop, Restart, the time of the run and one
// polite live region. Shared by the block in Read mode and its block editor.
import { useQuery } from "@tanstack/react-query";
import { LoaderCircle, Play, RotateCcw, Square } from "lucide-react";
import type { TFunction } from "i18next";
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { sessionQuery } from "../api/publications";
import { formatLocale } from "../i18n/i18n";
import { useRunner } from "../queries/fakeRunner";
import { MEMORY, sessionFor, type PythonSession, type RunMessage } from "./session";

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
export function useUnavailable(): "off" | "browser" | null | undefined {
  const enabled = useQuery({ ...sessionQuery, select: (s) => s.pythonEnabled === true }).data;
  const [here] = useState(runsHere);
  if (enabled === undefined) return undefined;
  if (!enabled) return "off";
  return here ? null : "browser";
}

/** The line where a block says Python can't run, with the reason. */
export function Unavailable({ reason }: { reason: "off" | "browser" }) {
  const { t } = useTranslation();
  return <p className="px-3.5 py-2 text-[0.8125rem] text-muted">{t(`python.bar.unavailable.${reason}`)}</p>;
}

/** A run's time as the bar shows it: tenths of a second under ten seconds, whole seconds after. */
const seconds = (ms: number) => (ms < 10_000 ? (ms / 1000).toLocaleString(formatLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : String(Math.round(ms / 1000)));

/** The exception's name from the last line of a traceback (`ZeroDivisionError: division by zero`). */
function failureOf(t: TFunction, traceback: string): string {
  if (traceback === MEMORY) return MEMORY;
  const last = traceback.trimEnd().split("\n").at(-1) ?? "";
  const name = /^([A-Za-z_][\w.]*)(?::|$)/.exec(last)?.[1];
  return name ? t("python.bar.failedWith", { name }) : t("python.bar.failed");
}

export type Phase = "idle" | "waiting" | "loading" | "running";

/** How a run through the bar ended; `busy` if one was going already, and nothing was started. */
export type RunEnd = "done" | "failed" | "stopped" | "busy";

/**
 * What a keyboard shortcut and Run all do through the bar: `run` starts a run as Run does, and is nothing while one
 * goes; it settles when the run has ended. A changed parameter runs `code`, the block's with its new value.
 */
export type BarControl = { run(code?: string): Promise<RunEnd> };

const noSession = () => () => {};

/** The note's Python session, held while the component is mounted (none without a path); starting it is a run's. */
export function useNoteSession(notePath: string | null): PythonSession | null {
  const runner = useRunner();
  const runnerRef = useRef(runner);
  runnerRef.current = runner;
  const [session, setSession] = useState<PythonSession | null>(null);
  useEffect(() => {
    if (!notePath) return;
    const held = sessionFor(notePath, (request) => runnerRef.current!(request));
    setSession(held.session);
    return () => {
      setSession(null);
      held.release();
    };
  }, [notePath]);
  return session;
}

/** Whether the note's session has a Python now, and hears when that changes or a run ends (`version` counts those). */
export function useSessionChanges(session: PythonSession | null): { alive: boolean; version: number } {
  const [version, setVersion] = useState(0);
  useEffect(() => session?.subscribe(() => setVersion((n) => n + 1)), [session]);
  return { alive: session?.alive() ?? false, version };
}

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
  onRun(code: string): void;
  onMessage(m: Exclude<RunMessage, { kind: "started" | "package" }>): void;
  onPhase?(phase: Phase): void;
  /** A sentence of the block (Keep output's answer) for the bar's live region, which is the block's only one. */
  said?: string;
  control?: Ref<BarControl>;
}) {
  const { t } = useTranslation();
  const session = useNoteSession(notePath);
  // Restart is there while the note has a Python, whichever of its blocks started it.
  const alive = useSyncExternalStore(session ? session.subscribe : noSession, () => session?.alive() ?? false);

  const [phase, setPhase] = useState<Phase>("idle");
  const [since, setSince] = useState(0);
  const [took, setTook] = useState<number | null>(null);
  const [line, setLine] = useState<string | null>(null);
  // A lazy package (scipy) loading for the run's import, named in the bar until the run says anything more.
  const [loadingPackage, setLoadingPackage] = useState<string | null>(null);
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
    announce(t("python.bar.running"));
  };

  const run = async (ran = code): Promise<RunEnd> => {
    if (!session) return "busy";
    if (phase !== "idle") {
      session.stop();
      return "busy";
    }
    onRun(ran);
    setLine(null);
    setTook(null);
    // Waiting until the session says the run's turn has come, which it may say at once.
    setPhase("waiting");
    announce(t("python.bar.waiting"));
    let failure: string | null = null;
    let unavailable: string | null = null;
    let ms: number | null = null;
    let packageLoading = false;
    const ended = await session.run(ran, frontmatter(), (m: RunMessage) => {
      if ("kind" in m) {
        if (m.kind === "package") {
          packageLoading = true;
          setLoadingPackage(m.name);
          announce(t("python.bar.loadingPackage", { name: m.name }));
          return;
        }
        if (packageLoading) {
          packageLoading = false;
          setLoadingPackage(null);
        }
        if (m.kind === "started") {
          if (!m.loading) return running();
          setPhase("loading");
          announce(t("python.bar.loading"));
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
    setLoadingPackage(null);
    if (ended === "stopped") {
      setLine(t("python.bar.stopped"));
      announce(t("python.bar.stoppedShort"));
    } else if (unavailable !== null) {
      setLine(t("python.bar.unavailableBecause", { reason: unavailable }));
      announce(unavailable);
    } else {
      setTook(ms);
      announce(ended === "done" ? t("python.bar.finished", { seconds: seconds(ms ?? 0) }) : failureOf(t, failure ?? ""));
    }
    return unavailable !== null ? "failed" : ended;
  };

  useImperativeHandle(control, () => ({ run: (next?: string) => (phase === "idle" ? run(next) : Promise.resolve<RunEnd>("busy")) }));

  const restart = () => {
    session?.restart();
    setLine(t("python.bar.stopped"));
    announce(t("python.bar.stoppedShort"));
    // Restart goes once the note's Python has: focus moves to Run rather than to nowhere.
    button.current?.focus();
  };

  const busy = phase !== "idle";
  const buttonClass = "inline-flex min-h-8 items-center gap-1.5 rounded-[6px] px-2.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  return (
    <div className="border-b border-line text-sm print:hidden">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-1.5">
        <button ref={button} type="button" onClick={() => void run()} className={`${buttonClass} ${busy ? "border border-line bg-surface-2 text-text" : "bg-accent text-on-accent"}`}>
          {busy ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          {busy ? t("python.bar.stop") : t("python.bar.run")}
        </button>
        {alive && (
          <button type="button" onClick={restart} className={`${buttonClass} border border-line bg-surface-2 text-text`}>
            <RotateCcw size={14} aria-hidden />
            {t("python.bar.restart")}
          </button>
        )}
        <span className="flex-1" />
        <span className="inline-flex items-center gap-1.5 px-1 text-[0.8125rem] text-muted tabular-nums">
          {busy && <LoaderCircle size={14} aria-hidden className="animate-spin text-accent" />}
          {phase === "running" && loadingPackage
            ? t("python.bar.loadingPackageOnce", { name: loadingPackage })
            : phase === "waiting"
            ? t("python.bar.waitingBefore")
            : phase === "loading"
              ? t("python.bar.loadingOnce")
              : phase === "running"
                ? t("python.bar.runningFor", { seconds: Math.floor((Date.now() - since) / 1000).toLocaleString(formatLocale()) })
                : took !== null && t("python.bar.took", { seconds: seconds(took) })}
        </span>
      </div>
      {line && <p className="px-3.5 pb-2 text-[0.8125rem] text-muted">{line}</p>}
      <div role="status" aria-live="polite" className="sr-only">
        {live}
      </div>
    </div>
  );
}
