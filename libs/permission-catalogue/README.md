# permission-catalogue

Types, JSON Schema and validation rules for the ADSP Permission Catalogue (CS-6028). The catalogue is the core configuration document `platform:permission-catalogue`. tenant-management-api validates and saves it, and the TMW Permission Catalogue tab edits it. Both use the rules in this library.

Test data for other projects is exported from `@core-services/permission-catalogue/testing`.

Run tests with `npx nx test permission-catalogue`.
