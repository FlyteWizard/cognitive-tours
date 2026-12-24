import { requireEditPasscode } from "@/app/lib/edit-passcode";
import { prisma } from "@/app/lib/db";
import { Prisma } from "@/app/generated/prisma/client";
import { toWaypoint } from "@/app/lib/db-mappers";
import type { Waypoint } from "@/app/lib/types";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;
  const { id } = await params;
  try {
    const body = (await request.json()) as Partial<Waypoint>;
    if (body.author != null && typeof body.author !== "string") {
      return Response.json({ error: "Invalid author" }, { status: 400 });
    }
    const data = {
      ...(body.label !== undefined && { label: body.label }),
      ...(body.type !== undefined && { type: body.type }),
      ...(body.description !== undefined && { description: body.description }),
      ...(body.notes !== undefined && { notes: body.notes ?? null }),
      ...(body.filePath !== undefined && { filePath: body.filePath || null }),
      ...(body.author !== undefined && { author: body.author?.trim() || null }),
      ...(body.position !== undefined && {
        posX: body.position.x,
        posY: body.position.y,
      }),
    };
    const hasContent =
      body.label !== undefined ||
      body.type !== undefined ||
      body.description !== undefined ||
      body.notes !== undefined ||
      body.filePath !== undefined ||
      body.author !== undefined;
    const row = hasContent
      ? await prisma.$transaction(async (tx) => {
          const current = await tx.waypoint.findUniqueOrThrow({
            where: { id },
          });
          const changed =
            (data.label !== undefined && data.label !== current.label) ||
            (data.type !== undefined && data.type !== current.type) ||
            (data.description !== undefined &&
              data.description !== current.description) ||
            (data.notes !== undefined && data.notes !== current.notes) ||
            (data.filePath !== undefined &&
              data.filePath !== current.filePath) ||
            (data.author !== undefined && data.author !== current.author);
          return tx.waypoint.update({
            where: { id },
            data: { ...data, ...(changed && { updatedAt: new Date() }) },
          });
        })
      : await prisma.waypoint.update({ where: { id }, data });
    return Response.json(toWaypoint(row));
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      return Response.json({ error: "Waypoint not found" }, { status: 404 });
    }
    return Response.json(
      { error: "Failed to update waypoint" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;
  const { id } = await params;
  try {
    await prisma.waypoint.delete({ where: { id } });
    return Response.json({ id });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      return Response.json({ error: "Waypoint not found" }, { status: 404 });
    }
    return Response.json(
      { error: "Failed to delete waypoint" },
      { status: 500 },
    );
  }
}
