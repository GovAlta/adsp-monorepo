import React, { useState, useEffect } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { selectSupportEmail } from '@store/config/selectors';

import { GoabButton, GoabCallout, GoabInput, GoabFormItem, GoabButtonGroup } from '@abgov/react-components';
import { CreateTenant } from '@store/tenant/actions';
import { RootState } from '@store/index';
import GoALinkButton from '@components/LinkButton';
import { Aside, Main, Page } from '@components/Html';
import SupportLinks from '@components/SupportLinks';
import { KeycloakCheckSSO, TenantLogin } from '@store/tenant/actions';
import { TenantLogout } from '@store/tenant/actions';
import { PageLoader } from '@core-services/app-common';
import { GoabInputOnChangeDetail } from '@abgov/ui-components-common';
import { AsidePadding } from '../../../components/Html';

const CreateRealm = (): JSX.Element => {
  const dispatch = useDispatch();
  const [name, setName] = useState('');
  const [isLoaded, setIsLoaded] = useState(true);

  const onCreateRealm = async () => {
    dispatch(CreateTenant(name));
    handleIsLoadedToggle();
  };

  const onChangeName = (name: string, value: string) => {
    setName(value);
  };

  const handleIsLoadedToggle = () => {
    setIsLoaded((isLoaded) => !isLoaded);
  };

  const { userInfo, isTenantCreated, tenantRealm, isInBeta, notifications, creationLimitMessage } = useSelector(
    (state: RootState) => ({
      userInfo: state.session.userInfo,
      isTenantCreated: state.tenant.isTenantCreated,
      tenantRealm: state.tenant.realm,
      isInBeta: state.session.realmAccess?.roles?.includes('beta-tester'),
      notifications: state.notifications.notifications,
      creationLimitMessage: state.tenant.creationLimitMessage,
    }),
  );
  const supportEmail = useSelector(selectSupportEmail);

  useEffect(() => {
    dispatch(KeycloakCheckSSO('core'));
  }, [dispatch]);

  useEffect(() => {
    setIsLoaded(true);
  }, [notifications, creationLimitMessage]);

  const TenantCreated = () => {
    return (
      <>
        <p>The '{name}' has been successfully created</p>
        <GoabButton size="compact"
          onClick={() => {
            dispatch(TenantLogin(tenantRealm));
          }}
        >
          Tenant Login
        </GoabButton>
      </>
    );
  };

  const TenantCreateView = () => {
    return (
      <>
        <GoALinkButton
          to=""
          onClick={() => {
            dispatch(TenantLogout());
          }}
          buttonType="secondary"
        >
          Back
        </GoALinkButton>
        <GoabButton
          size="compact"
          onClick={onCreateRealm}
          disabled={name.length === 0 || !!creationLimitMessage}
          testId="create-tenant-button"
        >
          Create tenant
        </GoabButton>
      </>
    );
  };

  const ready = userInfo !== undefined;

  return (
    <Page ready={ready}>
      {isInBeta ? (
        <>
          <Main>
            {isTenantCreated ? (
              <TenantCreated />
            ) : (
              <>
                <h2>Create tenant</h2>
                <p>
                  Current user email: <b>{userInfo.email}</b>
                </p>

                {creationLimitMessage && (
                  <GoabCallout
                    type="important"
                    heading="Tenant creation limit reached"
                    testId="tenant-creation-limit-callout"
                  >
                    {creationLimitMessage}
                  </GoabCallout>
                )}

                <GoabFormItem error={notifications[notifications.length - 1]?.message} label="Tenant name">
                  <GoabInput size="compact"
                    name="name"
                    testId="name-input"
                    id="name"
                    type="text"
                    value={name}
                    width="100%"
                    onChange={(detail: GoabInputOnChangeDetail) => onChangeName(detail.name, detail.value)}
                  />
                </GoabFormItem>
                <GoabButtonGroup alignment="start">
                  {isLoaded ? (
                    <TenantCreateView />
                  ) : (
                    <PageLoader size="small" message={`Creating tenant for ${name} ... `} />
                  )}
                </GoabButtonGroup>
              </>
            )}
          </Main>
          <Aside>
            <AsidePadding>
              <SupportLinks />
            </AsidePadding>
          </Aside>
        </>
      ) : (
        <Main>
          <h1>Tenant creation failed</h1>
          <p>
            <b>{userInfo?.email}</b> does not have the "beta tester" role. You require the "beta-tester" role to create
            a tenant.
          </p>
          <div style={{ marginBottom: '1.5rem' }}>
            Please contact <a href={`mailto:${supportEmail}`}>{supportEmail}</a> for more information.
          </div>
          <GoALinkButton buttonType="primary" onClick={() => dispatch(TenantLogout())} to="">
            Back to sign in page
          </GoALinkButton>
        </Main>
      )}
    </Page>
  );
};

export default CreateRealm;
