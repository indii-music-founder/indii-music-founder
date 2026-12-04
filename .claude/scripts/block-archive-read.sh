#!/bin/bash
# PreToolUse hook (Read|Grep|Glob): deny reads of the repository-root archive/
# directory. Archived docs are stale by definition (.agent/workflows/sweep.md §5.3).
# Only <repo>/archive/ is blocked; .agent/test_ledger/archive/ stays readable.

input=$(cat)
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty')
[ -n "$cwd" ] && [ -d "$cwd" ] && cd "$cwd" 2>/dev/null
root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0

deny() {
  jq -n --arg r "$1" '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
  exit 0
}

reason="archive/ holds retired, stale docs (sweep.md §5.3). Do not read or search it; use the current files instead."

# True when $1 (absolute or relative to $PWD) is <root>/archive or inside it.
in_archive() {
  local p="$1"
  [ -z "$p" ] && return 1
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  # Normalise ./ and ../ segments without requiring the path to exist.
  p=$(python3 -c 'import os,sys; print(os.path.normpath(sys.argv[1]))' "$p" 2>/dev/null) || return 1
  case "$p" in "$root/archive"|"$root/archive/"*) return 0 ;; esac
  return 1
}

file_path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')
search_path=$(printf '%s' "$input" | jq -r '.tool_input.path // empty')
pattern=$(printf '%s' "$input" | jq -r '.tool_input.pattern // empty')
tool=$(printf '%s' "$input" | jq -r '.tool_name // empty')

in_archive "$file_path" && deny "$reason"
in_archive "$search_path" && deny "$reason"

# Glob: a pattern rooted in archive/ (relative to the search path or cwd).
if [ "$tool" = "Glob" ] && [ -n "$pattern" ]; then
  base="${search_path:-$PWD}"
  case "$pattern" in
    /*) in_archive "${pattern%%[*?\{]*}" && deny "$reason" ;;
    *) in_archive "$base/${pattern%%[*?\{]*}" && deny "$reason" ;;
  esac
fi

exit 0
