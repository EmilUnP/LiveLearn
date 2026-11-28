import { useEffect, useRef } from 'react';
import { Stage } from '../client/Stage';
import type { ImageItem, Item, QuestionItem, TextItem } from '../lib/protocol';
import { Icon } from '../ui';
import {
  buildStage,
  isShowable,
  itemLabel,
  resultsFor,
  signalCounts,
  type HostRoom,
  type HostState,
} from './HostRoom';

const LETTERS = 'ABCDEFGH';

export function SheetEditor({
  room,
  state,
  item,
  onSelect,
}: {
  room: HostRoom;
  state: HostState;
  item: Item;
  onSelect: (id: string | null) => void;
}) {
  const live = state.liveId === item.id;
  const liveItem = state.items.find((i) => i.id === state.liveId);
  const showable = isShowable(item);
  const view = buildStage(item, state.answers, null);
  const index = state.items.findIndex((i) => i.id === item.id);
  const marks = signalCounts(state.signals, item.id);

  return (
    <>
      <div className="stage-head">
        <div className="status">
          {live ? (
            <>
              <span className="pill pill-live">Live</span>
              Everyone sees this sheet
            </>
          ) : (
            <>
              <span className="pill pill-off">Not shown</span>
              {liveItem ? `Now showing: ${itemLabel(liveItem) || 'a sheet'}` : 'The screen is clear for everyone'}
            </>
          )}
          {(marks.lost > 0 || marks.ok > 0) && (
            <span className="understanding" title="Anonymous marks from people on this sheet">
              {marks.lost > 0 && <span className="pill pill-lost">{marks.lost} lost</span>}
              {marks.ok > 0 && <span className="pill pill-ok">{marks.ok} got it</span>}
            </span>
          )}
        </div>
        {live ? (
          <button className="btn" onClick={() => room.setLive(null)}>
            <Icon name="eyeOff" size={16} />
            Clear the screen
          </button>
        ) : (
          <button className="btn btn-live" disabled={!showable} onClick={() => room.setLive(item.id)}>
            <Icon name="eye" size={16} />
            Show to everyone
          </button>
        )}
      </div>

      <div className={`glass${live ? ' is-live' : ''}`}>
        <div className="glass-frame">
          <Stage
            view={view}
            imageUrl={item.kind === 'image' ? item.dataUrl : null}
            enterKey={item.kind === 'image' ? item.imageId : item.id}
            mode="preview"
          />
        </div>
      </div>

      <div className="editor">
        {item.kind === 'image' && <ImageFields room={room} item={item} />}
        {item.kind === 'text' && <TextFields room={room} item={item} live={live} />}
        {item.kind === 'question' && <QuestionFields room={room} state={state} item={item} live={live} />}

        <div className="editor-row">
          <button className="btn btn-quiet btn-sm" disabled={index <= 0} onClick={() => room.moveItem(item.id, -1)}>
            <Icon name="up" size={16} />
            Move up
          </button>
          <button
            className="btn btn-quiet btn-sm"
            disabled={index >= state.items.length - 1}
            onClick={() => room.moveItem(item.id, 1)}
          >
            <Icon name="down" size={16} />
            Move down
          </button>
          <span className="spacer" />
          <button
            className="btn btn-quiet btn-sm"
            onClick={() => {
              const copy = room.duplicateItem(item.id);
              if (copy) onSelect(copy.id);
            }}
          >
            <Icon name="duplicate" size={16} />
            Duplicate
          </button>
          <button
            className="btn btn-quiet btn-sm btn-danger"
            onClick={() => {
              const next = state.items[index + 1] ?? state.items[index - 1] ?? null;
              room.removeItem(item.id);
              onSelect(next?.id ?? null);
            }}
          >
            <Icon name="trash" size={16} />
            Delete
          </button>
        </div>
      </div>
    </>
  );
}

function ImageFields({ room, item }: { room: HostRoom; item: ImageItem }) {
  const kb = Math.round((item.dataUrl.length * 0.75) / 1024);
  return (
    <>
      <label className="field">
        <span className="field-label">Caption</span>
        <input
          className="input"
          value={item.caption}
          maxLength={200}
          placeholder="Optional, shown under the picture"
          onChange={(e) => room.replaceItem({ ...item, caption: e.target.value })}
        />
      </label>
      <p className="muted">
        {item.width} × {item.height} px, about {kb} KB per person.
        {item.source === 'screen' && ' This sheet refreshes from your shared screen.'}
      </p>
    </>
  );
}

function TextFields({ room, item, live }: { room: HostRoom; item: TextItem; live: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!item.text) ref.current?.focus();
  }, [item.id]);
  return (
    <label className="field">
      <span className="field-label">Text</span>
      <textarea
        ref={ref}
        className="textarea"
        rows={4}
        maxLength={1200}
        value={item.text}
        placeholder="A note, a task, a link, a 5-minute break…"
        onChange={(e) => room.replaceItem({ ...item, text: e.target.value })}
      />
      {live && <span className="field-hint">Changes appear on everyone's screen as you type.</span>}
    </label>
  );
}

function QuestionFields({
  room,
  state,
  item,
  live,
}: {
  room: HostRoom;
  state: HostState;
  item: QuestionItem;
  live: boolean;
}) {
  const promptRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!item.prompt) promptRef.current?.focus();
  }, [item.id]);

  const update = (patch: Partial<QuestionItem>) => room.replaceItem({ ...item, ...patch });
  const results = resultsFor(item, state.answers);
  const online = state.participants.filter((p) => p.online).length;
  const byClient = state.answers[item.id] ?? {};
  const nameOf = (cid: string) => state.participants.find((p) => p.clientId === cid)?.name ?? 'Someone';

  const setOption = (i: number, value: string) => {
    const options = [...item.options];
    options[i] = value;
    update({ options });
  };
  const removeOption = (i: number) => {
    const options = item.options.filter((_, j) => j !== i);
    let correct = item.correct;
    if (correct === i) correct = null;
    else if (correct !== null && correct > i) correct -= 1;
    room.clearAnswers(item.id);
    update({ options, correct });
  };

  return (
    <>
      <label className="field">
        <span className="field-label">Question</span>
        <textarea
          ref={promptRef}
          className="textarea"
          rows={2}
          maxLength={500}
          value={item.prompt}
          placeholder="What do you want to ask?"
          onChange={(e) => update({ prompt: e.target.value })}
        />
      </label>

      <div className="editor-row">
        <div className="segmented" role="group" aria-label="Answer type">
          <button type="button" aria-pressed={item.qtype === 'choice'} onClick={() => update({ qtype: 'choice' })}>
            Multiple choice
          </button>
          <button type="button" aria-pressed={item.qtype === 'open'} onClick={() => update({ qtype: 'open' })}>
            Open answer
          </button>
        </div>
      </div>

      {item.qtype === 'choice' && (
        <div className="field">
          <span className="field-label">Answers</span>
          {item.options.map((opt, i) => (
            <div className="option-row" key={i}>
              <span className="option-letter">{LETTERS[i]}</span>
              <input
                className="input"
                value={opt}
                maxLength={160}
                placeholder={`Answer ${LETTERS[i]}`}
                aria-label={`Answer ${LETTERS[i]}`}
                onChange={(e) => setOption(i, e.target.value)}
              />
              <button
                type="button"
                className="correct-toggle"
                aria-pressed={item.correct === i}
                onClick={() => update({ correct: item.correct === i ? null : i })}
              >
                Correct
              </button>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                disabled={item.options.length <= 2}
                onClick={() => removeOption(i)}
                aria-label={`Remove answer ${LETTERS[i]}`}
              >
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
          {item.options.length < LETTERS.length && (
            <div>
              <button className="btn btn-quiet btn-sm" onClick={() => update({ options: [...item.options, ''] })}>
                <Icon name="plus" size={16} />
                Add answer
              </button>
            </div>
          )}
          <span className="field-hint">Marking one as correct is optional. It is revealed with the results.</span>
        </div>
      )}

      <div className="editor-row">
        <label className="check">
          <input type="checkbox" checked={item.showResults} onChange={(e) => update({ showResults: e.target.checked })} />
          Show results to everyone
        </label>
        <span className="spacer" />
        <button className="btn btn-sm" onClick={() => update({ locked: !item.locked })}>
          {item.locked ? 'Reopen answers' : 'Close answers'}
        </button>
        {results.total > 0 && (
          <button className="btn btn-quiet btn-sm btn-danger" onClick={() => room.clearAnswers(item.id)}>
            Clear answers
          </button>
        )}
      </div>

      <div className="results" aria-live="polite">
        <h3 className="section-title">
          Answers
          <span>
            {results.total}
            {live ? ` of ${online} here` : ''}
          </span>
        </h3>
        {item.qtype === 'choice' &&
          item.options.map((opt, i) => {
            const count = results.counts[i] ?? 0;
            const pct = results.total ? Math.round((count / results.total) * 100) : 0;
            const names = Object.entries(byClient)
              .filter(([, v]) => v === i)
              .map(([cid]) => nameOf(cid));
            return (
              <div className="result-bar" key={i}>
                <div className="result-bar-top">
                  <span>
                    {LETTERS[i]}. {opt || `Answer ${LETTERS[i]}`}
                    {item.correct === i && ' (correct)'}
                  </span>
                  <strong>
                    {count} ({pct}%)
                  </strong>
                </div>
                <div className="result-track">
                  <div
                    className={`result-fill${item.correct === i ? ' is-correct' : ''}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {names.length > 0 && <p className="result-names">{names.join(', ')}</p>}
              </div>
            );
          })}
        {item.qtype === 'open' &&
          (results.total ? (
            <ul className="answer-list">
              {Object.entries(byClient)
                .filter(([, v]) => typeof v === 'string')
                .map(([cid, v]) => (
                  <li key={cid}>
                    <span>{nameOf(cid)}</span>
                    {v}
                  </li>
                ))}
            </ul>
          ) : (
            <p className="muted">{live ? 'Waiting for answers…' : 'Show this question to start collecting answers.'}</p>
          ))}
      </div>
    </>
  );
}
