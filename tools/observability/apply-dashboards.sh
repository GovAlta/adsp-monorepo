#!/usr/bin/env bash
# Create or update the Grafana dashboard ConfigMap from the JSON files in the repo.
#
# The dashboards are ~100KB of JSON, so they are not inlined in observability-stack.yml. This builds the
# ConfigMap that observability-stack.yml's Grafana deployment mounts at /etc/grafana/dashboards, where the
# provisioning provider picks them up.
#
# Usage:
#   tools/observability/apply-dashboards.sh --validate [dashboards-dir]
#   tools/observability/apply-dashboards.sh [--dry-run] <namespace> [configmap-name] [dashboards-dir]
set -euo pipefail

DEFAULT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.openshift/observability/dashboards" && (pwd -W 2>/dev/null || pwd))"
MODE="apply"
DRY_RUN=""

case "${1:-}" in
  --validate)
    MODE="validate"
    NAMESPACE=""
    NAME="grafana-dashboards"
    DIR="${2:-$DEFAULT_DIR}"
    ;;
  --dry-run)
    DRY_RUN="--dry-run=server"
    NAMESPACE="${2:-}"
    NAME="${3:-grafana-dashboards}"
    DIR="${4:-$DEFAULT_DIR}"
    ;;
  -*)
    echo "usage: $(basename "$0") [--validate [dashboards-dir] | [--dry-run] <namespace> [configmap-name] [dashboards-dir]]" >&2
    exit 1
    ;;
  *)
    NAMESPACE="${1:-}"
    NAME="${2:-grafana-dashboards}"
    DIR="${3:-$DEFAULT_DIR}"
    ;;
esac

if [ "$MODE" = "apply" ] && [ -z "$NAMESPACE" ]; then
  echo "usage: $(basename "$0") [--validate [dashboards-dir] | [--dry-run] <namespace> [configmap-name] [dashboards-dir]]" >&2
  exit 1
fi

if [ ! -d "$DIR" ]; then
  echo "dashboard directory not found: $DIR" >&2
  exit 1
fi
DIR="$(cd "$DIR" && (pwd -W 2>/dev/null || pwd))"

# Fail loudly rather than shipping a dashboard Grafana will reject, and enforce the repo
# conventions documented in .openshift/observability/README.md.
manifest=$(node - "$DIR" "$NAME" <<'JS'
const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2];
const name = process.argv[3];
const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

for (const entry of entries) {
  if (!entry.isFile() || !entry.name.endsWith('.json')) {
    console.error(`${entry.name}: unexpected non-JSON entry in ${dir}`);
    process.exit(1);
  }
}

if (entries.length === 0) {
  console.error(`no dashboard JSON found in ${dir}`);
  process.exit(1);
}

const titles = new Map();
const data = {};

function collectPanelIds(panels, file, seen) {
  for (const panel of panels) {
    if (!panel || typeof panel !== 'object' || Array.isArray(panel)) {
      console.error(`${file}: every panel must be an object`);
      process.exit(1);
    }
    if (!Number.isInteger(panel.id)) {
      console.error(`${file}: panel '${panel.title ?? ''}' is missing an integer id`);
      process.exit(1);
    }
    if (seen.has(panel.id)) {
      console.error(`${file}: duplicate panel id ${panel.id}`);
      process.exit(1);
    }
    seen.add(panel.id);
    if (typeof panel.type !== 'string' || panel.type.length === 0) {
      console.error(`${file}: panel ${panel.id} is missing type`);
      process.exit(1);
    }
    if (Array.isArray(panel.panels)) {
      collectPanelIds(panel.panels, file, seen);
    }
  }
}

for (const entry of entries) {
  const fullPath = path.join(dir, entry.name);
  const raw = fs.readFileSync(fullPath, 'utf8');

  let d;
  try {
    d = JSON.parse(raw);
  } catch (err) {
    console.error(`${entry.name}: invalid JSON -- ${err.message}`);
    process.exit(1);
  }

  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    console.error(`${entry.name}: root value must be a JSON object`);
    process.exit(1);
  }
  if (typeof d.uid !== 'string' || d.uid.length === 0) {
    console.error(`${entry.name}: no uid`);
    process.exit(1);
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.uid) || d.uid.length > 40) {
    console.error(`${entry.name}: uid '${d.uid}' must be kebab-case and at most 40 characters`);
    process.exit(1);
  }
  const stem = path.basename(entry.name, '.json');
  if (stem !== d.uid) {
    console.error(`${entry.name}: filename does not match uid '${d.uid}'`);
    process.exit(1);
  }
  if (d.id !== null) {
    console.error(`${entry.name}: id must be null (it is ${JSON.stringify(d.id)}); run normalize-dashboard.mjs`);
    process.exit(1);
  }
  if ('version' in d) {
    console.error(`${entry.name}: remove the version key; run normalize-dashboard.mjs`);
    process.exit(1);
  }
  if (typeof d.title !== 'string' || d.title.trim().length === 0) {
    console.error(`${entry.name}: missing title`);
    process.exit(1);
  }
  if (titles.has(d.title)) {
    console.error(`${entry.name}: duplicate title '${d.title}' (already used by ${titles.get(d.title)})`);
    process.exit(1);
  }
  titles.set(d.title, entry.name);
  if (!Array.isArray(d.panels) || d.panels.length === 0) {
    console.error(`${entry.name}: panels must be a non-empty array`);
    process.exit(1);
  }
  collectPanelIds(d.panels, entry.name, new Set());
  const regexMatch = raw.match(/\$\{[A-Za-z0-9_]+:regex\}/);
  if (regexMatch) {
    console.error(`${entry.name}: uses '${regexMatch[0]}'; interpolate variables with :pipe instead of :regex`);
    process.exit(1);
  }

  data[entry.name] = raw;
}

const configMap = JSON.stringify({
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: {
    name,
    labels: {
      app: 'grafana',
      component: 'observability',
    },
  },
  data,
});

const serializedBytes = Buffer.byteLength(configMap, 'utf8');
if (serializedBytes >= 1048576) {
  console.error(`ConfigMap ${name} is ${serializedBytes} bytes, exceeding Kubernetes's 1048576-byte limit`);
  process.exit(1);
}

process.stdout.write(configMap);
JS
)

shopt -s nullglob
files=("$DIR"/*.json)

if [ "$MODE" = "validate" ]; then
  echo "validated ${#files[@]} dashboards:"
  for f in "${files[@]}"; do echo "  $(basename "$f")"; done
  exit 0
fi

echo "applying ${#files[@]} dashboards to ${NAMESPACE}/${NAME}:"
for f in "${files[@]}"; do echo "  $(basename "$f")"; done

existing=$(oc get configmap "$NAME" -n "$NAMESPACE" --ignore-not-found -o name)
if [ -n "$existing" ]; then
  oc replace --validate=strict ${DRY_RUN:+"$DRY_RUN"} -n "$NAMESPACE" -f - <<< "$manifest"
else
  oc create --validate=strict ${DRY_RUN:+"$DRY_RUN"} -n "$NAMESPACE" -f - <<< "$manifest"
fi
