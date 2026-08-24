import type { AgentId, BranchId, RunId, Scenario, SimEvent, TickPhase } from '@theogony/core';
import { create } from 'zustand';
import type { BranchInfo, RunStatus } from './api';

/* The console's single source of client state. The server owns truth: everything here is
   either (a) a straight mirror of the last status/events payload the server sent, or (b) a
   pure derivation of the events array (equilibrium) or of user input (selection, prefs,
   scrubbing). Nothing here re-implements simulation logic — projections.ts folds `events` with
   the real @theogony/core folds; this file only decides *which* events/tick to fold at. */

export type ViewKey = 'map' | 'log' | 'agents' | 'graph' | 'myth' | 'levers' | 'diff';

/* The agents view is two levels deep: the table of every agent, and one agent's detail. They are
   one rail entry and one view key, so a row click is a drill-down rather than a jump to a
   different screen (design: `state.level`). */
export type AgentLevel = 'list' | 'detail';

export type AgentSort = 'worship' | 'power' | 'divergence' | 'oaths';

/** The log's `show` filter — the design's five buttons, in their order. */
export type LogFilter = 'all' | 'failed' | 'oaths' | 'messages' | 'interference';

export interface AgentThinkState {
  agent: AgentId;
  state: 'idle' | 'thinking' | 'declared' | 'error';
  error?: string | undefined;
}

export interface Selection {
  view: ViewKey;
  agent: AgentId | null;
  place: string | null;
  tab: string | null;
  level: AgentLevel;
}

export interface Prefs {
  theme: 'dark' | 'light';
  density: 'compact' | 'comfortable';
  motion: 'motion' | 'instant';
}

/** Event types the equilibrium detector watches — anything that changes power, worship, belief
 * or an agent's location counts as "something is being contested". */
const CONTESTED_EVENT_TYPES = new Set([
  'power.changed',
  'mortal.worship',
  'belief.set',
  'agent.moved',
]);

const EQUILIBRIUM_WINDOW_TICKS = 40;

function computeEquilibrium(
  events: SimEvent[],
  branch: BranchId | null,
  liveTick: number,
): boolean {
  if (branch === null || liveTick < EQUILIBRIUM_WINDOW_TICKS) {
    return false;
  }
  const windowStart = liveTick - EQUILIBRIUM_WINDOW_TICKS;
  for (const e of events) {
    if (e.branchId !== branch) {
      continue;
    }
    if (e.tick > windowStart && e.tick <= liveTick && CONTESTED_EVENT_TYPES.has(e.type)) {
      return false;
    }
  }
  return true;
}

export interface AdoptRunPayload {
  runId: RunId;
  branch: BranchId;
  scenario: Scenario;
  status: RunStatus;
  events: SimEvent[];
  branches: BranchInfo[];
}

export interface StoreState {
  runId: RunId | null;
  branch: BranchId | null;
  /** Selected tick — what every view/projection is computed at. Defaults to `liveTick` and
   * tracks it (`following === true`) until the operator scrubs. */
  tick: number;
  /** Highest tick the server has told us about (via status or an event batch). */
  liveTick: number;
  phase: TickPhase | null;
  runStatus: RunStatus['runStatus'] | 'empty';
  stalledCause?: RunStatus['stalledCause'] | undefined;
  agents: AgentThinkState[];
  stepping: boolean;
  playing: boolean;
  selection: Selection;
  events: SimEvent[];
  scenario: Scenario | null;
  branches: BranchInfo[];
  tokens: { perTick: number; total: number };
  prefs: Prefs;
  /** True while the selected tick tracks the live tick (i.e. the operator hasn't scrubbed
   * backward). Not part of the spec'd shape but needed to implement it. */
  following: boolean;
  equilibrium: boolean;
  /** Record-inspector stack, deepest last. Each entry is a `records.ts` ref (`event:ev_418_3`,
   * `oath:oath_71b`, …). Empty means the drawer is closed. A stack rather than a single ref so
   * following a link out of one record (an oath an event touches, the tool call behind it) can
   * be walked back with esc. */
  detail: string[];
  /** The log row the record drawer was opened from — highlighted while the drawer is open. */
  logSelection: string | null;
  logFilter: LogFilter;
  agentSort: AgentSort;

  adoptRun(payload: AdoptRunPayload): void;
  applyStatus(status: RunStatus): void;
  applyEvents(newEvents: SimEvent[]): void;
  scrubTo(tick: number): void;
  returnToLive(): void;
  setSelection(partial: Partial<Selection>): void;
  setPrefs(partial: Partial<Prefs>): void;
  setBranches(branches: BranchInfo[]): void;
  setBranch(branch: BranchId): void;
  /** Replaces the events for one branch wholesale — used when the console loads a branch's
   * full event log over HTTP after a branch switch (see data/projections.ts's doc comment). */
  setBranchEvents(branch: BranchId, events: SimEvent[]): void;
  /** Drills into one agent's detail inside the agents view, optionally at a named tab. Closes the
   * record drawer: the drawer's inspector jumps land here, and leaving a record for the agent it
   * belongs to is a departure from the record, not a layer on top of it. */
  openAgent(agent: AgentId, tab?: string): void;
  backToAgentList(): void;
  /** Pushes a record onto the drawer stack. */
  openRecord(ref: string): void;
  popRecord(): void;
  closeRecords(): void;
  /** An event is a log entry first: opening one lands in the log, at that row, with the record
   * drawer open beside it. Clears the `show` filter so the row is never hidden by it. */
  openEventInLog(ref: string): void;
  setLogFilter(filter: LogFilter): void;
  setAgentSort(sort: AgentSort): void;
  reset(): void;
}

const initialPrefs: Prefs = { theme: 'dark', density: 'compact', motion: 'motion' };

const initialSelection: Selection = {
  view: 'map',
  agent: null,
  place: null,
  tab: null,
  level: 'list',
};

function emptyState(): Omit<
  StoreState,
  | 'adoptRun'
  | 'applyStatus'
  | 'applyEvents'
  | 'scrubTo'
  | 'returnToLive'
  | 'setSelection'
  | 'setPrefs'
  | 'setBranches'
  | 'setBranch'
  | 'setBranchEvents'
  | 'openAgent'
  | 'backToAgentList'
  | 'openRecord'
  | 'popRecord'
  | 'closeRecords'
  | 'openEventInLog'
  | 'setLogFilter'
  | 'setAgentSort'
  | 'reset'
> {
  return {
    runId: null,
    branch: null,
    tick: 0,
    liveTick: 0,
    phase: null,
    runStatus: 'empty',
    stalledCause: undefined,
    agents: [],
    stepping: false,
    playing: false,
    selection: initialSelection,
    events: [],
    scenario: null,
    branches: [],
    tokens: { perTick: 0, total: 0 },
    prefs: initialPrefs,
    following: true,
    equilibrium: false,
    detail: [],
    logSelection: null,
    logFilter: 'all',
    agentSort: 'power',
  };
}

export const useStore = create<StoreState>((set, get) => ({
  ...emptyState(),

  adoptRun(payload) {
    const liveTick = payload.status.tick;
    set({
      runId: payload.runId,
      branch: payload.branch,
      events: payload.events,
      scenario: payload.scenario,
      branches: payload.branches,
      liveTick,
      tick: liveTick,
      following: true,
      phase: payload.status.phase,
      runStatus: payload.status.runStatus,
      stalledCause: payload.status.stalledCause,
      agents: payload.status.agents,
      stepping: payload.status.stepping,
      playing: payload.status.playing,
      tokens: payload.status.tokens,
      equilibrium: computeEquilibrium(payload.events, payload.branch, liveTick),
    });
  },

  applyStatus(status) {
    const state = get();
    const liveTick = Math.max(state.liveTick, status.tick);
    set({
      liveTick,
      tick: state.following ? liveTick : state.tick,
      phase: status.phase,
      runStatus: status.runStatus,
      stalledCause: status.stalledCause,
      agents: status.agents,
      stepping: status.stepping,
      playing: status.playing,
      tokens: status.tokens,
      equilibrium: computeEquilibrium(state.events, state.branch, liveTick),
    });
  },

  applyEvents(newEvents) {
    if (newEvents.length === 0) {
      return;
    }
    const state = get();
    const events = [...state.events, ...newEvents];
    const maxTick = newEvents.reduce((m, e) => Math.max(m, e.tick), state.liveTick);
    const liveTick = Math.max(state.liveTick, maxTick);
    set({
      events,
      liveTick,
      tick: state.following ? liveTick : state.tick,
      equilibrium: computeEquilibrium(events, state.branch, liveTick),
    });
  },

  scrubTo(tick) {
    const state = get();
    const clamped = Math.max(0, Math.min(tick, state.liveTick));
    set({ tick: clamped, following: clamped >= state.liveTick });
  },

  returnToLive() {
    const state = get();
    set({ tick: state.liveTick, following: true });
  },

  setSelection(partial) {
    set((state) => ({ selection: { ...state.selection, ...partial } }));
  },

  setPrefs(partial) {
    set((state) => ({ prefs: { ...state.prefs, ...partial } }));
  },

  setBranches(branches) {
    set({ branches });
  },

  setBranch(branch) {
    const state = get();
    set({ branch, equilibrium: computeEquilibrium(state.events, branch, state.liveTick) });
  },

  setBranchEvents(branch, branchEvents) {
    const state = get();
    const others = state.events.filter((e) => e.branchId !== branch);
    const events = [...others, ...branchEvents];
    set({
      events,
      equilibrium: computeEquilibrium(events, state.branch, state.liveTick),
    });
  },

  openAgent(agent, tab) {
    set((state) => ({
      selection: {
        ...state.selection,
        view: 'agents',
        level: 'detail',
        agent,
        tab: tab ?? state.selection.tab,
      },
      detail: [],
    }));
  },

  backToAgentList() {
    set((state) => ({ selection: { ...state.selection, view: 'agents', level: 'list' } }));
  },

  openRecord(ref) {
    set((state) => ({ detail: [...state.detail, ref] }));
  },

  popRecord() {
    set((state) => ({ detail: state.detail.slice(0, -1) }));
  },

  closeRecords() {
    set({ detail: [], logSelection: null });
  },

  openEventInLog(ref) {
    set((state) => ({
      selection: { ...state.selection, view: 'log' },
      logSelection: ref,
      logFilter: 'all',
      detail: [ref],
    }));
  },

  setLogFilter(filter) {
    set({ logFilter: filter });
  },

  setAgentSort(sort) {
    set({ agentSort: sort });
  },

  reset() {
    set(emptyState());
  },
}));
