import { createHash } from "node:crypto";
import type { Prisma } from "@/app/generated/prisma/client";
import { toTour } from "./db-mappers";
import type { ImportPreview, ImportTourVersion, MapData } from "./import-map";

type ImportDatabase = Pick<
  Prisma.TransactionClient,
  "waypoint" | "edge" | "tour" | "tourWaypoint"
>;
type Existing = { id: string; origin: string | null };
type SourceItem = { id: string; origin?: string };

export class InvalidImportOrigin extends Error {}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function sources<T extends SourceItem>(
  items: T[],
  kind: string,
  legacyHash: string,
) {
  const seen = new Set<string>();
  return items.map((item) => {
    const origin = item.origin ?? `legacy:${legacyHash}:${kind}:${item.id}`;
    if (seen.has(origin))
      throw new InvalidImportOrigin(`Duplicate ${kind} origin in the backup.`);
    seen.add(origin);
    return { ...item, origin };
  });
}

function matches(items: { origin: string }[], existing: Existing[]) {
  const byOrigin = new Map(
    existing.flatMap((item) =>
      item.origin ? [[item.origin, item.id] as const] : [],
    ),
  );
  return new Map(
    items.flatMap((item) => {
      const id = byOrigin.get(item.origin);
      return id ? [[item.origin, id] as const] : [];
    }),
  );
}

export async function planImport(db: ImportDatabase, data: MapData) {
  const hash = digest(JSON.stringify(data));
  const source = {
    waypoints: sources(data.waypoints, "waypoint", hash),
    edges: sources(data.edges, "edge", hash),
    tours: sources(data.tours, "tour", hash),
  };
  const [waypoints, edges, tours, stops] = await Promise.all([
    db.waypoint.findMany({
      select: { id: true, origin: true, posX: true, label: true },
    }),
    db.edge.findMany({ select: { id: true, origin: true } }),
    db.tour.findMany({ include: { waypoints: true } }),
    db.tourWaypoint.count(),
  ]);
  const found = {
    waypoints: matches(source.waypoints, waypoints),
    edges: matches(source.edges, edges),
    tours: matches(source.tours, tours),
  };
  const counts = (
    items: { origin: string }[],
    foundItems: Map<string, string>,
  ) => ({
    add: items.length - foundItems.size,
    skip: foundItems.size,
  });
  const localLabels = new Map(waypoints.map((w) => [w.id, w.label]));
  const sourceWaypoints = new Map(source.waypoints.map((w) => [w.id, w]));
  const localTours = new Map(tours.map((t) => [t.id, t]));
  const tourChanges = source.tours.flatMap((tour) => {
    const localId = found.tours.get(tour.origin);
    const row = localId ? localTours.get(localId) : undefined;
    if (!row) return [];
    const currentTour = toTour(row);
    const current: ImportTourVersion = {
      name: currentTour.name,
      description: currentTour.description,
      author: currentTour.author ?? "",
      stops: currentTour.stops.map((stop) => ({
        waypointId: stop.waypointId,
        label:
          localLabels.get(stop.waypointId) ??
          `Missing waypoint (${stop.waypointId})`,
        narrative: stop.narrative ?? "",
        isNew: false,
      })),
    };
    const backup: ImportTourVersion = {
      name: tour.name,
      description: tour.description,
      author: tour.author ?? "",
      stops: tour.stops.map((stop) => {
        const waypoint = sourceWaypoints.get(stop.waypointId);
        if (!waypoint)
          throw new Error(`Missing imported waypoint: ${stop.waypointId}`);
        const matchedId = found.waypoints.get(waypoint.origin);
        return {
          waypointId: matchedId ?? waypoint.id,
          label: waypoint.label,
          narrative: stop.narrative ?? "",
          isNew: !matchedId,
        };
      }),
    };
    const content = (version: ImportTourVersion) => ({
      name: version.name,
      description: version.description,
      author: version.author,
      stops: version.stops.map(({ waypointId, narrative, isNew }) => ({
        waypointId,
        narrative,
        isNew,
      })),
    });
    if (JSON.stringify(content(current)) === JSON.stringify(content(backup)))
      return [];
    return [
      {
        sourceId: tour.id,
        current,
        backup,
        updatedAt: row.updatedAt.toISOString(),
      },
    ];
  });
  const preview: ImportPreview = {
    token: digest(
      JSON.stringify({
        hash,
        waypoints: [...found.waypoints],
        edges: [...found.edges],
        tours: [...found.tours],
        tourChanges,
      }),
    ),
    waypoints: counts(source.waypoints, found.waypoints),
    edges: counts(source.edges, found.edges),
    tours: counts(source.tours, found.tours),
    tourChanges: tourChanges.map(({ sourceId, current, backup }) => ({
      sourceId,
      current,
      backup,
    })),
    legacy: [...data.waypoints, ...data.edges, ...data.tours].some(
      (item) => !item.origin,
    ),
  };
  return {
    source,
    found,
    preview,
    waypoints,
    merging: !!(waypoints.length || edges.length || tours.length || stops),
  };
}
