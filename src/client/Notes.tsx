// The learner's side of "keep the board": the dock under the live stage
// (signals, timeline of sheets, save) and a full notes page.

import { useEffect, useRef, useState } from 'react';
import type { Signal } from '../lib/protocol';
import { downloadBlob } from '../lib/download';
import { Icon, Modal, Wordmark } from '../ui';
import { BoardSvg } from './BoardSvg';
import type { NoteEntry } from './ClientRoom';
import { Stage } from './Stage';

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function noteLabel(note: NoteEntry): string {
  const s = note.stage;
  if (s.kind === 'image') return s.caption || 'Picture';
  if (s.kind === 'text') return s.text.trim().split('\n')[0] || 'Note';
  if (s.kind === 'board') return s.title.trim() || 'Board';
  return s.prompt.trim() || 'Question';
}

/** "Save my notes" with a busy state. Returns [busy, save]. */
export function useSaveNotes(roomName: string, learnerName: string, notes: NoteEntry[], notify: (m: string) => void) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy || !notes.length) return;
    setBusy(true);
    try {
      // Loaded on first use: most people never save, so phones skip this code until then.
      const { makeNotesPdf, notesFileName } = await import('./notesPdf');
      const pdf = await makeNotesPdf(roomName, learnerName, notes);
      downloadBlob(pdf, notesFileName(roomName));
      notify('Notes saved as PDF');
    } catch (err) {
      console.warn('[notes] PDF failed', err);
      notify('Could not make the PDF. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };
  return [busy, save] as const;
}

export function SignalButtons({
  value,
  disabled,
  onChange,
}: {
  value: Signal | null;
  disabled: boolean;
  onChange: (v: Signal | null) => void;
}) {
  return (
    <div className="signals" role="group" aria-label="How is this sheet going for you? Anonymous.">
      <button
        type="button"
        className="signal signal-lost"
        aria-pressed={value === 'lost'}
        disabled={disabled}
        onClick={() => onChange(value === 'lost' ? null : 'lost')}
      >
        I'm lost
      </button>
      <button
        type="button"
        className="signal signal-ok"
        aria-pressed={value === 'ok'}
        disabled={disabled}
        onClick={() => onChange(value === 'ok' ? null : 'ok')}
      >
        Got it
      </button>
      <span className="signals-note">Anonymous</span>
    </div>
  );
}

export function Timeline({
  notes,
  liveId,
  viewingId,
  onPick,
}: {
  notes: NoteEntry[];
  liveId: string | null;
  viewingId: string | null;
  onPick: (itemId: string) => void;
}) {
  const ref = useRef<HTMLOListElement>(null);
  const count = notes.length;
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
  }, [count]);

  if (!count) return <p className="timeline-empty">Sheets you see collect here.</p>;
  return (
    <ol className="timeline" ref={ref} aria-label="Sheets so far">
      {notes.map((note, i) => {
        const current = viewingId ? note.itemId === viewingId : note.itemId === liveId;
        const isLive = note.itemId === liveId;
        return (
          <li key={note.itemId}>
            <button
              type="button"
              className={`tl-item${isLive ? ' is-live' : ''}${note.signal === 'lost' ? ' is-lost' : ''}`}
              aria-current={current}
              aria-label={`Sheet ${i + 1}: ${noteLabel(note)}${isLive ? ' (live now)' : ''}`}
              onClick={() => onPick(note.itemId)}
            >
              {note.stage.kind === 'image' && note.imageUrl ? (
                <img src={note.imageUrl} alt="" />
              ) : note.stage.kind === 'board' ? (
                <BoardSvg
                  className="tl-board"
                  h={note.stage.h}
                  strokes={note.stage.strokes}
                  background={note.imageUrl}
                  aria-hidden="true"
                />
              ) : (
                <span className="tl-glyph" aria-hidden="true">
                  <Icon name={note.stage.kind === 'question' ? 'question' : note.stage.kind === 'text' ? 'text' : 'image'} size={18} />
                  <span>{noteLabel(note)}</span>
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function NotesPage({
  roomName,
  learnerName,
  notes,
  title,
  body,
  onBack,
  backLabel,
  onDelete,
  notify,
}: {
  roomName: string;
  learnerName: string;
  notes: NoteEntry[];
  title: string;
  body: string;
  onBack?: () => void;
  backLabel?: string;
  onDelete: () => void;
  notify: (m: string) => void;
}) {
  const [busy, save] = useSaveNotes(roomName, learnerName, notes, notify);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const lost = notes.filter((n) => n.signal === 'lost').length;

  return (
    <div className="notes-page">
      <header className="live-bar">
        <Wordmark />
        <span className="who">{roomName}</span>
      </header>
      <main className="notes-main">
        <section className="notes-head">
          <h1>{title}</h1>
          <p>{body}</p>
          {notes.length > 0 && (
            <p className="notes-count">
              {notes.length} {notes.length === 1 ? 'sheet' : 'sheets'}
              {lost > 0 && `, ${lost} marked "I'm lost"`}
            </p>
          )}
          <div className="notes-actions">
            {notes.length > 0 && (
              <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>
                <Icon name="download" size={16} />
                {busy ? 'Making the PDF…' : 'Save my notes as PDF'}
              </button>
            )}
            {onBack && (
              <button className="btn" onClick={onBack}>
                {backLabel ?? 'Back'}
              </button>
            )}
            {notes.length > 0 && (
              <button className="btn btn-quiet btn-danger" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" size={16} />
                Delete from this device
              </button>
            )}
          </div>
        </section>

        {notes.length > 0 && (
          <ol className="notes-list">
            {notes.map((note, i) => (
              <li key={note.itemId} className="note-card">
                <p className="note-meta">
                  Sheet {i + 1}, shown at {time(note.firstShownAt)}
                  {note.signal === 'lost' && <span className="note-mark lost">You marked: I'm lost</span>}
                  {note.signal === 'ok' && <span className="note-mark ok">You marked: Got it</span>}
                </p>
                <div className="glass">
                  <div className={note.stage.kind === 'image' || note.stage.kind === 'board' ? 'glass-frame' : 'note-frame'}>
                    <Stage view={note.stage} imageUrl={note.imageUrl} enterKey={note.itemId} mode="history" />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </main>

      {confirmDelete && (
        <Modal onClose={() => setConfirmDelete(false)} labelledBy="delete-notes-title">
          <h2 id="delete-notes-title">Delete your notes?</h2>
          <p>This removes every sheet and answer from this room on this device. Save the PDF first if you want a copy.</p>
          <div className="modal-actions">
            <button className="btn" onClick={() => setConfirmDelete(false)}>
              Keep them
            </button>
            <button
              className="btn btn-live"
              onClick={() => {
                setConfirmDelete(false);
                onDelete();
              }}
            >
              Delete notes
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
