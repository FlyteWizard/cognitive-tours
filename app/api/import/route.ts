import { randomUUID } from 'node:crypto';
import { prisma } from '@/app/lib/db';
import { toEdge, toTour, toWaypoint } from '@/app/lib/db-mappers';
import { requireEditPasscode } from '@/app/lib/edit-passcode';
import { parseMapData } from '@/app/lib/import-map';

class InvalidPlacement extends Error {}

export async function POST(request: Request) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;

  let data;
  try {
    data = parseMapData(await request.json());
  } catch (error) {
    const message = error instanceof SyntaxError ? 'The file is not valid JSON.' :
      error instanceof Error ? error.message : 'Invalid map data.';
    return Response.json({ error: message }, { status: 400 });
  }

  try {
    const imported = await prisma.$transaction(async tx => {
      const [existingWaypoints, edges, tours, stops] = await Promise.all([
        tx.waypoint.findMany({ select: { posX: true } }),
        tx.edge.count(), tx.tour.count(), tx.tourWaypoint.count(),
      ]);
      const merging = existingWaypoints.length > 0 || edges > 0 || tours > 0 || stops > 0;
      let offsetX = 0;
      if (merging && existingWaypoints.length > 0) {
        const rightmost = existingWaypoints.reduce((max, w) => Math.max(max, w.posX), -Infinity);
        const leftmost = data.waypoints.reduce((min, w) => Math.min(min, w.position.x), Infinity);
        offsetX = rightmost + 300 - leftmost;
        if (!Number.isFinite(offsetX) || data.waypoints.some(w =>
          !Number.isFinite(w.position.x + offsetX) || w.position.x + offsetX <= rightmost
        )) throw new InvalidPlacement();
      }

      const waypointIds = new Map(data.waypoints.map(w => [w.id, merging ? `w-${randomUUID()}` : w.id]));
      const waypointId = (id: string) => {
        const result = waypointIds.get(id);
        if (!result) throw new Error(`Missing imported waypoint: ${id}`);
        return result;
      };
      const newData = {
        waypoints: data.waypoints.map(w => ({
          ...w, id: waypointId(w.id), position: { x: w.position.x + offsetX, y: w.position.y },
        })),
        edges: data.edges.map(e => ({
          ...e, id: merging ? `e-${randomUUID()}` : e.id,
          source: waypointId(e.source), target: waypointId(e.target),
        })),
        tours: data.tours.map(t => ({
          ...t, id: merging ? `t-${randomUUID()}` : t.id,
          stops: t.stops.map(s => ({ ...s, waypointId: waypointId(s.waypointId) })),
        })),
      };

      await tx.waypoint.createMany({ data: newData.waypoints.map(w => ({
        id: w.id, label: w.label, type: w.type, description: w.description ?? null,
        notes: w.notes ?? null, filePath: w.filePath ?? null, posX: w.position.x, posY: w.position.y,
      })) });
      await tx.edge.createMany({ data: newData.edges.map(e => ({
        id: e.id, source: e.source, target: e.target, label: e.label ?? null,
      })) });
      for (const t of newData.tours) {
        await tx.tour.create({ data: {
          id: t.id, name: t.name, description: t.description, author: t.author ?? null,
          createdAt: t.createdAt ? new Date(t.createdAt) : undefined,
          updatedAt: t.updatedAt ? new Date(t.updatedAt) : undefined,
          waypoints: { create: t.stops.map((s, order) => ({
            waypointId: s.waypointId, order, narrative: s.narrative ?? null,
          })) },
        } });
      }
      const [waypointRows, edgeRows, tourRows] = await Promise.all([
        tx.waypoint.findMany({ where: { id: { in: newData.waypoints.map(w => w.id) } } }),
        tx.edge.findMany({ where: { id: { in: newData.edges.map(e => e.id) } } }),
        tx.tour.findMany({
          where: { id: { in: newData.tours.map(t => t.id) } }, include: { waypoints: true },
        }),
      ]);
      return {
        waypoints: waypointRows.map(toWaypoint), edges: edgeRows.map(toEdge), tours: tourRows.map(toTour),
      };
    });
    return Response.json(imported);
  } catch (error) {
    if (error instanceof InvalidPlacement) {
      return Response.json({ error: 'Waypoint positions are too large to place this import safely.' }, { status: 400 });
    }
    console.error('Failed to import map:', error);
    return Response.json({ error: 'Import failed. Nothing was imported.' }, { status: 500 });
  }
}
