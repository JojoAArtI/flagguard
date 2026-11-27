param(
  [string]$Region = "ap-south-1",
  [string]$InstanceId = "",
  [string]$PublicIp = "",
  [string]$AlertSecret = "",
  [string]$FlagsmithEnvKey = ""
)

$ErrorActionPreference = "Stop"
$prevPref = $ErrorActionPreference

if (-not $InstanceId -or -not $PublicIp) {
  throw "Usage: .\provision-aws-native.ps1 -Region ap-south-1 -InstanceId <EC2_INSTANCE_ID> -PublicIp <EC2_PUBLIC_IP> [-FlagsmithEnvKey <ENV_KEY>]"
}

function Invoke-Aws([string]$Desc, [scriptblock]$Cmd) {
  $res = & $Cmd
  if ($LASTEXITCODE -ne 0) { throw "AWS step '$Desc' failed ($LASTEXITCODE)" }
  return $res
}

$accountId = Invoke-Aws "get-caller-identity" { aws sts get-caller-identity --query Account --output text }
Write-Host "Account: $accountId | Region: $Region" -ForegroundColor Cyan

# 1. Create DynamoDB Edge Cache Table
$tableName = "flagguard-edge-cache"
$ErrorActionPreference = "Continue"
aws dynamodb describe-table --region $Region --table-name $tableName 2>$null | Out-Null
$tblExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref

if ($tblExit -ne 0) {
  Write-Host "1. Creating DynamoDB table '$tableName'..." -ForegroundColor Cyan
  Invoke-Aws "create-table" {
    aws dynamodb create-table --region $Region --table-name $tableName `
      --attribute-definitions AttributeName=env_key,AttributeType=S AttributeName=feature_name,AttributeType=S `
      --key-schema AttributeName=env_key,KeyType=HASH AttributeName=feature_name,KeyType=RANGE `
      --billing-mode PAY_PER_REQUEST | Out-Null
  }
  aws dynamodb wait table-exists --region $Region --table-name $tableName
} else {
  Write-Host "1. Reusing DynamoDB table '$tableName'" -ForegroundColor Cyan
}

# 2. Create EventBridge Custom Event Bus
$busName = "flagguard-events"
$ErrorActionPreference = "Continue"
aws events describe-event-bus --region $Region --name $busName 2>$null | Out-Null
$busExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref
if ($busExit -ne 0) {
  Write-Host "2. Creating EventBridge bus '$busName'..." -ForegroundColor Cyan
  Invoke-Aws "create-event-bus" { aws events create-event-bus --region $Region --name $busName | Out-Null }
} else {
  Write-Host "2. Reusing EventBridge bus '$busName'" -ForegroundColor Cyan
}

# 3. Create SNS Topic for CloudWatch Alarm -> FlagGuard Rollback Webhooks
Write-Host "3. Ensuring SNS Topic 'flagguard-rollbacks'..." -ForegroundColor Cyan
$snsArn = Invoke-Aws "create-topic" { aws sns create-topic --region $Region --name flagguard-rollbacks --query TopicArn --output text }
Write-Host "   SNS ARN: $snsArn" -ForegroundColor Gray

# 4. Create IAM Role & Instance Profile for EC2 (FlagGuard Control Plane)
$ec2Role = "FlagGuardEC2Role"
$ec2Profile = "FlagGuardEC2Profile"
$ec2Trust = '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
$ec2Policy = @"
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:PutItem", "dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Scan", "dynamodb:Query", "dynamodb:DescribeTable"
      ],
      "Resource": "arn:aws:dynamodb:${Region}:${accountId}:table/${tableName}"
    },
    {
      "Effect": "Allow",
      "Action": [
        "cloudwatch:GetMetricData", "cloudwatch:GetMetricStatistics", "cloudwatch:ListMetrics",
        "cloudwatch:PutMetricAlarm", "cloudwatch:DescribeAlarms", "cloudwatch:DeleteAlarms", "cloudwatch:PutMetricData"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["sns:ListTopics", "sns:Subscribe", "sns:ListSubscriptionsByTopic", "sns:Publish"],
      "Resource": "arn:aws:sns:${Region}:${accountId}:flagguard-*"
    },
    {
      "Effect": "Allow",
      "Action": ["lambda:ListFunctions", "lambda:GetFunction", "lambda:GetFunctionUrlConfig", "lambda:InvokeFunction"],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["ecs:ListClusters", "ecs:ListServices", "ecs:DescribeServices"],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["events:PutEvents"],
      "Resource": "arn:aws:events:${Region}:${accountId}:event-bus/${busName}"
    }
  ]
}
"@

$ErrorActionPreference = "Continue"
aws iam get-role --role-name $ec2Role 2>$null | Out-Null
$roleExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref
if ($roleExit -ne 0) {
  Write-Host "4. Creating IAM Role '$ec2Role'..." -ForegroundColor Cyan
  $trustFile = "$env:TEMP\ec2-trust.json"
  [System.IO.File]::WriteAllText($trustFile, $ec2Trust, [System.Text.UTF8Encoding]::new($false))
  Invoke-Aws "create-role ec2" { aws iam create-role --role-name $ec2Role --assume-role-policy-document "file://$trustFile" | Out-Null }
}
$policyFile = "$env:TEMP\ec2-policy.json"
[System.IO.File]::WriteAllText($policyFile, $ec2Policy, [System.Text.UTF8Encoding]::new($false))
Invoke-Aws "put-role-policy ec2" { aws iam put-role-policy --role-name $ec2Role --policy-name FlagGuardControlPlanePolicy --policy-document "file://$policyFile" | Out-Null }

$ErrorActionPreference = "Continue"
aws iam get-instance-profile --instance-profile-name $ec2Profile 2>$null | Out-Null
$profExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref
if ($profExit -ne 0) {
  Invoke-Aws "create-instance-profile" { aws iam create-instance-profile --instance-profile-name $ec2Profile | Out-Null }
  Invoke-Aws "add-role-to-instance-profile" { aws iam add-role-to-instance-profile --instance-profile-name $ec2Profile --role-name $ec2Role | Out-Null }
  Start-Sleep -Seconds 10
}

$ErrorActionPreference = "Continue"
$existingAssoc = aws ec2 describe-iam-instance-profile-associations --region $Region --filters "Name=instance-id,Values=$InstanceId" --query "IamInstanceProfileAssociations[0].AssociationId" --output text 2>$null
$ErrorActionPreference = $prevPref
if (-not $existingAssoc -or $existingAssoc -eq "None") {
  Write-Host "   Attaching instance profile '$ec2Profile' to EC2 $InstanceId..." -ForegroundColor Cyan
  Invoke-Aws "associate-iam-instance-profile" { aws ec2 associate-iam-instance-profile --region $Region --instance-id $InstanceId --iam-instance-profile "Name=$ec2Profile" | Out-Null }
}

# 5. Create IAM Role for FlagShop Lambda
$lmbRole = "FlagShopLambdaRole"
$lmbTrust = '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
$lmbPolicy = @"
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:Scan"],
      "Resource": "arn:aws:dynamodb:${Region}:${accountId}:table/${tableName}"
    },
    {
      "Effect": "Allow",
      "Action": ["cloudwatch:PutMetricData"],
      "Resource": "*"
    }
  ]
}
"@
$ErrorActionPreference = "Continue"
aws iam get-role --role-name $lmbRole 2>$null | Out-Null
$lmbRoleExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref
if ($lmbRoleExit -ne 0) {
  Write-Host "5. Creating IAM Role '$lmbRole'..." -ForegroundColor Cyan
  $ltFile = "$env:TEMP\lmb-trust.json"
  [System.IO.File]::WriteAllText($ltFile, $lmbTrust, [System.Text.UTF8Encoding]::new($false))
  Invoke-Aws "create-role lambda" { aws iam create-role --role-name $lmbRole --assume-role-policy-document "file://$ltFile" | Out-Null }
  Invoke-Aws "attach basic exec" { aws iam attach-role-policy --role-name $lmbRole --policy-arn "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole" | Out-Null }
  Start-Sleep -Seconds 8
}
$lpFile = "$env:TEMP\lmb-policy.json"
[System.IO.File]::WriteAllText($lpFile, $lmbPolicy, [System.Text.UTF8Encoding]::new($false))
Invoke-Aws "put-role-policy lambda" { aws iam put-role-policy --role-name $lmbRole --policy-name FlagShopEdgePolicy --policy-document "file://$lpFile" | Out-Null }
$lmbRoleArn = "arn:aws:iam::${accountId}:role/${lmbRole}"

# 6. Package & Deploy FlagShop Lambda Function
Write-Host "6. Packaging & deploying AWS Lambda 'flagshop-checkout-prod'..." -ForegroundColor Cyan
$lmbDir = (Resolve-Path "$PSScriptRoot\..\..\lambda\flagshop-checkout").Path
$zipPath = "$env:TEMP\flagshop-checkout-lambda.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path "$lmbDir\index.mjs", "$lmbDir\package.json" -DestinationPath $zipPath -Force

$fnName = "flagshop-checkout-prod"
$ErrorActionPreference = "Continue"
aws lambda get-function --region $Region --function-name $fnName 2>$null | Out-Null
$fnExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref

$envVars = "Variables={FLAGGUARD_EDGE_TABLE=$tableName,FLAGSMITH_ENV_KEY=$FlagsmithEnvKey,FLAGSMITH_API_URL=http://${PublicIp}:8000/api/v1}"
if ($fnExit -ne 0) {
  Invoke-Aws "create-function" {
    aws lambda create-function --region $Region --function-name $fnName `
      --runtime nodejs22.x --role $lmbRoleArn --handler index.handler `
      --zip-file "fileb://$zipPath" --timeout 10 --memory-size 256 `
      --environment $envVars | Out-Null
  }
} else {
  Invoke-Aws "update-function-code" { aws lambda update-function-code --region $Region --function-name $fnName --zip-file "fileb://$zipPath" | Out-Null }
  aws lambda wait function-updated --region $Region --function-name $fnName
  Invoke-Aws "update-function-config" { aws lambda update-function-configuration --region $Region --function-name $fnName --environment $envVars | Out-Null }
}

# Create public Function URL for external observability / direct invocation
$ErrorActionPreference = "Continue"
$fnUrl = aws lambda get-function-url-config --region $Region --function-name $fnName --query FunctionUrl --output text 2>$null
$urlExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref
if ($urlExit -ne 0 -or -not $fnUrl -or $fnUrl -eq "None") {
  $fnUrl = Invoke-Aws "create-function-url-config" {
    aws lambda create-function-url-config --region $Region --function-name $fnName --auth-type NONE --query FunctionUrl --output text
  }
  $ErrorActionPreference = "Continue"
  aws lambda add-permission --region $Region --function-name $fnName --statement-id FunctionURLAllowPublicAccess --action lambda:InvokeFunctionUrl --principal "*" --function-url-auth-type NONE 2>$null | Out-Null
  aws lambda add-permission --region $Region --function-name $fnName --statement-id FunctionURLAllowPublicInvoke --action lambda:InvokeFunction --principal "*" --invoked-via-function-url 2>$null | Out-Null
  $ErrorActionPreference = $prevPref
}

Write-Host ""
Write-Host "=== AWS NATIVE INFRASTRUCTURE READY ===" -ForegroundColor Green
Write-Host "DynamoDB Table:   $tableName"
Write-Host "EventBridge Bus:  $busName"
Write-Host "SNS Topic ARN:    $snsArn"
Write-Host "Lambda Function:  $fnName"
Write-Host "Lambda URL:       $fnUrl"
