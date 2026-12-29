import type { GraphView } from "./graph";

/**
 * What the person had on screen in a graph: filters, position and layout. Kept for as long as the app
 * is open, so going back to the graph shows it as it was left.
 */
export interface Pan {
  x: number;
  y: number;
  k: number;
}
export interface GraphSettings {
  view: GraphView;
  /** Item in the middle of the local graph; null = whole graph. */
  center: string | null;
  /** Earlier centres of the local graph, for the back button. */
  trail: string[];
  depth: number;
  theme: string;
  tag: string;
  hiddenKinds: string[];
  hiddenTypes: string[];
  unlinked: boolean;
  archived: boolean;
  labels: boolean;
  relationships: boolean;
  expanded: string[];
  selected: string | null;
}
type Positions = Map<string, { x: number; y: number }>;
export interface GraphMemory {
  settings: GraphSettings;
  /** One pan and layout for the whole graph, one for the local graph. */
  pan: { all: Pan | null; local: Pan | null };
  positions: { all: Positions; local: Positions };
  /** The item the address asked for last. */
  focus: string | null;
}

const DEFAULTS: GraphSettings = {
  view: "workspace",
  center: null,
  trail: [],
  depth: 1,
  theme: "",
  tag: "",
  hiddenKinds: [],
  hiddenTypes: [],
  unlinked: true,
  archived: false,
  labels: true,
  relationships: false,
  expanded: [],
  selected: null,
};

const memory = new Map<string, GraphMemory>();

/** `focus` opens the local graph around that item, unless this is a return to it. */
export function graphMemory(scope: string, focus: string | null): GraphMemory {
  let m = memory.get(scope);
  if (!m) {
    m = {
      settings: { ...DEFAULTS },
      pan: { all: null, local: null },
      positions: { all: new Map(), local: new Map() },
      focus: null,
    };
    memory.set(scope, m);
  }
  if (m.focus !== focus) {
    m.focus = focus;
    m.pan.local = null;
    m.settings = { ...m.settings, center: focus, trail: [], selected: focus };
  }
  return m;
}

/** Open the library graph on one of its views. */
export function setGraphView(view: GraphView) {
  const m = graphMemory("library", null);
  m.settings = { ...m.settings, view, center: null, trail: [], selected: null };
  m.pan.all = null;
}

/** Periods chosen by the person, shared by the graph and the left-hand lists. */
export const PERIODS = [7, 14, 30, 60, 90, 180, 365];
const PERIOD_DEFAULT = { recent: 14, forgotten: 30 };
export type PeriodName = keyof typeof PERIOD_DEFAULT;
export function readPeriod(name: PeriodName): number {
  const v =
    typeof window === "undefined" ? 0 : Number(localStorage.getItem(`thoughts.${name}Days`));
  return PERIODS.includes(v) ? v : PERIOD_DEFAULT[name];
}
export function writePeriod(name: PeriodName, days: number) {
  localStorage.setItem(`thoughts.${name}Days`, String(days));
}
