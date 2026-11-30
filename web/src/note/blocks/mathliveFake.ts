// SPDX-License-Identifier: AGPL-3.0-or-later
// MathLive's `<math-field>` as the tests need it, in jsdom, where the real one can't lay out: `vi.mock("mathlive",
// () => import("./mathliveFake"))`. It normalises what it is given, as MathLive does (`\frac12` reads back as
// `\frac{1}{2}`), so a test sees whether the editor ever takes the field's LaTeX without the user's input.

const normal = (latex: string) => latex.replace(/\\frac(\d)(\d)/g, "\\frac{$1}{$2}");

export class MathfieldElement extends HTMLElement {
  static fontsDirectory: string | null = "./fonts/";
  static soundsDirectory: string | null = "./sounds";
  static openUrl = (href: string) => void window.open(href, "_blank");
  mathVirtualKeyboardPolicy = "auto";
  #keybindings = [
    { key: "[Escape]", ifMode: "math", command: ["switchMode", "latex"] },
    { key: "shift+[Escape]", command: ["switchMode", "latex"] },
    { key: "alt+[Equal]", command: ["switchMode", "text"] },
  ];
  #value = "";

  // As MathLive's own: its keybindings can only be read or set once the field is in the document.
  get keybindings() {
    if (!this.isConnected) throw new Error("Mathfield not mounted");
    return this.#keybindings;
  }

  set keybindings(value) {
    if (!this.isConnected) throw new Error("Mathfield not mounted");
    this.#keybindings = value;
  }

  // MathLive's field takes the focus as a control does.
  connectedCallback() {
    if (!this.hasAttribute("tabindex")) this.tabIndex = 0;
  }

  getValue() {
    return normal(this.#value);
  }

  setValue(latex: string, options?: { silenceNotifications?: boolean }) {
    this.#value = latex;
    if (!options?.silenceNotifications) this.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
  }

  /** The user's input in the field: its new LaTeX, and the event MathLive sends after it. */
  type(latex: string) {
    this.#value = latex;
    this.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText" }));
  }

  /** Enter, or the virtual keyboard's return key: MathLive asks first, and a cancelled line break is no change. */
  enter() {
    return this.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, composed: true, cancelable: true, inputType: "insertLineBreak" }));
  }
}

if (!customElements.get("math-field")) customElements.define("math-field", MathfieldElement);
