import { useEffect, useRef } from 'react';
import { BoardSvg } from '../client/BoardSvg';
import type { Item } from '../lib/protocol';
import { Icon } from '../ui';
import { itemLabel, signalCounts, type HostState } from './HostRoom';

const kindName: Record<Item['kind'], string> = { image: 'Picture', text: 'Text', question: 'Question', board: 'Board' };

export function Library({
  state,
  selectedId,
  onSelect,
  onDelete,
}: {
  state: HostState;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const count = state.items.length;
  const prevCount = useRef(count);

  // Bring a newly added sheet into view.
  useEffect(() => {
    if (count > prevCount.current) {
      listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    }
    prevCount.current = count;
  }, [count, selectedId]);

  if (!count) {
    return (
      <div className="library">
        <p className="library-empty">Your sheets collect here: pictures, screen snapshots, questions and notes.</p>
      </div>
    );
  }

  return (
    <div className="library" ref={listRef} role="list" aria-label="Sheets">
      {state.items.map((item) => {
        const live = item.id === state.liveId;
        const label = itemLabel(item);
        const shownLabel = label || (item.kind === 'question' ? 'Untitled question' : 'Empty note');
        const answers = item.kind === 'question' ? Object.keys(state.answers[item.id] ?? {}).length : 0;
        const { lost } = signalCounts(state.signals, item.id);
        return (
          <div role="listitem" key={item.id} className="sheet-row">
            <button
              type="button"
              className={`sheet${live ? ' is-live' : ''}`}
              aria-current={item.id === selectedId}
              aria-keyshortcuts="Delete"
              onClick={() => onSelect(item.id)}
              onKeyDown={(e) => {
                if (e.key === 'Delete') {
                  e.preventDefault();
                  onDelete(item.id);
                }
              }}
            >
              <span className="sheet-thumb" aria-hidden="true">
                {item.kind === 'image' ? (
                  <img src={item.dataUrl} alt="" />
                ) : item.kind === 'board' ? (
                  <BoardSvg
                    className="thumb-board"
                    h={item.h}
                    strokes={item.strokes}
                    background={item.background?.dataUrl ?? null}
                    aria-hidden="true"
                  />
                ) : (
                  <Icon name={item.kind === 'question' ? 'question' : 'text'} size={20} />
                )}
              </span>
              <span className="sheet-body">
                <span className={`sheet-title${label ? '' : ' is-placeholder'}`}>{shownLabel}</span>
                <span className="sheet-meta">
                  {live && <span className="live-word">Live</span>}
                  {item.kind === 'image' ? (
                    item.caption && <span>{item.source === 'file' ? 'Picture' : 'Screen'}</span>
                  ) : (
                    <span>{kindName[item.kind]}</span>
                  )}
                  {item.kind === 'question' && answers > 0 && (
                    <span>
                      {answers} {answers === 1 ? 'answer' : 'answers'}
                    </span>
                  )}
                  {lost > 0 && <span className="lost-word">{lost} lost</span>}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="sheet-delete"
              onClick={() => onDelete(item.id)}
              aria-label={`Delete ${shownLabel}`}
              title={live ? 'Delete (also clears the screen for everyone)' : 'Delete'}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
