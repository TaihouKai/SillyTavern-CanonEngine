// 战斗: the record every combat change is carried in (kind combat), and how long a state holds as the code reads it.
import { type SourceRef, type StoryTime, newId } from '../kernel';
import type { RecordDraft } from '../runtime/types';

export const combatRecord = (st: StoryTime, src: SourceRef[], summary: string, extra: Partial<RecordDraft>): RecordDraft => ({
  recordId: newId('rec'), kind: 'combat', storyTime: st, sourceRefs: src, factsSetOrUnset: [], eventOccurrenceIds: [],
  visibility: { mode: 'public', knower_ids: [] }, summary: summary.slice(0, 300), evidenceKind: 'direct', ...extra,
});

export { cleanUntil } from '../kernel';
