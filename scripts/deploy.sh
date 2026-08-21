#!/usr/bin/env bash
set -euo pipefail

# ── config tweaks you might change ───────────────────────────────────────────────
PROJECT_ID="knine-airdrop"
ZONE="us-central1-a"                 # any us-central1-* zone is fine
INSTANCE_NAME="task-verifier-$(date +%Y%m%d%H%M%S)"
MACHINE_TYPE="e2-small"              # cheap 2 vCPU / 2 GB
ENV_FILE=".env"
IMAGE_URI="us-central1-docker.pkg.dev/knine-airdrop/k9-repo/task-verification-service:latest"
# ────────────────────────────────────────────────────────────────────────────────

gcloud config set project "$PROJECT_ID"

# grant Artifact Registry pull rights if the default SA doesn't already have it
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$PROJECT_ID-compute@developer.gserviceaccount.com" \
  --role="roles/artifactregistry.reader" >/dev/null 2>&1 || true

gcloud compute instances create-with-container "$INSTANCE_NAME" \
  --zone="$ZONE" \
  --machine-type="$MACHINE_TYPE" \
  --container-image="$IMAGE_URI" \
  --container-env-file="$ENV_FILE" \
  --container-restart-policy=always \
  --scopes=https://www.googleapis.com/auth/cloud-platform \
  --boot-disk-size=10GB --boot-disk-type=pd-balanced \
  --network=k9-vpc \
  --subnet=k9-subnet \
  --tags=allow-health-check,allow-ssh-iap

echo "✅  VM $INSTANCE_NAME is spinning up in $ZONE running $IMAGE_URI"
echo "🔒  VM has ephemeral external IP for outbound internet access"
echo "    Inbound traffic blocked by default firewall rules"
