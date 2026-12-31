import React, { useState } from 'react';
import { Aside, Main, Page, AsidePadding } from '@components/Html';
import AsideLinks from '@components/AsideLinks';
import { Tab, Tabs } from '@components/Tabs';
import { Overview } from './overview';
import { ServiceRoles } from './serviceRoles';
import { TenantIdp } from './TenantIDP';
import { AccessServiceAgent } from './AccessServiceAgent';
import { TokenHandlerTab } from './tokenHandler/TokenHandlerTab';
import { ClientSecretsTab } from './clientSecrets/ClientSecretsTab';
import { useSelector } from 'react-redux';
import { RootState } from '@store/index';
import { hasAdspAdmin } from '@lib/coreSession';
import { useCoreSession } from './permissionCatalogue/useCoreSession';
import { PermissionCatalogueTab } from './permissionCatalogue/PermissionCatalogueTab';
import { ApplicationRegistrationsTab } from './applicationRegistrations/ApplicationRegistrationsTab';

export default function (): JSX.Element {
  // eslint-disable-next-line
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const accessServiceAIEnabled = useSelector((state: RootState) => state.config.featureFlags?.AccessServiceAI === true);
  const { session } = useCoreSession();
  const isTenantAdmin = useSelector(
    (state: RootState) =>
      state.session.resourceAccess?.['urn:ads:platform:tenant-service']?.roles?.includes('tenant-admin') === true,
  );

  return (
    <Page>
      <Main>
        <h1 data-testid="access-title">Access service</h1>
        <Tabs activeIndex={activeIndex} data-testid="access-tabs">
          <Tab label="Overview" data-testid="access-overview-tab">
            <Overview />
          </Tab>

          <Tab label="Service roles" data-testid="service-roles-tab">
            <ServiceRoles />
          </Tab>

          <Tab label="Troubleshooting" data-testid="service-ADSP-idp">
            <TenantIdp />
          </Tab>

          <Tab label="Token handler" data-testid="access-token-handler-tab">
            <TokenHandlerTab />
          </Tab>

          <Tab label="Client secrets" data-testid="access-client-secrets-tab">
            <ClientSecretsTab />
          </Tab>

          {(isTenantAdmin || hasAdspAdmin(session)) && (
            <Tab label="Application registrations" testId="application-registrations">
              <ApplicationRegistrationsTab showTenant={isTenantAdmin} showCore={hasAdspAdmin(session)} />
            </Tab>
          )}

          {hasAdspAdmin(session) && (
            <Tab label="Permission catalogue" testId="permission-catalogue">
              <PermissionCatalogueTab />
            </Tab>
          )}

          {accessServiceAIEnabled && (
            <Tab label="AI agent" testId="access-ai-agent">
              <AccessServiceAgent />
            </Tab>
          )}
        </Tabs>
      </Main>

      <Aside>
        <AsidePadding>
          <AsideLinks serviceName="Access" noDocsLink={true} />
        </AsidePadding>
      </Aside>
    </Page>
  );
}
