// What a history pack and a game on its timeline add to the general engine's types (../kernel/types.ts): the pack's
// events, arcs and edges, and the fields a game's records carry beside the kernel's (the disposition of an original
// event, the player's decisions, contacts, the combat changes). Runtime schemas: docs/RUNTIME_SCHEMAS.md.
import type { AbilityPart, CombatStyleVersion, Fact, FactValue, Id, PackCombat, PackEntity, PackFrame, PackPredicate, PackRelation, PackTime, Until, Visibility } from '../kernel';

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { fact: Fact }
  | { occurred: Id };
export interface PackEvent {
  /** summary: the event as text (a structured summary is rendered into it at import); sections: the structured
   *  summary itself (null for an older pack that gives plain text). */
  id: Id; title: string; summary: string; sections?: import('./summary').EventSummary | null;
  classification: 'HARD' | 'SOFT' | 'FREE';
  required_description: string | null;
  when: PackWhen;
  entity_ids: Id[]; location_ids: Id[]; arc_id: Id | null;
  canonical_preconditions: Condition;
  outcomes: Outcome[];
  canonical_effects: Effect[];
  visibility: Visibility;
  participation: { offer: 'when_relevant' | 'never'; hook: string };
  source_refs: Id[]; author_note: string;
  /** Who is at the event and from when (fixed story times inside its window): the GM brings each one in at that time. */
  cast?: CastMember[];
  /** The time frame it happens in (default: the frame of its places, else the main frame). */
  frame_id?: Id;
  /** Set by a builder when something about the event needs a person's decision (its time, an effect's end, an
   *  impact it could not express): the pack lint refuses a pack while any event carries one. */
  review?: string;
}
export interface CastMember { entity_id: Id; at: PackTime; role: string }
export interface PackEdge { id: Id; from: Id; to: Id; relation: 'enables' | 'motivates' | 'precedes' | 'related'; basis: string; source_refs: Id[]; note: string }
export interface PackArc { id: Id; title: string; summary: string; event_ids: Id[] }
export interface CanonPack {
  $schema?: string;
  schema_version: '2.0.0';
  pack_id: Id; pack_version: string; title: string; language: string; description: string;
  calendar: { system: 'relative_day'; origin_label: string; day_length_minutes: 1440; time_zone_label: string; notes: string; main_frame_name?: string };
  /** Time frames (optional): places that keep their own local time. */
  frames?: PackFrame[];
  coverage: { start: PackTime; end: PackTime; notes: string };
  sources: { id: Id; title: string; locator: string; kind: string; notes: string }[];
  predicates: PackPredicate[];
  entities: PackEntity[];
  initial_state: { at: PackTime; facts: { fact: Fact; source_refs: Id[]; note: string }[] };
  arcs: PackArc[];
  events: PackEvent[];
  edges: PackEdge[];
  /** How two people stand with each other, in stages (see PackRelation). */
  relations?: PackRelation[];
  /** 战斗: what a confrontation is judged by (see PackCombat). Every pack says it, if only that it has none. */
  combat: PackCombat;
}
/** What a player decision or a contact is about. event/arc: pack ids; faction: an organization entity id;
 *  contact: a world_contact record id; storyline: a free label (out-of-character "stop this line"). */
export type ScopeKind = 'event' | 'arc' | 'faction' | 'contact' | 'storyline';
/** The player's stance on being drawn into something (narrative integration). Recorded from the player's own
 *  words or clear voluntary actions, or from an explicit UI action. */
export interface EngagementInfo {
  scopeKind: ScopeKind;
  scopeRef: string;
  scopeLabel: string;
  /** declined: stop pulling me in; deferred: not now (until, when the player named a time); accepted: agreed;
   *  joined: clearly took part in the thing itself by their own action; limited: one act within it (rescued one
   *  person and left) — no acceptance of the rest; ooc_suppress: out of character, stop building this line;
   *  reopened: explicitly allows contact again (player's words or UI); done: the player finished the matter (UI). */
  stance: 'declined' | 'deferred' | 'accepted' | 'joined' | 'limited' | 'ooc_suppress' | 'reopened' | 'answered' | 'refused' | 'done';
  quote: string;
  until?: number | null;
  source: 'player_message' | 'ui';
  /** 强烈拒绝: the player made this refusal binding (UI). Without it a declined/deferred stance is a wish the GM
   *  should respect, not something the reviewer sends replies back for; an out-of-character stop is always binding. */
  strong?: boolean;
}
/** A contact from the world that actually reached the player in an accepted reply. */
export interface ContactInfo {
  scopeKind: ScopeKind;
  scopeRef: string;
  scopeLabel: string;
  /** The suggestion this carried out, when it came from one (cache id; may no longer exist). */
  opportunityId: string | null;
  contactKind: 'invitation' | 'request' | 'information' | 'probe' | 'hostile' | 'consequence' | 'encounter';
  actors: Id[];
  quote: string;
  /** A small job for a quiet day: it lapses at `expires` (the start of the next day) unless the player took it. */
  sideJob?: boolean;
  expires?: number | null;
  /** What the small matter asked (from the suggestion the GM carried out). */
  job?: string;
}
/** Where a combat change comes from, highest first: the player's own word or the panel (ui), the Persona, play (an
 *  accepted reply, a combat ruling), and last what the combat analysis filled in where nothing said anything (fill),
 *  which never stands against anything above it. */
export type CombatSource = 'ui' | 'persona' | 'play' | 'fill';
/** A link of someone to a combat node as this game changed it (removed: no longer). Over the pack's links. */
export interface CombatLinkChange { entity: Id; node: Id; label: string; removed?: boolean; source: CombatSource; quote?: string }
/** 状态: a state someone is in — hurt, bleeding, elated, carrying something (equipment is a state too) — with a count
 *  where it is counted (令咒 2) and how long it holds (Until; lasting: until it is changed or the player takes it
 *  away). The same text again replaces it; removed takes it away. node: the combat node it brings (holding a sword
 *  brings the sword's abilities). */
export interface StatusChange { entity: Id; text: string; count?: number | null; until?: Until; node?: Id | null; removed?: boolean; source: CombatSource; quote?: string;
  /** A thing at work in the fight the state lasts as long as (a headache from a jamming noise): it ends when that
   *  thing stops or the fight is over. */
  while?: Id }
/** 对抗倾向 as this game set it: the panel, the Persona (the player character), or filled in for someone without one. */
export interface StyleChange { entity: Id; style: Pick<CombatStyleVersion, 'start' | 'force' | 'response' | 'limit' | 'stop'>; source: CombatSource }
/** A fight under way or over, with who is in it. player: the player's message started it; engine: a reply or ruling
 *  found it so; ui: the player's correction in the panel (just the state from then on, no lock). */
export interface FightChange { ongoing: boolean; participants: Id[]; source: 'player' | 'engine' | 'ui'; why?: string;
  /** Things of the setting at work in the fight (a device, an object used, a field on the place): the walk starts from them too. */
  things?: { node: Id; why: string }[];
  /** Things at work in the fight that stopped (destroyed, switched off, carried off): no longer in it. */
  ended?: Id[] }
/** Who saw an ability (or a part of it) used: they know it from then on. */
export interface Witnessed { node: Id; part?: AbilityPart | null; who: Id[] }

// The game's fields on the kernel's records and occurrences (the kernel reads none of them).
declare module '../kernel/types' {
  interface Occurrence {
  packEventId?: Id;
  /** A canonical event this beat shows under way whose result is not settled yet (it keeps no disposition). */
  inProgressOf?: Id;
  /** After story: a later development of a canonical event that already has its result (merged by 重新分析). */
  afterOf?: Id;
  /** A canonical event the player linked by hand to these story beats (关联本局事件). */
  linkedFrom?: string[];
  }
  interface LedgerRecord {
  /** canon records */
  packEventId?: Id;
  disposition?: 'occurred' | 'diverged' | 'omitted';
  dispositionReason?: string;
  /** Replaces an existing disposition (the player forced the event to complete). */
  override?: boolean;
  adjudicationId?: string;
  triggerCommitId?: string;
  /** For participation declines. */
  declinedEventId?: Id;
  /** A correction of the records the player asked for (copilot): its id (one correction is undone whole), the wish
   *  and the statement of what is true. */
  correction?: { id: string; wish: string; statement: string };
  /** kind persona_seed: the key of the player character it seeds, when that is not the lead. */
  protagonist?: string;
  /** Plan step ids enacted by this record. */
  enactedStepIds?: string[];
  /** kind engagement: the player's decision. */
  engagement?: EngagementInfo;
  /** kind world_contact: a contact that reached the player. */
  contact?: ContactInfo;
  /** kind scene_frame: the time frame the scene is in from now on (MAIN_FRAME for the main frame). */
  frameId?: Id;
  /** 战斗 (any record that changes them; kind combat: the panel): what someone is linked to in the combat graph,
   *  their states, their 对抗倾向, whether a fight is under way, who saw which ability. */
  combatLinks?: CombatLinkChange[];
  statuses?: StatusChange[];
  styles?: StyleChange[];
  fight?: FightChange;
  witnessed?: Witnessed[];
    /** 主动敌对: a danger of the setting that came to the player at this record's time. */
  danger?: { node: Id; place: Id | null };
  }
}

/** add/remove change a fact by what joins or leaves it, as it stands when the change applies: an entity set gains or
 *  loses those ids (an organization's members); a single value is filled when vacant (add) or emptied when it is that
 *  value (remove) — so a canon change keeps whatever play made of the fact (the player in a canon organization, a
 *  member who left in play, a leader the Persona made). */
export type Effect = { op: 'set'; fact: Fact; until?: Until } | { op: 'unset'; entity_id: Id; predicate: Id } | { op: 'add' | 'remove'; entity_id: Id; predicate: Id; value: FactValue; until?: Until };

/** An outcome is a fact the event results in; op add/remove: those ids join or leave an entity set. */
export interface Outcome extends Fact { op?: 'add' | 'remove' }

/** How well the time of an event is known; the window [earliest, latest] covers exactly that much. "minute": at a
 *  known moment; "range": during a known span; "part_of_day": some time in that part of one day (morning, night);
 *  "day": some time that day; "days": some time within those days; "month", "year": some time within it; "unknown":
 *  no time. Only "minute" and "range" give a time: the others never stand for a moment in the window (the engine
 *  treats them as "some time then"). */
export type WhenPrecision = 'minute' | 'range' | 'part_of_day' | 'day' | 'days' | 'month' | 'year' | 'unknown';

export const EXACT_PRECISIONS: readonly WhenPrecision[] = ['minute', 'range'];

export interface PackWhen {
  earliest: PackTime | null;
  latest: PackTime | null;
  precision: WhenPrecision;
  label: string;
  basis: 'documented' | 'editorial' | 'unknown';
  notes: string;
}
