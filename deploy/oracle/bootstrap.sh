#!/usr/bin/env bash
# One-time OS setup for the gtmhero Oracle Cloud Always Free VM (Ubuntu 24.04, aarch64).
# Run as the default `ubuntu` user:  bash bootstrap.sh
# Idempotent: safe to re-run.
set -euo pipefail

echo "== packages"
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get upgrade -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y \
  docker.io docker-compose-v2 git unattended-upgrades fail2ban netfilter-persistent \
  iptables-persistent postgresql-client jq openssl

echo "== firewall: Oracle's Ubuntu image rejects everything but 22 in iptables, open 80/443"
for port in 80 443; do
  if ! sudo iptables -C INPUT -p tcp --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null; then
    # insert before Oracle's catch-all REJECT rule
    sudo iptables -I INPUT 6 -p tcp --dport "$port" -m state --state NEW -j ACCEPT
  fi
done
sudo netfilter-persistent save

echo "== ssh: key-only login"
sudo sed -i -E 's/^#?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo sed -i -E 's/^#?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
sudo systemctl reload ssh

echo "== automatic security updates, fail2ban"
sudo dpkg-reconfigure -f noninteractive unattended-upgrades
sudo systemctl enable --now fail2ban

echo "== 4 GB swap"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 4G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
fi

echo "== docker"
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"

echo "== app dir"
sudo mkdir -p /opt/gtmhero /opt/supabase
sudo chown "$USER":"$USER" /opt/gtmhero /opt/supabase

echo "done. Log out and back in so the docker group applies."
