// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Emojis heard (voice spec, decision 13): the reverse of chatsundere's TEAL v2 render map, its sounds and moods, which
 * Eleven v4 voices as audio tags. The table is data, curated there; a few laughing and crying faces it doesn't use read
 * as the tag their kin do. An emoji without a row is silent.
 */
const TAGS: Readonly<Record<string, string>> = {
  "🎶": "hum-tune",
  "😄": "laugh",
  "😂": "laugh",
  "🤣": "laugh",
  "😆": "laugh",
  "😁": "chuckle",
  "🤭": "giggle",
  "😢": "cry",
  "😭": "cry",
  "🥳": "whoop",
  "😒": "tsk",
  "😮‍💨": "sigh",
  "😲": "gasp",
  "😅": "gulp",
  "🥱": "yawn",
  "🤧": "sniffle",
  "😩": "groan",
  "🙄": "scoff",
  "🤩": "excited",
  "😜": "playful",
  "😮": "amazed",
  "😎": "proud",
  "😳": "startled",
  "😤": "annoyed",
  "😠": "angry",
  "🙃": "sarcastic",
  "😣": "bitter",
  "😬": "nervous",
  "😰": "anxious",
  "😨": "scared",
  "🫤": "hesitant",
  "😕": "confused",
  "😪": "tired",
  "😑": "bored",
  "😔": "sad",
  "😞": "let-down",
  "🤔": "curious",
  "💭": "thoughtful",
  "😌": "content",
  "🕊": "peaceful",
  "😈": "mischievous",
  "🥰": "affectionate",
  "😏": "teasing",
  "😘": "flirtatious",
  "💋": "seductive",
  "🙈": "shy",
  "😗": "pouting",
};

// One emoji: a pictograph with its variation selector or skin tone, joined by ZWJ to more.
const MOD = "(?:\\u{FE0F}|[\\u{1F3FB}-\\u{1F3FF}])?";
const EMOJI = new RegExp(`\\p{Extended_Pictographic}${MOD}(?:\\u{200D}\\p{Extended_Pictographic}${MOD})*`, "gu");

/** Whether the reading model voices audio tags: the Eleven v4 family. */
export const voicesTags = (model: string) => /^eleven_v4(?:_|$)/.test(model);

/**
 * A block's text as it goes to ElevenLabs: square brackets become parentheses, so a note's own text is never taken
 * for an audio tag; then each emoji becomes its tag where the model voices tags, and goes otherwise.
 */
export function forSpeech(text: string, model: string): string {
  const tags = voicesTags(model);
  return text
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(EMOJI, (emoji) => {
      const tag = tags ? TAGS[emoji.replace(/[\u{FE0F}\u{1F3FB}-\u{1F3FF}]/gu, "")] : undefined;
      return tag ? ` [${tag}] ` : " ";
    })
    .replace(/ {2,}/g, " ")
    .trim();
}
