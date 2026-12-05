import {
  GoabAppFooter,
  GoabAppFooterMetaSection,
  GoabAppHeader,
  GoabBlock,
  GoabButton,
  GoabContainer,
  GoabGrid,
  GoabIcon,
  GoabText,
} from '@abgov/react-components';
import type { GoabIconType } from '@abgov/ui-components-common';

const DOCUMENTATION_URL = 'https://govalta.github.io/adsp-monorepo';
const DEPLOYMENT_GUIDE_URL = 'https://govalta.github.io/adsp-monorepo/platform/deployment.html';

type ServiceTone = 'info' | 'brand' | 'success' | 'emergency' | 'warning' | 'accent';

const SERVICES: Array<{ name: string; description: string; icon: GoabIconType; tone: ServiceTone }> = [
  {
    name: 'Form Service',
    description: 'Build and deploy digital forms with workflow routing',
    icon: 'document-text',
    tone: 'info',
  },
  {
    name: 'File Service',
    description: 'Secure file storage, virus scanning, and retrieval',
    icon: 'folder',
    tone: 'warning',
  },
  {
    name: 'Notification Service',
    description: 'Email, SMS and push notifications at scale',
    icon: 'notifications',
    tone: 'success',
  },
  {
    name: 'PDF Service',
    description: 'Generate PDFs from templates and form data',
    icon: 'document',
    tone: 'emergency',
  },
  { name: 'Event Service', description: 'Domain event routing and audit logging', icon: 'flash', tone: 'accent' },
  {
    name: 'Status Service',
    description: 'Monitor application and service health',
    icon: 'stats-chart',
    tone: 'brand',
  },
];

const STATS = [
  { value: '31+', label: 'Government Tenants' },
  { value: '9', label: 'Platform Services' },
  { value: '100%', label: 'Tenant Isolation' },
  { value: '99.9%', label: 'Platform Uptime' },
];

const signIn = () => window.location.assign('/api/auth/login');
const openDocumentation = () => window.open(DOCUMENTATION_URL, '_blank', 'noopener,noreferrer');

export function PublicShell() {
  return (
    <div className="public-shell">
      <div className="public-banner">
        <GoabAppHeader
          url="https://www.alberta.ca/"
          heading="ADSP Unified Workspace"
          secondaryText="Alberta Digital Service Platform"
        />

        <section className="public-hero">
          <div className="public-hero__content">
            <h1 className="public-hero__title">One Platform. Every GoA Digital Service.</h1>
            <p className="public-hero__text">
              ADSP Unified Workspace is your single front door to discover, access and manage Alberta Digital Service
              Platform capabilities across all your tenants.
            </p>
            <div className="public-hero__actions">
              <GoabButton variant="inverse" onClick={signIn}>
                Sign In with GoA Account
              </GoabButton>
              <GoabButton type="secondary" variant="inverse" trailingIcon="open" onClick={openDocumentation}>
                View Documentation
              </GoabButton>
            </div>
          </div>
        </section>
      </div>

      <main className="public-shell__main">
        <section className="public-stats" aria-label="Platform at a glance">
          {STATS.map((stat) => (
            <div key={stat.label} className="public-stat">
              <div className="public-stat__value">{stat.value}</div>
              <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                {stat.label}
              </GoabText>
            </div>
          ))}
        </section>

        <section className="public-services">
          <GoabText tag="h2" size="heading-s" mt="none" mb="xs">
            Platform Services
          </GoabText>
          <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="xl">
            Reusable capabilities available to all Alberta government product teams
          </GoabText>
          <GoabGrid minChildWidth="300px" gap="m">
            {SERVICES.map((service) => (
              <GoabContainer key={service.name} type="non-interactive" padding="compact">
                <GoabBlock gap="m" alignment="start" width="100%">
                  <div className={`public-service__icon public-service__icon--${service.tone}`}>
                    <GoabIcon type={service.icon} size="large" theme="filled" />
                  </div>
                  <div className="public-service__body">
                    <GoabBlock direction="column" gap="2xs" width="100%">
                      <GoabText tag="h3" size="heading-2xs" mt="none" mb="none">
                        {service.name}
                      </GoabText>
                      <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                        {service.description}
                      </GoabText>
                    </GoabBlock>
                  </div>
                </GoabBlock>
              </GoabContainer>
            ))}
          </GoabGrid>
        </section>
      </main>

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
