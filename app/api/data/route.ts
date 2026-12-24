import { prisma } from "@/app/lib/db";
import { toWaypoint, toEdge, toTour } from "@/app/lib/db-mappers";
import {
  INITIAL_WAYPOINTS,
  INITIAL_EDGES,
  INITIAL_TOURS,
} from "@/app/lib/mock-data";

export async function GET() {
  try {
    // Team sites set SEED_ON_EMPTY=false so a new team's database starts empty
    // instead of with the self-documentation map.
    const seedOnEmpty = process.env.SEED_ON_EMPTY !== "false";
    const count = await prisma.waypoint.count();
    if (seedOnEmpty && count === 0) {
      for (const w of INITIAL_WAYPOINTS) {
        await prisma.waypoint.create({
          data: {
            id: w.id,
            label: w.label,
            type: w.type,
            description: w.description,
            notes: w.notes ?? null,
            filePath: w.filePath ?? null,
            author: w.author ?? null,
            updatedAt: w.updatedAt ? new Date(w.updatedAt) : null,
            posX: w.position.x,
            posY: w.position.y,
          },
        });
      }
      for (const e of INITIAL_EDGES) {
        await prisma.edge.create({
          data: {
            id: e.id,
            source: e.source,
            target: e.target,
            label: e.label ?? null,
          },
        });
      }
      for (const t of INITIAL_TOURS) {
        await prisma.tour.create({
          data: {
            id: t.id,
            name: t.name,
            description: t.description,
            author: t.author ?? null,
            createdAt:
              t.createdAt !== undefined ? new Date(t.createdAt) : undefined,
            updatedAt:
              t.updatedAt !== undefined ? new Date(t.updatedAt) : undefined,
            waypoints: {
              create: t.stops.map((s, order) => ({
                waypointId: s.waypointId,
                order,
                narrative: s.narrative?.trim() || null,
              })),
            },
          },
        });
      }
    }

    const [waypointRows, edgeRows, tourRows] = await Promise.all([
      prisma.waypoint.findMany(),
      prisma.edge.findMany(),
      prisma.tour.findMany({ include: { waypoints: true } }),
    ]);

    return Response.json({
      waypoints: waypointRows.map(toWaypoint),
      edges: edgeRows.map(toEdge),
      tours: tourRows.map(toTour),
    });
  } catch (err) {
    console.error("Failed to load data:", err);
    return Response.json(
      { error: "Failed to load data", detail: String(err) },
      { status: 500 },
    );
  }
}
