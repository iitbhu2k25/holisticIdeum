"""Real-time workspace synchronization WebSocket endpoint backed by Redis Pub/Sub."""
import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.conf.logging import logger
from app.conf.redis.redis_async_manager import async_redis_manager
from app.conf.ws_config import connection_manager

router = APIRouter()
CHANNEL_PREFIX = "dss_sync:"


@router.websocket("/ws/sync/{room_id}")
async def sync_room(websocket: WebSocket, room_id: str):
    """Broadcast workspace selection / catalog invalidation events across workers and screens."""
    clean_room = "".join(ch for ch in room_id if ch.isalnum() or ch in ("-", "_"))[:64] or "default"
    await websocket.accept()
    await connection_manager.connect(websocket, clean_room)

    pubsub = None
    listener_task = None

    try:
        try:
            pubsub = async_redis_manager.pubsub()
            await pubsub.subscribe(f"{CHANNEL_PREFIX}{clean_room}")

            async def _forward_pubsub():
                async for msg in pubsub.listen():
                    if msg.get("type") != "message":
                        continue
                    raw = msg.get("data")
                    try:
                        payload = json.loads(raw) if isinstance(raw, str) else raw
                        await connection_manager.broadcast(clean_room, payload)
                    except Exception:
                        pass

            listener_task = asyncio.create_task(_forward_pubsub())
        except Exception as exc:
            logger.debug("Redis pubsub unavailable for room %s (%s); using local broadcast", clean_room, exc)
            pubsub = None

        while True:
            text = await websocket.receive_text()
            try:
                payload = json.loads(text)
            except ValueError:
                continue
            if not isinstance(payload, dict) or not payload.get("type"):
                continue
            if payload.get("type") == "PING":
                await websocket.send_json({"type": "PONG"})
                continue

            if pubsub is not None:
                try:
                    await async_redis_manager.publish(f"{CHANNEL_PREFIX}{clean_room}", json.dumps(payload))
                    continue
                except Exception:
                    pass
            await connection_manager.broadcast(clean_room, payload)
    except WebSocketDisconnect:
        pass
    finally:
        if listener_task is not None:
            listener_task.cancel()
        if pubsub is not None:
            try:
                await pubsub.unsubscribe(f"{CHANNEL_PREFIX}{clean_room}")
                await pubsub.aclose()
            except Exception:
                pass
        await connection_manager.disconnect(websocket, clean_room)
