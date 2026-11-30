// The right side of the console: what is happening in the room right now.
// On top, what everyone sees and how it is going; below, people, a live
// activity feed and learners' questions.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Item } from '../lib/protocol';
import { Icon } from '../ui';
import { itemLabel, signalCounts, type ActivityEvent, type HostRoom, type HostState } from './HostRoom';
import { AsksPanel } from './SidePanel';

export type LiveTab = 'people' | 'activity' | 'questions';

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const kindName: Record<Item['kind'], string> = { image: 'Picture', text: 'Text', question: 'Question', board: 'Board' };

function sheetName(state: HostState, itemId: string | undefined): string {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return 'a deleted sheet';
  return `“${itemLabel(item) || kindName[item.kind]}”`;
}

export function LivePanel({
  room,
  state,
  tab,
  onTab,
  onShowSheet,
  onInvite,
  onDownload,
  canDownload,
}: {
  room: HostRoom;
  state: HostState;
  tab: LiveTab;
  onTab: (t: LiveTab) => void;
  onShowSheet: (itemId: string) => void;
  onInvite: () => void;
  onDownload: () => void;
  canDownload: boolean;
}) {
  const online = state.participants.filter((p) => p.online).length;
  const openAsks = state.asks.filter((a) => !a.done).length;

  // Count activity you have not looked at yet (your own "shown" lines do not count).
  const lastId = state.activity.at(-1)?.id ?? 0;
  const [seenId, setSeenId] = useState(lastId);
  useEffect(() => {
    if (tab === 'activity') setSeenId(lastId);
  }, [tab, lastId]);
  const unseen = state.activity.filter((e) => e.id > seenId && e.kind !== 'shown').length;

  const tabs: { id: LiveTab; label: string; badge: string | null; alert?: boolean }[] = [
    { id: 'people', label: 'People', badge: String(online) },
    { id: 'activity', label: 'Activity', badge: unseen ? String(unseen) : null, alert: unseen > 0 },
    { id: 'questions', label: 'Questions', badge: openAsks ? String(openAsks) : null, alert: openAsks > 0 },
  ];

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = tabs.findIndex((t) => t.id === tab);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length].id;
    onTab(next);
    document.getElementById(`live-tab-${next}`)?.focus();
  };

  return (
    <div className="live-panel">
      <NowCard state={state} />

      <div className="live-tabs" role="tablist" aria-label="The room" onKeyDown={onTabKey}>
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`live-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`live-tabpanel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className="live-tab"
            onClick={() => onTab(t.id)}
          >
            {t.label}
            {t.badge && <span className={`tab-badge${t.alert ? ' is-alert' : ''}`}>{t.badge}</span>}
          </button>
        ))}
      </div>

      <div className="live-tabpanel" role="tabpanel" id={`live-tabpanel-${tab}`} aria-labelledby={`live-tab-${tab}`}>
        {tab === 'people' && <PeopleTab room={room} state={state} onInvite={onInvite} />}
        {tab === 'activity' && <ActivityTab state={state} onQuestions={() => onTab('questions')} />}
        {tab === 'questions' && <AsksPanel room={room} state={state} onShown={onShowSheet} titled={false} />}
      </div>

      <div className="live-footer">
        <button className="btn btn-quiet btn-sm" disabled={!canDownload} onClick={onDownload}>
          <Icon name="download" size={16} />
          Download results
        </button>
        <span className="muted">Every answer and mark, as a spreadsheet.</span>
      </div>
    </div>
  );
}

/** What everyone sees right now, and how it is going. */
function NowCard({ state }: { state: HostState }) {
  const live = state.items.find((i) => i.id === state.liveId) ?? null;
  const here = state.participants.filter((p) => p.online);

  if (!live) {
    return (
      <section className="now-card is-empty" aria-label="On everyone's screen">
        <p className="now-title">Nothing on screen</p>
        <p className="muted">People see a waiting message until you show a sheet.</p>
      </section>
    );
  }

  const marks = signalCounts(state.signals, live.id);
  const answers = live.kind === 'question' ? (state.answers[live.id] ?? {}) : null;
  const answered = answers ? Object.keys(answers).length : 0;
  const waiting = answers ? here.filter((p) => answers[p.clientId] === undefined) : [];
  const pct = here.length ? Math.min(100, Math.round((answered / here.length) * 100)) : 0;

  return (
    <section className="now-card" aria-label="On everyone's screen">
      <p className="now-title">
        <span className="pill pill-live">Live</span>
        <span className="now-name">{itemLabel(live) || kindName[live.kind]}</span>
      </p>

      {live.kind === 'question' && (
        <div className="now-answers">
          <p className="now-count">
            <strong>{answered}</strong> of {here.length} answered
            {live.locked && <span className="pill pill-off">Answers closed</span>}
          </p>
          <div className="result-track" aria-hidden="true">
            <div className="result-fill" style={{ width: `${pct}%` }} />
          </div>
          {here.length > 0 &&
            (waiting.length === 0 ? (
              <p className="now-waiting is-done">Everyone here has answered.</p>
            ) : (
              <p className="now-waiting">
                Waiting for {waiting.slice(0, 4).map((p) => p.name).join(', ')}
                {waiting.length > 4 && ` and ${waiting.length - 4} more`}
              </p>
            ))}
        </div>
      )}

      <div className="now-marks" aria-live="polite">
        {marks.lost > 0 && <span className="pill pill-lost">{marks.lost} lost</span>}
        {marks.ok > 0 && <span className="pill pill-ok">{marks.ok} got it</span>}
        {marks.lost === 0 && marks.ok === 0 && <span className="muted">No "I'm lost" or "Got it" marks yet</span>}
      </div>
    </section>
  );
}

function PeopleTab({ room, state, onInvite }: { room: HostRoom; state: HostState; onInvite: () => void }) {
  const live = state.items.find((i) => i.id === state.liveId);
  const answers = live?.kind === 'question' ? (state.answers[live.id] ?? {}) : null;
  const people = [...state.participants].sort(
    (a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name),
  );
  const offline = people.filter((p) => !p.online).length;

  if (!people.length) {
    return (
      <div className="live-empty">
        <p>Nobody has joined yet.</p>
        <button className="btn btn-sm btn-primary" onClick={onInvite}>
          <Icon name="qr" size={16} />
          Invite people
        </button>
      </div>
    );
  }

  return (
    <>
      <ul className="person-list">
        {people.map((p) => {
          const answer = answers?.[p.clientId];
          let status: { text: string; tone: string };
          if (!p.online) status = { text: 'Left', tone: 'off' };
          else if (!answers) status = { text: 'Here', tone: 'here' };
          else if (answer === undefined) status = { text: 'Not answered', tone: 'wait' };
          else status = { text: typeof answer === 'number' ? `Answered ${'ABCDEFGHIJ'[answer]}` : 'Answered', tone: 'done' };
          return (
            <li key={p.clientId} className={p.online ? undefined : 'is-offline'}>
              <span className="dot" aria-hidden="true" />
              <span className="person-name">{p.name}</span>
              <span className={`person-status is-${status.tone}`}>{status.text}</span>
            </li>
          );
        })}
      </ul>
      {offline > 0 && (
        <div>
          <button className="btn btn-quiet btn-sm" onClick={() => room.forgetOffline()}>
            Remove {offline} who left
          </button>
        </div>
      )}
    </>
  );
}

function activityText(state: HostState, e: ActivityEvent): string {
  const who = e.name ?? 'Someone';
  switch (e.kind) {
    case 'join':
      return `${who} joined`;
    case 'back':
      return `${who} came back`;
    case 'leave':
      return `${who} left`;
    case 'answer':
      return e.detail && e.detail.length <= 2 ? `${who} answered ${e.detail}` : `${who} answered: “${e.detail ?? ''}”`;
    case 'change':
      return e.detail && e.detail.length <= 2 ? `${who} changed to ${e.detail}` : `${who} changed their answer: “${e.detail ?? ''}”`;
    case 'lost':
      return `Someone is lost on ${sheetName(state, e.itemId)}`;
    case 'ok':
      return `Someone got ${sheetName(state, e.itemId)}`;
    case 'ask':
      return e.name ? `${e.name} asked: “${e.detail ?? ''}”` : `Anonymous question: “${e.detail ?? ''}”`;
    case 'shown':
      return `You showed ${sheetName(state, e.itemId)}`;
  }
}

/** Everything people do, newest first, as it happens. */
function ActivityTab({ state, onQuestions }: { state: HostState; onQuestions: () => void }) {
  // Lines that arrive while the tab is open get a brief highlight; the ones already there do not.
  const firstSeen = useRef(state.activity.at(-1)?.id ?? 0);
  const events = [...state.activity].reverse();

  if (!events.length) {
    return (
      <div className="live-empty">
        <p>What people do shows up here as it happens: joining, answering, "I'm lost" marks and questions.</p>
      </div>
    );
  }

  return (
    <ol className="activity" aria-label="Activity, newest first">
      {events.map((e) => (
        <li key={e.id} className={`act act-${e.kind}${e.id > firstSeen.current ? ' is-new' : ''}`}>
          <time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
          {e.kind === 'ask' ? (
            <button type="button" className="act-text act-link" onClick={onQuestions}>
              {activityText(state, e)}
            </button>
          ) : (
            <span className="act-text">{activityText(state, e)}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
