import { useState } from 'react';
import { Overview } from './views/Overview';
import { UseCases } from './views/UseCases';
import { Architecture } from './views/Architecture';
import { Services } from './views/Services';
import { Setup } from './views/Setup';
import './styles.css';

type View = 'overview' | 'usecases' | 'architecture' | 'services' | 'setup';

const NAV: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'usecases', label: 'Use Cases' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'services', label: 'Services' },
  { id: 'setup', label: 'Setup Guide' },
];

export default function App() {
  const [view, setView] = useState<View>('overview');

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <span className="brand-dot" />
            <span className="brand-name">ADSP</span>
            <span className="brand-sep">/</span>
            <span className="brand-sub">OpenTelemetry</span>
          </div>
          <nav className="app-nav">
            {NAV.map((n) => (
              <button key={n.id} className={`nav-btn${view === n.id ? ' active' : ''}`} onClick={() => setView(n.id)}>
                {n.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="app-main">
        {view === 'overview' && <Overview />}
        {view === 'usecases' && <UseCases />}
        {view === 'architecture' && <Architecture />}
        {view === 'services' && <Services />}
        {view === 'setup' && <Setup />}
      </main>
    </div>
  );
}
