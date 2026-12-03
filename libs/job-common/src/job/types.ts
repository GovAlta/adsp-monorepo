import { AdspId } from '@abgov/adsp-service-sdk';
import { Readable } from 'stream';

// 'running' lets a poller tell work that has not started from work in flight.
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface JobState<T> {
  tenantId: AdspId;
  id: string;
  createdBy: { id: string; name: string };
  status: JobStatus;
  result?: T;
  error?: string;
}

export interface FileService {
  typeExists(tenantId: AdspId, fileType: string): Promise<boolean>;
  upload(
    tenantId: AdspId,
    fileType: string,
    recordId: string,
    filename: string,
    content: Readable
  ): Promise<FileResult>;
}

export interface FileResult {
  urn: string;
  id: string;
  filename: string;
}
