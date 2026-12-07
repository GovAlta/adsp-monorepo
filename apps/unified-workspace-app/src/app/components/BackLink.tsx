import { GoabLink } from '@abgov/react-components';

interface BackLinkProps {
  href?: string;
  label?: string;
}

export function BackLink({ href = '#overview', label = 'Back to Overview' }: BackLinkProps) {
  return (
    <GoabLink leadingIcon="arrow-back" mb="m">
      <a href={href}>{label}</a>
    </GoabLink>
  );
}
