import { requireEditPasscode } from "@/app/lib/edit-passcode";
import { prisma } from "@/app/lib/db";
import { toWaypoint } from "@/app/lib/db-mappers";
import type { Waypoint } from "@/app/lib/types";

export async function POST(request: Request) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;
  try {
    const body = (await request.json()) as Omit<Waypoint, "updatedAt"> & {
      updatedAt?: string | null;
    };
    if (!body.id || !body.label || !body.type || !body.position) {
      return Response.json(
        { error: "Missing required fields" },
        { status: 400 },
      );
    }
    if (body.author != null && typeof body.author !== "string") {
      return Response.json({ error: "Invalid author" }, { status: 400 });
    }
    if (
      body.updatedAt !== undefined &&
      body.updatedAt !== null &&
      (typeof body.updatedAt !== "string" ||
        !body.updatedAt.trim() ||
        Number.isNaN(Date.parse(body.updatedAt)))
    ) {
      return Response.json({ error: "Invalid update date" }, { status: 400 });
    }
    const row = await prisma.waypoint.create({
      data: {
        id: body.id,
        origin: body.origin,
        label: body.label,
        type: body.type,
        description: body.description ?? null,
        notes: body.notes ?? null,
        filePath: body.filePath ?? null,
        author: body.author?.trim() || null,
        updatedAt:
          body.updatedAt === undefined
            ? new Date()
            : body.updatedAt === null
              ? null
              : new Date(body.updatedAt),
        posX: body.position.x,
        posY: body.position.y,
      },
    });
    return Response.json(toWaypoint(row));
  } catch {
    return Response.json(
      { error: "Failed to create waypoint" },
      { status: 500 },
    );
  }
}
