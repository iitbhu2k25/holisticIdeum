#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yml"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-$(basename "$SCRIPT_DIR" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')}"

echo "Stopping and removing holistic docker-compose containers, networks, volumes, and local images..."
docker compose -f "$COMPOSE_FILE" down --volumes --rmi local --remove-orphans

PROJECT_CONTAINERS="$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_NAME")"
if [ -n "$PROJECT_CONTAINERS" ]; then
  echo "Removing remaining containers for project '$PROJECT_NAME'..."
  docker rm -f $PROJECT_CONTAINERS
fi

PROJECT_VOLUMES="$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT_NAME")"
if [ -n "$PROJECT_VOLUMES" ]; then
  echo "Removing remaining volumes for project '$PROJECT_NAME'..."
  docker volume rm -f $PROJECT_VOLUMES
fi

PROJECT_NETWORKS="$(docker network ls -q --filter "label=com.docker.compose.project=$PROJECT_NAME")"
if [ -n "$PROJECT_NETWORKS" ]; then
  echo "Removing remaining networks for project '$PROJECT_NAME'..."
  docker network rm $PROJECT_NETWORKS
fi

# Only prune build cache if a project-dedicated buildx builder exists (never touch the shared default builder).
if docker buildx inspect "$PROJECT_NAME" >/dev/null 2>&1; then
  echo "Pruning build cache for dedicated builder '$PROJECT_NAME'..."
  docker builder prune --builder "$PROJECT_NAME" -af
fi

echo "Holistic-only Docker cleanup completed!"
