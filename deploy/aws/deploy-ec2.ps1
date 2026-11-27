param(
  [string]$Region = "ap-south-1",
  [string]$InstanceType = "t3.medium",
  [string]$KeyName = "flagguard-key",
  [string]$ProjectDir = (Resolve-Path "$PSScriptRoot\..\..").Path
)

$ErrorActionPreference = "Stop"

function Invoke-AwsChecked([string]$Desc, [scriptblock]$Cmd) {
  $res = & $Cmd
  if ($LASTEXITCODE -ne 0) {
    throw "AWS CLI failed at step '$Desc' (exit $LASTEXITCODE)"
  }
  return $res
}

Write-Host "1. Verifying AWS CLI identity in $Region..." -ForegroundColor Cyan
Invoke-AwsChecked "sts get-caller-identity" { aws sts get-caller-identity --region $Region } | Out-Null

# Ensure key pair exists locally and on AWS
$keyFile = "$PSScriptRoot\$KeyName.pem"
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$existingKey = aws ec2 describe-key-pairs --region $Region --key-names $KeyName 2>$null
$keyExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref

if ($keyExit -ne 0 -or -not $existingKey) {
  Write-Host "2. Creating EC2 key pair '$KeyName' -> $keyFile" -ForegroundColor Cyan
  $keyLines = Invoke-AwsChecked "create-key-pair" { aws ec2 create-key-pair --region $Region --key-name $KeyName --query "KeyMaterial" --output text }
  $keyText = (($keyLines -join "`n") -replace "`r`n", "`n").Trim() + "`n"
  [System.IO.File]::WriteAllText($keyFile, $keyText, [System.Text.UTF8Encoding]::new($false))
} else {
  if (-not (Test-Path $keyFile)) {
    throw "Key pair '$KeyName' exists in AWS ($Region) but $keyFile is missing locally. Pass -KeyName flagguard-key-2 or delete the old key pair."
  }
  Write-Host "2. Reusing existing EC2 key pair '$KeyName'" -ForegroundColor Cyan
}

# Lock down private key permissions for Windows OpenSSH
icacls $keyFile /inheritance:r /grant:r "$($env:USERNAME):R" | Out-Null

# Ensure security group exists
$sgName = "flagguard-sg"
$ErrorActionPreference = "Continue"
$sgId = aws ec2 describe-security-groups --region $Region --group-names $sgName --query "SecurityGroups[0].GroupId" --output text 2>$null
$sgExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref

if ($sgExit -ne 0 -or -not $sgId -or $sgId -eq "None") {
  Write-Host "3. Creating Security Group '$sgName'..." -ForegroundColor Cyan
  $sgId = Invoke-AwsChecked "create-security-group" { aws ec2 create-security-group --region $Region --group-name $sgName --description "FlagGuard + Flagsmith Demo" --query "GroupId" --output text }
  $myIp = (Invoke-RestMethod -Uri 'https://api.ipify.org?format=json').ip
  Invoke-AwsChecked "authorize-security-group-ingress 22" { aws ec2 authorize-security-group-ingress --region $Region --group-id $sgId --protocol tcp --port 22 --cidr "$myIp/32" } | Out-Null
  foreach ($port in @(3000, 8000)) {
    Invoke-AwsChecked "authorize-security-group-ingress $port" { aws ec2 authorize-security-group-ingress --region $Region --group-id $sgId --protocol tcp --port $port --cidr 0.0.0.0/0 } | Out-Null
  }
} else {
  Write-Host "3. Reusing Security Group '$sgName' ($sgId)" -ForegroundColor Cyan
}

# Resolve latest Ubuntu 24.04 LTS AMI
Write-Host "4. Finding Ubuntu 24.04 LTS AMI in $Region..." -ForegroundColor Cyan
$amiId = Invoke-AwsChecked "ssm get-parameters" { aws ssm get-parameters --region $Region --names /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id --query "Parameters[0].Value" --output text }

$userData = @'
#!/bin/bash
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sh
usermod -aG docker ubuntu
mkdir -p /opt/flagguard && chown ubuntu:ubuntu /opt/flagguard
'@
$userDataB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($userData))

Write-Host "5. Launching EC2 instance ($InstanceType)..." -ForegroundColor Cyan
$instanceId = Invoke-AwsChecked "run-instances" {
  aws ec2 run-instances `
    --region $Region `
    --image-id $amiId `
    --instance-type $InstanceType `
    --key-name $KeyName `
    --security-group-ids $sgId `
    --user-data $userDataB64 `
    --block-device-mappings "DeviceName=/dev/sda1,Ebs={VolumeSize=30,VolumeType=gp3}" `
    --metadata-options "HttpTokens=required,HttpEndpoint=enabled" `
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=FlagGuard-Flagsmith-Demo}]" `
    --query "Instances[0].InstanceId" --output text
}

Write-Host "Waiting for instance $instanceId to enter running state..." -ForegroundColor Yellow
aws ec2 wait instance-running --region $Region --instance-ids $instanceId

$publicIp = aws ec2 describe-instances --region $Region --instance-ids $instanceId --query "Reservations[0].Instances[0].PublicIpAddress" --output text
Write-Host "Instance running at IP: $publicIp" -ForegroundColor Green

# Bundle project archive
$bundlePath = "$env:TEMP\flagguard-bundle.tar.gz"
if (Test-Path $bundlePath) { Remove-Item $bundlePath -Force }
tar --exclude="node_modules" --exclude=".next" --exclude=".git" --exclude=".flagguard-data" --exclude="*.pem" -czf $bundlePath -C $ProjectDir .

Write-Host "Waiting for SSH on $publicIp..." -ForegroundColor Yellow
$sshReady = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 5
  $ErrorActionPreference = "Continue"
  $out = ssh -i $keyFile -o StrictHostKeyChecking=no -o ConnectTimeout=5 "ubuntu@${publicIp}" "echo ready" 2>$null
  $sshExit = $LASTEXITCODE
  $ErrorActionPreference = $prevPref
  if ($sshExit -eq 0 -and $out -eq "ready") {
    $sshReady = $true
    break
  }
}
if (-not $sshReady) {
  throw "Timed out waiting for SSH on $publicIp"
}

Write-Host "6. Uploading FlagGuard project to EC2 & starting stack..." -ForegroundColor Cyan
scp -i $keyFile -o StrictHostKeyChecking=no $bundlePath "ubuntu@${publicIp}:/tmp/flagguard-bundle.tar.gz"

$remoteTemplate = @'
set -e
sudo mkdir -p /opt/flagguard && sudo chown ubuntu:ubuntu /opt/flagguard
tar -xzf /tmp/flagguard-bundle.tar.gz -C /opt/flagguard
cd /opt/flagguard
PG_PASS=$(openssl rand -hex 16)
DJ_SECRET=$(openssl rand -hex 32)
WH_SECRET=$(openssl rand -hex 32)
HOOK_SECRET=$(openssl rand -hex 24)
ALERT_SECRET=$(openssl rand -hex 24)
SESS_SECRET=$(openssl rand -hex 32)
ADMIN_PASS=$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 20)
API_KEY=$(openssl rand -hex 24)
DEMO_FS_PASS=$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9!#' | head -c 18)

cat <<EOF > .env
FLAGSMITH_PUBLIC_URL=http://__PUBLIC_IP__:8000
FLAGSMITH_DOMAIN=__PUBLIC_IP__:8000
DJANGO_ALLOWED_HOSTS=__PUBLIC_IP__,localhost,127.0.0.1,flagsmith
POSTGRES_PASSWORD=${PG_PASS}
DJANGO_SECRET_KEY=${DJ_SECRET}
WAREHOUSE_CREDENTIALS_SECRET=${WH_SECRET}
FLAGGUARD_WEBHOOK_SECRET=${HOOK_SECRET}
FLAGGUARD_ALERT_SECRET=${ALERT_SECRET}
FLAGGUARD_SESSION_SECRET=${SESS_SECRET}
FLAGGUARD_ADMIN_PASSWORD=${ADMIN_PASS}
FLAGGUARD_API_KEY=${API_KEY}
DEMO_ADMIN_PASSWORD=${DEMO_FS_PASS}
ALLOW_REGISTRATION_WITHOUT_INVITE=true
PREVENT_SIGNUP=false
AWS_REGION=__REGION__
EOF

echo 'Waiting for Docker daemon...'
for i in {1..40}; do
  if docker info >/dev/null 2>&1; then break; fi
  sleep 3
done
docker compose down -v --remove-orphans || true
docker compose up -d --build
sed -i 's/ALLOW_REGISTRATION_WITHOUT_INVITE=true/ALLOW_REGISTRATION_WITHOUT_INVITE=false/' .env
sed -i 's/PREVENT_SIGNUP=false/PREVENT_SIGNUP=true/' .env
docker compose up -d flagsmith flagsmith-task-processor
echo "=== GENERATED CREDENTIALS (SAVE THESE) ==="
echo "FLAGGUARD_ADMIN_PASSWORD=${ADMIN_PASS}"
echo "FLAGGUARD_API_KEY=${API_KEY}"
echo "FLAGGUARD_ALERT_SECRET=${ALERT_SECRET}"
echo "FLAGSMITH_DEMO_PASS=${DEMO_FS_PASS}"
'@
$remoteScript = $remoteTemplate.Replace('__PUBLIC_IP__', $publicIp).Replace('__REGION__', $Region)
$remoteB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($remoteScript.Replace("`r`n", "`n")))
ssh -i $keyFile -o StrictHostKeyChecking=no "ubuntu@${publicIp}" "echo $remoteB64 | base64 -d | bash"

Write-Host ""
Write-Host "=========================================" -ForegroundColor Green
Write-Host "FlagGuard Live Demo Deployed on AWS EC2!" -ForegroundColor Green
Write-Host "Instance ID:   $instanceId" -ForegroundColor White
Write-Host "FlagGuard UI:  http://${publicIp}:3000" -ForegroundColor White
Write-Host "Flagsmith UI:  http://${publicIp}:8000" -ForegroundColor White
Write-Host "=========================================" -ForegroundColor Green
