import React, { useState, useEffect } from 'react';
import { useSelector, useDispatch } from 'react-redux';

import { GoabButton, GoabCallout, GoabInput, GoabFormItem, GoabButtonGroup } from '@abgov/react-components';
import { CreateTenant, FetchCreationLimit } from '@store/tenant/actions';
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

  const { userInfo, isTenantCreated, tenantRealm, notifications, creationLimitMessage } = useSelector(
    (state: RootState) => ({
      userInfo: state.session.userInfo,
      isTenantCreated: state.tenant.isTenantCreated,
      tenantRealm: state.tenant.realm,
      notifications: state.notifications.notifications,
      creationLimitMessage: state.tenant.creationLimitMessage,
    }),
  );

  const ready = userInfo !== undefined;

  useEffect(() => {
    dispatch(KeycloakCheckSSO('core'));
  }, [dispatch]);

  useEffect(() => {
    if (ready) {
      dispatch(FetchCreationLimit());
    }
  }, [dispatch, ready]);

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

  const BackButton = () => (
    <GoALinkButton
      to=""
      onClick={() => {
        dispatch(TenantLogout());
      }}
      buttonType="secondary"
    >
      Back
    </GoALinkButton>
  );

  const TenantCreateView = () => {
    return (
      <>
        <BackButton />
        <GoabButton size="compact" onClick={onCreateRealm} disabled={name.length === 0} testId="create-tenant-button">
          Create tenant
        </GoabButton>
      </>
    );
  };

  return (
    <Page ready={ready}>
      <Main>
        {!ready ? null : isTenantCreated ? (
          <TenantCreated />
        ) : (
          <>
            <h2>Create tenant</h2>
            <p>
              Current user email: <b>{userInfo.email}</b>
            </p>

            {creationLimitMessage ? (
              <>
                <GoabCallout
                  type="important"
                  heading="Tenant creation limit reached"
                  testId="tenant-creation-limit-callout"
                >
                  {creationLimitMessage}
                </GoabCallout>
                <GoabButtonGroup alignment="start">
                  <BackButton />
                </GoabButtonGroup>
              </>
            ) : (
              <>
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
          </>
        )}
      </Main>
      <Aside>
        <AsidePadding>
          <SupportLinks />
        </AsidePadding>
      </Aside>
    </Page>
  );
};

export default CreateRealm;
