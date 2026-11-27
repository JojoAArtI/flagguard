#!/usr/bin/env bash
set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
INSTANCE_TYPE="${INSTANCE_TYPE:-t3.medium}"
KEY_NAME="${KEY_NAME:-flagguard-key}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

echo "1. Verifying AWS CLI identity..."
aws sts get-caller-identity --region "$REGION" >/dev/null

KEY_FILE="$SCRIPT_DIR/${KEY_NAME}.pem"
if ! aws ec2 describe-key-pairs --region "$REGION" --key-names "$KEY_NAME" >/dev/null 2>&1; then
  echo "2. Creating key pair $KEY_NAME..."
  aws ec2 create-key-pair --region "$REGION" --key-name "$KEY_NAME" --query "KeyMaterial" --output text > "$KEY_FILE"
  chmod 400 "$KEY_FILE"
fi

SG_NAME="flagguard-sg"
SG_ID=$(aws ec2 describe-security-groups --region "$REGION" --group-names "$SG_NAME" --query "SecurityGroups[0].GroupId" --output text 2>/dev/null || true)
if [ -z "$SG_ID" ] || [ "$SG_ID" = "None" ]; then
  SG_ID=$(aws ec2 create-security-group --region "$REGION" --group-name "$SG_NAME" --description "FlagGuard + Flagsmith Demo" --query "GroupId" --output text)
  for PORT in 22 80 3000 4000 8000; do
    aws ec2 authorize-security-group-ingress --region "$REGION" --group-id "$SG_ID" --protocol tcp --port "$PORT" --cidr 0.0.0.0/0 >/dev/null
  done
fi

AMI_ID=$(aws ssm get-parameters --region "$REGION" --names /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id --query "Parameters[0].Value" --output text)

USER_DATA=$(cat <<'EOF' | base64 -w0
#!/bin/bash
set -e
apt-get update -y
apt-get install -y ca-certificates curl git
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
usermod -aG docker ubuntu
mkdir -p /opt/flagguard && chown ubuntu:ubuntu /opt/flagguard
EOF
)

INSTANCE_ID=$(aws ec2 run-instances \
  --region "$REGION" \
  --image-id "$AMI_ID" \
  --instance-type "$INSTANCE_TYPE" \
  --key-name "$KEY_NAME" \
  --security-group-ids "$SG_ID" \
  --user-data "$USER_DATA" \
  --block-device-mappings '[{"DeviceName":"/dev/sda1","Ebs":{"VolumeSize":30,"VolumeType":"gp3"}}]' \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=FlagGuard-Flagsmith-Demo}]' \
  --query "Instances[0].InstanceId" --output text)

aws ec2 wait instance-running --region "$REGION" --instance-ids "$INSTANCE_ID"
PUBLIC_IP=$(aws ec2 describe-instances --region "$REGION" --instance-ids "$INSTANCE_ID" --query "Reservations[0].Instances[0].PublicIpAddress" --output text)

BUNDLE="/tmp/flagguard-bundle.tar.gz"
tar --exclude="node_modules" --exclude=".next" --exclude=".git" -czf "$BUNDLE" -C "$PROJECT_DIR" .

echo "Waiting 45s for Docker setup on $PUBLIC_IP..."
sleep 45

scp -i "$KEY_FILE" -o StrictHostKeyChecking=no "$BUNDLE" "ubuntu@${PUBLIC_IP}:/tmp/flagguard-bundle.tar.gz"
ssh -i "$KEY_FILE" -o StrictHostKeyChecking=no "ubuntu@${PUBLIC_IP}" "
  set -e
  tar -xzf /tmp/flagguard-bundle.tar.gz -C /opt/flagguard
  cd /opt/flagguard
  printf 'FLAGSMITH_PUBLIC_URL=http://%s:8000\nFLAGSMITH_DOMAIN=%s:8000\nAWS_REGION=%s\n' '$PUBLIC_IP' '$PUBLIC_IP' '$REGION' > .env
  until docker info >/dev/null 2>&1; do sleep 3; done
  docker compose up -d --build
"

echo "Deployed! FlagGuard: http://${PUBLIC_IP}:3000 | Flagsmith: http://${PUBLIC_IP}:8000"
