import type { WebSocket } from "ws";

const clients = new Map<string, Set<WebSocket>>();

export function addRealtimeClient(key: string, socket: WebSocket) {
  const set = clients.get(key) ?? new Set<WebSocket>();
  set.add(socket);
  clients.set(key, set);
  socket.once("close", () => {
    set.delete(socket);
    if (!set.size) clients.delete(key);
  });
}

export function publishRealtime(principal: string, id: string, event: unknown) {
  const key = `${principal}:${id}`;
  for (const socket of clients.get(key) ?? []) {
    if (socket.readyState === 1) socket.send(JSON.stringify(event));
  }
}
