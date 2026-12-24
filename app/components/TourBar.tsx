"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Plus, X } from "lucide-react";
import type {
  FilterState,
  Tour,
  TourStop,
  Waypoint,
  WaypointType,
} from "@/app/lib/types";
import { WAYPOINT_TYPES } from "@/app/lib/types";
import { WAYPOINT_COLORS } from "@/app/lib/waypoint-colors";
import { WaypointTypeIcon } from "@/app/lib/waypoint-icons";
import {
  generateFullMapMarkdown,
  generateTourMarkdown,
  tourSlug,
} from "@/app/lib/tour-markdown";
import { PROJECT_NAME } from "@/app/lib/project";
import { useRepoUrl } from "@/app/lib/repo";
import { useDialogFocus } from "@/app/lib/use-dialog-focus";

// Just the border colour from a type's colour classes, for the left border
// on a stop in the tour editor (the background and text would be too loud
// on the whole row).
function typeBorderColor(type: WaypointType): string {
  return WAYPOINT_COLORS[type]
    .split(" ")
    .filter((c) => c.startsWith("border-") && c !== "border-dotted")
    .join(" ");
}

const FILTER_PRESETS: { label: string; types: WaypointType[] }[] = [
  {
    label: "Intent layer",
    types: ["Goal", "User Need", "Feature", "ADR", "Test", "AI Instruction"],
  },
  {
    label: "Technical layer",
    types: ["ADR", "Code Component", "Test", "Risk"],
  },
  { label: "Other", types: ["Open Question", "Deprecated"] },
];

const TOOLBAR_CONTROL =
  "h-10 rounded-md border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700";
const TOOLBAR_BUTTON = `${TOOLBAR_CONTROL} border-gray-500 bg-white text-gray-700 hover:bg-gray-100 disabled:opacity-50`;

interface TourBarProps {
  tours: Tour[];
  activeTourId: string | null;
  onSelectTour: (id: string | null) => void;
  onCreateTour: (data: Omit<Tour, "id">) => void;
  onUpdateTour: (id: string, data: Partial<Omit<Tour, "id">>) => void;
  onDeleteTour: (id: string) => void;
  waypoints: Waypoint[];
  /** A stop new to this browser with no narrative yet: red halo in Edit tour. */
  isNewStop?: (
    tourId: string,
    waypointId: string,
    narrative: string | null | undefined,
  ) => boolean;
  /** Clicking into a stop's narrative box counts as seeing it. */
  onStopSeen?: (tourId: string, waypointId: string) => void;
  markdownViewOpen: boolean;
  onToggleMarkdownView: () => void;
  onEditorOpenChange?: (open: boolean) => void;
  filterState: FilterState;
  onFilterChange: (type: WaypointType, visible: boolean) => void;
  /** "New to you only": show just the waypoints with a red halo. */
  newOnly: boolean;
  /** How many waypoints have a red halo right now. */
  newCount: number;
  onNewOnlyChange: (on: boolean) => void;
  onExitTour: () => void;
  /** Show Exit tour in the top bar (during any tour, beside the stop bubble's own). */
  showExitTour: boolean;
  onImportMap?: () => void;
  onUndoLayout?: () => void;
  undoLayoutBusy?: boolean;
  onArrangeLayout?: () => void;
  arrangeLayoutBusy?: boolean;
  layoutLocked?: boolean;
}

interface TourEditorState {
  open: boolean;
  mode: "create" | "edit";
  tourId?: string;
  name: string;
  description: string;
  author: string;
  stops: TourStop[];
  // What the editor opened with, to tell whether anything changed.
  initial?: string;
}

/** The parts of the editor a user can change, for comparing. */
function editorSnapshot(
  e: Pick<TourEditorState, "name" | "description" | "author" | "stops">,
): string {
  return JSON.stringify({
    name: e.name,
    description: e.description,
    author: e.author,
    stops: e.stops.map((s) => [s.waypointId, s.narrative ?? ""]),
  });
}

export default function TourBar({
  tours,
  activeTourId,
  onSelectTour,
  onCreateTour,
  onUpdateTour,
  onDeleteTour,
  waypoints,
  isNewStop,
  onStopSeen,
  markdownViewOpen,
  onToggleMarkdownView,
  onEditorOpenChange,
  filterState,
  onFilterChange,
  newOnly,
  newCount,
  onNewOnlyChange,
  onExitTour,
  showExitTour,
  onImportMap,
  onUndoLayout,
  undoLayoutBusy,
  onArrangeLayout,
  arrangeLayoutBusy,
  layoutLocked,
}: TourBarProps) {
  const [editor, setEditor] = useState<TourEditorState>({
    open: false,
    mode: "create",
    name: "",
    description: "",
    author: "",
    stops: [],
  });
  // A question asked over the editor: delete the tour, or discard changes.
  const [confirming, setConfirming] = useState<"delete" | "discard" | null>(
    null,
  );
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [filterHintDismissed, setFilterHintDismissed] = useState(false);
  const [dataMenuOpen, setDataMenuOpen] = useState(false);
  const [confirmLayout, setConfirmLayout] = useState(false);
  const arrangeButtonRef = useRef<HTMLButtonElement>(null);
  const editorDialogRef = useRef<HTMLFormElement>(null);
  const confirmationReturnFocus = useRef<HTMLElement | null>(null);
  const dataMenuRef = useRef<HTMLDivElement>(null);
  const dataButtonRef = useRef<HTMLButtonElement>(null);
  const wasLayoutLocked = useRef(false);
  // Tour editor: which stops' descriptions are expanded (by waypoint id).
  // Closed by default, and closed again whenever the editor closes.
  const [shownDescriptions, setShownDescriptions] = useState<Set<string>>(
    new Set(),
  );
  const filterPanelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(editor.open, editorDialogRef);

  const askConfirmation = (kind: "delete" | "discard") => {
    confirmationReturnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setConfirming(kind);
  };
  const closeConfirmation = () => {
    setConfirming(null);
    requestAnimationFrame(() => confirmationReturnFocus.current?.focus());
  };

  const closeLayoutConfirmation = () => {
    setConfirmLayout(false);
    requestAnimationFrame(() => arrangeButtonRef.current?.focus());
  };
  useEffect(() => {
    if (wasLayoutLocked.current && !layoutLocked)
      arrangeButtonRef.current?.focus();
    wasLayoutLocked.current = !!layoutLocked;
  }, [layoutLocked]);
  // Hidden types, plus one for "New to you only" when it's on.
  const hiddenCount =
    WAYPOINT_TYPES.filter((t) => !filterState[t]).length + (newOnly ? 1 : 0);

  const sortedTours = useMemo(
    () => [...tours].sort((a, b) => a.name.localeCompare(b.name)),
    [tours],
  );

  useEffect(() => {
    if (!filterPanelOpen) return;
    const handleClickOutside = (e: PointerEvent) => {
      if (
        filterPanelRef.current &&
        !filterPanelRef.current.contains(e.target as Node)
      ) {
        setFilterPanelOpen(false);
      }
    };
    // Capture phase: React Flow's pan/zoom stops mousedown from bubbling, so a
    // bubbling listener never saw clicks on the graph canvas.
    document.addEventListener("pointerdown", handleClickOutside, true);
    return () =>
      document.removeEventListener("pointerdown", handleClickOutside, true);
  }, [filterPanelOpen]);

  useEffect(() => {
    if (!dataMenuOpen) return;
    const handleClickOutside = (event: PointerEvent) => {
      if (
        dataMenuRef.current &&
        !dataMenuRef.current.contains(event.target as Node)
      ) {
        setDataMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setDataMenuOpen(false);
      dataButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", handleClickOutside, true);
    document.addEventListener("keydown", handleEscape, true);
    return () => {
      document.removeEventListener("pointerdown", handleClickOutside, true);
      document.removeEventListener("keydown", handleEscape, true);
    };
  }, [dataMenuOpen]);

  useEffect(() => {
    onEditorOpenChange?.(editor.open);
  }, [editor.open, onEditorOpenChange]);

  const openCreate = () => {
    const empty = { name: "", description: "", author: "", stops: [] };
    setEditor({
      open: true,
      mode: "create",
      ...empty,
      initial: editorSnapshot(empty),
    });
  };

  const openEdit = () => {
    const tour = tours.find((t) => t.id === activeTourId);
    if (!tour) return;
    setEditor({
      open: true,
      mode: "edit",
      tourId: tour.id,
      name: tour.name,
      description: tour.description,
      author: tour.author ?? "",
      stops: tour.stops.map((s) => ({ ...s })),
      initial: editorSnapshot({
        name: tour.name,
        description: tour.description,
        author: tour.author ?? "",
        stops: tour.stops,
      }),
    });
  };

  const closeEditor = () => {
    setEditor((e) => ({ ...e, open: false }));
    setConfirming(null);
    setShownDescriptions(new Set());
  };

  const editorChanged =
    editor.open && editorSnapshot(editor) !== editor.initial;

  // Cancel and Escape: close at once if nothing changed, else ask first.
  const requestClose = () => {
    if (editorChanged) askConfirmation("discard");
    else closeEditor();
  };

  const editedTour =
    editor.mode === "edit"
      ? tours.find((t) => t.id === editor.tourId)
      : undefined;
  const narrativeCount =
    editedTour?.stops.filter((s) => s.narrative?.trim()).length ?? 0;

  useEffect(() => {
    if (!editor.open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      // Escape on a question means "keep editing"; otherwise it's Cancel.
      if (confirming) closeConfirmation();
      else requestClose();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  });

  const saveEditor = () => {
    const data = {
      name: editor.name.trim(),
      description: editor.description.trim(),
      author: editor.author.trim(),
      stops: editor.stops,
      // Optimistic value for display only; the server sets the real timestamp.
      updatedAt: new Date().toISOString(),
    };
    if (!data.name) return;
    if (editor.mode === "create") {
      onCreateTour(data);
    } else if (editor.tourId) {
      onUpdateTour(editor.tourId, data);
    }
    closeEditor();
  };

  const addWaypointToTour = (id: string) =>
    setEditor((e) => ({ ...e, stops: [...e.stops, { waypointId: id }] }));

  const removeWaypointFromTour = (idx: number) =>
    setEditor((e) => ({ ...e, stops: e.stops.filter((_, i) => i !== idx) }));

  const moveWaypoint = (idx: number, dir: -1 | 1) => {
    setEditor((e) => {
      const stops = [...e.stops];
      const target = idx + dir;
      if (target < 0 || target >= stops.length) return e;
      [stops[idx], stops[target]] = [stops[target], stops[idx]];
      return { ...e, stops };
    });
  };

  const { repoUrl } = useRepoUrl();

  // e.g. "acme-" on a team site, so downloads from different teams don't collide.
  const filePrefix = PROJECT_NAME ? `${tourSlug(PROJECT_NAME)}-` : "";

  const downloadFile = (
    content: string,
    filename: string,
    type = "text/markdown",
  ) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExport = () => {
    const tour = tours.find((t) => t.id === activeTourId);
    if (!tour) return;
    const markdown = generateTourMarkdown(tour, waypoints, {
      projectName: PROJECT_NAME,
      repoUrl,
    });
    const filename = `${filePrefix}${tourSlug(tour.name)}-${new Date().toISOString().slice(0, 10)}.md`;
    downloadFile(markdown, filename);
  };

  const handleExportFullMap = () => {
    const markdown = generateFullMapMarkdown(waypoints, {
      projectName: PROJECT_NAME,
      repoUrl,
    });
    const filename = `${filePrefix}full-map-${new Date().toISOString().slice(0, 10)}.md`;
    downloadFile(markdown, filename);
  };

  // The raw /api/data response: the shape seed-from-backup.ts restores from.
  // Only ever this site's own data.
  const handleDownloadBackup = async () => {
    const res = await fetch("/api/data");
    if (!res.ok) return;
    const json = JSON.stringify(await res.json(), null, 2);
    const timestamp = new Date()
      .toISOString()
      .replace("T", "-")
      .replace(/:/g, "")
      .replace(".", "-");
    const filename = `${filePrefix}backup-${timestamp}.json`;
    downloadFile(json, filename, "application/json");
  };

  const closeDataMenu = () => {
    dataButtonRef.current?.focus();
    setDataMenuOpen(false);
  };

  // Green while a tour is live, so it's visible at a glance.
  const selectClass = `${TOOLBAR_CONTROL} ${
    activeTourId
      ? "border-green-700 bg-green-50 text-green-800"
      : "border-gray-500 bg-white text-gray-700"
  }`;

  // Shared by both selector variants (tour active / full map) so the
  // "no tour" choice and the tours list read the same everywhere.
  const tourOptions = (
    <>
      <option value="">None (show full map)</option>
      {sortedTours.length > 0 ? (
        <optgroup label={`Tours (${sortedTours.length})`}>
          {sortedTours.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </optgroup>
      ) : (
        <option disabled>No tours yet: use + New tour</option>
      )}
    </>
  );

  return (
    <>
      <div
        data-testid="tour-toolbar"
        className="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 border-b-2 border-gray-200 bg-slate-50 shrink-0"
      >
        <div className="flex w-full min-w-0 items-center gap-2 lg:w-auto">
          <label
            htmlFor="tour-select"
            className="text-sm font-medium text-gray-700"
          >
            Tour:
          </label>
          <div className="relative min-w-0 flex-1 lg:w-72 lg:flex-none">
            <select
              id="tour-select"
              className={`${selectClass} w-full appearance-none pr-10`}
              value={activeTourId ?? ""}
              onChange={(e) => onSelectTour(e.target.value || null)}
            >
              {tourOptions}
            </select>
            <ChevronDown
              aria-hidden="true"
              data-testid="tour-selector-chevron"
              className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 ${
                activeTourId ? "text-green-800" : "text-gray-700"
              }`}
            />
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:flex-1">
          {!activeTourId && (
            <button
              onClick={openCreate}
              className={`${TOOLBAR_BUTTON} inline-flex items-center gap-2`}
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              New tour
            </button>
          )}
          <div className="static shrink-0 lg:relative" ref={filterPanelRef}>
            <div
              className="group relative"
              onPointerEnter={() => setFilterHintDismissed(false)}
              onFocus={() => setFilterHintDismissed(false)}
            >
              <button
                onClick={() => {
                  if (!markdownViewOpen) setFilterPanelOpen((o) => !o);
                }}
                onKeyDownCapture={(event) => {
                  if (
                    markdownViewOpen &&
                    !filterHintDismissed &&
                    event.key === "Escape"
                  ) {
                    event.stopPropagation();
                    setFilterHintDismissed(true);
                  }
                }}
                aria-disabled={markdownViewOpen || undefined}
                aria-describedby={
                  markdownViewOpen ? "filter-graph-only" : undefined
                }
                aria-expanded={!markdownViewOpen && filterPanelOpen}
                aria-controls="waypoint-filter-panel"
                className={`${TOOLBAR_BUTTON} whitespace-nowrap aria-disabled:opacity-50 aria-disabled:hover:bg-white`}
              >
                {hiddenCount > 0 ? `Filter (${hiddenCount} hidden)` : "Filter"}
              </button>
              {markdownViewOpen && (
                <span
                  id="filter-graph-only"
                  role="tooltip"
                  className={`absolute left-0 top-full z-20 w-max max-w-[calc(100vw-2rem)] rounded bg-gray-800 px-3 py-2 text-sm text-white ${
                    filterHintDismissed
                      ? "invisible"
                      : "invisible group-hover:visible group-focus-within:visible"
                  }`}
                >
                  Filtering applies to the graph.
                </span>
              )}
            </div>
            {filterPanelOpen && !markdownViewOpen && (
              <div
                id="waypoint-filter-panel"
                data-testid="filter-panel"
                className="absolute z-10 top-full left-4 right-4 lg:left-0 lg:right-auto mt-1 bg-white border border-gray-200 rounded-lg shadow-lg p-2 flex flex-col gap-0.5 min-w-47.5"
              >
                <div className="flex gap-2 px-2 pb-1.5 mb-0.5 border-b border-gray-100">
                  <button
                    onClick={() =>
                      WAYPOINT_TYPES.forEach((type) =>
                        onFilterChange(type, true),
                      )
                    }
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    Select all
                  </button>
                  <button
                    onClick={() =>
                      WAYPOINT_TYPES.forEach((type) =>
                        onFilterChange(type, false),
                      )
                    }
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    Select none
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 px-2 pb-1.5 mb-0.5 border-b border-gray-100">
                  {FILTER_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      onClick={() =>
                        WAYPOINT_TYPES.forEach((type) =>
                          onFilterChange(type, preset.types.includes(type)),
                        )
                      }
                      className="text-xs font-medium text-gray-600 border border-gray-200 rounded px-1.5 py-0.5 hover:bg-gray-50"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {WAYPOINT_TYPES.map((type) => (
                  <label
                    key={type}
                    className="flex items-center gap-2 text-sm px-2 py-1 rounded hover:bg-gray-50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={filterState[type]}
                      onChange={(e) => onFilterChange(type, e.target.checked)}
                      className="rounded"
                    />
                    <span
                      className={`inline-block w-2.5 h-2.5 rounded-full border-2 shrink-0 ${WAYPOINT_COLORS[type]}`}
                    />
                    <WaypointTypeIcon type={type} />
                    <span>{type}</span>
                  </label>
                ))}
                <label
                  className={`flex items-center gap-2 text-sm px-2 pt-1.5 mt-0.5 border-t border-gray-100 ${
                    newCount === 0
                      ? "text-gray-400 cursor-default"
                      : "cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={newOnly}
                    disabled={newCount === 0}
                    onChange={(e) => onNewOnlyChange(e.target.checked)}
                    className="rounded"
                  />
                  <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-red-500" />
                  <span>New to you only ({newCount})</span>
                </label>
              </div>
            )}
          </div>
          {activeTourId && (
            <>
              <button
                onClick={() => {
                  setFilterPanelOpen(false);
                  onToggleMarkdownView();
                }}
                className={`${TOOLBAR_BUTTON} w-36 whitespace-nowrap`}
              >
                {markdownViewOpen ? "Graph view" : "Markdown view"}
              </button>
              <button onClick={openEdit} className={TOOLBAR_BUTTON}>
                Edit tour
              </button>
              {showExitTour && (
                <button
                  onClick={onExitTour}
                  data-testid="topbar-exit-tour"
                  className={TOOLBAR_BUTTON}
                >
                  Exit tour
                </button>
              )}
            </>
          )}
          {!activeTourId && (
            <>
              {onArrangeLayout && (
                <button
                  ref={arrangeButtonRef}
                  onClick={() => setConfirmLayout(true)}
                  disabled={layoutLocked}
                  className={TOOLBAR_BUTTON}
                >
                  {arrangeLayoutBusy ? "Arranging map…" : "Arrange map"}
                </button>
              )}
              {onUndoLayout && (
                <button
                  onClick={onUndoLayout}
                  disabled={layoutLocked}
                  className={TOOLBAR_BUTTON}
                >
                  {undoLayoutBusy ? "Restoring layout…" : "Undo layout"}
                </button>
              )}
            </>
          )}
          <div
            ref={dataMenuRef}
            className="relative ml-auto"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget))
                setDataMenuOpen(false);
            }}
          >
            <button
              ref={dataButtonRef}
              type="button"
              aria-expanded={dataMenuOpen}
              aria-controls="data-actions"
              onClick={() => setDataMenuOpen((open) => !open)}
              className={`${TOOLBAR_BUTTON} inline-flex items-center gap-2`}
            >
              Data <ChevronDown aria-hidden="true" className="h-4 w-4" />
            </button>
            {dataMenuOpen && (
              <div
                id="data-actions"
                role="group"
                aria-label="Data actions"
                className="absolute right-0 top-full z-20 mt-1 flex min-w-48 flex-col rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              >
                {!activeTourId && onImportMap && (
                  <button
                    onClick={() => {
                      closeDataMenu();
                      onImportMap();
                    }}
                    className="rounded px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                  >
                    Import backup (JSON)
                  </button>
                )}
                {!activeTourId && (
                  <button
                    onClick={() => {
                      closeDataMenu();
                      void handleDownloadBackup();
                    }}
                    title="Save a copy of your team's whole map (waypoints, edges and tours) to your computer"
                    className="rounded px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                  >
                    Download backup (JSON)
                  </button>
                )}
                <button
                  onClick={() => {
                    closeDataMenu();
                    if (activeTourId) handleExport();
                    else handleExportFullMap();
                  }}
                  className="rounded px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  {activeTourId
                    ? "Export tour as Markdown"
                    : "Export full map as Markdown"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {confirmLayout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="arrange-map-title"
            aria-describedby="arrange-map-description"
            className="bg-white border rounded-lg shadow-lg p-5 flex flex-col gap-4 max-w-md"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                closeLayoutConfirmation();
              }
              if (event.key === "Tab") {
                const buttons = event.currentTarget.querySelectorAll("button");
                if (
                  (event.shiftKey && document.activeElement === buttons[0]) ||
                  (!event.shiftKey &&
                    document.activeElement === buttons[buttons.length - 1])
                ) {
                  event.preventDefault();
                  buttons[event.shiftKey ? buttons.length - 1 : 0]?.focus();
                }
              }
            }}
          >
            <h2 id="arrange-map-title" className="font-semibold">
              Arrange the full map?
            </h2>
            <p id="arrange-map-description" className="text-sm text-gray-800">
              This saves new positions for every waypoint, including hidden
              ones, and changes their positions in tours. Undo layout can
              restore the previous arrangement unless positions change again.
            </p>
            <div className="flex gap-2 justify-end">
              <button
                autoFocus
                onClick={closeLayoutConfirmation}
                className="px-4 py-1.5 text-sm border rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  closeLayoutConfirmation();
                  onArrangeLayout?.();
                }}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
              >
                Arrange and save
              </button>
            </div>
          </div>
        </div>
      )}

      {editor.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <form
            ref={editorDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tour-editor-title"
            tabIndex={-1}
            onSubmit={(event) => {
              event.preventDefault();
              saveEditor();
            }}
            className="relative bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden"
          >
            <h2
              id="tour-editor-title"
              className="text-base font-semibold px-6 pt-6 pb-4 shrink-0"
            >
              {editor.mode === "create" ? "New Tour" : "Edit Tour"}
            </h2>
            <div className="flex flex-col gap-4 px-6 pb-4 overflow-y-auto">
              <p className="text-xs text-gray-600">
                <span aria-hidden="true">*</span> Required
              </p>
              <div className="flex flex-col gap-2">
                <label htmlFor="tour-name" className="text-sm font-medium">
                  Name <span aria-hidden="true">*</span>
                </label>
                <input
                  id="tour-name"
                  required
                  className="border border-gray-300 rounded px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  value={editor.name}
                  onChange={(e) =>
                    setEditor((ed) => ({ ...ed, name: e.target.value }))
                  }
                  placeholder="Tour name"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label
                  htmlFor="tour-description"
                  className="text-sm font-medium"
                >
                  Description
                </label>
                <input
                  id="tour-description"
                  className="border border-gray-300 rounded px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  value={editor.description}
                  onChange={(e) =>
                    setEditor((ed) => ({ ...ed, description: e.target.value }))
                  }
                  placeholder="One-line summary"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium" htmlFor="tour-author">
                  Author
                </label>
                <input
                  id="tour-author"
                  className="border border-gray-300 rounded px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  value={editor.author}
                  onChange={(e) =>
                    setEditor((ed) => ({ ...ed, author: e.target.value }))
                  }
                  placeholder="Your name"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium">
                  Waypoints (ordered)
                </label>
                {editor.stops.length === 0 && (
                  <p className="text-xs text-gray-400">
                    No waypoints added yet.
                  </p>
                )}
                <ul className="flex flex-col gap-1">
                  {editor.stops.map((stop, idx) => {
                    const wp = waypoints.find((w) => w.id === stop.waypointId);
                    const nextStop = editor.stops[idx + 1];
                    const nextWp =
                      nextStop &&
                      waypoints.find((w) => w.id === nextStop.waypointId);
                    const descShown = shownDescriptions.has(stop.waypointId);
                    const tourId =
                      editor.mode === "edit" ? editor.tourId : undefined;
                    const isNew =
                      !!tourId &&
                      !!isNewStop?.(tourId, stop.waypointId, stop.narrative);
                    return (
                      <li
                        key={`${stop.waypointId}-${idx}`}
                        className={`flex flex-col gap-1 text-sm ${isNew ? "rounded ring-2 ring-red-500 shadow-md shadow-red-500/40 p-1" : ""}`}
                        data-testid="tour-editor-stop"
                        data-new={isNew ? "true" : undefined}
                      >
                        <div
                          className={`flex flex-col gap-1 border-l-4 pl-2 ${wp ? typeBorderColor(wp.type) : "border-gray-200"}`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex-1 truncate">
                              <span className="text-gray-400 font-normal">
                                Stop {idx + 1}:{" "}
                              </span>
                              {isNew && (
                                <span
                                  className="mr-1 text-xs font-semibold text-red-600"
                                  title="Added since you last looked: write its narrative below"
                                >
                                  new
                                </span>
                              )}
                              {wp?.label ?? stop.waypointId}
                            </span>
                            {wp && (
                              <span
                                className={`shrink-0 inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border ${WAYPOINT_COLORS[wp.type]}`}
                              >
                                <WaypointTypeIcon type={wp.type} size={12} />
                                {wp.type}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => moveWaypoint(idx, -1)}
                              disabled={idx === 0}
                              aria-label="Move stop up"
                              className="text-gray-400 hover:text-gray-700 disabled:opacity-30"
                            >
                              <ArrowUp aria-hidden="true" className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveWaypoint(idx, 1)}
                              disabled={idx === editor.stops.length - 1}
                              aria-label="Move stop down"
                              className="text-gray-400 hover:text-gray-700 disabled:opacity-30"
                            >
                              <ArrowDown
                                aria-hidden="true"
                                className="h-4 w-4"
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeWaypointFromTour(idx)}
                              aria-label="Remove stop"
                              className="text-red-400 hover:text-red-600"
                            >
                              <X aria-hidden="true" className="h-4 w-4" />
                            </button>
                          </div>
                          {wp?.description?.trim() && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setShownDescriptions((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(stop.waypointId))
                                      next.delete(stop.waypointId);
                                    else next.add(stop.waypointId);
                                    return next;
                                  })
                                }
                                className="self-start text-xs text-blue-600 hover:underline"
                              >
                                {descShown
                                  ? "Hide description"
                                  : "Show description"}
                              </button>
                              {descShown && (
                                <p className="text-xs text-gray-600 whitespace-pre-wrap break-words">
                                  {wp.description}
                                </p>
                              )}
                            </>
                          )}
                        </div>
                        <label
                          htmlFor={`tour-stop-narrative-${idx}`}
                          className="text-xs font-bold text-gray-700 mt-1 break-words"
                          data-testid="tour-editor-bridge-heading"
                        >
                          {nextStop
                            ? `→ to stop ${idx + 2}: ${nextWp?.label ?? nextStop.waypointId}`
                            : "Closing words (optional)"}
                        </label>
                        <textarea
                          id={`tour-stop-narrative-${idx}`}
                          rows={3}
                          className="text-sm border border-gray-200 rounded px-2 py-1 w-full resize-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                          placeholder="Narrative for this stop (optional)"
                          value={stop.narrative ?? ""}
                          onFocus={() => {
                            if (tourId) onStopSeen?.(tourId, stop.waypointId);
                          }}
                          onChange={(ev) =>
                            setEditor((ed) => {
                              const stops = ed.stops.map((s, i) =>
                                i === idx
                                  ? { ...s, narrative: ev.target.value }
                                  : s,
                              );
                              return { ...ed, stops };
                            })
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
                <div className="relative min-w-0 w-full">
                  <select
                    aria-label="Add waypoint to tour"
                    className="h-10 w-full appearance-none rounded-md border border-gray-300 bg-white px-3 pr-10 text-sm font-medium text-gray-700 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        addWaypointToTour(e.target.value);
                        e.target.value = "";
                      }
                    }}
                  >
                    <option value="">Add a waypoint…</option>
                    {[...waypoints]
                      .sort((a, b) => a.label.localeCompare(b.label))
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.label}
                        </option>
                      ))}
                  </select>
                  <ChevronDown
                    aria-hidden="true"
                    data-testid="tour-add-waypoint-chevron"
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-700"
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-2 items-center border-t px-6 py-4 shrink-0">
              {editor.mode === "edit" && editor.tourId && (
                <button
                  type="button"
                  onClick={() => askConfirmation("delete")}
                  className="px-4 py-1.5 text-sm border border-red-300 text-red-600 rounded hover:bg-red-50 mr-auto"
                >
                  Delete tour
                </button>
              )}
              <button
                type="button"
                onClick={requestClose}
                className="px-4 py-1.5 text-sm border rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!editor.name.trim()}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40"
              >
                Save
              </button>
            </div>
            {confirming && (
              <div className="absolute inset-0 flex items-center justify-center bg-white/80 p-6">
                <div
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="tour-editor-confirm"
                  tabIndex={-1}
                  className="bg-white border rounded-lg shadow-lg p-5 flex flex-col gap-4 w-full min-w-0 max-w-sm"
                >
                  <p
                    id="tour-editor-confirm"
                    className="text-sm text-gray-800 break-words"
                  >
                    {confirming === "delete"
                      ? `Delete the tour “${editedTour?.name ?? editor.name}”${narrativeCount > 0 ? ` and its ${narrativeCount} stop narrative${narrativeCount === 1 ? "" : "s"}` : ""}? This can't be undone.`
                      : "Discard your changes?"}
                  </p>
                  <div className="flex gap-2 justify-end">
                    {confirming === "delete" ? (
                      <>
                        <button
                          type="button"
                          autoFocus
                          onClick={closeConfirmation}
                          className="px-4 py-1.5 text-sm border rounded hover:bg-gray-50"
                        >
                          Keep tour
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteTour(editor.tourId!);
                            closeEditor();
                          }}
                          className="px-4 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700"
                        >
                          Delete
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          autoFocus
                          onClick={closeConfirmation}
                          className="px-4 py-1.5 text-sm border rounded hover:bg-gray-50"
                        >
                          Keep editing
                        </button>
                        <button
                          type="button"
                          onClick={closeEditor}
                          className="px-4 py-1.5 text-sm border border-red-300 text-red-600 rounded hover:bg-red-50"
                        >
                          Discard
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </form>
        </div>
      )}
    </>
  );
}
