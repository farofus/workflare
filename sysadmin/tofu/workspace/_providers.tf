terraform {
  required_version = "~> 1"

  backend "s3" {
    bucket       = "bbox-terraform"
    key          = "peleteiro/workflare/tofu.tfstate"
    region       = "us-east-2"
    use_lockfile = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.22"
    }
    cloudflareext = {
      source  = "registry.terraform.io/kenchan0130/cloudflareext"
      version = "~> 0.1"
    }
    migadu = {
      source  = "metio/migadu"
      version = ">= 2025.0.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "aws" {
  region = "us-east-2"
}

provider "cloudflare" {}

provider "cloudflareext" {
  account_id = var.cloudflare_account_id
}

provider "migadu" {}
