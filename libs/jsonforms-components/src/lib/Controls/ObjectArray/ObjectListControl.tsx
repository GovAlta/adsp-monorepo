// clean-code-ignore: RULE-19 — covered by ./ObjectArray.spec.tsx, colocated. The rule only looks
// for a .test.tsx sibling; adding one would duplicate the existing suite.
import {
  GoabCallout,
  GoabContainer,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabIcon,
  GoabIconButton,
  GoabInput,
  GoabTable,
} from '@abgov/react-components-ds1';
import {
  ControlElement,
  JsonFormsCellRendererRegistryEntry,
  JsonSchema,
  Layout,
  UISchemaElement,
} from '@jsonforms/core';
import { JsonFormsDispatch, JsonFormsStateContext, useJsonForms } from '@jsonforms/react';
import { ErrorObject } from 'ajv';
import isEmpty from 'lodash/isEmpty';
import merge from 'lodash/merge';
import range from 'lodash/range';
import React, { useCallback, useEffect, useReducer, useState } from 'react'; // clean-code-ignore: RULE-19 — see the note at the top of this file.
import { useReviewChange } from '../FormStepper/context/useReviewChange';
import { BackButton } from '../FormStepper/BackButton';
import { useShowChangeButtons } from '../../Context/ContextProvider';
import { capitalizeFirstLetter, isEmptyBoolean, isEmptyNumber, Visible } from '../../util';
import {
  ADD_DATA_ACTION,
  Categories,
  DELETE_ACTION,
  initialState,
  objectListReducer,
  SET_DATA_ACTION,
  StateData,
} from './arrayData';
import { DeleteDialog, WithBasicDeleteDialogSupport } from './DeleteDialog';
import ObjectArrayToolBar from './ObjectArrayToolBar';
import {
  EmptyListProps,
  HandleChangeProps,
  NonEmptyCellProps,
  NonEmptyRowComponentProps,
  NonEmptyRowProps,
  ObjectArrayControlProps,
  OwnPropsOfNonEmptyCell,
  OwnPropsOfNonEmptyCellWithDialog,
  TableRowsProp,
} from './ObjectListControlTypes';
import { createHumanizeError, extractNames, extractScopedProperties, renderCellColumn } from './ObjectListControlUtils';
import { fileLabel, isFileProperty, useFileList } from './ListWithDetailControl';
import {
  FixTableHeaderAlignment,
  ListWithDetailWarningIconDiv,
  NonEmptyCellStyle,
  ObjectArrayTitle,
  RequiredSpan,
  ReviewItemFrame,
  ReviewRow,
  ReviewRowLabel,
  ReviewRowValue,
  TableScrollContainer,
  TextCenter,
  ToolBarHeader,
  ListWithDetailsReviewCellDiv,
} from './styled-components';
import { FlatReviewRow, PageReviewContainer, ReviewHeader, ReviewLabel } from '../Inputs/style-component';
import { DataProperty } from './ObjectListControlTypes';
import { DEFAULT_MAX_ITEMS, NO_ANSWER_MESSAGE } from '../../common/Constants';
import { GoabInputOnChangeDetail, GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import { useStepperPageOptions } from '../FormStepper/context/StepperOptionsContext';

const GenerateRows = (
  Cell: React.ComponentType<OwnPropsOfNonEmptyCellWithDialog & HandleChangeProps>,
  schema: JsonSchema,
  rowPath: string,
  enabled: boolean,
  openDeleteDialog: (rowIndex: number) => void,
  handleChange: (path: string, value: string) => void,
  cells?: JsonFormsCellRendererRegistryEntry[],
  uischema?: ControlElement,
  isInReview?: boolean,
  count?: number,
  data?: StateData,
  errors?: ErrorObject[],
) => {
  if (schema?.type === 'object') {
    const props = {
      schema,
      rowPath,
      enabled,
      cells,
      uischema,
      isInReview,
      openDeleteDialog,
      data,
      handleChange,
      errors,
    };
    return (
      <ListWithDetailsReviewCellDiv>
        <Cell {...props} count={count || 0} />
      </ListWithDetailsReviewCellDiv>
    );
  } else {
    const props = {
      schema,
      rowPath,
      cellPath: rowPath,
      enabled,
      uischema,
      isInReview,
      openDeleteDialog,
      handleChange,
      data,
    };
    return (
      <ListWithDetailsReviewCellDiv>
        <Cell key={rowPath} {...props} count={count || 0} />
      </ListWithDetailsReviewCellDiv>
    );
  }
};

// Swaps file references for file names, including in nested objects, which the review prints whole.
const withFileNames = (
  schema: JsonSchema,
  key: string,
  value: unknown,
  fileList: ReturnType<typeof useFileList>,
): unknown => {
  if (isFileProperty(schema, key)) {
    return fileLabel(value, fileList);
  }
  const propertySchema = schema.properties?.[key];
  if (propertySchema?.properties && value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([nestedKey, nestedValue]) => [
        nestedKey,
        withFileNames(propertySchema, nestedKey, nestedValue, fileList),
      ]),
    );
  }
  return value;
};

const getValidColumnProps = (scopedSchema: JsonSchema) => {
  if (scopedSchema.type === 'object' && typeof scopedSchema.properties === 'object') {
    return Object.keys(scopedSchema.properties);
  }
  // primitives
  return [''];
};

const EmptyList = ({ numColumns, noDataMessage, translations }: EmptyListProps) => (
  <div style={{ width: '100%', padding: '1rem 0' }}>
    <TextCenter>
      <b>{noDataMessage}</b>
    </TextCenter>
  </div>
);

const ctxToNonEmptyCellProps = (ctx: JsonFormsStateContext, ownProps: OwnPropsOfNonEmptyCell): NonEmptyCellProps => {
  return {
    uischema: ownProps.uischema,
    rowPath: ownProps.rowPath,
    schema: ownProps.schema,
    rootSchema: ctx.core?.schema,
    errors: ctx.core?.errors || undefined,
    enabled: ownProps.enabled,
    cells: ownProps.cells || ctx.cells,
    renderers: ownProps.renderers || ctx.renderers,
    handleChange: ownProps.handleChange,
  };
};

export const NonEmptyCellComponent = React.memo(function NonEmptyCellComponent(
  props: NonEmptyRowComponentProps & HandleChangeProps,
) {
  const {
    schema,
    enabled,
    renderers,
    cells,
    rowPath,
    uischema,
    isInReview,
    data,
    count,
    openDeleteDialog,
    handleChange,
    errors,
  } = props;

  interface SchemaElement {
    required: string[];
    properties?: Record<string, DataProperty>;
  }

  const { noAnswerMessage } = useStepperPageOptions();
  const fileList = useFileList();

  const element =
    (schema?.items as SchemaElement) ||
    (schema?.properties?.[rowPath]?.items as SchemaElement) ||
    (schema as SchemaElement);

  const required = element?.required || [];
  const properties = element?.properties;

  let tableKeys = extractNames(uischema?.options?.detail);

  if (Object.keys(tableKeys).length === 0) {
    properties &&
      Object.keys(properties).forEach((item) => {
        tableKeys[item] = item;
      });
  }

  if (properties && Object.keys(properties).length !== Object.keys(tableKeys).length) {
    const tempTableKeys: Record<string, string> = {};

    //For nested objects to display only the top level column.
    properties &&
      Object.keys(properties).forEach((item) => {
        if (Object.keys(tableKeys).includes(item)) {
          tempTableKeys[item] = tableKeys[item];
        } else {
          // If the property is not in the tableKeys (e.g. it was a nested object in the UI schema),
          // we still need a header for it to maintain alignment.
          // Use the property title from the schema, or capitalize the property name.
          tempTableKeys[item] = properties[item].title || capitalizeFirstLetter(item);
        }
      });
    tableKeys = tempTableKeys;
  }

  // Review only shows properties that have a control in the detail UI schema.
  const detailProperties = extractScopedProperties(uischema?.options?.detail);
  const reviewKeys =
    detailProperties.size > 0
      ? Object.fromEntries(Object.entries(tableKeys).filter(([key]) => detailProperties.has(key)))
      : tableKeys;

  const hasAnyErrors = Array.isArray(errors as ErrorObject[])
    ? (errors as ErrorObject[])?.filter((err) => {
        return err.instancePath.includes(rowPath);
      })?.length > 0
    : false;

  return (
    <NonEmptyCellStyle data-testid={`${rowPath}-ObjectListOuterWrapper`}>
      {!isInReview &&
        (uischema as Layout)?.elements?.map((element: UISchemaElement) => {
          return (
            <JsonFormsDispatch
              data-testid={`jsonforms-object-list-defined-elements-dispatch`}
              key={rowPath}
              schema={schema}
              uischema={element}
              path={rowPath}
              enabled={enabled}
              renderers={renderers}
              cells={cells}
            />
          );
        })}
      {properties && Object.keys(properties).length > 0 && (
        <>
          {isInReview ? (
            <div style={{ padding: '0.75rem 0' }} data-testid={`${rowPath}.objectListWrapper`}>
              {range(count || 0).map((i, key) => {
                const rowData = data && data[i];
                if (!rowData) return null;
                const hasAnyValue = Object.keys(reviewKeys).some((key) => {
                  const value = rowData[key];
                  return value !== undefined && value !== null && (value as unknown) !== '';
                });
                const hasRowErrors = (errors || []).some((e) =>
                  e.instancePath.includes(`/${props.rowPath.replace(/\./g, '/')}/${i}`),
                );
                if (!hasAnyValue && !hasRowErrors) return null;
                return (
                  <ReviewItemFrame key={i} data-testid={`${rowPath}.objectList-${key}`}>
                    {Object.entries(reviewKeys).map(([key, label]) => {
                      const value = rowData[key];
                      const isRequiredField = required?.includes(key) ?? false;
                      const fieldPath = `/${props.rowPath.replace(/\./g, '/')}/${i}/${key}`;
                      const rowPathMatch = `/${props.rowPath.replace(/\./g, '/')}/${i}`;
                      const fieldError = (errors || []).find((e) => {
                        const msg = (e as ErrorObject).message || '';
                        const requiredProperty = msg.match(/'([^']+)'/)?.[1];
                        return (
                          e.instancePath === fieldPath ||
                          (e.instancePath === rowPathMatch && msg.includes(key)) ||
                          (e.instancePath === rowPathMatch && requiredProperty === key)
                        );
                      });
                      const isEmptyValue = value === undefined || value === null || (value as unknown) === '';
                      const reviewValue = withFileNames(element as JsonSchema, key, value, fileList) as string;

                      let reviewError = '';
                      if (fieldError) {
                        const raw = (fieldError as ErrorObject).message || '';
                        reviewError = raw.includes('required')
                          ? `${capitalizeFirstLetter(label.replace(/[_-]/g, ' '))} is required`
                          : raw;
                      } else if (isRequiredField && isEmptyValue) {
                        reviewError = `${capitalizeFirstLetter(label.replace(/[_-]/g, ' '))} is required`;
                      }

                      return (
                        <ReviewRow key={key} data-testid={`#/properties/${key}-input-${i}-row`}>
                          <ReviewRowLabel>
                            {properties?.[key]?.title ||
                              (label !== key
                                ? label
                                : key
                                    .replace(/([A-Z])/g, ' $1')
                                    .replace(/[_-]/g, ' ')
                                    .replace(/^./, (c) => c.toUpperCase()))}
                            {isRequiredField && <RequiredSpan> (required)</RequiredSpan>} :
                          </ReviewRowLabel>
                          <ReviewRowValue data-testid={`#/properties/${key}-input-${i}-review`}>
                            {renderCellColumn({
                              data: isEmptyValue ? undefined : reviewValue,
                              error: reviewError,
                              isRequired: isRequiredField,
                              errors: errors !== undefined ? errors : [],
                              count: -1,
                              element: key,
                              rowPath,
                              index: i,
                              noAnswerMessage: noAnswerMessage ?? NO_ANSWER_MESSAGE,
                            })}
                          </ReviewRowValue>
                        </ReviewRow>
                      );
                    })}
                  </ReviewItemFrame>
                );
              })}
            </div>
          ) : (
            <FixTableHeaderAlignment>
              <GoabTable width="100%">
                <thead>
                  <tr key={0}>
                    {Object.entries(tableKeys).map(([value, index]) => {
                      const currentProperty = properties[value];
                      return (
                        <th key={index}>
                          <p>
                            {currentProperty?.title || index}{' '}
                            {required?.includes(value) && <RequiredSpan>(required)</RequiredSpan>}
                          </p>
                        </th>
                      );
                    })}
                    <th>
                      <p>Actions</p>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {range(count || 0).map((num, i) => {
                    const errorRow = errors?.find((error: ErrorObject) =>
                      error.instancePath.includes(`/${props.rowPath.replace(/\./g, '/')}/${i}`),
                    ) as { message: string };

                    return (
                      <tr key={`${rowPath}-${i}-${num}`}>
                        {Object.keys(properties).map((element, ix) => {
                          const dataObject = properties[element];
                          const schemaName = element;
                          const currentData = data && data[num] ? (data[num][element] as unknown as string) : '';

                          //Get out of the loop to not render extra blank columns at the end of the table
                          if (ix > 1 && Object.keys(tableKeys).length === ix) return null;

                          const error = (
                            errors?.filter(
                              (e: ErrorObject) =>
                                e.instancePath === `/${props.rowPath.replace(/\./g, '/')}/${i}/${element}` ||
                                e.instancePath === `/${props.rowPath.replace(/\./g, '/')}/${i}`,
                            ) as { message: string; instancePath: string; data: { key: string; value: string } }[]
                          ).find((y) => {
                            return y?.message?.includes(element) || y.instancePath.includes(element);
                          }) as { message: string };

                          // Create a human-friendly error message for rendering
                          let humanMessage: string | undefined = createHumanizeError(
                            error as ErrorObject,
                            schema,
                            uischema as UISchemaElement,
                          );

                          if (
                            (error as unknown as { message?: string })?.message?.includes('must NOT have fewer') &&
                            required.find((r) => r === schemaName) &&
                            (isEmptyBoolean(schema, currentData) || isEmptyNumber(schema, currentData))
                          ) {
                            humanMessage = `${capitalizeFirstLetter(schemaName)} is required`;
                          }

                          // The header row is hidden on narrow screens, so each cell carries its own label.
                          const cellLabel = `${dataObject.title || tableKeys[element] || element}${
                            required?.includes(element) ? ' (required)' : ''
                          }`;

                          return (
                            <td key={ix} data-label={cellLabel}>
                              <GoabFormItem error={humanMessage ?? ''} mb={(errorRow && !error && '2xl') || 'xs'}>
                                {dataObject.enum ? (
                                  <GoabDropdown
                                    id={schemaName}
                                    name={schemaName}
                                    value={currentData != null ? String(currentData) : ''}
                                    testId={`#/properties/${schemaName}-select-${i}`}
                                    onChange={(detail: GoabDropdownOnChangeDetail) => {
                                      const selectedValue = Array.isArray(detail.value)
                                        ? detail.value[0]
                                        : detail.value;
                                      const coerced =
                                        dataObject.type === 'number' && selectedValue !== ''
                                          ? Number(selectedValue)
                                          : selectedValue;
                                      handleChange(rowPath, { [num]: { [schemaName]: coerced } });
                                    }}
                                    width="100%"
                                    ariaLabel={cellLabel}
                                    error={!!humanMessage}
                                  >
                                    {!required?.includes(schemaName) && (
                                      <GoabDropdownItem value="" label={`-- Select ${schemaName} --`} />
                                    )}
                                    {dataObject.enum.map((opt: string | number) => (
                                      <GoabDropdownItem key={String(opt)} value={String(opt)} label={String(opt)} />
                                    ))}
                                  </GoabDropdown>
                                ) : dataObject.type === 'number' ||
                                  (dataObject.type === 'string' && !dataObject.enum) ? (
                                  <GoabInput
                                    error={humanMessage ? humanMessage.length > 0 : false}
                                    type={dataObject.type === 'number' ? 'number' : 'text'}
                                    id={schemaName}
                                    name={schemaName}
                                    value={currentData}
                                    testId={`#/properties/${schemaName}-input-${i}`}
                                    onChange={(detail: GoabInputOnChangeDetail) => {
                                      handleChange(rowPath, {
                                        [num]: {
                                          [detail.name]:
                                            dataObject.type === 'number' ? parseInt(detail.value) : detail.value,
                                        },
                                      });
                                    }}
                                    ariaLabel={cellLabel}
                                    width="100%"
                                  />
                                ) : (
                                  <GoabCallout
                                    type="important"
                                    size="medium"
                                    testId="form-support-callout"
                                    heading="Not supported"
                                  >
                                    Only string, number, and enum are supported inside arrays
                                  </GoabCallout>
                                )}
                              </GoabFormItem>
                            </td>
                          );
                        })}
                        {!isInReview && (
                          <td style={{ alignContent: 'baseLine', paddingTop: '18px' }}>
                            <div>
                              <GoabIconButton
                                icon="trash"
                                title="trash button"
                                testId="trash-icon-button"
                                aria-label={`remove-element-${num}`}
                                onClick={() => openDeleteDialog(num)}
                              ></GoabIconButton>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </GoabTable>
            </FixTableHeaderAlignment>
          )}
          {hasAnyErrors && isInReview && (
            <GoabFormItem error={`There are validation errors for '${capitalizeFirstLetter(rowPath)}'`}></GoabFormItem>
          )}
        </>
      )}
    </NonEmptyCellStyle>
  );
});

const NonEmptyCell = (ownProps: OwnPropsOfNonEmptyCellWithDialog) => {
  const data = ownProps.data || {};
  const ctx = useJsonForms();
  const emptyCellProps = ctxToNonEmptyCellProps(ctx, { ...ownProps, data });
  const isValid = isEmpty(emptyCellProps.errors);

  return (
    <NonEmptyCellComponent
      {...emptyCellProps}
      handleChange={ownProps?.handleChange}
      isInReview={ownProps?.isInReview}
      isValid={isValid}
      openDeleteDialog={ownProps?.openDeleteDialog}
      data={data}
      count={ownProps?.count}
    />
  );
};

const NonEmptyRowComponent = ({
  childPath,
  schema,
  openDeleteDialog,
  enabled,
  cells,
  uischema,
  isInReview,
  data,
  count,
  handleChange,
}: NonEmptyRowProps & WithBasicDeleteDialogSupport & HandleChangeProps) => {
  return (
    <div key={childPath}>
      {enabled ? (
        isInReview ? (
          <div>
            <div>
              {GenerateRows(
                NonEmptyCell,
                schema,
                childPath,
                enabled,
                openDeleteDialog,
                handleChange,
                cells,
                uischema,
                isInReview,
                count,
                data,
              )}
            </div>
          </div>
        ) : (
          <TableScrollContainer>
            <GoabContainer>
              <div>
                <div>
                  {GenerateRows(
                    NonEmptyCell,
                    schema,
                    childPath,
                    enabled,
                    openDeleteDialog,
                    handleChange,
                    cells,
                    uischema,
                    isInReview,
                    count,
                    data,
                  )}
                </div>
              </div>
            </GoabContainer>
          </TableScrollContainer>
        )
      ) : null}
    </div>
  );
};

export const NonEmptyList = React.memo(NonEmptyRowComponent);

const ObjectArrayList = ({
  data,
  path,
  schema,
  openDeleteDialog,
  uischema,
  config,
  enabled,
  cells,
  translations,
  count,
  isInReview,
  handleChange,
}: TableRowsProp & WithBasicDeleteDialogSupport) => {
  const isEmptyList = count === 0;

  if (isEmptyList) {
    const noDataMessage = uischema.options?.noDataMessage ?? 'No data';
    return (
      <EmptyList
        noDataMessage={noDataMessage}
        numColumns={getValidColumnProps(schema).length + 1}
        translations={translations}
      />
    );
  }

  const appliedUiSchemaOptions = merge({}, config, uischema.options);
  const childPath = path;

  return (
    <NonEmptyList
      key={0}
      childPath={childPath}
      rowIndex={0}
      schema={schema}
      openDeleteDialog={openDeleteDialog}
      showSortButtons={appliedUiSchemaOptions.showSortButtons || appliedUiSchemaOptions.showArrayTableSortButtons}
      enabled={enabled}
      handleChange={handleChange}
      cells={cells}
      path={path}
      uischema={uischema}
      translations={translations}
      isInReview={isInReview}
      count={count}
      data={data}
    />
  );
};

export const ObjectArrayControl = (props: ObjectArrayControlProps): JSX.Element => {
  const [registers, dispatch] = useReducer(objectListReducer, initialState);
  const [open, setOpen] = useState(false);
  const [rowData, setRowData] = useState<number>(0);
  const [maxItemsError, setMaxItemsError] = useState('');
  const reportChange = useReviewChange();
  const showChangeButtons = useShowChangeButtons();

  const {
    label,
    path,
    schema,
    rootSchema,
    uischema,
    errors,
    visible,
    enabled,
    cells,
    data,
    config,
    isStepperReview,
    isTableReview,
    handleChange,
    removeItems,
    ...additionalProps
  } = props;

  const parsedData = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  const hasDataRows = parsedData.length > 0;
  const latestData: StateData = hasDataRows
    ? (Object.fromEntries(parsedData.map((item, index) => [String(index), item])) as StateData)
    : (registers.categories[path]?.data ?? {});
  const latestCount = hasDataRows
    ? parsedData.length
    : (registers.categories[path]?.count ?? Object.keys(latestData).length);

  const openDeleteDialog = useCallback(
    (rowIndex: number, name: string) => {
      setOpen(true);
      setRowData(rowIndex);
    },
    [setOpen, setRowData],
  );
  const deleteCancel = useCallback(() => setOpen(false), [setOpen]);

  const deleteConfirm = () => {
    if (deleteItem && path) {
      deleteItem(path, rowData);
    }

    setOpen(false);
  };

  //  eslint-disable-next-line
  const addItem = (path: string, value: any) => {
    const maxItems = uischema.options?.detail?.maxItems ? uischema.options?.detail?.maxItems : DEFAULT_MAX_ITEMS;

    if (latestCount < maxItems) {
      return () => {
        const currentRows = hasDataRows
          ? parsedData
          : Object.keys(latestData)
              .sort((a, b) => Number(a) - Number(b))
              .map((key) => latestData[key] as Record<string, unknown>);
        const nextData = [...currentRows, value];
        const categoryData = Object.fromEntries(nextData.map((item, index) => [String(index), item])) as StateData;

        props.handleChange(path, nextData);
        dispatch({
          type: SET_DATA_ACTION,
          payload: {
            ...registers.categories,
            [path]: { count: nextData.length, data: categoryData },
          },
        });
      };
    } else {
      setMaxItemsError(`Maximum ${maxItems} items allowed.`);
      setTimeout(() => {
        setMaxItemsError('');
      }, 3000);
    }
  };

  // eslint-disable-next-line
  const deleteItem = (path: string, value: any) => {
    const categories = registers.categories;
    const currentCategory = categories[path];
    const newCategoryData = {} as StateData;
    if (currentCategory?.data) {
      delete currentCategory.data[value];
      Object.keys(currentCategory.data).forEach((key, index) => {
        newCategoryData[index] = currentCategory.data[key];
      });
      currentCategory.data = newCategoryData;
    }

    if (currentCategory?.count && currentCategory?.count > 0) currentCategory.count--;
    let handleChangeData: unknown[] | null = Object.keys(newCategoryData).map((key) => {
      return newCategoryData[key];
    });

    if (handleChangeData.length === 0) {
      handleChangeData = null;
    }
    setMaxItemsError('');
    props.handleChange(path, handleChangeData);
    dispatch({ type: DELETE_ACTION, payload: { name: path, category: currentCategory } });
  };

  //eslint-disable-next-line
  const handleChangeWithData = (path: string, value: Record<string, any>) => {
    if (path) {
      const categories = registers.categories;
      const currentCategory = categories[path]?.data || {};
      const newData: StateData = {};
      const allKeys = Object.keys(value).concat(Object.keys(currentCategory || []));
      const allKeysUnique = allKeys.filter((a, b) => allKeys.indexOf(a) === b);

      Object.keys(allKeysUnique).forEach((num) => {
        if (!newData[num]) {
          newData[num] = {};
        }
        currentCategory[num] &&
          Object.keys(currentCategory[num]).forEach((path) => {
            newData[num][path] = currentCategory[num][path];
          });
        value[num] &&
          Object.keys(value[num]).forEach((path) => {
            newData[num][path] =
              value[num][path] !== undefined ? value[num][path] : currentCategory[num] && currentCategory[num][path];
          });
      });

      const handleChangeData = Object.keys(newData).map((key) => {
        return newData[key];
      });

      props.handleChange(path, JSON.parse(JSON.stringify(handleChangeData)));
      dispatch({ type: ADD_DATA_ACTION, payload: { name: path, category: newData } });
    }
  };

  useEffect(() => {
    const updatedData = Object.fromEntries((parsedData || []).map((item, index) => [index, item]));
    const count = Object.keys(updatedData).length;
    const currentCategory = registers.categories[path];

    if (Array.isArray(data) && data.length === 0 && (currentCategory?.count ?? 0) > 0) {
      return;
    }

    const hasSameCount = currentCategory?.count === count;
    const hasSameData = JSON.stringify(currentCategory?.data || {}) === JSON.stringify(updatedData);

    if (hasSameCount && hasSameData) {
      return;
    }

    const dispatchData = {
      ...registers.categories,
      [path]: { count: count, data: updatedData },
    } as Categories;

    dispatch({
      type: SET_DATA_ACTION,
      payload: dispatchData,
    });
  }, [parsedData, path]);
  const controlElement = uischema as ControlElement;

  const listTitle = label || uischema.options?.title;
  const isInReview = isStepperReview === true;
  const isListWithDetail = (controlElement.type as string) === 'ListWithDetail';

  if (isInReview) {
    const reviewContent = (
      <>
        {listTitle ? (
          isListWithDetail && additionalProps.required && (data === null || data === undefined) ? (
            <b>
              <ListWithDetailWarningIconDiv>
                <GoabIcon type="warning" title="warning" size="small" theme="filled" ml="2xs" mt="2xs" />
                {listTitle} is required.
              </ListWithDetailWarningIconDiv>
            </b>
          ) : (
            <ReviewHeader
              style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center' }}
            >
              <ReviewLabel>
                {listTitle}
                {additionalProps.required && <span> (required)</span>}
                {maxItemsError && <span style={{ color: 'red', marginLeft: '1rem' }}>{maxItemsError}</span>}
              </ReviewLabel>
              {showChangeButtons &&
                uischema.options?.stepId !== undefined &&
                !uischema.options?.componentProps?.readOnly && (
                  <BackButton
                    text="Change"
                    link={() => reportChange(uischema.options?.stepId as number, uischema.scope)}
                    showBackIcon={false}
                  />
                )}
            </ReviewHeader>
          )
        ) : null}
        <ObjectArrayList
          path={path}
          schema={schema}
          uischema={uischema}
          enabled={enabled}
          openDeleteDialog={openDeleteDialog}
          translations={{}}
          count={latestCount}
          data={latestData}
          cells={cells}
          config={config}
          isInReview={isInReview}
          handleChange={handleChangeWithData}
          {...additionalProps}
        />
      </>
    );

    // A table row is only valid inside the stepper summary's table; a flat review has no table around it.
    return isTableReview ? (
      <tr>
        <PageReviewContainer colSpan={3}>{reviewContent}</PageReviewContainer>
      </tr>
    ) : (
      <FlatReviewRow data-testid="object-array-flat-review">{reviewContent}</FlatReviewRow>
    );
  }

  const content = (
    <Visible $visible={visible} data-testid="jsonforms-object-list-wrapper">
      <ToolBarHeader>
        {listTitle && (
          <ObjectArrayTitle>
            {listTitle}
            {additionalProps.required && <RequiredSpan>(required)</RequiredSpan>}
            {maxItemsError && <span style={{ color: 'red', marginLeft: '1rem' }}>{maxItemsError}</span>}
          </ObjectArrayTitle>
        )}
        <ObjectArrayToolBar
          errors={errors}
          label={label}
          addItem={addItem}
          numColumns={0}
          path={path}
          uischema={controlElement}
          schema={schema}
          rootSchema={rootSchema}
          enabled={enabled}
        />
      </ToolBarHeader>
      <div>
        <ObjectArrayList
          path={path}
          schema={schema}
          uischema={uischema}
          enabled={enabled}
          openDeleteDialog={openDeleteDialog}
          translations={{}}
          count={latestCount}
          data={latestData}
          cells={cells}
          config={config}
          isInReview={isInReview}
          handleChange={handleChangeWithData}
          {...additionalProps}
        />
        <DeleteDialog
          open={open}
          onCancel={deleteCancel}
          onConfirm={deleteConfirm}
          title={'Remove item'}
          message={'Are you sure you wish to remove the selected item'}
        />
      </div>
    </Visible>
  );

  return content;
};
