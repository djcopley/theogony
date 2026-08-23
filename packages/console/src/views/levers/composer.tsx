import type {
  AgentId,
  AgentState,
  LocationId,
  RunId,
  SimEvent,
  ToolId,
  WorldState,
} from '@theogony/core';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../data/api';
import type { FateCard } from '../../data/api';
import type {
  AdjustBody,
  FateBody,
  LeverBodies,
  LeverId,
  OracleBody,
  PetitionBody,
  PossessBody,
  RevealBody,
  WhisperBody,
} from '../../data/interventions';
import { interventions } from '../../data/interventions';
import { AgentBadge, DEITY_GLYPHS, InterventionControl } from '../../ds';
import type { Faction } from '../../ds';
import { HOUSEKEEPING_TYPES, summarizeEvent } from '../verbs';
import type { AdjustMode } from './lever-defs';
import {
  LEVER_META,
  adjustConsequence,
  adjustGlyph,
  adjustLabel,
  fateConsequence,
  fateLabel,
  oracleConsequence,
  oracleLabel,
  petitionConsequence,
  petitionLabel,
  possessConsequence,
  possessLabel,
  revealConsequence,
  revealLabel,
  whisperConsequence,
  whisperLabel,
} from './lever-defs';

/* Shared form-field building blocks and the per-lever arm/preview/commit state machine (design-
   notes §2.6/§3's InterventionControl contract): every lever component here owns ONE
   `InterventionControl`, its own local form state, and calls `interventions.preview`/`.commit`
   directly rather than routing through a central reducer — the 7 levers have little enough in
   common structurally (a multi-select here, a nested tool-schema form there) that a fully
   generic form-field system would cost more than it saves. What IS shared: `useLeverMachine`
   (the arm -> [preview] -> armed -> commit -> committed/error state shape) and the small
   `<select>`/chip primitives below. */

const selectStyle: React.CSSProperties = {
  background: 'var(--surface-inset)',
  color: 'var(--text-primary)',
  border: 'var(--line-1) solid var(--border-hair)',
  borderRadius: 'var(--r-1)',
  fontSize: 'var(--size-data-m)',
  padding: '4px 6px',
};

const textareaStyle: React.CSSProperties = {
  background: 'var(--surface-inset)',
  color: 'var(--text-primary)',
  border: 'var(--line-1) solid var(--border-hair)',
  borderRadius: 'var(--r-1)',
  fontSize: 'var(--size-data-m)',
  padding: 'var(--s-2)',
  resize: 'vertical',
  font: 'inherit',
};

const fieldLabelStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  fontSize: 'var(--size-data-s)',
  color: 'var(--text-muted)',
};

export function agentOptions(world: WorldState): AgentState[] {
  return Object.values(world.agents).sort((a, b) => a.name.localeCompare(b.name));
}

/** Mortal regions: locations with a nonzero population — divine realms (Olympus, Tartarus...)
 * never receive petitions or fate-card population/worship deltas. */
export function mortalLocationOptions(world: WorldState): { id: LocationId; name: string }[] {
  return Object.values(world.locations)
    .filter((l) => l.population > 0)
    .map((l) => ({ id: l.id, name: l.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function agentName(world: WorldState, id: AgentId | null): string | null {
  return id ? (world.agents[id]?.name ?? id) : null;
}

export function AgentSelect({
  world,
  value,
  onChange,
  disabled,
  label,
}: {
  world: WorldState;
  value: AgentId | '';
  onChange: (id: AgentId) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <label style={fieldLabelStyle}>
      {label}
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as AgentId)}
        style={selectStyle}
      >
        <option value="">select agent</option>
        {agentOptions(world).map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function LocationSelect({
  options,
  value,
  onChange,
  label,
}: {
  options: { id: LocationId; name: string }[];
  value: LocationId | '';
  onChange: (id: LocationId) => void;
  label: string;
}) {
  return (
    <label style={fieldLabelStyle}>
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as LocationId)}
        style={selectStyle}
      >
        <option value="">select location</option>
        {options.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Oracle's audience picker: `all` or a multi-select of `AgentBadge` chips (design-notes §2.6). */
export function AudienceChips({
  world,
  audience,
  onChange,
}: {
  world: WorldState;
  audience: 'all' | AgentId[];
  onChange: (audience: 'all' | AgentId[]) => void;
}) {
  const isAll = audience === 'all';
  const selected = new Set(isAll ? [] : audience);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}>audience</span>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => onChange('all')}
          className="pn-mono"
          style={{
            background: isAll ? 'var(--surface-selected)' : 'transparent',
            border: 'var(--line-1) solid var(--border-hair)',
            borderRadius: 'var(--r-1)',
            color: 'var(--text-primary)',
            fontSize: 'var(--size-data-s)',
            padding: '2px 8px',
            cursor: 'pointer',
          }}
        >
          all
        </button>
        {agentOptions(world).map((a) => {
          const glyph = DEITY_GLYPHS[a.id]?.glyph;
          return (
            <AgentBadge
              key={a.id}
              name={a.name}
              faction={a.faction as Faction}
              size="inline"
              showPower={false}
              selected={!isAll && selected.has(a.id)}
              {...(glyph ? { glyph } : {})}
              onClick={() => {
                const next = new Set(isAll ? [] : audience);
                if (next.has(a.id)) {
                  next.delete(a.id);
                } else {
                  next.add(a.id);
                }
                onChange([...next]);
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// arm/preview/commit state machine
// ---------------------------------------------------------------------------

export type LeverStatus = 'idle' | 'armed' | 'committing' | 'committed';

export interface LeverMachine<L extends LeverId> {
  status: LeverStatus;
  error?: string | undefined;
  previewNote?: string | undefined;
  /** Arms the control. `withPreview`, when given, is awaited and its result folded into
   * `previewNote` before the control finishes arming (oracle/fate's "recipients previewed before
   * commit" rule) — every other lever arms as a pure UI toggle, no request. */
  arm: (withPreview?: () => Promise<string>) => void;
  cancel: () => void;
  commit: (body: LeverBodies[L]) => void;
}

/** The one state machine every lever component shares: idle -> armed -> committing ->
 * committed, with Cancel returning to idle from `armed` and a failed commit dropping back to
 * `armed` with an inline error (the refusal-voice rule) instead of advancing. */
export function useLeverMachine<L extends LeverId>(runId: RunId | null, lever: L): LeverMachine<L> {
  const [status, setStatus] = useState<LeverStatus>('idle');
  const [error, setError] = useState<string | undefined>(undefined);
  const [previewNote, setPreviewNote] = useState<string | undefined>(undefined);

  const arm = useCallback((withPreview?: () => Promise<string>) => {
    setError(undefined);
    setPreviewNote(undefined);
    setStatus('armed');
    if (withPreview) {
      void withPreview()
        .then((note) => setPreviewNote(note))
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    }
  }, []);

  const cancel = useCallback(() => {
    setStatus('idle');
    setError(undefined);
    setPreviewNote(undefined);
  }, []);

  const commit = useCallback(
    (body: LeverBodies[L]) => {
      if (!runId) {
        return;
      }
      setError(undefined);
      setStatus('committing');
      void interventions
        .commit(runId, lever, body)
        .then(() => setStatus('committed'))
        .catch((e: unknown) => {
          setError(e instanceof Error ? e.message : String(e));
          setStatus('armed');
        });
    },
    [runId, lever],
  );

  return { status, error, previewNote, arm, cancel, commit };
}

/** `interventions.preview` for `oracle`/`fate`, reduced to the one-line note their consequence
 * area appends (recipients / affected regions) — the round-trip the brief calls out explicitly. */
export function previewNote<L extends LeverId>(
  runId: RunId,
  lever: L,
  body: LeverBodies[L],
  summarize: (events: unknown[]) => string,
): () => Promise<string> {
  return () => interventions.preview(runId, lever, body).then((r) => summarize(r.events));
}

export const glyphFor = (lever: LeverId): string => LEVER_META[lever].glyph;
export const toneFor = (lever: LeverId) => LEVER_META[lever].tone;

/** Non-public events eligible for `reveal` — housekeeping excluded, matching every other
 * event-list surface in the console. Exported for the reveal lever and its tests. */
export function revealableEvents(events: SimEvent[]): SimEvent[] {
  return events.filter((e) => e.visibility.kind !== 'public' && !HOUSEKEEPING_TYPES.has(e.type));
}

export function revealEventLabel(ev: SimEvent): string {
  return `${summarizeEvent(ev)} · ev_${ev.tick}_${ev.seq}`;
}

// ---------------------------------------------------------------------------
// Static tool arg-field map for the possession composer (Task 20 ruling): the console has no
// runtime tool-schema endpoint, so the six static base tools (`tools/*.ts`) get a hand-shipped
// field map; any other tool id (a Hephaestus-forged tool) falls back to a raw JSON textarea.
// ---------------------------------------------------------------------------

type ToolFieldKind = 'agent' | 'location' | 'text' | 'textarea' | 'number';
interface ToolField {
  key: string;
  kind: ToolFieldKind;
  label: string;
}

const STATIC_TOOL_FIELDS: Record<string, ToolField[]> = {
  bless: [{ key: 'location', kind: 'location', label: 'location' }],
  smite: [{ key: 'target', kind: 'agent', label: 'target' }],
  'swear-oath': [
    { key: 'to', kind: 'agent', label: 'to' },
    { key: 'condition', kind: 'text', label: 'condition' },
    { key: 'penalty', kind: 'number', label: 'penalty' },
  ],
  'send-message': [
    { key: 'to', kind: 'agent', label: 'to' },
    { key: 'body', kind: 'textarea', label: 'body' },
  ],
  travel: [{ key: 'to', kind: 'location', label: 'to' }],
  speak: [{ key: 'message', kind: 'textarea', label: 'message' }],
};

/** Grantable tool ids for the adjust lever's `grantTool` select — every static tool the registry
 * ships (`tools/index.ts`), forge included. Hand-mirrored here (the console has no live registry
 * endpoint to list tool ids from) — KEEP IN SYNC WITH `tools/index.ts`'s `registry` array; a tool
 * added there without a matching entry here silently can't be granted from this lever. */
export const TOOL_REGISTRY_IDS = [
  'bless',
  'smite',
  'swear-oath',
  'send-message',
  'travel',
  'speak',
  'forge',
] as const;

const MODEL_TIERS = ['sonnet-4.6', 'opus-4.6'] as const;

function ToolArgsForm({
  tool,
  world,
  args,
  onChange,
}: {
  tool: ToolId | '';
  world: WorldState;
  args: Record<string, unknown>;
  onChange: (args: Record<string, unknown>) => void;
}) {
  const fields = tool ? STATIC_TOOL_FIELDS[tool] : undefined;
  // Called unconditionally (rules of hooks) even when unused, so the branch below can flip
  // between the static-field form and the JSON fallback without changing this component's hook
  // order across renders.
  const [jsonText, setJsonText] = useJsonArgsFallback(args, onChange);
  if (!tool) {
    return null;
  }
  if (!fields) {
    // Unknown (forged) tool id: free-form JSON args textarea fallback.
    return (
      <label style={fieldLabelStyle}>
        args (json)
        <textarea
          aria-label="args (json)"
          rows={3}
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          style={textareaStyle}
        />
      </label>
    );
  }
  return (
    <>
      {fields.map((f) => {
        const raw = args[f.key];
        if (f.kind === 'agent') {
          return (
            <AgentSelect
              key={f.key}
              world={world}
              value={(raw as AgentId | undefined) ?? ''}
              onChange={(id) => onChange({ ...args, [f.key]: id })}
              label={f.label}
            />
          );
        }
        if (f.kind === 'location') {
          return (
            <LocationSelect
              key={f.key}
              options={Object.values(world.locations).map((l) => ({ id: l.id, name: l.name }))}
              value={(raw as LocationId | undefined) ?? ''}
              onChange={(id) => onChange({ ...args, [f.key]: id })}
              label={f.label}
            />
          );
        }
        if (f.kind === 'number') {
          return (
            <label key={f.key} style={fieldLabelStyle}>
              {f.label}
              <input
                aria-label={f.label}
                type="number"
                value={typeof raw === 'number' ? raw : ''}
                onChange={(e) => onChange({ ...args, [f.key]: Number(e.target.value) })}
                style={selectStyle}
              />
            </label>
          );
        }
        if (f.kind === 'textarea') {
          return (
            <label key={f.key} style={fieldLabelStyle}>
              {f.label}
              <textarea
                aria-label={f.label}
                rows={2}
                value={typeof raw === 'string' ? raw : ''}
                onChange={(e) => onChange({ ...args, [f.key]: e.target.value })}
                style={textareaStyle}
              />
            </label>
          );
        }
        return (
          <label key={f.key} style={fieldLabelStyle}>
            {f.label}
            <input
              aria-label={f.label}
              type="text"
              value={typeof raw === 'string' ? raw : ''}
              onChange={(e) => onChange({ ...args, [f.key]: e.target.value })}
              style={selectStyle}
            />
          </label>
        );
      })}
    </>
  );
}

function useJsonArgsFallback(
  args: Record<string, unknown>,
  onChange: (args: Record<string, unknown>) => void,
): [string, (text: string) => void] {
  const [text, setText] = useState(() => JSON.stringify(args));
  const setBoth = (next: string) => {
    setText(next);
    try {
      onChange(JSON.parse(next || '{}') as Record<string, unknown>);
    } catch {
      // invalid JSON while typing: keep the last valid `args`, let the textarea show the draft.
    }
  };
  return [text, setBoth];
}

// ---------------------------------------------------------------------------
// The 7 levers
// ---------------------------------------------------------------------------

export function OracleLever({
  world,
  runId,
  text,
}: {
  world: WorldState;
  runId: RunId | null;
  text: string;
}) {
  const [audience, setAudience] = useState<'all' | AgentId[]>('all');
  const m = useLeverMachine(runId, 'oracle');
  const body: OracleBody = { text, audience };
  const recipientCount = audience === 'all' ? Object.keys(world.agents).length : audience.length;
  const resolvedNames: string[] =
    audience === 'all' ? [] : audience.map((id) => agentName(world, id) ?? id);
  const ready = text.trim().length > 0;

  const consequence =
    oracleConsequence(recipientCount) + (m.previewNote ? ` Recipients: ${m.previewNote}.` : '');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
      {m.status !== 'committed' && (
        <AudienceChips world={world} audience={audience} onChange={setAudience} />
      )}
      <InterventionControl
        label={oracleLabel(audience === 'all' ? 'all' : resolvedNames)}
        glyph={glyphFor('oracle')}
        tone={toneFor('oracle')}
        state={m.status}
        error={m.error}
        consequence={consequence}
        hint={!ready ? 'write the prophecy in the composer above first' : undefined}
        disabled={!ready && m.status === 'idle'}
        onArm={() =>
          runId &&
          m.arm(
            previewNote(runId, 'oracle', body, () =>
              audience === 'all' ? 'all agents' : resolvedNames.join(', '),
            ),
          )
        }
        onCancel={m.cancel}
        onCommit={() => m.commit(body)}
      />
    </div>
  );
}

export function WhisperLever({
  world,
  runId,
  defaultTo,
}: {
  world: WorldState;
  runId: RunId | null;
  defaultTo?: AgentId;
}) {
  const locked = defaultTo != null;
  const [to, setTo] = useState<AgentId | ''>(defaultTo ?? '');
  const [appearFrom, setAppearFrom] = useState<AgentId | ''>('');
  const [body, setBody] = useState('');
  const m = useLeverMachine(runId, 'whisper');
  const ready = !!to && !!appearFrom && body.trim().length > 0;
  const whisperBody: WhisperBody = { to: to as AgentId, appearFrom: appearFrom as AgentId, body };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
      {m.status !== 'committed' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
          {!locked && <AgentSelect world={world} value={to} onChange={setTo} label="recipient" />}
          <AgentSelect
            world={world}
            value={appearFrom}
            onChange={setAppearFrom}
            label="appear from"
          />
          <label style={fieldLabelStyle}>
            message
            <textarea
              aria-label="message"
              rows={2}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              style={textareaStyle}
            />
          </label>
        </div>
      )}
      <InterventionControl
        label={whisperLabel(agentName(world, to || null), agentName(world, appearFrom || null))}
        glyph={glyphFor('whisper')}
        tone={toneFor('whisper')}
        state={m.status}
        error={m.error}
        consequence={whisperConsequence(
          agentName(world, to || null),
          agentName(world, appearFrom || null),
        )}
        hint={!ready ? 'choose a recipient, a sender and a message first' : undefined}
        disabled={!ready && m.status === 'idle'}
        onArm={() => m.arm()}
        onCancel={m.cancel}
        onCommit={() => m.commit(whisperBody)}
      />
    </div>
  );
}

export function PetitionLever({ world, runId }: { world: WorldState; runId: RunId | null }) {
  const [god, setGod] = useState<AgentId | ''>('');
  const [location, setLocation] = useState<LocationId | ''>('');
  const [text, setText] = useState('');
  const m = useLeverMachine(runId, 'petition');
  const mortals = mortalLocationOptions(world);
  const ready = !!god && !!location && text.trim().length > 0;
  const body: PetitionBody = { god: god as AgentId, location: location as LocationId, text };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
      {m.status !== 'committed' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
          <AgentSelect world={world} value={god} onChange={setGod} label="god" />
          <LocationSelect
            options={mortals}
            value={location}
            onChange={setLocation}
            label="location"
          />
          <label style={fieldLabelStyle}>
            prayer
            <textarea
              aria-label="prayer"
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              style={textareaStyle}
            />
          </label>
        </div>
      )}
      <InterventionControl
        label={petitionLabel(agentName(world, god || null))}
        glyph={glyphFor('petition')}
        tone={toneFor('petition')}
        state={m.status}
        error={m.error}
        consequence={petitionConsequence()}
        hint={!ready ? 'choose a god, a location and a prayer first' : undefined}
        disabled={!ready && m.status === 'idle'}
        onArm={() => m.arm()}
        onCancel={m.cancel}
        onCommit={() => m.commit(body)}
      />
    </div>
  );
}

export function RevealLever({
  world,
  runId,
  events,
}: {
  world: WorldState;
  runId: RunId | null;
  events: SimEvent[];
}) {
  const candidates = revealableEvents(events);
  const [key, setKey] = useState('');
  const m = useLeverMachine(runId, 'reveal');
  const selected = candidates.find((e) => `${e.tick}_${e.seq}` === key);
  const body: RevealBody | null = selected
    ? { eventRef: { tick: selected.tick, seq: selected.seq } }
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
      {m.status !== 'committed' && (
        <label style={fieldLabelStyle}>
          event
          <select
            aria-label="event"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            style={selectStyle}
          >
            <option value="">select event</option>
            {candidates.map((e) => (
              <option key={`${e.tick}_${e.seq}`} value={`${e.tick}_${e.seq}`}>
                {revealEventLabel(e)}
              </option>
            ))}
          </select>
        </label>
      )}
      <InterventionControl
        label={revealLabel(selected ? `ev_${selected.tick}_${selected.seq}` : null)}
        glyph={glyphFor('reveal')}
        tone={toneFor('reveal')}
        state={m.status}
        error={m.error}
        consequence={revealConsequence(agentName(world, selected?.actor ?? null))}
        hint={!body ? 'choose a hidden or private event first' : undefined}
        disabled={!body && m.status === 'idle'}
        onArm={() => m.arm()}
        onCancel={m.cancel}
        onCommit={() => body && m.commit(body)}
      />
    </div>
  );
}

export function FateLever({ world, runId }: { world: WorldState; runId: RunId | null }) {
  const [cards, setCards] = useState<FateCard[]>([]);
  const [cardId, setCardId] = useState('');
  const m = useLeverMachine(runId, 'fate');

  useEffect(() => {
    let cancelled = false;
    void api.fateCards().then((c) => {
      if (!cancelled) {
        setCards(c);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const card = cards.find((c) => c.id === cardId) ?? null;
  const body: FateBody | null = card ? { card: card.id } : null;
  const affectedNames = (card?.affectedLocations ?? []).map(
    (id) => world.locations[id]?.name ?? id,
  );

  const consequence =
    fateConsequence(card?.name ?? null, affectedNames) +
    (m.previewNote ? ` Affects: ${m.previewNote}.` : '');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
      {m.status !== 'committed' && (
        <label style={fieldLabelStyle}>
          fate card
          <select
            aria-label="fate card"
            value={cardId}
            onChange={(e) => setCardId(e.target.value)}
            style={selectStyle}
          >
            <option value="">select card</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <InterventionControl
        label={fateLabel(card?.name ?? null)}
        glyph={glyphFor('fate')}
        tone={toneFor('fate')}
        state={m.status}
        error={m.error}
        consequence={consequence}
        hint={!body ? 'choose a fate card first' : undefined}
        disabled={!body && m.status === 'idle'}
        onArm={() =>
          runId &&
          body &&
          m.arm(previewNote(runId, 'fate', body, () => affectedNames.join(', ') || 'no regions'))
        }
        onCancel={m.cancel}
        onCommit={() => body && m.commit(body)}
      />
    </div>
  );
}

export function PossessLever({
  world,
  runId,
  defaultAgent,
}: {
  world: WorldState;
  runId: RunId | null;
  defaultAgent?: AgentId;
}) {
  const locked = defaultAgent != null;
  const [agent, setAgent] = useState<AgentId | ''>(defaultAgent ?? '');
  const [tool, setTool] = useState<ToolId | ''>('');
  const [args, setArgs] = useState<Record<string, unknown>>({});
  const m = useLeverMachine(runId, 'possess');
  const agentTools = agent ? (world.agents[agent]?.tools ?? []) : [];
  const ready = !!agent && !!tool;
  const body: PossessBody | null = ready ? { agent: agent as AgentId, tool, args } : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
      {m.status !== 'committed' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
          {!locked && (
            <AgentSelect
              world={world}
              value={agent}
              onChange={(id) => {
                setAgent(id);
                setTool('');
                setArgs({});
              }}
              label="agent"
            />
          )}
          {agent && (
            <label style={fieldLabelStyle}>
              tool
              <select
                aria-label="tool"
                value={tool}
                onChange={(e) => {
                  setTool(e.target.value as ToolId);
                  setArgs({});
                }}
                style={selectStyle}
              >
                <option value="">select tool</option>
                {agentTools.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ToolArgsForm tool={tool} world={world} args={args} onChange={setArgs} />
        </div>
      )}
      <InterventionControl
        label={possessLabel(agentName(world, agent || null))}
        glyph={glyphFor('possess')}
        tone={toneFor('possess')}
        state={m.status}
        error={m.error}
        consequence={possessConsequence(agentName(world, agent || null), { irreversible: locked })}
        hint={!ready ? 'choose the agent and a tool first' : undefined}
        disabled={!ready && m.status === 'idle'}
        onArm={() => m.arm()}
        onCancel={m.cancel}
        onCommit={() => body && m.commit(body)}
      />
    </div>
  );
}

export function AdjustLever({ world, runId }: { world: WorldState; runId: RunId | null }) {
  const [agent, setAgent] = useState<AgentId | ''>('');
  const [mode, setMode] = useState<AdjustMode>('power');
  const [powerDelta, setPowerDelta] = useState<number | null>(null);
  const [revokeTool, setRevokeTool] = useState('');
  const [grantTool, setGrantTool] = useState('');
  const [modelTier, setModelTier] = useState('');
  const m = useLeverMachine(runId, 'adjust');

  const agentTools = agent ? (world.agents[agent]?.tools ?? []) : [];
  const args = {
    mode,
    agentName: agentName(world, agent || null),
    powerDelta,
    revokeTool: revokeTool || null,
    grantTool: grantTool || null,
    modelTier: modelTier || null,
  };
  const ready =
    !!agent &&
    ((mode === 'power' && powerDelta != null && powerDelta !== 0) ||
      (mode === 'revokeTool' && !!revokeTool) ||
      (mode === 'grantTool' && !!grantTool) ||
      (mode === 'modelTier' && !!modelTier));

  const body: AdjustBody | null = ready
    ? {
        agent: agent as AgentId,
        ...(mode === 'power' && powerDelta != null ? { powerDelta } : {}),
        ...(mode === 'revokeTool' ? { revokeTool } : {}),
        ...(mode === 'grantTool' ? { grantTool } : {}),
        ...(mode === 'modelTier' ? { modelTier } : {}),
      }
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
      {m.status !== 'committed' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
          <AgentSelect world={world} value={agent} onChange={setAgent} label="agent" />
          <label style={fieldLabelStyle}>
            mode
            <select
              aria-label="mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as AdjustMode)}
              style={selectStyle}
            >
              <option value="power">power</option>
              <option value="revokeTool">revoke tool</option>
              <option value="grantTool">grant tool</option>
              <option value="modelTier">tier</option>
            </select>
          </label>
          {mode === 'power' && (
            <label style={fieldLabelStyle}>
              power delta
              <input
                aria-label="power delta"
                type="number"
                value={powerDelta ?? ''}
                onChange={(e) =>
                  setPowerDelta(e.target.value === '' ? null : Number(e.target.value))
                }
                style={selectStyle}
              />
            </label>
          )}
          {mode === 'revokeTool' && (
            <label style={fieldLabelStyle}>
              revoke tool
              <select
                aria-label="revoke tool"
                value={revokeTool}
                onChange={(e) => setRevokeTool(e.target.value)}
                style={selectStyle}
              >
                <option value="">select tool</option>
                {agentTools.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === 'grantTool' && (
            <label style={fieldLabelStyle}>
              grant tool
              <select
                aria-label="grant tool"
                value={grantTool}
                onChange={(e) => setGrantTool(e.target.value)}
                style={selectStyle}
              >
                <option value="">select tool</option>
                {TOOL_REGISTRY_IDS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === 'modelTier' && (
            <label style={fieldLabelStyle}>
              model tier
              <select
                aria-label="model tier"
                value={modelTier}
                onChange={(e) => setModelTier(e.target.value)}
                style={selectStyle}
              >
                <option value="">select tier</option>
                {MODEL_TIERS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <InterventionControl
        label={adjustLabel(args)}
        glyph={adjustGlyph(mode, powerDelta)}
        tone={toneFor('adjust')}
        state={m.status}
        error={m.error}
        consequence={adjustConsequence(args)}
        hint={!ready ? 'choose an agent and fill in the mode-specific field first' : undefined}
        disabled={!ready && m.status === 'idle'}
        onArm={() => m.arm()}
        onCancel={m.cancel}
        onCommit={() => body && m.commit(body)}
      />
    </div>
  );
}

export { InterventionControl };
export type { AdjustMode };
