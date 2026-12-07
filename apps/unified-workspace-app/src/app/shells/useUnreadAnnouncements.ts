import { useEffect, useState } from 'react';

const LAST_SEEN_KEY = 'uw.announcements.lastSeen';
const ATTENTION_PRIORITIES = ['warning', 'critical'];

interface AnnouncementSummary {
  priority: string;
  createdAt: string;
}

function readLastSeen(): number {
  return Date.parse(localStorage.getItem(LAST_SEEN_KEY) ?? '') || 0;
}

export function useUnreadAnnouncements(activeHash: string): number {
  const [announcements, setAnnouncements] = useState<AnnouncementSummary[]>([]);
  const [lastSeen, setLastSeen] = useState(readLastSeen);

  useEffect(() => {
    fetch('/api/announcements')
      .then((r) => r.json())
      .then((d) => setAnnouncements(d.announcements ?? []))
      .catch(() => undefined);
  }, [activeHash]);

  useEffect(() => {
    if (activeHash !== 'announcements') return;
    const markSeen = () => {
      localStorage.setItem(LAST_SEEN_KEY, new Date().toISOString());
      setLastSeen(readLastSeen());
    };
    markSeen();
    return markSeen;
  }, [activeHash]);

  if (activeHash === 'announcements') return 0;
  return announcements.filter((a) => ATTENTION_PRIORITIES.includes(a.priority) && Date.parse(a.createdAt) > lastSeen)
    .length;
}
