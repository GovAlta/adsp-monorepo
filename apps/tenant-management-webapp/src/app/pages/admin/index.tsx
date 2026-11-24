import React, { useContext, useEffect } from 'react';
import { useSelector } from 'react-redux';
import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import styled from 'styled-components';
import { RootState } from '@store/index';
import { HeaderCtx } from '@lib/headerContext';

import Sidebar from './sidebar';
import Dashboard from './dashboard';

import AccessPage from './services/access/access';
import { Directory } from './services/directory';
import Container from '@components/Container';
import Status from './services/status';
import { TaskRouter } from './services/task';
import { EventLog } from './event-log';
import { AiRequests, RequestDetail } from './ai-requests';
import { ServiceMetrics } from './service-metrics';
import { Reports } from './reports';
import { Events } from './services/events';
import { Notifications } from './services/notifications';
import { ConfigurationRouter } from './services/configuration/routers';
import { Calendar } from './services/calendar';
import { PDFRouter } from './services/pdf';
import { CommentRouter } from './services/comment';
import { FormRouter } from './services/form';
import { FileRouter } from './services/file';
import { ValueRouter } from './services/value';
import { SharePoint } from './services/sharePoint';
import { CacheRouter } from './services/cache';
import { AgentRouter } from './services/agent';
import { AuditRouter } from './services/audit';
import { serviceVariables } from '../../../featureFlag';

import { ScriptRouter } from './services/script';
import { Feedback } from './services/feedback';

const TenantManagement = (): JSX.Element => {
  const { setTitle } = useContext(HeaderCtx);

  const config = useSelector((state: RootState) => state.config);

  useEffect(() => {
    setTitle('Alberta Digital Service Platform - Tenant management');
    const feedback = globalThis['adspFeedback'];
    if (config.feedback && feedback) {
      feedback.initialize({
        tenant: config.feedback.tenant,
        designSystemsVersion: config.feedback.designSystemsVersion,
      });
    }
  }, [setTitle, config]);

  const renderServices = (serviceName) => {
    switch (serviceName) {
      case 'Access':
        return <AccessPage />;
      case 'Agent':
        return <AgentRouter />;
      case 'Audit':
        return <AuditRouter />;
      case 'Cache':
        return <CacheRouter />;
      case 'Calendar':
        return <Calendar />;
      case 'Comment':
        return <CommentRouter />;
      case 'Configuration':
        return <ConfigurationRouter />;
      case 'Directory':
        return <Directory />;
      case 'Event':
        return <Events />;
      case 'File':
        return <FileRouter />;
      case 'Form':
        return <FormRouter />;
      case 'Notification':
        return <Notifications />;
      case 'PDF':
        return <PDFRouter />;
      case 'Script':
        return <ScriptRouter />;
      case 'SharePoint':
        return <SharePoint />;
      case 'Status':
        return <Status />;
      case 'Task':
        return <TaskRouter />;
      case 'Feedback':
        return <Feedback />;
      case 'Value':
        return <ValueRouter />;

      default:
        return <Navigate to="/404" />;
    }
  };

  return (
    <AdminLayout>
      <Routes>
        <Route
          path="*"
          element={
            <SidebarWrapper>
              <Sidebar type="desktop" />
            </SidebarWrapper>
          }
        />
      </Routes>
      <Container hs={0} backgroundColor="#fbfcfe">
        <Routes>
          <Route index element={<Dashboard />} />
          <Route path="/event-log" element={<EventLog />} />
          <Route path="/ai-requests" element={<AiRequests />} />
          <Route path="/ai-requests/:jobId" element={<RequestDetail />} />
          <Route path="/service-metrics" element={<ServiceMetrics />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/reports/:serviceId" element={<Reports />} />

          {serviceVariables(config.featureFlags).map((service) => {
            return (
              <Route
                path={service.link + '/*'}
                key={service.link}
                element={<ServiceColumnLayout>{renderServices(service.name)}</ServiceColumnLayout>}
              />
            );
          })}
        </Routes>
        <Outlet />
      </Container>
    </AdminLayout>
  );
};

export default TenantManagement;

const AdminLayout = styled.div`
  display: flex;
`;

const SidebarWrapper = styled.nav`
  flex: 0 0 0;
  transition: flex-basis 200ms;
  overflow-x: hidden;
  padding-top: 9px;

  @media (min-width: 768px) {
    flex-basis: 12rem;
  }
  box-shadow: inset -1px 0 0 0 #dfe1e6;
`;

export const ServiceColumnLayout = styled.div`
  margin: 1rem 1rem var(--goa-space-3xl) 1rem;
`;
export const ServiceColumnLayoutDashboard = styled.div`
  margin: 0.45rem 1rem var(--goa-space-3xl) 1rem;
`;

export const ServiceColumnLayoutWithMargin = styled.div`
  margin: 1rem 4rem var(--goa-space-3xl) 2rem;
`;
