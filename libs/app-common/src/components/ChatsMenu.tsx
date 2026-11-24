import { GoabBadge, GoabButton, GoabIcon } from '@abgov/react-components';
import { FunctionComponent, RefObject, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { ChatSummary } from '../types/agent';
import { describeChatDate } from './queuedRequestText';

/** The user's earlier chats about the same form or template, offered in the chat's Chats menu. */
export interface AgentChatHistory {
  load: () => Promise<ChatSummary[]>;
  onSelect: (threadId: string) => void;
  onNew: () => void;
  /** What the chats are about, for the note under the list. Defaults to "this template". */
  about?: string;
}

type ChatList = { state: 'loading' } | { state: 'failed' } | { state: 'loaded'; chats: ChatSummary[] };

/** Loads the chats each time the menu opens, so it lists any the user started since. */
function useChatList(load: AgentChatHistory['load'], open: boolean): ChatList {
  const [list, setList] = useState<ChatList>({ state: 'loading' });
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!open) {
      return;
    }
    let current = true;
    setList({ state: 'loading' });
    loadRef.current().then(
      (chats) => {
        if (current) {
          setList({ state: 'loaded', chats });
        }
      },
      () => {
        if (current) {
          setList({ state: 'failed' });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [open]);

  return list;
}

function useCloseOnOutsideClick(menuRef: RefObject<HTMLElement>, open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        closeRef.current();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeRef.current();
      }
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuRef, open]);
}

const ChatListItems: FunctionComponent<{ list: ChatList; threadId: string; onSelect: (threadId: string) => void }> = ({
  list,
  threadId,
  onSelect,
}) => {
  if (list.state === 'loading') {
    return <p className="list-status">Loading your chats…</p>;
  }
  if (list.state === 'failed') {
    return <p className="list-status">Couldn't load your chats. Try again later.</p>;
  }
  if (list.chats.length === 0) {
    return <p className="list-status">No earlier chats yet.</p>;
  }
  return (
    <ul>
      {list.chats.map((chat) => (
        <li key={chat.threadId}>
          <button
            type="button"
            aria-current={chat.threadId === threadId ? 'true' : undefined}
            onClick={() => onSelect(chat.threadId)}
          >
            <GoabIcon type="chatbubble" size="small" />
            <span className="chat-details">
              <strong>{chat.title || 'Untitled chat'}</strong>
              {chat.jobStatus === 'review' && <GoabBadge type="success" content="Ready to review" />}
              <span className="chat-date">{describeChatDate(chat.updatedAt)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
};

interface ChatsMenuProps {
  history: AgentChatHistory;
  /** The chat shown now; picking it again just closes the menu. */
  threadId: string;
}

/** A "Chats" menu to start a new chat or pick up an earlier one about the same form or template. */
export const ChatsMenu: FunctionComponent<ChatsMenuProps> = ({ history, threadId }) => {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const list = useChatList(history.load, open);
  useCloseOnOutsideClick(menuRef, open, () => setOpen(false));

  const select = (selected: string) => {
    setOpen(false);
    if (selected !== threadId) {
      history.onSelect(selected);
    }
  };

  const startNew = () => {
    setOpen(false);
    history.onNew();
  };

  return (
    <MenuDiv ref={menuRef}>
      <GoabButton
        type="secondary"
        size="compact"
        leadingIcon="chatbubble"
        trailingIcon="chevron-down"
        testId="agent-chats"
        onClick={() => setOpen((shown) => !shown)}
      >
        Chats
      </GoabButton>
      {open && (
        <div className="dropdown" role="dialog" aria-label="Your chats" data-testid="agent-chats-menu">
          <div className="new-chat">
            <GoabButton size="compact" leadingIcon="add" testId="agent-chats-new" onClick={startNew}>
              New chat
            </GoabButton>
          </div>
          <ChatListItems list={list} threadId={threadId} onSelect={select} />
          <p className="note">Only your chats about {history.about ?? 'this template'}. Kept for 14 days.</p>
        </div>
      )}
    </MenuDiv>
  );
};

const MenuDiv = styled.div`
  position: relative;

  .dropdown {
    position: absolute;
    top: calc(100% + var(--goa-space-2xs));
    right: 0;
    z-index: 10;
    width: min(380px, 90vw);
    max-height: 60vh;
    overflow-y: auto;
    background: var(--goa-color-greyscale-white);
    border: var(--goa-border-width-s) solid var(--goa-color-greyscale-200);
    border-radius: var(--goa-border-radius-m);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    text-align: left;
  }

  .new-chat {
    padding: var(--goa-space-s) var(--goa-space-m);
    border-bottom: var(--goa-border-width-s) solid var(--goa-color-greyscale-200);
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  li + li {
    border-top: var(--goa-border-width-s) solid var(--goa-color-greyscale-100);
  }

  li button {
    width: 100%;
    display: flex;
    align-items: flex-start;
    gap: var(--goa-space-s);
    padding: var(--goa-space-s) var(--goa-space-m);
    border: none;
    background: transparent;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  li button:hover,
  li button[aria-current='true'] {
    background: var(--goa-color-greyscale-100);
  }

  .chat-details {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--goa-space-2xs);
  }

  .chat-date,
  .list-status,
  .note {
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }

  .list-status,
  .note {
    margin: 0;
    padding: var(--goa-space-s) var(--goa-space-m);
  }

  .note {
    border-top: var(--goa-border-width-s) solid var(--goa-color-greyscale-200);
  }
`;
