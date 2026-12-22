// SPDX-License-Identifier: AGPL-3.0-or-later

// What a page draws as nothing, or draws the text after it in another order by: control characters, everything Unicode
// lets a renderer ignore (bidi and zero-width characters, variation selectors, tags, fillers), separators, annotations.
const UNSEEN = /(?!\t)[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\ufff9-\ufffb\u2800\u{1d159}\u{13441}]/gu;

// Where one of them is spelling and naming it would only be noise: a joiner in a script that has joining letters, one
// between two emoji, an emoji's style. Only the first in a row: more spell nothing.
const SPELT =
  /(?<=[\p{scx=Arab}\p{scx=Syrc}\p{scx=Mong}\p{scx=Deva}\p{scx=Beng}\p{scx=Guru}\p{scx=Gujr}\p{scx=Orya}\p{scx=Taml}\p{scx=Telu}\p{scx=Knda}\p{scx=Mlym}\p{scx=Sinh}\p{scx=Khmr}\p{scx=Mymr}])(?<=[\p{L}\p{M}])[\u200c\u200d]|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d(?=\p{Extended_Pictographic})|(?<=\p{Extended_Pictographic})[\ufe0e\ufe0f]|(?<=[0-9#*])\ufe0f(?=\u20e3)/uy;

/**
 * `text` with every character that can't be seen named in its place, "⟨U+202E⟩": in a review, what is read has to be
 * what is written.
 */
export const visible = (text: string) =>
  text.replace(UNSEEN, (c, at: number) => {
    SPELT.lastIndex = at;
    return SPELT.test(text) ? c : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`;
  });
