import type { Response } from "express";

export type RealtimeEventAction = "create" | "update" | "delete" | "batch";

export interface RealtimeDomainEvent {
  id: string;
  collection: string;
  action: RealtimeEventAction;
  docId?: string | null;
  subcollection?: string | null;
  timestamp: string;
}

type EventListener = (event: RealtimeDomainEvent) => void;

const listeners = new Set<EventListener>();
let sequenceCounter = 0;

export function publishRealtimeDomainEvent(params: {
  collection: string;
  action: RealtimeEventAction;
  docId?: string | null;
  subcollection?: string | null;
}): RealtimeDomainEvent {
  sequenceCounter += 1;
  const event: RealtimeDomainEvent = {
    id: `evt_${Date.now()}_${sequenceCounter}`,
    collection: params.collection,
    action: params.action,
    docId: params.docId ?? null,
    subcollection: params.subcollection ?? null,
    timestamp: new Date().toISOString(),
  };

  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Listener errors never break database writes
    }
  }

  return event;
}

export function subscribeRealtimeDomainEvents(listener: EventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Anexa um cliente Express SSE para receber eventos em tempo real de coleções
 * específicas, substituindo listeners diretos `onSnapshot` do SDK Firestore.
 */
export function attachSseRealtimeClient(params: {
  res: Response;
  allowedCollections: Set<string>;
}): () => void {
  const { res, allowedCollections } = params;

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  res.write(
    `event: connected\ndata: ${JSON.stringify({
      ok: true,
      collections: Array.from(allowedCollections),
      timestamp: new Date().toISOString(),
    })}\n\n`
  );

  const unsubscribe = subscribeRealtimeDomainEvents((event) => {
    if (allowedCollections.size > 0 && !allowedCollections.has(event.collection)) {
      return;
    }
    try {
      res.write(`id: ${event.id}\nevent: domain_change\ndata: ${JSON.stringify(event)}\n\n`);
    } catch {
      // Client disconnected
    }
  });

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25_000);

  return () => {
    clearInterval(heartbeat);
    unsubscribe();
  };
}
