import { GoabDropdown, GoabDropdownItem, GoabFormItem } from '@abgov/react-components';

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterDropdownProps {
  name: string;
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}

export function FilterDropdown({ name, label, value, options, onChange }: FilterDropdownProps) {
  return (
    <GoabFormItem label={label}>
      <GoabDropdown
        name={name}
        ariaLabel={label}
        value={value}
        width="12rem"
        onChange={(detail) => onChange(detail.value ?? '')}
      >
        {options.map((option) => (
          <GoabDropdownItem key={option.value} value={option.value} label={option.label} />
        ))}
      </GoabDropdown>
    </GoabFormItem>
  );
}
