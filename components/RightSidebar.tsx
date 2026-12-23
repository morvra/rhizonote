import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Note } from '../types';
import { db } from '../db';
import { getLinkIndex } from '../utils/linkIndex';
import { OutlineView } from './Editor';
import { computeRelated } from '../utils/related';
import { ChevronLeft, ChevronRight, Settings2 } from 'lucide-react';

export type SidebarPart = 'calendar' | 'todo' | 'outline' | 'related' | 'quickmemo' | 'none';
export interface RightSidebarSettings {
  open: boolean; width: number; top: SidebarPart; bottom: SidebarPart;
  relatedInSidebar: boolean; splitRatio: number;
}
export const defaultRightSidebar: RightSidebarSettings = {
  open: false, width: 300, top: 'calendar', bottom: 'outline',
  relatedInSidebar: false, splitRatio: 0.5,
};

interface Props {
  settings: RightSidebarSettings;
  onSettings: (s: RightSidebarSettings) => void;
  notes: Note[];
  activeNote: Note | null;
  dailyTitles: Set<string>;
  onOpenDaily: (date: Date) => void;
  onOpenNote: (id: string, line?: number) => void;
  onLinkTitle: (title: string) => void;
  onJumpLine: (line: number) => void;
  onMoveOutline: (content: string) => void;
  onQuickMemo: (text: string) => void;
  dragOffset?: number | null;
}

const partLabels: Record<SidebarPart, string> = {
  calendar: 'カレンダー', todo: 'Todo', outline: 'アウトライン', related: '関連リンク', quickmemo: 'クイックメモ', none: 'なし',
};

export default function RightSidebar(props: Props) {
  const { settings, onSettings } = props;
  const [showSettings, setShowSettings] = useState(false);
  const dragRef = useRef<{ kind: 'width' | 'split'; start: number; value: number } | null>(null);

  useEffect(() => {
    const move = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.kind === 'width') {
        onSettings({ ...settings, width: Math.max(220, Math.min(520, drag.value - (e.clientX - drag.start))) });
      }
    };
    const up = () => { dragRef.current = null; };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [settings, onSettings]);

  const renderPart = (part: SidebarPart) => {
    switch (part) {
      case 'calendar': return <CalendarPart {...props} />;
      case 'todo': return <TodoPart {...props} />;
      case 'outline': return <OutlinePart {...props} />;
      case 'related': return <RelatedPart {...props} />;
      case 'quickmemo': return <QuickMemoPart {...props} />;
      default: return null;
    }
  };

  return (
    <div className="flex flex-col shrink-0 border-l border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-950 relative max-md:fixed max-md:right-0 max-md:top-0 max-md:bottom-0 max-md:z-[80] max-md:shadow-2xl"
      style={{ width: `min(${settings.width}px, 85vw)`, ...(props.dragOffset !== null && props.dragOffset !== undefined ? { transform: `translateX(${props.dragOffset}px)`, transition: 'none' } : {}) }}>
      <div className="absolute left-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-emerald-500/50 z-10"
        onMouseDown={(e) => { dragRef.current = { kind: 'width', start: e.clientX, value: settings.width }; }} />
      <div className="flex items-center justify-between px-3 h-[45px] shrink-0 border-b border-gray-200 dark:border-slate-800">
        <span />
        <button className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" onClick={() => setShowSettings(!showSettings)} title="表示設定">
          <Settings2 size={16} />
        </button>
      </div>
      {showSettings && (
        <div className="px-3 py-2 border-b border-gray-200 dark:border-slate-800 space-y-2 text-sm">
          {(['top', 'bottom'] as const).map(slot => (
            <label key={slot} className="flex items-center justify-between gap-2">
              <span className="text-slate-500">{slot === 'top' ? '上段' : '下段'}</span>
              <select className="bg-transparent border border-gray-300 dark:border-slate-700 rounded px-1 py-0.5"
                value={settings[slot]}
                onChange={(e) => onSettings({ ...settings, [slot]: e.target.value as SidebarPart })}>
                {(Object.keys(partLabels) as SidebarPart[]).map(p => <option key={p} value={p}>{partLabels[p]}</option>)}
              </select>
            </label>
          ))}
          <label className="flex items-center justify-between gap-2">
            <span className="text-slate-500">関連リンクをサイドへ移動</span>
            <input type="checkbox" checked={settings.relatedInSidebar}
              onChange={(e) => onSettings({ ...settings, relatedInSidebar: e.target.checked })} />
          </label>
        </div>
      )}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="overflow-y-auto min-h-0 h-full" style={{ flex: settings.bottom === 'none' ? 1 : settings.splitRatio }}>
          {renderPart(settings.top)}
        </div>
        {settings.bottom !== 'none' && (
          <>
            <div className="h-2 cursor-row-resize touch-none hover:bg-emerald-500/50 shrink-0 border-t border-gray-200 dark:border-slate-800"
              onTouchStart={(e) => {
                const container = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                const move = (ev: TouchEvent) => {
                  const ratio = Math.max(0.15, Math.min(0.85, (ev.touches[0].clientY - container.top) / container.height));
                  onSettings({ ...settings, splitRatio: ratio });
                };
                const up = () => { window.removeEventListener('touchmove', move); window.removeEventListener('touchend', up); };
                window.addEventListener('touchmove', move);
                window.addEventListener('touchend', up);
              }}
              onMouseDown={(e) => {
                const container = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                const move = (ev: MouseEvent) => {
                  const ratio = Math.max(0.15, Math.min(0.85, (ev.clientY - container.top) / container.height));
                  onSettings({ ...settings, splitRatio: ratio });
                };
                const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
                window.addEventListener('mousemove', move);
                window.addEventListener('mouseup', up);
              }} />
            <div className="overflow-y-auto min-h-0" style={{ flex: 1 - settings.splitRatio }}>
              {renderPart(settings.bottom)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PartTitle({ children }: { children: React.ReactNode }) {
  return <div className="px-3 pt-1 pb-1 text-xs font-bold text-slate-500 dark:text-slate-400">{children}</div>;
}

function CalendarPart({ dailyTitles, onOpenDaily, activeNote }: Props) {
  const now = new Date();
  const [cursor, setCursor] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const year = cursor.getFullYear(), month = cursor.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const fmt = (d: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center justify-between px-3 pt-2 shrink-0">
        <button className="p-1 text-slate-400" onClick={() => setCursor(new Date(year, month - 1, 1))}><ChevronLeft size={16} /></button>
        <span className="text-sm font-bold">{year}年{month + 1}月</span>
        <button className="p-1 text-slate-400" onClick={() => setCursor(new Date(year, month + 1, 1))}><ChevronRight size={16} /></button>
      </div>
      <div className="grid grid-cols-7 px-2 pb-2 text-center" style={{ fontSize: 'clamp(11px, 4cqw, 14px)', gridTemplateRows: `auto repeat(${Math.ceil((firstDay + days) / 7)}, minmax(22px, 30px))` }}>
        {['日', '月', '火', '水', '木', '金', '土'].map(d => <div key={d} className="py-1 text-xs text-slate-400">{d}</div>)}
        {Array.from({ length: firstDay }).map((_, i) => <div key={`e${i}`} />)}
        {Array.from({ length: days }).map((_, i) => {
          const d = i + 1;
          const title = fmt(d);
          const has = dailyTitles.has(title);
          const isToday = title === fmt(now.getDate()) && month === now.getMonth() && year === now.getFullYear();
          return (
            <button key={d} onClick={() => onOpenDaily(new Date(year, month, d))}
              className={`flex items-center justify-center rounded relative min-h-0 ${activeNote?.title === title ? 'bg-emerald-100 dark:bg-emerald-900/40 font-bold' : 'hover:bg-gray-100 dark:hover:bg-slate-800'} ${isToday ? 'text-emerald-600 dark:text-emerald-400 font-bold' : ''}`}>
              {d}
              {has && <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-500" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TodoPart({ notes, onOpenNote }: Props) {
  const [tasks, setTasks] = useState<any[]>([]);
  useEffect(() => {
    let cancelled = false;
    db.tasks.toArray().then(all => { if (!cancelled) setTasks(all.filter(t => !t.isChecked)); });
    return () => { cancelled = true; };
  }, [notes]);
  const noteById = useMemo(() => new Map(notes.map(n => [n.id, n])), [notes]);
  return (
    <div>
      <PartTitle>Todo ({tasks.length})</PartTitle>
      <div className="px-3 pb-3 space-y-1">
        {tasks.length === 0 && <div className="text-sm text-slate-400">未完了タスクなし</div>}
        {tasks.map(t => (
          <button key={`${t.noteId}-${t.lineIndex}`} className="block w-full text-left text-sm py-1 px-2 rounded hover:bg-gray-100 dark:hover:bg-slate-800"
            onClick={() => onOpenNote(t.noteId, t.lineIndex)}>
            <span className="text-slate-700 dark:text-slate-200">{t.content}</span>
            <span className="block text-xs text-slate-400 truncate">{noteById.get(t.noteId)?.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function OutlinePart({ notes, activeNote, onJumpLine, onMoveOutline }: Props) {
  const [collapsed, setCollapsed] = useState<Set<number> | null>(null);
  const dragRef = useRef<{ line: number; startX: number } | null>(null);
  useEffect(() => { setCollapsed(null); }, [activeNote?.id]);
  if (!activeNote) return <div><PartTitle>アウトライン</PartTitle><div className="px-3 text-sm text-slate-400">ノート未選択</div></div>;
  return (
    <div className="flex flex-col h-full">
      <PartTitle>アウトライン</PartTitle>
      <OutlineView compact existingTitles={new Set(notes.filter(n => !n.deletedAt).map(n => n.title))} content={activeNote.content} collapsed={collapsed} setCollapsed={setCollapsed}
        dragRef={dragRef} onJump={onJumpLine}
        onMove={(from, target, delta) => {
          import('../utils/outline').then(({ moveOutlineBlock }) => {
            const next = moveOutlineBlock(activeNote.content, from, target, delta);
            if (next !== activeNote.content) onMoveOutline(next);
          });
        }} />
    </div>
  );
}

function RelatedPart({ notes, activeNote, onOpenNote, onLinkTitle }: Props) {
  if (!activeNote) return <div><PartTitle>関連リンク</PartTitle></div>;
  const { direct, hubs } = computeRelated(notes, activeNote);
  const row = (n: Note, key: string) => (
    <button key={key} className="flex w-full items-baseline gap-2 text-left px-2 py-1 rounded hover:bg-gray-100 dark:hover:bg-slate-800"
      onClick={() => n.isGhost ? onLinkTitle(n.title) : onOpenNote(n.id)}>
      <span className={`text-sm truncate ${n.isGhost ? 'text-red-500' : 'font-medium'}`}>{n.title}</span>
    </button>
  );
  return (
    <div>
      <PartTitle>関連リンク ({direct.length})</PartTitle>
      <div className="px-1 pb-2">
        {direct.map(({ note }) => row(note, note.id))}
      </div>
      {Object.entries(hubs).map(([hub, list]) => (
        <div key={hub}>
          <button className="px-3 pt-2 pb-1 text-xs font-bold text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 text-left" onClick={() => onLinkTitle(hub)}>via {hub} ({list.length})</button>
          <div className="px-1 pb-2">{list.map(n => row(n, `${hub}-${n.id}`))}</div>
        </div>
      ))}
    </div>
  );
}

function QuickMemoPart({ onQuickMemo }: Props) {
  const [text, setText] = useState('');
  const submit = () => {
    if (!text.trim()) return;
    onQuickMemo(text.trim());
    setText('');
  };
  return (
    <div>
      <PartTitle>クイックメモ</PartTitle>
      <div className="px-3 pb-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(); }}
          placeholder="今日のデイリーに追記…"
          rows={3}
          className="w-full text-base md:text-sm rounded border border-gray-300 dark:border-slate-700 bg-transparent p-2 focus:outline-none focus:border-emerald-600"
        />
        <button onClick={submit} className="mt-1 px-3 py-1 text-sm rounded bg-[#4c7036] dark:bg-[#96c188] text-white dark:text-[#1a2016]">
          追記 (Ctrl+Enter)
        </button>
      </div>
    </div>
  );
}
