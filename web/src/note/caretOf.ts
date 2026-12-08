// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Caret, SourceArea } from "./sourceArea";

/** The selection's moving end, where the caret stands. */
export const headOf = (area: SourceArea) => (area.selectionDirection === "backward" ? area.selectionStart : area.selectionEnd);

/** Where the caret (the selection's moving end), or the place `at` in the text, stands on screen. */
export const caretOf = (area: SourceArea, at = headOf(area)): Caret => area.caret(at);
