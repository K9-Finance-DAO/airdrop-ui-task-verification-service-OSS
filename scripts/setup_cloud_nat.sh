#!/usr/bin/env bash
set -euo pipefail

# ── config ───────────────────────────────────────────────────────────────────────
PROJECT_ID="knine-airdrop"
REGION="us-central1"
VPC_NAME="k9-vpc"
ROUTER_NAME="k9-router"
NAT_NAME="k9-nat"
# ────────────────────────────────────────────────────────────────────────────────

gcloud config set project "$PROJECT_ID"

echo "🌐 Creating Cloud Router..."
gcloud compute routers create "$ROUTER_NAME" \
  --network="$VPC_NAME" \
  --region="$REGION" \
  2>/dev/null || echo "Router already exists"

echo "🔌 Creating Cloud NAT gateway..."
gcloud compute routers nats create "$NAT_NAME" \
  --router="$ROUTER_NAME" \
  --region="$REGION" \
  --nat-all-subnet-ip-ranges \
  --auto-allocate-nat-external-ips \
  2>/dev/null || echo "NAT gateway already exists"

echo "✅ Cloud NAT setup complete!"
echo ""
echo "📝 Summary:"
echo "   - Router: $ROUTER_NAME"
echo "   - NAT Gateway: $NAT_NAME"
echo "   - VPC: $VPC_NAME"
echo "   - Region: $REGION"
echo ""
echo "💡 VMs in $VPC_NAME can now access the internet without external IPs"
echo ""
echo "💡 To view NAT status:"
echo "   gcloud compute routers nats describe $NAT_NAME --router=$ROUTER_NAME --region=$REGION"