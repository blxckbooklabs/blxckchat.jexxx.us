import { flag } from "flags/next";

/** blxckchat.jexxx.us boolean flag — default off, overridable from Flags Explorer. */
export const newNavigation = flag<boolean>({
  key: "blxckchat-new-navigation",
  description: "Enables the redesigned BLXCKCHAT navigation",
  defaultValue: false,
  options: [
    { value: false, label: "Off" },
    { value: true, label: "On" },
  ],
  async decide() {
    return false;
  },
});
