export type LayoutPosition = {
  id: string;
  origin: string | null;
  position: { x: number; y: number };
};

export type LayoutInput = {
  waypoints: {
    id: string;
    origin?: string;
    label: string;
    type: string;
    position: { x: number; y: number };
  }[];
  edges: {
    id: string;
    origin?: string;
    source: string;
    target: string;
    label?: string;
  }[];
  positions: { id: string; position: { x: number; y: number } }[];
};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function position(value: unknown): value is { x: number; y: number } {
  return (
    object(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y)
  );
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function validOrigin(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || validId(value);
}

function uniqueIds(items: { id: string }[]): boolean {
  return new Set(items.map((item) => item.id)).size === items.length;
}

export function parseLayoutInput(value: unknown): LayoutInput {
  if (
    !object(value) ||
    !Array.isArray(value.waypoints) ||
    !Array.isArray(value.edges) ||
    !Array.isArray(value.positions) ||
    value.waypoints.length === 0
  ) {
    throw new Error("Invalid layout.");
  }
  const waypoints = value.waypoints.map((w: unknown) => {
    if (
      !object(w) ||
      !validId(w.id) ||
      !validOrigin(w.origin) ||
      typeof w.label !== "string" ||
      typeof w.type !== "string" ||
      !position(w.position)
    )
      throw new Error("Invalid waypoint in layout.");
    return {
      id: w.id,
      origin: w.origin ?? undefined,
      label: w.label,
      type: w.type,
      position: { x: w.position.x, y: w.position.y },
    };
  });
  const edges = value.edges.map((e: unknown) => {
    if (
      !object(e) ||
      !validId(e.id) ||
      !validOrigin(e.origin) ||
      !validId(e.source) ||
      !validId(e.target) ||
      (e.label !== undefined && e.label !== null && typeof e.label !== "string")
    )
      throw new Error("Invalid connection in layout.");
    return {
      id: e.id,
      origin: e.origin ?? undefined,
      source: e.source,
      target: e.target,
      label: e.label ?? undefined,
    };
  });
  const positions = value.positions.map((p: unknown) => {
    if (!object(p) || !validId(p.id) || !position(p.position))
      throw new Error("Invalid layout position.");
    return { id: p.id, position: { x: p.position.x, y: p.position.y } };
  });
  const waypointIds = new Set(waypoints.map((w) => w.id));
  if (
    !uniqueIds(waypoints) ||
    !uniqueIds(edges) ||
    !uniqueIds(positions) ||
    waypoints.length !== positions.length ||
    positions.some((p) => !waypointIds.has(p.id))
  )
    throw new Error("Layout must contain each waypoint exactly once.");
  return { waypoints, edges, positions };
}

export function parseRecoveryPositions(value: unknown): LayoutPosition[] {
  if (!Array.isArray(value) || value.length === 0)
    throw new Error("Invalid recovery snapshot.");
  const positions = value.map((p: unknown) => {
    if (
      !object(p) ||
      !validId(p.id) ||
      !validOrigin(p.origin) ||
      !position(p.position)
    )
      throw new Error("Invalid recovery snapshot.");
    return {
      id: p.id,
      origin: p.origin ?? null,
      position: { x: p.position.x, y: p.position.y },
    };
  });
  if (!uniqueIds(positions)) throw new Error("Invalid recovery snapshot.");
  return positions;
}
