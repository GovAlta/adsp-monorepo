import { adspGet } from './client';

export interface DirectoryEntry {
  service: string;
  url: string;
  urn: string;
}

let entries: DirectoryEntry[] = [];

// Only ADSP platform entries on https are kept, so a bad directory entry can't point calls elsewhere.
export async function loadDirectory(directoryUrl: string): Promise<void> {
  const all = await adspGet<DirectoryEntry[]>(`${directoryUrl}/directory/v2/namespaces/platform/entries`);
  entries = all.filter((entry) => entry.urn.startsWith('urn:ads:platform:') && entry.url.startsWith('https://'));
}

export function directoryEntries(): DirectoryEntry[] {
  return entries;
}

export function findServiceUrl(service: string): string | undefined {
  return entries.find((entry) => entry.service === service)?.url;
}

export function serviceUrl(service: string): string {
  const url = findServiceUrl(service);
  if (!url) {
    throw new Error(`No directory entry for ${service}`);
  }
  return url;
}
