/**
 * Per-app settings for the connected workspace. This is the ONLY file under thoughts/ that may
 * differ between PILOT and WANN Planner — see docs/CONNECTED_WORKSPACE.md ("Shared files").
 */
export const LIBRARY = {
  /** Route that hosts the library in this app. */
  route: "/design-moodboard",
  /** Small label above the title. */
  osLabel: "PILOT",
  homeLabel: "Dashboard",
  /** Fills the page area inside PILOT's AppShell (menu and breadcrumb stay visible). */
  shellClass: "-m-3 md:-m-4 h-[calc(100dvh-6rem)] md:h-[calc(100dvh-2.25rem)] flex flex-col",
} as const;
