#!/usr/bin/env bash
set -euo pipefail

# Scaffolds a new numbered SDD feature folder under docs/sdd/features/<NNN>-<slug>/
# from docs/sdd/features/000-template-feature/.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
FEATURES_DIR="${REPO_ROOT}/docs/sdd/features"
TEMPLATE_DIR="${FEATURES_DIR}/000-template-feature"

usage() {
  cat <<'EOF'
Usage:
  ./scripts/new-feature.sh [options] <feature-slug>

Options:
  -t, --title "<Title>"   Human-readable feature title (default: Title Case of slug)
  -n, --number <NNN>      Explicit 3-digit feature number (default: auto-increment next)
  -h, --help              Show this help message

Examples:
  ./scripts/new-feature.sh user-authentication
  ./scripts/new-feature.sh --title "Document Ingestion Pipeline" doc-ingestion
  ./scripts/new-feature.sh --number 010 billing-webhooks
EOF
}

FEATURE_TITLE=""
EXPLICIT_NUMBER=""
RAW_SLUG=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    -t|--title)
      [[ $# -ge 2 ]] || { echo "Error: --title requires a value." >&2; usage; exit 1; }
      FEATURE_TITLE="$2"
      shift 2
      ;;
    -n|--number)
      [[ $# -ge 2 ]] || { echo "Error: --number requires a value." >&2; usage; exit 1; }
      EXPLICIT_NUMBER="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Error: Unknown option '$1'." >&2
      usage
      exit 1
      ;;
    *)
      if [[ -n "${RAW_SLUG}" ]]; then
        echo "Error: Multiple slugs provided ('${RAW_SLUG}' and '$1')." >&2
        usage
        exit 1
      fi
      RAW_SLUG="$1"
      shift
      ;;
  esac
done

if [[ -z "${RAW_SLUG}" ]]; then
  echo "Error: <feature-slug> is required." >&2
  usage
  exit 1
fi

# Normalize slug to lowercase kebab-case
FEATURE_SLUG="$(printf '%s' "${RAW_SLUG}" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//')"
if [[ -z "${FEATURE_SLUG}" ]]; then
  echo "Error: Invalid feature slug '${RAW_SLUG}'." >&2
  exit 1
fi

if [[ ! -d "${TEMPLATE_DIR}" ]]; then
  echo "Error: Template directory not found at ${TEMPLATE_DIR}." >&2
  exit 1
fi

# Determine 3-digit feature number
if [[ -n "${EXPLICIT_NUMBER}" ]]; then
  if [[ ! "${EXPLICIT_NUMBER}" =~ ^[0-9]{1,3}$ ]]; then
    echo "Error: --number must be a 1 to 3 digit integer (e.g., 1 or 001)." >&2
    exit 1
  fi
  FEATURE_NUM="$(printf '%03d' "$((10#${EXPLICIT_NUMBER}))")"
else
  MAX_NUM=0
  for dir in "${FEATURES_DIR}"/[0-9][0-9][0-9]-*; do
    [[ -d "${dir}" ]] || continue
    base="$(basename "${dir}")"
    num_str="${base%%-*}"
    num_val=$((10#${num_str}))
    if (( num_val > MAX_NUM )); then
      MAX_NUM="${num_val}"
    fi
  done
  FEATURE_NUM="$(printf '%03d' "$((MAX_NUM + 1))")"
fi

if [[ "${FEATURE_NUM}" == "000" ]]; then
  echo "Error: Feature number 000 is reserved for 000-template-feature." >&2
  exit 1
fi

FEATURE_ID="${FEATURE_NUM}-${FEATURE_SLUG}"
TARGET_DIR="${FEATURES_DIR}/${FEATURE_ID}"

if [[ -e "${TARGET_DIR}" ]]; then
  echo "Error: Feature directory already exists: ${TARGET_DIR}" >&2
  exit 1
fi

# Default title from slug (Title Case)
if [[ -z "${FEATURE_TITLE}" ]]; then
  FEATURE_TITLE="$(printf '%s' "${FEATURE_SLUG}" | tr '-' ' ' | awk '{for(i=1;i<=NF;i++) $i=toupper(substr($i,1,1)) substr($i,2)} 1')"
fi

TODAY="$(date +%Y-%m-%d)"

# Escape replacement strings for sed using '|' delimiter
escape_sed() {
  printf '%s' "$1" | sed -e 's/[\\&|]/\\&/g'
}

ESC_ID="$(escape_sed "${FEATURE_ID}")"
ESC_SLUG="$(escape_sed "${FEATURE_SLUG}")"
ESC_TITLE="$(escape_sed "${FEATURE_TITLE}")"
ESC_DATE="$(escape_sed "${TODAY}")"

mkdir -p "${TARGET_DIR}"
cp -R "${TEMPLATE_DIR}/." "${TARGET_DIR}/"

for file in "${TARGET_DIR}"/*.md; do
  [[ -f "${file}" ]] || continue
  sed \
    -e "s|{{FEATURE_ID}}|${ESC_ID}|g" \
    -e "s|{{FEATURE_SLUG}}|${ESC_SLUG}|g" \
    -e "s|{{FEATURE_TITLE}}|${ESC_TITLE}|g" \
    -e "s|{{DATE}}|${ESC_DATE}|g" \
    "${file}" > "${file}.tmp"
  mv "${file}.tmp" "${file}"
done

echo "Scaffolded new SDD feature: docs/sdd/features/${FEATURE_ID}/"
echo ""
echo "Files created:"
for file in "${TARGET_DIR}"/*.md; do
  echo "  - docs/sdd/features/${FEATURE_ID}/$(basename "${file}")"
done
echo ""
echo "Next step: Complete Stage 1 (docs/sdd/features/${FEATURE_ID}/01-spec.md) and get approval before advancing."
