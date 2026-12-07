import { createTheme } from "@openuidev/react-ui"

const FONT_UI =
  'var(--font-inter), -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif'
const FONT_MONO =
  '"SF Mono", var(--font-dm-mono), ui-monospace, SFMono-Regular, Menlo, monospace'

/**
 * CodeCity OpenUI themes — synced with BoardUI dark & light neutral + blue palette.
 *
 * NOTE on OpenUI token semantics (from @openuidev/react-components/defaultTheme):
 *   - `background`: outer shell / sidebar canvas
 *   - `foreground`: main chat panel surface (NOT text color!)
 *   - `textNeutralPrimary` / `textNeutralSecondary`: text colors
 */
export const codecityDark = createTheme({
  fontBody: FONT_UI,
  fontHeading: FONT_UI,
  fontLabel: FONT_UI,
  fontCode: FONT_MONO,
  fontNumbers: FONT_MONO,
  background: "#121212",
  foreground: "#171717",
  popoverBackground: "#262626",
  sunkLight: "rgba(255, 255, 255, 0.025)",
  sunk: "rgba(255, 255, 255, 0.045)",
  sunkDeep: "rgba(255, 255, 255, 0.08)",
  elevatedLight: "rgba(255, 255, 255, 0.04)",
  elevated: "rgba(255, 255, 255, 0.075)",
  elevatedStrong: "rgba(255, 255, 255, 0.13)",
  elevatedIntense: "rgba(255, 255, 255, 0.22)",
  overlay: "rgba(0, 0, 0, 0.62)",
  highlightSubtle: "rgba(255, 255, 255, 0.03)",
  highlight: "rgba(255, 255, 255, 0.06)",
  highlightStrong: "rgba(255, 255, 255, 0.1)",
  invertedBackground: "#fafafa",
  textNeutralPrimary: "#fafafa",
  textNeutralSecondary: "#a3a3a3",
  textNeutralTertiary: "#737373",
  textNeutralLink: "#3392ff",
  textBrand: "#3392ff",
  textAccentPrimary: "#ffffff",
  interactiveAccentDefault: "#2b7fff",
  interactiveAccentHover: "#3392ff",
  interactiveAccentPressed: "#155dfc",
  interactiveAccentDisabled: "rgba(43, 127, 255, 0.35)",
  borderDefault: "#262626",
  borderInteractive: "#404040",
  borderInteractiveEmphasis: "#525252",
  borderInteractiveSelected: "#3392ff",
  borderAccent: "rgba(51, 146, 255, 0.4)",
  borderAccentEmphasis: "#3392ff",
  borderAccentSelected: "#3392ff",
  chatUserResponseBg: "#262626",
  chatUserResponseText: "#fafafa",
  defaultChartPalette: [
    "#3392ff",
    "#22c55e",
    "#f97316",
    "#a78bfa",
    "#f43f5e",
    "#06b6d4",
  ],
})

export const codecityLight = createTheme({
  fontBody: FONT_UI,
  fontHeading: FONT_UI,
  fontLabel: FONT_UI,
  fontCode: FONT_MONO,
  fontNumbers: FONT_MONO,
  background: "#f7f7f7",
  foreground: "#ffffff",
  popoverBackground: "#ffffff",
  sunkLight: "rgba(10, 10, 10, 0.02)",
  sunk: "rgba(10, 10, 10, 0.04)",
  sunkDeep: "rgba(10, 10, 10, 0.075)",
  elevatedLight: "rgba(10, 10, 10, 0.03)",
  elevated: "rgba(10, 10, 10, 0.06)",
  elevatedStrong: "rgba(10, 10, 10, 0.11)",
  elevatedIntense: "rgba(10, 10, 10, 0.18)",
  overlay: "rgba(0, 0, 0, 0.32)",
  highlightSubtle: "rgba(10, 10, 10, 0.025)",
  highlight: "rgba(10, 10, 10, 0.05)",
  highlightStrong: "rgba(10, 10, 10, 0.085)",
  invertedBackground: "#0a0a0a",
  textNeutralPrimary: "#0a0a0a",
  textNeutralSecondary: "#525252",
  textNeutralTertiary: "#737373",
  textNeutralLink: "#155dfc",
  textBrand: "#2b7fff",
  textAccentPrimary: "#ffffff",
  interactiveAccentDefault: "#2b7fff",
  interactiveAccentHover: "#155dfc",
  interactiveAccentPressed: "#1447e6",
  interactiveAccentDisabled: "rgba(43, 127, 255, 0.35)",
  borderDefault: "#ebebeb",
  borderInteractive: "#d4d4d4",
  borderInteractiveEmphasis: "#a3a3a3",
  borderInteractiveSelected: "#2b7fff",
  borderAccent: "rgba(43, 127, 255, 0.35)",
  borderAccentEmphasis: "#2b7fff",
  borderAccentSelected: "#2b7fff",
  chatUserResponseBg: "#f7f7f7",
  chatUserResponseText: "#0a0a0a",
  defaultChartPalette: [
    "#2b7fff",
    "#16a34a",
    "#ea580c",
    "#7c3aed",
    "#e11d48",
    "#0891b2",
  ],
})
