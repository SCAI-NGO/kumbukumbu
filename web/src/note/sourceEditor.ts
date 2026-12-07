// SPDX-License-Identifier: AGPL-3.0-or-later

const storageKey = "kumbu.sourceEditor";

/** Write mode's editor: the plain textarea, or CodeMirror (ADR 0085), on trial until it replaces the textarea. */
export type SourceEditor = "textarea" | "codemirror";

/**
 * Settings › Editor's choice, kept per device like "Refresh Read mode automatically" (no secret, nothing of a note);
 * storage may be blocked, so every access is guarded. Read as Write mode starts: a change applies from the next one.
 */
export function storedSourceEditor(): SourceEditor {
  try {
    return localStorage.getItem(storageKey) === "codemirror" ? "codemirror" : "textarea";
  } catch {
    return "textarea";
  }
}

export function setSourceEditor(editor: SourceEditor): void {
  try {
    if (editor === "codemirror") localStorage.setItem(storageKey, editor);
    else localStorage.removeItem(storageKey);
  } catch {
    // Not kept: Write mode stays on the textarea.
  }
}
