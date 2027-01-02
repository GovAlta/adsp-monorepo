#!/usr/bin/env bash
# Applies the output of render-manifests.sh. The objects contain the Keycloak alert settings, and the workflow log is
# public. An error of `oc apply` can contain the full objects, so this script shows only the result of each object and
# the reason that the server gives.
# Usage: apply-manifests.sh <dev|uat|prod> <objects-file> [option of oc apply...]
set -euo pipefail

environment=${1:-}
objects=${2:-}
case "$environment" in
  dev | uat | prod) ;;
  *) objects= ;;
esac
if [[ ! -f "$objects" ]]; then
  echo "Usage: $0 <dev|uat|prod> <objects-file> [option of oc apply...]" >&2
  exit 2
fi

status=0
output=$(oc apply -n "adsp-$environment" --validate=strict -f "$objects" "${@:3}" 2>&1) || status=$?
grep -E '^[a-z0-9.]+/[a-z0-9.-]+ (created|configured|unchanged)( \(server dry run\))?$' <<< "$output" || true
if ((status != 0)); then
  reason=$(grep -oEm1 '^Error from server \([A-Za-z]+\)' <<< "$output" || true)
  echo "::error::oc apply failed for adsp-$environment. ${reason:-The server gave no reason}. The full error can contain private settings. To see it, read \"Find the cause of a failed apply\" in .openshift/monitoring/README.md."
  exit "$status"
fi
