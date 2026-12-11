import { useState } from 'react';
import { GoabButton, GoabDivider, GoabModal, GoabText } from '@abgov/react-components';
import { acknowledgeAnnouncements, readAcknowledgedAnnouncements } from '../announcementsAcknowledged';
import { useApi } from '../useApi';

interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: 'info' | 'warning' | 'critical';
  createdAt: string;
}

export function CriticalAnnouncementGate() {
  const announcementsApi = useApi<{ announcements?: Announcement[] }>('/api/announcements');
  const [acknowledged, setAcknowledged] = useState(readAcknowledgedAnnouncements);

  const pending = (announcementsApi.data?.announcements ?? []).filter(
    (announcement) => announcement.priority === 'critical' && !acknowledged.has(announcement.id),
  );

  const acknowledgeAll = () => {
    if (pending.length === 0) return;
    setAcknowledged(
      acknowledgeAnnouncements(
        pending.map((announcement) => announcement.id),
        acknowledged,
      ),
    );
  };

  if (pending.length === 0) return null;

  return (
    <GoabModal
      open
      heading={pending.length === 1 ? pending[0].title : `${pending.length} critical announcements`}
      calloutVariant="emergency"
      actions={
        <GoabButton type="primary" size="compact" onClick={acknowledgeAll}>
          Acknowledge
        </GoabButton>
      }
    >
      {pending.map((announcement, index) => (
        <div key={announcement.id}>
          {index > 0 && <GoabDivider mt="s" mb="s" />}
          {pending.length > 1 && (
            <GoabText tag="h3" size="heading-xs" mt="none" mb="2xs">
              {announcement.title}
            </GoabText>
          )}
          <GoabText tag="p" mt="none" mb="none">
            {announcement.body}
          </GoabText>
        </div>
      ))}
    </GoabModal>
  );
}
