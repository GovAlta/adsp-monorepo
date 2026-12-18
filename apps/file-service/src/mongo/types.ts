import { FileRecord, FileSpace } from '../file';

export interface FileSpaceDoc extends Omit<FileSpace, 'id'> {
  _id: string;
}

export interface FileDoc extends Omit<FileRecord, 'id' | 'tenantId'> {
  _id: string;
  spaceId: string;
  typeId: string;
}
