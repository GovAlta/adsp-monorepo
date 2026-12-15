// The ADSP proxy removes this header from every request. It sets it, with the value below, only on a request from a
// registered application that it authorized (CS-6022). A service can trust it only when the proxy is in front of it.
export const AUTHORIZATION_MODE_HEADER = 'x-adsp-authorization-mode';
export const REGISTERED_AUTHORIZATION_MODE = 'registered';
