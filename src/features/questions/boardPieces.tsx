import { useState, type ReactNode } from 'react';

interface RowActionsProps {
  label: string;
  index: number;
  count: number;
  ready: boolean;
  live: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (delta: number) => void;
  onReady: (ready: boolean) => void;
}

/** Ready, move, edit, duplicate and delete buttons of one question. */
export function RowActions({ label, index, count, ready, live, onEdit, onDuplicate, onDelete, onMove, onReady }: RowActionsProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="qb-row-actions">
      <label className="qb-ready">
        <input
          type="checkbox"
          role="switch"
          checked={ready}
          disabled={live}
          aria-label={'Ready: ' + label}
          onChange={(e) => onReady(e.target.checked)}
        />
        Ready
      </label>
      <button type="button" className="btn" aria-label={'Move up: ' + label} disabled={index === 0} onClick={() => onMove(-1)}>
        ↑ Up
      </button>
      <button
        type="button"
        className="btn"
        aria-label={'Move down: ' + label}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        ↓ Down
      </button>
      <button type="button" className="btn" aria-label={'Edit: ' + label} disabled={live} onClick={onEdit}>
        Edit
      </button>
      <button type="button" className="btn" aria-label={'Duplicate: ' + label} onClick={onDuplicate}>
        Duplicate
      </button>
      {confirming ? (
        <span className="qb-confirm" role="group" aria-label={'Confirm delete: ' + label}>
          <button
            type="button"
            className="btn qb-danger"
            disabled={live}
            onClick={() => {
              setConfirming(false);
              onDelete();
            }}
          >
            Confirm delete
          </button>
          <button type="button" className="btn" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" className="btn qb-danger" aria-label={'Delete: ' + label} disabled={live} onClick={() => setConfirming(true)}>
          Delete
        </button>
      )}
    </div>
  );
}

export function ImportExport({
  name,
  text,
  exported,
  errors,
  onText,
  onCheck,
  onImport,
  canImport,
  preview,
}: {
  name: string;
  text: string;
  exported: string;
  errors: string[];
  onText: (t: string) => void;
  onCheck: () => void;
  onImport: () => void;
  canImport: boolean;
  preview: ReactNode;
}) {
  const [showExport, setShowExport] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <section className="qb-card" aria-labelledby={'qb-io-' + name}>
      <h3 id={'qb-io-' + name}>Import and export</h3>
      <label htmlFor={'qb-import-' + name}>Paste JSON to import (replaces the list)</label>
      <textarea
        id={'qb-import-' + name}
        rows={6}
        value={text}
        onChange={(e) => onText(e.target.value)}
        spellCheck={false}
      />
      <div className="qb-buttons">
        <button type="button" className="btn" disabled={!text.trim()} onClick={onCheck}>
          Check
        </button>
        <button type="button" className="btn btn-primary" disabled={!canImport} onClick={onImport}>
          Import
        </button>
        <button type="button" className="btn" onClick={() => setShowExport((v) => !v)}>
          {showExport ? 'Hide export' : 'Export'}
        </button>
      </div>
      {errors.length > 0 ? (
        <ul role="alert" className="qb-error">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      {preview}
      {showExport ? (
        <div className="qb-export">
          <label htmlFor={'qb-export-' + name}>Exported JSON</label>
          <textarea id={'qb-export-' + name} rows={6} readOnly value={exported} spellCheck={false} />
          <button
            type="button"
            className="btn"
            onClick={() => {
              navigator.clipboard?.writeText(exported).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            Copy
          </button>
          {copied ? <span role="status">Copied.</span> : null}
        </div>
      ) : null}
    </section>
  );
}
