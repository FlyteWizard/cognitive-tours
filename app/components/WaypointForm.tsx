"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { ChevronDown } from "lucide-react";
import type { Waypoint, WaypointType } from "@/app/lib/types";
import { WAYPOINT_TYPES } from "@/app/lib/types";
import { useDialogFocus } from "@/app/lib/use-dialog-focus";

interface WaypointFormProps {
  mode: "create" | "edit";
  initialValues?: Partial<Omit<Waypoint, "id" | "position">>;
  onSave: (data: Omit<Waypoint, "id" | "position">) => void;
  onCancel: () => void;
  /** Clicking into Description clears a waypoint's red "new" halo (app/lib/seen.ts). */
  onDescriptionFocus?: () => void;
}

export default function WaypointForm({
  mode,
  initialValues,
  onSave,
  onCancel,
  onDescriptionFocus,
}: WaypointFormProps) {
  const [label, setLabel] = useState(initialValues?.label ?? "");
  const [type, setType] = useState<WaypointType | "">(
    initialValues?.type ?? "",
  );
  const [description, setDescription] = useState(
    initialValues?.description ?? "",
  );
  const [notes, setNotes] = useState(initialValues?.notes ?? "");
  const [filePath, setFilePath] = useState(initialValues?.filePath ?? "");
  const [author, setAuthor] = useState(initialValues?.author ?? "");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmationReturnFocus = useRef<HTMLElement | null>(null);

  useDialogFocus(true, dialogRef);

  const isDirty =
    label !== (initialValues?.label ?? "") ||
    type !== (initialValues?.type ?? "") ||
    description !== (initialValues?.description ?? "") ||
    notes !== (initialValues?.notes ?? "") ||
    filePath !== (initialValues?.filePath ?? "") ||
    author !== (initialValues?.author ?? "");

  const requestClose = useCallback(() => {
    if (isDirty) {
      confirmationReturnFocus.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setConfirmDiscard(true);
    } else {
      onCancel();
    }
  }, [isDirty, onCancel]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (!confirmDiscard) {
        requestClose();
        return;
      }
      setConfirmDiscard(false);
      requestAnimationFrame(() => confirmationReturnFocus.current?.focus());
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [confirmDiscard, requestClose]);

  const canSave = label.trim() !== "" && type !== "";

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) return;
    onSave({
      label: label.trim(),
      type: type as WaypointType,
      description: description.trim() || undefined,
      notes: notes.trim() || undefined,
      filePath: filePath.trim() || undefined,
      author: author.trim(),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="waypoint-form-title"
        tabIndex={-1}
        className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden"
      >
        <form onSubmit={handleSave} className="flex min-h-0 flex-col">
          <h2
            id="waypoint-form-title"
            className="text-base font-semibold px-6 pt-6 pb-4 shrink-0"
          >
            {mode === "create" ? "Add waypoint" : "Edit waypoint"}
          </h2>

          <div className="flex flex-col gap-4 px-6 pb-4 overflow-y-auto">
            <p className="text-xs text-gray-600">
              <span aria-hidden="true">*</span> Required
            </p>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="waypoint-title" className="text-sm font-medium">
                Title <span aria-hidden="true">*</span>
              </label>
              <input
                id="waypoint-title"
                required
                className="border border-gray-300 rounded px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Short descriptive title"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="waypoint-type" className="text-sm font-medium">
                Type <span aria-hidden="true">*</span>
              </label>
              <div className="relative">
                <select
                  id="waypoint-type"
                  required
                  className="h-10 w-full appearance-none rounded-md border border-gray-300 bg-white px-3 pr-10 text-sm font-medium text-gray-700 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  value={type}
                  onChange={(e) => setType(e.target.value as WaypointType)}
                >
                  <option value="">Select a type…</option>
                  {WAYPOINT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  data-testid="waypoint-type-chevron"
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-700"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="waypoint-description"
                className="text-sm font-medium"
              >
                Description{" "}
                <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <textarea
                id="waypoint-description"
                className="border border-gray-300 rounded px-3 py-1.5 text-sm resize-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onFocus={onDescriptionFocus}
                placeholder="What is this waypoint about?"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="waypoint-notes" className="text-sm font-medium">
                Notes{" "}
                <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <textarea
                id="waypoint-notes"
                className="border border-gray-300 rounded px-3 py-1.5 text-sm resize-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Supplementary notes"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="waypoint-author" className="text-sm font-medium">
                Author{" "}
                <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <input
                id="waypoint-author"
                className="border border-gray-300 rounded px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Your name"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="waypoint-file-path"
                className="text-sm font-medium"
              >
                Linked artifact{" "}
                <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <input
                id="waypoint-file-path"
                className="border border-gray-300 rounded px-3 py-1.5 text-sm font-mono focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                placeholder="e.g. src/components/MyComponent.tsx, or a full https:// link"
              />
            </div>
          </div>

          <div className="flex gap-2 justify-end border-t px-6 py-4 shrink-0">
            <button
              type="button"
              onClick={requestClose}
              className="px-4 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSave}
              className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Save
            </button>
          </div>
        </form>

        {confirmDiscard && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/80 p-6">
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="waypoint-discard-title"
              tabIndex={-1}
              className="bg-white border rounded-lg shadow-lg p-5 flex flex-col gap-4 w-full max-w-sm"
            >
              <p id="waypoint-discard-title" className="text-sm text-gray-800">
                Discard your changes?
              </p>
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  autoFocus
                  onClick={() => {
                    setConfirmDiscard(false);
                    requestAnimationFrame(() =>
                      confirmationReturnFocus.current?.focus(),
                    );
                  }}
                  className="px-4 py-1.5 text-sm border rounded hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={onCancel}
                  className="px-4 py-1.5 text-sm border border-red-300 text-red-600 rounded hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
