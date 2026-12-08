// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block of the note shown with Keep output wired to the note (preview spec §5.3): the figures saved next to
// the note, then one write of it at its version, as every other write of Read mode.
import { useQueryClient } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { useSaveNote, type NoteView } from "../api/notes";
import { vaultOf } from "../api/paths";
import { afterEntryWrite, editorSettled, UNSAVED } from "../calendar/api";
import { CHANGED_ELSEWHERE } from "../note/PropertyHint";
import { useNoteQuery } from "../queries/noteQuery";
import { putFile } from "../upload/putFile";
import { insertBelow, keepOutput, type RunAbout } from "./keepOutput";
import { writeParam } from "./params";
import { serialiseTable, type Table } from "../note/blocks/tableModel";
import PythonBlock from "./PythonBlock";
import type { OutputItem } from "./PythonOutput";

export default function NotePythonBlock(props: Omit<ComponentProps<typeof PythonBlock>, "onKeep" | "onInsert" | "onParam">) {
  const { t } = useTranslation();
  const { notePath: path, number, start, end } = props;
  const queryClient = useQueryClient();
  const nq = useNoteQuery();
  const save = useSaveNote(path);

  /** What to tell the person once the keep has come to its end. */
  async function keep(items: OutputItem[], ran: Date | undefined, about: RunAbout): Promise<string> {
    try {
      if (!(await editorSettled(path))) return UNSAVED;
      // The text as it is now; the block's end is in the text shown, so a note that has moved on since is not written on.
      const latest = queryClient.getQueryData<NoteView>(["note", path]);
      if (!latest || !nq || latest.content !== nq.content) return CHANGED_ELSEWHERE;
      const result = await keepOutput(items, {
        path,
        block: number,
        end: nq.bodyStart + end,
        ran,
        about,
        note: latest,
        putFile: (vault, file, bytes, version) => putFile(vault, file, bytes, version),
        save: (content, version) => save.mutateAsync({ content, version }),
      });
      // The conflict's sentence, as the note's other Read mode writes say it.
      if (result.kind === "conflict") return t("python.block.conflict");
      void afterEntryWrite(queryClient, vaultOf(path), path);
      return t("python.block.kept");
    } catch (err) {
      return errorText(err);
    }
  }

  /** Insert as table (ADR 0113): the table right below the block, past its kept output, in one write of the note. */
  async function insert(table: Table): Promise<string> {
    try {
      if (!(await editorSettled(path))) return UNSAVED;
      const latest = queryClient.getQueryData<NoteView>(["note", path]);
      if (!latest || !nq || latest.content !== nq.content) return CHANGED_ELSEWHERE;
      const result = await save.mutateAsync({ content: insertBelow(latest.content, nq.bodyStart + end, serialiseTable(table)), version: latest.version });
      if ("conflict" in result) return t("python.block.conflict");
      void afterEntryWrite(queryClient, vaultOf(path), path);
      return t("python.output.inserted");
    } catch (err) {
      return errorText(err);
    }
  }

  /** A parameter's new value (ADR 0141): its line of the block written, one version of the note. */
  async function param(line: number, was: string, now: string): Promise<string> {
    try {
      if (!(await editorSettled(path))) return UNSAVED;
      const latest = queryClient.getQueryData<NoteView>(["note", path]);
      if (!latest || !nq || latest.content !== nq.content) return CHANGED_ELSEWHERE;
      if (start === undefined) return CHANGED_ELSEWHERE;
      const next = writeParam(latest.content, nq.bodyStart + start, nq.bodyStart + end, line, was, now);
      if (next === null) return CHANGED_ELSEWHERE;
      const result = await save.mutateAsync({ content: next, version: latest.version });
      if ("conflict" in result) return t("python.block.conflict");
      void afterEntryWrite(queryClient, vaultOf(path), path);
      return "";
    } catch (err) {
      return errorText(err);
    }
  }

  return <PythonBlock {...props} onKeep={keep} onInsert={insert} onParam={param} />;
}
