import { createHash } from 'node:crypto';
import type { Prisma } from '@/app/generated/prisma/client';
import type { ImportPreview, MapData } from './import-map';

type ImportDatabase = Pick<Prisma.TransactionClient, 'waypoint' | 'edge' | 'tour' | 'tourWaypoint'>;
type Existing = { id: string; origin: string | null };
type SourceItem = { id: string; origin?: string };

export class InvalidImportOrigin extends Error {}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function sources<T extends SourceItem>(items: T[], kind: string, legacyHash: string) {
  const seen = new Set<string>();
  return items.map(item => {
    const origin = item.origin ?? `legacy:${legacyHash}:${kind}:${item.id}`;
    if (seen.has(origin)) throw new InvalidImportOrigin(`Duplicate ${kind} origin in the backup.`);
    seen.add(origin);
    return { ...item, origin };
  });
}

function matches(items: { origin: string }[], existing: Existing[]) {
  const byOrigin = new Map(existing.flatMap(item => item.origin ? [[item.origin, item.id] as const] : []));
  return new Map(items.flatMap(item => {
    const id = byOrigin.get(item.origin);
    return id ? [[item.origin, id] as const] : [];
  }));
}

export async function planImport(db: ImportDatabase, data: MapData) {
  const hash = digest(JSON.stringify(data));
  const source = {
    waypoints: sources(data.waypoints, 'waypoint', hash),
    edges: sources(data.edges, 'edge', hash),
    tours: sources(data.tours, 'tour', hash),
  };
  const [waypoints, edges, tours, stops] = await Promise.all([
    db.waypoint.findMany({ select: { id: true, origin: true, posX: true } }),
    db.edge.findMany({ select: { id: true, origin: true } }),
    db.tour.findMany({ select: { id: true, origin: true } }),
    db.tourWaypoint.count(),
  ]);
  const found = {
    waypoints: matches(source.waypoints, waypoints),
    edges: matches(source.edges, edges),
    tours: matches(source.tours, tours),
  };
  const counts = (items: { origin: string }[], foundItems: Map<string, string>) => ({
    add: items.length - foundItems.size, skip: foundItems.size,
  });
  const preview: ImportPreview = {
    token: digest(JSON.stringify({
      hash, waypoints: [...found.waypoints], edges: [...found.edges], tours: [...found.tours],
    })),
    waypoints: counts(source.waypoints, found.waypoints),
    edges: counts(source.edges, found.edges),
    tours: counts(source.tours, found.tours),
    legacy: [...data.waypoints, ...data.edges, ...data.tours].some(item => !item.origin),
  };
  return { source, found, preview, waypoints, merging: !!(waypoints.length || edges.length || tours.length || stops) };
}
