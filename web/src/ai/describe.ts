// SPDX-License-Identifier: AGPL-3.0-or-later
// The description of a picture (understanding documents design §2): its run, and what it leaves in a note.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseLinks } from "eidolon-core/links/parse";
import { codeLines } from "eidolon-core/links/text";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { inVault, titleOf, vaultOf } from "../api/paths";
import { i18n } from "../i18n/i18n";
import { describePicture, remember, type AiLevel } from "./api";
import { noteParts, numberedName } from "./compose";
import type { RunProgress } from "./run";

/** The description as a callout, as the skill ingest-attachments writes it. */
function calloutOf(description: string): string[] {
  const lines = description.trim().split(/\r?\n/);
  return [`> [!described] ${i18n.t("ai.describe.word")}`, ...lines.map((line) => (line.trim() ? `> ${line}` : ">"))];
}

const quoted = /^ {0,3}>/;
const described = /^ {0,3}>\s*\[!described\]/i;
const heading = /^ {0,3}#{1,6}(\s|$)/;
const listItem = /^\s*([-*+]|\d{1,9}[.)])\s/;
const indented = /^( {2,}|\t)/;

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
  const places = parseLinks(body)
    .filter((link) => link.embed && names(link.target, image))
    .map((link) => {
      const end = blockEnd(link.line);
      const next = pastBlanks(end);
      return { end, callout: next < lines.length && described.test(lines[next]) ? next : null };
    });
  if (places.length === 0) return null;
  const { end, callout } = places.find((place) => place.callout !== null) ?? places[0];

  let rest = callout ?? end;
  if (callout !== null) while (rest < lines.length && quoted.test(lines[rest])) rest++;
  const eol = body.includes("\r\n") ? "\r" : "";
  const before = raw.slice(0, callout ?? end);
  // The last line has no line break of its own to take a `\r` from.
  if (end === raw.length) before[before.length - 1] = lines[end - 1] + eol;
  const gap = blank(before.length - 1) ? [] : [eol];
  const after = rest < lines.length && blank(rest) ? [] : [rest < lines.length ? eol : ""];
  return { text: head + [...before, ...gap, ...calloutOf(description).map((line) => line + eol), ...after, ...raw.slice(rest)].join("\n"), replaced: callout !== null };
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
 * shown). `again` runs it anew, in place of the one going on; `stop` keeps the text so far, to copy.
 */
export function useDescription(path: string, version: string, first: AiLevel) {
  const queryClient = useQueryClient();
  const [run, setRun] = useState(() => begun(first));
  const abort = useRef<AbortController | null>(null);
  const file = useRef(version);
  file.current = version;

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
      remember(queryClient, "describe", level, null);
      try {
        let text = "";
        const body = { vault: vaultOf(path), path: inVault(path), version: file.current, level, language: i18n.language };
        for await (const frame of describePicture(body, controller.signal)) {
          if (frame.t === "start") {
            upstream = frame.upstream ?? upstream;
            update({ model: frame.model, upstream: frame.upstream, effort: frame.effort, level: frame.level });
          } else if (frame.t === "thinking") update({ thought: frame.n });
          else if (frame.t === "text") update({ phase: "writing", text: (text += frame.d) });
          else if (frame.t === "done") return void (frame.stop === "refusal" ? end({ phase: "failed", stop: frame.stop, error: i18n.t("ai.describe.refusal", { upstream }) }) : end({ phase: "done", stop: frame.stop }));
          else return void fail(frame.kind === "too-long" ? i18n.t("ai.describe.tooLarge") : i18n.t(`ai.result.errors.${frame.kind}`, { upstream }));
        }
        fail(i18n.t("ai.result.brokeOff"));
      } catch (e) {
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
  return { run, again: (level: AiLevel) => void again(level), stop };
}
