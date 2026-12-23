"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Waypoint, WaypointType } from "@/app/lib/types";
import { WAYPOINT_TYPES } from "@/app/lib/types";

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

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onCancel]);

  const canSave = label.trim() !== "" && type !== "";

  const handleSave = () => {
    if (!canSave) return;
    onSave({
      label: label.trim(),
      type: type as WaypointType,
      description: description.trim() || undefined,
      notes: notes.trim() || undefined,
      filePath: filePath.trim() || undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
        <h2 className="text-base font-semibold px-6 pt-6 pb-4 shrink-0">
          {mode === "create" ? "Add waypoint" : "Edit waypoint"}
        </h2>

        <div className="flex flex-col gap-4 px-6 pb-4 overflow-y-auto">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Title *</label>
            <input
              autoFocus
              className="border border-gray-300 rounded px-3 py-1.5 text-sm"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Short descriptive title"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="waypoint-type" className="text-sm font-medium">
              Type *
            </label>
            <div className="relative">
              <select
                id="waypoint-type"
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
            <label className="text-sm font-medium">
              Description{" "}
              <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <textarea
              className="border border-gray-300 rounded px-3 py-1.5 text-sm resize-none"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onFocus={onDescriptionFocus}
              placeholder="What is this waypoint about?"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">
              Notes{" "}
              <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <textarea
              className="border border-gray-300 rounded px-3 py-1.5 text-sm resize-none"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Supplementary notes"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">
              Linked artifact{" "}
              <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <input
              className="border border-gray-300 rounded px-3 py-1.5 text-sm font-mono"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder="e.g. src/components/MyComponent.tsx, or a full https:// link"
            />
          </div>
        </div>

        <div className="flex gap-2 justify-end border-t px-6 py-4 shrink-0">
          <button
            onClick={onCancel}
            className="px-4 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!canSave}
            className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
