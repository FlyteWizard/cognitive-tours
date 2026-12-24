import { prisma } from "@/app/lib/db";
import { requireEditPasscode } from "@/app/lib/edit-passcode";
import { parseMapData } from "@/app/lib/import-map";
import { InvalidImportOrigin, planImport } from "@/app/lib/import-plan";

export async function POST(request: Request) {
  const denied = requireEditPasscode(request);
  if (denied) return denied;
  let data;
  try {
    data = parseMapData(await request.json());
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
    const plan = await planImport(prisma, data);
    return Response.json(plan.preview);
  } catch (error) {
    if (error instanceof InvalidImportOrigin) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Failed to preview import:", error);
    return Response.json(
      { error: "Could not preview the import." },
      { status: 500 },
    );
  }
}
