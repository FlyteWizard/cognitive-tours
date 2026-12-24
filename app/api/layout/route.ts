import { prisma } from "@/app/lib/db";
import { requireEditPasscode } from "@/app/lib/edit-passcode";
import {
  parseLayoutInput,
  parseRecoveryPositions,
  type LayoutPosition,
} from "@/app/lib/layout-save";

const RECOVERY_ID = "full-map";

class LayoutConflict extends Error {}

function samePositions(a: LayoutPosition[], b: LayoutPosition[]): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map((p) => [p.id, p]));
  return b.every((p) => {
    const existing = byId.get(p.id);
    return (
      existing?.origin === p.origin &&
      existing.position.x === p.position.x &&
      existing.position.y === p.position.y
    );
  });
}

export async function GET() {
  try {
    const snapshot = await prisma.layoutRecovery.findUnique({
      where: { id: RECOVERY_ID },
      select: { id: true },
    });
    return Response.json(
      { available: snapshot !== null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Failed to check layout recovery:", error);
    return Response.json(
      { error: "Could not check whether a layout can be restored." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;

  let input;
  try {
    input = parseLayoutInput(await request.json());
  } catch {
    return Response.json({ error: "Invalid layout." }, { status: 400 });
  }

  try {
    const applied = await prisma.$transaction(async (tx) => {
      const [waypoints, edges] = await Promise.all([
        tx.waypoint.findMany(),
        tx.edge.findMany(),
      ]);
      const expectedWaypoints = new Map(input.waypoints.map((w) => [w.id, w]));
      const expectedEdges = new Map(input.edges.map((e) => [e.id, e]));
      if (
        waypoints.length !== expectedWaypoints.size ||
        edges.length !== expectedEdges.size ||
        waypoints.some((w) => {
          const expected = expectedWaypoints.get(w.id);
          return (
            !expected ||
            (expected.origin ?? null) !== w.origin ||
            expected.label !== w.label ||
            expected.type !== w.type ||
            expected.position.x !== w.posX ||
            expected.position.y !== w.posY
          );
        }) ||
        edges.some((e) => {
          const expected = expectedEdges.get(e.id);
          return (
            !expected ||
            (expected.origin ?? null) !== e.origin ||
            expected.source !== e.source ||
            expected.target !== e.target ||
            (expected.label ?? null) !== e.label
          );
        })
      )
        throw new LayoutConflict();

      const before = waypoints.map((w) => ({
        id: w.id,
        origin: w.origin,
        position: { x: w.posX, y: w.posY },
      }));
      const positions = new Map(input.positions.map((p) => [p.id, p.position]));
      const after = before.map((w) => {
        const next = positions.get(w.id);
        if (!next) throw new Error("Missing layout position.");
        return { ...w, position: next };
      });
      for (const w of after) {
        await tx.waypoint.update({
          where: { id: w.id },
          data: { posX: w.position.x, posY: w.position.y },
        });
      }
      const snapshot = {
        before: JSON.stringify(before),
        applied: JSON.stringify(after),
      };
      await tx.layoutRecovery.upsert({
        where: { id: RECOVERY_ID },
        create: { id: RECOVERY_ID, ...snapshot },
        update: snapshot,
      });
      return after;
    });
    return Response.json({ positions: applied });
  } catch (error) {
    if (error instanceof LayoutConflict)
      return Response.json(
        { error: "The map changed. Reload it before applying the layout." },
        { status: 409 },
      );
    console.error("Failed to save layout:", error);
    return Response.json(
      {
        error:
          "Could not confirm layout save. Refresh the map before trying again.",
      },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;

  try {
    const restored = await prisma.$transaction(async (tx) => {
      const snapshot = await tx.layoutRecovery.findUnique({
        where: { id: RECOVERY_ID },
      });
      if (!snapshot) throw new LayoutConflict();
      const before = parseRecoveryPositions(JSON.parse(snapshot.before));
      const applied = parseRecoveryPositions(JSON.parse(snapshot.applied));
      const appliedOrigins = new Map(applied.map((w) => [w.id, w.origin]));
      const current = (await tx.waypoint.findMany()).map((w) => ({
        id: w.id,
        origin: w.origin,
        position: { x: w.posX, y: w.posY },
      }));
      if (
        !samePositions(current, applied) ||
        before.length !== applied.length ||
        before.some((w) => appliedOrigins.get(w.id) !== w.origin)
      )
        throw new LayoutConflict();
      for (const w of before) {
        await tx.waypoint.update({
          where: { id: w.id },
          data: { posX: w.position.x, posY: w.position.y },
        });
      }
      await tx.layoutRecovery.delete({ where: { id: RECOVERY_ID } });
      return before;
    });
    return Response.json({ positions: restored });
  } catch (error) {
    if (error instanceof LayoutConflict)
      return Response.json(
        {
          error:
            "The map's positions changed, or there is no layout to undo. Nothing was restored.",
        },
        { status: 409 },
      );
    console.error("Failed to restore layout:", error);
    return Response.json(
      {
        error:
          "Could not confirm layout restoration. Refresh the map before trying again.",
      },
      { status: 500 },
    );
  }
}
