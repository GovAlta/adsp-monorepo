# Third-party image mirror

Some third-party images are published only on Docker Hub. To avoid importing from Docker Hub (anonymous
pull rate limits on the cluster's shared egress IP, and a registry outside our control), they are copied
to `ghcr.io/govalta/mirror` and `adsp-build` imports them from there.

`images.json` lists each image with the Docker Hub `source` tag, the pinned `digest` of that tag, and the
GHCR `target`. `.github/workflows/mirror-images.yml` copies every platform of the pinned digest with
`skopeo copy --all --preserve-digests`, so the mirrored image has the same digest as on Docker Hub. It
runs on pushes to `main` that change the list, on manual runs, and before every observability stack
deploy; on pull requests it only checks that each digest exists. An image already mirrored at its digest
is skipped.

| Image | Used by |
|---|---|
| `ghcr.io/govalta/mirror/grafana` | `GRAFANA_IMAGE` in `../observability/observability-stack.yml` |
| `ghcr.io/govalta/mirror/tempo` | `TEMPO_IMAGE` in `../observability/observability-stack.yml` |
| `ghcr.io/govalta/mirror/clamav` | ImageStream `adsp-build/clamav`, the base of BuildConfig `file-av-scanner` (`../managed/file-service.yml`) |

Docker Official Images are not mirrored: AWS publishes them, with the same digests, at
`public.ecr.aws/docker/library`. `adsp-build/rabbitmq:4.1-management-alpine` is imported from there
(`../managed/event-service.yml`).

The mirrored packages are private like the other `ghcr.io/govalta` images. `adsp-build` imports them with
its `github-container-registry` pull secret.

## Adding or updating an image

1. Find the digest of the tag, for example
   `skopeo inspect --raw docker://docker.io/grafana/grafana:12.4.16 | sha256sum`, or the tag's digest on
   Docker Hub.
2. Add or update the entry in `images.json`. Use a versioned tag such as `1.5.5_base` rather than a moving
   tag such as `stable_base`, so the target tag names what it contains.
3. Point the consumer at the new target in the same pull request. The observability workflow fails
   validation if `GRAFANA_IMAGE` or `TEMPO_IMAGE` is under `ghcr.io/govalta/mirror` but not listed.

Pinned digests are not refreshed automatically. Update them, for example when ClamAV or Grafana release
a patch, through a pull request.

For ClamAV, after the mirror workflow has run, import the new tag and rebuild:

```sh
oc tag -n adsp-build --source=docker ghcr.io/govalta/mirror/clamav:<tag> clamav:<tag> --reference-policy=local
oc patch bc/file-av-scanner -n adsp-build --type=merge \
  -p '{"spec":{"strategy":{"dockerStrategy":{"from":{"kind":"ImageStreamTag","name":"clamav:<tag>"}}}}}'
oc start-build file-av-scanner -n adsp-build --follow
```

The build only updates the BuildConfig's output tag. Each environment's scanner follows its own
`file-av-scanner:<env>` tag, which is moved with `oc tag` when promoting. Restarting the scanner leaves
about a minute without virus scanning, so scans in that window are dead-lettered to
`undelivered-file-service-work` and need to be redriven.
