// SPDX-License-Identifier: AGPL-3.0-or-later
import { isView, type Caret, type SourceArea } from "./sourceArea";

/** The selection's moving end, where the caret stands. */
export const headOf = (area: SourceArea) => (area.selectionDirection === "backward" ? area.selectionStart : area.selectionEnd);

/** What a line of the textarea's text wraps by; the rest of its look doesn't move the caret. */
export const MIRRORED = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "tabSize", "textIndent", "textTransform", "wordSpacing"] as const;

/**
 * Where the caret (the selection's moving end), or the place `at` in the text, stands on screen: a textarea doesn't say,
 * so its text up to there is laid out again in a hidden copy over it, with a mark at the end. CodeMirror knows.
 */
export function caretOf(area: SourceArea, at = headOf(area)): Caret {
  if (isView(area)) return area.caret(at);
  const style = getComputedStyle(area);
  const box = area.getBoundingClientRect();
  const mirror = document.createElement("div");
  for (const key of MIRRORED) mirror.style[key] = style[key];
  // The text's own width: inside the border and without the scrollbar.
  Object.assign(mirror.style, {
    position: "fixed",
    left: `${box.left + area.clientLeft}px`,
    top: `${box.top + area.clientTop}px`,
    width: `${area.clientWidth}px`,
    boxSizing: "border-box",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  mirror.textContent = area.value.slice(0, at);
  const mark = document.createElement("span");
  mark.dataset.caret = "";
  mark.textContent = "\u200b";
  mirror.append(mark);
  document.body.append(mirror);
  const spot = mark.getBoundingClientRect();
  mirror.remove();
  return { left: spot.left - area.scrollLeft, top: spot.top - area.scrollTop, bottom: spot.bottom - area.scrollTop };
}
