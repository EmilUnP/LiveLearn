// What sits on the glass. The participant view and the host's preview both
// render through this, so the host sees exactly what everyone else sees.

import { useEffect, useState } from 'react';
import type { AnswerValue, StageView } from '../lib/protocol';
import { Icon } from '../ui';
import { BoardSvg } from './BoardSvg';

/**
 * participant: live and interactive. history: a sheet seen earlier, read-only.
 * preview: the host's view. present: the projector, read-only and big.
 */
type Mode = 'participant' | 'history' | 'preview' | 'present';

interface StageProps {
  view: StageView;
  imageUrl: string | null;
  enterKey: string | number;
  mode: Mode;
  onAnswer?: (value: AnswerValue) => boolean;
  /** The connection is down: answers are held and sent once it is back. */
  offline?: boolean;
}

const LETTERS = 'ABCDEFGHIJ';

/** "0:23" from milliseconds, rounding up so it never shows 0:00 while time is left. */
const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** The current time, ticking a few times a second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

export function Stage({ view, imageUrl, enterKey, mode, onAnswer, offline = false }: StageProps) {
  return (
    <div className="stage">
      <div key={enterKey} className="stage-enter">
        {view.kind === 'empty' && <EmptyStage mode={mode} />}
        {view.kind === 'image' && <ImageStage view={view} url={imageUrl} mode={mode} />}
        {view.kind === 'text' && <p className="stage-text">{view.text || ' '}</p>}
        {view.kind === 'question' && <QuestionStage view={view} mode={mode} onAnswer={onAnswer} offline={offline} />}
        {view.kind === 'board' && (
          <div className="stage-board">
            <BoardSvg
              className="board-svg"
              h={view.h}
              strokes={view.strokes}
              background={imageUrl}
              label={view.title || 'Whiteboard'}
            />
            {view.title && <p className="stage-caption">{view.title}</p>}
          </div>
        )}
      </div>
      {mode === 'participant' && (
        <p className="sr-only" aria-live="polite">
          {view.kind === 'board' && 'The host is drawing on the board.'}
          {view.kind === 'image' && 'The host is showing a picture.'}
          {view.kind === 'text' && `The host wrote: ${view.text}`}
          {view.kind === 'question' && `New question: ${view.prompt}`}
        </p>
      )}
    </div>
  );
}

function EmptyStage({ mode }: { mode: Mode }) {
  return (
    <div className="stage-empty">
      <div className="stage-empty-lamp" aria-hidden="true" />
      {mode === 'participant' ? (
        <>
          <h2>You're in. Nothing on screen yet.</h2>
          <p>Keep this page open. Whatever the host shares appears here right away.</p>
        </>
      ) : (
        <>
          <h2>The screen is clear</h2>
          <p>Everyone sees a waiting message until you show something.</p>
        </>
      )}
    </div>
  );
}

function ImageStage({
  view,
  url,
  mode,
}: {
  view: Extract<StageView, { kind: 'image' }>;
  url: string | null;
  mode: Mode;
}) {
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => setZoomed(false), [view.imageId]);

  if (!url) {
    return (
      <div className="stage-loading">
        <div className="spinner" aria-hidden="true" />
        Receiving the picture…
      </div>
    );
  }
  const canZoom = mode === 'participant' || mode === 'history';
  return (
    <div
      className={`stage-image${zoomed ? ' is-zoomed' : ''}`}
      style={{ ['--natural-w' as string]: view.width }}
    >
      {canZoom ? (
        <button
          type="button"
          className="stage-image-frame"
          onClick={() => setZoomed((z) => !z)}
          aria-label={zoomed ? 'Fit the picture to the screen' : 'Show the picture at full size'}
        >
          <img src={url} alt={view.caption || 'Picture shared by the host'} />
          {!zoomed && (
            <span className="zoom-chip" aria-hidden="true">
              <Icon name="zoomIn" size={15} />
              Zoom
            </span>
          )}
        </button>
      ) : (
        <div className="stage-image-frame" style={{ cursor: 'default' }}>
          <img src={url} alt={view.caption || 'Picture you are sharing'} />
        </div>
      )}
      {view.caption && <p className="stage-caption">{view.caption}</p>}
    </div>
  );
}

function QuestionStage({
  view,
  mode,
  onAnswer,
  offline,
}: {
  view: Extract<StageView, { kind: 'question' }>;
  mode: Mode;
  onAnswer?: (value: AnswerValue) => boolean;
  offline: boolean;
}) {
  const timer = mode !== 'history' && !view.locked ? (view.timer ?? null) : null;
  const now = useNow(!!timer);
  const remaining = timer ? Math.max(0, timer.endsAt - now) : null;
  const timeUp = remaining === 0;
  const interactive = mode === 'participant' && !view.locked && !timeUp && !!onAnswer;
  const [pending, setPending] = useState<AnswerValue | null>(null);
  const [draft, setDraft] = useState(typeof view.myAnswer === 'string' ? view.myAnswer : '');

  // A new question resets the local draft.
  useEffect(() => {
    setPending(null);
    setDraft(typeof view.myAnswer === 'string' ? view.myAnswer : '');
  }, [view.itemId]);

  useEffect(() => {
    if (pending !== null && view.myAnswer === pending) setPending(null);
  }, [view.myAnswer, pending]);

  // Closed before a held answer got through: stop showing it as chosen.
  useEffect(() => {
    if (view.locked || timeUp) setPending(null);
  }, [view.locked, timeUp]);

  const chosen = pending ?? view.myAnswer;
  const results = view.results;

  const submit = (value: AnswerValue) => {
    if (!interactive) return;
    if (onAnswer?.(value)) setPending(value);
  };

  let hint: string;
  const closed = view.locked || timeUp;
  if (mode === 'preview') hint = closed ? 'Answers are closed.' : 'This is what people see.';
  else if (mode === 'present') hint = closed ? 'Answers are closed.' : 'Answer on your phone.';
  else if (mode === 'history') hint = view.myAnswer !== null ? 'Your answer is marked.' : 'You did not answer this one.';
  else if (closed) hint = timeUp && view.myAnswer === null ? "Time's up. Answers are closed." : 'Answers are closed.';
  else if (offline && pending !== null) hint = "You're offline. Your answer is saved and sends as soon as you're back.";
  else if (offline) hint = "You're offline. You can still answer: it sends as soon as you're back.";
  else if (view.myAnswer !== null) hint = 'Answer sent. You can change it until the host closes answers.';
  else hint = view.qtype === 'choice' ? 'Tap an answer.' : 'Type your answer and send it.';

  return (
    <div className="stage-question">
      <h2>{view.prompt || 'Your question appears here'}</h2>

      {timer && remaining !== null && (
        <div
          className={`q-timer${timeUp ? ' is-up' : remaining <= 10000 ? ' is-low' : ''}`}
          role="timer"
          aria-label={timeUp ? "Time's up" : `${Math.ceil(remaining / 1000)} seconds left`}
        >
          <span className="q-timer-track" aria-hidden="true">
            <span
              className="q-timer-fill"
              style={{ transform: `scaleX(${timer.totalMs ? Math.min(1, remaining / timer.totalMs) : 0})` }}
            />
          </span>
          <span className="q-timer-text">{timeUp ? "Time's up" : clock(remaining)}</span>
        </div>
      )}

      {view.spotlight && (
        <figure className="spotlight">
          <figcaption>In the spotlight</figcaption>
          <blockquote>{view.spotlight}</blockquote>
        </figure>
      )}

      {view.qtype === 'choice' ? (
        <div className="choices" role="group" aria-label="Answers">
          {view.options.map((label, i) => {
            const count = results?.counts[i] ?? 0;
            const pct = results && results.total ? Math.round((count / results.total) * 100) : 0;
            const isCorrect = view.correct === i;
            return (
              <button
                key={i}
                type="button"
                className={`choice${isCorrect ? ' is-correct' : ''}${results ? ' has-results' : ''}`}
                aria-pressed={chosen === i}
                disabled={!interactive}
                onClick={() => submit(i)}
              >
                {results && <span className="choice-fill" style={{ width: `${pct}%` }} aria-hidden="true" />}
                <span className="choice-letter">{LETTERS[i]}</span>
                <span className="choice-label">
                  {label || `Option ${LETTERS[i]}`}
                  {isCorrect && <span className="choice-tag correct">Correct</span>}
                  {results && (mode === 'participant' || mode === 'history') && view.myAnswer === i && (
                    <span className="choice-tag mine">Your answer</span>
                  )}
                </span>
                {results && (
                  <span className="choice-side">
                    {pct}% <span className="sr-only">({count} answers)</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : mode === 'present' ? null : (
        <form
          className="open-answer"
          onSubmit={(e) => {
            e.preventDefault();
            const v = draft.trim();
            if (v) submit(v);
          }}
        >
          <label className="sr-only" htmlFor="open-answer">
            Your answer
          </label>
          <textarea
            id="open-answer"
            className="textarea"
            rows={3}
            maxLength={300}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            enterKeyHint="send"
            onKeyDown={(e) => {
              // Enter sends (the phone keyboard shows "Send"); Shift+Enter adds a line.
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            disabled={!interactive}
            placeholder={mode === 'preview' ? 'People type their answer here' : 'Your answer'}
          />
          <div className="open-answer-foot">
            <button className="btn btn-primary" type="submit" disabled={!interactive || !draft.trim()}>
              {view.myAnswer !== null ? 'Update answer' : 'Send answer'}
            </button>
            {mode === 'participant' && view.myAnswer !== null && draft.trim() === view.myAnswer && (
              <span className="status-line ok">Sent</span>
            )}
          </div>
        </form>
      )}

      <p className="hint">{hint}</p>

      {results && view.qtype === 'open' && (
        <div className="results">
          <h3 className="section-title">
            Everyone's answers <span>{results.total}</span>
          </h3>
          {results.texts.length ? (
            <ul className="wall">
              {results.texts.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">No answers yet.</p>
          )}
        </div>
      )}
      {results && view.qtype === 'choice' && (
        <p className="status-line">
          {results.total} {results.total === 1 ? 'answer' : 'answers'} so far
        </p>
      )}
    </div>
  );
}
