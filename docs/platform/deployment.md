---
layout: page
title: Platform deployment
parent: Platform development
---

# Platform deployment

TODO:This should be captured in scripts for automated setup.

This repository includes manifests for deployment in OpenShift under `/.openshift`. The micro-services
communicate over APIs and RabbitMQ, and so deployment into other hosting environments is also possible.

## Prerequisites

<!-- tags: [keycloak] -->

A few prerequisites are needed to set up an ADSP deployment:

1. [Keycloak](https://www.keycloak.org/) is used as an IAM solution. Realms provide tenants with user access management under their own administrative control.
2. [RabbitMQ](https://www.rabbitmq.com/) is used as a messaging framework and work queue in some platform services.
3. Databases for platform micro-services. Containerized databases are not included in the deployment manifests, and managed options are recommended.

## Keycloak configuration

<!-- tags: [keycloak] -->

### Master realm configuration

The tenant service creates realms for new tenants using a service account.

1. Create a confidential client with a service account.
2. Grant the service account role(s) to create and modify realms.

### Core realm configuration

Platform micro-services make requests under a non-tenant 'core' context. This is handled with a 'core' realm in Keycloak.

1. Create a 'core' realm in Keycloak.
2. Create public _client_ with _Standard Flow_ enabled for tenant administration application: `urn:ads:platform:tenant-admin-app`.
3. Create confidential _clients_ with service accounts for `urn:ads:platform:subscriber-gateway` and `urn:ads:platform:api-docs-app`.
4. Create confidential _clients_ with service accounts for backend micro-services including:
   - `urn:ads:platform:tenant-service`
   - `urn:ads:platform:event-service`
   - `urn:ads:platform:value-service`
   - `urn:ads:platform:adsp-proxy`
   - ...
5. Create service _client roles_:
   - In `urn:ads:platform:value-service`, create `value-reader` and `value-writer` roles.
   - In `urn:ads:platform:event-service`, create `event-sender` role.
   - In `urn:ads:platform:configuration-service`, create `configured-service` role.
   - In `urn:ads:platform:configuration-service`, create `configuration-reader` role.
   - In `urn:ads:platform:notification-service`, create `subscription-app` role.
   - In `urn:ads:platform:verify-service`, create `code-generator` and `code-verifier` roles.
   - In `urn:ads:platform:tenant-service`, create `platform-service` role, enable _composite roles_, and add `event-sender` and `configured-service` client roles from above.
   - In `urn:ads:platform:tenant-service`, create `application-registry-reader` role. Do not add it to a composite role.
6. Assign roles to _clients_
   - Grant the service accounts the `platform-service` role.
   - Grant the ADSP Proxy's service account the `application-registry-reader` role, so it can read the application registry, and the `configuration-reader` role, so it can read the permission catalogue. See [ADSP Proxy](../services/adsp-proxy.md).
   - Grant `urn:ads:platform:event-service` the `value-writer` role, so it can log events, and the `value-reader`
     role, so it can count events on behalf of event log API consumers.
   - Grant `urn:ads:platform:notification-service` the `code-generator` and `code-verifier` roles.
   - Grant `urn:ads:platform:subscriber-gateway` and `urn:ads:platform:form-service` the `subscription-app` role.

### Platform app clients

Each realm has a client for the Form App (`urn:ads:platform:form-app`) and a client for the Form Admin App (`urn:ads:platform:form-admin-app`). A core registration of one of these apps applies to its client in each tenant realm. The tenant service creates both clients in each new tenant realm. It uses the hosts in its `FORM_APP_HOST` and `FORM_ADMIN_APP_HOST` settings for the redirect URIs and web origins.

1. Before you deploy the tenant service, set `FORM_APP_HOST` and `FORM_ADMIN_APP_HOST` in the `tenant-management-api` ConfigMap:

   | Environment | `FORM_APP_HOST`                    | `FORM_ADMIN_APP_HOST`                    |
   | ----------- | ---------------------------------- | ---------------------------------------- |
   | dev         | `https://form.adsp-dev.gov.ab.ca`  | `https://form-admin.adsp-dev.gov.ab.ca`  |
   | uat         | `https://form.adsp-uat.alberta.ca` | `https://form-admin.adsp-uat.alberta.ca` |
   | prod        | `https://form.adsp.alberta.ca`     | `https://form-admin.adsp.alberta.ca`     |

2. For the core realm and the realms that existed before, run `tools/keycloak/backfill-form-app-clients.mjs` without `--apply`. Run it with `--help` for its arguments. The output lists each client of each realm as `present` or `would add`.
3. Read the output, then run the script again with `--apply`. The script adds only the missing clients. It does not change or delete a client that exists.

## RabbitMQ configuration

Some platform services communicate over RabbitMQ. The exchange and queue configuration required is contained in the code, but manual configuration is necessary to create the accounts. All accounts should access a common vhost in RabbitMQ.

1. Create accounts for platform services including:
   - event-service
   - notification-service
   - push-service
   - file-service

Additional services can be modified to use RabbitMQ for configuration cache invalidation.

## OpenShift configuration

References for configuration in the form of ConfigMaps and Secrets are included in the `/.openshift/configuration` directory. These resources need to be manually created within the environment with configuration values. Other deployment resources are contained in templates under the `/.openshift/managed` directory and are automatically applied by the Delivery CI workflow (`.github/workflows/delivery-ci.yml`).

Delivery CI also runs on the first day of each month and rebuilds every app, so images pick up base image security patches even when their code has not changed. The rebuilt images are deployed to 'dev', and to 'uat' after the staging approval; promote them to 'prod' with the Promote Apps workflow (`.github/workflows/promote.yml`).

1. Create projects for 'build', 'dev', 'uat', and 'prod' environments in OpenShift.
2. Set appropriate values in the ConfigMaps and Secrets and apply to environments.
3. Create a service account in 'build' with edit permission to other projects for the pipeline.
4. Process and apply managed templates, and/or set service account token in GitHub for the pipeline.
