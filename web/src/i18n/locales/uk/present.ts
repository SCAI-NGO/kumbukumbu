// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "Презентація",
  nothing: "У цій нотатці немає нічого для показу.",
  previous: "Попередній слайд",
  next: "Наступний слайд",
  end: "Завершити презентацію",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
