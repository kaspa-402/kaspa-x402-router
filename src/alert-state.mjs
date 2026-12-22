// When the alerter posts. Alerts are compared by key, not by text, so a figure that moves inside an
// alert (minutes since the last run, a balance) does not post again. A set of alerts is posted when
// it changes, again every `repeatMs` while it lasts, and once more when everything has cleared.
//   prev:   { keys: [...], lastPost: ms } from the previous run (or {} on the first)
//   alerts: [{ key, text }] active now
// Returns { post: null | "changed" | "reminder" | "cleared", state } — `state` is what to save.
export function decide(prev, alerts, now, repeatMs = 6 * 3600_000) {
  const keys = [...new Set(alerts.map((a) => a.key))].sort();
  const before = [...(prev.keys ?? [])].sort();
  const same = keys.length === before.length && keys.every((k, i) => k === before[i]);
  let post = null;
  if (!same) post = keys.length ? "changed" : "cleared";
  else if (keys.length && now - (prev.lastPost ?? 0) >= repeatMs) post = "reminder";
  return { post, state: { keys, lastPost: post ? now : (prev.lastPost ?? 0) } };
}
