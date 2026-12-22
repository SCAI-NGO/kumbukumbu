// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { Sheet } from "../components/Sheet";
import { useOpenNote } from "../shell/openInPane";
import { acceptPrompt, readAcceptance } from "./api";
import { closeAcceptance, closePrompts, closeStudio, useAiRun, type Accepting } from "./run";
import { visible } from "./visible";
import { wordDiff } from "./wordDiff";

/** The acceptance asked for, rendered once by the shell, over whatever asked for it. */
export default function AcceptHost() {
  const accepting = useAiRun((s) => s.accepting);
  return accepting ? <AcceptSheet key={accepting.prompt} {...accepting} /> : null;
}

/**
 * A prompt others can change, as it is stored, before it first runs or after a change (deepened AI actions spec §2.2):
 * its whole note as plain text, what shows nothing by its code, with what changed since it was last accepted marked.
 * Accept goes on with what asked for it.
 */
function AcceptSheet({ prompt, then }: Accepting) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const openNote = useOpenNote();
  // Read when asked for, never from an earlier sheet.
  const asked = useQuery({ queryKey: ["aiAcceptance", prompt], queryFn: () => readAcceptance(prompt), staleTime: Infinity, gcTime: 0, retry: false });
  const accept = useMutation({
    mutationFn: (text: string) => acceptPrompt(prompt, text),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["aiPrompts"] });
      // Closed meanwhile: accepted, but nothing goes on.
      if (useAiRun.getState().accepting?.then !== then) return;
      closeAcceptance();
      then();
    },
    // Changed between showing and accepting: shown as it is now.
    onError: (e) => e instanceof HttpError && e.status === 409 && void asked.refetch(),
  });
  const view = asked.data;
  const parts = useMemo(() => view && (view.before === null ? [{ kind: "same" as const, text: visible(view.text) }] : wordDiff(visible(view.before), visible(view.text))), [view]);
  const problem = asked.error ?? accept.error;

  return (
    <Sheet title={t("ai.accept.title")} onClose={closeAcceptance}>
      <p className="text-text-body">{t("ai.accept.why")}</p>
      {view && parts && (
        <>
          <p className="text-sm break-words text-muted">
            {visible(view.path)} · {t("ai.accept.changedBy", { name: view.changedBy })}
          </p>
          {view.acceptance === "changed" && <p className="text-sm text-text-body">{t(view.before === null ? "ai.accept.changedWhole" : "ai.accept.changed")}</p>}
          {/* Never cut or scrolling in itself: Accept stands below its last line. */}
          <pre role="region" aria-label={t("ai.accept.text")} className="flex-none rounded-[12px] border border-line bg-bg px-3 py-2 font-mono text-sm wrap-anywhere whitespace-pre-wrap text-text">
            {parts.map((part, i) =>
              part.kind === "same" ? (
                <span key={i}>{part.text}</span>
              ) : part.kind === "removed" ? (
                <del key={i} className="bg-danger/15 text-danger">
                  {part.text}
                </del>
              ) : (
                <ins key={i} className="bg-accent/20">
                  {part.text}
                </ins>
              ),
            )}
          </pre>
        </>
      )}
      {problem && <FormError>{errorText(problem)}</FormError>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!view || asked.isFetching || accept.isPending} onClick={() => view && accept.mutate(view.text)} className={primaryButtonClass}>
          {t("ai.accept.accept")}
        </button>
        <button
          type="button"
          onClick={() => {
            closeAcceptance();
            closePrompts();
            closeStudio();
            openNote(prompt);
          }}
          className={secondaryButtonClass}
        >
          {t("ai.accept.open")}
        </button>
        <button type="button" onClick={closeAcceptance} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
      </div>
    </Sheet>
  );
}
