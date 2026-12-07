import { Fragment, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  GoabAppFooter,
  GoabAppFooterMetaSection,
  GoabAppHeader,
  GoabBadge,
  GoabButton,
  GoabIcon,
  GoabSideMenu,
  GoabSideMenuHeading,
  GoabText,
} from '@abgov/react-components';
import { useLinks } from '../links';
import type { SessionResponse } from '../types';
import type { WorkspaceSection } from './sections';
import { SECTION_GROUPS } from './sections';

const APP_NAME = 'ADSP Unified Workspace';
const DOCUMENTATION_URL = 'https://govalta.github.io/adsp-monorepo';
const DEPLOYMENT_GUIDE_URL = 'https://govalta.github.io/adsp-monorepo/platform/deployment.html';
const DUPLICATED_LINK_GROUPS = ['services'];

interface WorkspaceLayoutProps {
  session: SessionResponse;
  sections: WorkspaceSection[];
  activeHash: string;
  onNavigate: (hash: string) => void;
  unreadAnnouncements?: number;
  children: ReactNode;
}

async function signOut() {
  try {
    const res = await fetch('/api/auth/logout', { method: 'POST' });
    const data = await res.json();
    window.location.href = data.realmLogoutUrl ?? '/';
  } catch {
    window.location.href = '/';
  }
}

function platformRoleLabel(session: SessionResponse): string | null {
  if (session.platformRole === 'admin') return 'Platform Admin';
  if (session.platformRole === 'operator') return 'Platform Operator';
  return null;
}

function unreadLabel(count: number): string {
  return count > 9 ? '9+' : String(count);
}

export function WorkspaceLayout({
  session,
  sections,
  activeHash,
  onNavigate,
  unreadAnnouncements = 0,
  children,
}: WorkspaceLayoutProps) {
  const [navOpen, setNavOpen] = useState(false);
  const { environment, groups: linkGroups } = useLinks();
  const roleLabel = platformRoleLabel(session);
  const displayName = session.user?.name || session.user?.email || 'User';
  const mainRef = useRef<HTMLElement>(null);
  const currentLabel = sections.find((section) => section.hash === activeHash)?.label ?? 'Page not found';
  const toolGroups = linkGroups.filter((group) => !DUPLICATED_LINK_GROUPS.includes(group.id));

  useEffect(() => {
    document.title = `${currentLabel} | ${APP_NAME}`;
  }, [currentLabel]);

  useEffect(() => {
    setNavOpen(false);
    const menu = document.querySelector('goa-side-menu');
    if (!menu) return;
    const markCurrent = () =>
      menu.querySelectorAll<HTMLAnchorElement>(':scope > a[data-section]').forEach((link) => {
        const isCurrent = link.getAttribute('data-section') === activeHash;
        if (link.classList.contains('current') !== isCurrent) link.classList.toggle('current', isCurrent);
      });
    markCurrent();
    const observer = new MutationObserver(markCurrent);
    observer.observe(menu, { attributes: true, attributeFilter: ['class'], subtree: true });
    return () => observer.disconnect();
  }, [activeHash]);

  return (
    <div className="workspace">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to main content
      </a>
      <div className="workspace__topbar">
        <span className="workspace__menu-toggle">
          <GoabButton type="tertiary" size="compact" leadingIcon="menu" onClick={() => setNavOpen((open) => !open)}>
            Menu
          </GoabButton>
        </span>
        <GoabAppHeader
          url="https://www.alberta.ca/"
          heading={APP_NAME}
          secondaryText="Alberta Digital Service Platform"
        >
          <div slot="utilities" className="workspace__utilities">
            <span className="workspace__alert">
              <GoabButton
                type="tertiary"
                size="compact"
                leadingIcon="megaphone"
                onClick={() => onNavigate('announcements')}
              >
                Announcements
                {unreadAnnouncements > 0 && <span className="sr-only">, {unreadAnnouncements} unread</span>}
              </GoabButton>
              {unreadAnnouncements > 0 && (
                <span className="workspace__alert-badge" aria-hidden="true">
                  <GoabBadge type="emergency" emphasis="strong" content={unreadLabel(unreadAnnouncements)} />
                </span>
              )}
            </span>
            <div className="workspace__user" title={displayName}>
              <span className="workspace__avatar" aria-hidden="true">
                {displayName.charAt(0).toUpperCase()}
              </span>
              <span className="workspace__user-text">
                <span className="workspace__user-name">
                  <GoabText tag="span" size="body-s" mt="none" mb="none">
                    {displayName}
                  </GoabText>
                </span>
                {roleLabel && (
                  <span className="workspace__user-role">
                    <GoabBadge type="information" emphasis="subtle" content={roleLabel} />
                  </span>
                )}
              </span>
            </div>
            <span className="workspace__signout">
              <GoabButton type="secondary" size="compact" leadingIcon="log-out" onClick={signOut}>
                Sign out
              </GoabButton>
            </span>
          </div>
        </GoabAppHeader>
      </div>

      <div className="workspace__main">
        <nav className={`workspace__nav${navOpen ? ' workspace__nav--open' : ''}`} aria-label="Workspace">
          <GoabSideMenu>
            {SECTION_GROUPS.map((group) => {
              const groupSections = sections.filter((section) => section.group === group.id);
              if (groupSections.length === 0) return null;
              return (
                <Fragment key={group.id}>
                  {group.label && <GoabSideMenuHeading>{group.label}</GoabSideMenuHeading>}
                  {groupSections.map((section) => (
                    <a
                      key={section.hash}
                      href={`#${section.hash}`}
                      data-section={section.hash}
                      aria-current={section.hash === activeHash ? 'page' : undefined}
                    >
                      <span aria-hidden="true">
                        <GoabIcon
                          type={section.icon}
                          size="small"
                          fillColor={section.hash === activeHash ? 'var(--goa-color-interactive-default)' : undefined}
                        />
                      </span>
                      {section.label}
                      {section.hash === 'announcements' && unreadAnnouncements > 0 && (
                        <>
                          <span className="sr-only">, {unreadAnnouncements} unread</span>
                          <span className="workspace__nav-badge" aria-hidden="true">
                            <GoabBadge type="emergency" emphasis="strong" content={unreadLabel(unreadAnnouncements)} />
                          </span>
                        </>
                      )}
                    </a>
                  ))}
                </Fragment>
              );
            })}
            {toolGroups.map((group) => (
              <Fragment key={group.id}>
                <GoabSideMenuHeading>{group.label}</GoabSideMenuHeading>
                {group.links.map((link) => (
                  <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
                    {link.label}
                  </a>
                ))}
              </Fragment>
            ))}
            <a
              href="#sign-out"
              className="workspace__nav-signout"
              onClick={(event) => {
                event.preventDefault();
                signOut();
              }}
            >
              <span aria-hidden="true">
                <GoabIcon type="log-out" size="small" />
              </span>
              Sign out
            </a>
            {environment && (
              <div className="workspace__environment">
                <GoabBadge type="success" emphasis="subtle" content={environment} />
                <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
                  adsp.alberta.ca
                </GoabText>
              </div>
            )}
          </GoabSideMenu>
        </nav>
        <main id="main-content" ref={mainRef} tabIndex={-1} className="workspace__content">
          {children}
        </main>
      </div>

      <GoabAppFooter>
        <GoabAppFooterMetaSection>
          <a href={DOCUMENTATION_URL} target="_blank" rel="noopener noreferrer">
            Documentation
          </a>
          <a href={DEPLOYMENT_GUIDE_URL} target="_blank" rel="noopener noreferrer">
            Deployment Guide
          </a>
        </GoabAppFooterMetaSection>
      </GoabAppFooter>
    </div>
  );
}
