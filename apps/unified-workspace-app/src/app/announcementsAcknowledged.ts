const ACKNOWLEDGED_KEY = 'uw.announcements.acknowledged';

export function readAcknowledgedAnnouncements(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(ACKNOWLEDGED_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

export function acknowledgeAnnouncements(ids: string[], current: Set<string>): Set<string> {
  const updated = new Set(current);
  ids.forEach((id) => updated.add(id));
  localStorage.setItem(ACKNOWLEDGED_KEY, JSON.stringify(Array.from(updated)));
  return updated;
}
