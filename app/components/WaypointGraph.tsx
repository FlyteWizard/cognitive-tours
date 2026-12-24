"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  Handle,
  NodeToolbar,
  Position,
  useReactFlow,
  getViewportForBounds,
  type Node,
  type Edge,
  type NodeChange,
  type EdgeChange,
  type Connection,
  type NodeTypes,
  type NodeProps,
} from "@xyflow/react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Plus,
  X,
} from "lucide-react";
import type { Waypoint, WaypointEdge, FilterState } from "@/app/lib/types";
import { WAYPOINT_COLORS } from "@/app/lib/waypoint-colors";
import { WaypointTypeIcon } from "@/app/lib/waypoint-icons";
import { makeRoom, type Box } from "@/app/lib/make-room";
import type { WaypointSize } from "@/app/lib/elk-layout";
import { CANVAS_COLOR } from "@/app/lib/project";
import { useDialogFocus } from "@/app/lib/use-dialog-focus";
import {
  CopyCommand,
  PLUGIN_INSTALL_URL,
  skillCommand,
  useSiteOrigin,
} from "@/app/components/ClaudeCodePanel";

type WaypointNodeData = {
  waypoint: Waypoint;
  isActiveTourStep: boolean;
  isCurrentMatch: boolean;
  isNew: boolean;
};

const WAYPOINT_NODE_CLASS =
  "nopan px-3 py-2 rounded-lg border-2 transition-transform text-sm font-medium max-w-45 shadow-sm";

function WaypointNodeContent({ waypoint }: { waypoint: Waypoint }) {
  return (
    <>
      <div className="flex items-center gap-1 text-xs mb-0.5">
        <WaypointTypeIcon type={waypoint.type} />
        <span className="opacity-60">{waypoint.type}</span>
      </div>
      <div className="leading-tight wrap-break-word">{waypoint.label}</div>
    </>
  );
}

function WaypointNode({
  data,
  selected,
}: NodeProps & { data: WaypointNodeData }) {
  const colorClass = WAYPOINT_COLORS[data.waypoint.type];
  return (
    <div
      data-current-stop={data.isActiveTourStep ? "true" : undefined}
      data-current-match={data.isCurrentMatch ? "true" : undefined}
      data-new={data.isNew ? "true" : undefined}
      title={
        data.isNew
          ? "New: click it, or double-click to write its description"
          : undefined
      }
      // nopan: React Flow's double-click zoom skips nodes, so a double-click
      // opens the edit form without also zooming in. Wheel zoom still works.
      className={`${WAYPOINT_NODE_CLASS} ${colorClass} ${
        data.isActiveTourStep || data.isCurrentMatch
          ? "scale-[1.2] ring-[6px] ring-offset-2 ring-blue-500 shadow-xl shadow-blue-500/60"
          : data.isNew
            ? // Red "new" halo: added since this browser last looked (app/lib/seen.ts).
              "ring-4 ring-offset-2 ring-red-500 shadow-lg shadow-red-500/60"
            : selected
              ? "ring-2 ring-offset-1 ring-blue-500"
              : ""
      }`}
    >
      <Handle type="target" position={Position.Left} className="bg-gray-400!" />
      <WaypointNodeContent waypoint={data.waypoint} />
      <Handle
        type="source"
        position={Position.Right}
        className="bg-gray-400!"
      />
    </div>
  );
}

const nodeTypes: NodeTypes = {
  waypointNode: WaypointNode as React.ComponentType<NodeProps>,
};

/** The current tour stop's speech bubble: its narrative, and Prev / Next. */
export interface TourBubble {
  waypointId: string;
  /** The stop's narrative, trimmed; empty when it has none. */
  narrative: string;
  /** The next stop's label; null on the last stop. */
  nextLabel: string | null;
  isFirst: boolean;
  /** 1-based, for "Stop 2 of 5". */
  stepNumber: number;
  stepCount: number;
  /** Showing the whole tour (fit every stop) instead of following this one. */
  overview: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggleOverview: () => void;
  /** Ends the tour: offered on the last stop, in place of Next. */
  onExit: () => void;
}

/**
 * A speech bubble under the current stop. It follows the stop as the map
 * pans and zooms but stays the same size on screen (React Flow's
 * NodeToolbar), so it's readable at any zoom. Amber with the tour author's
 * words; plain grey, pointing to the panel, when the stop has none.
 */
function StopBubble({ bubble }: { bubble: TourBubble }) {
  const { narrative, nextLabel } = bubble;
  const spoken = narrative.length > 0;
  const tone = spoken
    ? "bg-amber-50 border-amber-400 text-amber-900"
    : "bg-white border-gray-300 text-gray-600";
  return (
    <NodeToolbar
      nodeId={bubble.waypointId}
      isVisible
      position={Position.Bottom}
      offset={22}
    >
      <div
        data-testid="tour-bubble"
        data-start-here="tour-controls"
        data-spoken={spoken ? "true" : "false"}
        className="relative nopan nowheel"
      >
        {/* The tail, pointing up at the stop. */}
        <div
          aria-hidden="true"
          className={`absolute left-1/2 -top-2.25 -translate-x-1/2 w-4 h-4 rotate-45 border-l-2 border-t-2 ${tone}`}
        />
        <div
          className={`relative flex max-h-[35vh] w-100 max-w-[min(80vw,calc(100cqw-1rem))] flex-col rounded-xl border-2 shadow-lg px-4 py-3 ${tone}`}
        >
          <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium tabular-nums opacity-80">
              Stop {bubble.stepNumber} of {bubble.stepCount}
            </span>
            <button
              onClick={bubble.onToggleOverview}
              className="px-2 py-0.5 font-medium border border-gray-300 bg-white rounded-md hover:bg-gray-100 text-gray-700"
            >
              {bubble.overview ? "Back to stop" : "Show whole tour"}
            </button>
          </div>
          {spoken ? (
            <p
              data-testid="docent-narrative-bar"
              role="region"
              aria-label="Tour narration"
              tabIndex={0}
              className="min-h-8 overflow-y-auto whitespace-pre-wrap text-base leading-relaxed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              {narrative}
            </p>
          ) : (
            <p className="text-sm italic">
              {nextLabel
                ? "More about this stop in the panel →"
                : "Last stop. More about it in the panel →"}
            </p>
          )}
          {nextLabel && (
            <div
              role="region"
              aria-label="Next stop"
              tabIndex={0}
              className="mt-3 min-h-10 max-h-[20vh] overflow-y-auto whitespace-pre-wrap wrap-anywhere text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <span className="font-semibold">Next stop: </span>
              {nextLabel}
            </div>
          )}
          <div className="mt-3 flex shrink-0 items-center gap-2">
            <button
              onClick={bubble.onPrev}
              disabled={bubble.isFirst}
              className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border border-gray-500 bg-white px-1.5 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 sm:text-base"
            >
              <ArrowLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
              Prev
            </button>
            {nextLabel ? (
              <button
                onClick={bubble.onNext}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border border-gray-500 bg-white px-1.5 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 sm:text-base"
              >
                Next
                <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
              </button>
            ) : (
              <button
                onClick={bubble.onExit}
                className="px-3 py-1.5 text-base font-semibold text-gray-700 bg-gray-200 border border-gray-300 rounded-md hover:bg-gray-300"
              >
                End tour
              </button>
            )}
          </div>
        </div>
      </div>
    </NodeToolbar>
  );
}

interface WaypointGraphProps {
  waypoints: Waypoint[];
  edges: WaypointEdge[];
  selectedWaypointId: string | null;
  selectedEdgeId: string | null;
  onSelectEdge: (id: string | null) => void;
  activeTourWaypointIds: string[];
  onSelectWaypoint: (id: string | null) => void;
  /** Double-clicking a node opens its edit form. */
  onEditWaypoint: (id: string) => void;
  onConnect: (connection: {
    source: string;
    target: string;
    label?: string;
  }) => void;
  onDeleteEdge: (id: string) => void;
  onDeleteWaypoint: (id: string) => void;
  onNodePositionChange: (
    id: string,
    position: { x: number; y: number },
  ) => void;
  positionsLocked?: boolean;
  layoutMeasureRef?: React.MutableRefObject<
    (() => Map<string, WaypointSize>) | null
  >;
  onAddWaypointClick: () => void;
  importControl?: React.ReactNode;
  filterState: FilterState;
  /** "New to you only" in the filter panel: show only these waypoints (null: off). */
  newOnlyIds?: Set<string> | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  tourId?: string;
  tourName?: string;
  tourDescription?: string;
  panelCollapsed?: boolean;
  controlsTarget: HTMLDivElement | null;
  /** While a tour is active: true fits every stop, false follows the current stop. */
  tourOverview?: boolean;
  /** Filled in by the graph: where a new waypoint should go, in map coordinates (null while the map isn't shown). */
  placementRef?: React.MutableRefObject<
    (() => { x: number; y: number } | null) | null
  >;
  /** New to this browser and not yet described: drawn with a red halo. */
  isNewWaypoint?: (w: Waypoint) => boolean;
  /** Waypoints to make room for (pushing overlapping ones aside), once they're on screen. */
  makeRoomFor?: string[];
  onRoomMade?: () => void;
  /** Created in this page view and not yet clicked: the same red halo. */
  justCreatedIds?: string[];
  /** Zoom to these waypoints once they're drawn; a new key asks again. */
  focusRequest?: { ids: string[]; key: number } | null;
  /** During a tour (not suspended): the current stop's speech bubble. */
  tourBubble?: TourBubble | null;
}

// Roughly a waypoint node's size on screen at zoom 1 (nodes are max-w-[180px]),
// used to keep a newly placed node fully inside the visible map.
const NEW_NODE_WIDTH = 180;
const NEW_NODE_HEIGHT = 60;
const NEW_NODE_MARGIN = 16;

function TourHeader({
  name,
  description,
}: {
  name: string;
  description?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const descriptionRef = useRef<HTMLParagraphElement>(null);
  const descriptionId = useId();

  useEffect(() => {
    const element = descriptionRef.current;
    if (!element) return;
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      setOverflows(element.scrollHeight > lineHeight * 2 + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [description]);

  return (
    <div
      data-testid="tour-header"
      tabIndex={0}
      className="max-h-[40%] shrink-0 overflow-y-auto border-b border-gray-200 bg-white px-4 py-2 text-left"
    >
      <h2 className="wrap-break-word text-lg leading-6 font-bold text-gray-900">
        {name}
      </h2>
      {description?.trim() && (
        <>
          <p
            ref={descriptionRef}
            id={descriptionId}
            tabIndex={expanded ? 0 : undefined}
            className={`mt-1 wrap-break-word text-sm leading-5 text-gray-600 ${expanded ? "max-h-[20vh] overflow-y-auto" : "line-clamp-2"}`}
          >
            {description}
          </p>
          {overflows && (
            <button
              type="button"
              aria-controls={descriptionId}
              aria-expanded={expanded}
              onClick={() => setExpanded((previous) => !previous)}
              className="mt-1 text-sm font-medium text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {expanded ? "Show less" : "Show more"}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function Graph({
  waypoints,
  edges,
  selectedWaypointId,
  selectedEdgeId,
  onSelectEdge,
  activeTourWaypointIds,
  onSelectWaypoint,
  onEditWaypoint,
  onConnect,
  onDeleteEdge,
  onNodePositionChange,
  positionsLocked = false,
  layoutMeasureRef,
  onAddWaypointClick,
  importControl,
  filterState,
  newOnlyIds,
  searchQuery,
  onSearchChange,
  tourId,
  tourName,
  tourDescription,
  panelCollapsed,
  controlsTarget,
  tourOverview = false,
  placementRef,
  isNewWaypoint,
  makeRoomFor,
  onRoomMade,
  justCreatedIds,
  focusRequest,
  tourBubble,
}: WaypointGraphProps) {
  const {
    getNodesBounds,
    setViewport,
    setCenter,
    getInternalNode,
    getViewport,
    screenToFlowPosition,
    getNodes,
  } = useReactFlow();
  const paneRef = useRef<HTMLDivElement>(null);
  const layoutMeasurementsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!layoutMeasureRef) return;
    layoutMeasureRef.current = () => {
      const elements =
        layoutMeasurementsRef.current?.querySelectorAll<HTMLElement>(
          "[data-layout-measure]",
        );
      if (!elements || elements.length !== waypoints.length)
        throw new Error("Could not measure every waypoint.");
      const sizes = new Map<string, WaypointSize>();
      for (const element of elements) {
        const id = element.dataset.layoutMeasure;
        if (!id) throw new Error("Could not identify a waypoint.");
        const visible = getInternalNode(id)?.measured;
        const measured = element.getBoundingClientRect();
        const width = Math.max(measured.width, visible?.width ?? 0);
        const height = Math.max(measured.height, visible?.height ?? 0);
        if (width <= 0 || height <= 0)
          throw new Error("Could not measure every waypoint.");
        sizes.set(id, { width, height });
      }
      return sizes;
    };
    return () => {
      layoutMeasureRef.current = null;
    };
  }, [getInternalNode, layoutMeasureRef, waypoints]);
  const controlsRef = useRef<HTMLDivElement>(null);
  // Last cursor position over the map and the canvas controls' bounds, if any.
  const lastCursorRef = useRef<{
    x: number;
    y: number;
    controls: { right: number; bottom: number } | null;
  } | null>(null);
  // Last click on the map, in map coordinates (so panning or zooming after
  // doesn't shift it): where the next new waypoint goes, while it's in view.
  const lastClickRef = useRef<{ x: number; y: number } | null>(null);

  const onPaneMouseMove = useCallback((e: React.MouseEvent) => {
    const controls =
      e.target instanceof Element && controlsRef.current?.contains(e.target)
        ? controlsRef.current.getBoundingClientRect()
        : null;
    lastCursorRef.current = {
      x: e.clientX,
      y: e.clientY,
      controls: controls
        ? { right: controls.right, bottom: controls.bottom }
        : null,
    };
  }, []);

  // A new waypoint goes where you last clicked on the map, if that's still
  // in view. Otherwise under the cursor's last position on the map; just
  // below the canvas controls if that's where the cursor was (the canvas's
  // + Add waypoint); or in the middle of the view if the cursor never came
  // over the map. Always kept fully inside the visible map.
  useEffect(() => {
    if (!placementRef) return;
    placementRef.current = () => {
      // Not mounted while the map is empty ("Add first waypoint" screen).
      if (!paneRef.current) return null;
      const pane = paneRef.current.getBoundingClientRect();
      const { zoom } = getViewport();
      const w = NEW_NODE_WIDTH * zoom;
      const h = NEW_NODE_HEIGHT * zoom;
      const cursor = lastCursorRef.current;
      const click = lastClickRef.current;
      const topLeft = screenToFlowPosition({ x: pane.left, y: pane.top });
      const bottomRight = screenToFlowPosition({
        x: pane.right,
        y: pane.bottom,
      });
      const clickInView =
        !!click &&
        click.x >= topLeft.x &&
        click.x <= bottomRight.x &&
        click.y >= topLeft.y &&
        click.y <= bottomRight.y;
      let left: number;
      let top: number;
      if (clickInView) {
        left = pane.left + (click.x - topLeft.x) * zoom - w / 2;
        top = pane.top + (click.y - topLeft.y) * zoom - h / 2;
      } else if (cursor?.controls) {
        left = cursor.controls.right - w;
        top = cursor.controls.bottom + NEW_NODE_MARGIN;
      } else if (cursor) {
        left = cursor.x - w / 2;
        top = cursor.y - h / 2;
      } else {
        left = pane.left + (pane.width - w) / 2;
        top = pane.top + (pane.height - h) / 2;
      }
      left = Math.max(
        pane.left + NEW_NODE_MARGIN,
        Math.min(left, pane.right - w - NEW_NODE_MARGIN),
      );
      top = Math.max(
        pane.top + NEW_NODE_MARGIN,
        Math.min(top, pane.bottom - h - NEW_NODE_MARGIN),
      );
      const position = screenToFlowPosition({ x: left, y: top });
      // Adding several waypoints in a row from the same spot stacks them in
      // a column rather than exactly on top of each other.
      const taken = (p: { x: number; y: number }) =>
        getNodes().some(
          (n) =>
            Math.abs(n.position.x - p.x) < NEW_NODE_WIDTH / 2 &&
            Math.abs(n.position.y - p.y) < NEW_NODE_HEIGHT,
        );
      for (let i = 0; i < 20 && taken(position); i++)
        position.y += NEW_NODE_HEIGHT + NEW_NODE_MARGIN;
      return position;
    };
    return () => {
      placementRef.current = null;
    };
  }, [placementRef, getViewport, screenToFlowPosition, getNodes]);

  // Only the filter panel hides waypoints (by type, and "New to you only");
  // search highlights instead.
  const hiddenNodeIds = useMemo(
    () =>
      new Set(
        waypoints
          .filter(
            (w) =>
              !filterState[w.type] ||
              (newOnlyIds != null && !newOnlyIds.has(w.id)),
          )
          .map((w) => w.id),
      ),
    [waypoints, filterState, newOnlyIds],
  );

  // Visible waypoints whose label contains the query, alphabetical like the
  // tour stop picker.
  const matchesFor = useCallback(
    (query: string) => {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      return waypoints
        .filter(
          (w) => !hiddenNodeIds.has(w.id) && w.label.toLowerCase().includes(q),
        )
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((w) => w.id);
    },
    [waypoints, hiddenNodeIds],
  );
  const matchIds = useMemo(
    () => matchesFor(searchQuery),
    [matchesFor, searchQuery],
  );
  // Which match is current; a new query starts again at the first.
  const [matchCursor, setMatchCursor] = useState({ query: "", index: 0 });
  const matchIndex =
    matchCursor.query === searchQuery && matchCursor.index < matchIds.length
      ? matchCursor.index
      : 0;
  const currentMatchId = matchIds[matchIndex] ?? null;
  const searching = matchIds.length > 0;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const restoreSearchFocus = useRef<{ start: number; end: number } | null>(
    null,
  );

  const rememberSearchFocus = useCallback(() => {
    const input = searchInputRef.current;
    if (panelCollapsed && input && document.activeElement === input) {
      restoreSearchFocus.current = {
        start: input.selectionStart ?? input.value.length,
        end: input.selectionEnd ?? input.value.length,
      };
    }
  }, [panelCollapsed]);

  useLayoutEffect(() => {
    const selection = restoreSearchFocus.current;
    const input = searchInputRef.current;
    if (!panelCollapsed && controlsTarget && selection && input?.isConnected) {
      input.focus();
      input.setSelectionRange(selection.start, selection.end);
      restoreSearchFocus.current = null;
    }
  }, [panelCollapsed, controlsTarget]);

  const onSearchInput = useCallback(
    (query: string) => {
      onSearchChange(query);
      const first = matchesFor(query)[0];
      if (first) {
        rememberSearchFocus();
        onSelectWaypoint(first);
      }
    },
    [onSearchChange, matchesFor, onSelectWaypoint, rememberSearchFocus],
  );

  const stepMatch = useCallback(
    (delta: number) => {
      if (matchIds.length === 0) return;
      const index = (matchIndex + delta + matchIds.length) % matchIds.length;
      setMatchCursor({ query: searchQuery, index });
      rememberSearchFocus();
      onSelectWaypoint(matchIds[index]);
    },
    [matchIds, matchIndex, searchQuery, onSelectWaypoint, rememberSearchFocus],
  );

  const nodes: Node[] = useMemo(
    () =>
      waypoints
        .filter((w) => !hiddenNodeIds.has(w.id))
        .map((w) => {
          // A search with matches takes over the tour's spotlight.
          const inTour = !searching && activeTourWaypointIds.length > 0;
          const isCurrentStop = inTour && w.id === selectedWaypointId;
          const isCurrentMatch = w.id === currentMatchId;
          // Spotlight: the current stop (or match) leads, other stops (or
          // matches) recede, and everything else fades furthest.
          const opacity = searching
            ? isCurrentMatch
              ? undefined
              : matchIds.includes(w.id)
                ? 0.85
                : 0.2
            : !inTour || isCurrentStop
              ? undefined
              : activeTourWaypointIds.includes(w.id)
                ? 0.85
                : 0.2;
          return {
            id: w.id,
            type: "waypointNode",
            position: w.position,
            data: {
              waypoint: w,
              isActiveTourStep: isCurrentStop,
              isCurrentMatch,
              isNew:
                (isNewWaypoint?.(w) ?? false) ||
                !!justCreatedIds?.includes(w.id),
            },
            selected: w.id === selectedWaypointId,
            // Draw the enlarged current stop above neighbours it grows into.
            zIndex: isCurrentStop || isCurrentMatch ? 1000 : undefined,
            style: opacity !== undefined ? { opacity } : undefined,
          };
        }),
    [
      waypoints,
      selectedWaypointId,
      activeTourWaypointIds,
      hiddenNodeIds,
      searching,
      currentMatchId,
      matchIds,
      isNewWaypoint,
      justCreatedIds,
    ],
  );

  const nodesRef = useRef(nodes);
  useLayoutEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const tourKey = activeTourWaypointIds.join(",");
  // The stop to follow: only when a tour is active, not in overview, and the
  // selection is one of the tour's stops (a suspended tour selects other nodes).
  const followStopId =
    tourKey &&
    !tourOverview &&
    selectedWaypointId &&
    activeTourWaypointIds.includes(selectedWaypointId)
      ? selectedWaypointId
      : null;
  const hasBubble = !!tourBubble;
  // Clearing a search leaves the camera where the search put it.
  const searchHadFocusRef = useRef(false);

  useEffect(() => {
    if (!currentMatchId && searchHadFocusRef.current) {
      searchHadFocusRef.current = false;
      return;
    }
    searchHadFocusRef.current = !!currentMatchId;
    const focusId = currentMatchId ?? followStopId;
    // Wait a couple of frames so the tour header (whose height varies with
    // description length, and disappears entirely in full-map mode) has
    // finished resizing the canvas before we measure it.
    //
    // We deliberately use getNodesBounds + setViewport here instead of the
    // fitView() helper: fitView() only takes effect the next time React Flow
    // internally processes a node update (a nodes-prop sync or a per-node
    // resize) — if nothing else happens to trigger that afterward, the fit
    // silently never applies. setViewport() applies immediately.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const container = paneRef.current;
        if (!container) return;
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (width === 0 || height === 0) return;

        if (focusId) {
          // Center the current stop (or search match) at a readable zoom: zoom
          // in to at least 1.0 if zoomed out, but don't push an already-close
          // view further.
          const node = getInternalNode(focusId);
          if (node) {
            const { x, y } = node.internals.positionAbsolute;
            const w = node.measured.width ?? 0;
            const h = node.measured.height ?? 0;
            const zoom = Math.min(1.5, Math.max(1, getViewport().zoom));
            // A tour stop sits above the middle, leaving room below for its
            // speech bubble.
            const lift =
              !currentMatchId && hasBubble ? (height * 0.2) / zoom : 0;
            setCenter(x + w / 2, y + h / 2 + lift, { zoom, duration: 400 });
            return;
          }
        }

        const ids = tourKey
          ? tourKey.split(",")
          : nodesRef.current.map((n) => n.id);
        if (ids.length === 0) return;

        const bounds = getNodesBounds(ids);
        if (bounds.width === 0 && bounds.height === 0) return;

        const padding = tourKey
          ? ({ top: "10%", bottom: "30%", left: "5%", right: "5%" } as const)
          : ({ top: "8%", bottom: "8%", left: "5%", right: "5%" } as const);
        const viewport = getViewportForBounds(
          bounds,
          width,
          height,
          0.05,
          1.5,
          padding,
        );
        setViewport(viewport, { duration: 400 });
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [
    tourKey,
    followStopId,
    currentMatchId,
    hasBubble,
    filterState,
    panelCollapsed,
    getNodesBounds,
    setViewport,
    setCenter,
    getInternalNode,
    getViewport,
  ]);

  const rfEdges: Edge[] = useMemo(
    () =>
      edges
        .filter(
          (e) => !hiddenNodeIds.has(e.source) && !hiddenNodeIds.has(e.target),
        )
        .map((e) => {
          // Full strength only between two matches (or two tour stops).
          const lit = searching ? matchIds : activeTourWaypointIds;
          const dimmed =
            lit.length > 0 &&
            !(lit.includes(e.source) && lit.includes(e.target));
          return {
            id: e.id,
            source: e.source,
            target: e.target,
            label: dimmed ? undefined : e.label,
            selected: e.id === selectedEdgeId,
            style: dimmed ? { opacity: 0.2 } : undefined,
          };
        }),
    [
      edges,
      activeTourWaypointIds,
      selectedEdgeId,
      hiddenNodeIds,
      searching,
      matchIds,
    ],
  );

  const [pendingConnection, setPendingConnection] = useState<{
    source: string;
    target: string;
  } | null>(null);
  const [pendingLabel, setPendingLabel] = useState("");
  const connectionDialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(!!pendingConnection, connectionDialogRef);

  // Make room (app/lib/make-room.ts): push waypoints that overlap the given
  // ones aside, like moving stickies; nothing else moves. Sizes come from
  // React Flow's measurements (180x60 for one not drawn, e.g. filtered out).
  const [roomAnimating, setRoomAnimating] = useState(false);
  const runMakeRoom = useCallback(
    (fixedIds: string[]) => {
      const boxes: Box[] = waypoints.map((w) => {
        const internal = getInternalNode(w.id);
        const pos = internal?.position ?? w.position;
        return {
          id: w.id,
          x: pos.x,
          y: pos.y,
          w: internal?.measured.width ?? 180,
          h: internal?.measured.height ?? 60,
        };
      });
      const moved = makeRoom(boxes, fixedIds);
      if (moved.size === 0) return;
      setRoomAnimating(true);
      moved.forEach((pos, id) => onNodePositionChange(id, pos));
      setTimeout(() => setRoomAnimating(false), 400);
    },
    [waypoints, getInternalNode, onNodePositionChange],
  );

  // Once every waypoint to make room for has been drawn and measured.
  useEffect(() => {
    if (positionsLocked || !makeRoomFor || makeRoomFor.length === 0) return;
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const ready = makeRoomFor.every(
        (id) => getInternalNode(id)?.measured.width || hiddenNodeIds.has(id),
      );
      if (ready || ++tries > 30) {
        runMakeRoom(makeRoomFor);
        onRoomMade?.();
      } else {
        frame = requestAnimationFrame(attempt);
      }
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [
    makeRoomFor,
    getInternalNode,
    hiddenNodeIds,
    runMakeRoom,
    onRoomMade,
    positionsLocked,
  ]);

  // Zoom to what was just added: one waypoint is centred at a readable zoom
  // (1.0 to 1.5, as for a tour stop); several are fitted. Waits a few
  // frames, after the map's own first fit, until they've been measured.
  const focusKey = focusRequest
    ? `${focusRequest.key}:${focusRequest.ids.join(",")}`
    : "";
  useEffect(() => {
    if (!focusRequest || focusRequest.ids.length === 0) return;
    const ids = focusRequest.ids;
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      tries++;
      const measured = ids.filter((id) => getInternalNode(id)?.measured.width);
      const container = paneRef.current;
      if ((tries < 4 || measured.length < ids.length) && tries < 30) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      if (!container || measured.length === 0) return;
      if (measured.length === 1) {
        const node = getInternalNode(measured[0])!;
        const { x, y } = node.internals.positionAbsolute;
        const zoom = Math.min(1.5, Math.max(1, getViewport().zoom));
        setCenter(
          x + (node.measured.width ?? 0) / 2,
          y + (node.measured.height ?? 0) / 2,
          { zoom, duration: 400 },
        );
      } else {
        const bounds = getNodesBounds(measured);
        const pad = {
          top: "15%",
          bottom: "15%",
          left: "10%",
          right: "10%",
        } as const;
        setViewport(
          getViewportForBounds(
            bounds,
            container.clientWidth,
            container.clientHeight,
            0.05,
            1.5,
            pad,
          ),
          { duration: 400 },
        );
      }
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
    // The key decides when to run; the ids come with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    focusKey,
    getInternalNode,
    getViewport,
    setCenter,
    getNodesBounds,
    setViewport,
  ]);

  // Dropping a waypoint on others pushes them aside.
  const onNodeDragStop = useCallback(
    (_: React.MouseEvent, node: Node) => runMakeRoom([node.id]),
    [runMakeRoom],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      changes.forEach((change) => {
        if (change.type === "position" && change.position) {
          onNodePositionChange(change.id, change.position);
        }
      });
    },
    [onNodePositionChange],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      changes.forEach((change) => {
        if (change.type === "remove") onDeleteEdge(change.id);
        if (change.type === "select")
          onSelectEdge(change.selected ? change.id : null);
      });
    },
    [onDeleteEdge, onSelectEdge],
  );

  const handleConnect = useCallback((connection: Connection) => {
    if (
      connection.source &&
      connection.target &&
      connection.source !== connection.target
    ) {
      setPendingConnection({
        source: connection.source,
        target: connection.target,
      });
      setPendingLabel("");
    }
  }, []);

  const confirmConnect = useCallback(() => {
    if (!pendingConnection) return;
    onConnect({
      ...pendingConnection,
      label: pendingLabel.trim() || undefined,
    });
    setPendingConnection(null);
  }, [pendingConnection, pendingLabel, onConnect]);

  const cancelConnect = useCallback(() => {
    setPendingConnection(null);
  }, []);

  useEffect(() => {
    if (!pendingConnection) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancelConnect();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [pendingConnection, cancelConnect]);

  // Clicking a waypoint or empty canvas also ends a search, so there's no
  // box to clear.
  const onNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => {
      // Clicking a waypoint: the next new one goes just below it, not on it.
      const h = getInternalNode(node.id)?.measured.height ?? NEW_NODE_HEIGHT;
      const wNode = getInternalNode(node.id)?.measured.width ?? NEW_NODE_WIDTH;
      lastClickRef.current = {
        x: node.position.x + wNode / 2,
        y: node.position.y + h + NEW_NODE_HEIGHT,
      };
      onSelectWaypoint(node.id);
      onSelectEdge(null);
      if (searchQuery) onSearchChange("");
    },
    [
      onSelectWaypoint,
      onSelectEdge,
      searchQuery,
      onSearchChange,
      getInternalNode,
    ],
  );

  const onNodeDoubleClick = useCallback(
    (_: React.MouseEvent, node: Node) => onEditWaypoint(node.id),
    [onEditWaypoint],
  );

  const onPaneClick = useCallback(
    (e: React.MouseEvent) => {
      lastClickRef.current = screenToFlowPosition({
        x: e.clientX,
        y: e.clientY,
      });
      onSelectWaypoint(null);
      onSelectEdge(null);
      if (searchQuery) onSearchChange("");
    },
    [
      onSelectWaypoint,
      onSelectEdge,
      searchQuery,
      onSearchChange,
      screenToFlowPosition,
    ],
  );

  const onEdgeClick = useCallback(
    (_: React.MouseEvent, edge: Edge) => {
      onSelectEdge(edge.id);
    },
    [onSelectEdge],
  );

  const tourHeader = tourName && (
    <TourHeader key={tourId} name={tourName} description={tourDescription} />
  );

  const waypointControls = (
    <div
      ref={controlsRef}
      className={`flex flex-wrap gap-2 ${panelCollapsed ? "absolute top-3 right-3 z-10 max-w-[calc(100%-1.5rem)]" : ""}`}
    >
      <button
        onClick={onAddWaypointClick}
        data-testid={
          panelCollapsed ? "canvas-add-waypoint" : "panel-add-waypoint"
        }
        className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        <Plus aria-hidden="true" className="h-4 w-4" />
        Add waypoint
      </button>
      <input
        ref={searchInputRef}
        type="text"
        aria-label="Search waypoints"
        value={searchQuery}
        onChange={(e) => onSearchInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") stepMatch(e.shiftKey ? -1 : 1);
          if (e.key === "Escape") onSearchChange("");
        }}
        placeholder="Search…"
        className="h-10 min-w-0 basis-32 grow shrink rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-700 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      />
      {searchQuery.trim() && (
        <div
          data-testid="search-counter"
          className="flex h-10 items-center gap-1 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-700"
        >
          {searching ? (
            <>
              <button
                onClick={() => stepMatch(-1)}
                aria-label="Previous match"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:text-blue-600"
              >
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              </button>
              <span className="tabular-nums whitespace-nowrap">
                {matchIndex + 1} of {matchIds.length}
              </span>
              <button
                onClick={() => stepMatch(1)}
                aria-label="Next match"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:text-blue-600"
              >
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </>
          ) : (
            <span className="text-gray-500 whitespace-nowrap">No matches</span>
          )}
          <button
            onClick={() => onSearchChange("")}
            aria-label="Exit search"
            title="Exit search"
            className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
  const panelControls =
    !panelCollapsed && controlsTarget
      ? createPortal(waypointControls, controlsTarget)
      : null;

  if (waypoints.length === 0) {
    return (
      <div className="h-full w-full flex flex-col">
        {panelControls}
        {tourHeader}
        <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-start pt-16 pb-8 px-4 text-gray-400 flex-col gap-3">
          <p>No waypoints yet.</p>
          <FirstToursCard />
          <p className="mt-2 text-gray-500">
            Or manually start adding waypoints:
          </p>
          <button
            onClick={onAddWaypointClick}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm hover:bg-blue-700"
          >
            Add first waypoint
          </button>
          {importControl}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full w-full flex flex-col">
      {panelControls}
      <div
        ref={layoutMeasurementsRef}
        aria-hidden="true"
        className="fixed invisible pointer-events-none -left-2500 top-0"
      >
        {waypoints.map((waypoint) => (
          <div
            key={waypoint.id}
            data-layout-measure={waypoint.id}
            className={`${WAYPOINT_NODE_CLASS} ${WAYPOINT_COLORS[waypoint.type]} w-max`}
          >
            <WaypointNodeContent waypoint={waypoint} />
          </div>
        ))}
      </div>
      {tourHeader}
      <div
        // Waypoints slide aside while making room, and only then (drags stay instant).
        className={`flex-1 min-h-0 relative @container ${roomAnimating ? "[&_.react-flow__node]:[transition:transform_300ms_ease]" : ""}`}
        ref={paneRef}
        onMouseMove={onPaneMouseMove}
      >
        <ReactFlow
          // NEXT_PUBLIC_CANVAS_COLOR (app/lib/project.ts); unset, React Flow's white.
          style={CANVAS_COLOR ? { background: CANVAS_COLOR } : undefined}
          nodes={nodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={handleConnect}
          onNodeClick={onNodeClick}
          onNodeDoubleClick={onNodeDoubleClick}
          onNodeDragStop={onNodeDragStop}
          nodesDraggable={!positionsLocked}
          onPaneClick={onPaneClick}
          onEdgeClick={onEdgeClick}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          // React Flow's default minimum is 0.5, too close to show a large map
          // whole; 0.1 lets scrolling out and the fit-view control reach it.
          minZoom={0.1}
          deleteKeyCode={null}
        >
          <Background />
          <Controls />
          {/* A search with matches takes over the tour's spotlight, and its bubble. */}
          {tourBubble && !searching && <StopBubble bubble={tourBubble} />}
          {panelCollapsed && waypointControls}
          {pendingConnection && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/20">
              <div
                ref={connectionDialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="connection-label-title"
                tabIndex={-1}
                className="bg-white rounded-xl shadow-xl p-5 w-72"
              >
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    confirmConnect();
                  }}
                  className="flex flex-col gap-3"
                >
                  <h2
                    id="connection-label-title"
                    className="text-sm font-medium text-gray-800"
                  >
                    Add a label to this connection
                  </h2>
                  <label
                    htmlFor="connection-label"
                    className="text-sm text-gray-700"
                  >
                    Label <span className="text-gray-500">(optional)</span>
                  </label>
                  <input
                    id="connection-label"
                    className="border border-gray-300 rounded px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    value={pendingLabel}
                    onChange={(e) => setPendingLabel(e.target.value)}
                    placeholder="e.g. depends on, implements…"
                  />
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={cancelConnect}
                      className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    >
                      Add Connection
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </ReactFlow>
      </div>
    </div>
  );
}

// Empty-map pointer to the first-tours skill in the Cognitive Tours plugin
// for Claude Code (plugins/cognitive-tours). A web page can't run a skill
// (it runs in the user's terminal, in their checkout), so this copies the
// command with this site's address filled in. The header's "Claude Code
// skills" panel (ClaudeCodePanel.tsx) lists all five the same way.
function FirstToursCard() {
  const origin = useSiteOrigin();

  return (
    <section
      aria-label="Don't start from a blank page"
      className="mt-2 w-full max-w-md rounded-lg border border-gray-200 bg-white p-4 text-left text-sm text-gray-700"
    >
      <h2 className="text-base font-semibold text-gray-900">
        Don&apos;t start from a blank page
      </h2>
      <p className="mt-2">
        New to this repo? Open Claude Code inside it and run the{" "}
        <code>first-tours</code>
        {" skill"}. It reads the code and docs, then adds a starting map here:
        about a dozen waypoints and two short tours (one from the user&apos;s
        side, one from the builder&apos;s; at most 8 stops each).
      </p>
      <p className="mt-2">
        It shows you the plan before adding anything, and marks everything it
        adds as drafted by Claude, for you to check and rewrite in your own
        words.
      </p>
      <div className="mt-3">
        <CopyCommand
          command={skillCommand("first-tours", origin)}
          testId="first-tours-command"
          copyLabel="Copy command"
        />
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Needs the{" "}
        <a
          href={PLUGIN_INSTALL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline hover:text-gray-700"
        >
          Cognitive Tours plugin
        </a>{" "}
        for Claude Code. The skill offers to remember this site, so later skills
        need only <code>/cognitive-tours:</code> and their name. This card only
        appears while the map is completely empty.
      </p>
    </section>
  );
}

export default function WaypointGraph(props: WaypointGraphProps) {
  return (
    <ReactFlowProvider>
      <Graph {...props} />
    </ReactFlowProvider>
  );
}
