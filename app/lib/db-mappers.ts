import type {
  Waypoint as DbWaypoint,
  Edge as DbEdge,
  Tour as DbTour,
  TourWaypoint as DbTourWaypoint,
} from "../generated/prisma/client";
import type {
  Waypoint,
  WaypointEdge,
  Tour,
  TourStop,
  WaypointType,
} from "./types";

export function toWaypoint(row: DbWaypoint): Waypoint {
  return {
    id: row.id,
    origin: row.origin ?? undefined,
    label: row.label,
    // SQLite stores WaypointType as a plain string; safe to cast because only valid union values are written.
    type: row.type as WaypointType,
    description: row.description ?? undefined,
    notes: row.notes ?? undefined,
    filePath: row.filePath ?? undefined,
    author: row.author ?? undefined,
    updatedAt: row.updatedAt?.toISOString(),
    position: { x: row.posX, y: row.posY },
  };
}

export function toEdge(row: DbEdge): WaypointEdge {
  return {
    id: row.id,
    origin: row.origin ?? undefined,
    source: row.source,
    target: row.target,
    label: row.label ?? undefined,
  };
}

export function toTour(row: DbTour & { waypoints: DbTourWaypoint[] }): Tour {
  const sorted = [...row.waypoints].sort((a, b) => a.order - b.order);
  return {
    id: row.id,
    origin: row.origin ?? undefined,
    name: row.name,
    description: row.description,
    ...(row.author ? { author: row.author } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    stops: sorted.map((tw): TourStop => ({
      waypointId: tw.waypointId,
      ...(tw.narrative ? { narrative: tw.narrative } : {}),
    })),
  };
}
