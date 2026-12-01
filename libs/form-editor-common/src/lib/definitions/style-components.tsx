import styled from 'styled-components';

// clean-code-ignore: RULE-19 styled-component definitions only, no logic to test; used by PreviewSubmit, covered in PreviewSubmit.spec.tsx.
export const PreviewSubmitRow = styled.div`
  margin-top: var(--goa-space-l);
`;

export const FormEditorTab = styled.div`
  font-weight: var(--goa-font-weight-bold);
`;

export const ReviewItem = styled.div`
  display: flex;
  width: 100%;
  border: 1px solid grey;
  border-radius: 5px;
  margin: 5px;
  padding: 10px;
`;

export const RowFlex = styled.div`
  display: flex;
  flex-direction: row;
  justify-content: flex-start;
`;
export const EmptyBoxSpace = styled.div`
  height: 1.5rem;
  width: 1.5rem;
`;
export const Flex = styled.div`
  display: flex;
`;
export const ActionSpace = styled.div`
  height: 29px;
  width: 56px;
`;

export const QueueTaskDropdown = styled.div`
  width: 50%;
  margin-top: 0.25rem;
  margin-bottom: 3rem;
`;

export const ReviewTabBody = styled.div`
  padding-bottom: var(--goa-space-l);
`;

export const ReviewDescription = styled.div`
  p {
    margin: 0 0 var(--goa-space-s);
  }

  p:last-child {
    margin-bottom: 0;
  }
`;

export const AccessRequestsGuide = styled(ReviewDescription)`
  margin-bottom: var(--goa-space-l);
`;

export const ReviewAddFieldRow = styled.div`
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--goa-space-s);
`;

export const ReviewFieldDropdown = styled.div`
  width: 50%;
`;

export const ReviewOrderField = styled.div`
  width: var(--goa-space-3xl);
`;

export const ReviewEmptyState = styled.p`
  margin: var(--goa-space-s) 0 0;
`;

export const AccessRequestsTabLabel = styled.span`
  display: inline-flex;
  align-items: center;
  gap: var(--goa-space-2xs);
`;

export const LifecycleLabelRow = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-xs);
  margin-bottom: var(--goa-space-2xs);
`;

export const Anchor = styled.div`
  color: #0070c4;
  text-decoration: underline;
  outline: none;
  cursor: pointer;
`;

export const LoadMoreWrapper = styled.div`
  padding-bottom: var(--goa-space-4xl);
`;

export const H3 = styled.h3`
  margin-top: 2rem !important;
`;

export const BorderBottom = styled.div`
  border-bottom: 1px solid #ccc;
`;

export const FormPreviewSpacer = styled.div`
  margin-top: var(--goa-space-l);
`;

export const H3Inline = styled.h3`
  display: inline-block;
  font-size: inherit;
  font-weight: bold;
  line-height: inherit;
  margin: 0;
`;

export const ToolTipAdjust = styled.div`
  display: inline-flex;
  align-items: center;
`;

export const AddRemoveResourceTagSpacing = styled.div`
  margin-bottom: var(--goa-space-m);
`;

export const DataRegisterNameDiv = styled.div`
  margin-top: 1rem;
  font-size: var(--goa-font-size-7);
  font-weight: var(--fw-bold);
  padding-left: 0.4rem;
  padding-bottom: 0.5rem;
`;

export const DataRegisterIconDiv = styled.div`
  width: 100%;
  display: flex;
  flex-direction: row;
  justify-content: flex-end;
`;

export const DataRegisterEntryDetail = styled.div`
  background: #f3f3f3;
  white-space: pre-wrap;
  font-family: monospace;
  font-size: var(--goa-font-size-1);
  line-height: var(--goa-space-m);
  padding: var(--goa-space-m);
  text-align: left;
`;

export const DataRegisterEditorWrapper = styled.div`
  padding: var(--goa-space-m) 0;
`;

export const DataRegisterMonacoDiv = styled.div`
  display: flex;
  border: 1px solid var(--color-gray-700);
  border-radius: 3px;
  padding: 0.15rem 0.15rem;
`;

export const DataRegisterTableWrapper = styled.div`
  max-height: 500px;
  overflow-y: auto;
`;

export const DataRegisterContainer = styled.div`
  min-height: 550px;
`;

export const SearchRow = styled.div`
  display: flex;
  align-items: flex-end;
  gap: 1rem;
`;

export const SearchInputWrapper = styled.div`
  width: 60ch;
`;
