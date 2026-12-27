#!/usr/bin/env bash
# Copies the worker's source to the droplet, builds it there and restarts it.
#   deploy/digitalocean/deploy.sh root@DROPLET_IP
# Running jobs get 45 s to finish, then go back to the queue.
set -euo pipefail
host="${1:?usage: deploy.sh root@DROPLET_IP}"
cd "$(dirname "$0")/../.."

# Only what worker/Dockerfile needs. Local env files never leave this machine.
rsync -azR --delete --exclude '*.local' --exclude '.env' --exclude 'worker.env' --exclude 'strategy.env' \
  .dockerignore worker supabase/functions/_shared supabase/functions/extract-website deploy/digitalocean \
  "$host:/opt/gtmhero/"

ssh "$host" 'set -e
cd /opt/gtmhero/deploy/digitalocean
test -f worker.env || { echo "Missing worker.env. Copy worker.env.example and fill it in."; exit 1; }
test -f strategy.env || { echo "Missing strategy.env. Copy strategy.env.example and fill it in."; exit 1; }
chmod 600 worker.env strategy.env
docker compose up -d --build
sleep 5
docker compose ps
docker compose logs --tail 20
curl -fsS http://127.0.0.1:8790/health && echo " strategy service is up"'
