import { prisma } from '@/app/lib/db';
import { toEdge, toTour, toWaypoint } from '@/app/lib/db-mappers';
import { requireEditPasscode } from '@/app/lib/edit-passcode';
import { parseMapData } from '@/app/lib/import-map';

class MapNotEmpty extends Error {}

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
      const [waypoints, edges, tours, stops] = await Promise.all([
        tx.waypoint.count(), tx.edge.count(), tx.tour.count(), tx.tourWaypoint.count(),
      ]);
      if (waypoints || edges || tours || stops) throw new MapNotEmpty();

      await tx.waypoint.createMany({ data: data.waypoints.map(w => ({
        id: w.id, label: w.label, type: w.type, description: w.description ?? null,
        notes: w.notes ?? null, filePath: w.filePath ?? null, posX: w.position.x, posY: w.position.y,
      })) });
      await tx.edge.createMany({ data: data.edges.map(e => ({
        id: e.id, source: e.source, target: e.target, label: e.label ?? null,
      })) });
      for (const t of data.tours) {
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
        tx.waypoint.findMany(), tx.edge.findMany(), tx.tour.findMany({ include: { waypoints: true } }),
      ]);
      return {
        waypoints: waypointRows.map(toWaypoint), edges: edgeRows.map(toEdge), tours: tourRows.map(toTour),
      };
    });
    return Response.json(imported);
  } catch (error) {
    if (error instanceof MapNotEmpty) {
      return Response.json({ error: 'The map is no longer empty. Nothing was imported.' }, { status: 409 });
    }
    console.error('Failed to import map:', error);
    return Response.json({ error: 'Import failed. Nothing was imported.' }, { status: 500 });
  }
}
