"use client";

import {
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { ChevronLeft, ChevronRight, Github } from "lucide-react";
import type {
  Waypoint,
  WaypointEdge,
  Tour,
  TourStop,
  FilterState,
} from "@/app/lib/types";
import { WAYPOINT_TYPES } from "@/app/lib/types";
import WaypointGraph, { type TourBubble } from "./WaypointGraph";
import WaypointDetail, {
  EdgeDetail,
  type PanelEditGuard,
} from "./WaypointDetail";
import TourBar from "./TourBar";
import TourMarkdownView from "./TourMarkdownView";
import WaypointForm from "./WaypointForm";
import {
  SITE_COLOR,
  SITE_NOTICE,
  START_HERE_TOUR,
  pickStartHereTourId,
} from "@/app/lib/project";
import { ClaudeCodeSkillsButton } from "@/app/components/ClaudeCodePanel";
import { StartHere } from "@/app/components/StartHere";
import { EDIT_PASSCODE_HEADER } from "@/app/lib/edit-passcode";
import { useRepoUrl } from "@/app/lib/repo";
import { stopKey, useSeen } from "@/app/lib/seen";
import { useDialogFocus } from "@/app/lib/use-dialog-focus";
import ImportMap from "./ImportMap";
import {
  ImportPreviewChanged,
  type ImportPreview,
  type MapData,
} from "@/app/lib/import-map";
import {
  parseRecoveryPositions,
  type LayoutPosition,
} from "@/app/lib/layout-save";
import type { WaypointSize } from "@/app/lib/elk-layout";

type FormState =
  | { open: false }
  | { open: true; mode: "create"; position: { x: number; y: number } | null }
  | { open: true; mode: "edit"; waypoint: Waypoint };

type LoadState = "loading" | "ready" | "error";

// Undo for deletes (this page view only; a reload empties the stack). Each
// entry holds what its delete removed. `saved` settles once the delete has
// reached the server (true if it succeeded), so an undo never races the
// delete it reverses.
type UndoEntry =
  | {
      kind: "waypoint";
      key: number;
      waypoint: Waypoint;
      edges: WaypointEdge[];
      // The stop's old position in each tour it was in, with its narrative.
      stops: {
        tourId: string;
        tourName: string;
        index: number;
        stop: TourStop;
      }[];
      saved: Promise<boolean>;
    }
  | {
      kind: "edge";
      key: number;
      edge: WaypointEdge;
      from: string;
      to: string;
      saved: Promise<boolean>;
    };

const UNDO_LIMIT = 20;
const UNDO_TOAST_MS = 10_000;

function undoMessage(entry: UndoEntry): string {
  return entry.kind === "waypoint"
    ? `Deleted ${entry.waypoint.label}.`
    : `Deleted link ${entry.from} → ${entry.to}.`;
}

// Ctrl/⌘-Z belongs to text undo while you're typing.
function isTyping(): boolean {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable
  );
}

interface BulkDataResponse {
  waypoints: Waypoint[];
  edges: WaypointEdge[];
  tours: Tour[];
}

type ImportResponse = BulkDataResponse & { updatedTours: Tour[] };

const JSON_HEADERS = { "Content-Type": "application/json" };

function withSavedWaypointTime(waypoint: Waypoint, saved: Waypoint): Waypoint {
  if (
    !saved.updatedAt ||
    (waypoint.updatedAt &&
      new Date(waypoint.updatedAt).getTime() >
        new Date(saved.updatedAt).getTime())
  )
    return waypoint;
  return { ...waypoint, updatedAt: saved.updatedAt };
}

// A new id for a waypoint, edge or tour, made in the browser. The timestamp
// alone could repeat when two saves land in the same millisecond (two people
// on one site, or parallel test runs), and the server then refuses the
// second; the random ending makes that practically impossible.
function newId(prefix: "w" | "e" | "t"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function newOrigin(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

const DEFAULT_FILTER_STATE: FilterState = Object.fromEntries(
  WAYPOINT_TYPES.map((t) => [t, true]),
) as FilterState;

// Edit passcode (app/lib/edit-passcode.ts): on a site that has one, writes
// carry it; this browser asks once and remembers it. Sites without one never ask.
const PASSCODE_KEY = "cognitive-tours-edit-passcode";

function savedPasscode(): string | null {
  try {
    return localStorage.getItem(PASSCODE_KEY);
  } catch {
    return null;
  }
}

// Several writes refused at once (e.g. deleting a waypoint's edges) share one prompt.
let passcodePrompt: Promise<string | null> | null = null;

function askForPasscode(again: boolean): Promise<string | null> {
  passcodePrompt ??= Promise.resolve().then(() => {
    const entered = window.prompt(
      again
        ? "That passcode didn't work. Enter this map's edit passcode:"
        : "This map needs a passcode to edit. Enter it once; this browser will remember it.",
    );
    passcodePrompt = null;
    const passcode = entered?.trim() || null;
    if (passcode) {
      try {
        localStorage.setItem(PASSCODE_KEY, passcode);
      } catch {
        // Storage blocked: the passcode works for this edit only.
      }
    }
    return passcode;
  });
  return passcodePrompt;
}

// Saves still on their way to the server; the map doesn't refresh itself
// while any are, so an older copy can't overwrite an optimistic change.
let pendingWrites = 0;

async function apiFetch(url: string, options: RequestInit): Promise<Response> {
  pendingWrites++;
  try {
    let passcode = savedPasscode();
    for (let attempt = 0; attempt < 3; attempt++) {
      const headers = new Headers(options.headers);
      if (passcode) headers.set(EDIT_PASSCODE_HEADER, passcode);
      const res = await fetch(url, { ...options, headers });
      if (res.status !== 401) {
        if (!res.ok) {
          if (url === "/api/import" && res.status === 409) {
            throw new ImportPreviewChanged(
              "The map changed. Review the updated preview before importing.",
            );
          }
          if (
            url === "/api/import" &&
            (res.status === 400 || res.status === 500)
          ) {
            throw new Error(
              res.status === 400
                ? "The file was rejected or its positions cannot be placed safely. Nothing was imported."
                : "Import failed. Nothing was imported.",
            );
          }
          throw new Error(`HTTP ${res.status}`);
        }
        return res;
      }
      passcode = await askForPasscode(passcode !== null);
      if (!passcode)
        throw new Error("Edit cancelled: this map needs a passcode");
    }
    throw new Error("HTTP 401");
  } finally {
    pendingWrites--;
  }
}

export default function CognitiveToursApp() {
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [edges, setEdges] = useState<WaypointEdge[]>([]);
  const [tours, setTours] = useState<Tour[]>([]);
  const [selectedWaypointId, setSelectedWaypointId] = useState<string | null>(
    null,
  );
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [activeTourStep, setActiveTourStepRaw] = useState<number>(0);
  const [form, setForm] = useState<FormState>({ open: false });
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [filterState, setFilterState] =
    useState<FilterState>(DEFAULT_FILTER_STATE);
  const [searchQuery, setSearchQuery] = useState("");
  const [markdownViewOpen, setMarkdownViewOpen] = useState(false);
  const [tourEditorOpen, setTourEditorOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [layoutRecoveryAvailable, setLayoutRecoveryAvailable] = useState(false);
  const layoutRecoveryRequest = useRef(0);
  const [positionsLocked, setPositionsLocked] = useState(false);
  const positionsLockedRef = useRef(false);
  const [layoutOperation, setLayoutOperation] = useState<
    "apply" | "undo" | null
  >(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [waypointControlsTarget, setWaypointControlsTarget] =
    useState<HTMLDivElement | null>(null);
  // During a tour the graph follows the current stop; overview fits every stop.
  const [tourOverview, setTourOverview] = useState(false);
  const { repoUrl } = useRepoUrl();
  const [tourSuspended, setTourSuspended] = useState(false);
  // Per-node debounce map for position changes (onNodesChange fires on every drag frame).
  const positionDebounceMap = useRef<
    Map<
      string,
      { timer: ReturnType<typeof setTimeout>; position: Waypoint["position"] }
    >
  >(new Map());
  const positionSaves = useRef<Map<string, Promise<boolean>>>(new Map());
  const failedPositionSaves = useRef<Map<string, Waypoint["position"]>>(
    new Map(),
  );
  // Set by WaypointGraph while the map is shown: where a new waypoint should go.
  const placementRef = useRef<(() => { x: number; y: number } | null) | null>(
    null,
  );
  const layoutMeasureRef = useRef<(() => Map<string, WaypointSize>) | null>(
    null,
  );

  // Red "new" halo on what this browser hasn't seen yet (app/lib/seen.ts).
  const {
    newAtLoad,
    arrivedAfterLoad,
    isNewWaypoint,
    isNewStop,
    markWaypointsSeen,
    markStopsSeen,
  } = useSeen(waypoints, tours, loadState === "ready");
  // Waypoints the graph should make room for (app/lib/make-room.ts): ones you
  // create, once per page load the new ones a skill or teammate added, and
  // those that turn up when the map refreshes on your return to the tab.
  const [createdNeedingRoom, setCreatedNeedingRoom] = useState<string[]>([]);
  const [roomMadeOnLoad, setRoomMadeOnLoad] = useState(false);
  const [arrivedRoomed, setArrivedRoomed] = useState(0);
  const makeRoomFor = useMemo(
    () => [
      ...(roomMadeOnLoad ? [] : newAtLoad),
      ...arrivedAfterLoad.slice(arrivedRoomed),
      ...createdNeedingRoom,
    ],
    [
      roomMadeOnLoad,
      newAtLoad,
      arrivedAfterLoad,
      arrivedRoomed,
      createdNeedingRoom,
    ],
  );
  // What you just created glows, like a skill's new waypoint, until you click
  // into its Description field or it has a description (this page view only),
  // and the map zooms to it. On load, the map zooms to fit the new waypoints a
  // skill or teammate added (they glow via the seen list).
  const [justCreated, setJustCreated] = useState<string[]>([]);
  const [createdFocus, setCreatedFocus] = useState<{
    ids: string[];
    key: number;
  } | null>(null);
  const previewImport = useCallback(
    async (data: MapData): Promise<ImportPreview> => {
      const response = await apiFetch("/api/import/preview", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(data),
      });
      const preview = (await response.json()) as ImportPreview;
      if (!Array.isArray(preview.tourChanges)) {
        throw new Error(
          "Could not preview tour changes. Reload the page and try again.",
        );
      }
      return preview;
    },
    [],
  );
  const importMap = useCallback(
    async (data: MapData, token: string, replaceTourIds: string[]) => {
      const response = await apiFetch("/api/import", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ data, token, replaceTourIds }),
      });
      let imported: ImportResponse;
      try {
        imported = (await response.json()) as ImportResponse;
        if (!Array.isArray(imported.updatedTours))
          throw new Error("Missing updated tours.");
      } catch {
        throw new Error(
          "The import was saved, but the map could not be refreshed. Reload the page.",
        );
      }
      markWaypointsSeen(imported.waypoints.map((w) => w.id));
      markStopsSeen(
        [...imported.tours, ...imported.updatedTours].flatMap((t) =>
          t.stops.map((s) => stopKey(t.id, s.waypointId)),
        ),
      );
      setWaypoints((prev) => [...prev, ...imported.waypoints]);
      setEdges((prev) => [...prev, ...imported.edges]);
      setTours((prev) => {
        const updated = new Map(imported.updatedTours.map((t) => [t.id, t]));
        return [...prev.map((t) => updated.get(t.id) ?? t), ...imported.tours];
      });
      if (imported.waypoints.length > 0)
        setCreatedFocus({
          ids: imported.waypoints.map((w) => w.id),
          key: Date.now(),
        });
      setImportOpen(false);
    },
    [markWaypointsSeen, markStopsSeen],
  );
  const focusRequest = useMemo(
    () =>
      createdFocus ??
      (newAtLoad.length > 0 ? { ids: newAtLoad, key: 0 } : null),
    [createdFocus, newAtLoad],
  );
  const clearJustCreated = useCallback((id: string | null) => {
    if (id)
      setJustCreated((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : prev,
      );
  }, []);
  const onRoomMade = useCallback(() => {
    setCreatedNeedingRoom([]);
    if (newAtLoad.length > 0) setRoomMadeOnLoad(true);
    setArrivedRoomed(arrivedAfterLoad.length);
  }, [newAtLoad, arrivedAfterLoad]);
  // Selecting a waypoint doesn't count as seeing it: its red halo stays until
  // you click into its Description field (WaypointForm) or it has one. The
  // same goes for the glow on one you just created.
  const glowingCreated = useMemo(
    () =>
      justCreated.filter(
        (id) => !waypoints.find((w) => w.id === id)?.description?.trim(),
      ),
    [justCreated, waypoints],
  );

  // Filter panel's "New to you only": show just the waypoints with a red halo
  // (new to this browser, or just created). It unticks itself once none are
  // left, so you're never left looking at an empty map.
  const newWaypointIds = useMemo(
    () =>
      new Set(
        waypoints
          .filter((w) => isNewWaypoint(w) || glowingCreated.includes(w.id))
          .map((w) => w.id),
      ),
    [waypoints, isNewWaypoint, glowingCreated],
  );
  const [newOnly, setNewOnly] = useState(false);
  if (newOnly && newWaypointIds.size === 0) setNewOnly(false);

  const selectedWaypoint =
    waypoints.find((w) => w.id === selectedWaypointId) ?? null;
  const selectedEdge = edges.find((edge) => edge.id === selectedEdgeId) ?? null;
  const activeTour = tours.find((t) => t.id === activeTourId) ?? null;
  const activeTourLength = activeTour?.stops.length ?? 0;
  const currentStopWaypointId =
    activeTour?.stops[activeTourStep]?.waypointId ?? null;
  const currentNarrative =
    activeTour?.stops[activeTourStep]?.narrative?.trim() ?? "";
  const showingMarkdown = markdownViewOpen && !!activeTour;

  // The map as last loaded from the server (its JSON), so a refresh that
  // finds nothing new changes nothing.
  const lastLoadedRef = useRef("");

  // T015: Startup fetch — load all persisted data on mount.
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/data");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const data = JSON.parse(text) as BulkDataResponse;
        lastLoadedRef.current = text;
        setWaypoints(data.waypoints);
        setEdges(data.edges);
        setTours(data.tours);
        setLoadState("ready");
      } catch {
        setLoadState("error");
      }
    })();
  }, []);

  const clearErrorAfterDelay = useCallback(() => {
    setTimeout(() => setErrorMessage(null), 5000);
  }, []);

  const refreshLayoutRecovery = useCallback(async () => {
    const requestId = ++layoutRecoveryRequest.current;
    try {
      const response = await fetch("/api/layout", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: { available: boolean } = await response.json();
      if (requestId === layoutRecoveryRequest.current)
        setLayoutRecoveryAvailable(data.available);
    } catch (error) {
      if (requestId !== layoutRecoveryRequest.current) return;
      console.error("Failed to check layout recovery:", error);
      setErrorMessage("Could not check whether a layout can be restored.");
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(refreshLayoutRecovery);
    const onFocus = () => void refreshLayoutRecovery();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshLayoutRecovery]);

  // Undo for deletes: a stack of the last UNDO_LIMIT deletes (a ref, so two
  // quick Ctrl/⌘-Z presses never undo the same one twice), and a toast for
  // the most recent, shown for 10 seconds or until the next delete.
  const undoStackRef = useRef<UndoEntry[]>([]);
  const undoKeyRef = useRef(0);
  const [undoToast, setUndoToast] = useState<UndoEntry | null>(null);

  // Refresh on return (Nov 11): when you come back to the tab (say, after
  // running a suggest skill in the terminal), reload the map quietly, so what
  // a skill or teammate added appears with its red halo. At most every 5 s;
  // never while a form, the tour editor or a dialog is open, a save is on its
  // way, or a waypoint is being dragged (it tries again on the next return).
  // Selection, the active tour, the camera and filters stay as they are.
  const busyRef = useRef(false);
  useLayoutEffect(() => {
    busyRef.current = form.open || tourEditorOpen || loadState !== "ready";
  }, [form.open, tourEditorOpen, loadState]);
  useEffect(() => {
    let lastTry = 0;
    const blocked = () =>
      busyRef.current ||
      positionsLockedRef.current ||
      pendingWrites > 0 ||
      positionDebounceMap.current.size > 0 ||
      failedPositionSaves.current.size > 0 ||
      !!document.querySelector('[role="dialog"], .react-flow__node.dragging');
    const refresh = async () => {
      if (document.visibilityState !== "visible" || blocked()) return;
      if (Date.now() - lastTry < 5000) return;
      lastTry = Date.now();
      try {
        const res = await fetch("/api/data", { cache: "no-store" });
        if (!res.ok) return;
        const text = await res.text();
        if (text === lastLoadedRef.current || blocked()) return;
        const data = JSON.parse(text) as BulkDataResponse;
        lastLoadedRef.current = text;
        setWaypoints(data.waypoints);
        setEdges(data.edges);
        setTours(data.tours);
        const waypointIds = new Set(data.waypoints.map((w) => w.id));
        const edgeIds = new Set(data.edges.map((e) => e.id));
        setSelectedWaypointId((prev) =>
          prev && !waypointIds.has(prev) ? null : prev,
        );
        setSelectedEdgeId((prev) => (prev && !edgeIds.has(prev) ? null : prev));
        setActiveTourId((prev) =>
          prev && !data.tours.some((t) => t.id === prev) ? null : prev,
        );
        // A delete someone undid or redid elsewhere: don't let undo duplicate it.
        undoStackRef.current = undoStackRef.current.filter((e) =>
          e.kind === "waypoint"
            ? !waypointIds.has(e.waypoint.id)
            : !edgeIds.has(e.edge.id),
        );
      } catch {
        // Offline or a hiccup: keep what's shown; the next return tries again.
      }
    };
    const onReturn = () => void refresh();
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, []);

  useEffect(() => {
    if (!undoToast) return;
    const timer = setTimeout(() => setUndoToast(null), UNDO_TOAST_MS);
    return () => clearTimeout(timer);
  }, [undoToast]);

  const pushUndo = useCallback((entry: UndoEntry) => {
    undoStackRef.current = [...undoStackRef.current, entry].slice(-UNDO_LIMIT);
    setUndoToast(entry);
  }, []);

  // A delete that failed was already rolled back, so there's nothing to undo.
  const dropUndo = useCallback((key: number) => {
    undoStackRef.current = undoStackRef.current.filter((e) => e.key !== key);
    setUndoToast((t) => (t?.key === key ? null : t));
  }, []);

  const selectWaypoint = useCallback(
    (id: string | null) => {
      setSelectedWaypointId(id);
      setSelectedEdgeId(null);
      // Clicking a waypoint always shows it in the panel, even if the panel
      // was collapsed.
      if (id !== null) setPanelCollapsed(false);
      // During a tour, clicking another node suspends the tour rather than
      // ending it (the bubble goes; the panel offers Resume tour), and
      // clicking the current stop again resumes it.
      if (activeTour && id !== null) {
        if (id !== currentStopWaypointId) {
          setTourSuspended(true);
        } else {
          setTourSuspended(false);
        }
      }
    },
    [activeTour, currentStopWaypointId],
  );

  const selectEdge = useCallback((id: string | null) => {
    setSelectedEdgeId(id);
    if (id !== null) {
      setSelectedWaypointId(null);
      setPanelCollapsed(false);
    }
  }, []);

  // An in-place edit open in the panel, and a move waiting on "Save your
  // changes?" (Save / Discard / Keep editing) because of it.
  const panelEditRef = useRef<PanelEditGuard | null>(null);
  const [leaveAction, setLeaveAction] = useState<(() => void) | null>(null);
  const leaveDialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(!!leaveAction, leaveDialogRef);
  useEffect(() => {
    if (!leaveAction) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setLeaveAction(null);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [leaveAction]);

  const guardPanelEdit = useCallback((action: () => void) => {
    if (panelEditRef.current?.dirty) setLeaveAction(() => action);
    else action();
  }, []);

  const resumeTour = useCallback(() => {
    setTourSuspended(false);
    setTourOverview(false);
    setSelectedWaypointId(currentStopWaypointId);
  }, [currentStopWaypointId]);

  // T018
  const createWaypoint = useCallback(
    (
      data: Omit<Waypoint, "id" | "position">,
      placement: { x: number; y: number } | null,
    ) => {
      const id = newId("w");
      // Normally where the cursor last was on the map (see WaypointGraph's
      // placementRef). When the map isn't showing (markdown view, or the
      // empty-map screen), fall back to the top-right corner of the map.
      const maxX =
        waypoints.length > 0
          ? Math.max(...waypoints.map((w) => w.position.x))
          : 400;
      const minY =
        waypoints.length > 0
          ? Math.min(...waypoints.map((w) => w.position.y))
          : 100;
      const position = placement ?? { x: maxX + 150, y: minY };
      const newWaypoint: Waypoint = {
        id,
        position,
        ...data,
        origin: newOrigin(),
      };
      markWaypointsSeen([id]); // your own waypoint is never "new" to you
      setWaypoints((prev) => [...prev, newWaypoint]);
      setCreatedNeedingRoom((prev) => [...prev, id]);
      setJustCreated((prev) => [...prev, id]);
      setCreatedFocus({ ids: [id], key: Date.now() });
      void (async () => {
        try {
          const response = await apiFetch("/api/waypoints", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify(newWaypoint),
          });
          const saved = (await response.json()) as Waypoint;
          setWaypoints((prev) =>
            prev.map((w) =>
              w.id === id ? withSavedWaypointTime(w, saved) : w,
            ),
          );
        } catch {
          setWaypoints((prev) => prev.filter((w) => w.id !== id));
          setErrorMessage("Failed to save waypoint.");
          clearErrorAfterDelay();
        }
      })();
    },
    [waypoints, clearErrorAfterDelay, markWaypointsSeen],
  );

  // T019
  const updateWaypoint = useCallback(
    (id: string, data: Partial<Omit<Waypoint, "id">>) => {
      const original = waypoints.find((w) => w.id === id);
      if (!original) return;
      setWaypoints((prev) =>
        prev.map((w) => (w.id === id ? { ...w, ...data } : w)),
      );
      void (async () => {
        try {
          const response = await apiFetch(`/api/waypoints/${id}`, {
            method: "PUT",
            headers: JSON_HEADERS,
            body: JSON.stringify(data),
          });
          const saved = (await response.json()) as Waypoint;
          setWaypoints((prev) =>
            prev.map((w) =>
              w.id === id ? withSavedWaypointTime(w, saved) : w,
            ),
          );
        } catch {
          setWaypoints((prev) => prev.map((w) => (w.id === id ? original : w)));
          setErrorMessage("Failed to update waypoint.");
          clearErrorAfterDelay();
        }
      })();
    },
    [waypoints, clearErrorAfterDelay],
  );

  // T021 — cascade: waypoint + its edges + tour membership
  const deleteWaypoint = useCallback(
    (id: string) => {
      const waypointSnapshot = waypoints;
      const edgeSnapshot = edges;
      const tourSnapshot = tours;
      const removedEdges = edges.filter(
        (e) => e.source === id || e.target === id,
      );
      const modifiedTours = tours
        .filter((t) => t.stops.some((s) => s.waypointId === id))
        .map((t) => ({
          ...t,
          stops: t.stops.filter((s) => s.waypointId !== id),
        }));
      const deleted = waypoints.find((w) => w.id === id);
      const undoKey = ++undoKeyRef.current;

      setWaypoints((prev) => prev.filter((w) => w.id !== id));
      setEdges((prev) =>
        prev.filter((e) => e.source !== id && e.target !== id),
      );
      setSelectedEdgeId((prev) =>
        prev && removedEdges.some((edge) => edge.id === prev) ? null : prev,
      );
      setTours((prev) =>
        prev.map((t) =>
          t.stops.some((s) => s.waypointId === id)
            ? { ...t, stops: t.stops.filter((s) => s.waypointId !== id) }
            : t,
        ),
      );
      setSelectedWaypointId((prev) => (prev === id ? null : prev));

      const saved = (async () => {
        try {
          await apiFetch(`/api/waypoints/${id}`, { method: "DELETE" });
          await Promise.all(
            removedEdges.map((e) =>
              apiFetch(`/api/edges/${e.id}`, { method: "DELETE" }),
            ),
          );
          await Promise.all(
            modifiedTours.map((t) =>
              apiFetch(`/api/tours/${t.id}`, {
                method: "PUT",
                headers: JSON_HEADERS,
                body: JSON.stringify({ stops: t.stops }),
              }),
            ),
          );
          return true;
        } catch {
          setWaypoints(waypointSnapshot);
          setEdges(edgeSnapshot);
          setTours(tourSnapshot);
          dropUndo(undoKey);
          setErrorMessage("Failed to delete waypoint.");
          clearErrorAfterDelay();
          return false;
        }
      })();

      if (deleted) {
        pushUndo({
          kind: "waypoint",
          key: undoKey,
          waypoint: deleted,
          edges: removedEdges,
          stops: tours.flatMap((t) => {
            const index = t.stops.findIndex((s) => s.waypointId === id);
            return index < 0
              ? []
              : [
                  {
                    tourId: t.id,
                    tourName: t.name,
                    index,
                    stop: t.stops[index],
                  },
                ];
          }),
          saved,
        });
      }
    },
    [waypoints, edges, tours, clearErrorAfterDelay, pushUndo, dropUndo],
  );

  // T022
  const addEdge = useCallback(
    (connection: { source: string; target: string; label?: string }) => {
      if (connection.source === connection.target) return;
      const id = newId("e");
      const newEdge: WaypointEdge = { id, ...connection, origin: newOrigin() };
      setEdges((prev) => [...prev, newEdge]);
      void (async () => {
        try {
          await apiFetch("/api/edges", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify(newEdge),
          });
        } catch {
          setEdges((prev) => prev.filter((e) => e.id !== id));
          setErrorMessage("Failed to save connection.");
          clearErrorAfterDelay();
        }
      })();
    },
    [clearErrorAfterDelay],
  );

  // T023
  const deleteEdge = useCallback(
    (id: string) => {
      const snapshot = edges.find((e) => e.id === id);
      const undoKey = ++undoKeyRef.current;
      setEdges((prev) => prev.filter((e) => e.id !== id));
      setSelectedEdgeId((prev) => (prev === id ? null : prev));
      const saved = (async () => {
        try {
          await apiFetch(`/api/edges/${id}`, { method: "DELETE" });
          return true;
        } catch {
          if (snapshot) setEdges((prev) => [...prev, snapshot]);
          dropUndo(undoKey);
          setErrorMessage("Failed to delete connection.");
          clearErrorAfterDelay();
          return false;
        }
      })();
      if (snapshot) {
        const labelOf = (wid: string) =>
          waypoints.find((w) => w.id === wid)?.label ?? wid;
        pushUndo({
          kind: "edge",
          key: undoKey,
          edge: snapshot,
          from: labelOf(snapshot.source),
          to: labelOf(snapshot.target),
          saved,
        });
      }
    },
    [edges, waypoints, clearErrorAfterDelay, pushUndo, dropUndo],
  );

  // Put back what a waypoint delete removed: the waypoint (same id), its
  // links, and its stop in each tour, at its old position in the tour's
  // current stop list, so stops added or moved since are kept. Restores
  // what it can and says what it couldn't (e.g. a tour deleted meanwhile).
  const restoreWaypoint = useCallback(
    (entry: Extract<UndoEntry, { kind: "waypoint" }>) => {
      const { waypoint } = entry;
      if (waypoints.some((w) => w.id === waypoint.id)) return;
      const problems: string[] = [];

      const linksBack = entry.edges.filter((e) => {
        const other = e.source === waypoint.id ? e.target : e.source;
        return other === waypoint.id || waypoints.some((w) => w.id === other);
      });
      const linksGone = entry.edges.length - linksBack.length;
      if (linksGone > 0)
        problems.push(
          `${linksGone} link${linksGone === 1 ? "" : "s"} to waypoints that are gone`,
        );

      const tourStops = entry.stops.flatMap(
        ({ tourId, tourName, index, stop }) => {
          const tour = tours.find((t) => t.id === tourId);
          if (!tour) {
            problems.push(`its stop in "${tourName}" (that tour is gone)`);
            return [];
          }
          if (tour.stops.some((s) => s.waypointId === waypoint.id)) return [];
          const stops = [...tour.stops];
          stops.splice(Math.min(index, stops.length), 0, stop);
          return [{ tourId, tourName, stops }];
        },
      );

      const removeStopFrom = (tourIds: string[]) =>
        setTours((prev) =>
          prev.map((t) =>
            tourIds.includes(t.id)
              ? {
                  ...t,
                  stops: t.stops.filter((s) => s.waypointId !== waypoint.id),
                }
              : t,
          ),
        );

      markWaypointsSeen([waypoint.id]); // not new to you: you made it, or saw it before
      markStopsSeen(tourStops.map((ts) => stopKey(ts.tourId, waypoint.id)));
      setWaypoints((prev) => [...prev, waypoint]);
      setEdges((prev) => [...prev, ...linksBack]);
      setTours((prev) =>
        prev.map((t) => {
          const back = tourStops.find((ts) => ts.tourId === t.id);
          return back ? { ...t, stops: back.stops } : t;
        }),
      );

      void (async () => {
        // A failed delete was rolled back already and left nothing to undo.
        if (!(await entry.saved)) return;
        try {
          await apiFetch("/api/waypoints", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify({
              ...waypoint,
              updatedAt: waypoint.updatedAt ?? null,
            }),
          });
        } catch {
          setWaypoints((prev) => prev.filter((w) => w.id !== waypoint.id));
          setEdges((prev) =>
            prev.filter((e) => !linksBack.some((l) => l.id === e.id)),
          );
          removeStopFrom(tourStops.map((ts) => ts.tourId));
          setErrorMessage(`Couldn't undo: ${waypoint.label} wasn't restored.`);
          clearErrorAfterDelay();
          return;
        }

        const linkResults = await Promise.allSettled(
          linksBack.map((e) =>
            apiFetch("/api/edges", {
              method: "POST",
              headers: JSON_HEADERS,
              body: JSON.stringify(e),
            }),
          ),
        );
        const linksFailed = linksBack.filter(
          (_, i) => linkResults[i].status === "rejected",
        );
        if (linksFailed.length > 0) {
          setEdges((prev) =>
            prev.filter((e) => !linksFailed.some((l) => l.id === e.id)),
          );
          problems.push(
            `${linksFailed.length} link${linksFailed.length === 1 ? "" : "s"}`,
          );
        }

        const stopResults = await Promise.allSettled(
          tourStops.map((ts) =>
            apiFetch(`/api/tours/${ts.tourId}`, {
              method: "PUT",
              headers: JSON_HEADERS,
              body: JSON.stringify({ stops: ts.stops }),
            }),
          ),
        );
        const stopsFailed = tourStops.filter(
          (_, i) => stopResults[i].status === "rejected",
        );
        if (stopsFailed.length > 0) {
          removeStopFrom(stopsFailed.map((ts) => ts.tourId));
          problems.push(
            ...stopsFailed.map((ts) => `its stop in "${ts.tourName}"`),
          );
        }

        if (problems.length > 0) {
          setErrorMessage(
            `Restored ${waypoint.label}, but not ${problems.join(", ")}.`,
          );
          clearErrorAfterDelay();
        }
      })();
    },
    [waypoints, tours, markWaypointsSeen, markStopsSeen, clearErrorAfterDelay],
  );

  const restoreEdge = useCallback(
    (entry: Extract<UndoEntry, { kind: "edge" }>) => {
      const { edge } = entry;
      if (edges.some((e) => e.id === edge.id)) return;
      if (
        !waypoints.some((w) => w.id === edge.source) ||
        !waypoints.some((w) => w.id === edge.target)
      ) {
        setErrorMessage(
          `Couldn't undo: the link ${entry.from} → ${entry.to} joins a waypoint that is gone.`,
        );
        clearErrorAfterDelay();
        return;
      }
      setEdges((prev) => [...prev, edge]);
      void (async () => {
        if (!(await entry.saved)) return;
        try {
          await apiFetch("/api/edges", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify(edge),
          });
        } catch {
          setEdges((prev) => prev.filter((e) => e.id !== edge.id));
          setErrorMessage(
            `Couldn't undo: the link ${entry.from} → ${entry.to} wasn't restored.`,
          );
          clearErrorAfterDelay();
        }
      })();
    },
    [edges, waypoints, clearErrorAfterDelay],
  );

  // Undo the most recent delete still on the stack (toast button or Ctrl/⌘-Z).
  const undoLast = useCallback(() => {
    const entry = undoStackRef.current.at(-1);
    if (!entry) return;
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    setUndoToast(null);
    if (entry.kind === "waypoint") restoreWaypoint(entry);
    else restoreEdge(entry);
  }, [restoreWaypoint, restoreEdge]);

  // T024
  const createTour = useCallback(
    (data: Omit<Tour, "id">) => {
      const id = newId("t");
      const newTour: Tour = { id, ...data, origin: newOrigin() };
      markStopsSeen(data.stops.map((st) => stopKey(id, st.waypointId)));
      setTours((prev) => [...prev, newTour]);
      void (async () => {
        try {
          await apiFetch("/api/tours", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify(newTour),
          });
        } catch {
          setTours((prev) => prev.filter((t) => t.id !== id));
          setErrorMessage("Failed to save tour.");
          clearErrorAfterDelay();
        }
      })();
    },
    [clearErrorAfterDelay, markStopsSeen],
  );

  const deleteTour = useCallback(
    (id: string) => {
      const snapshot = tours;
      setTours((prev) => prev.filter((t) => t.id !== id));
      if (activeTourId === id) {
        setActiveTourId(null);
        setActiveTourStepRaw(0);
      }
      void (async () => {
        try {
          await apiFetch(`/api/tours/${id}`, { method: "DELETE" });
        } catch {
          setTours(snapshot);
          setErrorMessage("Failed to delete tour.");
          clearErrorAfterDelay();
        }
      })();
    },
    [tours, activeTourId, clearErrorAfterDelay],
  );

  // T025
  const updateTour = useCallback(
    (id: string, data: Partial<Omit<Tour, "id">>) => {
      const original = tours.find((t) => t.id === id);
      if (!original) return;
      // Stops you add in the editor are yours, so not "new"; stops that were
      // already there keep their halo until clicked into or narrated.
      if (data.stops) {
        const before = new Set(original.stops.map((st) => st.waypointId));
        markStopsSeen(
          data.stops
            .filter((st) => !before.has(st.waypointId))
            .map((st) => stopKey(id, st.waypointId)),
        );
      }
      setTours((prev) =>
        prev.map((t) => (t.id === id ? { ...t, ...data } : t)),
      );
      void (async () => {
        try {
          await apiFetch(`/api/tours/${id}`, {
            method: "PUT",
            headers: JSON_HEADERS,
            body: JSON.stringify(data),
          });
        } catch {
          setTours((prev) => prev.map((t) => (t.id === id ? original : t)));
          setErrorMessage("Failed to update tour.");
          clearErrorAfterDelay();
        }
      })();
    },
    [tours, clearErrorAfterDelay, markStopsSeen],
  );

  const onToggleMarkdownView = useCallback(
    () => setMarkdownViewOpen((v) => !v),
    [],
  );

  const selectTour = useCallback(
    (id: string | null) => {
      setActiveTourId(id);
      setActiveTourStepRaw(0);
      setTourOverview(false);
      // One panel, About this waypoint, shows the current stop during a tour.
      setPanelCollapsed(false);
      setTourSuspended(false);
      if (!id) {
        setMarkdownViewOpen(false);
        setSelectedWaypointId(null);
      }
      if (id) {
        // No point selecting a stop in markdown view — there's no Prev/Next
        // there to act on it, and markdown view doesn't read selection anyway.
        if (!markdownViewOpen) {
          const tour = tours.find((t) => t.id === id);
          setSelectedWaypointId(tour?.stops[0]?.waypointId ?? null);
        }
        setFilterState(DEFAULT_FILTER_STATE);
        setNewOnly(false);
      }
    },
    [tours, markdownViewOpen],
  );

  // Escape exits the active tour, unless a modal is open (which takes
  // priority and handles its own Escape) or focus is in a text input.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!activeTourId) return;
      if (tourEditorOpen || form.open) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]'))
        return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      guardPanelEdit(() => selectTour(null));
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [activeTourId, tourEditorOpen, form.open, selectTour, guardPanelEdit]);

  // Ctrl/⌘-Z undoes the most recent delete, except while typing or with a
  // form, the tour editor, or a dialog (skills panel, Start here) open.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() !== "z" ||
        !(e.metaKey || e.ctrlKey) ||
        e.shiftKey ||
        e.altKey
      )
        return;
      if (
        form.open ||
        tourEditorOpen ||
        isTyping() ||
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      )
        return;
      if (undoStackRef.current.length === 0) return;
      e.preventDefault();
      undoLast();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [form.open, tourEditorOpen, undoLast]);

  // "Start here" shows the stop bubble by starting a tour, unless one is running:
  // the site's NEXT_PUBLIC_START_HERE_TOUR if it's on the map, else the first.
  const showTourForStartHere = useCallback(() => {
    if (activeTourId) return;
    const id = pickStartHereTourId(tours, START_HERE_TOUR);
    if (id) selectTour(id);
  }, [activeTourId, tours, selectTour]);

  const onNext = useCallback(() => {
    if (!activeTour) return;
    const next = activeTourStep + 1;
    if (next >= activeTour.stops.length) {
      setActiveTourId(null);
      return;
    }
    setActiveTourStepRaw(next);
    setTourOverview(false);
    setSelectedWaypointId(activeTour.stops[next].waypointId);
  }, [activeTour, activeTourStep]);

  const onPrev = useCallback(() => {
    if (!activeTour || activeTourStep === 0) return;
    const prev = activeTourStep - 1;
    setActiveTourStepRaw(prev);
    setTourOverview(false);
    setSelectedWaypointId(activeTour.stops[prev].waypointId);
  }, [activeTour, activeTourStep]);

  // The current stop's speech bubble on the map; hidden while the tour is
  // suspended (another node clicked).
  const nextStopWaypointId = activeTour?.stops[activeTourStep + 1]?.waypointId;
  const tourBubble: TourBubble | null =
    activeTour && currentStopWaypointId && !tourSuspended
      ? {
          waypointId: currentStopWaypointId,
          narrative: currentNarrative,
          nextLabel: nextStopWaypointId
            ? (waypoints.find((w) => w.id === nextStopWaypointId)?.label ??
              nextStopWaypointId)
            : null,
          isFirst: activeTourStep === 0,
          stepNumber: activeTourStep + 1,
          stepCount: activeTourLength,
          overview: tourOverview,
          onPrev: () => guardPanelEdit(onPrev),
          onNext: () => guardPanelEdit(onNext),
          onToggleOverview: () => setTourOverview((o) => !o),
          onExit: () => guardPanelEdit(() => selectTour(null)),
        }
      : null;

  const savePosition = useCallback(
    (id: string, position: Waypoint["position"]) => {
      const previous = positionSaves.current.get(id) ?? Promise.resolve(true);
      const save = previous.then(async () => {
        try {
          await apiFetch(`/api/waypoints/${id}`, {
            method: "PUT",
            headers: JSON_HEADERS,
            body: JSON.stringify({ position }),
          });
          failedPositionSaves.current.delete(id);
          return true;
        } catch {
          failedPositionSaves.current.set(id, position);
          setErrorMessage("Failed to save position.");
          clearErrorAfterDelay();
          return false;
        }
      });
      positionSaves.current.set(id, save);
      void save.then(() => {
        if (positionSaves.current.get(id) === save)
          positionSaves.current.delete(id);
      });
      return save;
    },
    [clearErrorAfterDelay],
  );

  // T020 — debounced per node ID: onNodesChange fires on every drag frame.
  const onNodePositionChange = useCallback(
    (id: string, position: { x: number; y: number }) => {
      if (positionsLockedRef.current) return;
      setWaypoints((prev) =>
        prev.map((w) => (w.id === id ? { ...w, position } : w)),
      );
      const existing = positionDebounceMap.current.get(id);
      if (existing) clearTimeout(existing.timer);
      const timer = setTimeout(() => {
        positionDebounceMap.current.delete(id);
        void savePosition(id, position);
      }, 500);
      positionDebounceMap.current.set(id, { timer, position });
    },
    [savePosition],
  );

  const withPositionsLocked = useCallback(
    async (operation: () => Promise<void>) => {
      if (positionsLockedRef.current)
        throw new Error("A layout operation is already in progress.");
      if (document.querySelector(".react-flow__node.dragging"))
        throw new Error("Finish dragging before changing the layout.");
      positionsLockedRef.current = true;
      setPositionsLocked(true);
      try {
        for (const [id, position] of failedPositionSaves.current) {
          if (
            !positionSaves.current.has(id) &&
            !positionDebounceMap.current.has(id)
          )
            void savePosition(id, position);
        }
        for (const [id, pending] of positionDebounceMap.current) {
          clearTimeout(pending.timer);
          void savePosition(id, pending.position);
        }
        positionDebounceMap.current.clear();
        const results = await Promise.all(positionSaves.current.values());
        if (results.some((saved) => !saved))
          throw new Error("A waypoint position could not be saved.");
        await operation();
      } finally {
        positionsLockedRef.current = false;
        setPositionsLocked(false);
      }
    },
    [savePosition],
  );

  const focusVisibleMap = useCallback(() => {
    const visibleIds = waypoints
      .filter(
        (w) => filterState[w.type] && (!newOnly || newWaypointIds.has(w.id)),
      )
      .map((w) => w.id);
    if (visibleIds.length > 0)
      setCreatedFocus({ ids: visibleIds, key: Date.now() });
  }, [filterState, newOnly, newWaypointIds, waypoints]);

  const undoLayout = useCallback(async () => {
    if (positionsLockedRef.current) return;
    setLayoutOperation("undo");
    try {
      await withPositionsLocked(async () => {
        const response = await apiFetch("/api/layout", { method: "DELETE" });
        const data: { positions: LayoutPosition[] } = await response.json();
        const restored = new Map(data.positions.map((p) => [p.id, p.position]));
        setWaypoints((current) =>
          current.map((w) => ({
            ...w,
            position: restored.get(w.id) ?? w.position,
          })),
        );
        layoutRecoveryRequest.current++;
        setLayoutRecoveryAvailable(false);
        focusVisibleMap();
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setErrorMessage(
        message === "HTTP 409"
          ? "The map's positions changed, or there is no layout to undo. Nothing was restored."
          : message === "A waypoint position could not be saved." ||
              message === "Finish dragging before changing the layout." ||
              message === "A layout operation is already in progress." ||
              message.startsWith("Edit cancelled:")
            ? `${message} Layout was not restored.`
            : "Could not confirm layout restoration. Refresh the map before trying again.",
      );
      void refreshLayoutRecovery();
    } finally {
      setLayoutOperation(null);
    }
  }, [focusVisibleMap, refreshLayoutRecovery, withPositionsLocked]);

  const arrangeLayout = useCallback(async () => {
    if (positionsLockedRef.current) return;
    setLayoutOperation("apply");
    let saveAttempted = false;
    let saved = false;
    try {
      await withPositionsLocked(async () => {
        if (pendingWrites > 0)
          throw new Error("Wait for other changes to finish saving.");
        const measure = layoutMeasureRef.current;
        if (!measure) throw new Error("Could not measure every waypoint.");
        const sizes = measure();
        const { arrangeMap } = await import("@/app/lib/elk-layout");
        const positions = await arrangeMap(waypoints, edges, sizes);
        saveAttempted = true;
        const response = await apiFetch("/api/layout", {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({ waypoints, edges, positions }),
        });
        saved = true;
        layoutRecoveryRequest.current++;
        setLayoutRecoveryAvailable(true);
        const data: unknown = await response.json();
        if (!data || typeof data !== "object" || !("positions" in data))
          throw new Error("Missing saved positions.");
        const applied = parseRecoveryPositions(data.positions);
        const waypointIds = new Set(waypoints.map((w) => w.id));
        if (
          applied.length !== waypointIds.size ||
          applied.some((p) => !waypointIds.has(p.id))
        )
          throw new Error("Saved positions do not match the map.");
        const byId = new Map(applied.map((p) => [p.id, p.position]));
        setWaypoints((current) =>
          current.map((w) => ({
            ...w,
            position: byId.get(w.id) ?? w.position,
          })),
        );
        focusVisibleMap();
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "HTTP 409") {
        setErrorMessage("The map changed. Refresh it before arranging again.");
      } else if (
        message === "A waypoint position could not be saved." ||
        message === "Finish dragging before changing the layout." ||
        message === "A layout operation is already in progress." ||
        message === "Wait for other changes to finish saving." ||
        message.startsWith("Edit cancelled:")
      ) {
        setErrorMessage(`${message} The map was not arranged.`);
      } else if (saved) {
        setErrorMessage(
          "The layout was saved, but the map could not be refreshed. Reload the page.",
        );
      } else if (saveAttempted) {
        setErrorMessage(
          "Could not confirm layout save. Refresh the map before trying again.",
        );
      } else {
        console.error("Could not calculate the map layout:", error);
        setErrorMessage("Could not arrange the map. No layout was saved.");
      }
    } finally {
      setLayoutOperation(null);
    }
  }, [edges, focusVisibleMap, waypoints, withPositionsLocked]);

  // The position is taken when the form opens, so moving the mouse while
  // filling it in doesn't change where the waypoint lands.
  const openCreateForm = useCallback(
    () =>
      setForm({
        open: true,
        mode: "create",
        position: placementRef.current?.() ?? null,
      }),
    [],
  );
  const openEditForm = useCallback(
    (waypoint: Waypoint) => setForm({ open: true, mode: "edit", waypoint }),
    [],
  );
  const editWaypointById = useCallback(
    (id: string) => {
      const waypoint = waypoints.find((w) => w.id === id);
      if (waypoint) openEditForm(waypoint);
    },
    [waypoints, openEditForm],
  );
  const closeForm = useCallback(() => setForm({ open: false }), []);

  const handleFormSave = useCallback(
    (data: Omit<Waypoint, "id" | "position">) => {
      if (form.open && form.mode === "create") {
        createWaypoint(data, form.position);
      } else if (form.open && form.mode === "edit") {
        updateWaypoint(form.waypoint.id, data);
      }
      closeForm();
    },
    [form, createWaypoint, updateWaypoint, closeForm],
  );

  // T016: Loading and error states
  if (loadState === "loading") {
    return (
      <div className="flex items-center justify-center h-screen text-gray-500">
        Loading…
      </div>
    );
  }

  if (loadState === "error") {
    return (
      <div className="flex items-center justify-center h-screen text-red-600">
        Could not load data. Please refresh.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen overflow-hidden">
      {/* NEXT_PUBLIC_SITE_COLOR and NEXT_PUBLIC_SITE_NOTICE (app/lib/project.ts)
          let a site, e.g. a demo, look different so nobody mistakes which one they're on. */}
      <div
        data-testid="app-header"
        inert={positionsLocked}
        className={`shrink-0 border-b border-gray-200 px-4 py-2 ${SITE_COLOR ? "" : "bg-black"}`}
        style={SITE_COLOR ? { backgroundColor: SITE_COLOR } : undefined}
      >
        <div className="grid grid-cols-1 gap-y-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-x-4">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h1 className="text-2xl font-bold text-white">Cognitive Tours</h1>
              <p className="w-full text-xs font-medium text-gray-300 lg:w-auto lg:text-sm lg:font-bold lg:text-gray-200">
                Understanding as a Deliverable
              </p>
            </div>
            {SITE_NOTICE && (
              <p
                data-testid="site-notice"
                role="note"
                className="mt-1 break-words text-xs font-semibold text-yellow-200 lg:text-sm"
              >
                {SITE_NOTICE}
              </p>
            )}
          </div>
          <div
            data-testid="app-header-actions"
            className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end"
          >
            {/* No transform here: it would make the fixed-position walkthrough and skills panel inside it position relative to this box. */}
            {repoUrl && (
              <a
                href={repoUrl}
                target="_blank"
                rel="noreferrer"
                aria-label="Open repository on GitHub"
                title="Open repository on GitHub"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-gray-300 hover:bg-gray-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <Github size={20} aria-hidden="true" />
              </a>
            )}
            <span className="shrink-0">
              <StartHere
                mapIsEmpty={waypoints.length === 0}
                hasTours={tours.length > 0}
                onShowTour={showTourForStartHere}
              />
            </span>
            <span data-start-here="skills" className="shrink-0">
              <ClaudeCodeSkillsButton mapIsEmpty={waypoints.length === 0} />
            </span>
          </div>
        </div>
      </div>
      {/* T017: Error banner for mutation failures */}
      {errorMessage !== null && (
        <div className="bg-red-100 border-l-4 border-red-500 text-red-700 px-4 py-2 text-sm">
          {errorMessage}
        </div>
      )}
      {positionsLocked && (
        <div
          role="status"
          className="bg-blue-50 text-blue-800 px-4 py-2 text-sm"
        >
          {layoutOperation === "apply"
            ? "Arranging and saving the map…"
            : "Restoring the layout…"}
        </div>
      )}
      <div className="shrink-0" inert={positionsLocked}>
        <TourBar
          tours={tours}
          activeTourId={activeTourId}
          onSelectTour={(id) => guardPanelEdit(() => selectTour(id))}
          onCreateTour={createTour}
          onUpdateTour={updateTour}
          onDeleteTour={deleteTour}
          waypoints={waypoints}
          isNewStop={isNewStop}
          onStopSeen={(tourId, waypointId) =>
            markStopsSeen([stopKey(tourId, waypointId)])
          }
          markdownViewOpen={markdownViewOpen}
          onToggleMarkdownView={onToggleMarkdownView}
          onEditorOpenChange={setTourEditorOpen}
          filterState={filterState}
          onFilterChange={(type, visible) =>
            setFilterState((prev) => ({ ...prev, [type]: visible }))
          }
          newOnly={newOnly}
          newCount={newWaypointIds.size}
          onNewOnlyChange={setNewOnly}
          onExitTour={() => guardPanelEdit(() => selectTour(null))}
          // Exit tour lives in the top bar, after Markdown view, throughout a tour.
          showExitTour={!!activeTour}
          onUndoLayout={
            layoutRecoveryAvailable ? () => void undoLayout() : undefined
          }
          undoLayoutBusy={layoutOperation === "undo"}
          onArrangeLayout={
            waypoints.length > 0 ? () => void arrangeLayout() : undefined
          }
          arrangeLayoutBusy={layoutOperation === "apply"}
          layoutLocked={positionsLocked}
          onImportMap={
            waypoints.length > 0 || edges.length > 0 || tours.length > 0
              ? () => setImportOpen(true)
              : undefined
          }
        />
      </div>
      <div className="flex flex-1 overflow-hidden" inert={positionsLocked}>
        <div data-start-here="map" className="flex-1 relative overflow-hidden">
          {showingMarkdown ? (
            <TourMarkdownView
              key={activeTour.id}
              tour={activeTour}
              waypoints={waypoints}
              activeStepIndex={activeTourStep}
            />
          ) : (
            <WaypointGraph
              waypoints={waypoints}
              edges={edges}
              selectedWaypointId={selectedWaypointId}
              selectedEdgeId={selectedEdgeId}
              onSelectEdge={(id) => guardPanelEdit(() => selectEdge(id))}
              activeTourWaypointIds={
                activeTour?.stops.map((s) => s.waypointId) ?? []
              }
              onSelectWaypoint={(id) =>
                id === selectedWaypointId
                  ? selectWaypoint(id)
                  : guardPanelEdit(() => selectWaypoint(id))
              }
              onEditWaypoint={editWaypointById}
              onConnect={addEdge}
              onDeleteEdge={deleteEdge}
              onDeleteWaypoint={deleteWaypoint}
              onNodePositionChange={onNodePositionChange}
              positionsLocked={positionsLocked}
              layoutMeasureRef={layoutMeasureRef}
              onAddWaypointClick={openCreateForm}
              importControl={
                waypoints.length === 0 &&
                edges.length === 0 &&
                tours.length === 0 ? (
                  <ImportMap onImport={importMap} onPreview={previewImport} />
                ) : null
              }
              filterState={filterState}
              newOnlyIds={newOnly ? newWaypointIds : null}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              tourId={activeTour?.id}
              tourName={activeTour?.name}
              tourDescription={activeTour?.description}
              panelCollapsed={panelCollapsed}
              controlsTarget={waypointControlsTarget}
              tourOverview={tourOverview}
              placementRef={placementRef}
              isNewWaypoint={isNewWaypoint}
              makeRoomFor={makeRoomFor}
              onRoomMade={onRoomMade}
              justCreatedIds={glowingCreated}
              focusRequest={focusRequest}
              tourBubble={tourBubble}
            />
          )}
        </div>
        {!showingMarkdown &&
          (panelCollapsed ? (
            <button
              onClick={() => setPanelCollapsed(false)}
              aria-label="Expand waypoint panel"
              title="Expand waypoint panel"
              className="flex w-10 shrink-0 flex-col items-center gap-2 border-l border-gray-200 bg-white py-3 text-sm font-semibold text-gray-700 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600"
            >
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              <span className="[writing-mode:vertical-rl]">Waypoints</span>
            </button>
          ) : (
            <div
              data-testid="about-this-waypoint"
              className="w-96 max-w-[50%] border-l border-gray-200 bg-white overflow-hidden shrink-0 flex flex-col"
            >
              <div className="p-4 border-b border-gray-200 flex items-center justify-between gap-2 shrink-0">
                <h2 className="text-lg font-bold text-gray-900">
                  {selectedEdge
                    ? "About this edge"
                    : selectedWaypoint
                      ? "About this waypoint"
                      : "Waypoint panel"}
                </h2>
                <button
                  onClick={() => setPanelCollapsed(true)}
                  aria-label="Collapse waypoint panel"
                  title="Collapse waypoint panel"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>
              <div
                ref={setWaypointControlsTarget}
                className="p-4 border-b border-gray-200 shrink-0"
              />
              {selectedEdge ? (
                <EdgeDetail
                  key={selectedEdge.id}
                  edge={selectedEdge}
                  source={
                    waypoints.find((w) => w.id === selectedEdge.source) ?? null
                  }
                  target={
                    waypoints.find((w) => w.id === selectedEdge.target) ?? null
                  }
                  onDelete={deleteEdge}
                />
              ) : (
                <WaypointDetail
                  // A fresh panel per waypoint, so an in-place edit never carries over.
                  key={selectedWaypoint?.id ?? "none"}
                  waypoint={selectedWaypoint}
                  onSaveField={updateWaypoint}
                  onDescriptionFocus={(id) => {
                    markWaypointsSeen([id]);
                    clearJustCreated(id);
                  }}
                  editGuardRef={panelEditRef}
                  onEdit={openEditForm}
                  onDelete={deleteWaypoint}
                  hasActiveTour={!!activeTour}
                  tourSuspended={tourSuspended}
                  onResumeTour={resumeTour}
                />
              )}
            </div>
          ))}
      </div>
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Import backup"
            className="bg-white rounded-xl shadow-xl p-6 w-[min(95vw,28rem)] has-[details]:w-[min(95vw,56rem)] max-h-[90vh] flex flex-col overflow-hidden"
          >
            <ImportMap
              onImport={importMap}
              onPreview={previewImport}
              onClose={() => setImportOpen(false)}
            />
          </div>
        </div>
      )}
      {form.open && (
        <WaypointForm
          mode={form.mode}
          initialValues={form.mode === "edit" ? form.waypoint : undefined}
          onSave={handleFormSave}
          onCancel={closeForm}
          onDescriptionFocus={
            form.mode === "edit"
              ? () => {
                  markWaypointsSeen([form.waypoint.id]);
                  clearJustCreated(form.waypoint.id);
                }
              : undefined
          }
        />
      )}
      {leaveAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div
            ref={leaveDialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="leave-edit-question"
            tabIndex={-1}
            className="bg-white rounded-xl shadow-xl p-5 flex flex-col gap-4 max-w-sm"
          >
            <p id="leave-edit-question" className="text-sm text-gray-800">
              Save your changes?
            </p>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                autoFocus
                onClick={() => setLeaveAction(null)}
                className="px-4 py-1.5 text-sm border rounded hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  const go = leaveAction;
                  setLeaveAction(null);
                  go();
                }}
                className="px-4 py-1.5 text-sm border border-red-300 text-red-600 rounded hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => {
                  const go = leaveAction;
                  panelEditRef.current?.save();
                  setLeaveAction(null);
                  go();
                }}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
      {undoToast && (
        <div
          data-testid="undo-toast"
          role="status"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-4 rounded-lg bg-gray-900 px-4 py-2.5 text-base text-white shadow-lg"
        >
          <span>{undoMessage(undoToast)}</span>
          <button
            onClick={undoLast}
            className="font-semibold text-amber-300 hover:text-amber-200 hover:underline"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
