export interface TenantApi {
  host: string;
}

export interface KeycloakApi {
  realm: string;
  url: string;
  clientId: string;
}

export interface FileApi {
  host: string;
  endpoints: {
    fileAdmin: string;
  };
}

export interface ServiceUrls {
  subscriberWebApp: string;
  eventServiceApiUrl: string;
  notificationServiceUrl: string;
  taskWebApp: string;
  projectPlannerWebApp?: string;
  keycloakUrl: string;
  tenantManagementApi: string;
  tenantManagementWebApp?: string;
  accessManagementApi: string;
  uiComponentUrl: string;
  fileApi?: string;
  serviceStatusApiUrl?: string;
  serviceStatusAppUrl?: string;
  valueServiceApiUrl?: string;
  docServiceApiUrl?: string;
  configurationServiceApiUrl?: string;
  commentServiceApiUrl?: string;
  chatServiceApiUrl: string;
  pushServiceApiUrl: string;
  directoryServiceApiUrl?: string;
  pdfServiceApiUrl?: string;
  calendarServiceApiUrl?: string;
  scriptServiceApiUrl?: string;
  taskServiceApiUrl?: string;
  feedbackServiceUrl: string;
  formServiceApiUrl: string;
  exportServiceUrl: string;
  formAppApiUrl: string;
  agentServiceApiUrl: string;
  auditServiceApiUrl?: string;
  tokenHandlerApiUrl?: string;
  clientSecretRotationApiUrl?: string;
  permissionCatalogueApiUrl?: string;
  applicationRegistrationApiUrl?: string;
  sharepointServiceApiUrl?: string;
}

export interface FeatureFlags {
  Access: boolean;
  AccessServiceAI: boolean;
  Calendar: boolean;
  Comment: boolean;
  Configuration: boolean;
  Form: boolean;
  FormAI: boolean;
  Directory: boolean;
  Event: boolean;
  File: boolean;
  Notification: boolean;
  NotificationEmailAI: boolean;
  NotificationTypeListView: boolean;
  PDF: boolean;
  Script: boolean;
  SharePoint: boolean;
  Status: boolean;
  Task: boolean;
  Feedback: boolean;
}

export interface FeedbackConfiguration {
  tenant: string;
  designSystemsVersion?: string;
  script: {
    src: URL;
    integrity: string;
  };
}

export interface ConfigState {
  directory?: Record<string, string>;
  /** Where users send support requests; set by `supportEmail` in the app's config.json ConfigMap. */
  supportEmail?: string;
  keycloakApi?: KeycloakApi;
  tenantApi?: TenantApi;
  serviceUrls?: ServiceUrls;
  fileApi?: FileApi;
  featureFlags?: FeatureFlags;
  feedback?: FeedbackConfiguration;
}

export const CONFIG_INIT: ConfigState = {};

export const DEFAULT_SUPPORT_EMAIL = 'adsp@gov.ab.ca';
