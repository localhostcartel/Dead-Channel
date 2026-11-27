#!/usr/bin/env bash
set -euo pipefail

# Dead Channel — $0 Cloud Run Always Free Deployment Script
# Usage:
#   GEMINI_API_KEY="your-key" ./deploy.sh [gcp-project-id] [service-name]

PROJECT_ID="${1:-$(gcloud config get-value project 2>/dev/null || true)}"
SERVICE_NAME="${2:-dead-channel}"
REGION="us-central1"

if [[ -z "${PROJECT_ID}" ]]; then
  echo "Error: Pass GCP project ID as first argument or run 'gcloud config set project <ID>'." >&2
  exit 1
fi

echo "Deploying ${SERVICE_NAME} to Google Cloud Run (${REGION}) on project ${PROJECT_ID}..."

ENV_FLAG=()
if [[ -n "${GEMINI_API_KEY:-}" ]]; then
  ENV_FLAG=(--set-env-vars "NODE_ENV=production,GEMINI_API_KEY=${GEMINI_API_KEY}")
else
  echo "Notice: GEMINI_API_KEY not set in shell; deploying with offline/WebGPU fallback enabled."
  ENV_FLAG=(--set-env-vars "NODE_ENV=production")
fi

gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --platform managed \
  --min-instances 0 \
  --max-instances 1 \
  --memory 512Mi \
  --cpu 1 \
  --allow-unauthenticated \
  "${ENV_FLAG[@]}"
