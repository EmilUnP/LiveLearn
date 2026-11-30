// "Download results": everything people answered, as a spreadsheet the host keeps.
// Ending a room deletes it from the computer, so this is the way to hold on to it.

import { downloadBlob } from '../lib/download';
import type { AnswerValue, QuestionItem } from '../lib/protocol';
import { itemLabel, signalCounts, type HostState } from './HostRoom';

const LETTERS = 'ABCDEFGH';

/** Excel splits columns on the list separator of the computer's region: ";" where decimals use a comma. */
function listSeparator(): string {
  try {
    return new Intl.NumberFormat().format(1.5).includes(',') ? ';' : ',';
  } catch {
    return ',';
  }
}

/** One spreadsheet cell. Text people typed can't start a formula, and separators are quoted. */
function cell(value: string | number, sep: string): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function answerText(q: QuestionItem, value: AnswerValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'number') return `${LETTERS[value] ?? '?'}. ${q.options[value] ?? ''}`.trim();
  return value;
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** True once a sheet that still exists has been shown, or anything has been answered. */
export function hasResults(state: HostState): boolean {
  const ids = new Set(state.items.map((i) => i.id));
  return (
    state.shownLog.some((e) => ids.has(e.itemId)) ||
    Object.values(state.answers).some((a) => Object.keys(a).length > 0) ||
    state.asks.length > 0
  );
}

export function resultsCsv(state: HostState): string {
  const sep = listSeparator();
  const rows: (string | number)[][] = [];
  const firstShown = new Map<string, number>();
  for (const e of state.shownLog) if (!firstShown.has(e.itemId)) firstShown.set(e.itemId, e.at);

  // Questions that were shown or answered, in the host's sheet order.
  const questions = state.items.filter(
    (i): i is QuestionItem =>
      i.kind === 'question' && (firstShown.has(i.id) || Object.keys(state.answers[i.id] ?? {}).length > 0),
  );
  const graded = questions.filter((q) => q.qtype === 'choice' && q.correct !== null);
  const people = [...state.participants].sort((a, b) => a.name.localeCompare(b.name));

  rows.push([`${state.config.name}, ${new Date().toLocaleDateString()}`]);
  rows.push([]);
  rows.push([
    'Name',
    ...questions.map((q, i) => `Q${i + 1}: ${q.prompt.trim() || 'Question'}`),
    ...(graded.length ? [`Correct (of ${graded.length})`] : []),
  ]);
  for (const p of people) {
    const correct = graded.filter((q) => state.answers[q.id]?.[p.clientId] === q.correct).length;
    rows.push([
      p.name,
      ...questions.map((q) => answerText(q, state.answers[q.id]?.[p.clientId])),
      ...(graded.length ? [correct] : []),
    ]);
  }
  if (questions.some((q) => q.correct !== null)) {
    rows.push([
      'Correct answer',
      ...questions.map((q) => (q.correct === null ? '' : answerText(q, q.correct))),
      ...(graded.length ? [''] : []),
    ]);
  }

  // Every sheet that went live: when, how many answered, and the anonymous marks.
  rows.push([]);
  rows.push(['Sheet', 'First shown', 'Answers', "I'm lost", 'Got it']);
  const shownItems = state.items
    .filter((i) => firstShown.has(i.id))
    .sort((a, b) => (firstShown.get(a.id) ?? 0) - (firstShown.get(b.id) ?? 0));
  for (const item of shownItems) {
    const { lost, ok } = signalCounts(state.signals, item.id);
    const answered = item.kind === 'question' ? Object.keys(state.answers[item.id] ?? {}).length : '';
    rows.push([itemLabel(item) || 'Untitled', clock(firstShown.get(item.id) ?? 0), answered, lost, ok]);
  }

  // Questions learners sent during the lesson.
  if (state.asks.length) {
    rows.push([]);
    rows.push(['Questions from the room', 'From', 'Time']);
    for (const ask of state.asks) rows.push([ask.text, ask.name ?? 'Anonymous', clock(ask.at)]);
  }

  return rows.map((r) => r.map((v) => cell(v, sep)).join(sep)).join('\r\n');
}

export function downloadResults(state: HostState): void {
  const slug = state.config.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'room';
  const date = new Date().toISOString().slice(0, 10);
  // The byte-order mark makes Excel read the file as UTF-8, so any language shows correctly.
  const blob = new Blob(['﻿', resultsCsv(state)], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, `results-${slug}-${date}.csv`);
}
