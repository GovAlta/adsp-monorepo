import { createContext, useContext, useState } from 'react';

export type DataSource = 'fake' | 'real';

interface DataSourceCtx {
  source: DataSource;
  setSource: (s: DataSource) => void;
}

const DataSourceContext = createContext<DataSourceCtx>({ source: 'fake', setSource: () => undefined });

export function DataSourceProvider({ children }: { children: React.ReactNode }) {
  const [source, setSourceState] = useState<DataSource>(() => {
    try {
      return (localStorage.getItem('adsp_data_source') as DataSource) || 'real';
    } catch {
      return 'fake';
    }
  });

  const setSource = (s: DataSource) => {
    setSourceState(s);
    try {
      localStorage.setItem('adsp_data_source', s);
    } catch {
      /* ignore */
    }
  };

  return <DataSourceContext.Provider value={{ source, setSource }}>{children}</DataSourceContext.Provider>;
}

export function useDataSource() {
  return useContext(DataSourceContext);
}
