import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabIcon,
} from '@abgov/react-components';
import { RowLoadMore, RowSkeleton } from '@core-services/app-common';
import { FunctionComponent, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { NavigateFunction, useNavigate } from 'react-router-dom';
import {
  AppDispatch,
  formBusySelector,
  selectedDataValuesSelector,
  findForms,
  formActions,
  formCriteriaSelector,
  appliedFormFiltersSelector,
  formFilterCountSelector,
  removeAppliedFilter,
  formsSelector,
  nextSelector,
  canExportSelector,
  exportForms,
  formsExportSelector,
  loadTopic,
  definitionSelector,
  topicSelector,
  AppState,
  Resource,
  directoryBusySelector,
  tagResource,
  formResultTotalsSelector,
  formSortSelector,
  isFormAdminSelector,
  canReadResponsesSelector,
  DATA_VALUE_SORT_PREFIX,
} from '../state';
import { FilterDrawerLayout } from '../components/FilterDrawerLayout';
import { ContentContainer } from '../components/ContentContainer';
import { DataValueCell } from '../components/DataValueCell';
import { ResultsTable, SelectableRow } from '../components/ResultsTable';
import { ExportModal } from '../components/ExportModal';
import { FilterFormItemsContainer } from '../components/FilterFormItemsContainer';
import { DataValueCriteriaItem } from '../components/DataValueCriteriaItem';
import { DateRangeCriteriaItem, isSearchDisabled } from '../components/DateRangeCriteriaItem';
import { AddTagModal } from '../components/AddTagModal';
import { Tags } from './Tags';
import { TagSearchFilter } from './TagSearchFilter';
import { GoabDropdownOnChangeDetail, GoabTableOnSortDetail } from '@abgov/ui-components-common';
import { ResultsSummary } from '../components/ResultsSummary';
import { AppliedFilters } from '../components/AppliedFilters';
import { SortableColumnHeader, toSortChange } from '../components/SortableColumnHeader';

// Tags are managed from within the row, so a click on one of their controls selects the tag rather
// than opening the response.
const ROW_CONTROLS = 'a, button, input, select, textarea, [role="button"], goa-filter-chip, goa-icon-button';

const isRowControl = (target: EventTarget) => target instanceof Element && !!target.closest(ROW_CONTROLS);

interface ResponseRowProps {
  dispatch: AppDispatch;
  navigate: NavigateFunction;
  hasSupportTopic: boolean;
  form: ReturnType<typeof formsSelector>[0];
  dataValues: ReturnType<typeof selectedDataValuesSelector>;
  onTag: () => void;
}

const ResponseRow: FunctionComponent<ResponseRowProps> = ({
  dispatch,
  navigate,
  hasSupportTopic,
  form,
  dataValues,
  onTag,
}) => {
  const topic = useSelector((state: AppState) => topicSelector(state, form.urn));

  useEffect(() => {
    if (hasSupportTopic && topic === undefined) {
      dispatch(loadTopic({ resourceId: form.urn, typeId: 'form-questions' }));
    }
  }, [dispatch, hasSupportTopic, form, topic]);

  const open = () => navigate(form.id);

  return (
    <SelectableRow
      tabIndex={0}
      aria-label={`Open response created ${form.created.toFormat('LLL d, yyyy')}`}
      onClick={(event) => {
        if (!isRowControl(event.target)) {
          open();
        }
      }}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !isRowControl(event.target)) {
          // Space would otherwise scroll the results.
          event.preventDefault();
          open();
        }
      }}
    >
      <td>{topic?.requiresAttention && <GoabIcon type="mail-unread" size="small" ariaLabel="mail-unread" />}</td>
      <td>{form.created.toFormat('LLL d, yyyy')}</td>
      <td>{form.status}</td>
      <td>
        <Tags urn={form.urn} onTag={onTag} />
      </td>
      {dataValues.map(({ path }) => {
        const value = form.values[path];
        return (
          <DataValueCell key={path}>
            {value !== null && typeof value === 'object' ? JSON.stringify(value) : (value as string)}
          </DataValueCell>
        );
      })}
    </SelectableRow>
  );
};

interface ResponsesProps {
  definitionId: string;
}

// Responses are keyed on the form; the submission record of a submitted response is handled on its
// details page rather than as a separate list.
export const Responses: FunctionComponent<ResponsesProps> = ({ definitionId }) => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();

  const [showTagResponse, setShowTagResponse] = useState<Pick<Resource, 'name' | 'urn'>>(null);
  const [showExport, setShowExport] = useState(false);

  const directoryBusy = useSelector(directoryBusySelector);
  const canExport = useSelector(canExportSelector);
  // Assessors are only served submitted responses, so the status filter is of no use to them.
  const isFormAdmin = useSelector(isFormAdminSelector);
  const canReadResponses = useSelector(canReadResponsesSelector);
  const busy = useSelector(formBusySelector);
  const definition = useSelector(definitionSelector);
  const forms = useSelector(formsSelector);
  const dataValues = useSelector(selectedDataValuesSelector);
  const criteria = useSelector(formCriteriaSelector);
  const appliedFilters = useSelector(appliedFormFiltersSelector);
  const sort = useSelector(formSortSelector);
  const activeFilterCount = useSelector(formFilterCountSelector);
  const { forms: next } = useSelector(nextSelector);
  const { forms: totalForms } = useSelector(formResultTotalsSelector);
  const formsExport = useSelector(formsExportSelector);

  useEffect(() => {
    if (canReadResponses && forms.length < 1) {
      dispatch(findForms({ definitionId, criteria, sort }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, definitionId, canReadResponses]);

  // The table wires up its sort headers when it mounts, so it is remounted when the data value
  // columns of the definition are loaded and the set of sortable columns changes.
  const sortableColumnsKey = dataValues.map(({ path }) => path).join('|');
  const searchDisabled = isSearchDisabled(busy.loading, criteria);
  const updateCriteria = (update: typeof criteria) => dispatch(formActions.setFormCriteria(update)); // clean-code-ignore: 2.10
  const handleFindResponses = (after?: string) => dispatch(findForms({ definitionId, criteria, sort, after })); // clean-code-ignore: 2.10
  const removeFilter = (key: string) => {
    const update = removeAppliedFilter(criteria, key);
    dispatch(formActions.setFormCriteria(update));
    dispatch(findForms({ definitionId, criteria: update, sort }));
  };
  const clearFilters = () => {
    const criteria = {};
    dispatch(formActions.setFormCriteria(criteria));
    dispatch(findForms({ definitionId, criteria, sort }));
  };
  const handleSort = (detail: GoabTableOnSortDetail) => {
    const update = toSortChange(detail, sort);
    if (update) {
      dispatch(formActions.setFormSort(update));
      dispatch(findForms({ definitionId, criteria, sort: update }));
    }
  };

  if (!canReadResponses) {
    return (
      <ContentContainer>
        <GoabCallout type="information" heading="You can't view responses" testId="responses-not-available">
          Your roles don't include viewing the responses of this form.
          {definition?.registration?.enabled && ' You can review its access requests on the Access requests tab.'}
        </GoabCallout>
      </ContentContainer>
    );
  }

  return (
    <FilterDrawerLayout
      activeFilterCount={activeFilterCount}
      toolbarActions={
        canExport && (
          <GoabButton
            type="tertiary"
            size="compact"
            testId="export-responses"
            disabled={!!criteria.tag}
            onClick={() => setShowExport(true)}
          >
            Export to file
          </GoabButton>
        )
      }
      filters={
        <form>
          <FilterFormItemsContainer>
            <DateRangeCriteriaItem
              fromValue={criteria.createDateAfter}
              toValue={criteria.createDateBefore}
              disabled={!!criteria.tag}
              onChangeFrom={(value) => updateCriteria({ ...criteria, createDateAfter: value })}
              onChangeTo={(value) => updateCriteria({ ...criteria, createDateBefore: value })}
            />
            <TagSearchFilter value={criteria.tag} onChange={(value) => updateCriteria({ ...criteria, tag: value })} />
            {isFormAdmin && (
              <GoabFormItem label="Status" mr="m">
                <GoabDropdown
                  size="compact"
                  name="form-status"
                  disabled={!!criteria.tag}
                  value={criteria.statusEquals}
                  onChange={(detail: GoabDropdownOnChangeDetail) =>
                    updateCriteria({ ...criteria, statusEquals: detail.value })
                  }
                >
                  <GoabDropdownItem value="" label="<No status filter>" />
                  <GoabDropdownItem value="submitted" label="Submitted" />
                  <GoabDropdownItem value="draft" label="Draft" />
                  <GoabDropdownItem value="archived" label="Archived" />
                </GoabDropdown>
              </GoabFormItem>
            )}
            {dataValues.map(({ name, path, type }) => (
              <DataValueCriteriaItem
                key={path}
                name={name}
                path={path}
                type={type}
                disabled={!!criteria.tag}
                value={criteria?.dataCriteria?.[path]?.toString() || ''}
                onChange={(value) =>
                  updateCriteria({
                    ...criteria,
                    dataCriteria: {
                      ...criteria?.dataCriteria,
                      [path]: value || undefined,
                    },
                  })
                }
              />
            ))}
          </FilterFormItemsContainer>
        </form>
      }
      filterActions={
        <GoabButtonGroup alignment="end">
          <GoabButton
            type="primary"
            size="compact"
            leadingIcon="search"
            testId="find-responses"
            disabled={searchDisabled}
            onClick={() => handleFindResponses()}
          >
            Find responses
          </GoabButton>
        </GoabButtonGroup>
      }
    >
      <ContentContainer>
        <AppliedFilters filters={appliedFilters} onRemove={removeFilter} onClearAll={clearFilters} />
        <ResultsSummary visible={forms.length} total={totalForms} itemLabel="responses" loading={busy.loading} />
        <ResultsTable key={sortableColumnsKey} width="100%" onSort={handleSort}>
          <thead>
            <tr>
              <th></th>
              <SortableColumnHeader name="created" sort={sort}>
                Created on
              </SortableColumnHeader>
              <SortableColumnHeader name="status" sort={sort}>
                Status
              </SortableColumnHeader>
              <th>Tags</th>
              {dataValues.map(({ name, path }) => (
                <SortableColumnHeader key={path} name={`${DATA_VALUE_SORT_PREFIX}${path}`} sort={sort}>
                  {name}
                </SortableColumnHeader>
              ))}
            </tr>
          </thead>
          <tbody>
            {forms.map((form) => (
              <ResponseRow
                key={form.urn}
                dispatch={dispatch}
                navigate={navigate}
                hasSupportTopic={definition?.supportTopic}
                form={form}
                dataValues={dataValues}
                onTag={() => setShowTagResponse({ name: '', urn: form.urn })}
              />
            ))}
            <RowSkeleton columns={4 + dataValues.length} show={busy.loading} />
            <RowLoadMore
              columns={4 + dataValues.length}
              next={next}
              loading={busy.loading}
              onLoadMore={handleFindResponses}
            />
          </tbody>
        </ResultsTable>
      </ContentContainer>
      <AddTagModal
        open={!!showTagResponse}
        resource={showTagResponse}
        tagging={directoryBusy.executing}
        onClose={() => setShowTagResponse(null)}
        onTag={async (urn, label) => {
          await dispatch(tagResource({ urn, label }));
          setShowTagResponse(null);
        }}
      />
      <ExportModal
        open={showExport}
        heading="Export responses to file"
        state={formsExport}
        onClose={() => setShowExport(false)}
        onStartExport={(format) => dispatch(exportForms({ definitionId, criteria, format }))}
      />
    </FilterDrawerLayout>
  );
};
