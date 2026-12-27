# gtmhero generation worker. Build from the repo root:
#   docker build -f worker/Dockerfile -t gtmhero-worker .
# Env comes from the container (see worker/.env.example and worker/docker-compose.worker.yml).
FROM denoland/deno:2.5.6
WORKDIR /app
COPY --chown=deno:deno supabase/functions/_shared supabase/functions/_shared
COPY --chown=deno:deno supabase/functions/extract-website supabase/functions/extract-website
COPY --chown=deno:deno worker worker
WORKDIR /app/worker
# Cache deps as the runtime user so DENO_DIR/lockfile stay writable by it.
USER deno
RUN deno cache main.ts strategy/main.ts
CMD ["deno", "run", "--allow-net", "--allow-env", "main.ts"]
