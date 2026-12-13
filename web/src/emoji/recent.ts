// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SkinTone } from "frimousse";
import { sendSetting } from "../settings/account";

/**
 * The emojis chosen lately, on this device (vault icons design §2.5), as the other states of a device: nothing about
 * them needs sealing, and nothing is sent. The skin tone follows the person (settings/account.ts), with its copy here.
 * Without storage (a private window) they last as the page.
 */
const RECENT = "kumbu.emoji.recent";
const TONE = "kumbu.emoji.skinTone";
export const MAX_RECENT = 24;

let recentNow: string[] | null = null;
let toneNow: SkinTone | null = null;

export function recentEmojis(): string[] {
  if (recentNow) return recentNow;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
    recentNow = Array.isArray(stored) ? stored.filter((e): e is string => typeof e === "string").slice(0, MAX_RECENT) : [];
  } catch {
    recentNow = [];
  }
  return recentNow;
}

/** Puts `emoji` first, once; the oldest goes past the limit. */
export function rememberEmoji(emoji: string) {
  recentNow = [emoji, ...recentEmojis().filter((e) => e !== emoji)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT, JSON.stringify(recentNow));
  } catch {
    // Kept for this page only.
  }
}

const tones: readonly SkinTone[] = ["none", "light", "medium-light", "medium", "medium-dark", "dark"];
export const isSkinTone = (tone: unknown): tone is SkinTone => tones.some((t) => t === tone);

export function skinTone(): SkinTone {
  if (toneNow) return toneNow;
  try {
    const stored = localStorage.getItem(TONE);
    toneNow = tones.find((t) => t === stored) ?? "none";
  } catch {
    toneNow = "none";
  }
  return toneNow;
}

export function keepSkinTone(tone: SkinTone) {
  adoptSkinTone(tone);
  sendSetting({ skinTone: tone });
}

/** Keeps `tone` as this device's copy, without sending it: the account's choice. */
export function adoptSkinTone(tone: SkinTone) {
  toneNow = tone;
  try {
    if (tone === "none") localStorage.removeItem(TONE);
    else localStorage.setItem(TONE, tone);
  } catch {
    // Kept for this page only.
  }
}

/** For the tests: as on a new page. */
export function forgetEmojiState() {
  recentNow = null;
  toneNow = null;
}
