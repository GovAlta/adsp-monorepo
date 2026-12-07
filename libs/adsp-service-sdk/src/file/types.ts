export interface Rule {
  active: true;
}

export interface Retention extends Rule {
  deleteInDays: number;
}

export interface FileTypeRules {
  retention?: Retention;
}
export interface FileType {
  id: string;
  name: string;
  anonymousRead: boolean;
  readRoles: string[];
  updateRoles: string[];
  allowedFileTypes?: string[];
  /** Maximum upload size in bytes for files of the type, up to 1 GB. */
  maxFileSize?: number | null;
  rules?: FileTypeRules;
  securityClassification?: string;
}
