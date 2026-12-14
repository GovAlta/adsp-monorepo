const {
  BlobServiceClient,
  ContainerClient,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
} = require('@azure/storage-blob');

const CONTAINER = process.env.THANOS_CONTAINER || 'thanos-metrics';
const MAX_POLICIES = 5;
const POLICY_PERMISSIONS = 'rwdl';

function usage() {
  console.error(`Usage (inside the file-service pod, which has the storage account key):
  oc exec -i deploy/file-service -- node - check < tools/observability/thanos-blob.cjs
  oc exec -i deploy/file-service -- node - create <policy-id> [days] < tools/observability/thanos-blob.cjs
  oc exec -i deploy/file-service -- node - revoke <policy-id> < tools/observability/thanos-blob.cjs`);
  process.exit(2);
}

function accountClient() {
  const { BLOB_ACCOUNT_URL, BLOB_ACCOUNT_NAME, BLOB_ACCOUNT_KEY } = process.env;
  if (!BLOB_ACCOUNT_URL || !BLOB_ACCOUNT_NAME || !BLOB_ACCOUNT_KEY) {
    throw new Error(
      'BLOB_ACCOUNT_URL, BLOB_ACCOUNT_NAME and BLOB_ACCOUNT_KEY must be set; run this in the file-service pod.',
    );
  }
  const credential = new StorageSharedKeyCredential(BLOB_ACCOUNT_NAME, BLOB_ACCOUNT_KEY);
  const service = new BlobServiceClient(BLOB_ACCOUNT_URL, credential);
  return { service, credential, container: service.getContainerClient(CONTAINER) };
}

async function versioningEnabled(container) {
  const blob = container.getBlockBlobClient(`_probe/versioning-${Date.now()}`);
  const { versionId } = await blob.upload('probe', 5);
  await blob.delete();
  if (versionId) {
    await blob
      .withVersion(versionId)
      .delete()
      .catch(() => undefined);
  }
  return Boolean(versionId);
}

async function check() {
  const { service, container } = accountClient();
  const properties = await service.getProperties();
  const exists = await container.exists();
  const result = {
    account: service.accountName,
    container: CONTAINER,
    containerExists: exists,
    blobSoftDelete: properties.deleteRetentionPolicy,
    containerSoftDelete: properties.containerDeleteRetentionPolicy,
  };
  if (exists) {
    const { signedIdentifiers, blobPublicAccess } = await container.getAccessPolicy();
    result.publicAccess = blobPublicAccess || 'none';
    result.policies = signedIdentifiers.map(({ id, accessPolicy }) => ({
      id,
      permissions: accessPolicy?.permissions,
      expiresOn: accessPolicy?.expiresOn,
    }));
    result.versioning = await versioningEnabled(container);
  }
  console.log(JSON.stringify(result, null, 2));
}

async function verifySas(serviceUrl, sas) {
  const container = new ContainerClient(`${serviceUrl}/${CONTAINER}?${sas}`);
  const blob = container.getBlockBlobClient(`_probe/sas-${Date.now()}`);
  await blob.upload('probe', 5);
  await blob.download();
  let listed = false;
  for await (const item of container.listBlobsFlat({ prefix: '_probe/' })) {
    listed = listed || item.name === blob.name;
  }
  await blob.delete();
  if (!listed) {
    throw new Error('The SAS could not list the probe blob.');
  }
  const other = new ContainerClient(`${serviceUrl}/${CONTAINER}-scope-check?${sas}`);
  const status = await other
    .listBlobsFlat()
    .next()
    .then(
      () => 200,
      (err) => err.statusCode,
    );
  if (status !== 403) {
    throw new Error(`The SAS was not refused for a container other than ${CONTAINER} (status ${status}).`);
  }
}

async function create(id, days) {
  if (!id) {
    usage();
  }
  const { service, credential, container } = accountClient();
  if (!(await container.exists())) {
    await container.create();
    console.error(`Created private container ${CONTAINER}.`);
  }

  const { signedIdentifiers } = await container.getAccessPolicy();
  const others = signedIdentifiers.filter((identifier) => identifier.id !== id);
  if (others.length >= MAX_POLICIES) {
    throw new Error(`${CONTAINER} already has ${MAX_POLICIES} stored access policies; revoke one first.`);
  }
  const expiresOn = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  await container.setAccessPolicy(undefined, [
    ...others,
    { id, accessPolicy: { permissions: POLICY_PERMISSIONS, expiresOn } },
  ]);
  console.error(
    `Stored access policy ${id} on ${CONTAINER}: ${POLICY_PERMISSIONS}, expires ${expiresOn.toISOString()}.`,
  );

  const sas = generateBlobSASQueryParameters({ containerName: CONTAINER, identifier: id }, credential).toString();
  const serviceUrl = service.url.replace(/\/$/, '');
  let lastError;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await verifySas(serviceUrl, sas);
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  if (lastError) {
    throw lastError;
  }
  console.error(`Verified: the SAS reads, writes, lists and deletes in ${CONTAINER} only.`);
  process.stdout.write(`BlobEndpoint=${serviceUrl}/;SharedAccessSignature=${sas}`);
}

async function revoke(id) {
  if (!id) {
    usage();
  }
  const { container } = accountClient();
  const { signedIdentifiers } = await container.getAccessPolicy();
  const remaining = signedIdentifiers.filter((identifier) => identifier.id !== id);
  if (remaining.length === signedIdentifiers.length) {
    throw new Error(`No stored access policy ${id} on ${CONTAINER}.`);
  }
  await container.setAccessPolicy(undefined, remaining);
  console.error(`Revoked stored access policy ${id}; SAS tokens issued under it stop working within 30 seconds.`);
}

const [command, id, days] = process.argv.slice(2);
const commands = {
  check: () => check(),
  create: () => create(id, Number(days || 365)),
  revoke: () => revoke(id),
};

if (!commands[command]) {
  usage();
}

commands[command]().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
