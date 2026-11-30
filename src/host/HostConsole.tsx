import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APP_NAME } from '../lib/config';
import { imageFilesFrom, prepareImageFile } from '../lib/image';
import { randomId } from '../lib/ids';
import type { Item } from '../lib/protocol';
import { readJson, writeJson } from '../lib/storage';
import { useStore } from '../lib/store';
import { useWakeLock } from '../lib/wakeLock';
import { Icon, Modal, useToast, Wordmark } from '../ui';
import { HostRoom, signalCounts, type RoomConfig } from './HostRoom';
import { Library } from './Library';
import { downloadResults, hasResults } from './results';
import { ScreenBar, useScreenShare } from './ScreenBar';
import { SheetEditor } from './SheetEditor';
import { formatCode } from '../lib/ids';
import { LivePanel, type LiveTab } from './LivePanel';
import { InviteDialog } from './SidePanel';
import { usePresentFeed } from './usePresentFeed';

const AUTO_SHOW_KEY = 'livelearn.autoShow';

export function HostConsole({
  config,
  onEnded,
  startingNew = false,
  onKeepRoom,
}: {
  config: RoomConfig;
  onEnded: () => void;
  /** Opened from "Start a new room": ask to end this room first. */
  startingNew?: boolean;
  onKeepRoom?: () => void;
}) {
  const room = useMemo(() => new HostRoom(config), [config]);
  const state = useStore(room);
  const [toast, notify] = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [autoShow, setAutoShowState] = useState(() => readJson<boolean>(AUTO_SHOW_KEY) ?? true);
  const [dragging, setDragging] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [liveTab, setLiveTab] = useState<LiveTab>('people');
  const openLiveTab = (tab: LiveTab) => {
    setLiveTab(tab);
    // On narrow screens the panel sits below the editor: bring it into view.
    document.getElementById('live-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const [confirmEnd, setConfirmEnd] = useState(startingNew);
  const keepRoom = () => {
    setConfirmEnd(false);
    onKeepRoom?.();
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const share = useScreenShare(room, notify);

  const setAutoShow = (on: boolean) => {
    setAutoShowState(on);
    writeJson(AUTO_SHOW_KEY, on);
  };

  useEffect(() => {
    void room.start();
    return () => room.destroy();
  }, [room]);

  // "Lost" marks on the live sheet and new questions also show in the tab title,
  // so you can see them while presenting from another window.
  const liveLost = state.liveId ? signalCounts(state.signals, state.liveId).lost : 0;
  const newAsks = state.asks.filter((a) => !a.done).length;
  useEffect(() => {
    const notes = [newAsks && `${newAsks} ${newAsks === 1 ? 'question' : 'questions'}`, liveLost && `${liveLost} lost`]
      .filter(Boolean)
      .join(', ');
    document.title = `${notes ? `(${notes}) ` : ''}${config.name} (host) | ${APP_NAME}`;
  }, [config.name, liveLost, newAsks]);

  useEffect(() => {
    if (state.status === 'ended') onEnded();
  }, [state.status, onEnded]);

  // This tab is the room's server: if the laptop sleeps, everyone drops out.
  useWakeLock(state.status !== 'ended');

  // Keep any projector window in step with the room.
  usePresentFeed(room, state);
  const openPresenter = () => {
    const win = window.open('/present', 'livelearn-present', 'popup,width=1280,height=760');
    if (win) win.focus();
    else notify('The browser blocked the projector window. Allow pop-ups for this site, then try again.');
  };

  // Pick something sensible to edit once saved sheets load.
  const selected = state.items.find((i) => i.id === selectedId) ?? null;
  useEffect(() => {
    if (!selected && state.items.length) {
      setSelectedId(state.liveId ?? state.items[state.items.length - 1].id);
    }
  }, [selected, state.items, state.liveId]);

  // Warn before closing the tab while people are watching.
  const online = state.participants.filter((p) => p.online).length;
  useEffect(() => {
    if (!online) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [online]);

  const addFiles = useCallback(
    async (files: File[]) => {
      let lastId: string | null = null;
      for (const [i, file] of files.entries()) {
        try {
          const image = await prepareImageFile(file);
          lastId = room.addImage(image, 'file', autoShow && i === files.length - 1).id;
        } catch (err) {
          notify((err as Error).message || 'That picture could not be added.');
        }
      }
      if (lastId) {
        setSelectedId(lastId);
        notify(autoShow ? 'Showing to everyone' : 'Added to your sheets');
      }
    },
    [room, autoShow, notify],
  );

  // Paste a screenshot anywhere (Win+Shift+S, then Ctrl+V).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = imageFilesFrom(e.clipboardData?.items);
      if (!files.length) return;
      e.preventDefault();
      void addFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addFiles]);

  // Drop pictures anywhere on the page.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth += 1;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void addFiles(imageFilesFrom(e.dataTransfer?.files));
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles]);

  // Delete right away, with Undo instead of an "are you sure?" dialog.
  const deleteSheet = useCallback(
    (id: string) => {
      const items = room.getState().items;
      const index = items.findIndex((i) => i.id === id);
      const removed = room.removeItem(id);
      if (!removed) return;
      if (id === selectedId) setSelectedId((items[index + 1] ?? items[index - 1])?.id ?? null);
      notify(removed.wasLive ? 'Deleted. The screen is now clear for everyone.' : 'Sheet deleted', {
        label: 'Undo',
        run: () => {
          room.restoreItem(removed);
          setSelectedId(removed.item.id);
        },
      });
    },
    [room, selectedId, notify],
  );

  const saveResults = () => {
    try {
      downloadResults(room.getState());
      notify('Results downloaded');
    } catch (err) {
      console.warn('[host] results export failed', err);
      notify('Could not make the results file. Try again.');
    }
  };

  const addQuestion = () => {
    const item: Item = {
      id: randomId(),
      kind: 'question',
      createdAt: Date.now(),
      prompt: '',
      qtype: 'choice',
      options: ['', ''],
      correct: null,
      showResults: false,
      locked: false,
    };
    room.addItem(item, false);
    setSelectedId(item.id);
  };

  /** A ready-to-show question for trying the room out on your own phone. */
  const addSampleQuestion = () => {
    const item: Item = {
      id: randomId(),
      kind: 'question',
      createdAt: Date.now(),
      prompt: 'How sure do you feel about today’s topic?',
      qtype: 'choice',
      options: ['Very sure', 'Mostly', 'Not yet'],
      correct: null,
      showResults: true,
      locked: false,
    };
    room.addItem(item, false);
    setSelectedId(item.id);
  };

  const addText = () => {
    const item: Item = { id: randomId(), kind: 'text', createdAt: Date.now(), text: '' };
    room.addItem(item, false);
    setSelectedId(item.id);
  };

  const statusPill =
    state.status === 'online' ? (
      <span className="pill pill-ok">Room open</span>
    ) : state.status === 'error' ? (
      <span className="pill pill-warn">Not connected</span>
    ) : (
      <span className="pill pill-warn">{state.status === 'starting' ? 'Opening' : 'Reconnecting'}</span>
    );

  return (
    <div className="console">
      <header className="console-bar">
        <Wordmark />
        <div className="console-room">
          <h1>{config.name}</h1>
          {statusPill}
        </div>
        <span className="spacer" />
        {newAsks > 0 && (
          <button type="button" className="pill pill-ask pill-button" onClick={() => openLiveTab('questions')}>
            {newAsks} new {newAsks === 1 ? 'question' : 'questions'}
          </button>
        )}
        {liveLost > 0 && (
          <span className="pill pill-lost" title={`${liveLost} anonymous "I'm lost" marks on the sheet everyone sees now`}>
            {liveLost} lost
          </span>
        )}
        <button
          className="btn btn-sm invite-chip"
          onClick={() => setShowInvite(true)}
          title="Invite people: link, password and QR code"
          aria-label={`Invite people to room ${config.code.split('').join(' ')}`}
        >
          <Icon name="qr" size={16} />
          <span className="code">{formatCode(config.code)}</span>
        </button>
        <button
          className="btn btn-sm present-open"
          onClick={openPresenter}
          title="Opens a window for the projector or TV. It shows the join QR code until you show a sheet, then the live sheet, big. Your console stays private."
        >
          <Icon name="present" size={16} />
          Projector view
        </button>
        <button className="btn btn-quiet btn-sm btn-danger" onClick={() => setConfirmEnd(true)}>
          End room
        </button>
      </header>
      {state.error && (
        <p className="error-text" role="alert" style={{ padding: '8px 16px', background: 'var(--amber-wash)' }}>
          {state.error}
        </p>
      )}

      <div className="console-body">
        <aside className="console-col console-left" aria-label="Sheets">
          <div className="add-row">
            <button className="btn" onClick={() => fileInput.current?.click()}>
              <Icon name="image" />
              Picture
            </button>
            <button
              className="btn"
              onClick={() => (share.active ? void share.snap().then((id) => id && setSelectedId(id)) : void share.start())}
              disabled={!share.supported}
              title={share.supported ? undefined : 'This browser cannot share its screen'}
            >
              <Icon name="screen" />
              {share.active ? 'Snap screen' : 'Screen'}
            </button>
            <button className="btn" onClick={addQuestion}>
              <Icon name="question" />
              Question
            </button>
            <button className="btn" onClick={addText}>
              <Icon name="text" />
              Text
            </button>
            <button className="btn" onClick={() => setSelectedId(room.addBoard().id)}>
              <Icon name="board" />
              Board
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                void addFiles(imageFilesFrom(e.target.files));
                e.target.value = '';
              }}
            />
          </div>
          <div className="autoshow">
            <label className="check">
              <input type="checkbox" checked={autoShow} onChange={(e) => setAutoShow(e.target.checked)} />
              Show new pictures right away
            </label>
          </div>
          <Library state={state} selectedId={selected?.id ?? null} onSelect={setSelectedId} onDelete={deleteSheet} />
          <p className="drop-hint">
            Drop pictures anywhere, or paste a screenshot with <kbd>Ctrl</kbd> + <kbd>V</kbd>.
          </p>
        </aside>

        <main className="console-col console-center">
          <ScreenBar share={share} onSnap={setSelectedId} />
          {selected ? (
            <SheetEditor room={room} state={state} item={selected} onSelect={setSelectedId} onDelete={deleteSheet} />
          ) : (
            <EmptyConsole
              loaded={state.loaded}
              onPicture={() => fileInput.current?.click()}
              onScreen={() => void share.start()}
              onQuestion={addQuestion}
              onShowQr={() => setShowInvite(true)}
              onSample={addSampleQuestion}
              screenSupported={share.supported}
            />
          )}
        </main>

        <aside className="console-col console-right" aria-label="The room, live" id="live-panel">
          <LivePanel
            room={room}
            state={state}
            tab={liveTab}
            onTab={setLiveTab}
            onShowSheet={setSelectedId}
            onInvite={() => setShowInvite(true)}
            onDownload={saveResults}
            canDownload={hasResults(state)}
          />
        </aside>
      </div>

      {dragging && (
        <div className="drop-overlay">
          <p>{autoShow ? 'Drop to show it to everyone' : 'Drop to add it to your sheets'}</p>
        </div>
      )}
      {showInvite && <InviteDialog state={state} notify={notify} onClose={() => setShowInvite(false)} />}
      {confirmEnd && (
        <Modal onClose={keepRoom} labelledBy="end-title">
          <h2 id="end-title">{startingNew ? 'Start a new room?' : 'End this room?'}</h2>
          <p>
            {startingNew && `A new room gets a new code and password, so “${config.name}” ends first. `}
            Everyone in it is disconnected, its link stops working, and its sheets and answers are removed from this
            computer.
            {hasResults(state) && ' Download the results first if you want to keep the answers.'}
          </p>
          <div className="modal-actions">
            {hasResults(state) && (
              <button className="btn modal-action-start" onClick={saveResults}>
                <Icon name="download" size={16} />
                Download results
              </button>
            )}
            <button className="btn" onClick={keepRoom}>
              {startingNew ? 'Keep this room' : 'Keep it open'}
            </button>
            <button className="btn btn-live" onClick={() => void room.end()}>
              {startingNew ? 'End it and start new' : 'End room'}
            </button>
          </div>
        </Modal>
      )}
      {toast}
    </div>
  );
}

function EmptyConsole({
  loaded,
  onPicture,
  onScreen,
  onQuestion,
  onShowQr,
  onSample,
  screenSupported,
}: {
  loaded: boolean;
  onPicture: () => void;
  onScreen: () => void;
  onQuestion: () => void;
  onShowQr: () => void;
  onSample: () => void;
  screenSupported: boolean;
}) {
  if (!loaded) return null;
  return (
    <>
      <section className="first-run" aria-labelledby="first-run-title">
        <h2 id="first-run-title">Try it yourself first</h2>
        <ol>
          <li>
            <strong>Join from your phone.</strong> Scan the QR code to see exactly what learners see.
          </li>
          <li>
            <strong>Show something.</strong> Add the sample question below and press "Show to everyone".
          </li>
          <li>
            <strong>Answer it on your phone.</strong> The answer appears here straight away.
          </li>
        </ol>
        <div className="invite-actions">
          <button className="btn btn-sm" onClick={onShowQr}>
            <Icon name="qr" size={16} />
            Show QR code
          </button>
          <button className="btn btn-sm" onClick={onSample}>
            <Icon name="question" size={16} />
            Add a sample question
          </button>
        </div>
      </section>
      <EmptyGlass onPicture={onPicture} onScreen={onScreen} onQuestion={onQuestion} screenSupported={screenSupported} />
    </>
  );
}

function EmptyGlass({
  onPicture,
  onScreen,
  onQuestion,
  screenSupported,
}: {
  onPicture: () => void;
  onScreen: () => void;
  onQuestion: () => void;
  screenSupported: boolean;
}) {
  return (
    <div className="glass">
      <div className="stage-empty" style={{ maxWidth: '36em' }}>
        <div className="stage-empty-lamp" aria-hidden="true" />
        <h2>Put something on the glass</h2>
        <p>
          Drop a picture, paste a screenshot, or share your screen. It reaches everyone in the room the moment you
          show it.
        </p>
        <div className="invite-actions" style={{ justifyContent: 'center', marginTop: 10 }}>
          <button className="btn btn-primary" onClick={onPicture}>
            <Icon name="upload" size={16} />
            Choose a picture
          </button>
          <button className="btn" onClick={onScreen} disabled={!screenSupported}>
            <Icon name="screen" size={16} />
            Share my screen
          </button>
          <button className="btn" onClick={onQuestion}>
            <Icon name="question" size={16} />
            Ask a question
          </button>
        </div>
      </div>
    </div>
  );
}
