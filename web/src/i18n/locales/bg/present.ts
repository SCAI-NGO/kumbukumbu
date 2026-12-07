// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "Презентация",
  nothing: "В тази бележка няма нищо за представяне.",
  previous: "Предишен слайд",
  next: "Следващ слайд",
  end: "Край на презентацията",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
