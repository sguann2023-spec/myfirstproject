import approved from './preset-review-allowlist.json'

// Publishing and playback are separate. Old project references remain resolvable;
// only entries with a checked render may be discovered or used for a new edit.
export const published = {
  flower: new Set<string>(approved.flower),
  title: new Set<string>(approved.title),
  effect: new Set<string>(approved.effect),
  transition: new Set<string>(approved.transition)
}
