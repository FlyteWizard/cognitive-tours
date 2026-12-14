'use client';

import { useEffect, useRef, useState } from 'react';
import { parseMapData, type MapData } from '@/app/lib/import-map';

export default function ImportMap({ onImport, onClose }: {
  onImport: (data: MapData) => Promise<void>;
  onClose?: () => void;
}) {
  const [data, setData] = useState<MapData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
    setError(null);
    if (!file) return;
    try {
      const parsed = parseMapData(JSON.parse(await file.text()));
      if (current === selection.current) setData(parsed);
    } catch (err) {
      if (current === selection.current) {
        setError(err instanceof SyntaxError ? 'The file is not valid JSON.' :
          err instanceof Error ? err.message : 'Could not read the file.');
      }
    }
  }

  async function submit() {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      await onImport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 flex flex-col items-center gap-2 text-sm text-gray-700">
      <label htmlFor="import-map-file" className="font-semibold">Import a Cognitive Tours JSON backup</label>
      {onClose && <p className="text-center">This adds copies beside your map. Importing the same file again creates another copy.</p>}
      <input id="import-map-file" type="file" accept=".json,application/json" disabled={busy}
        onChange={event => void selectFile(event.target.files?.[0])} />
      {data && (
        <>
          <p>
            {data.waypoints.length} {data.waypoints.length === 1 ? 'waypoint' : 'waypoints'}, {' '}
            {data.edges.length} {data.edges.length === 1 ? 'link' : 'links'}, {' '}
            {data.tours.length} {data.tours.length === 1 ? 'tour' : 'tours'}
          </p>
          <button type="button" disabled={busy} onClick={() => void submit()}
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
