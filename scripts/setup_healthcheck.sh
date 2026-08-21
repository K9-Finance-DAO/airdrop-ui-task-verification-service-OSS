#!/usr/bin/env bash
set -euo pipefail

# ── config ───────────────────────────────────────────────────────────────────────
PROJECT_ID="knine-airdrop"
HEALTH_CHECK_NAME="task-verifier-health-check"
FIREWALL_RULE_NAME="allow-health-check"
HEALTH_CHECK_PORT="8080"
HEALTH_CHECK_PATH="/health"
# ────────────────────────────────────────────────────────────────────────────────

gcloud config set project "$PROJECT_ID"

echo "🏥 Creating health check..."
gcloud compute health-checks create http "$HEALTH_CHECK_NAME" \
  --check-interval=30s \
  --timeout=10s \
  --healthy-threshold=2 \
  --unhealthy-threshold=3 \
  --port="$HEALTH_CHECK_PORT" \
  --request-path="$HEALTH_CHECK_PATH" \
  --global \
  2>/dev/null || echo "Health check already exists"

echo "🔥 Creating firewall rule for health checks..."
# Google Cloud health check source ranges
gcloud compute firewall-rules create "$FIREWALL_RULE_NAME" \
  --allow=tcp:"$HEALTH_CHECK_PORT" \
  --source-ranges=35.191.0.0/16,130.211.0.0/22 \
  --target-tags=allow-health-check \
  --network=k9-vpc \
  --description="Allow Google Cloud health checks on k9-vpc" \
  2>/dev/null || echo "Firewall rule already exists"

echo "✅ Health check setup complete!"
echo ""
echo "📝 Summary:"
echo "   - Health check name: $HEALTH_CHECK_NAME"
echo "   - Port: $HEALTH_CHECK_PORT"
echo "   - Path: $HEALTH_CHECK_PATH"
echo "   - Firewall rule: $FIREWALL_RULE_NAME"
echo "   - VM tag required: allow-health-check"
echo ""
echo "💡 To view health check status:"
echo "   gcloud compute health-checks describe $HEALTH_CHECK_NAME --global"
echo ""
echo "💡 To attach this health check to a backend service:"
echo "   gcloud compute backend-services update YOUR_BACKEND_SERVICE --health-checks=$HEALTH_CHECK_NAME --global"