// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block's parameters as controls (ADR 0141): Colab's forms, verbatim, so a Colab notebook opened as a note
// (ADR 0114) shows its controls. `x = 300  # @param {type:"slider", min:10, max:600, step:10}` is a slider over x.

export type Value = string | number | boolean;

export type Control =
  | { kind: "dropdown"; options: (string | number)[] }
  | { kind: "slider"; min: number; max: number; step: number }
  | { kind: "boolean" }
  | { kind: "string" }
  | { kind: "number"; integer?: true };

/** A parameter: its variable, its line among the block's (the first 0), its control and the value the code gives it. */
export type Param = { name: string; line: number; control: Control; value: Value };

/** A top-level assignment with Colab's marker: the name, the value's text, the marker's form. */
const assignment = /^([A-Za-z_]\w*)(\s*=\s*)(.*?)(\s*#\s*@param\b\s*)(.*)$/;

/** A Python literal Colab writes: a string in either quotes, a number, True or False. */
function valueOf(text: string): Value | null {
  const t = text.trim();
  if (t === "True" || t === "False") return t === "True";
  if (/^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return Number(t);
  const quoted = /^(["'])((?:\\.|(?!\1).)*)\1$/.exec(t);
  return quoted ? quoted[2].replace(/\\(.)/g, "$1") : null;
}

/** Colab's options, `{type:"slider", min:10}` (keys unquoted) or a list `["a", 'b', 3]`, as JSON reads them. */
function optionsOf(text: string): unknown {
  const json = text
    .trim()
    .replace(/'((?:\\.|[^'\\])*)'/g, (_, s: string) => JSON.stringify(s.replace(/\\(.)/g, "$1")))
    .replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":');
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function controlOf(form: string): Control | null {
  // A dropdown's list may be followed by Colab's `{allow-input: true}`, which offers the list all the same.
  const list = /^(\[.*\])\s*(\{.*\})?\s*$/.exec(form.trim());
  if (list) {
    const options = optionsOf(list[1]);
    return Array.isArray(options) && options.length > 0 && options.every((o) => typeof o === "string" || typeof o === "number") ? { kind: "dropdown", options } : null;
  }
  const o = optionsOf(form) as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  if (o.type === "slider") {
    const [min, max, step] = [o.min, o.max, o.step ?? 1].map(Number);
    return Number.isFinite(min) && Number.isFinite(max) && max > min && step > 0 ? { kind: "slider", min, max, step } : null;
  }
  if (o.type === "boolean" || o.type === "string" || o.type === "number") return { kind: o.type };
  if (o.type === "integer") return { kind: "number", integer: true };
  return null;
}

/** Whether `value` is one the control can show. */
function fits(control: Control, value: Value) {
  if (control.kind === "boolean") return typeof value === "boolean";
  if (control.kind === "string") return typeof value === "string";
  if (control.kind === "dropdown") return control.options.includes(value as string | number);
  return typeof value === "number";
}

/** The block's parameters, in their order; a line that isn't one of Colab's forms, or is indented, is code only. */
export function paramsOf(code: string): Param[] {
  const out: Param[] = [];
  code.split("\n").forEach((text, line) => {
    const m = assignment.exec(text);
    if (!m) return;
    const value = valueOf(m[3]);
    const control = controlOf(m[5]);
    if (value === null || !control || !fits(control, value)) return;
    out.push({ name: m[1], line, control, value });
  });
  return out;
}

/** `value` as a Python literal, a string in the quotes `was` had. */
export function literalOf(value: Value, was: string): string {
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return String(value);
  const quote = was.trim().startsWith("'") ? "'" : '"';
  return quote + value.replace(/\\/g, "\\\\").replace(new RegExp(quote, "g"), `\\${quote}`).replace(/\n/g, "\\n") + quote;
}

/** The code with `param` set to `value`: its line's value changed, the rest of it as it was. */
export function withParam(code: string, param: Param, value: Value): string {
  const lines = code.split("\n");
  const m = assignment.exec(lines[param.line] ?? "");
  if (!m) return code;
  lines[param.line] = `${m[1]}${m[2]}${literalOf(value, m[3])}${m[4]}${m[5]}`;
  return lines.join("\n");
}

/**
 * The note's text with line `line` of the block between `start` and `end` (its fence included) changed from `was` to
 * `now`: the fence's line after the opening one, a container's prefix (`> `) kept. Null where it reads otherwise now.
 */
export function writeParam(text: string, start: number, end: number, line: number, was: string, now: string): string | null {
  const block = text.slice(start, end);
  const lines = block.split("\n");
  const at = line + 1;
  const found = lines[at];
  if (found === undefined || !found.endsWith(was)) return null;
  lines[at] = found.slice(0, found.length - was.length) + now;
  return text.slice(0, start) + lines.join("\n") + text.slice(end);
}
