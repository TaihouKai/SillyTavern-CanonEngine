// How long a change of a fact holds, as a model that read a text says it: the rule it is given (worked out on live
// games). A caller fills in its own words: the name of the field, how a time is written in its unit, and how "until
// a turning point of the world" is written ('' where it has none).
export interface LastsRuleWords { field: string; timed: string; marked: string; timedWord: string }
export function lastsRule(o: LastsRuleWords): string {
  return `${o.field} says how long the new value holds — "lasting": until a later change of it, however long (a death, a new home or post, joining or leaving, a lasting injury or disability, imprisonment, a new identity, something learned, a place destroyed); ${o.timed}${o.marked}. A state of the moment is never "lasting". Who holds an object ("holder") is always "lasting": it changes only when the object changes hands. Where someone is: "lasting" only for where they live, work or are based; a place they went to (an outing, a shop, a park, someone else's home, a trip, a hospital stay) holds ${o.timedWord} they would leave it.`;
}
/** The rule as the kernel's read words it (times in ticks, turning points as the world's markers). */
export const READ_LASTS_WORDS: LastsRuleWords = {"field": "lasts", "timed": "a number of ticks: over by itself after about that long, whatever happens (knocked out about half an hour, a short stay at a place or a scene's situation one to three hours, exhaustion a few hours, a hospital stay or a healing injury some days: as ticks, by what tick says one tick is)", "marked": "; {\"marker\": \"<id>\"}: over when that turning point of markers is settled (only an id from markers)", "timedWord": "the ticks until"};
