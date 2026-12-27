// SPDX-License-Identifier: AGPL-3.0-or-later
// The description of a picture (understanding documents design §2): its run, and what it leaves in a note.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseLinks } from "eidolon-core/links/parse";
import { codeLines } from "eidolon-core/links/text";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { fileKindOf, inVault, titleOf, vaultOf } from "../api/paths";
import { i18n } from "../i18n/i18n";
import { askIfUntold } from "../outside/store";
import { describePicture, remember, type AiLevel } from "./api";
import { noteParts, numberedName } from "./compose";
import type { RunProgress } from "./run";

// A lone \r ends a line in Markdown too, and what comes from a picture must not get out of its callout.
const lineEnd = /\r\n?|\n/;

/** The description as a callout, as the skill ingest-attachments writes it; `of`: the picture as its link names it, where the callout says so. */
function calloutOf(description: string, of?: string): string[] {
  const lines = description.trim().split(lineEnd);
  return [`> [!described] ${i18n.t("ai.describe.word")}${of ? `: ${of}` : ""}`, ...lines.map((line) => (line.trim() ? `> ${line}` : ">"))];
}

/** What a model wrote with what would open a comment, and hide the rest of the note, as text: `%%` and `<!--` outside fenced code.
 * Also within code in a line, as what counts as that has rules of its own; a backslash too many is better than a text half hidden. */
export function withoutComments(text: string): string {
  const lines = text.split(lineEnd);
  const code = codeLines(lines);
  return lines.map((line, i) => (code[i] ? line : line.replace(/%{2,}|<!--/g, (m) => (m === "<!--" ? "<\\!--" : m.replaceAll("%", "\\%"))))).join("\n");
}

const quoted = /^ {0,3}>/;
const described = /^ {0,3}>\s*\[!described\]/i;
const heading = /^ {0,3}#{1,6}(\s|$)/;
const listItem = /^\s*([-*+]|\d{1,9}[.)])\s/;
const indented = /^( {2,}|\t)/;

const isPicture = (target: string) => fileKindOf(`/_/${target}`) === "image";

const segmentsOf = (path: string) => path.normalize("NFC").toLowerCase().split("/").filter((s) => s !== "" && s !== "." && s !== "..");

/** Whether a link's target names the file at `path`: by its name, and by as much of its folder as the link gives. */
function names(target: string, path: string): boolean {
  const [wanted, file] = [segmentsOf(target), segmentsOf(path)];
  return wanted.length > 0 && wanted.length <= file.length && wanted.every((s, i) => s === file[file.length - wanted.length + i]);
}

/**
 * The note's text with `description` as a callout below the block that embeds the picture at `image`, or in place of the
 * described callout that stands there already; null where the note doesn't embed it. A block goes up to the next blank line
 * outside code, and in a list on to what is indented under its item, so that no list, table, quote or code is cut in two.
 * Below a block with other pictures too, each has a callout of its own, which names it.
 */
export function withDescription(note: string, image: string, description: string): { text: string; replaced: boolean } | null {
  const { head, body } = noteParts(note);
  const raw = body.split("\n");
  const lines = raw.map((line) => line.replace(/\r$/, ""));
  const code = codeLines(lines);
  const blank = (i: number) => !code[i] && lines[i].trim() === "";
  const pastBlanks = (from: number) => {
    let i = from;
    while (i < lines.length && blank(i)) i++;
    return i;
  };

  const pastCallout = (from: number) => {
    let i = from;
    while (i < lines.length && quoted.test(lines[i])) i++;
    return i;
  };

  const blockEnd = (at: number) => {
    let start = at;
    while (start > 0 && !blank(start - 1)) start--;
    const list = lines.slice(start, at + 1).some((line) => listItem.test(line)) || indented.test(lines[at]);
    for (let i = at + 1; i < lines.length; i++) {
      if (code[i]) continue;
      if (heading.test(lines[i]) || described.test(lines[i])) return i;
      if (!blank(i)) continue;
      const next = pastBlanks(i);
      if (!list || next === lines.length || !indented.test(lines[next])) return i;
      i = next - 1;
    }
    return lines.length;
  };
  const embeds = parseLinks(body).filter((link) => link.embed);
  // Two pictures may have the same name: the link that gives more of the folder is the one.
  const mine = embeds.filter((link) => names(link.target, image));
  const most = Math.max(...mine.map((link) => segmentsOf(link.target).length));
  const itself = mine.filter((link) => segmentsOf(link.target).length === most);
  const places = itself.map((link) => {
    const end = blockEnd(link.line);
    const shared = embeds.some((other) => isPicture(other.target) && !itself.includes(other) && blockEnd(other.line) === end);
    const of = shared ? link.target : undefined;
    let past = end;
    for (let at = pastBlanks(end); at < lines.length && described.test(lines[at]); at = pastBlanks(past)) {
      past = pastCallout(at);
      // One that names a picture is that picture's, whatever stands above it now.
      const named = /: (.+)$/.exec(lines[at].trimEnd())?.[1];
      if (named && isPicture(named) ? named === link.target : !shared) return { end, callout: at, of };
    }
    return { end: past, callout: null, of };
  });
  if (places.length === 0) return null;
  const { end, callout, of } = places.find((place) => place.callout !== null) ?? places[0];

  const rest = callout === null ? end : pastCallout(callout);
  const eol = body.includes("\r\n") ? "\r" : "";
  const before = raw.slice(0, callout ?? end);
  // The last line has no line break of its own to take a `\r` from.
  if (end === raw.length) before[before.length - 1] = lines[end - 1] + eol;
  const gap = blank(before.length - 1) ? [] : [eol];
  const after = rest < lines.length && blank(rest) ? [] : [rest < lines.length ? eol : ""];
  return { text: head + [...before, ...gap, ...calloutOf(description, of).map((line) => line + eol), ...after, ...raw.slice(rest)].join("\n"), replaced: callout !== null };
}

/** The picture's name without its extension: what a note about it is called. */
const stemOf = (image: string) => titleOf(image).replace(/\.[^.]+$/, "");

/** Where the `n`th try of a picture's own note goes: beside it, named after it, from 2 on numbered. */
export const describedNoteName = (image: string, n: number) => numberedName(image.slice(0, image.lastIndexOf("/") + 1), stemOf(image), "", n);

/** A picture's own note: the picture, the description below it. */
export function describedNoteText(image: string, description: string): string {
  const name = titleOf(image);
  const encoded = encodeURIComponent(name).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
  const embed = /[[\]|#^\\]/.test(name) ? `![](${encoded})` : `![[${name}]]`;
  return `${embed}\n\n${calloutOf(description).join("\n")}\n`;
}

const begun = (level: AiLevel): RunProgress => ({ level, model: null, upstream: null, effort: null, phase: "thinking", thought: 0, text: "", startedAt: Date.now(), endedAt: null, stop: null, error: null });

/**
 * The description of the picture at `path`, begun as this mounts and ended as it goes (the panel closed, another file
 * shown). `again` runs it anew, in place of the one going on; `stop` keeps the text so far, to copy. `stale`: the picture was
 * replaced since the run began.
 */
export function useDescription(path: string, version: string, first: AiLevel) {
  const queryClient = useQueryClient();
  const [run, setRun] = useState(() => begun(first));
  const abort = useRef<AbortController | null>(null);
  const file = useRef(version);
  file.current = version;
  const [of, setOf] = useState(version);

  const again = useCallback(
    async (level: AiLevel) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      let upstream = i18n.t("ai.result.provider");
      const update = (change: Partial<RunProgress>) => !controller.signal.aborted && setRun((r) => ({ ...r, ...change }));
      const end = (change: Partial<RunProgress>) => update({ endedAt: Date.now(), ...change });
      const fail = (error: string) => end({ phase: "failed", error });
      setRun(begun(level));
      setOf(file.current);
      remember(queryClient, "describe", level, null);
      try {
        let text = "";
        const body = { vault: vaultOf(path), path: inVault(path), version: file.current, level, language: i18n.language };
        for await (const frame of describePicture(body, controller.signal)) {
          if (frame.t === "start") {
            upstream = frame.upstream ?? upstream;
            update({ model: frame.model, upstream: frame.upstream, effort: frame.effort, level: frame.level });
          } else if (frame.t === "thinking") update({ thought: frame.n });
          else if (frame.t === "text") update({ phase: "writing", text: withoutComments((text += frame.d)) });
          else if (frame.t === "done") return void (frame.stop === "refusal" ? end({ phase: "failed", stop: frame.stop, error: i18n.t("ai.describe.refusal", { upstream }) }) : end({ phase: "done", stop: frame.stop }));
          else return void fail(frame.kind === "too-long" ? i18n.t("ai.describe.tooLarge") : i18n.t(`ai.result.errors.${frame.kind}`, { upstream }));
        }
        fail(i18n.t("ai.result.brokeOff"));
      } catch (e) {
        if (askIfUntold(e, "picture", () => !controller.signal.aborted && void again(level))) return fail(i18n.t("outside.notSent"));
        // Replaced since it was opened: read again, so that the next run is of the picture as it is now.
        if (e instanceof HttpError && e.status === 409) void queryClient.invalidateQueries({ queryKey: ["version", path] });
        fail(errorText(e));
      }
    },
    [queryClient, path],
  );

  useEffect(() => {
    void again(first);
    return () => abort.current?.abort();
    // Begun once; another level runs by `again`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);

  const stop = () => {
    abort.current?.abort();
    setRun((r) => ({ ...r, phase: "stopped", endedAt: Date.now() }));
  };
  return { run, again: (level: AiLevel) => void again(level), stop, stale: of !== version };
}
