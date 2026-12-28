###############################################################################
# AWS KMS keys + IAM for the SPCX executor.
#
# Apply with YOUR AWS credentials (protocol-admin role).
#
#   terraform init
#   terraform plan -var="account_id=YOUR_ACCOUNT_ID"
#   terraform apply -var="account_id=YOUR_ACCOUNT_ID"
#
# Output: 4 KMS keys + 1 IAM role to attach to the ECS task / EC2 instance running
# the executor.
###############################################################################

terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "account_id" {
  type        = string
  description = "Your AWS account ID. Used in IAM key policies."
}

variable "project" {
  type    = string
  default = "spcx-meme"
}

variable "executor_role_principal" {
  type        = string
  description = "Principal that the executor process runs as. Typically the ECS task role ARN or EC2 instance role ARN."
}

variable "admin_role_arn" {
  type        = string
  description = "the project lead's admin IAM role ARN. Full key admin (rotate, disable, schedule deletion)."
}

provider "aws" {
  region = var.region
}

# -----------------------------------------------------------------------------
# KMS key policy template — admin can do anything, executor can only Sign + GetPublicKey
# -----------------------------------------------------------------------------
locals {
  key_policy_template = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "EnableRootAccountAccess"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${var.account_id}:root" }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        Sid       = "AdminFullAccess"
        Effect    = "Allow"
        Principal = { AWS = var.admin_role_arn }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        Sid       = "ExecutorSignOnly"
        Effect    = "Allow"
        Principal = { AWS = var.executor_role_principal }
        Action    = ["kms:Sign", "kms:GetPublicKey", "kms:DescribeKey"]
        Resource  = "*"
      }
    ]
  })
}

# -----------------------------------------------------------------------------
# Master key (deposits, withdrawals, approveAgent) — most sensitive
# -----------------------------------------------------------------------------
resource "aws_kms_key" "master" {
  description              = "${var.project} HL master: deposits/withdrawals/approveAgent. NEVER export."
  customer_master_key_spec = "ECC_SECG_P256K1"
  key_usage                = "SIGN_VERIFY"
  deletion_window_in_days  = 30
  enable_key_rotation      = false # asymmetric keys cannot rotate; we do this manually
  policy                   = local.key_policy_template
  tags = {
    project = var.project
    role    = "master"
    chain   = "ethereum"
  }
}

resource "aws_kms_alias" "master" {
  name          = "alias/${var.project}-hl-master"
  target_key_id = aws_kms_key.master.id
}

# -----------------------------------------------------------------------------
# Agent key (trading actions only on Hyperliquid)
# -----------------------------------------------------------------------------
resource "aws_kms_key" "agent" {
  description              = "${var.project} HL agent: trade actions only. CANNOT withdraw."
  customer_master_key_spec = "ECC_SECG_P256K1"
  key_usage                = "SIGN_VERIFY"
  deletion_window_in_days  = 7
  policy                   = local.key_policy_template
  tags = {
    project = var.project
    role    = "agent"
  }
}

resource "aws_kms_alias" "agent" {
  name          = "alias/${var.project}-hl-agent"
  target_key_id = aws_kms_key.agent.id
}

# -----------------------------------------------------------------------------
# Keeper key (on-chain sweeps on Ethereum)
# -----------------------------------------------------------------------------
resource "aws_kms_key" "keeper" {
  description              = "${var.project} keeper: sweepTax + TreasuryRouter.sweep on Eth L1"
  customer_master_key_spec = "ECC_SECG_P256K1"
  key_usage                = "SIGN_VERIFY"
  deletion_window_in_days  = 7
  policy                   = local.key_policy_template
  tags = {
    project = var.project
    role    = "keeper"
  }
}

resource "aws_kms_alias" "keeper" {
  name          = "alias/${var.project}-keeper-eth"
  target_key_id = aws_kms_key.keeper.id
}

# -----------------------------------------------------------------------------
# Outputs — feed these to config/config.json
# -----------------------------------------------------------------------------
output "kms_master_key_id" { value = aws_kms_key.master.id }
output "kms_master_arn"    { value = aws_kms_key.master.arn }
output "kms_agent_key_id"  { value = aws_kms_key.agent.id }
output "kms_agent_arn"     { value = aws_kms_key.agent.arn }
output "kms_keeper_key_id" { value = aws_kms_key.keeper.id }
output "kms_keeper_arn"    { value = aws_kms_key.keeper.arn }

# -----------------------------------------------------------------------------
# Output addresses derived from the public keys.
# Run after `terraform apply`:
#   pnpm tsx executor/src/scripts/derive-kms-addresses.ts
# -----------------------------------------------------------------------------
output "address_derivation_hint" {
  value = "Run 'pnpm tsx scripts/derive-kms-addresses.ts' to get the Ethereum addresses for each key."
}
