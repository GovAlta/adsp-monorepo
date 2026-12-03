import { GoabButton, GoabSideMenu } from '@abgov/react-components';
import { FunctionComponent } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import styled from 'styled-components';
import { AppDispatch, definitionSelector, loginUser, logoutUser, tenantSelector, userSelector } from '../state';

const Nav = styled.nav<{ type: 'menu' | 'side' }>`
  goa-side-menu a.current {
    --goa-color-text-secondary: var(--goa-color-text-default);
  }

  @media screen and (max-width: 1023px) {
    display: ${({ type }) => (type === 'side' ? 'none' : 'block')};
  }
  @media screen and (min-width: 1024px) {
    display: ${({ type }) => (type === 'side' ? 'block' : 'none')};
  }

  width: ${({ type }) => type === 'side' && '250px'};
  border-right: 1px solid var(--goa-color-greyscale-200);
  overflow-x: hidden;
`;

interface NavigationMenuProps {
  type: 'menu' | 'side';
}

const UserSpan = styled.span`
  margin-left: var(--goa-space-l);
  margin-right: var(--goa-space-xs);
`;

export const NavigationMenu: FunctionComponent<NavigationMenuProps> = ({ type }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();

  const { tenant: tenantName } = useParams();

  const tenant = useSelector(tenantSelector);
  const { initialized: userInitialized, user } = useSelector(userSelector);
  const definition = useSelector(definitionSelector);

  return (
    <>
      {type === 'menu' && userInitialized && (
        <span>
          <UserSpan>{user?.name}</UserSpan>
          {user ? (
            <GoabButton
              size="compact"
              mt="s"
              mr="s"
              type="tertiary"
              onClick={() => dispatch(logoutUser({ tenant, from: `${location.pathname}?logout=true` }))}
            >
              Sign out
            </GoabButton>
          ) : (
            <GoabButton
              size="compact"
              mt="s"
              mr="s"
              type="tertiary"
              onClick={() => dispatch(loginUser({ tenant, from: location.pathname }))}
            >
              Sign in
            </GoabButton>
          )}
        </span>
      )}
      <Nav type={type}>
        {/*
          goa-side-menu reads its links once when it mounts and never looks again, so links added
          later are never marked as current. Key it on the definition to recreate it whenever the
          definition scoped links come and go.
        */}
        <GoabSideMenu key={definition?.id ?? 'no-definition'} data-side-nav={true}>
          <a
            href={`/${tenantName}/definitions`}
            onClick={(e) => {
              navigate(`/${tenantName}/definitions`);
              e.preventDefault();
            }}
          >
            Definitions
          </a>
          {definition && (
            <>
              {/*
                goa-side-menu marks the link whose address is the longest prefix of the page's. Linking to the
                definition, which opens its responses, keeps Responses current on the access requests tab as well.
              */}
              <a
                href={`/${tenantName}/definitions/${definition.id}`}
                onClick={(e) => {
                  navigate(`/${tenantName}/definitions/${definition.id}/responses`);
                  e.preventDefault();
                }}
              >
                Responses
              </a>
              <a
                href={`/${tenantName}/definitions/${definition.id}/configuration`}
                onClick={(e) => {
                  navigate(`/${tenantName}/definitions/${definition.id}/configuration`);
                  e.preventDefault();
                }}
              >
                Configuration
              </a>
            </>
          )}
        </GoabSideMenu>
      </Nav>
    </>
  );
};
