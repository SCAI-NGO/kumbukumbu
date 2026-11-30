// SPDX-License-Identifier: AGPL-3.0-or-later

/** The selection's moving end, where the caret stands. */
export const headOf = (area: HTMLTextAreaElement) => (area.selectionDirection === "backward" ? area.selectionStart : area.selectionEnd);

/** What a line of the textarea's text wraps by; the rest of its look doesn't move the caret. */
export const MIRRORED = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "tabSize", "textIndent", "textTransform", "wordSpacing"] as const;

/**
 * Where the caret (the selection's moving end) stands on screen: a textarea doesn't say, so its text up to there is laid
 * out again in a hidden copy over it, with a mark at the end.
 */
export function caretOf(area: HTMLTextAreaElement) {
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
  mirror.textContent = area.value.slice(0, headOf(area));
  const mark = document.createElement("span");
  mark.dataset.caret = "";
  mark.textContent = "\u200b";
  mirror.append(mark);
  document.body.append(mirror);
  const at = mark.getBoundingClientRect();
  mirror.remove();
  return { left: at.left - area.scrollLeft, top: at.top - area.scrollTop, bottom: at.bottom - area.scrollTop };
}
