// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import FormDialog from "../board/FormDialog";
import { useMentions } from "../callouts/api";
import { labelClass } from "../components/form";

/** A refusal shown in the dialog, which stays open with the text typed. */
class NotWritten extends Error {
  constructor(readonly said: string) {
    super("not written");
  }
}

/**
 * The comment dialog (teamwork design §1.2): the commented text, a field, and the people the writer may mention as
 * chips, which insert `@handle` at the caret. Nothing says whether a mention typed by hand names anyone. `onComment`
 * writes the comment and answers why it wasn't, or null once it was; the dialog then closes.
 */
export default function CommentDialog({ vault, excerpt, onComment, onClose }: { vault: string; excerpt: string; onComment(text: string): Promise<string | null>; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const people = useMentions(vault).data ?? [];

  const mention = (handle: string) => {
    const box = field.current;
    const start = box?.selectionStart ?? text.length;
    const end = box?.selectionEnd ?? text.length;
    const before = text.slice(0, start);
    const after = text.slice(end);
    // A mention needs a non-word character before it; a space after it parts it from what follows.
    const inserted = `${before && !/\s$/.test(before) ? " " : ""}@${handle}${/^\s/.test(after) ? "" : " "}`;
    setText(before + inserted + after);
    const caret = before.length + inserted.length;
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(caret, caret);
    });
  };

  return (
    <FormDialog
      title={t("note.comment.title")}
      submitLabel={t("note.comment.submit")}
      ready={text.trim() !== ""}
      onCancel={onClose}
      errorTextOf={(err): ReactNode => (err instanceof NotWritten ? err.said : errorText(err))}
      onSubmit={async () => {
        const said = await onComment(text.trim());
        if (said) throw new NotWritten(said);
        onClose();
      }}
    >
      {excerpt && <p className="border-l-[3px] border-line pl-3 text-[0.9375rem] break-words text-muted">{excerpt}</p>}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-text`} className={labelClass}>
          {t("note.comment.text")}
        </label>
        <textarea
          ref={field}
          id={`${id}-text`}
          data-autofocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          className="w-full rounded-[0.625rem] border border-line bg-surface px-3 py-2.5 text-base text-text placeholder:text-dim focus:border-accent focus:outline-none"
        />
      </div>
      {people.length > 0 && (
        <div role="group" aria-labelledby={`${id}-mention`} className="flex flex-col gap-1.5">
          <span id={`${id}-mention`} className={labelClass}>
            {t("note.comment.mention")}
          </span>
          <div className="flex flex-wrap gap-2">
            {people.map((p) => (
              <button
                key={p.handle}
                type="button"
                title={`@${p.handle}`}
                // The caret stays where it was in the field.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => mention(p.handle)}
                className="min-h-9 rounded-full border border-line bg-surface-2 px-3 text-[0.875rem] text-text hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent"
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </FormDialog>
  );
}
