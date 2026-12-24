import {
  WAYPOINT_TYPES,
  type Tour,
  type Waypoint,
  type WaypointEdge,
} from "./types";

export interface MapData {
  waypoints: Waypoint[];
  edges: WaypointEdge[];
  tours: Tour[];
}

export interface ImportPreview {
  token: string;
  waypoints: { add: number; skip: number };
  edges: { add: number; skip: number };
  tours: { add: number; skip: number };
  tourChanges: ImportTourChange[];
  legacy: boolean;
}

export interface ImportTourVersion {
  name: string;
  description: string;
  author: string;
  stops: {
    waypointId: string;
    label: string;
    narrative: string;
    isNew: boolean;
  }[];
}

export interface ImportTourChange {
  sourceId: string;
  current: ImportTourVersion;
  backup: ImportTourVersion;
}

export class ImportPreviewChanged extends Error {}

function object(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${where} must be an object.`);
  return value as Record<string, unknown>;
}

function array(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${where} must be an array.`);
  return value;
}

function required(value: unknown, where: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${where} must be a non-empty string.`);
  return value;
}

function optional(value: unknown, where: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${where} must be a string.`);
  return value;
}

function timestamp(value: unknown, where: string): string | undefined {
  const result = optional(value, where);
  if (
    result !== undefined &&
    (!result.trim() || Number.isNaN(Date.parse(result)))
  ) {
    throw new Error(`${where} must be a valid date.`);
  }
  return result;
}

function unique(ids: string[], kind: string) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`Duplicate ${kind} ID: ${id}`);
    seen.add(id);
  }
}

export function parseMapData(value: unknown): MapData {
  const root = object(value, "The file");
  const waypoints = array(root.waypoints, "waypoints").map(
    (item, index): Waypoint => {
      const where = `Waypoint ${index + 1}`;
      const w = object(item, where);
      const position = object(w.position, `${where} position`);
      const typeName = required(w.type, `${where} type`);
      const type = WAYPOINT_TYPES.find((candidate) => candidate === typeName);
      if (!type) throw new Error(`${where} has an unknown type: ${typeName}`);
      if (
        typeof position.x !== "number" ||
        !Number.isFinite(position.x) ||
        typeof position.y !== "number" ||
        !Number.isFinite(position.y)
      ) {
        throw new Error(`${where} position must have finite x and y numbers.`);
      }
      return {
        id: required(w.id, `${where} ID`),
        origin:
          w.origin == null ? undefined : required(w.origin, `${where} origin`),
        label: required(w.label, `${where} label`),
        type,
        position: { x: position.x, y: position.y },
        description: optional(w.description, `${where} description`),
        notes: optional(w.notes, `${where} notes`),
        filePath: optional(w.filePath, `${where} file path`),
        author: optional(w.author, `${where} author`),
        updatedAt: timestamp(w.updatedAt, `${where} updatedAt`),
      };
    },
  );
  if (waypoints.length === 0)
    throw new Error("The file must contain at least one waypoint.");
  unique(
    waypoints.map((w) => w.id),
    "waypoint",
  );
  const waypointIds = new Set(waypoints.map((w) => w.id));
  const reference = (value: unknown, where: string) => {
    const id = required(value, where);
    if (!waypointIds.has(id))
      throw new Error(`${where} refers to missing waypoint ${id}.`);
    return id;
  };
  const edges = array(root.edges, "edges").map((item, index): WaypointEdge => {
    const where = `Edge ${index + 1}`;
    const e = object(item, where);
    return {
      id: required(e.id, `${where} ID`),
      origin:
        e.origin == null ? undefined : required(e.origin, `${where} origin`),
      source: reference(e.source, `${where} source`),
      target: reference(e.target, `${where} target`),
      label: optional(e.label, `${where} label`),
    };
  });
  unique(
    edges.map((e) => e.id),
    "edge",
  );
  const tours = array(root.tours, "tours").map((item, index): Tour => {
    const where = `Tour ${index + 1}`;
    const t = object(item, where);
    return {
      id: required(t.id, `${where} ID`),
      origin:
        t.origin == null ? undefined : required(t.origin, `${where} origin`),
      name: required(t.name, `${where} name`),
      description: optional(t.description, `${where} description`) ?? "",
      author: optional(t.author, `${where} author`),
      createdAt: timestamp(t.createdAt, `${where} createdAt`),
      updatedAt: timestamp(t.updatedAt, `${where} updatedAt`),
      stops: array(t.stops, `${where} stops`).map((item, stopIndex) => {
        const stopWhere = `${where} stop ${stopIndex + 1}`;
        const stop = object(item, stopWhere);
        return {
          waypointId: reference(stop.waypointId, `${stopWhere} waypoint`),
          narrative: optional(stop.narrative, `${stopWhere} narrative`),
        };
      }),
    };
  });
  unique(
    tours.map((t) => t.id),
    "tour",
  );
  for (const [kind, items] of [
    ["waypoint", waypoints],
    ["edge", edges],
    ["tour", tours],
  ] as const) {
    unique(
      items.flatMap((item) => (item.origin ? [item.origin] : [])),
      `${kind} origin`,
    );
  }
  return { waypoints, edges, tours };
}
