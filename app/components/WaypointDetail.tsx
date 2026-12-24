"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Plus, Trash2 } from "lucide-react";
import type { Waypoint, WaypointEdge } from "@/app/lib/types";
import { WAYPOINT_COLORS } from "@/app/lib/waypoint-colors";
import { WaypointTypeIcon } from "@/app/lib/waypoint-icons";
import { metadataByline } from "@/app/lib/tour-markdown";
import { useCodeFolder, vscodeLink } from "@/app/lib/code-folder";
import {
  githubFileLink,
  isLinkPath,
  linkLabel,
  normalizeGitHubRepo,
  SITE_REPO_URL,
  useRepoUrl,
} from "@/app/lib/repo";
import { useDialogFocus } from "@/app/lib/use-dialog-focus";

interface WaypointDetailProps {
  waypoint: Waypoint | null;
  onEdit: (waypoint: Waypoint) => void;
  onDelete: (id: string) => void;
  hasActiveTour: boolean;
  tourSuspended?: boolean;
  onResumeTour?: () => void;
  /** Saves one field edited in place (description or notes). */
  onSaveField?: (
    id: string,
    data: { description?: string; notes?: string },
  ) => void;
  /** Clicking into the description clears the red "new" halo, as in the form. */
  onDescriptionFocus?: (id: string) => void;
  /**
   * Filled in while a field is being edited in place, so the app can ask
   * before leaving it (Next, another waypoint, Exit tour).
   */
  editGuardRef?: React.MutableRefObject<PanelEditGuard | null>;
}

/** An in-place edit in the panel: whether it has unsaved text, and how to save it. */
export interface PanelEditGuard {
  dirty: boolean;
  save: () => void;
}

type EditableField = "description" | "notes";

interface EdgeDetailProps {
  edge: WaypointEdge;
  source: Waypoint | null;
  target: Waypoint | null;
  onDelete: (id: string) => void;
}

export function EdgeDetail({
  edge,
  source,
  target,
  onDelete,
}: EdgeDetailProps) {
  const [confirming, setConfirming] = useState(false);
  const confirmationRef = useRef<HTMLDivElement>(null);
  useDialogFocus(confirming, confirmationRef);

  useEffect(() => {
    if (!confirming) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setConfirming(false);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [confirming]);

  return (
    <div data-testid="edge-detail" className="flex flex-1 min-h-0 flex-col p-4">
      <div className="flex-1 overflow-y-auto">
        <dl className="space-y-4 text-base">
          <div>
            <dt className="font-medium text-gray-600">Source</dt>
            <dd className="mt-1 text-gray-900">
              {source?.label ?? edge.source}
            </dd>
          </div>
          <div>
            <dt className="font-medium text-gray-600">Target</dt>
            <dd className="mt-1 text-gray-900">
              {target?.label ?? edge.target}
            </dd>
          </div>
          {edge.label && (
            <div>
              <dt className="font-medium text-gray-600">Relationship</dt>
              <dd className="mt-1 text-gray-900">{edge.label}</dd>
            </div>
          )}
        </dl>
      </div>

      {confirming ? (
        <div
          ref={confirmationRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-edge-title"
          className="mt-4 rounded-md border border-red-200 bg-red-50 p-3"
        >
          <p id="delete-edge-title" className="font-medium text-red-900">
            Delete this edge?
          </p>
          <p className="mt-1 text-sm text-red-800">
            You can undo it immediately afterward.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Keep edge
            </button>
            <button
              type="button"
              onClick={() => onDelete(edge.id)}
              className="inline-flex items-center gap-2 rounded-md border border-red-700 bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800"
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" />
              Delete edge
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="mt-4 inline-flex items-center justify-center gap-2 rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
        >
          <Trash2 aria-hidden="true" className="h-4 w-4" />
          Delete edge
        </button>
      )}
    </div>
  );
}

export default function WaypointDetail({
  waypoint,
  onEdit,
  onDelete,
  hasActiveTour,
  tourSuspended,
  onResumeTour,
  onSaveField,
  onDescriptionFocus,
  editGuardRef,
}: WaypointDetailProps) {
  const [copied, setCopied] = useState(false);
  // Editing description or notes in place (the panel is remounted per
  // waypoint, so this never carries over to another one).
  const [editing, setEditing] = useState<EditableField | null>(null);
  const [draft, setDraft] = useState("");
  const original = editing && waypoint ? (waypoint[editing] ?? "") : "";
  const dirty = !!editing && draft.trim() !== original.trim();

  const startEditing = (field: EditableField) => {
    if (!waypoint || !onSaveField) return;
    setDraft(waypoint[field] ?? "");
    setEditing(field);
  };
  const cancelEditing = () => setEditing(null);
  const saveEditing = () => {
    if (!waypoint || !editing) return;
    if (dirty) onSaveField?.(waypoint.id, { [editing]: draft.trim() });
    setEditing(null);
  };

  useEffect(() => {
    if (!editGuardRef) return;
    editGuardRef.current = editing ? { dirty, save: saveEditing } : null;
    return () => {
      editGuardRef.current = null;
    };
  });

  const editor = (field: EditableField, label: string) => (
    <div className="flex flex-col gap-2" data-testid={`edit-${field}`}>
      <textarea
        aria-label={label}
        autoFocus
        rows={field === "description" ? 6 : 4}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => {
          if (field === "description" && waypoint)
            onDescriptionFocus?.(waypoint.id);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // React listens on document (Next.js), as does the app's
            // Escape-exits-tour handler: stop that one too, or it runs after
            // this box is gone and ends the tour.
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            cancelEditing();
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            saveEditing();
          }
        }}
        className="w-full border border-blue-300 rounded px-2 py-1.5 text-base text-gray-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-400"
      />
      <div className="flex items-center gap-2">
        <button
          onClick={saveEditing}
          className="px-3 py-1 text-sm font-medium text-white bg-blue-600 rounded hover:bg-blue-700"
        >
          Save
        </button>
        <button
          onClick={cancelEditing}
          className="px-3 py-1 text-sm border border-gray-300 rounded hover:bg-gray-50"
        >
          Cancel
        </button>
        <span className="text-xs text-gray-400">
          ⌘/Ctrl-Enter saves · Esc cancels
        </span>
      </div>
    </div>
  );
  const [codeFolder, setCodeFolder] = useCodeFolder();
  const [editingFolder, setEditingFolder] = useState(false);
  const [folderDraft, setFolderDraft] = useState("");

  const { repoUrl, setRepoUrl, isOwnSetting } = useRepoUrl();
  const [editingRepo, setEditingRepo] = useState(false);
  const [repoDraft, setRepoDraft] = useState("");
  const [repoError, setRepoError] = useState(false);

  // Only one inline setting form open at a time.
  const startEditingFolder = () => {
    setFolderDraft(codeFolder ?? "");
    setEditingRepo(false);
    setEditingFolder(true);
  };

  const startEditingRepo = () => {
    setRepoDraft(repoUrl ?? "");
    setRepoError(false);
    setEditingFolder(false);
    setEditingRepo(true);
  };

  // Drop this browser's own repo, falling back to the site's (or none).
  const clearOwnRepo = () => {
    setRepoUrl(null);
    setEditingRepo(false);
  };

  const saveRepo = () => {
    if (!repoDraft.trim()) {
      clearOwnRepo();
      return;
    }
    const normalized = normalizeGitHubRepo(repoDraft);
    if (!normalized) {
      setRepoError(true);
      return;
    }
    setRepoUrl(normalized);
    setEditingRepo(false);
  };

  const resumeTourBanner = tourSuspended && onResumeTour && (
    <div className="p-4 border-b border-gray-200 shrink-0">
      <button
        onClick={onResumeTour}
        className="inline-flex w-full items-center gap-2 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700"
      >
        <Play aria-hidden="true" className="h-4 w-4 shrink-0" />
        Resume tour
      </button>
    </div>
  );

  if (!waypoint) {
    if (hasActiveTour) {
      return (
        <div className="flex flex-col flex-1 min-h-0">
          {resumeTourBanner}
          <div className="flex flex-1 items-center justify-center p-6 text-center text-gray-400 text-xs">
            Select a waypoint to see its details.
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col flex-1 min-h-0">
        {resumeTourBanner}
        <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-3 text-xs text-gray-600">
          <p className="text-base text-gray-800 font-bold">
            Select a tour to begin understanding, or create a new one
          </p>
          <h2 className="text-sm font-semibold text-gray-800">
            Getting oriented
          </h2>
          <p>
            A <span className="font-medium text-gray-700">waypoint</span> is a
            single point of understanding — a goal, feature, decision, or piece
            of code worth remembering. A{" "}
            <span className="font-medium text-gray-700">tour</span> strings
            waypoints together into a guided path through intent and
            implementation.
          </p>
          <p>Select a waypoint to see its details or create a new waypoint.</p>
        </div>
      </div>
    );
  }

  const colorClass = WAYPOINT_COLORS[waypoint.type];
  const byline = metadataByline(waypoint);
  // A full https:// file path links straight to that page; no setup needed.
  const isLink = !!waypoint.filePath && isLinkPath(waypoint.filePath);
  const webLink = waypoint.filePath
    ? githubFileLink(repoUrl, waypoint.filePath)
    : null;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {resumeTourBanner}
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
        <span
          className={`inline-flex items-center gap-1 self-start px-2 py-0.5 rounded text-sm font-medium border ${colorClass}`}
        >
          <WaypointTypeIcon type={waypoint.type} size={14} />
          {waypoint.type}
        </span>
        <h2 className="text-lg font-semibold text-gray-900 leading-snug">
          {waypoint.label}
        </h2>
        {byline && (
          <p className="text-sm text-gray-600" data-testid="waypoint-byline">
            {byline}
          </p>
        )}
        {editing === "description" ? (
          editor("description", "Description")
        ) : waypoint.description ? (
          <p
            onClick={
              onSaveField ? () => startEditing("description") : undefined
            }
            title={onSaveField ? "Click to edit" : undefined}
            data-testid="waypoint-description"
            className={`text-base text-gray-700 leading-relaxed whitespace-pre-wrap ${
              onSaveField
                ? "cursor-text rounded -mx-1 px-1 hover:bg-blue-50"
                : ""
            }`}
          >
            {waypoint.description}
          </p>
        ) : (
          onSaveField && (
            <button
              onClick={() => startEditing("description")}
              className="self-start inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:underline"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Add a description
            </button>
          )
        )}
        {editing === "notes" ? (
          <div className="text-base text-gray-500 border-t pt-3">
            <div className="font-medium text-gray-600 mb-1">Notes</div>
            {editor("notes", "Notes")}
          </div>
        ) : waypoint.notes ? (
          // Folded by default (working asides, often long).
          <details
            data-testid="waypoint-notes"
            className="text-base text-gray-500 border-t pt-3"
          >
            <summary className="cursor-pointer select-none font-medium text-gray-600 hover:text-gray-800">
              Notes
            </summary>
            <p
              onClick={onSaveField ? () => startEditing("notes") : undefined}
              title={onSaveField ? "Click to edit" : undefined}
              className={`mt-1 leading-relaxed whitespace-pre-wrap ${
                onSaveField
                  ? "cursor-text rounded -mx-1 px-1 hover:bg-blue-50"
                  : ""
              }`}
            >
              {waypoint.notes}
            </p>
          </details>
        ) : (
          onSaveField && (
            <button
              onClick={() => startEditing("notes")}
              className="self-start inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:underline"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Add notes
            </button>
          )
        )}
        {waypoint.filePath && (
          <div className="text-sm text-gray-500 border-t pt-3">
            <div className="font-medium text-gray-600 mb-1">
              Linked artifact
            </div>
            <p className="font-mono text-xs text-gray-700 break-all mb-2">
              {waypoint.filePath}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => {
                  navigator.clipboard
                    .writeText(waypoint.filePath!)
                    .catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50"
              >
                {copied ? (
                  <span className="text-green-600 font-medium">Copied!</span>
                ) : (
                  "Copy path"
                )}
              </button>
              {webLink ? (
                <a
                  href={webLink}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50"
                >
                  {linkLabel(webLink)}
                </a>
              ) : (
                !editingRepo && (
                  <button
                    onClick={startEditingRepo}
                    className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50"
                  >
                    Set your team&apos;s GitHub repo
                  </button>
                )
              )}
              {isLink ? null : codeFolder ? (
                <a
                  href={vscodeLink(codeFolder, waypoint.filePath) ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50"
                >
                  Open in VS Code
                </a>
              ) : (
                !editingFolder && (
                  <button
                    onClick={startEditingFolder}
                    className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50"
                  >
                    Set your code folder to open in VS Code
                  </button>
                )
              )}
            </div>
            {!isLink && codeFolder && !editingFolder && (
              <button
                onClick={startEditingFolder}
                className="mt-1.5 text-xs text-gray-400 hover:text-gray-600 hover:underline"
              >
                change folder ({codeFolder})
              </button>
            )}
            {editingFolder && (
              <div className="mt-2 flex flex-col gap-1.5">
                <input
                  type="text"
                  aria-label="Your code folder"
                  value={folderDraft}
                  onChange={(e) => setFolderDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      setCodeFolder(folderDraft);
                      setEditingFolder(false);
                    }
                    if (e.key === "Escape") setEditingFolder(false);
                  }}
                  placeholder="e.g. /Users/you/code/your-repo"
                  className="border border-gray-300 rounded px-2 py-1 text-xs font-mono focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  autoFocus
                />
                <p className="text-gray-400">
                  Where your copy of the repo lives. Saved in this browser only.
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setCodeFolder(folderDraft);
                      setEditingFolder(false);
                    }}
                    className="px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setEditingFolder(false)}
                    className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {!isLink && repoUrl && !editingRepo && (
              <button
                onClick={startEditingRepo}
                className="mt-1.5 block text-xs text-gray-400 hover:text-gray-600 hover:underline"
              >
                change repo
              </button>
            )}
            {editingRepo && (
              <div className="mt-2 flex flex-col gap-1.5">
                <input
                  type="text"
                  aria-label="Your team's GitHub repo"
                  aria-invalid={repoError}
                  aria-describedby={repoError ? "repo-link-error" : undefined}
                  value={repoDraft}
                  onChange={(e) => {
                    setRepoDraft(e.target.value);
                    setRepoError(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveRepo();
                    if (e.key === "Escape") setEditingRepo(false);
                  }}
                  placeholder="https://github.com/your-org/your-repo"
                  className="border border-gray-300 rounded px-2 py-1 text-xs font-mono focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  autoFocus
                />
                {repoError ? (
                  <p id="repo-link-error" role="alert" className="text-red-600">
                    That doesn&apos;t look like a GitHub repo link.
                  </p>
                ) : !isOwnSetting && SITE_REPO_URL ? (
                  <p className="text-gray-400">
                    Your team&apos;s default is set by your instructor. Saving
                    here overrides it in this browser only.
                  </p>
                ) : (
                  <p className="text-gray-400">
                    Paste the address of your repo on GitHub. Saved in this
                    browser only.
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={saveRepo}
                    className="px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setEditingRepo(false)}
                    className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  >
                    Cancel
                  </button>
                  {isOwnSetting && (
                    <button
                      onClick={clearOwnRepo}
                      className="px-2 py-1 text-xs border border-gray-200 rounded hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    >
                      {SITE_REPO_URL
                        ? `Use team default (${SITE_REPO_URL.replace("https://github.com/", "")})`
                        : "Remove my repo setting"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {/* Right after the waypoint's text and links, where the eye ends up. */}
        <div className="flex gap-2 border-t pt-3">
          <button
            onClick={() => onEdit(waypoint)}
            className="flex-1 px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            Edit
          </button>
          <button
            onClick={() => onDelete(waypoint.id)}
            className="flex-1 px-3 py-1.5 text-sm border border-red-200 text-red-600 rounded-lg hover:bg-red-50"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
