#!/usr/bin/env bash
# Deploy one Cloud Run worker, retrying only a regional CPU quota refusal.
#
# A large Functions rollout just before this step can use up the regional CPU
# quota for a few minutes, and Cloud Run then refuses the new revision. gcloud
# only reports that the container failed to start, so the real reason is read
# from the revision this attempt created. Any other failure stops at once.
#
# Usage: deploy-cloud-run-worker.sh <service> <gcloud run deploy flags...>
set -uo pipefail

service="$1"; shift
project=indii-music-founder
region=us-central1
attempts=3
backoff="${WORKER_QUOTA_BACKOFF_SECONDS:-180}"

latest_created() {
  gcloud run services describe "$service" --project "$project" --region "$region" \
    --format="value(status.latestCreatedRevisionName)" 2>/dev/null || true
}

revision_message() {
  gcloud run revisions describe "$1" --project "$project" --region "$region" \
    --format="value(status.conditions[0].message)" 2>/dev/null || true
}

for attempt in $(seq 1 "$attempts"); do
  before=$(latest_created)
  if gcloud run deploy "$service" --project "$project" --region "$region" "$@" --quiet; then
    echo "::notice::$service deployed on attempt $attempt."
    exit 0
  fi

  created=$(latest_created)
  message=""
  # An unchanged revision name means the build or request failed before any
  # revision existed; an older refusal must not be mistaken for this one.
  if [ -n "$created" ] && [ "$created" != "$before" ]; then
    message=$(revision_message "$created")
  fi

  case "$message" in
    *"Quota exceeded for total allowable CPU"*) ;;
    *)
      echo "::error::$service deploy failed on attempt $attempt: ${message:-no new revision was created; see the log above}"
      exit 1
      ;;
  esac

  if [ "$attempt" -lt "$attempts" ]; then
    echo "::warning::$service revision $created was refused for regional CPU quota (attempt $attempt/$attempts); retrying in ${backoff}s."
    sleep "$backoff"
  fi
done

echo "::error::$service was still refused for regional CPU quota after $attempts attempts. The previous revision keeps serving."
exit 1
