// SPDX-License-Identifier: AGPL-3.0-or-later

/** A replacement of `start`–`end` by `text`, and the selection to leave afterwards. */
export type Edit = { start: number; end: number; text: string; selStart: number; selEnd: number };
