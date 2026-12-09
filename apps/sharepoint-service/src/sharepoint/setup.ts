import { AdspId } from '@abgov/adsp-service-sdk';
import { resolveDestination } from './destinations';
import { ConnectionNotFoundError, SharePointError } from './errors';
import { ColumnKind, FoundList, GraphClient, GraphTokenProvider, ListColumn } from './graph';
import { LibraryDriveResolver } from './libraryDrives';
import { ITEM_KEY_COLUMN } from './mapper';
import {
  ColumnType,
  FieldMapping,
  SharePointConfiguration,
  SharePointConnection,
  SharePointDestination,
} from './types';
import { withToken } from './withToken';

export type ColumnPurpose = 'key' | 'parent' | 'folder' | 'mapped';
export type ColumnStatus = 'ok' | 'missing' | 'notIndexed' | 'wrongType';
// found: a list has the detail list's name but its ID isn't saved on the destination yet.
// inUse: the name is of a list the destination already uses, so their rows would replace each other.
export type ListStatus = 'ok' | 'found' | 'notCreated' | 'notFound' | 'notAList' | 'inUse';

export interface ColumnReport {
  name: string;
  displayName: string;
  purpose: ColumnPurpose;
  expectedType?: ColumnType;
  status: ColumnStatus;
  actualType?: ColumnKind;
  matchingName?: string;
}

export interface ListReport {
  kind: 'main' | 'detail';
  listId?: string;
  listName?: string;
  dataPath?: string;
  status: ListStatus;
  columns: ColumnReport[];
}

export interface DocumentLibraryReport {
  libraryId?: string;
  libraryName?: string;
  // found: a library has the name but its ID isn't saved on the destination yet.
  status: 'ok' | 'found' | 'notCreated' | 'notFound' | 'notADocumentLibrary';
}

export interface VerifyResult {
  ready: boolean;
  lists: ListReport[];
  documentLibrary?: DocumentLibraryReport;
}

const LIBRARY_STATUS: Record<string, DocumentLibraryReport['status']> = {
  'document-library-not-found': 'notFound',
  'not-a-document-library': 'notADocumentLibrary',
};

export type ListKind = 'list' | 'documentLibrary';

export type LookupResult = { status: 'found'; listId: string } | { status: 'notFound' | 'wrongKind' };

// Graph names every library template ...Library, such as webPageLibrary for Site Pages; none of them is a list.
const isKind = ({ template = '' }: FoundList, kind: ListKind) =>
  kind === 'documentLibrary' ? template === 'documentLibrary' : !template.endsWith('Library');

export interface NamedList {
  index: number;
  dataPath: string;
  listName: string;
  listId: string;
}

export interface NamedLibrary {
  libraryName: string;
  libraryId: string;
}

export interface SetupResult {
  createdLists: NamedList[];
  // Existing lists with a detail list's name, used instead of creating them.
  foundLists: NamedList[];
  createdLibrary?: NamedLibrary;
  // An existing library with the destination's library name, used instead of creating one.
  foundLibrary?: NamedLibrary;
  createdColumns: { listId: string; name: string }[];
  indexedColumns: { listId: string; name: string }[];
  failures: { listId?: string; name?: string; errorCode: string }[];
  permissionDenied: boolean;
  report: VerifyResult;
}

class PermissionDeniedError extends Error {}

interface ExpectedColumn {
  name: string;
  displayName: string;
  purpose: ColumnPurpose;
  type?: ColumnType;
  indexed: boolean;
  choices?: string[];
}

interface PlannedList {
  kind: 'main' | 'detail';
  index?: number;
  listId?: string;
  listName?: string;
  dataPath?: string;
  columns: ExpectedColumn[];
}

type PlannedLibrary = Pick<DocumentLibraryReport, 'libraryId' | 'libraryName'>;

const VALID_COLUMN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const COMPATIBLE: Record<ColumnType, ColumnKind[]> = {
  text: ['text', 'multilineText', 'choice'],
  multilineText: ['multilineText', 'text'],
  number: ['number'],
  dateTime: ['dateTime'],
  boolean: ['boolean'],
  multiChoice: ['multiChoice'],
  // Graph lists Hyperlink columns without any type information.
  hyperlink: ['hyperlink', 'unknown'],
};

function expectedColumns(mappings: FieldMapping[], fixed: ExpectedColumn[]): ExpectedColumn[] {
  const columns = [...fixed];
  for (const { target, displayName, columnType, choices } of mappings) {
    if (columns.some(({ name }) => name === target)) {
      continue;
    }
    columns.push({
      name: target,
      displayName: displayName ?? target,
      purpose: 'mapped',
      type: columnType,
      indexed: false,
      ...(columnType === 'multiChoice' && choices ? { choices } : {}),
    });
  }
  return columns;
}

function planLists(destination: SharePointDestination, detailListIds: Map<number, string>): PlannedList[] {
  const keyColumn = (name: string, purpose: ColumnPurpose): ExpectedColumn => ({
    name,
    displayName: name,
    purpose,
    type: 'text',
    indexed: true,
  });
  const mainFixed: ExpectedColumn[] = [
    ...(destination.idempotencyFields?.length ? [keyColumn(ITEM_KEY_COLUMN, 'key')] : []),
    ...(destination.folderLinkField
      ? [
          {
            name: destination.folderLinkField,
            displayName: destination.folderLinkField,
            purpose: 'folder' as const,
            type: 'hyperlink' as const,
            indexed: false,
          },
        ]
      : []),
  ];
  return [
    {
      kind: 'main',
      listId: destination.listId,
      columns: expectedColumns(
        destination.fieldMappings.filter(({ target }) => target !== ITEM_KEY_COLUMN),
        mainFixed,
      ),
    },
    ...(destination.detailLists ?? []).map((list, index) => ({
      kind: 'detail' as const,
      index,
      listId: list.listId ?? detailListIds.get(index),
      listName: list.listName,
      dataPath: list.dataPath,
      columns: expectedColumns(
        list.fieldMappings.filter(({ target }) => target !== list.parentRefField),
        [keyColumn(list.parentRefField, 'parent')],
      ),
    })),
  ];
}

const nameOf = ({ listName, dataPath }: PlannedList) => listName ?? dataPath;

type NamedListLookup = { status: 'found'; listId: string } | { status: 'notCreated' | 'notAList' | 'inUse' };

function planLibrary(destination: SharePointDestination, createdLibraryId?: string): PlannedLibrary | undefined {
  const libraryId = destination.documentFilesLibraryId ?? createdLibraryId;
  const libraryName = destination.documentFilesLibraryName;
  if (!libraryId && !libraryName) {
    return undefined;
  }
  return { ...(libraryId ? { libraryId } : {}), ...(libraryName ? { libraryName } : {}) };
}

function checkColumn(expected: ExpectedColumn, existing: ListColumn[]): ColumnReport {
  const { name, displayName, purpose, type } = expected;
  const report: ColumnReport = { name, displayName, purpose, ...(type ? { expectedType: type } : {}), status: 'ok' };
  const column = existing.find((candidate) => candidate.name === name);
  if (!column) {
    const matching = existing.find((candidate) => candidate.displayName.toLowerCase() === name.toLowerCase());
    return { ...report, status: 'missing', ...(matching ? { matchingName: matching.name } : {}) };
  }
  if (type && !COMPATIBLE[type].includes(column.type)) {
    return { ...report, status: 'wrongType', actualType: column.type };
  }
  if (expected.indexed && !column.indexed) {
    return { ...report, status: 'notIndexed' };
  }
  return report;
}

export class SharePointSetup {
  constructor(
    private tokens: GraphTokenProvider,
    private graph: GraphClient,
    private drives: LibraryDriveResolver,
  ) {}

  private call<T>(tenantId: AdspId, connection: SharePointConnection, call: (token: string) => Promise<T>) {
    return withToken(this.tokens, tenantId, connection, call);
  }

  private async columnsOf(
    tenantId: AdspId,
    connection: SharePointConnection,
    listId: string,
  ): Promise<ListColumn[] | null> {
    try {
      return await this.call(tenantId, connection, (token) =>
        this.graph.getListColumns(token, connection.siteId, listId),
      );
    } catch (err) {
      if (err instanceof SharePointError && err.errorCode === 'graph:itemNotFound') {
        return null;
      }
      throw err;
    }
  }

  private findByName(tenantId: AdspId, connection: SharePointConnection, name: string): Promise<FoundList | null> {
    return this.call(tenantId, connection, (token) => this.graph.findListByName(token, connection.siteId, name));
  }

  // A list another list of the destination uses is refused, since re-pushes would replace each other's rows.
  private async findNamedList(
    tenantId: AdspId,
    connection: SharePointConnection,
    name: string,
    inUse: Set<string>,
  ): Promise<NamedListLookup> {
    const found = await this.findByName(tenantId, connection, name);
    if (!found) {
      return { status: 'notCreated' };
    }
    if (!isKind(found, 'list')) {
      return { status: 'notAList' };
    }
    return inUse.has(found.id) ? { status: 'inUse' } : { status: 'found', listId: found.id };
  }

  private async checkLibrary(
    tenantId: AdspId,
    connection: SharePointConnection,
    library: PlannedLibrary,
  ): Promise<DocumentLibraryReport> {
    if (!library.libraryId) {
      const found = await this.findByName(tenantId, connection, library.libraryName);
      if (!found) {
        return { ...library, status: 'notCreated' };
      }
      return isKind(found, 'documentLibrary')
        ? { ...library, libraryId: found.id, status: 'found' }
        : { ...library, status: 'notADocumentLibrary' };
    }
    try {
      await this.drives.driveFor(tenantId, connection, library.libraryId, { fresh: true });
      return { ...library, status: 'ok' };
    } catch (err) {
      const status = err instanceof SharePointError ? LIBRARY_STATUS[err.errorCode] : undefined;
      if (!status) {
        throw err;
      }
      return { ...library, status };
    }
  }

  private async check(
    tenantId: AdspId,
    connection: SharePointConnection,
    planned: PlannedList[],
    library?: PlannedLibrary,
  ): Promise<{ report: VerifyResult; existing: Map<string, ListColumn[]> }> {
    const existing = new Map<string, ListColumn[]>();
    const lists: ListReport[] = [];
    const inUse = new Set(planned.map(({ listId }) => listId).filter(Boolean));
    for (const list of planned) {
      const { kind, listName, dataPath, columns } = list;
      const lookup = list.listId ? null : await this.findNamedList(tenantId, connection, nameOf(list), inUse);
      const listId = lookup?.status === 'found' ? lookup.listId : list.listId;
      if (listId) {
        inUse.add(listId);
      }
      const identity = {
        kind,
        ...(listId ? { listId } : {}),
        ...(listName ? { listName } : {}),
        ...(dataPath ? { dataPath } : {}),
      };
      const listColumns = listId ? await this.columnsOf(tenantId, connection, listId) : null;
      if (!listColumns) {
        lists.push({
          ...identity,
          status: listId ? 'notFound' : lookup.status,
          columns: columns.map((column) => checkColumn(column, [])),
        });
        continue;
      }
      existing.set(listId, listColumns);
      lists.push({
        ...identity,
        status: lookup ? 'found' : 'ok',
        columns: columns.map((column) => checkColumn(column, listColumns)),
      });
    }
    const listsReady = lists.every(({ status, columns }) => status === 'ok' && columns.every((c) => c.status === 'ok'));
    const documentLibrary = library ? await this.checkLibrary(tenantId, connection, library) : undefined;
    const ready = listsReady && (!documentLibrary || documentLibrary.status === 'ok');
    return { report: { ready, lists, ...(documentLibrary ? { documentLibrary } : {}) }, existing };
  }

  async verify(
    tenantId: AdspId,
    configuration: SharePointConfiguration | undefined,
    destinationId: string,
  ): Promise<VerifyResult> {
    const { destination, connection } = resolveDestination(configuration, destinationId);
    return (await this.check(tenantId, connection, planLists(destination, new Map()), planLibrary(destination))).report;
  }

  async lookUp(
    tenantId: AdspId,
    configuration: SharePointConfiguration | undefined,
    connectionId: string,
    name: string,
    kind: ListKind,
  ): Promise<LookupResult> {
    const connection = configuration?.connections?.[connectionId];
    if (!connection) {
      throw new ConnectionNotFoundError(connectionId);
    }
    const found = await this.findByName(tenantId, connection, name);
    if (!found) {
      return { status: 'notFound' };
    }
    return isKind(found, kind) ? { status: 'found', listId: found.id } : { status: 'wrongKind' };
  }

  async setUp(
    tenantId: AdspId,
    configuration: SharePointConfiguration | undefined,
    destinationId: string,
  ): Promise<SetupResult> {
    const { destination, connection } = resolveDestination(configuration, destinationId);
    const { siteId } = connection;
    const result: Omit<SetupResult, 'report'> = {
      createdLists: [],
      foundLists: [],
      createdColumns: [],
      indexedColumns: [],
      failures: [],
      permissionDenied: false,
    };
    const detailListIds = new Map<number, string>();

    // Any refusal means the app's grant can't change lists or columns, so nothing else would succeed.
    const change = async (call: (token: string) => Promise<unknown>) => {
      try {
        await this.call(tenantId, connection, call);
        return null;
      } catch (err) {
        if (err instanceof SharePointError && err.errorCode === 'graph:accessDenied') {
          throw new PermissionDeniedError();
        }
        if (err instanceof SharePointError) {
          return err.errorCode;
        }
        throw err;
      }
    };

    try {
      const initial = planLists(destination, new Map());
      const inUse = new Set(initial.map(({ listId }) => listId).filter(Boolean));
      for (const list of initial.filter(({ kind, listId }) => kind === 'detail' && !listId)) {
        const { index, dataPath } = list;
        const name = nameOf(list);
        const lookup = await this.findNamedList(tenantId, connection, name, inUse);
        if (lookup.status === 'found') {
          inUse.add(lookup.listId);
          detailListIds.set(index, lookup.listId);
          result.foundLists.push({ index, dataPath, listName: name, listId: lookup.listId });
          continue;
        }
        if (lookup.status !== 'notCreated') {
          result.failures.push({ name, errorCode: lookup.status === 'notAList' ? 'not-a-list' : 'list-in-use' });
          continue;
        }

        let listId: string | undefined;
        await change(async (token) => {
          listId = await this.graph.createList(token, siteId, name);
        });
        if (!listId) {
          result.failures.push({ name, errorCode: 'list-not-created' });
          continue;
        }
        const title = (await this.columnsOf(tenantId, connection, listId))?.find(({ name }) => name === 'Title');
        if (title?.required) {
          const failed = await change((token) =>
            this.graph.updateColumn(token, siteId, listId, title.id, { required: false }),
          );
          if (failed) {
            result.failures.push({ listId, name: 'Title', errorCode: failed });
          }
        }
        detailListIds.set(index, listId);
        inUse.add(listId);
        result.createdLists.push({ index, dataPath, listName: name, listId });
      }

      const library = planLibrary(destination);
      if (library?.libraryName && !library.libraryId) {
        const name = library.libraryName;
        const { status, libraryId: foundId } = await this.checkLibrary(tenantId, connection, library);
        if (status === 'found') {
          result.foundLibrary = { libraryName: name, libraryId: foundId };
        } else if (status === 'notADocumentLibrary') {
          // An ordinary list with the name is never turned into the destination's library.
          result.failures.push({ name, errorCode: 'not-a-document-library' });
        } else {
          let libraryId: string | undefined;
          await change(async (token) => {
            libraryId = await this.graph.createList(token, siteId, name, 'documentLibrary');
          });
          if (libraryId) {
            result.createdLibrary = { libraryName: name, libraryId };
          } else {
            result.failures.push({ name, errorCode: 'library-not-created' });
          }
        }
      }

      const planned = planLists(destination, detailListIds);
      const { report, existing } = await this.check(tenantId, connection, planned);
      const work = planned.flatMap((list, position) =>
        list.listId && report.lists[position].status === 'ok'
          ? report.lists[position].columns.map((column, i) => ({
              listId: list.listId,
              column,
              expected: list.columns[i],
            }))
          : [],
      );

      for (const { listId, column, expected } of work.filter(({ column }) => column.status === 'missing')) {
        if (!VALID_COLUMN_NAME.test(expected.name)) {
          result.failures.push({ listId, name: expected.name, errorCode: 'invalid-column-name' });
          continue;
        }
        const failed = await change((token) =>
          this.graph.createColumn(token, siteId, listId, {
            name: expected.name,
            displayName: expected.displayName,
            type: expected.type ?? 'text',
            indexed: expected.indexed,
            ...(expected.choices ? { choices: expected.choices } : {}),
          }),
        );
        if (failed && failed !== 'graph:nameAlreadyExists') {
          result.failures.push({ listId, name: column.name, errorCode: failed });
        } else {
          result.createdColumns.push({ listId, name: column.name });
        }
      }

      for (const { listId, column } of work.filter(({ column }) => column.status === 'notIndexed')) {
        const columnId = existing.get(listId).find(({ name }) => name === column.name).id;
        const failed = await change((token) =>
          this.graph.updateColumn(token, siteId, listId, columnId, { indexed: true }),
        );
        if (failed) {
          result.failures.push({ listId, name: column.name, errorCode: failed });
        } else {
          result.indexedColumns.push({ listId, name: column.name });
        }
      }
    } catch (err) {
      if (!(err instanceof PermissionDeniedError)) {
        throw err;
      }
      result.permissionDenied = true;
    }

    const { report } = await this.check(
      tenantId,
      connection,
      planLists(destination, detailListIds),
      planLibrary(destination, (result.createdLibrary ?? result.foundLibrary)?.libraryId),
    );
    return { ...result, report };
  }
}
