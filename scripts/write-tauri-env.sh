#!/usr/bin/env bash
#
# Write src-tauri/.env from a secret piped on stdin, keeping only the
# allowlisted optional variables the app reads.
#
# Every release workflow bundles src-tauri/.env as a Tauri resource
# (`tauri.conf.json`), so the file must exist even when empty. Filtering via an
# allowlist ensures only non-secret configuration overrides reach the bundle.
#
# Usage: printf '%s' "$SECRET" | scripts/write-tauri-env.sh

set -euo pipefail

# HIPPIUS_CONSOLE_BASE_URL is the older name of HIPPIUS_DRIVE_BASE_URL, still
# read as a fallback.
ALLOWED_KEYS=(
  HIPPIUS_INDEXER_URL
  HIPPIUS_DRIVE_BASE_URL
  HIPPIUS_CONSOLE_BASE_URL
)

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="${repo_root}/src-tauri/.env"

mkdir -p "$(dirname "${env_file}")"

kept=()
dropped=()

while IFS= read -r line || [[ -n "${line}" ]]; do
  line="${line%$'\r'}"

  [[ "${line}" =~ ^[[:space:]]*(#.*)?$ ]] && continue
  if [[ "${line}" != *=* ]]; then
    dropped+=("<invalid>")
    continue
  fi

  key="${line%%=*}"
  value="${line#*=}"
  key="${key#"${key%%[![:space:]]*}"}"
  # Accept a shell-style `export KEY=value` line: dotenvy does, so a secret
  # written that way is meant to set KEY, not to be skipped.
  case "${key}" in
    export[[:space:]]*) key="${key#export}" ;;
  esac
  key="${key#"${key%%[![:space:]]*}"}"
  key="${key%"${key##*[![:space:]]}"}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"

  allowed=no
  for candidate in "${ALLOWED_KEYS[@]}"; do
    if [[ "${key}" == "${candidate}" ]]; then
      allowed=yes
      break
    fi
  done

  if [[ "${allowed}" == yes ]]; then
    # Rebuilt from the trimmed parts, so what is written is exactly the key
    # that matched the allowlist (no `export`, no stray whitespace).
    kept+=("${key}=${value}")
  else
    dropped+=("${key}")
  fi
done

if [[ ${#kept[@]} -gt 0 ]]; then
  printf '%s\n' "${kept[@]}" >"${env_file}"
else
  : >"${env_file}"
fi
chmod 600 "${env_file}" 2>/dev/null || true

if [[ ${#dropped[@]} -gt 0 ]]; then
  echo "::notice::Skipped ${#dropped[@]} non-allowlisted variable(s) when writing src-tauri/.env."
fi
echo "src-tauri/.env written with ${#kept[@]} allowlisted variable(s)."
