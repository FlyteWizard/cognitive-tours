import ELK from "elkjs/lib/elk.bundled.js";
import type { Waypoint, WaypointEdge } from "./types";

export type WaypointSize = { width: number; height: number };

export async function arrangeMap(
  waypoints: Waypoint[],
  edges: WaypointEdge[],
  sizes: Map<string, WaypointSize>,
): Promise<{ id: string; position: Waypoint["position"] }[]> {
  const ids = new Set(waypoints.map((w) => w.id));
  const layoutIds = new Map(waypoints.map((w) => [`node:${w.id}`, w.id]));
  const children = [...waypoints]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((waypoint) => {
      const size = sizes.get(waypoint.id);
      if (
        !size ||
        !Number.isFinite(size.width) ||
        !Number.isFinite(size.height) ||
        size.width <= 0 ||
        size.height <= 0
      )
        throw new Error("Could not measure every waypoint.");
      return {
        id: `node:${waypoint.id}`,
        width: size.width,
        height: size.height,
      };
    });
  if (
    ids.size !== waypoints.length ||
    edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))
  )
    throw new Error("The map contains an invalid connection.");

  const elk = new ELK();
  const result = await elk.layout({
    id: "full-map",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.spacing.nodeNode": "70",
      "elk.layered.spacing.nodeNodeBetweenLayers": "130",
      "elk.spacing.componentComponent": "100",
    },
    children,
    edges: [...edges]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((edge) => ({
        id: `edge:${edge.id}`,
        sources: [`node:${edge.source}`],
        targets: [`node:${edge.target}`],
      })),
  });
  if (!result.children || result.children.length !== waypoints.length)
    throw new Error("ELK did not return every waypoint.");
  const positions = result.children.map((node) => {
    const id = layoutIds.get(node.id);
    if (
      id === undefined ||
      typeof node.x !== "number" ||
      typeof node.y !== "number" ||
      !Number.isFinite(node.x) ||
      !Number.isFinite(node.y)
    )
      throw new Error("ELK returned an invalid layout.");
    return { id, position: { x: node.x, y: node.y } };
  });
  if (new Set(positions.map((p) => p.id)).size !== ids.size)
    throw new Error("ELK returned duplicate waypoints.");
  return positions;
}
