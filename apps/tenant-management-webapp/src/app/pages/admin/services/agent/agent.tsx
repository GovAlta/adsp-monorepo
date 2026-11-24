import { FunctionComponent, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import AsideLinks from '@components/AsideLinks';
import { Page, Main, Aside } from '@components/Html';
import { Tab, Tabs } from '@components/Tabs';
import BetaBadge from '@icons/beta-badge.svg';
import { getKeyUsage } from '@store/agent/actions';
import { KeyUsageSummary } from '@store/agent/model';
import { loadQueue } from '@store/agentJobs/actions';
import { AppDispatch } from '@store/index';
import { Agents } from './agents';
import { AgentOverview } from './overview';
import { KeyUsage } from './keyUsage';
import { QueueTab } from './queue';
import { HeadingDiv } from '../styled-components';
import { useParams } from 'react-router-dom';
import { AsidePadding } from '../../../../components/Html';

const TAB_INDEXES: Record<string, number> = { agents: 1, usage: 2, queue: 3 };

/** The tabs shown, in order: the usage and queue tabs are only for the platform team. */
function shownTabs(usageShown: boolean, queueShown: boolean): string[] {
  return ['overview', 'agents', ...(usageShown ? ['usage'] : []), ...(queueShown ? ['queue'] : [])];
}

export const Agent: FunctionComponent = () => {
  const { tab } = useParams();
  const dispatch = useDispatch<AppDispatch>();
  const [activeIndex, setActiveIndex] = useState<number>(TAB_INDEXES[tab] ?? 0);
  const [openAddAgent, setOpenAddAgent] = useState<boolean>(false);
  // The usage of the shared model key is only for the platform team; agent-service refuses everyone else.
  const [keyUsage, setKeyUsage] = useState<KeyUsageSummary | null>();
  // So is the queue across all tenants; agent-service refuses it to everyone else too.
  const [queueShown, setQueueShown] = useState<boolean>();

  useEffect(() => {
    dispatch(getKeyUsage())
      .then(setKeyUsage)
      .catch(() => setKeyUsage(null));
    dispatch(loadQueue()).then(
      () => setQueueShown(true),
      () => setQueueShown(false),
    );
  }, [dispatch]);

  useEffect(() => {
    if (keyUsage !== undefined && queueShown !== undefined) {
      // Once it's known which tabs are shown, open the one in the address, or the overview when it isn't shown.
      setActiveIndex(Math.max(0, shownTabs(!!keyUsage, queueShown).indexOf(tab)));
    }
  }, [keyUsage, queueShown, tab]);

  return (
    <Page>
      <Main>
        <HeadingDiv>
          <h1 data-testid="agent-title">Agent service</h1>
          <img src={BetaBadge} alt="Beta" />
        </HeadingDiv>
        <Tabs activeIndex={activeIndex}>
          <Tab label="Overview" data-testid="agent-service-overview-tab">
            <AgentOverview setActiveIndex={setActiveIndex} setOpenAddAgent={setOpenAddAgent} />
          </Tab>
          <Tab label="Agents" data-testid="agent-service-agents-tab">
            <Agents openAddAgent={openAddAgent} setOpenAddAgent={setOpenAddAgent} />
          </Tab>
          {keyUsage ? (
            <Tab label="Usage" data-testid="agent-service-usage-tab">
              <KeyUsage initial={keyUsage} tabIndex={TAB_INDEXES.usage} setActiveIndex={setActiveIndex} />
            </Tab>
          ) : null}
          {queueShown ? (
            <Tab label="Queue" data-testid="agent-service-queue-tab">
              <QueueTab tabIndex={shownTabs(!!keyUsage, true).indexOf('queue')} setActiveIndex={setActiveIndex} />
            </Tab>
          ) : null}
        </Tabs>
      </Main>

      <Aside>
        <AsidePadding>
          <AsideLinks serviceName="agent" />
        </AsidePadding>
      </Aside>
    </Page>
  );
};
