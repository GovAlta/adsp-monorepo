import { FunctionComponent, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import AsideLinks from '@components/AsideLinks';
import { Page, Main, Aside } from '@components/Html';
import { Tab, Tabs } from '@components/Tabs';
import BetaBadge from '@icons/beta-badge.svg';
import { getKeyUsage } from '@store/agent/actions';
import { KeyUsageSummary } from '@store/agent/model';
import { AppDispatch } from '@store/index';
import { Agents } from './agents';
import { AgentOverview } from './overview';
import { KeyUsage } from './keyUsage';
import { HeadingDiv } from '../styled-components';
import { useParams } from 'react-router-dom';
import { AsidePadding } from '../../../../components/Html';

const TAB_INDEXES: Record<string, number> = { agents: 1, usage: 2 };

export const Agent: FunctionComponent = () => {
  const { tab } = useParams();
  const dispatch = useDispatch<AppDispatch>();
  const [activeIndex, setActiveIndex] = useState<number>(TAB_INDEXES[tab] ?? 0);
  const [openAddAgent, setOpenAddAgent] = useState<boolean>(false);
  // The usage of the shared model key is only for the platform team; agent-service refuses everyone else.
  const [keyUsage, setKeyUsage] = useState<KeyUsageSummary | null>();

  useEffect(() => {
    dispatch(getKeyUsage())
      .then(setKeyUsage)
      .catch(() => setKeyUsage(null));
  }, [dispatch]);

  useEffect(() => {
    if (keyUsage === null && activeIndex === TAB_INDEXES.usage) {
      setActiveIndex(0);
    }
  }, [keyUsage, activeIndex]);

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
