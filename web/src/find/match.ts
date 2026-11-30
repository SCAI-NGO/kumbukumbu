// SPDX-License-Identifier: AGPL-3.0-or-later
// Matches a find the way the server's replace does (src/Kumbu.Core/Notes/Replacer.cs), so the find bar and "replace in
// all notes" agree: the same word rule and the same replacement syntax.

export type FindOptions = { regex: boolean; ignoreCase: boolean; word: boolean };
export type Found = { start: number; end: number };

const wordEdge = "[\\p{L}\\p{N}_]";

/** The pattern for `find`, or what is wrong with it. Always global, multiline and Unicode. */
export function compile(find: string, options: FindOptions): RegExp | { error: string } {
  const source = options.regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flags = `gmu${options.ignoreCase ? "i" : ""}`;
  try {
    // Checked alone first: wrapped in a group, "a)(b" would pass for a pattern.
    const bare = new RegExp(source, flags);
    return options.word ? new RegExp(`(?<!${wordEdge})(?:${source})(?!${wordEdge})`, flags) : bare;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Past an empty match at `at`, by a whole code point. */
const skip = (text: string, at: number) => at + ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1);

/** Every match, in order; an empty match is kept and the search moves on past it. */
export function findAll(text: string, pattern: RegExp, limit = 10_000): Found[] {
  const re = new RegExp(pattern.source, pattern.flags);
  const found: Found[] = [];
  for (let m = re.exec(text); m && found.length < limit; m = re.exec(text)) {
    found.push({ start: m.index, end: m.index + m[0].length });
    if (m[0] === "") re.lastIndex = skip(text, re.lastIndex);
  }
  return found;
}

/**
 * `replacement` for one match: `$1`…, `$<name>`, `$&` and `$$`. The rules are the server's: `$nn` takes two digits
 * only where that group exists, else one digit and the next as text; a group that does not exist, `$0` and an
 * unclosed `$<` stay as typed.
 */
function substitute(replacement: string, m: RegExpExecArray): string {
  const groups = m.length - 1;
  let result = "";
  for (let i = 0; i < replacement.length; i++) {
    const next = replacement[i + 1] ?? "";
    if (replacement[i] !== "$") result += replacement[i];
    else if (next === "$") result += replacement[++i];
    else if (next === "&") {
      result += m[0];
      i++;
    } else if (next >= "1" && next <= "9") {
      const after = replacement[i + 2] ?? "";
      const two = after >= "0" && after <= "9" ? Number(next + after) : 0;
      const group = two >= 1 && two <= groups ? two : Number(next);
      if (group > groups) result += "$";
      else {
        result += m[group] ?? "";
        i += group >= 10 ? 2 : 1;
      }
    } else if (next === "<" && replacement.indexOf(">", i + 2) > i + 2) {
      const close = replacement.indexOf(">", i + 2);
      const name = replacement.slice(i + 2, close);
      if (m.groups && name in m.groups) {
        result += m.groups[name] ?? "";
        i = close;
      } else result += "$";
    } else result += "$";
  }
  return result;
}

/** What the match `found` becomes, to show beside it. */
export function replacementOf(text: string, found: Found, pattern: RegExp, replacement: string, regex: boolean): string {
  if (!regex) return replacement;
  // Sticky, so that a lookbehind sees the text before the match as it did in the search.
  const re = new RegExp(pattern.source, pattern.flags.replace("g", "") + "y");
  re.lastIndex = found.start;
  const m = re.exec(text);
  return m && m.index === found.start ? substitute(replacement, m) : text.slice(found.start, found.end);
}

/** The text with every match replaced; `first` and `last` bound the changed region, for one undoable edit. */
export function replaceAll(text: string, pattern: RegExp, replacement: string, regex: boolean): { text: string; count: number; first: number; last: number } {
  const re = new RegExp(pattern.source, pattern.flags);
  let result = "";
  let at = 0;
  let count = 0;
  let first = 0;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (count === 0) first = m.index;
    last = m.index + m[0].length;
    count++;
    result += text.slice(at, m.index) + (regex ? substitute(replacement, m) : replacement);
    at = last;
    if (m[0] === "") re.lastIndex = skip(text, re.lastIndex);
  }
  return { text: result + text.slice(at), count, first, last };
}

/** Why the replacement can't be used with regex, or null; the server refuses the same forms. */
export function checkReplacement(replacement: string): string | null {
  for (let i = 0; i < replacement.length; i++) {
    if (replacement[i] !== "$") continue;
    const next = replacement[i + 1] ?? "";
    if (next === "<" && replacement.indexOf(">", i + 2) > i + 2) i = replacement.indexOf(">", i + 2);
    else if (next !== "" && "{`'_+".includes(next)) return `$${next} is not understood; write $<name> for a named group, $1 for a numbered one, $& for the whole match, $$ for a dollar sign`;
    if (next === "$") i++;
  }
  return null;
}
