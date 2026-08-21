#!/bin/bash
# scripts/deploy.sh

# Task Verification Service - Build and Push Image Script
# This script builds and pushes the image to the GCP Artifact Registry
set -euo pipefail

# Colors for terminal output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color
echo -e "${BLUE}✨ Task Verification Service - Build and Push Image Script${NC}"
echo -e "${YELLOW}This script will build and push the image to the GCP Artifact Registry${NC}"
echo
echo -e "${RED} NOTE: Assuming we are running from the root of the project${NC}"
echo

project_id="knine-airdrop"
location="us-central1"
repo_name="k9-repo"

IMAGE_BASE="us-central1-docker.pkg.dev/${project_id}/${repo_name}"
IMAGE_VERIFICATION="$IMAGE_BASE/task-verification-service"

echo -e "${BLUE}🔧 Setting project to $project_id${NC}"
gcloud config set project "$project_id"

#
# SETUP DOCKER REPO
#

echo -e "${BLUE}📁 Checking artifact repository $repo_name in location $location${NC}"

# Check if repository exists first
if ! gcloud artifacts repositories describe "$repo_name" --location="$location" >/dev/null 2>&1; then
    echo -e "${BLUE}📁 Creating artifact repository $repo_name in location $location${NC}"
    gcloud artifacts repositories create "$repo_name" \
        --repository-format=docker \
        --location="$location" \
        --description="Docker images for K9 Quest"
else
    echo -e "${GREEN}✓ Repository $repo_name already exists in $location${NC}"
fi

gcloud artifacts repositories list --location=$location

echo
# Only configure docker auth if not already configured
if ! docker-credential-gcr list | grep -q "us-central1-docker.pkg.dev"; then
    echo -e "${BLUE}🔐 Configuring Docker authentication for Artifact Registry${NC}"
    gcloud auth configure-docker us-central1-docker.pkg.dev
else
    echo -e "${GREEN}✓ Docker authentication already configured for Artifact Registry${NC}"
fi

#
# BUILD AND PUSH IMAGE
#
echo
if git describe --exact-match --tags >/dev/null 2>&1; then
  echo -e "${GREEN}✅ This is a tagged commit. Proceeding with release build.${NC}"
else
  # Get the latest tag
  LATEST_TAG=$(git describe --tags --abbrev=0 2>/dev/null || echo "v0.0.0")
  NEXT_VERSION=$(echo $LATEST_TAG | awk -F. -v OFS=. '{$NF = $NF + 1;} 1')
  
  echo -e "${RED}⚠️ Not a tagged release commit.${NC}"
  echo "Latest tag: $LATEST_TAG"
  echo "Would you like to automatically tag and push version $NEXT_VERSION? [y/N]"
  read -r response

  # Convert response to lowercase and check if it's a yes
  if [[ "${response,,}" =~ ^(y|yes)$ ]]; then
    echo -e "${BLUE}🏷️ Creating and pushing tag $NEXT_VERSION${NC}"
    git tag -a "$NEXT_VERSION" -m "Release $NEXT_VERSION"
    git push origin "$NEXT_VERSION"
    echo -e "${GREEN}✅ Tag created and pushed successfully${NC}"
  else
    echo -e "${YELLOW}⚠️ Skipping tag creation. To manually tag a release, run:${NC}"
    echo -e "${GREEN}    git tag -a $NEXT_VERSION -m 'Release $NEXT_VERSION'${NC}"
    echo -e "${GREEN}    git push origin $NEXT_VERSION${NC}"
    echo "Then run this script again."
    exit 0
  fi
fi
# TAG=$(git rev-parse --short HEAD)
TAG=$(git describe --tags --abbrev=0)
echo -e "${BLUE}🏷️ Using git release tag ${GREEN}$TAG${NC}"

echo
echo -e "${BLUE}🏗️ Building verification service image${NC}"
docker build -t "$IMAGE_VERIFICATION:latest" -f Dockerfile .
docker tag "$IMAGE_VERIFICATION:latest" "$IMAGE_VERIFICATION:$TAG"
docker push "$IMAGE_VERIFICATION:$TAG"
docker push "$IMAGE_VERIFICATION:latest"
echo -e "${GREEN}✅ Verification service image pushed to Artifact Registry${NC}"

echo
echo -e "${BLUE}📦 Listing images in Artifact Registry${NC}"
gcloud artifacts docker images list "$IMAGE_BASE" --include-tags --limit=3 --sort-by=~createTime
echo -e "${GREEN}✅ Build and push completed successfully${NC}"

echo
echo -e "${YELLOW}🧹 Cleaning up local images${NC}"
docker rmi "$IMAGE_VERIFICATION:latest" || true
echo -e "${GREEN}✅ Cleanup completed successfully${NC}"

echo
echo -e "\n${BLUE}📋 Available Image for Docker Compose:${NC}"
echo -e "${YELLOW}Verification Service Image:${NC}"
echo "$IMAGE_VERIFICATION:$TAG (latest)"
echo "$IMAGE_VERIFICATION:latest"

echo
echo -e "\n${GREEN}🎉 All done!${NC}"