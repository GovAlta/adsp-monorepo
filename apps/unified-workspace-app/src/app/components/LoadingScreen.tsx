import { GoabAppHeader, GoabSpinner } from '@abgov/react-components';

interface LoadingScreenProps {
  title: string;
  detail?: string;
}

// The same header and spinner as sign-in-complete.html, so signing in reads as one screen until the workspace shows.
export function LoadingScreen({ title, detail }: LoadingScreenProps) {
  return (
    <div className="loading-screen">
      <GoabAppHeader
        url="https://www.alberta.ca/"
        heading="ADSP Unified Workspace"
        secondaryText="Alberta Digital Service Platform"
      />
      <div className="loading-screen__body">
        <GoabSpinner type="infinite" size="xlarge" />
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
    </div>
  );
}
