'use client';

import { useEffect, useRef, useState } from 'react';
import { ImportPreviewChanged, parseMapData, type ImportPreview, type MapData } from '@/app/lib/import-map';

export default function ImportMap({ onImport, onPreview, onClose }: {
  onImport: (data: MapData, token: string) => Promise<void>;
  onPreview: (data: MapData) => Promise<ImportPreview>;
  onClose?: () => void;
}) {
  const [data, setData] = useState<MapData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const selection = useRef(0);

  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, busy]);

  async function selectFile(file: File | undefined) {
    const current = ++selection.current;
    setData(null);
    setPreview(null);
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
        setError(err instanceof SyntaxError ? 'The file is not valid JSON.' :
          err instanceof Error ? err.message : 'Could not read the file.');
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
      await onImport(data, preview.token);
    } catch (err) {
      if (err instanceof ImportPreviewChanged) {
        try {
          setPreview(await onPreview(data));
          setError(err.message);
        } catch (previewError) {
          setPreview(null);
          setError(previewError instanceof Error ? previewError.message : 'Could not refresh the preview.');
        }
      } else {
        setError(err instanceof Error ? err.message : 'Import failed.');
      }
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 flex flex-col items-center gap-2 text-sm text-gray-700">
      <label htmlFor="import-map-file" className="font-semibold">Import a Cognitive Tours JSON backup</label>
      <p className="text-center">Previously imported records are skipped; existing edits are kept.</p>
      <input id="import-map-file" type="file" accept=".json,application/json" disabled={busy}
        onChange={event => void selectFile(event.target.files?.[0])} />
      {checking && <p role="status">Checking backup…</p>}
      {data && preview && (
        <>
          <p>Waypoints: {preview.waypoints.add} to add, {preview.waypoints.skip} to skip</p>
          <p>Links: {preview.edges.add} to add, {preview.edges.skip} to skip</p>
          <p>Tours: {preview.tours.add} to add, {preview.tours.skip} to skip</p>
          {preview.legacy && (
            <p className="text-center">Older backups are recognized only if the same backup is imported again.
              Copies made before source tracking cannot be recognized.</p>
          )}
          {preview.waypoints.add + preview.edges.add + preview.tours.add === 0 && <p>Nothing new to import.</p>}
          <button type="button" disabled={busy || preview.waypoints.add + preview.edges.add + preview.tours.add === 0}
            onClick={() => void submit()}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
            {busy ? 'Importing…' : 'Import map'}
          </button>
        </>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {onClose && (
        <button type="button" disabled={busy} onClick={onClose}
          className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50">
          Cancel
        </button>
      )}
    </div>
  );
}
