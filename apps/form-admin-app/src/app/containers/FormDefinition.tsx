import { GoabTab, GoabTabs } from '@abgov/react-components';
import { FunctionComponent, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import styled from 'styled-components';
import { LoadingIndicator } from '../components/LoadingIndicator';
import { AppDispatch, connectStream, definitionSelector, formBusySelector, selectDefinition } from '../state';
import { Responses } from './Responses';
import { ResponseDetails } from './ResponseDetails';
import { FormDefinitionOverview } from './FormDefinitionOverview';
import { AccessRequests } from './AccessRequests';
import { AccessRequestDetails } from './AccessRequestDetails';

const DefinitionLayout = styled.div`
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
`;

const DefinitionHeader = styled.header`
  flex: 0 0 auto;
  padding: var(--goa-space-m) var(--goa-space-l);
  border-bottom: 1px solid var(--goa-color-greyscale-200);

  h2 {
    margin: 0;
    font: var(--goa-typography-heading-l);
  }
`;

// The pages of a definition lay themselves out against this element, so it is the positioned
// ancestor that keeps them below the header rather than behind it.
const DefinitionContent = styled.div`
  flex: 1;
  min-height: 0;
  position: relative;
`;

const TabsContainer = styled.div`
  flex: 0 0 auto;
  padding: 0 var(--goa-space-l);
`;

const TAB_PATHS = ['responses', 'access-requests'];

// Shown on the responses and access requests pages of forms that accept access requests. The tabs only switch
// routes, so each page keeps its own address and the browser history works as it does for the side menu.
const DefinitionTabs: FunctionComponent<{ basePath: string }> = ({ basePath }) => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const section = pathname.slice(basePath.length + 1).split('/')[0] || 'responses';
  const activeTab = TAB_PATHS.indexOf(section) + 1;

  return activeTab > 0 ? (
    <TabsContainer>
      {/* The tabs only read the initial tab when they're created, so they're recreated when the route changes. */}
      <GoabTabs
        key={activeTab}
        initialTab={activeTab}
        navigation="none"
        testId="definition-tabs"
        onChange={({ tab }) => {
          if (tab !== activeTab) {
            navigate(`${basePath}/${TAB_PATHS[tab - 1]}`);
          }
        }}
      >
        <GoabTab heading="Responses" />
        <GoabTab heading="Access requests" />
      </GoabTabs>
    </TabsContainer>
  ) : null;
};

// Redirects the routes of the separate form and submission lists to the combined responses list.
const RedirectToResponse: FunctionComponent = () => {
  const { formId } = useParams();
  return <Navigate to={formId ? `../responses/${formId}` : '../responses'} replace />;
};

export const FormDefinition: FunctionComponent = () => {
  const dispatch = useDispatch<AppDispatch>();

  const definition = useSelector(definitionSelector);
  const busy = useSelector(formBusySelector);

  const { definitionId } = useParams();
  const { pathname } = useLocation();

  useEffect(() => {
    dispatch(selectDefinition(definitionId));
  }, [dispatch, definitionId]);

  // Messages arrive live on both the responses list and a response's details. Connecting from the
  // list alone left a response opened directly, or reloaded, without them until the next reload.
  const supportTopic = !!definition?.supportTopic;
  useEffect(() => {
    if (supportTopic) {
      dispatch(connectStream({ stream: 'form-questions-updates', typeId: 'form-questions' }));
    }
  }, [dispatch, supportTopic]);

  const acceptsAccessRequests = !!definition?.registration?.enabled;
  const definitionPath = `/definitions/${definitionId}`;
  const basePath = pathname.slice(0, pathname.indexOf(definitionPath) + definitionPath.length);

  // Right after the route changes to another definition, the previous one is still selected; rendering its routes
  // would redirect away from pages the new definition has, such as its access requests.
  return definition?.id === definitionId ? (
    <DefinitionLayout>
      <DefinitionHeader>
        <h2 data-testid="definition-heading">Form Definition: {definition.name}</h2>
      </DefinitionHeader>
      {acceptsAccessRequests && <DefinitionTabs basePath={basePath} />}
      <DefinitionContent>
        <Routes>
          <Route path="/responses/:formId" element={<ResponseDetails />} />
          <Route path="/responses" element={<Responses definitionId={definitionId} />} />
          {acceptsAccessRequests && (
            <>
              <Route path="/access-requests/:requestId" element={<AccessRequestDetails />} />
              <Route path="/access-requests" element={<AccessRequests definitionId={definitionId} />} />
            </>
          )}
          <Route path="/configuration" element={<FormDefinitionOverview definitionId={definitionId} />} />
          <Route path="/forms/:formId" element={<RedirectToResponse />} />
          <Route path="/forms" element={<RedirectToResponse />} />
          <Route path="/submissions/*" element={<RedirectToResponse />} />
          <Route path="/overview" element={<Navigate to="../configuration" replace />} />
          {/* react-router v7 resolves a relative "to" against the full wildcard match, so "../" is
              needed here to land on the stable definition path instead of growing it indefinitely. */}
          <Route path="*" element={<Navigate to="../responses" replace />} />
        </Routes>
      </DefinitionContent>
    </DefinitionLayout>
  ) : (
    <LoadingIndicator isLoading={busy.initializing} />
  );
};
