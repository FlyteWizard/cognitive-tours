"use client";

import { useEffect, useRef, useState } from "react";
import {
  ImportPreviewChanged,
  parseMapData,
  type ImportPreview,
  type ImportTourVersion,
  type MapData,
} from "@/app/lib/import-map";

function TourVersion({
  heading,
  tour,
}: {
  heading: string;
  tour: ImportTourVersion;
}) {
  return (
    <div className="min-w-0 rounded border border-gray-200 p-3">
      <h4 className="font-semibold">{heading}</h4>
      <p className="whitespace-pre-wrap break-words">
        <strong>Name:</strong> {tour.name}
      </p>
      <p className="whitespace-pre-wrap break-words">
        <strong>Description:</strong> {tour.description || "(none)"}
      </p>
      <p className="whitespace-pre-wrap break-words">
        <strong>Author:</strong> {tour.author || "(none)"}
      </p>
      <p className="mt-2 font-semibold">Stops and narratives:</p>
      {tour.stops.length === 0 ? (
        <p>(none)</p>
      ) : (
        <ol className="list-decimal space-y-2 pl-5">
          {tour.stops.map((stop, index) => (
            <li key={index} className="break-words">
              <span className="font-medium">{stop.label}</span>
              <span className="text-gray-500">
                {" "}
                ({stop.isNew ? "new; source ID" : "ID"}: {stop.waypointId})
              </span>
              <p className="whitespace-pre-wrap">
                {stop.narrative || "(no narrative)"}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function ImportMap({
  onImport,
  onPreview,
  onClose,
}: {
  onImport: (
    data: MapData,
    token: string,
    replaceTourIds: string[],
  ) => Promise<void>;
  onPreview: (data: MapData) => Promise<ImportPreview>;
  onClose?: () => void;
}) {
  const [data, setData] = useState<MapData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [selectedTours, setSelectedTours] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const selection = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const isModal = !!onClose;

  useEffect(() => {
    if (!isModal) return;
    const container = containerRef.current;
    if (!container) return;
    const previousFocus = document.activeElement;
    const focusable = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          'input:not(:disabled), button:not(:disabled), summary, a[href], select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
    const focusFirst = () => (focusable()[0] ?? container).focus();
    focusFirst();

    const handleFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !container.contains(event.target))
        focusFirst();
    };
    const handleTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusable();
      const current = items.indexOf(document.activeElement as HTMLElement);
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
      } else if (event.shiftKey && current <= 0) {
        event.preventDefault();
        items[items.length - 1].focus();
      } else if (
        !event.shiftKey &&
        (current === -1 || current === items.length - 1)
      ) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener("focusin", handleFocus);
    document.addEventListener("keydown", handleTab, true);
    return () => {
      document.removeEventListener("focusin", handleFocus);
      document.removeEventListener("keydown", handleTab, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
    };
  }, [isModal]);

  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, busy]);

  async function selectFile(file: File | undefined) {
    const current = ++selection.current;
    setFileName(file?.name ?? "");
    setData(null);
    setPreview(null);
    setSelectedTours([]);
    setError(null);
    setChecking(false);
    if (!file) return;
    try {
      const parsed = parseMapData(JSON.parse(await file.text()));
      if (current !== selection.current) return;
      setChecking(true);
      const result = await onPreview(parsed);
      if (current === selection.current) {
        setData(parsed);
        setPreview(result);
      }
    } catch (err) {
      if (current === selection.current) {
        setError(
          err instanceof SyntaxError
            ? "The file is not valid JSON."
            : err instanceof Error
              ? err.message
              : "Could not read the file.",
        );
      }
    } finally {
      if (current === selection.current) setChecking(false);
    }
  }

  async function submit() {
    if (!data || !preview) return;
    setBusy(true);
    setError(null);
    try {
      await onImport(data, preview.token, selectedTours);
    } catch (err) {
      if (err instanceof ImportPreviewChanged) {
        setSelectedTours([]);
        setChecking(true);
        try {
          setPreview(await onPreview(data));
          setError(err.message);
        } catch (previewError) {
          setPreview(null);
          setError(
            previewError instanceof Error
              ? previewError.message
              : "Could not refresh the preview.",
          );
        } finally {
          setChecking(false);
        }
      } else {
        setError(err instanceof Error ? err.message : "Import failed.");
      }
      setBusy(false);
    }
  }

  const canImport =
    !!data &&
    !!preview &&
    !busy &&
    preview.waypoints.add +
      preview.edges.add +
      preview.tours.add +
      selectedTours.length >
      0;

  const importButton = (
    <button
      type="button"
      disabled={!canImport}
      onClick={() => void submit()}
      className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40"
    >
      {busy ? "Importing…" : "Import map"}
    </button>
  );

  return (
    <div
      ref={containerRef}
      tabIndex={isModal ? -1 : undefined}
      className="flex min-h-0 flex-col text-sm text-gray-700"
    >
      <div className="flex flex-col items-start gap-3 overflow-y-auto">
        <h2 className="font-semibold">Import a Cognitive Tours JSON backup</h2>
        <p>
          Review changes before importing. Existing edits are kept unless you
          choose to replace a tour.
        </p>
        <div className="flex w-full flex-wrap items-center gap-3">
          <label className="cursor-pointer rounded-lg border border-gray-300 px-4 py-2 font-medium hover:bg-gray-50 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-blue-600 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
            {fileName ? "Change file" : "Choose backup file"}
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy}
              className="sr-only"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void selectFile(file);
              }}
            />
          </label>
          <span className="min-w-0 break-all text-gray-600">
            {fileName || "No file selected"}
          </span>
        </div>
        <p role="status" className={checking ? undefined : "sr-only"}>
          {checking
            ? "Checking backup…"
            : preview
              ? "Import preview ready."
              : ""}
        </p>
        {data && preview && (
          <>
            <section
              className="w-full space-y-2"
              aria-labelledby="import-preview"
            >
              <h3 id="import-preview" className="font-semibold">
                Preview
              </h3>
              {preview.waypoints.add + preview.edges.add + preview.tours.add >
                0 && <p>New items will be added to your current map.</p>}
              <table className="w-full text-left">
                <caption className="sr-only">Import preview counts</caption>
                <thead>
                  <tr>
                    <th scope="col" className="sr-only">
                      Item
                    </th>
                    <th scope="col" className="font-medium">
                      Add
                    </th>
                    <th scope="col" className="font-medium">
                      Already present
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row" className="py-0.5 font-normal">
                      Waypoints
                    </th>
                    <td>{preview.waypoints.add}</td>
                    <td>{preview.waypoints.skip}</td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-0.5 font-normal">
                      Links
                    </th>
                    <td>{preview.edges.add}</td>
                    <td>{preview.edges.skip}</td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-0.5 font-normal">
                      Tours
                    </th>
                    <td>{preview.tours.add}</td>
                    <td>{preview.tours.skip}</td>
                  </tr>
                </tbody>
              </table>
              {selectedTours.length > 0 && (
                <p>
                  {selectedTours.length} already-present tour
                  {selectedTours.length === 1 ? "" : "s"} selected for
                  replacement.
                </p>
              )}
            </section>
            {preview.tourChanges.length > 0 && (
              <div className="w-full space-y-2">
                <p>
                  Review changed tours below. Replacing a tour discards its
                  local details, stop order and narratives. Existing waypoint
                  content is not changed, even when backup labels differ.
                </p>
                {preview.tourChanges.map((change) => (
                  <details
                    key={change.sourceId}
                    className="rounded border border-gray-300 p-3"
                  >
                    <summary className="cursor-pointer font-semibold break-words">
                      Review tour: {change.current.name}
                    </summary>
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      <TourVersion
                        heading="Current tour"
                        tour={change.current}
                      />
                      <TourVersion heading="Backup tour" tour={change.backup} />
                    </div>
                    <label className="mt-3 flex items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={selectedTours.includes(change.sourceId)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelectedTours((previous) =>
                            checked
                              ? [...previous, change.sourceId]
                              : previous.filter((id) => id !== change.sourceId),
                          );
                        }}
                      />
                      Replace this tour with the backup
                    </label>
                  </details>
                ))}
              </div>
            )}
            {preview.legacy && (
              <p>
                Older backups are recognized only if the same backup is imported
                again. Copies made before source tracking cannot be recognized.
              </p>
            )}
            {preview.waypoints.add +
              preview.edges.add +
              preview.tours.add +
              selectedTours.length ===
              0 && (
              <p>
                {preview.tourChanges.length > 0
                  ? "No new items to import; changed tours are available to review."
                  : "Nothing new to import."}
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
      </div>
      {onClose ? (
        <div className="mt-4 flex shrink-0 justify-end gap-2 border-t border-gray-200 pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-4 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-40"
          >
            Cancel
          </button>
          {importButton}
        </div>
      ) : (
        data && preview && <div className="mt-3">{importButton}</div>
      )}
    </div>
  );
}
