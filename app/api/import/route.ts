import { randomUUID } from "node:crypto";
import { prisma } from "@/app/lib/db";
import { toEdge, toTour, toWaypoint } from "@/app/lib/db-mappers";
import { requireEditPasscode } from "@/app/lib/edit-passcode";
import { parseMapData } from "@/app/lib/import-map";
import { InvalidImportOrigin, planImport } from "@/app/lib/import-plan";

class InvalidPlacement extends Error {}
class PreviewChanged extends Error {}

export async function POST(request: Request) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;

  let data;
  let token: string;
  let replaceTourIds: string[];
  try {
    const body: unknown = await request.json();
    if (
      !body ||
      typeof body !== "object" ||
      !("data" in body) ||
      !("token" in body) ||
      typeof body.token !== "string" ||
      !body.token
    ) {
      throw new Error("An import preview is required.");
    }
    data = parseMapData(body.data);
    token = body.token;
    const selected = "replaceTourIds" in body ? body.replaceTourIds : [];
    if (
      !Array.isArray(selected) ||
      selected.some((id) => typeof id !== "string" || !id) ||
      new Set(selected).size !== selected.length
    ) {
      throw new Error("Invalid tour selection.");
    }
    replaceTourIds = selected;
  } catch (error) {
    const message =
      error instanceof SyntaxError
        ? "The file is not valid JSON."
        : error instanceof Error
          ? error.message
          : "Invalid map data.";
    return Response.json({ error: message }, { status: 400 });
  }

  try {
    const imported = await prisma.$transaction(async (tx) => {
      const {
        source,
        found,
        preview,
        waypoints: existingWaypoints,
        merging,
      } = await planImport(tx, data);
      if (preview.token !== token) throw new PreviewChanged();
      const reviewableIds = new Set(preview.tourChanges.map((t) => t.sourceId));
      if (replaceTourIds.some((id) => !reviewableIds.has(id))) {
        throw new InvalidImportOrigin("Invalid tour selection.");
      }
      const selectedTours = new Set(replaceTourIds);
      const newWaypoints = source.waypoints.filter(
        (w) => !found.waypoints.has(w.origin),
      );
      const newEdges = source.edges.filter((e) => !found.edges.has(e.origin));
      const newTours = source.tours.filter((t) => !found.tours.has(t.origin));
      let offsetX = 0;
      if (merging && existingWaypoints.length > 0 && newWaypoints.length > 0) {
        const rightmost = existingWaypoints.reduce(
          (max, w) => Math.max(max, w.posX),
          -Infinity,
        );
        const leftmost = newWaypoints.reduce(
          (min, w) => Math.min(min, w.position.x),
          Infinity,
        );
        offsetX = rightmost + 300 - leftmost;
        if (
          !Number.isFinite(offsetX) ||
          newWaypoints.some(
            (w) =>
              !Number.isFinite(w.position.x + offsetX) ||
              w.position.x + offsetX <= rightmost,
          )
        )
          throw new InvalidPlacement();
      }

      const waypointIds = new Map(
        source.waypoints.map((w) => [
          w.id,
          found.waypoints.get(w.origin) ??
            (merging ? `w-${randomUUID()}` : w.id),
        ]),
      );
      const waypointId = (id: string) => {
        const result = waypointIds.get(id);
        if (!result) throw new Error(`Missing imported waypoint: ${id}`);
        return result;
      };
      const newData = {
        waypoints: newWaypoints.map((w) => ({
          ...w,
          id: waypointId(w.id),
          position: { x: w.position.x + offsetX, y: w.position.y },
        })),
        edges: newEdges.map((e) => ({
          ...e,
          id: merging ? `e-${randomUUID()}` : e.id,
          source: waypointId(e.source),
          target: waypointId(e.target),
        })),
        tours: newTours.map((t) => ({
          ...t,
          id: merging ? `t-${randomUUID()}` : t.id,
          stops: t.stops.map((s) => ({
            ...s,
            waypointId: waypointId(s.waypointId),
          })),
        })),
      };

      await tx.waypoint.createMany({
        data: newData.waypoints.map((w) => ({
          id: w.id,
          origin: w.origin,
          label: w.label,
          type: w.type,
          description: w.description ?? null,
          notes: w.notes ?? null,
          filePath: w.filePath ?? null,
          author: w.author ?? null,
          updatedAt: w.updatedAt ? new Date(w.updatedAt) : null,
          posX: w.position.x,
          posY: w.position.y,
        })),
      });
      await tx.edge.createMany({
        data: newData.edges.map((e) => ({
          id: e.id,
          origin: e.origin,
          source: e.source,
          target: e.target,
          label: e.label ?? null,
        })),
      });
      for (const t of newData.tours) {
        await tx.tour.create({
          data: {
            id: t.id,
            origin: t.origin,
            name: t.name,
            description: t.description,
            author: t.author ?? null,
            createdAt: t.createdAt ? new Date(t.createdAt) : undefined,
            updatedAt: t.updatedAt ? new Date(t.updatedAt) : undefined,
            waypoints: {
              create: t.stops.map((s, order) => ({
                waypointId: s.waypointId,
                order,
                narrative: s.narrative ?? null,
              })),
            },
          },
        });
      }
      const updatedIds: string[] = [];
      for (const t of source.tours.filter((tour) =>
        selectedTours.has(tour.id),
      )) {
        const id = found.tours.get(t.origin);
        if (!id) throw new Error(`Missing matched tour: ${t.id}`);
        await tx.tour.update({
          where: { id },
          data: {
            name: t.name,
            description: t.description,
            author: t.author ?? null,
            updatedAt: new Date(),
            waypoints: {
              deleteMany: {},
              create: t.stops.map((s, order) => ({
                waypointId: waypointId(s.waypointId),
                order,
                narrative: s.narrative ?? null,
              })),
            },
          },
        });
        updatedIds.push(id);
      }
      const [waypointRows, edgeRows, tourRows, updatedTourRows] =
        await Promise.all([
          tx.waypoint.findMany({
            where: { id: { in: newData.waypoints.map((w) => w.id) } },
          }),
          tx.edge.findMany({
            where: { id: { in: newData.edges.map((e) => e.id) } },
          }),
          tx.tour.findMany({
            where: { id: { in: newData.tours.map((t) => t.id) } },
            include: { waypoints: true },
          }),
          tx.tour.findMany({
            where: { id: { in: updatedIds } },
            include: { waypoints: true },
          }),
        ]);
      return {
        waypoints: waypointRows.map(toWaypoint),
        edges: edgeRows.map(toEdge),
        tours: tourRows.map(toTour),
        updatedTours: updatedTourRows.map(toTour),
      };
    });
    return Response.json(imported);
  } catch (error) {
    if (error instanceof InvalidImportOrigin) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof PreviewChanged) {
      return Response.json(
        {
          error:
            "The map changed. Review the updated preview before importing.",
        },
        { status: 409 },
      );
    }
    if (error instanceof InvalidPlacement) {
      return Response.json(
        {
          error:
            "Waypoint positions are too large to place this import safely.",
        },
        { status: 400 },
      );
    }
    console.error("Failed to import map:", error);
    return Response.json(
      { error: "Import failed. Nothing was imported." },
      { status: 500 },
    );
  }
}
