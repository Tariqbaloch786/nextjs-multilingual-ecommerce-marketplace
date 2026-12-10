"use client";

import { useState } from "react";

/** True from the first time `open` is true onwards (a lazily loaded overlay stays mounted once it has opened). */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}
