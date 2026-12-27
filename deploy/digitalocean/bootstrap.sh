#!/usr/bin/env bash
# One-time setup of a NEW, dedicated worker droplet (Ubuntu 24.04). Run as root. Safe to re-run.
# Do NOT run on a droplet shared with other apps: it changes the firewall and SSH login.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update -y
apt-get install -y docker.io docker-compose-v2 docker-buildx rsync ufw unattended-upgrades
systemctl enable --now docker

# The worker needs no inbound traffic: SSH only.
ufw allow OpenSSH
ufw --force enable

# Key-only SSH. First value wins in sshd, so this file must sort before cloud-init's.
printf 'PasswordAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/00-gtmhero.conf
sshd -t
systemctl reload ssh

if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

mkdir -p /opt/gtmhero
echo "bootstrap done"
