
import React, { useState, useRef, useEffect, useMemo } from 'react';
import Sidebar from './components/Sidebar';
import Editor from './components/Editor';
import GridView from './components/GridView';
import RightSidebar, { RightSidebarSettings, defaultRightSidebar } from './components/RightSidebar';
import CommandPalette, { CommandItem } from './components/CommandPalette';
import { Note, Folder, SortField, SortDirection, Theme } from './types';
import { INITIAL_NOTES, INITIAL_FOLDERS } from './constants';
import { Columns, Minimize2, Menu, ChevronLeft, ChevronRight, X, Moon, Sun, Monitor, Type, PanelLeft, Calendar, Plus, Keyboard, CheckSquare, RefreshCw, LogOut, FileText, Clock, ArrowDownAz, ArrowUp, ArrowDown, Check, AlertCircle, Shuffle, Eye, Bookmark, Terminal, Download, Trash, FileJson, LayoutTemplate, Command, LayoutGrid, Globe, PanelRight, Focus } from 'lucide-react';
import { parseDailyTitle } from './utils/dailyNote';
import { getNotePath, getFolderPath } from './utils/paths';
import type { RenameOperation } from './utils/dropboxService';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { updateTasksForNote, removeTasksForNote, reindexAllTasks } from './utils/taskService';
import { FONT_OPTIONS, DEFAULT_FONT_ID, applyFont } from './utils/fonts';
import { orderedNotes } from './utils/noteOrder';

const generateId = () => Math.random().toString(36).substr(2, 9);
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const VIEW_GRID = 'rhizonote_grid_view';

// Hash routing: #/all for All Notes (with ?q=<query> when searching, so
// searches can be linked/bookmarked), #/note/<id> for a note.
// The URL reflects the active pane. Note ids (not titles) are used so
// renames don't break links; ids are stable across devices via frontmatter.
const routeHashFor = (target: string | null, gridQuery = ''): string => {
    if (!target || target === VIEW_GRID) {
        return gridQuery ? `#/all?q=${encodeURIComponent(gridQuery)}` : '#/all';
    }
    return `#/note/${encodeURIComponent(target)}`;
};

const parseRouteHash = (hash: string): { target: string; query: string } | null => {
    if (hash === '#/all' || hash === '#/') return { target: VIEW_GRID, query: '' };
    const allMatch = hash.match(/^#\/all\?q=(.*)$/);
    if (allMatch) {
        let query = allMatch[1];
        try { query = decodeURIComponent(query); } catch { /* keep raw */ }
        return { target: VIEW_GRID, query };
    }
    const match = hash.match(/^#\/note\/(.+)$/);
    if (match) {
        try { return { target: decodeURIComponent(match[1]), query: '' }; }
        catch { return { target: match[1], query: '' }; }
    }
    return null;
};

// Local Storage Keys
const LS_KEY_NOTES = 'rhizonote_notes'; // Deprecated, used for migration
const LS_KEY_FOLDERS = 'rhizonote_folders'; // Deprecated, used for migration
const LS_KEY_MIGRATED = 'rhizonote_migrated_v1';
const LS_KEY_THEME = 'rhizonote_theme';
const LS_KEY_DB_TOKEN = 'rhizonote_dropbox_token'; 
const LS_KEY_DB_REFRESH_TOKEN = 'rhizonote_dropbox_refresh_token';
const LS_KEY_PANES = 'rhizonote_panes';
const LS_KEY_ACTIVE_PANE = 'rhizonote_active_pane';
const LS_KEY_SORT = 'rhizonote_sort';
const LS_KEY_EXPANDED = 'rhizonote_expanded';
const LS_KEY_UI_SETTINGS = 'rhizonote_ui_settings';
const LS_KEY_DAILY_PREFS = 'rhizonote_daily_prefs';
const LS_KEY_TEMPLATE_PREFS = 'rhizonote_template_prefs';
const LS_KEY_DELETED_PATHS = 'rhizonote_deleted_paths';
const LS_KEY_PENDING_RENAMES = 'rhizonote_pending_renames';
const LS_KEY_UNSYNCED_IDS = 'rhizonote_unsynced_ids';

// Simple date formatter
const formatDate = (date: Date, format: string) => {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    
    const pad = (n: number) => String(n).padStart(2, '0');

    const map: Record<string, string> = {
        'YYYY': date.getFullYear().toString(),
        'MM': pad(date.getMonth() + 1),
        'DD': pad(date.getDate()),
        'HH': pad(date.getHours()),
        'mm': pad(date.getMinutes()),
        'ss': pad(date.getSeconds()),
        'dddd': days[date.getDay()],
        'ddd': shortDays[date.getDay()],
    };

    // Replace mapped tokens
    let result = format.replace(/YYYY|MM|DD|HH|mm|ss|dddd|ddd/g, (matched) => map[matched]);
    return result;
};

// Process template with date offsets (e.g. {{date+1d:YYYY-MM-DD}})
const processTemplate = (template: string, title: string, baseDate: Date = new Date()) => {
    let result = template.replace(/\{\{title\}\}/g, title);

    // Handle {{date}}, {{time}} shortcuts
    result = result.replace(/\{\{date\}\}/gi, formatDate(baseDate, 'YYYY-MM-DD'));
    result = result.replace(/\{\{time\}\}/gi, formatDate(new Date(), 'HH:mm'));

    // Handle complex date patterns: {{date+1d:YYYY-MM-DD}} or {{date:YYYY-MM-DD}}
    // Regex matches:
    // 1. optional offset (+1d, -2m, etc.)
    // 2. optional format string starting with :
    result = result.replace(/\{\{date([+-]\d+[dmy])?(?::(.*?))?\}\}/gi, (_, offset, format) => {
        const d = new Date(baseDate);
        
        // Apply Offset
        if (offset) {
            const operator = offset.charAt(0); // + or -
            const numStr = offset.slice(1, -1);
            const unit = offset.slice(-1).toLowerCase();
            const num = parseInt(numStr, 10) * (operator === '-' ? -1 : 1);

            if (unit === 'd') d.setDate(d.getDate() + num);
            if (unit === 'm') d.setMonth(d.getMonth() + num);
            if (unit === 'y') d.setFullYear(d.getFullYear() + num);
        }

        // Apply Format (Default to YYYY-MM-DD if not specified)
        const fmt = format || 'YYYY-MM-DD';
        return formatDate(d, fmt);
    });

    return result;
};

interface PaneHistory {
    stack: string[];
    currentIndex: number;
}

interface ConfirmModalState {
    isOpen: boolean;
    message: string;
    onConfirm: () => void;
}
  
interface InputModalState {
    isOpen: boolean;
    title: string;
    value: string;
    onConfirm: (val: string) => void;
}

export default function App() {
  // --- Data Layer: Dexie (IndexedDB) ---
  const notes = useLiveQuery(() => db.notes.toArray()) ?? [];
  const folders = useLiveQuery(() => db.folders.toArray()) ?? [];
  
  // Migration Logic: LocalStorage -> IndexedDB
  useEffect(() => {
    const migrate = async () => {
        const isMigrated = localStorage.getItem(LS_KEY_MIGRATED);
        
        if (!isMigrated) {
            // Check for existing LocalStorage data
            const lsNotesStr = localStorage.getItem(LS_KEY_NOTES);
            const lsFoldersStr = localStorage.getItem(LS_KEY_FOLDERS);
            
            const existingNotes = lsNotesStr ? JSON.parse(lsNotesStr) : [];
            const existingFolders = lsFoldersStr ? JSON.parse(lsFoldersStr) : [];
            
            await (db as any).transaction('rw', db.notes, db.folders, async () => {
                const notesCount = await db.notes.count();
                if (notesCount === 0) {
                    if (existingNotes.length > 0) {
                        await db.notes.bulkAdd(existingNotes);
                        await db.folders.bulkAdd(existingFolders);
                    } else {
                        // Initialize with default data if totally fresh
                        await db.notes.bulkAdd(INITIAL_NOTES);
                        await db.folders.bulkAdd(INITIAL_FOLDERS);
                    }
                }
            });
            
            localStorage.setItem(LS_KEY_MIGRATED, 'true');
        }
    };
    migrate();
  }, []);

  // Task Indexing Migration (初回のみ実行)
  useEffect(() => {
      const initTasks = async () => {
          const taskCount = await db.tasks.count();
          // タスクテーブルが空で、かつノートが存在する場合のみインデックス再構築
          if (taskCount === 0) {
              const allNotes = await db.notes.toArray();
              if (allNotes.length > 0) {
                  console.log('Indexing tasks for the first time...');
                  await reindexAllTasks(allNotes);
              }
          }
      };
      initTasks();
  }, []);

  // Track deleted paths (notes/folders) for sync deletion
  const [deletedPaths, setDeletedPaths] = useState<string[]>(() => {
      const saved = localStorage.getItem(LS_KEY_DELETED_PATHS);
      return saved ? JSON.parse(saved) : [];
  });
  
  // Track renames/moves: { from: 'old/path', to: 'new/path' }
  const [pendingRenames, setPendingRenames] = useState<RenameOperation[]>(() => {
      const saved = localStorage.getItem(LS_KEY_PENDING_RENAMES);
      return saved ? JSON.parse(saved) : [];
  });

  // Helper to queue renames intelligently
  const queueRename = (from: string, to: string) => {
      setPendingRenames(prev => {
          // Check if 'from' is the destination of a previous rename
          const existingIdx = prev.findIndex(op => op.to === from);
          
          if (existingIdx > -1) {
              // Modify existing op (A -> B becomes A -> C)
              const newRenames = [...prev];
              newRenames[existingIdx] = { ...newRenames[existingIdx], to };
              return newRenames;
          } else {
              // Add new op
              return [...prev, { from, to }];
          }
      });
  };

  // Settings State
  const [theme, setTheme] = useState<Theme>(() => {
      const saved = localStorage.getItem(LS_KEY_THEME);
      // Light/Dark are the Rhizoroji palettes; old plain themes map onto them.
      if (saved === 'rhizoroji' || saved === 'light') return 'rhizoroji';
      if (saved === 'rhizoroji-dark' || saved === 'dark') return 'rhizoroji-dark';
      return 'rhizoroji';
  });

  const uiSettings = useMemo(() => {
      try {
          return JSON.parse(localStorage.getItem(LS_KEY_UI_SETTINGS) || '{}');
      } catch { return {}; }
  }, []);

  const [fontSize, setFontSize] = useState<number>(uiSettings.fontSize || 16);
  const [showSettings, setShowSettings] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showTasks, setShowTasks] = useState(uiSettings.showTasks || false);
  const [autoSync, setAutoSync] = useState(uiSettings.autoSync ?? true);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [zenFade, setZenFade] = useState(false);
  const toggleZen = () => { if (window.innerWidth < 768 && !zenMode) return; setZenMode(prev => !prev); window.dispatchEvent(new Event('rhizonote-zen-toggle')); };
  const [showPublishFeature, setShowPublishFeature] = useState(uiSettings.showPublishFeature ?? false);
  const [publishSiteUrl, setPublishSiteUrl] = useState<string>(uiSettings.publishSiteUrl ?? 'https://morvra.github.io/rhizoroji/');
  const [fontFamily, setFontFamily] = useState<string>(uiSettings.fontFamily || DEFAULT_FONT_ID);

  useEffect(() => { applyFont(fontFamily); }, [fontFamily]);

  // Dropbox State
  const [dropboxToken, setDropboxToken] = useState<string | null>(() => localStorage.getItem(LS_KEY_DB_TOKEN));
  const [dropboxRefreshToken, setDropboxRefreshToken] = useState<string | null>(() => localStorage.getItem(LS_KEY_DB_REFRESH_TOKEN));
  
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'success' | 'error'>('idle');
  const [syncMessage, setSyncMessage] = useState('');

  // Unsynced IDs
  const unsyncedNoteIdsRef = useRef<Set<string> | null>(null);
  if (unsyncedNoteIdsRef.current === null) {
      try {
          const saved = localStorage.getItem(LS_KEY_UNSYNCED_IDS);
          unsyncedNoteIdsRef.current = saved ? new Set(JSON.parse(saved)) : new Set<string>();
      } catch {
          unsyncedNoteIdsRef.current = new Set<string>();
      }
  }
  const unsyncedNoteIds = unsyncedNoteIdsRef as React.MutableRefObject<Set<string>>;

  const addUnsyncedId = (id: string) => {
      unsyncedNoteIds.current.add(id);
      localStorage.setItem(LS_KEY_UNSYNCED_IDS, JSON.stringify(Array.from(unsyncedNoteIds.current)));
  };

  const clearUnsyncedIds = () => {
      unsyncedNoteIds.current.clear();
      localStorage.removeItem(LS_KEY_UNSYNCED_IDS);
  };
  
  const lastEditTimeRef = useRef<number>(0);

  const [recentlyCompletedTasks, setRecentlyCompletedTasks] = useState<Set<string>>(new Set());
  
  // Task Selection
  const [taskSelectedIndex, setTaskSelectedIndex] = useState(0);
  const taskListRef = useRef<HTMLDivElement>(null);
  
  // Highlighted line
  const [highlightedLine, setHighlightedLine] = useState<{ noteId: string; lineIndex: number } | null>(null);
  
  // Active Search Query
  const [pendingSearchQuery, setPendingSearchQuery] = useState<{noteId: string, query: string} | null>(null);

  // Daily Preferences
  const dailyPrefs = useMemo(() => {
      try {
          return JSON.parse(localStorage.getItem(LS_KEY_DAILY_PREFS) || '{}');
      } catch { return {}; }
  }, []);

  const [dailyNoteFormat, setDailyNoteFormat] = useState(dailyPrefs.format || 'YYYY-MM-DD');
  // Default to the sample "Daily Notes" folder (f3) only when the user has
  // never saved a preference; an explicitly saved '' (Root) is respected.
  const [dailyNoteFolderId, setDailyNoteFolderId] = useState<string>(dailyPrefs.folderId === undefined ? 'f3' : dailyPrefs.folderId);
  const [dailyNoteTemplate, setDailyNoteTemplate] = useState(dailyPrefs.template || '# {{title}}\n\n<< [[{{date-1d:YYYY-MM-DD}}]] | [[{{date+1d:YYYY-MM-DD}}]] >>\n\n## Tasks\n- [ ] ');

  // Template Preferences
  const templatePrefs = useMemo(() => {
    try {
        return JSON.parse(localStorage.getItem(LS_KEY_TEMPLATE_PREFS) || '{}');
    } catch { return {}; }
  }, []);

  const [templateFolderId, setTemplateFolderId] = useState<string>(templatePrefs.folderId || 'templates');
  const [defaultNewNoteTemplateId, setDefaultNewNoteTemplateId] = useState<string>(templatePrefs.defaultId || '');

  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>({ isOpen: false, message: '', onConfirm: () => {} });

  useEffect(() => {
      if (!confirmModal.isOpen) return;
      const handleKeyDown = (e: KeyboardEvent) => {
          if (e.isComposing) return;
          if (e.key === 'Enter') {
              e.preventDefault();
              confirmModal.onConfirm();
          } else if (e.key === 'Escape') {
              e.preventDefault();
              setConfirmModal({ isOpen: false, message: '', onConfirm: () => {} });
          }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmModal]);
  const [inputModal, setInputModal] = useState<InputModalState>({ isOpen: false, title: '', value: '', onConfirm: () => {} });

  const [sortField, setSortField] = useState<SortField>(() => {
      const saved = localStorage.getItem(LS_KEY_SORT);
      return saved ? JSON.parse(saved).field : 'updated';
  });
  const [sortDirection, setSortDirection] = useState<SortDirection>(() => {
      const saved = localStorage.getItem(LS_KEY_SORT);
      return saved ? JSON.parse(saved).direction : 'desc';
  });

  const [expandedFolderIds, setExpandedFolderIds] = useState<string[]>(() => {
      const saved = localStorage.getItem(LS_KEY_EXPANDED);
      if (saved) return JSON.parse(saved);
      return INITIAL_FOLDERS.map(f => f.id);
  });
  
  const [sidebarWidth, setSidebarWidth] = useState(uiSettings.sidebarWidth || 256);
  const [splitRatio, setSplitRatio] = useState(uiSettings.splitRatio || 0.5);
  const [rightSidebar, setRightSidebar] = useState<RightSidebarSettings>({ ...defaultRightSidebar, ...(uiSettings.rightSidebar || {}) });
  const isResizingSidebar = useRef(false);
  const isResizingSplit = useRef(false);

  // A route in the URL wins over the saved pane state on load.
  const initialRoute = parseRouteHash(window.location.hash);
  // All Notes committed search, mirrored into the URL as #/all?q=...
  const [gridQuery, setGridQuery] = useState<string>(() => {
      if (initialRoute?.target === VIEW_GRID && initialRoute.query) return initialRoute.query;
      try {
          const saved = JSON.parse(localStorage.getItem('rhizonote_grid_view') || '{}');
          return typeof saved.search === 'string' ? saved.search : '';
      } catch { return ''; }
  });

  const [panes, setPanes] = useState<(string | null)[]>(() => {
      if (initialRoute) return [initialRoute.target, null];
      const saved = localStorage.getItem(LS_KEY_PANES);
      return saved ? JSON.parse(saved) : [VIEW_GRID, null]; // Default to Grid View
  });
  const [history, setHistory] = useState<PaneHistory[]>([
      { stack: [initialRoute?.target ?? VIEW_GRID], currentIndex: 0 },
      { stack: [], currentIndex: -1 }
  ]);

  const [activePaneIndex, setActivePaneIndex] = useState<number>(() => {
      if (initialRoute) return 0;
      const saved = localStorage.getItem(LS_KEY_ACTIVE_PANE);
      return saved ? parseInt(saved, 10) : 0;
  });
  
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarVisible, setSidebarVisible] = useState(uiSettings.sidebarVisible ?? true);
  // Edit/preview mode is per pane (not per Editor instance), so it survives
  // note switches while Editor itself remounts per note.
  const [paneModes, setPaneModes] = useState<('edit' | 'preview' | 'outline')[]>(['edit', 'edit']);
  // Bumped on explicit All Notes opens so the grid starts at the top;
  // back/forward returns keep the saved scroll position.
  const [gridResetSeq, setGridResetSeq] = useState<number[]>([0, 0]);
  const [focusRequest, setFocusRequest] = useState<{ noteId: string; target: 'title' | 'body'; position?: 'start' | 'end'; seq: number } | null>(null);

  const activeNoteId = panes[activePaneIndex];

  // --- Hash routing sync ---
  // Set before a state change that should replace (not push) the URL entry,
  // e.g. switching the active pane or falling back from a trashed note.
  const hashReplaceNextRef = useRef(false);
  const prevRouteRef = useRef<{ target: string | null; active: number } | null>(null);

  useEffect(() => {
      const target = panes[activePaneIndex];
      const hash = routeHashFor(target, gridQuery);
      const isFirst = prevRouteRef.current === null;
      prevRouteRef.current = { target, active: activePaneIndex };
      // Never clobber a legacy Dropbox token hash before auth handling reads it.
      if (window.location.hash.includes('access_token=')) return;
      if (window.location.hash === hash) {
          hashReplaceNextRef.current = false;
          return;
      }
      const replace = isFirst || hashReplaceNextRef.current;
      hashReplaceNextRef.current = false;
      if (replace) {
          window.history.replaceState(null, '', hash);
      } else {
          window.history.pushState(null, '', hash);
      }
  }, [panes, activePaneIndex, gridQuery]);

  // Browser back/forward (and manual hash edits) drive the active pane.
  useEffect(() => {
      const onHashChange = () => {
          const route = parseRouteHash(window.location.hash);
          if (!route) return;
          const target = route.target;
          if (target === VIEW_GRID) setGridQuery(route.query);
          if (target === panes[activePaneIndex]) return;
          setPanes(prev => {
              const next = [...prev];
              next[activePaneIndex] = target;
              return next;
          });
          setHistory(prev => {
              const next = [...prev];
              const hist = next[activePaneIndex] ?? { stack: [], currentIndex: -1 };
              if (hist.stack[hist.currentIndex - 1] === target) {
                  next[activePaneIndex] = { ...hist, currentIndex: hist.currentIndex - 1 };
              } else if (hist.stack[hist.currentIndex + 1] === target) {
                  next[activePaneIndex] = { ...hist, currentIndex: hist.currentIndex + 1 };
              } else if (hist.stack[hist.currentIndex] !== target) {
                  const stack = hist.stack.slice(0, hist.currentIndex + 1);
                  stack.push(target);
                  next[activePaneIndex] = { stack, currentIndex: stack.length - 1 };
              }
              return next;
          });
          if (window.innerWidth < 768) setMobileMenuOpen(false);
      };
      window.addEventListener('hashchange', onHashChange);
      return () => window.removeEventListener('hashchange', onHashChange);
  }, [panes, activePaneIndex]);

  // A trashed note must not stay open via its URL; fall back to All Notes.
  // (A missing id is left alone: it may still arrive via Dropbox sync.)
  useEffect(() => {
      const target = panes[activePaneIndex];
      if (!target || target === VIEW_GRID) return;
      const note = notes.find(n => n.id === target);
      if (note?.deletedAt) {
          hashReplaceNextRef.current = true;
          setPanes(prev => {
              const next = [...prev];
              next[activePaneIndex] = VIEW_GRID;
              return next;
          });
      }
  }, [notes, panes, activePaneIndex]);

  // Gesture State for Edge Swipe
  const touchStartRef = useRef<{ x: number, y: number } | null>(null);
  const [flipState, setFlipState] = useState<{ noteId: string; dir: 1 | -1 | 0; seq: number } | null>(null);
  const [swipeHint, setSwipeHint] = useState<{ dir: 1 | -1; title: string } | null>(null);
  const orderedCacheRef = useRef<{ notes: Note[]; query: string; savedRaw: string; publish: boolean; ordered: Note[] } | null>(null);
  const swipeRef = useRef<{ x: number; y: number; cancelled: boolean } | null>(null);
  const [edgeDrag, setEdgeDrag] = useState<{ side: 'left' | 'right'; offset: number } | null>(null);

  // -- LocalStorage Effects --

  useEffect(() => {
      localStorage.setItem(LS_KEY_DELETED_PATHS, JSON.stringify(deletedPaths));
  }, [deletedPaths]);

  useEffect(() => {
      localStorage.setItem(LS_KEY_PENDING_RENAMES, JSON.stringify(pendingRenames));
  }, [pendingRenames]);

  useEffect(() => {
    localStorage.setItem(LS_KEY_THEME, theme);
    document.documentElement.classList.toggle('dark', theme === 'rhizoroji-dark');
    document.documentElement.classList.add('theme-rhizoroji');
    // Keep the PWA status bar the same color as the header.
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
      themeColor.setAttribute('content',
        theme === 'rhizoroji-dark' ? '#1a2016' : '#faf6ec');
    }
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(LS_KEY_PANES, JSON.stringify(panes));
  }, [panes]);

  useEffect(() => {
    localStorage.setItem(LS_KEY_ACTIVE_PANE, activePaneIndex.toString());
  }, [activePaneIndex]);

  useEffect(() => {
      localStorage.setItem(LS_KEY_SORT, JSON.stringify({ field: sortField, direction: sortDirection }));
  }, [sortField, sortDirection]);

  useEffect(() => {
      localStorage.setItem(LS_KEY_EXPANDED, JSON.stringify(expandedFolderIds));
  }, [expandedFolderIds]);

  useEffect(() => {
      const settings = {
          fontSize,
          sidebarWidth,
          splitRatio,
          sidebarVisible,
          showTasks,
          autoSync,
          showPublishFeature,
          publishSiteUrl,
          fontFamily,
          rightSidebar
      };
      localStorage.setItem(LS_KEY_UI_SETTINGS, JSON.stringify(settings));
  }, [fontSize, sidebarWidth, splitRatio, sidebarVisible, showTasks, autoSync, showPublishFeature, publishSiteUrl, fontFamily, rightSidebar]);

  useEffect(() => {
      const prefs = {
          format: dailyNoteFormat,
          folderId: dailyNoteFolderId,
          template: dailyNoteTemplate
      };
      localStorage.setItem(LS_KEY_DAILY_PREFS, JSON.stringify(prefs));
  }, [dailyNoteFormat, dailyNoteFolderId, dailyNoteTemplate]);

  useEffect(() => {
    const prefs = {
        folderId: templateFolderId,
        defaultId: defaultNewNoteTemplateId
    };
    localStorage.setItem(LS_KEY_TEMPLATE_PREFS, JSON.stringify(prefs));
  }, [templateFolderId, defaultNewNoteTemplateId]);

  // Browser Title
  useEffect(() => {
    const activeId = panes[activePaneIndex];
    const currentNote = notes.find(n => n.id === activeId);
    if (currentNote) {
        const displayTitle = currentNote.title.trim() || 'Untitled';
        document.title = `${displayTitle} - Rhizonote`;
    } else if (activeId === VIEW_GRID) {
        document.title = 'All Notes - Rhizonote';
    } else {
        document.title = 'Rhizonote';
    }
  }, [notes, panes, activePaneIndex]);

  // Cleanup expired trash on mount
  useEffect(() => {
      setTimeout(() => cleanupExpiredTrash(), 1000);
  }, []); 

  const cleanupExpiredTrash = async () => {
      const now = Date.now();
      const allNotes = await db.notes.toArray();
      const allFolders = await db.folders.toArray();

      const expiredNotes = allNotes.filter((n: Note) => n.deletedAt && (now - n.deletedAt > THIRTY_DAYS_MS));
      const expiredFolders = allFolders.filter((f: Folder) => f.deletedAt && (now - f.deletedAt > THIRTY_DAYS_MS));

      if (expiredNotes.length === 0 && expiredFolders.length === 0) return;

      const newDeletedPaths = [...deletedPaths];

      expiredNotes.forEach((n: Note) => {
          newDeletedPaths.push(getNotePath(n.title, n.folderId, allFolders));
      });
      expiredFolders.forEach((f: Folder) => {
          newDeletedPaths.push(getFolderPath(f.id, allFolders));
      });

      setDeletedPaths(newDeletedPaths);

      await db.notes.bulkDelete(expiredNotes.map((n: Note) => n.id));
      await db.folders.bulkDelete(expiredFolders.map((f: Folder) => f.id));
  };

  const authCodeProcessed = useRef(false);

  // Dropbox Auth Check
  useEffect(() => {
      const handleAuth = async () => {
          const urlParams = new URLSearchParams(window.location.search);
          const code = urlParams.get('code');
          
          if (code) {
              if (authCodeProcessed.current) return;
              authCodeProcessed.current = true;

              setSyncStatus('syncing');
              setSyncMessage('Completing login...');
              setShowSettings(true);
              
              try {
                  const { exchangeCodeForToken } = await import('./utils/dropboxService');
                  const data = await exchangeCodeForToken(code);
                  const { access_token, refresh_token } = data.result;

                  if (access_token) {
                      setDropboxToken(access_token);
                      localStorage.setItem(LS_KEY_DB_TOKEN, access_token);
                  }
                  
                  if (refresh_token) {
                      setDropboxRefreshToken(refresh_token);
                      localStorage.setItem(LS_KEY_DB_REFRESH_TOKEN, refresh_token);
                  }
                  
                  setSyncStatus('success');
                  setSyncMessage('Dropbox connected successfully!');
                  setTimeout(() => setSyncStatus('idle'), 3000);
              } catch (e: any) {
                  console.error('Failed to exchange token', e);
                  setSyncStatus('error');
                  setSyncMessage(`Login failed: ${e.message || 'Unknown error'}`);
              } finally {
                  // Restore the route that was open before the Dropbox
                  // redirect dropped the hash.
                  const returnHash = sessionStorage.getItem('rhizonote_return_hash');
                  sessionStorage.removeItem('rhizonote_return_hash');
                  if (returnHash) {
                      // Go through hashchange so the pane follows the route.
                      window.history.replaceState({}, document.title, window.location.pathname);
                      window.location.hash = returnHash;
                  } else {
                      window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
                  }
              }
              return;
          }

          const legacyToken = (() => { const h = window.location.hash; if (!h) return null; return new URLSearchParams(h.substring(1)).get('access_token'); })();
          if (legacyToken) {
              setDropboxToken(legacyToken);
              localStorage.setItem(LS_KEY_DB_TOKEN, legacyToken);
              window.history.replaceState({}, document.title, window.location.pathname + routeHashFor(panes[activePaneIndex]));
              setShowSettings(true); 
              setSyncStatus('success');
              setSyncMessage('Dropbox connected (Legacy)');
              setTimeout(() => setSyncStatus('idle'), 3000);
          }
      };

      handleAuth();
  }, []);

  const handleConnectDropbox = async () => {
      try {
        // The Dropbox redirect returns without the hash; remember the route.
        if (parseRouteHash(window.location.hash)) {
            sessionStorage.setItem('rhizonote_return_hash', window.location.hash);
        }
        const { getDropboxAuthUrl } = await import('./utils/dropboxService');
        const url = await getDropboxAuthUrl();
        window.location.href = url;
      } catch (e) {
          console.error(e);
          alert('Failed to initialize Dropbox login.');
      }
  };

  const handleDisconnectDropbox = () => {
      setDropboxToken(null);
      setDropboxRefreshToken(null);
      localStorage.removeItem(LS_KEY_DB_TOKEN);
      localStorage.removeItem(LS_KEY_DB_REFRESH_TOKEN);
      setSyncMessage('');
  };

  const handleDeleteAllData = () => {
      setConfirmModal({
          isOpen: true,
          message: "⚠️ DANGER: This will permanently delete ALL notes, folders, and local settings. This action cannot be undone. Are you sure?",
          onConfirm: async () => {
              try {
                  await db.notes.clear();
                  await db.folders.clear();
                  await db.tasks.clear();
                  localStorage.clear();
                  window.location.reload();
              } catch (e) {
                  console.error("Failed to delete data", e);
                  alert("Failed to delete data.");
              }
          }
      });
  };

  const handleSync = async () => {
      if (!dropboxToken && !dropboxRefreshToken) {
          if (confirm("Dropbox is not connected. Open settings?")) {
            setShowSettings(true);
          }
          return;
      }
      
      setSyncStatus('syncing');
      setSyncMessage('Syncing changes...');
      
      try {
          const currentNotes = await db.notes.toArray();
          const currentFolders = await db.folders.toArray();
          
          const auth = {
              accessToken: dropboxToken,
              refreshToken: dropboxRefreshToken
          };

          const { syncDropboxData } = await import('./utils/dropboxService');
          const data = await syncDropboxData(
              auth, 
              currentNotes,
              currentFolders, 
              deletedPaths, 
              pendingRenames,
              unsyncedNoteIds.current,
              showPublishFeature,
              (await (async () => {
                  const row = await db.kv.get('sync_base').catch(() => undefined);
                  if (row) return row.value;
                  try { return JSON.parse(localStorage.getItem('rhizonote_sync_base') || '{}'); } catch { return {}; }
              })()),
              (await (async () => {
                  const row = await db.kv.get('sync_state').catch(() => undefined);
                  if (row) return row.value;
                  try { return JSON.parse(localStorage.getItem('rhizonote_sync_state') || '{"cursor":null,"entries":{}}'); } catch { return { cursor: null, entries: {} }; }
              })())
          );
          
          if (data) {
              const beforeById = new Map(currentNotes.map(n => [n.id, n]));
              const changedNotes = data.notes.filter(n => {
                  const before = beforeById.get(n.id);
                  return !before || before.content !== n.content || before.title !== n.title
                      || before.folderId !== n.folderId || before.updatedAt !== n.updatedAt
                      || before.isBookmarked !== n.isBookmarked || before.isPublished !== n.isPublished
                      || before.deletedAt !== n.deletedAt || before.bookmarkOrder !== n.bookmarkOrder;
              });
              const beforeFolders = new Map(currentFolders.map(f => [f.id, f]));
              const changedFolders = data.folders.filter(f => {
                  const before = beforeFolders.get(f.id);
                  return !before || before.name !== f.name || before.parentId !== f.parentId || before.deletedAt !== f.deletedAt;
              });
              const finalIds = new Set(data.notes.map(n => n.id));
              const removedIds = currentNotes.filter(n => !finalIds.has(n.id)).map(n => n.id);
              await (db as any).transaction('rw', db.notes, db.folders, async () => {
                  if (removedIds.length) await db.notes.bulkDelete(removedIds);
                  if (changedNotes.length) await db.notes.bulkPut(changedNotes);
                  if (changedFolders.length) await db.folders.bulkPut(changedFolders);
              });
              for (const n of changedNotes) await updateTasksForNote(n);
              
              setDeletedPaths([]);
              setPendingRenames([]);
              
              await db.kv.put({ key: 'sync_base', value: data.syncBase }).catch(() => {});
              await db.kv.put({ key: 'sync_state', value: data.syncState }).catch(() => {});
              clearUnsyncedIds();
              setSyncStatus('success');
              setSyncMessage(`Synced at ${new Date().toLocaleTimeString()}. ${data.syncLog.length} changes. ${data.syncLog.filter(l => l.startsWith('noMatch')).join(' ')} [${Object.entries(data.timings || {}).map(([k, v]) => `${k}:${v}ms`).join(' ')}]`);
          }
      } catch (e) {
          console.error(e);
          setSyncStatus('error');
          setSyncMessage('Sync failed. Check console.');
      }
      setTimeout(() => { if(syncStatus !== 'error') setSyncStatus('idle'); }, 4000);
  };

  const isSyncingRef = useRef(false);
  const lastSyncTimeRef = useRef<number>(0);

  // Auto-sync
  useEffect(() => {
      if (!autoSync || (!dropboxToken && !dropboxRefreshToken)) return;

      let intervalId: number | undefined;
      const MIN_SYNC_INTERVAL = 3 * 60 * 1000; 

      const syncIfNeeded = async (force = false) => {
          const now = Date.now();
          const timeSinceLastSync = now - lastSyncTimeRef.current;
          const timeSinceLastEdit = now - lastEditTimeRef.current;
          
          const hasChanges = unsyncedNoteIds.current.size > 0;

          if (isSyncingRef.current) return;

          if (!force) {
              if (timeSinceLastEdit < 5000) return;
              if (timeSinceLastSync < MIN_SYNC_INTERVAL) return;
          } else {
              if (!hasChanges) return;
          }

          isSyncingRef.current = true;
          lastSyncTimeRef.current = now;
          
          try {
              await handleSync();
          } catch (error) {
              console.error('Auto-sync failed:', error);
          } finally {
              setTimeout(() => {
                  isSyncingRef.current = false;
              }, 2000);
          }
      };

      const handleVisibilityChange = () => {
          if (document.visibilityState === 'visible') {
              syncIfNeeded(false);
          } else if (document.visibilityState === 'hidden') {
              syncIfNeeded(true);
          }
      };

      const handleWindowFocus = () => syncIfNeeded(false);
      const handleWindowBlur = () => syncIfNeeded(true);

      intervalId = window.setInterval(() => {
          syncIfNeeded(false);
      }, 5 * 60 * 1000);

      // Sync 30s after editing stops (typing keeps pushing it back).
      const idleIntervalId = window.setInterval(() => {
          if (unsyncedNoteIds.current.size > 0 && Date.now() - lastEditTimeRef.current >= 30 * 1000) {
              syncIfNeeded(true);
          }
      }, 5000);

      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('focus', handleWindowFocus);
      window.addEventListener('blur', handleWindowBlur);

      const initialSyncTimeout = setTimeout(() => {
          syncIfNeeded(false);
      }, 1500);

      return () => {
          if (intervalId) clearInterval(intervalId);
          clearInterval(idleIntervalId);
          clearTimeout(initialSyncTimeout);
          document.removeEventListener('visibilitychange', handleVisibilityChange);
          window.removeEventListener('focus', handleWindowFocus);
          window.removeEventListener('blur', handleWindowBlur);
      };
  }, [autoSync, dropboxToken, dropboxRefreshToken]);

  // Extract tasks
  // noteId+lineIndex でソートされますが、ここでは単に配列として取得します
  // ノート情報が必要なので、取得後にノートと結合する必要があります
  const tasksFromDb = useLiveQuery(() => db.tasks.toArray()) ?? [];

  // 表示用にデータを整形
  const visibleFlatTasks = useMemo(() => {
      if (!tasksFromDb || notes.length === 0) return [];
      
      const result: { note: Note; task: any }[] = [];
      
      // IDで引けるようにマップ化
      const notesMap = new Map(notes.map(n => [n.id, n]));

      tasksFromDb.forEach(task => {
          const note = notesMap.get(task.noteId);
          // ノートが存在し、ゴミ箱に入っていない場合のみ表示
          // 本文が空のチェックボックス行（テンプレートのプレースホルダ等）は出さない
          if (note && !note.deletedAt && task.content?.trim()) {
              // 未完了、または「最近完了した」タスクを表示
              const isRecentlyCompleted = recentlyCompletedTasks.has(`${task.noteId}-${task.lineIndex}`);
              if (!task.isChecked || isRecentlyCompleted) {
                  result.push({ 
                      note, 
                      task: {
                          lineIndex: task.lineIndex,
                          content: task.content,
                          isChecked: task.isChecked,
                          rawLine: task.rawContent
                      }
                  });
              }
          }
      });

      return result;
  }, [tasksFromDb, notes, recentlyCompletedTasks]);

  useEffect(() => {
      if (showTasks) {
          setTaskSelectedIndex(0);
      }
  }, [showTasks]);

  useEffect(() => {
      if (!showTasks) return;

      const handleKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
              e.preventDefault();
              handleCloseTasks();
              return;
          }
          if (visibleFlatTasks.length === 0) return;

          if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
              e.preventDefault();
              setTaskSelectedIndex(prev => (prev + 1) % visibleFlatTasks.length);
          } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setTaskSelectedIndex(prev => (prev - 1 + visibleFlatTasks.length) % visibleFlatTasks.length);
          } else if (e.key === ' ' && !e.repeat) {
              e.preventDefault();
              const selected = visibleFlatTasks[taskSelectedIndex];
              if (selected) {
                  handleToggleTaskFromModal(selected.note.id, selected.task.lineIndex, selected.task.isChecked);
              }
          } else if (e.key === 'Enter') {
              e.preventDefault();
              const selected = visibleFlatTasks[taskSelectedIndex];
              if (selected) {
                  setHighlightedLine({ noteId: selected.note.id, lineIndex: selected.task.lineIndex });
                  openNote(selected.note.id);
                  handleCloseTasks();
              }
          }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showTasks, visibleFlatTasks, taskSelectedIndex]);

  useEffect(() => {
      if (!showTasks || !taskListRef.current) return;
      const selectedEl = taskListRef.current.querySelector('[data-selected="true"]');
      if (selectedEl) {
          selectedEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
  }, [taskSelectedIndex, showTasks]);

  const handleCloseTasks = () => {
      setShowTasks(false);
      setRecentlyCompletedTasks(new Set());
  };

  const handleToggleTaskFromModal = async (noteId: string, lineIndex: number, currentChecked: boolean) => {
      lastEditTimeRef.current = Date.now();
      if (!currentChecked) {
          setRecentlyCompletedTasks((prev: Set<string>) => {
              const newSet = new Set(prev);
              newSet.add(`${noteId}-${lineIndex}`);
              return newSet;
          });
      }

      const note = await db.notes.get(noteId);
      if (!note) return;

      const lines = note.content.split('\n');
      if (lineIndex >= lines.length) return; 

      const line = lines[lineIndex];
      const newStatus = currentChecked ? '[ ]' : '[x]';
      const newLine = line.replace(/\[([ x])\]/, newStatus);
      lines[lineIndex] = newLine;

      const newContent = lines.join('\n');
      await db.notes.update(noteId, { content: newContent, updatedAt: Date.now() });
      addUnsyncedId(noteId);
      await updateTasksForNote({ ...note, content: newContent });
  };

  const openNote = (id: string, query?: string) => {
    setPanes(prev => {
        const newPanes = [...prev];
        newPanes[activePaneIndex] = id;
        return newPanes;
    });
    setHistory(prev => {
        const newHistory = [...prev];
        if (!newHistory[activePaneIndex]) {
            newHistory[activePaneIndex] = { stack: [], currentIndex: -1 };
        }
        const paneHist = newHistory[activePaneIndex];
        if (paneHist.currentIndex === -1) {
             newHistory[activePaneIndex] = { stack: [id], currentIndex: 0 };
        } else {
            const current = paneHist.stack[paneHist.currentIndex];
            if (current !== id) {
                const newStack = paneHist.stack.slice(0, paneHist.currentIndex + 1);
                newStack.push(id);
                newHistory[activePaneIndex] = {
                    stack: newStack,
                    currentIndex: newStack.length - 1
                };
            }
        }
        return newHistory;
    });
    
    // If opening via search, set the pending query
    if (query) {
        setPendingSearchQuery({ noteId: id, query });
    } else {
        setPendingSearchQuery(null);
    }
    
    if (window.innerWidth < 768) {
        setMobileMenuOpen(false);
    }
  };

  // Open a just-created note ready to write in: edit mode + focus,
  // instead of landing on a blank preview.
  const openNoteForEditing = (id: string, target: 'title' | 'body', position?: 'start' | 'end') => {
      setPaneModes(prev => {
          const next = [...prev];
          next[activePaneIndex] = 'edit';
          return next;
      });
      const seq = Date.now();
      setFocusRequest({ noteId: id, target, position, seq });
      // Clear once consumed so returning to this note later doesn't refocus.
      setTimeout(() => {
          setFocusRequest(prev => (prev && prev.seq === seq ? null : prev));
      }, 500);
      openNote(id);
  };

  const handleOpenGridView = () => {
      setGridResetSeq(prev => {
          const next = [...prev];
          next[activePaneIndex] = (next[activePaneIndex] || 0) + 1;
          return next;
      });
      openNote(VIEW_GRID);
  };

  // A new empty note whose title is a daily-note date gets the daily
  // template (date placeholders relative to the title) and folder.
  const dailyDefaultsFor = (title: string, content: string) => {
    if (content.trim() !== '') return null;
    const baseDate = parseDailyTitle(title, dailyNoteFormat);
    if (!baseDate) return null;
    const folderId = dailyNoteFolderId && folders.find(f => f.id === dailyNoteFolderId)
      ? dailyNoteFolderId
      : null;
    return { folderId, content: processTemplate(dailyNoteTemplate, title, baseDate) };
  };

  const handleCreateNote = async () => {
    lastEditTimeRef.current = Date.now();
    let initialContent = '';
    
    // Use default template if configured
    if (defaultNewNoteTemplateId) {
        const templateNote = notes.find(n => n.id === defaultNewNoteTemplateId && !n.deletedAt);
        if (templateNote) {
            initialContent = processTemplate(templateNote.content, '');
        }
    }

    const newNote: Note = {
      id: generateId(),
      folderId: null, 
      title: '',
      content: initialContent,
      isBookmarked: false,
      updatedAt: Date.now(),
      createdAt: Date.now(),
    };
    
    await db.notes.add(newNote);
    await updateTasksForNote(newNote);
    
    addUnsyncedId(newNote.id);

    openNoteForEditing(newNote.id, 'title');
    setMobileMenuOpen(false);
  };

  const handleCreateSpecificNote = async (title: string, content: string) => {
    lastEditTimeRef.current = Date.now();
    const daily = dailyDefaultsFor(title, content);
    const newNote: Note = {
        id: generateId(),
        folderId: daily ? daily.folderId : null,
        title: title,
        content: daily ? daily.content : content,
        isBookmarked: false,
        updatedAt: Date.now(),
        createdAt: Date.now(),
    };
    await db.notes.add(newNote);
    await updateTasksForNote(newNote);
    addUnsyncedId(newNote.id);
    return newNote.id;
  };

  const handleOpenDailyDate = async (date: Date) => {
    const todayTitle = formatDate(date, dailyNoteFormat);
    const targetFolderId = dailyNoteFolderId && folders.find(f => f.id === dailyNoteFolderId) ? dailyNoteFolderId : null;
    
    // Check if note exists
    const existingNote = notes.find(n => n.title === todayTitle && n.folderId === targetFolderId && !n.deletedAt);

    if (existingNote) {
        openNote(existingNote.id);
    } else {
        lastEditTimeRef.current = Date.now();
        const content = processTemplate(dailyNoteTemplate, todayTitle, date);
        const newNote: Note = {
            id: generateId(),
            folderId: targetFolderId,
            title: todayTitle,
            content: content,
            isBookmarked: false,
            updatedAt: Date.now(),
            createdAt: Date.now(),
        };
        await db.notes.add(newNote);
        await updateTasksForNote(newNote);
        addUnsyncedId(newNote.id);
        openNoteForEditing(newNote.id, 'body', 'end');
    }
    setMobileMenuOpen(false);
  };
  const handleOpenDailyNote = () => handleOpenDailyDate(new Date());

  const [quickMemoOpen, setQuickMemoOpen] = useState(false);
  const [quickMemoText, setQuickMemoText] = useState('');
  const handleQuickMemo = async (text: string) => {
    const now = new Date();
    const title = formatDate(now, dailyNoteFormat);
    const targetFolderId = dailyNoteFolderId && folders.find(f => f.id === dailyNoteFolderId) ? dailyNoteFolderId : null;
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const line = `- ${hhmm} ${text}`;
    const existing = notes.find(n => n.title === title && n.folderId === targetFolderId && !n.deletedAt);
    if (existing) {
      const sep = existing.content.endsWith('\n') || existing.content === '' ? '' : '\n';
      handleUpdateNote(existing.id, { content: existing.content + sep + line + '\n' });
    } else {
      lastEditTimeRef.current = Date.now();
      const newNote: Note = {
        id: generateId(), folderId: targetFolderId, title,
        content: processTemplate(dailyNoteTemplate, title, now) + line + '\n',
        isBookmarked: false, updatedAt: Date.now(), createdAt: Date.now(),
      };
      await db.notes.add(newNote);
      await updateTasksForNote(newNote);
      addUnsyncedId(newNote.id);
    }
  };

  const handleOpenRandomNote = () => {
    const activeNotes = notes.filter(n => !n.deletedAt);
    if (activeNotes.length > 0) {
        const randomIndex = Math.floor(Math.random() * activeNotes.length);
        const randomNote = activeNotes[randomIndex];
        setFlipState(prev => ({ noteId: randomNote.id, dir: 0, seq: (prev?.seq || 0) + 1 }));
        (document.activeElement as HTMLElement | null)?.blur?.();
        openNote(randomNote.id);
    }
  };

  const handleCreateFolder = (parentId: string | null = null) => {
    setInputModal({
        isOpen: true,
        title: 'New Folder Name',
        value: '',
        onConfirm: async (name) => {
            if (name) {
                const newFolder = { 
                    id: generateId(), 
                    name, 
                    parentId, 
                    createdAt: Date.now() 
                };
                await db.folders.add(newFolder);
                
                if (parentId) {
                    setExpandedFolderIds((prev: string[]) => prev.includes(parentId) ? prev : [...prev, parentId]);
                }
                setExpandedFolderIds((prev: string[]) => [...prev, newFolder.id]);
            }
            setInputModal({ isOpen: false, title: '', value: '', onConfirm: () => {} });
        }
    });
  };

  const handleToggleFolderExpand = (folderId: string) => {
      setExpandedFolderIds(prev => 
          prev.includes(folderId) 
              ? prev.filter(id => id !== folderId) 
              : [...prev, folderId]
      );
  };

  const handleRenameNote = (id: string) => {
    const note = notes.find(n => n.id === id);
    if (!note) return;
    setInputModal({
        isOpen: true,
        title: 'Rename Note',
        value: note.title,
        onConfirm: async (newName) => {
            if (newName && newName !== note.title) {
                await handleUpdateNote(id, { title: newName });
            }
            setInputModal({ isOpen: false, title: '', value: '', onConfirm: () => {} });
        }
    });
  };

  const handleRenameFolder = (id: string) => {
    const folder = folders.find(f => f.id === id);
    if (!folder) return;

    setInputModal({
        isOpen: true,
        title: 'Rename Folder',
        value: folder.name,
        onConfirm: async (newName) => {
            if (newName && newName !== folder.name) {
                const oldPath = getFolderPath(id, folders);
                
                // Simulate new state to calculate new path
                const simulatedFolders = folders.map(f => f.id === id ? { ...f, name: newName } : f);
                const newPath = getFolderPath(id, simulatedFolders);
                
                if (oldPath !== newPath) {
                    queueRename(oldPath, newPath);
                }

                await db.folders.update(id, { name: newName });
            }
            setInputModal({ isOpen: false, title: '', value: '', onConfirm: () => {} });
        }
    });
  };

  const getDescendantFolderIds = (folderId: string, allFolders: Folder[]): string[] => {
      const children = allFolders.filter(f => f.parentId === folderId);
      let ids = children.map(c => c.id);
      children.forEach(c => {
          ids = [...ids, ...getDescendantFolderIds(c.id, allFolders)];
      });
      return ids;
  };

  const handleDeleteFolder = (id: string) => {
    const folder = folders.find(f => f.id === id);
    const name = folder ? folder.name : 'this folder';
    
    setConfirmModal({
        isOpen: true,
        message: `Move folder "${name}" and its contents to trash?`,
        onConfirm: async () => {
            const now = Date.now();
            const descendantIds = getDescendantFolderIds(id, folders);
            const allAffectedFolderIds = [id, ...descendantIds];

            // Update Folders
            await db.folders.bulkUpdate(allAffectedFolderIds.map(fid => ({ key: fid, changes: { deletedAt: now } })));
            
            // Update Notes
            const affectedNotes = notes.filter(n => n.folderId && allAffectedFolderIds.includes(n.folderId));
            await db.notes.bulkUpdate(affectedNotes.map(n => ({ key: n.id, changes: { deletedAt: now, updatedAt: now } })));
            
            // Sync tracking
            affectedNotes.forEach(n => addUnsyncedId(n.id));

            // Close affected panes
            const deletedNoteIds = affectedNotes.map(n => n.id);
            setPanes(prev => prev.map(pid => (pid && deletedNoteIds.includes(pid)) ? null : pid));

            setConfirmModal({ isOpen: false, message: '', onConfirm: () => {} });
        }
    });
  };

  const handleDeleteNote = (id: string) => {
    const noteToDelete = notes.find(n => n.id === id);
    const title = noteToDelete ? noteToDelete.title : 'this note';
    setConfirmModal({
        isOpen: true,
        message: `Move note "${title}" to trash?`,
        onConfirm: async () => {
            const now = Date.now();
            addUnsyncedId(id);
            await db.notes.update(id, { deletedAt: now, updatedAt: now });
            await removeTasksForNote(id);
            setPanes(prev => prev.map(paneId => paneId === id ? VIEW_GRID : paneId));
            setConfirmModal({ isOpen: false, message: '', onConfirm: () => {} });
        }
    });
  };

  const handlePermanentDeleteFolder = async (id: string) => {
      const descendantIds = getDescendantFolderIds(id, folders);
      const allAffectedFolderIds = [id, ...descendantIds];
      
      const newDeletedPaths = [...deletedPaths];
      allAffectedFolderIds.forEach(fid => {
           newDeletedPaths.push(getFolderPath(fid, folders));
      });
      const topPath = getFolderPath(id, folders);
      setDeletedPaths(prev => [...prev, topPath]);
      
      // Delete from DB
      await db.folders.bulkDelete(allAffectedFolderIds);
      const notesToDelete = notes.filter(n => n.folderId && allAffectedFolderIds.includes(n.folderId)).map(n => n.id);
      await db.notes.bulkDelete(notesToDelete);
  };

  const handlePermanentDeleteNote = async (id: string) => {
      const note = notes.find(n => n.id === id);
      if (note) {
          const path = getNotePath(note.title, note.folderId, folders);
          setDeletedPaths(prev => [...prev, path]);
          await db.notes.delete(id);
      }
  };

  const handleRestoreNote = async (id: string) => {
      addUnsyncedId(id);
      await db.notes.update(id, { deletedAt: undefined, updatedAt: Date.now() });
  };

  const handleRestoreFolder = async (id: string) => {
      const descendantIds = getDescendantFolderIds(id, folders);
      const allAffectedFolderIds = [id, ...descendantIds];

      await db.folders.bulkUpdate(allAffectedFolderIds.map(fid => ({ key: fid, changes: { deletedAt: undefined } })));
      
      const affectedNotes = notes.filter(n => n.folderId && allAffectedFolderIds.includes(n.folderId));
      await db.notes.bulkUpdate(affectedNotes.map(n => ({ key: n.id, changes: { deletedAt: undefined, updatedAt: Date.now() } })));
      
      affectedNotes.forEach(n => addUnsyncedId(n.id));
  };

  const handleToggleBookmark = async (id: string) => {
      const note = notes.find(n => n.id === id);
      if (!note) return;
      
      addUnsyncedId(id);
      
      if (note.isBookmarked) {
          await db.notes.update(id, { isBookmarked: false, bookmarkOrder: undefined });
      } else {
          const bookmarkedNotes = notes.filter(n => n.isBookmarked);
          const maxOrder = Math.max(0, ...bookmarkedNotes.map(n => n.bookmarkOrder || 0));
          await db.notes.update(id, { isBookmarked: true, bookmarkOrder: maxOrder + 1 });
      }
  };

  const handleReorderBookmark = async (draggedId: string, targetId: string) => {
      const bookmarked = notes.filter(n => n.isBookmarked).sort((a, b) => (a.bookmarkOrder || 0) - (b.bookmarkOrder || 0));
      const draggedIndex = bookmarked.findIndex(n => n.id === draggedId);
      const targetIndex = bookmarked.findIndex(n => n.id === targetId);

      if (draggedIndex === -1 || targetIndex === -1 || draggedIndex === targetIndex) return;

      const item = bookmarked[draggedIndex];
      const newOrderList = [...bookmarked];
      newOrderList.splice(draggedIndex, 1);
      newOrderList.splice(targetIndex, 0, item);

      // Batch update logic would be ideal here
      await (db as any).transaction('rw', db.notes, async () => {
          await Promise.all(newOrderList.map((n, idx) => {
               return db.notes.update(n.id, { bookmarkOrder: idx });
          }));
      });
  };

  const handleUpdateNote = async (id: string, updates: Partial<Note>) => {
    lastEditTimeRef.current = Date.now();
    const oldNote = notes.find(n => n.id === id);
    if (!oldNote) return;

    // Renaming an empty note to a daily-note date applies the daily
    // template and moves it to the daily folder.
    if (updates.title && updates.title !== oldNote.title && oldNote.content.trim() === ''
        && (updates.content === undefined || updates.content.trim() === '')) {
        const daily = dailyDefaultsFor(updates.title, '');
        if (daily) {
            updates = { ...updates, content: daily.content, folderId: daily.folderId };
        }
    }
    
    // Handle Rename/Move
    if (
        (updates.title && updates.title !== oldNote.title) || 
        (updates.folderId !== undefined && updates.folderId !== oldNote.folderId)
    ) {
            const oldPath = getNotePath(oldNote.title, oldNote.folderId, folders);
            
            const newTitle = updates.title !== undefined ? updates.title : oldNote.title;
            const newFolderId = updates.folderId !== undefined ? updates.folderId : oldNote.folderId;
            const newPath = getNotePath(newTitle, newFolderId, folders);

            if (oldPath !== newPath) {
                queueRename(oldPath, newPath);
            }
    }

    addUnsyncedId(id);

    const updatedNote = { ...oldNote, ...updates, updatedAt: Date.now() };
    await db.notes.update(id, { ...updates, updatedAt: Date.now() });
    if (updates.content !== undefined) {
        // これでエラーが消えます
        await updateTasksForNote(updatedNote);
    }
  };


  const handleMoveNote = (noteId: string, folderId: string | null) => {
      handleUpdateNote(noteId, { folderId });
  };

  const handleMoveFolder = async (folderId: string, parentId: string | null) => {
      if (folderId === parentId) return;
      
      const isDescendant = (parent: string | null, target: string): boolean => {
          if (!parent) return false;
          if (parent === target) return true;
          const pFolder = folders.find(f => f.id === parent);
          return pFolder ? isDescendant(pFolder.parentId, target) : false;
      };

      if (parentId && isDescendant(parentId, folderId)) {
          alert("Cannot move a folder into its own descendant.");
          return;
      }

      const folder = folders.find(f => f.id === folderId);
      if (!folder) return;
      
      const oldPath = getFolderPath(folderId, folders);
      
      const tempFolders = folders.map(f => f.id === folderId ? { ...f, parentId } : f);
      const newPath = getFolderPath(folderId, tempFolders);
      
      if (oldPath !== newPath) {
          queueRename(oldPath, newPath);
      }
      
      await db.folders.update(folderId, { parentId });
  };

  const handleRefactorLinks = async (oldTitle: string, newTitle: string) => {
      if (oldTitle === newTitle) return;
      
      lastEditTimeRef.current = Date.now();
      const regex = new RegExp(`\\[\\[${oldTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\]`, 'g');
      const newLink = `[[${newTitle}]]`;
      
      const notesToUpdate = notes.filter(n => n.content.match(regex));
      
      await (db as any).transaction('rw', db.notes, async () => {
          await Promise.all(notesToUpdate.map(n => {
              addUnsyncedId(n.id);
              return db.notes.update(n.id, {
                  content: n.content.replace(regex, newLink),
                  updatedAt: Date.now()
              });
          }));
      });
  };
  
  const handleLinkClick = async (title: string) => {
      const target = notes.find(n => n.title === title && !n.deletedAt);
      if (target) {
          openNote(target.id);
      } else {
          lastEditTimeRef.current = Date.now();
          const daily = dailyDefaultsFor(title, '');
          const newNote: Note = {
              id: generateId(),
              folderId: daily ? daily.folderId : null,
              title: title,
              content: daily ? daily.content : '',
              isBookmarked: false,
              updatedAt: Date.now(),
              createdAt: Date.now()
          };
          await db.notes.add(newNote);
          await updateTasksForNote(newNote);
          addUnsyncedId(newNote.id);
          openNoteForEditing(newNote.id, 'body');
      }
  };

  const handleMergeNotes = async (sourceId: string, targetId: string, oldSourceTitle: string) => {
      const source = notes.find(n => n.id === sourceId);
      const target = notes.find(n => n.id === targetId);
      if (!source || !target) return;

      lastEditTimeRef.current = Date.now();

      if (oldSourceTitle && oldSourceTitle !== target.title) {
          await handleRefactorLinks(oldSourceTitle, target.title);
      }

      const separator = `\n\n---\n\n`;
      const newContent = target.content + separator + source.content;

      addUnsyncedId(targetId);
      await db.notes.update(targetId, { 
          content: newContent,
          updatedAt: Date.now()
      });

      const now = Date.now();
      addUnsyncedId(sourceId);
      await db.notes.update(sourceId, { deletedAt: now, updatedAt: now });
      
      setPanes(prev => prev.map(p => p === sourceId ? targetId : p));
  };

  const goBack = () => {
      const hist = history[activePaneIndex];
      if (hist && hist.currentIndex > 0) {
          const newIndex = hist.currentIndex - 1;
          const noteId = hist.stack[newIndex];
          const newPanes = [...panes];
          newPanes[activePaneIndex] = noteId;
          setPanes(newPanes);
          setHistory((prev: PaneHistory[]) => {
              const newH = [...prev];
              newH[activePaneIndex] = { ...hist, currentIndex: newIndex };
              return newH;
          });
      }
  };

  const goForward = () => {
      const hist = history[activePaneIndex];
      if (hist && hist.currentIndex < hist.stack.length - 1) {
          const newIndex = hist.currentIndex + 1;
          const noteId = hist.stack[newIndex];
          const newPanes = [...panes];
          newPanes[activePaneIndex] = noteId;
          setPanes(newPanes);
          setHistory((prev: PaneHistory[]) => {
              const newH = [...prev];
              newH[activePaneIndex] = { ...hist, currentIndex: newIndex };
              return newH;
          });
      }
  };

  const toggleSplitView = () => {
    // Opening/closing a pane only re-points the URL; don't push history.
    hashReplaceNextRef.current = true;
    if (panes[1] !== null) {
      setPanes([panes[0], null]);
      setActivePaneIndex(0);
    } else {
      setPanes([panes[0], panes[0]]); 
      setHistory((prev: PaneHistory[]) => {
          const newH = [...prev];
          if (panes[0]) {
            newH[1] = { stack: [panes[0]], currentIndex: 0 };
          } else {
            newH[1] = { stack: [], currentIndex: -1 };
          }
          return newH;
      });
      setActivePaneIndex(1);
    }
  };

  const handleTogglePreview = () => {
     window.dispatchEvent(new Event('rhizonote-toggle-preview'));
  };

  const getNoteById = (id: string | null) => notes.find((n) => n.id === id);

  const canGoBack = history[activePaneIndex]?.currentIndex > 0;
  const canGoForward = history[activePaneIndex]?.currentIndex < (history[activePaneIndex]?.stack.length - 1);

  const startResizingSidebar = (e: React.MouseEvent) => {
      e.preventDefault();
      isResizingSidebar.current = true;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
  };

  const startResizingSplit = (e: React.MouseEvent) => {
      e.preventDefault();
      isResizingSplit.current = true;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
  };

  const stopResizing = () => {
      isResizingSidebar.current = false;
      isResizingSplit.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
  };

  const handleMouseMove = (e: React.MouseEvent) => {
      if (isResizingSidebar.current) {
          const newWidth = e.clientX;
          if (newWidth > 150 && newWidth < 600) {
              setSidebarWidth(newWidth);
          }
      } else if (isResizingSplit.current && panes[1] !== null) {
          const availableWidth = window.innerWidth - (sidebarVisible ? sidebarWidth : 0);
          const relativeX = e.clientX - (sidebarVisible ? sidebarWidth : 0);
          const newRatio = relativeX / availableWidth;
          if (newRatio > 0.2 && newRatio < 0.8) {
              setSplitRatio(newRatio);
          }
      }
  };

  // Previous/next note in the current All Notes order (search + sort),
  // for flipping through cards with arrow keys or swipe. Ends stop.
  const neighborNote = (dir: 1 | -1): Note | null => {
    const currentId = panes[activePaneIndex];
    if (!currentId || currentId === VIEW_GRID) return null;
    const savedRaw = localStorage.getItem('rhizonote_grid_view') || '{}';
    const cache = orderedCacheRef.current;
    let ordered: Note[];
    if (cache && cache.notes === notes && cache.query === gridQuery && cache.savedRaw === savedRaw && cache.publish === showPublishFeature) {
      ordered = cache.ordered;
    } else {
      let saved: any = {};
      try { saved = JSON.parse(savedRaw); } catch { saved = {}; }
      ordered = orderedNotes(notes, { ...saved, search: gridQuery || saved.search || '' }, showPublishFeature);
      orderedCacheRef.current = { notes, query: gridQuery, savedRaw, publish: showPublishFeature, ordered };
    }
    const idx = ordered.findIndex(n => n.id === currentId);
    if (idx < 0) return null;
    return ordered[idx + dir] || null;
  };
  const flipNote = (dir: 1 | -1) => {
    const next = neighborNote(dir);
    if (!next) return;
    setFlipState(prev => ({ noteId: next.id, dir, seq: (prev?.seq || 0) + 1 }));
    (document.activeElement as HTMLElement | null)?.blur?.();
    openNote(next.id);
  };

  // Edge Swipe Handler
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY
    };
    const target = e.target as HTMLElement;
    // List drag handles own the gesture; no sidebar swipe from them.
    if (target.closest('.cm-list-marker, .cm-task-checkbox')) { swipeRef.current = null; return; }
    const cm = target.closest('.cm-editor');
    const editing = target.closest('input, textarea, select') || (cm && !cm.classList.contains('cm-keyboard-closed'));
    swipeRef.current = (!editing && e.touches[0].clientX >= 40 && e.touches[0].clientX <= window.innerWidth - 40)
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY, cancelled: false }
      : null;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (document.body.classList.contains('cm-list-dragging-body')) return;
    const swipe = swipeRef.current;
    if (!swipe || swipe.cancelled || e.touches.length !== 1 || window.innerWidth >= 768) return;
    const dx = e.touches[0].clientX - swipe.x;
    const dy = Math.abs(e.touches[0].clientY - swipe.y);
    if (dy > Math.abs(dx) && dy > 24) { swipe.cancelled = true; setEdgeDrag(null); return; }
    if (Math.abs(dx) < 12) return;
    if (mobileMenuOpen) {
      if (dx < 0) setEdgeDrag({ side: 'left', offset: Math.max(-sidebarWidth, dx) });
    } else if (rightSidebar.open) {
      if (dx > 0) setEdgeDrag({ side: 'right', offset: Math.min(rightSidebar.width, dx) });
    } else if (dx > 0) {
      setEdgeDrag({ side: 'left', offset: Math.min(0, dx - sidebarWidth) });
    } else {
      setEdgeDrag({ side: 'right', offset: Math.max(0, rightSidebar.width + dx) });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
      if (!touchStartRef.current) return;
      const touchEndX = e.changedTouches[0].clientX;
      const touchEndY = e.changedTouches[0].clientY;
      const deltaX = touchEndX - touchStartRef.current.x;
      const deltaY = Math.abs(touchEndY - touchStartRef.current.y);
      if (edgeDrag) {
        if (edgeDrag.side === 'left') setMobileMenuOpen(edgeDrag.offset > -sidebarWidth / 2);
        else setRightSidebar(prev => ({ ...prev, open: edgeDrag.offset < prev.width / 2 }));
        setEdgeDrag(null);
      }
      touchStartRef.current = null;
      swipeRef.current = null;
  };

  const shortcutHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});

  useEffect(() => {
    shortcutHandlerRef.current = (e: KeyboardEvent) => {
        const isMod = e.metaKey || e.ctrlKey;
        // Alt+arrows are note navigation. This handler runs in the capture
        // phase so CodeMirror's Alt+arrow word-movement binding (which
        // preventDefaults) cannot swallow the first press.
        if (e.altKey && e.key === 'ArrowLeft') {
            e.preventDefault();
            e.stopPropagation();
            goBack();
            return;
        }
        if (e.altKey && e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            goForward();
            return;
        }
        // Plain left/right flips through notes in All Notes order, but
        // only when not editing: no editor focus, no input focus.
        if (!isMod && !e.altKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            const target = e.target as HTMLElement | null;
            const editing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || target.closest('.cm-editor'));
            if (!editing && panes[activePaneIndex] && panes[activePaneIndex] !== VIEW_GRID) {
                e.preventDefault();
                flipNote(e.key === 'ArrowRight' ? 1 : -1);
                return;
            }
        }
        // Respect if default was prevented by child components (e.g. Editor Ctrl+[)
        if (e.defaultPrevented) return;

        if (isMod && e.key.toLowerCase() === 'e') {
            e.preventDefault();
            handleTogglePreview();
        }
        if (isMod && e.altKey && e.key.toLowerCase() === 'n') {
            e.preventDefault();
            handleCreateNote();
        }
        if (e.altKey && e.key.toLowerCase() === 'd') {
            e.preventDefault();
            handleOpenDailyNote();
        }
        if (e.altKey && e.key.toLowerCase() === 'r') {
            e.preventDefault();
            handleOpenRandomNote();
        }
        if (e.altKey && e.key.toLowerCase() === 'q') {
            e.preventDefault();
            setQuickMemoOpen(true);
        }
        if (e.altKey && e.key.toLowerCase() === 'g') {
            e.preventDefault();
            handleOpenGridView();
        }
        if (isMod && e.key.toLowerCase() === 's') {
            e.preventDefault(); 
            handleSync();
        }
        if (isMod && e.key === '\\') {
            e.preventDefault();
            setSidebarVisible((prev: boolean) => !prev);
        }
        if (isMod && (e.key === '?' || e.key === '/')) {
            e.preventDefault();
            setShowShortcuts((prev: boolean) => !prev);
        }
        if (e.altKey && e.key.toLowerCase() === 't') {
            e.preventDefault();
            setShowTasks((prev: boolean) => {
                if (prev) {
                    return false;
                }
                return true;
            });
        }
        if (isMod && e.shiftKey && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            toggleZen();
        }
        if (e.key === 'Escape' && zenMode) {
            toggleZen();
        }
        if (isMod && e.shiftKey && e.key.toLowerCase() === 'r') {
            e.preventDefault();
            setRightSidebar(prev => ({ ...prev, open: !prev.open }));
        }
        if (isMod && e.shiftKey && e.key.toLowerCase() === 'v') {
            e.preventDefault();
            toggleSplitView();
        }
        if (isMod && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            setIsCommandPaletteOpen(prev => !prev);
        }
        if (isMod && e.key.toLowerCase() === 'p') {
            e.preventDefault();
            setIsCommandPaletteOpen(prev => !prev);
        }
    };
  }); 

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
        if (shortcutHandlerRef.current) {
            shortcutHandlerRef.current(e);
        }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  const getSortIcon = (field: SortField) => {
      if (sortField !== field) return null;
      return sortDirection === 'asc' ? <ArrowUp size={12} className="ml-1" /> : <ArrowDown size={12} className="ml-1" />;
  };

  const SortButton = ({ field, icon: Icon, label }: { field: SortField, icon: any, label: string }) => (
     <button
        onClick={() => {
            if (sortField === field) {
                setSortDirection((prev: SortDirection) => prev === 'asc' ? 'desc' : 'asc');
            } else {
                setSortField(field);
                setSortDirection(field === 'name' ? 'asc' : 'desc');
            }
        }}
        className={`flex-1 flex items-center justify-center py-2 rounded-md text-sm font-medium transition-colors ${sortField === field ? 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 shadow-sm border border-indigo-200 dark:border-indigo-800' : 'bg-gray-100 dark:bg-slate-950 text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'}`}
        title={`Sort by ${label}`}
     >
        <div className="flex items-center">
            <Icon size={16} className="mr-2"/>
            {label}
            {sortField === field && getSortIcon(field)}
        </div>
     </button>
  );

  const commands: CommandItem[] = useMemo(() => {
    const baseCommands: CommandItem[] = [
        { id: 'new-note', label: 'Create New Note', icon: <Plus size={16}/>, action: handleCreateNote, shortcut: 'Ctrl+Alt+N', group: 'Actions' },
        { id: 'quick-memo', label: 'Quick Memo to Daily', icon: <Plus size={16}/>, action: () => setQuickMemoOpen(true), shortcut: 'Alt+Q', group: 'Actions' },
        { id: 'daily-note', label: 'Open Daily Note', icon: <Calendar size={16}/>, action: handleOpenDailyNote, shortcut: 'Alt+D', group: 'Actions' },
        { id: 'random-note', label: 'Open Random Note', icon: <Shuffle size={16}/>, action: handleOpenRandomNote, shortcut: 'Alt+R', group: 'Actions' },
        { id: 'grid-view', label: 'All Notes (Grid View)', icon: <LayoutGrid size={16}/>, action: handleOpenGridView, shortcut: 'Alt+G', group: 'View' },
        { id: 'toggle-preview', label: 'Toggle Edit/Preview', icon: <Eye size={16}/>, action: handleTogglePreview, shortcut: 'Ctrl+E', group: 'View' },
        { id: 'zen-mode', label: 'Toggle Zen Mode', icon: <Focus size={16}/>, action: toggleZen, shortcut: 'Ctrl+Shift+Z', group: 'View' },
        { id: 'split-view', label: 'Toggle Split View', icon: <Columns size={16}/>, action: toggleSplitView, shortcut: 'Ctrl+Shift+V', group: 'View' },
        { id: 'sync', label: 'Start Sync', icon: <RefreshCw size={16}/>, action: handleSync, shortcut: 'Ctrl+S', group: 'System' },
        { id: 'tasks', label: 'Show Tasks', icon: <CheckSquare size={16}/>, action: () => setShowTasks(true), shortcut: 'Alt+T', group: 'View' },
        { id: 'settings', label: 'Open Settings', icon: <Terminal size={16}/>, action: () => setShowSettings(true), group: 'System' },
        { 
            id: 'export-md', 
            label: 'Export Current Note (Markdown)', 
            icon: <Download size={16}/>, 
            action: () => {
                const current = notes.find(n => n.id === activeNoteId);
                if (current) import('./utils/exportService').then(m => m.exportNoteAsMarkdown(current));
            }, 
            group: 'Export' 
        },
        { 
            id: 'export-html', 
            label: 'Export Current Note (HTML)', 
            icon: <FileJson size={16}/>, 
            action: () => {
                const current = notes.find(n => n.id === activeNoteId);
                if (current) import('./utils/exportService').then(m => m.exportNoteAsHtml(current));
            }, 
            group: 'Export' 
        },
    ];

    const bookmarkCommands: CommandItem[] = notes
        .filter((n: Note) => n.isBookmarked && !n.deletedAt)
        .sort((a: Note, b: Note) => (a.bookmarkOrder || 0) - (b.bookmarkOrder || 0))
        .map((n: Note) => ({
            id: `bookmark-${n.id}`,
            label: n.title,
            icon: <Bookmark size={16} />,
            action: () => openNote(n.id),
            group: 'Bookmarks'
        }));

    // Template Commands
    const templateCommands: CommandItem[] = [];
    if (templateFolderId) {
        const templates = notes.filter(n => n.folderId === templateFolderId && !n.deletedAt);
        templates.forEach(tpl => {
            templateCommands.push({
                id: `insert-template-${tpl.id}`,
                label: `Insert Template: ${tpl.title}`,
                icon: <LayoutTemplate size={16} />,
                group: 'Templates',
                action: () => {
                    const activeNote = notes.find(n => n.id === activeNoteId);
                    const processed = processTemplate(tpl.content, activeNote ? activeNote.title : '');
                    // Dispatch event for Editor to pick up and insert at cursor
                    window.dispatchEvent(new CustomEvent('rhizonote-insert-text', { detail: processed }));
                }
            });
        });
    }

    const visibleBase = window.innerWidth < 768 ? baseCommands.filter(c => c.id !== 'zen-mode' && c.id !== 'split-view') : baseCommands;
    return [...visibleBase, ...templateCommands, ...bookmarkCommands];
  }, [notes, handleCreateNote, handleOpenDailyNote, handleOpenRandomNote, toggleSplitView, handleSync, activeNoteId, templateFolderId]);

  const handleToolbarClick = (e: React.MouseEvent) => {
      const target = e.target as HTMLElement;
      
      // ボタン、入力欄、アイコンなどがクリックされた場合は無視する
      if (
          target.tagName === 'BUTTON' || 
          target.closest('button') || 
          target.tagName === 'INPUT'
      ) {
          return;
      }
      
      // カスタムイベントを発行して、Editor側に通知
      window.dispatchEvent(new Event('rhizonote-scroll-top'));
  }; 

  const renderPaneContent = (paneId: string | null, isActive: boolean, paneIndex: number) => {
      if (paneId === VIEW_GRID) {
          return (
              <GridView
                notes={notes}
                folders={folders}
                onSelectNote={(id, query, lineIndex) => {
                    setHighlightedLine(lineIndex !== undefined ? { noteId: id, lineIndex } : null);
                    openNote(id, query);
                }}
                showPublishFeature={showPublishFeature}
                paneIndex={paneIndex}
                scrollResetSeq={gridResetSeq[paneIndex] || 0}
                searchQuery={gridQuery}
                onSearchQueryChange={setGridQuery}
                onPullSync={handleSync}
              />
          );
      }
      
      const note = getNoteById(paneId);
      if (note) {
          const flipping = flipState && flipState.noteId === note.id && isActive;
          return (
            <div key={flipping ? `flip-${flipState.seq}` : 'pane'} className={`h-full ${flipping ? (flipState.dir === 1 ? 'flip-in-right' : flipState.dir === -1 ? 'flip-in-left' : '') : ''}`}>
            <Editor
                // Remount per note so local/debounced state (incl. related
                // notes) can never leak from the previously shown note.
                key={`${paneIndex}-${note.id}`}
                note={note}
                allNotes={notes}
                folders={folders} 
                onUpdate={handleUpdateNote}
                onLinkClick={handleLinkClick}
                onRefactorLinks={handleRefactorLinks}
                onCreateNoteWithContent={handleCreateSpecificNote}
                onMergeNotes={handleMergeNotes}
                fontSize={fontSize}
                isActive={isActive}
                highlightedLine={highlightedLine}
                searchQuery={pendingSearchQuery?.noteId === paneId ? pendingSearchQuery.query : undefined}
                showPublishFeature={showPublishFeature}
                mode={paneModes[paneIndex]}
                onModeChange={(mode) => setPaneModes(prev => {
                    const next = [...prev];
                    next[paneIndex] = typeof mode === 'function' ? mode(prev[paneIndex]) : mode;
                    return next;
                })}
                focusRequest={focusRequest}
                onOutlineJump={(line) => {
                    const other = paneIndex === 0 ? 1 : 0;
                    if (panes[other] !== note.id) return false;
                    setPaneModes(prev => { const next = [...prev]; next[other] = 'edit'; return next; });
                    setActivePaneIndex(other);
                    setHighlightedLine(null);
                    setTimeout(() => setHighlightedLine({ noteId: note.id, lineIndex: line }), 60);
                    return true;
                }}
                publishSiteUrl={publishSiteUrl}
                onDeleteNote={handleDeleteNote}
                onToggleBookmark={handleToggleBookmark}
                suppressAutoFocus={!!flipping}
                hideRelated={rightSidebar.relatedInSidebar || zenMode}
                zen={zenMode}
                onPullSync={handleSync}
            />
            </div>
          );
      }
      
      return <EmptyState onCreate={handleCreateNote} />;
  };

  return (
    <div 
        className={`app-root ${zenMode ? 'zen-mode' : ''} flex h-screen w-screen overflow-hidden font-sans bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 transition-colors duration-200`}
        onMouseMove={handleMouseMove}
        onMouseUp={stopResizing}
        onMouseLeave={stopResizing}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
    >
      <CommandPalette 
        isOpen={isCommandPaletteOpen} 
        onClose={() => setIsCommandPaletteOpen(false)} 
        commands={commands} 
        notes={notes}
        onSelectNote={(id, query) => {
             setHighlightedLine(null);
             openNote(id, query);
        }}
        onCreateWithTitle={async (title) => { const id = await handleCreateSpecificNote(title, ''); if (id) openNoteForEditing(id, 'body', 'start'); }}
        onQuickMemo={handleQuickMemo}
      />

      {swipeHint && (
        <div className={`fixed top-1/2 -translate-y-1/2 z-[70] pointer-events-none flex items-center gap-1 px-3 py-2 rounded-full bg-black/70 text-white text-sm max-w-[60vw] ${swipeHint.dir === 1 ? 'right-3' : 'left-3'}`}>
          {swipeHint.dir === -1 && <ChevronLeft size={18} />}
          <span className="truncate">{swipeHint.title}</span>
          {swipeHint.dir === 1 && <ChevronRight size={18} />}
        </div>
      )}

      <Sidebar
        dragOffset={edgeDrag?.side === 'left' ? edgeDrag.offset : null}
        backdropProgress={edgeDrag?.side === 'left' ? Math.max(0, Math.min(1, 1 + edgeDrag.offset / sidebarWidth)) : (mobileMenuOpen ? 1 : 0)}
        isOpen={mobileMenuOpen}
        isVisible={sidebarVisible}
        onCloseMobile={() => setMobileMenuOpen(false)}
        notes={notes}
        folders={folders}
        activeNoteId={activeNoteId}
        onSelectNote={(id, query, lineIndex) => {
            setHighlightedLine(lineIndex !== undefined ? { noteId: id, lineIndex } : null);
            openNote(id, query);
        }}
        onCreateNote={handleCreateNote}
        onCreateFolder={handleCreateFolder}
        onDeleteNote={handleDeleteNote}
        onDeleteFolder={handleDeleteFolder}
        onRenameFolder={handleRenameFolder}
        onRenameNote={handleRenameNote}
        onToggleBookmark={handleToggleBookmark}
        onReorderBookmark={handleReorderBookmark}
        onMoveNote={handleMoveNote}
        onMoveFolder={handleMoveFolder}
        sortField={sortField}
        sortDirection={sortDirection}
        width={sidebarWidth}
        onOpenSettings={() => setShowSettings(true)}
        expandedFolderIds={expandedFolderIds}
        onToggleFolderExpand={handleToggleFolderExpand}
        onRestoreNote={handleRestoreNote}
        onRestoreFolder={handleRestoreFolder}
        onPermanentDeleteNote={handlePermanentDeleteNote}
        onPermanentDeleteFolder={handlePermanentDeleteFolder}
        onTitleClick={handleOpenGridView}
        onOpenGrid={handleOpenGridView}
        onOpenDaily={handleOpenDailyNote}
      />

      {sidebarVisible && (
        <div 
            className="w-px bg-gray-200 dark:bg-slate-800 hover:w-1 hover:bg-emerald-500/50 cursor-col-resize transition-all z-20 flex-shrink-0 hidden md:block"
            onMouseDown={startResizingSidebar}
        />
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col h-full min-w-0">
        <div 
            className="app-header h-10 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between px-4 bg-white lg:bg-gray-50 dark:bg-slate-950 lg:dark:bg-slate-900 gap-2 shrink-0 transition-colors duration-200 cursor-pointer"
            onClick={handleToolbarClick}
        >
            {/* Toolbar */}
            <div className="flex items-center gap-2">
                <button
                    onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                    className="md:hidden p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                    <Menu size={18} />
                </button>
                <button
                    onClick={() => setSidebarVisible(!sidebarVisible)}
                    className={`hidden md:block p-1 rounded transition-colors ${!sidebarVisible ? 'text-slate-400 dark:text-slate-600' : 'text-slate-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-700'}`}
                    title="Toggle Sidebar (Cmd/Ctrl + \)"
                >
                    <PanelLeft size={18} />
                </button>
                
                <div className="flex items-center bg-gray-200 dark:bg-slate-800 rounded ml-2">
                    <button 
                        onClick={goBack}
                        disabled={!canGoBack}
                        className={`p-1 rounded-l transition-colors ${canGoBack ? 'text-slate-600 dark:text-slate-300 hover:bg-gray-300 dark:hover:bg-slate-700 cursor-default' : 'text-slate-400 dark:text-slate-600 cursor-default'}`}
                        title="Go Back (Alt + Left)"
                    >
                        <ChevronLeft size={16} />
                    </button>
                    <div className="w-px h-4 bg-gray-300 dark:bg-slate-700"></div>
                    <button 
                        onClick={goForward}
                        disabled={!canGoForward}
                        className={`p-1 rounded-r transition-colors ${canGoForward ? 'text-slate-600 dark:text-slate-300 hover:bg-gray-300 dark:hover:bg-slate-700 cursor-default' : 'text-slate-400 dark:text-slate-600 cursor-default'}`}
                        title="Go Forward (Alt + Right)"
                    >
                        <ChevronRight size={16} />
                    </button>
                </div>

                <button
                    onClick={handleSync}
                    disabled={!dropboxToken && !dropboxRefreshToken || syncStatus === 'syncing'}
                    className={`md:hidden p-1 rounded transition-colors flex items-center justify-center ${syncStatus === 'error' ? 'text-red-500' : syncStatus === 'success' ? 'text-green-500' : 'text-slate-500 dark:text-slate-400'}`}
                    title="Sync"
                >
                    {syncStatus === 'syncing' ? <RefreshCw size={18} className="animate-spin" /> : syncStatus === 'success' ? <Check size={18} /> : syncStatus === 'error' ? <AlertCircle size={18} /> : <RefreshCw size={18} />}
                </button>

                {/* Hide these on Mobile, Show on Desktop */}
                <div className="hidden md:flex items-center">
                    <button
                        onClick={handleOpenGridView}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors ml-1"
                        title="All Notes Grid (Alt + G)"
                    >
                        <LayoutGrid size={18} />
                    </button>

                    <button
                        onClick={handleOpenDailyNote}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors ml-1"
                        title="Open Today's Note (Alt + D)"
                    >
                        <Calendar size={18} />
                    </button>

                    <button
                        onClick={() => setShowTasks(true)}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors ml-1"
                        title="Task List (Alt + T)"
                    >
                        <CheckSquare size={18} />
                    </button>

                    <button
                        onClick={handleOpenRandomNote}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors ml-1"
                        title="Open Random Note (Alt + R)"
                    >
                        <Shuffle size={18} />
                    </button>

                    <button
                        onClick={() => setIsCommandPaletteOpen(true)}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors ml-1"
                        title="Command Palette (Ctrl/Cmd + P)"
                    >
                        <Command size={18} />
                    </button>

                    <button
                        onClick={handleCreateNote}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors ml-1"
                        title="Create New Note (Ctrl/Cmd + Alt + N)"
                    >
                        <Plus size={18} />
                    </button>

                    <button
                        onClick={handleSync}
                        disabled={!dropboxToken && !dropboxRefreshToken || syncStatus === 'syncing'}
                        className={`p-1 rounded transition-colors ml-1 flex items-center justify-center 
                            ${(!dropboxToken && !dropboxRefreshToken)
                                ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed' 
                                : syncStatus === 'error'
                                    ? 'text-red-500 hover:bg-red-100 dark:hover:bg-red-900/20'
                                    : syncStatus === 'success'
                                        ? 'text-green-500 hover:bg-green-100 dark:hover:bg-green-900/20'
                                        : 'text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-gray-200 dark:hover:bg-slate-700'
                            }`}
                        title={
                            (!dropboxToken && !dropboxRefreshToken)
                            ? "Dropbox Not Connected" 
                            : syncStatus === 'syncing' 
                                ? "Syncing..." 
                                : syncStatus === 'error'
                                    ? "Sync Failed (Click to retry)"
                                    : "Sync to Dropbox (Ctrl/Cmd + S)"
                        }
                    >
                        {syncStatus === 'syncing' ? (
                            <RefreshCw size={18} className="animate-spin" />
                        ) : syncStatus === 'success' ? (
                            <Check size={18} />
                        ) : syncStatus === 'error' ? (
                            <AlertCircle size={18} />
                        ) : (
                            <RefreshCw size={18} />
                        )}
                    </button>
                </div>
            </div>
            
            <div className="flex items-center gap-2">
                <button
                    onClick={toggleSplitView}
                    className="hidden md:block p-1 text-slate-500 dark:text-slate-400 hover:bg-gray-200 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white rounded transition-colors"
                    title={panes[1] !== null ? "Close Split Pane" : "Split Pane"}
                >
                    {panes[1] !== null ? <Minimize2 size={16} /> : <Columns size={16} />}
                </button>
                <button
                    onClick={() => setRightSidebar(prev => ({ ...prev, open: !prev.open }))}
                    className={`p-1 rounded transition-colors hover:bg-gray-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white`}
                    title="Right Sidebar (Ctrl+Shift+R)"
                >
                    <PanelRight size={16} />
                </button>
            </div>
        </div>

        <div className="flex-1 flex overflow-hidden relative">
          <div 
            className={`flex flex-col min-w-0 transition-colors duration-200 ${activePaneIndex === 0 ? 'ring-1 ring-inset ring-indigo-500/30 z-10' : ''}`}
            onClick={() => { if (activePaneIndex !== 0) hashReplaceNextRef.current = true; setActivePaneIndex(0); }}
            style={{ flex: panes[1] !== null ? splitRatio : 1 }}
          >
            <div className="flex flex-col h-full">
                {renderPaneContent(panes[0], activePaneIndex === 0, 0)}
            </div>
          </div>

          {panes[1] !== null && (
               <div 
                   className="w-px bg-gray-200 dark:bg-slate-800 hover:w-1 hover:bg-emerald-500/50 cursor-col-resize transition-all z-20 flex-shrink-0"
                   onMouseDown={startResizingSplit}
               />
          )}

          {panes[1] !== null && (
             <div 
                className={`flex flex-col min-w-0 transition-colors duration-200 ${activePaneIndex === 1 ? 'ring-1 ring-inset ring-indigo-500/30 z-10' : ''}`}
                onClick={() => { if (activePaneIndex !== 1) hashReplaceNextRef.current = true; setActivePaneIndex(1); }}
                style={{ flex: 1 - splitRatio }}
             >
                <div className="flex flex-col h-full">
                    {renderPaneContent(panes[1], activePaneIndex === 1, 1)}
                </div>
             </div>
          )}
        </div>
      </div>

          {!zenMode && (rightSidebar.open || edgeDrag?.side === 'right') && (
            <>
            <div className="md:hidden fixed inset-0 z-[75]" style={{
              backgroundColor: `rgba(0,0,0,${0.5 * (edgeDrag?.side === 'right' ? Math.max(0, Math.min(1, 1 - edgeDrag.offset / rightSidebar.width)) : 1)})`,
              backdropFilter: `blur(${4 * (edgeDrag?.side === 'right' ? Math.max(0, Math.min(1, 1 - edgeDrag.offset / rightSidebar.width)) : 1)}px)`,
              WebkitBackdropFilter: `blur(${4 * (edgeDrag?.side === 'right' ? Math.max(0, Math.min(1, 1 - edgeDrag.offset / rightSidebar.width)) : 1)}px)`,
              transition: edgeDrag?.side === 'right' ? 'none' : 'background-color 300ms, backdrop-filter 300ms',
            }} onClick={() => setRightSidebar(prev => ({ ...prev, open: false }))} />
            <RightSidebar
              settings={rightSidebar}
              onSettings={setRightSidebar}
              notes={notes}
              activeNote={getNoteById(panes[activePaneIndex]) || null}
              dailyTitles={new Set(notes.filter(n => !n.deletedAt && /^\d{4}-\d{2}-\d{2}$/.test(n.title)).map(n => n.title))}
              onOpenDaily={(date) => { handleOpenDailyDate(date); if (window.innerWidth < 768) setRightSidebar(prev => ({ ...prev, open: false })); }}
              onQuickMemo={handleQuickMemo}
              onLinkTitle={(title) => { handleLinkClick(title); if (window.innerWidth < 768) setRightSidebar(prev => ({ ...prev, open: false })); }}
              onOpenNote={(id, line) => { if (line !== undefined) setHighlightedLine({ noteId: id, lineIndex: line }); openNote(id); if (window.innerWidth < 768) setRightSidebar(prev => ({ ...prev, open: false })); }}
              onJumpLine={(line) => {
                const id = panes[activePaneIndex];
                if (!id) return;
                setPaneModes(prev => { const next = [...prev]; next[activePaneIndex] = 'edit'; return next; });
                setHighlightedLine(null);
                setTimeout(() => setHighlightedLine({ noteId: id, lineIndex: line }), 60);
                if (window.innerWidth < 768) setRightSidebar(prev => ({ ...prev, open: false }));
              }}
              dragOffset={edgeDrag?.side === 'right' ? edgeDrag.offset : null}
              onMoveOutline={(content) => {
                const id = panes[activePaneIndex];
                if (id) handleUpdateNote(id, { content });
              }}
            />
            </>
          )}

      <button
        onClick={() => window.dispatchEvent(new Event('rhizonote-scroll-top'))}
        className="mobile-scrolltop md:hidden fixed right-4 z-30 w-10 h-10 flex items-center justify-center rounded-full bg-[#faf6ec]/90 dark:bg-[#1a2016]/90 border border-[#e3d9c2] dark:border-slate-700 text-slate-500 dark:text-slate-300 shadow"
        style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 64px)' }}
        title="Scroll to top"
      >
        <ArrowUp size={20} />
      </button>

      {/* Mobile Bottom Toolbar */}
      <div
        className="mobile-footer md:hidden fixed left-0 right-0 bottom-0 z-30 flex items-end justify-around px-2 pt-1.5 border-t border-[#e3d9c2] dark:border-slate-800 bg-[#faf6ec] dark:bg-[#1a2016]"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 6px)' }}
      >
        {[
          { icon: <LayoutGrid size={22} strokeWidth={1.5} />, label: 'ノート', action: handleOpenGridView },
          { icon: <Calendar size={22} strokeWidth={1.5} />, label: '今日', action: handleOpenDailyNote },
        ].map(b => (
          <button key={b.label} onClick={b.action} className="flex flex-col items-center gap-0.5 w-16 py-1 text-slate-500 dark:text-slate-400 active:text-[#4c7036] dark:active:text-[#96c188]">
            {b.icon}
          </button>
        ))}
        <button
            onClick={() => handleCreateNote()}
            className="flex flex-col items-center gap-0.5 w-16 py-1 text-slate-500 dark:text-slate-400 active:text-[#4c7036] dark:active:text-[#96c188]"
            title="New Note"
        >
            <Plus size={22} strokeWidth={1.5} />
        </button>
        {[
          { icon: <Shuffle size={22} strokeWidth={1.5} />, label: 'ランダム', action: handleOpenRandomNote },
          { icon: <Command size={22} strokeWidth={1.5} />, label: 'コマンド', action: () => setIsCommandPaletteOpen(true) },
        ].map(b => (
          <button key={b.label} onClick={b.action} className="flex flex-col items-center gap-0.5 w-16 py-1 text-slate-500 dark:text-slate-400 active:text-[#4c7036] dark:active:text-[#96c188]">
            {b.icon}
          </button>
        ))}
      </div>

      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setShowSettings(false)}></div>
            <div className="relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl shadow-2xl w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-6">
                <div className="flex items-center justify-between border-b border-gray-200 dark:border-slate-800 pb-4">
                    <h2 className="text-xl font-bold text-gray-900 dark:text-slate-100">Settings</h2>
                    <button onClick={() => setShowSettings(false)} className="text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-white">
                        <X size={20} />
                    </button>
                </div>
                
                <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <ArrowDownAz size={16} />
                        <span>Note Sorting</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        <SortButton field="updated" icon={Clock} label="Updated" />
                        <SortButton field="created" icon={Calendar} label="Created" />
                        <SortButton field="name" icon={ArrowDownAz} label="Name" />
                    </div>
                </div>

                <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <Monitor size={16} />
                        <span>Theme</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 bg-gray-100 dark:bg-slate-950 p-1 rounded-lg">
                        <button
                            onClick={() => setTheme('rhizoroji')}
                            className={`flex items-center justify-center gap-2 py-2 rounded-md text-sm font-medium transition-colors ${
                                theme === 'rhizoroji'
                                ? 'bg-[#fffdf6] text-[#4c7036] shadow-sm border border-[#cfc5a6]'
                                : 'text-gray-500 hover:text-gray-900 dark:text-slate-500 dark:hover:text-slate-300'
                            }`}
                        >
                            <Sun size={16} /> Light
                        </button>
                        <button
                            onClick={() => setTheme('rhizoroji-dark')}
                            className={`flex items-center justify-center gap-2 py-2 rounded-md text-sm font-medium transition-colors ${
                                theme === 'rhizoroji-dark'
                                ? 'bg-[#232b1d] text-[#b5d6a4] shadow-sm border border-[#4c5a3a]'
                                : 'text-gray-500 hover:text-gray-900 dark:text-slate-500 dark:hover:text-slate-300'
                            }`}
                        >
                            <Moon size={16} /> Dark
                        </button>
                    </div>
                </div>

                <div className="space-y-3">
                    <div className="flex items-center justify-between text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <div className="flex items-center gap-2">
                            <Type size={16} />
                            <span>Font Size</span>
                        </div>
                        <span className="text-indigo-600 dark:text-indigo-400">{fontSize}px</span>
                    </div>
                    <div className="flex items-center gap-4">
                        <span className="text-xs text-gray-500">A</span>
                        <input 
                            type="range" 
                            min="12" 
                            max="24" 
                            step="1"
                            value={fontSize}
                            onChange={(e) => setFontSize(parseInt(e.target.value))}
                            className="flex-1 h-2 bg-gray-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                        />
                        <span className="text-lg text-gray-500">A</span>
                    </div>
                </div>

                <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <Type size={16} />
                        <span>Font</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        {FONT_OPTIONS.map(opt => (
                            <button
                                key={opt.id}
                                onClick={() => setFontFamily(opt.id)}
                                style={{ fontFamily: opt.stack }}
                                className={`py-2 px-2 rounded-md text-sm transition-colors text-left ${
                                    fontFamily === opt.id
                                    ? 'bg-indigo-100 dark:bg-slate-800 text-indigo-700 dark:text-white shadow-sm'
                                    : 'bg-gray-100 dark:bg-slate-950 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200'
                                }`}
                            >
                                {opt.label}
                                <span className="block text-xs opacity-70">あいうえお ABC 123</span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="space-y-3 pt-4 border-t border-gray-200 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                            <RefreshCw size={16} />
                            <span>Auto-Sync</span>
                        </div>
                        <button
                            onClick={() => setAutoSync(!autoSync)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                                autoSync ? 'bg-indigo-600' : 'bg-gray-300 dark:bg-slate-700'
                            }`}
                        >
                            <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                    autoSync ? 'translate-x-6' : 'translate-x-1'
                                }`}
                            />
                        </button>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        Automatically sync when page becomes active and every 5 minutes
                    </p>
                </div>

                <div className="space-y-3 pt-4 border-t border-gray-200 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                            <Globe size={16} />
                            <span>Publishing Feature</span>
                        </div>
                        <button
                            onClick={() => setShowPublishFeature(!showPublishFeature)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                                showPublishFeature ? 'bg-indigo-600' : 'bg-gray-300 dark:bg-slate-700'
                            }`}
                        >
                            <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                    showPublishFeature ? 'translate-x-6' : 'translate-x-1'
                                }`}
                            />
                        </button>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        Show publish toggle for notes (for public website generation)
                    </p>
                    {showPublishFeature && (
                        <div className="space-y-1">
                            <label className="text-xs text-slate-500 dark:text-slate-400">Published Site URL</label>
                            <input
                                type="url"
                                value={publishSiteUrl}
                                onChange={(e) => setPublishSiteUrl(e.target.value)}
                                placeholder="https://example.github.io/rhizoroji/"
                                className="w-full bg-gray-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 rounded p-2 text-sm border border-gray-300 dark:border-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                            <p className="text-[10px] text-slate-500">Published notes link to {'<site>/<note-id>.html'}.</p>
                        </div>
                    )}
                </div>

                 <div className="space-y-4 pt-4 border-t border-gray-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <LayoutTemplate size={16} />
                        <span>Templates</span>
                    </div>
                    
                    <div className="space-y-1">
                        <label className="text-xs text-slate-500 dark:text-slate-400">Templates Folder</label>
                        <select 
                            value={templateFolderId}
                            onChange={(e) => {
                                setTemplateFolderId(e.target.value);
                                if (e.target.value === '') setDefaultNewNoteTemplateId('');
                            }}
                            className="w-full bg-gray-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 rounded p-2 text-sm border border-gray-300 dark:border-slate-800 focus:border-indigo-500 focus:outline-none appearance-none"
                        >
                            <option value="">None</option>
                            {folders.filter((f: Folder) => !f.deletedAt).map((f: Folder) => (
                                <option key={f.id} value={f.id}>{f.name}</option>
                            ))}
                        </select>
                         <p className="text-[10px] text-slate-500">Notes in this folder can be used as templates.</p>
                    </div>

                    {templateFolderId && (
                        <div className="space-y-1">
                            <label className="text-xs text-slate-500 dark:text-slate-400">Default New Note Template</label>
                            <select 
                                value={defaultNewNoteTemplateId}
                                onChange={(e) => setDefaultNewNoteTemplateId(e.target.value)}
                                className="w-full bg-gray-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 rounded p-2 text-sm border border-gray-300 dark:border-slate-800 focus:border-indigo-500 focus:outline-none appearance-none"
                            >
                                <option value="">None</option>
                                {notes.filter(n => n.folderId === templateFolderId && !n.deletedAt).map(n => (
                                    <option key={n.id} value={n.id}>{n.title}</option>
                                ))}
                            </select>
                        </div>
                    )}
                    
                     <div className="bg-gray-100 dark:bg-slate-950 p-2 rounded text-[10px] text-slate-500 font-mono leading-relaxed">
                        Variables: {'{{date}}'}, {'{{time}}'}, {'{{title}}'}<br/>
                        Custom Date: {'{{date:YYYY-MM-DD}}'}<br/>
                        Offset: {'{{date+1d:YYYY-MM-DD}}'}
                    </div>
                </div>

                <div className="space-y-4 pt-4 border-t border-gray-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <Calendar size={16} />
                        <span>Daily Notes</span>
                    </div>
                    
                    <div className="space-y-1">
                        <label className="text-xs text-slate-500 dark:text-slate-400">Date Format</label>
                        <input 
                            type="text" 
                            value={dailyNoteFormat} 
                            onChange={(e) => setDailyNoteFormat(e.target.value)}
                            className="w-full bg-gray-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 rounded p-2 text-sm border border-gray-300 dark:border-slate-800 focus:border-indigo-500 focus:outline-none"
                            placeholder="YYYY-MM-DD"
                        />
                        <p className="text-[10px] text-slate-500">Available tokens: YYYY, MM, DD, ddd, dddd</p>
                    </div>

                    <div className="space-y-1">
                        <label className="text-xs text-slate-500 dark:text-slate-400">Folder Location</label>
                        <select 
                            value={dailyNoteFolderId}
                            onChange={(e) => setDailyNoteFolderId(e.target.value)}
                            className="w-full bg-gray-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 rounded p-2 text-sm border border-gray-300 dark:border-slate-800 focus:border-indigo-500 focus:outline-none appearance-none"
                        >
                            <option value="">Root (No Folder)</option>
                            {folders.filter((f: Folder) => !f.deletedAt).map((f: Folder) => (
                                <option key={f.id} value={f.id}>{f.name}</option>
                            ))}
                        </select>
                    </div>

                    <div className="space-y-1">
                        <label className="text-xs text-slate-500 dark:text-slate-400">Template</label>
                        <textarea 
                            value={dailyNoteTemplate}
                            onChange={(e) => setDailyNoteTemplate(e.target.value)}
                            className="w-full h-24 bg-gray-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 rounded p-2 text-sm border border-gray-300 dark:border-slate-800 focus:border-indigo-500 focus:outline-none font-mono"
                            placeholder="# {{title}}"
                        />
                    </div>
                </div>

                <div className="space-y-3 pt-4 border-t border-gray-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <RefreshCw size={16} className={syncStatus === 'syncing' ? 'animate-spin' : ''} />
                        <span>Dropbox Sync</span>
                    </div>
                    <div className="bg-gray-100 dark:bg-slate-950 p-3 rounded-lg space-y-3">
                        {!dropboxToken && !dropboxRefreshToken ? (
                            <button
                                onClick={handleConnectDropbox}
                                className="w-full py-2 bg-[#0061FE] hover:bg-[#0057e5] text-white rounded-md font-medium text-sm flex items-center justify-center gap-2 transition-colors"
                            >
                                <RefreshCw size={16} /> Connect Dropbox
                            </button>
                        ) : (
                            <>
                                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                                    <span className="text-green-600 dark:text-green-400 font-medium">Connected</span>
                                    <button onClick={handleDisconnectDropbox} className="hover:text-red-500 transition-colors flex items-center gap-1">
                                        <LogOut size={12} /> Disconnect
                                    </button>
                                </div>
                                
                                <button 
                                    onClick={handleSync}
                                    disabled={syncStatus === 'syncing'}
                                    className="w-full flex items-center justify-center gap-2 py-2 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-200 dark:hover:bg-indigo-900/50 rounded-md text-xs font-medium transition-colors"
                                    title="Smart Sync (Upload & Download changes)"
                                >
                                    <RefreshCw size={14} className={syncStatus === 'syncing' ? 'animate-spin' : ''} /> Sync Now
                                </button>
                                
                                {syncMessage && (
                                    <div className={`text-xs text-center ${syncStatus === 'error' ? 'text-red-500' : 'text-slate-500'}`}>
                                        {syncMessage}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>

                <div className="space-y-3 pt-4 border-t border-gray-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-slate-300">
                        <Download size={16} />
                        <span>Data Management</span>
                    </div>
                    <div className="bg-gray-100 dark:bg-slate-950 p-3 rounded-lg space-y-3">
                        <button 
                            onClick={() => import('./utils/exportService').then(m => m.exportAllAsZip(notes, folders))}
                            className="w-full flex items-center justify-center gap-2 py-2 bg-white dark:bg-slate-800 border border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-md text-xs font-medium transition-colors"
                        >
                            <Download size={14} /> Export All Data (ZIP)
                        </button>

                        <div className="pt-2 border-t border-gray-200 dark:border-slate-800">
                            <button 
                                onClick={handleDeleteAllData}
                                className="w-full flex items-center justify-center gap-2 py-2 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 rounded-md text-xs font-medium transition-colors"
                            >
                                <Trash size={14} /> Delete All Data
                            </button>
                            <p className="text-[10px] text-center text-slate-400 mt-1">
                                Caution: This action cannot be undone.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
      )}

      {showShortcuts && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
           <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setShowShortcuts(false)}></div>
           <div className="relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col overflow-hidden">
                <div className="flex items-center justify-between border-b border-gray-200 dark:border-slate-800 p-4 shrink-0 bg-white dark:bg-slate-900 z-10">
                    <div className="flex items-center gap-2">
                        <Keyboard size={20} className="text-indigo-600 dark:text-indigo-400" />
                        <h2 className="text-xl font-bold text-gray-900 dark:text-slate-100">Keyboard Shortcuts</h2>
                    </div>
                    <button onClick={() => setShowShortcuts(false)} className="text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-white">
                        <X size={20} />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-3">
                     <ShortcutRow keys={['Ctrl', 'P']} description="Open Command Palette" />
                     <ShortcutRow keys={['Ctrl', 'Alt', 'N']} description="Create New Note" />
                     <ShortcutRow keys={['Ctrl', 'E']} description="Toggle Edit/Preview" />
                     <ShortcutRow keys={['Ctrl', 'F']} description="Find in Note" />
                     <ShortcutRow keys={['Ctrl', 'H']} description="Replace in Note" />
                     <ShortcutRow keys={['Ctrl', 'S']} description="Sync to Dropbox" />
                     <ShortcutRow keys={['Ctrl', '\\']} description="Toggle Sidebar" />
                     <ShortcutRow keys={['Ctrl', 'Shift', 'V']} description="Toggle Split View" />
                     <ShortcutRow keys={['Ctrl', 'Shift', 'Z']} description="Toggle Zen Mode" />
                     <ShortcutRow keys={['Ctrl', '?']} description="Show Shortcuts" />
                     <ShortcutRow keys={['Alt', 'G']} description="Open Grid View" />
                     <ShortcutRow keys={['Alt', 'D']} description="Open Daily Note" />
                     <ShortcutRow keys={['Alt', 'T']} description="Toggle Task List" />
                     <ShortcutRow keys={['Alt', 'R']} description="Open Random Note" />
                     <ShortcutRow keys={['Ctrl', 'K']} description="Open Command Palette" />
                     <ShortcutRow keys={['Alt', '←']} description="Go Back" />
                     <ShortcutRow keys={['Alt', '→']} description="Go Forward" />
                     <ShortcutRow keys={['Ctrl', 'B']} description="Bold Selection" />
                     <ShortcutRow keys={['Ctrl', 'I']} description="Italic Selection" />
                     <ShortcutRow keys={['Ctrl', '[']} description="Wrap Selection in WikiLink" />
                     <ShortcutRow keys={['Ctrl', 'Shift', 'E']} description="Extract Selection to New Note" />
                     <ShortcutRow keys={['Ctrl', 'Shift', 'C']} description="Cycle List / Checkbox / Done" />
                     <ShortcutRow keys={['Ctrl', '↑']} description="Move Line Up" />
                     <ShortcutRow keys={['Ctrl', '↓']} description="Move Line Down" />
                     <ShortcutRow keys={['Alt', '↑']} description="Move Block Up (with Children)" />
                     <ShortcutRow keys={['Alt', '↓']} description="Move Block Down (with Children)" />
                     <ShortcutRow keys={['Ctrl', '.']} description="Fold / Unfold Section or List Item" />
                     <ShortcutRow keys={['Ctrl', '←']} description="Fold Parent Block" />
                     <ShortcutRow keys={['Ctrl', 'Enter']} description="Complete Task / Uncomplete" />
                     <ShortcutRow keys={['Ctrl', 'M']} description="Merge Selected Lines into One Paragraph" />
                     <ShortcutRow keys={['Tab']} description="Indent (Shift+Tab to Outdent)" />
                     <ShortcutRow keys={['[[']} description="Trigger Link Autocomplete" />
                </div>
           </div>
        </div>
      )}
      
      {quickMemoOpen && (
        <div className="fixed inset-0 z-[80] flex items-start justify-center p-4 pt-[15vh]">
          <div className="absolute inset-0 bg-black/50" onClick={() => setQuickMemoOpen(false)} />
          <div className="relative bg-[#faf6ec] dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl shadow-2xl w-full max-w-lg p-4">
            <div className="text-sm font-bold mb-2">クイックメモ（今日のデイリーへ）</div>
            <textarea
              autoFocus
              value={quickMemoText}
              onChange={(e) => setQuickMemoText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && quickMemoText.trim()) {
                  handleQuickMemo(quickMemoText.trim());
                  setQuickMemoText('');
                  setQuickMemoOpen(false);
                }
                if (e.key === 'Escape') setQuickMemoOpen(false);
              }}
              rows={3}
              className="w-full text-base md:text-sm rounded border border-gray-300 dark:border-slate-700 bg-transparent p-2 focus:outline-none focus:border-emerald-600"
            />
            <div className="flex justify-end gap-2 mt-2">
              <button className="px-3 py-1 text-sm rounded border border-gray-300 dark:border-slate-700" onClick={() => setQuickMemoOpen(false)}>キャンセル</button>
              <button className="px-3 py-1 text-sm rounded bg-[#4c7036] dark:bg-[#96c188] text-white dark:text-[#1a2016]" onClick={() => { if (quickMemoText.trim()) { handleQuickMemo(quickMemoText.trim()); setQuickMemoText(''); setQuickMemoOpen(false); } }}>追記 (Ctrl+Enter)</button>
            </div>
          </div>
        </div>
      )}

      {showTasks && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
             <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={handleCloseTasks}></div>
             <div className="relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col">
                 <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-slate-800 shrink-0">
                     <div className="flex items-center gap-2">
                         <CheckSquare size={20} className="text-indigo-600 dark:text-indigo-400" />
                         <h2 className="text-xl font-bold text-gray-900 dark:text-slate-100">All Tasks</h2>
                     </div>
                     <div className="flex items-center gap-3">
                        <div className="hidden sm:flex items-center gap-2 text-[10px] text-slate-400 mr-2">
                            <span className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-gray-200 dark:border-slate-700">Space</span> to toggle
                            <span className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-gray-200 dark:border-slate-700">Enter</span> to open
                            <span className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-gray-200 dark:border-slate-700">Esc</span> to close
                        </div>
                        <button onClick={handleCloseTasks} className="text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-white">
                            <X size={20} />
                        </button>
                     </div>
                 </div>
                 <div className="flex-1 overflow-y-auto p-4 space-y-6" ref={taskListRef}>
                     {(() => {
                         // visibleFlatTasks (フラットな配列) をノートごとにグループ化して、
                         // 以前の visibleNoteTasks と同じ構造 ({ note, tasks: [] }) を作ります
                         const grouped = new Map<string, { note: Note, tasks: any[] }>();
                         
                         visibleFlatTasks.forEach(({ note, task }) => {
                             if (!grouped.has(note.id)) {
                                 grouped.set(note.id, { note, tasks: [] });
                             }
                             grouped.get(note.id)!.tasks.push(task);
                         });
                         
                         const visibleNoteTasks = Array.from(grouped.values());

                         if (visibleNoteTasks.length === 0) {
                             return (
                                 <div className="text-center text-slate-500 dark:text-slate-500 py-8">
                                     No pending tasks found.
                                     <br/><span className="text-xs">Completed tasks are hidden.</span>
                                 </div>
                             );
                         }

                         let globalTaskIndex = 0;

                         return visibleNoteTasks.map(({ note, tasks }) => (
                             <div key={note.id} className="space-y-2">
                                 <div 
                                    className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-2 cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                                    onClick={() => {
                                        setHighlightedLine(null);
                                        openNote(note.id);
                                        handleCloseTasks();
                                    }}
                                 >
                                    <FileText size={12} />
                                    {note.title}
                                 </div>
                                 <div className="pl-4 space-y-1">
                                     {tasks.map((task) => {
                                         const isSelected = globalTaskIndex === taskSelectedIndex;
                                         globalTaskIndex++; // Increment for next task

                                         return (
                                             <div 
                                                key={`${note.id}-${task.lineIndex}`} 
                                                className={`flex items-center gap-3 p-2 rounded-md group transition-all duration-200
                                                    ${isSelected 
                                                        ? 'bg-indigo-50 dark:bg-indigo-900/20 shadow-sm border-l-4 border-indigo-500' 
                                                        : 'border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50'
                                                    }
                                                    ${task.isChecked ? 'opacity-50' : ''}
                                                `}
                                                data-selected={isSelected}
                                                onClick={() => setTaskSelectedIndex(globalTaskIndex - 1)} // Allow click selection
                                             >
                                                 <input 
                                                    type="checkbox" 
                                                    checked={task.isChecked} 
                                                    onChange={() => handleToggleTaskFromModal(note.id, task.lineIndex, task.isChecked)}
                                                    className="rounded border-gray-400 dark:border-slate-600 bg-transparent transform scale-110 cursor-pointer"
                                                 />
                                                 <div 
                                                    className="flex-1 cursor-pointer"
                                                    onClick={() => {
                                                        setHighlightedLine({ noteId: note.id, lineIndex: task.lineIndex });
                                                        openNote(note.id);
                                                        handleCloseTasks();
                                                    }}
                                                 >
                                                     <span 
                                                        className={`text-sm text-slate-700 dark:text-slate-300 ${task.isChecked ? 'line-through' : ''}`}
                                                        dangerouslySetInnerHTML={{ 
                                                            __html: task.content
                                                                .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
                                                                .replace(/\*(.*?)\*/g, '<i>$1</i>')
                                                                .replace(/`([^`]+)`/g, '<code class="bg-gray-100 dark:bg-slate-800 px-1 rounded text-xs">$1</code>')
                                                                .replace(/\[\[(.*?)\]\]/g, '<span class="text-indigo-600 dark:text-indigo-400 underline">$1</span>')
                                                        }}
                                                     />
                                                 </div>
                                                 <div className={`hidden sm:block text-[10px] text-slate-400 font-mono self-center transition-opacity ${isSelected ? 'opacity-100' : 'opacity-0'}`}>
                                                     ↩
                                                 </div>
                                             </div>
                                         );
                                     })}
                                 </div>
                             </div>
                         ));
                     })()}
                 </div>
             </div>
          </div>
      )}

      {confirmModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setConfirmModal({ isOpen: false, message: '', onConfirm: () => {} })}></div>
            <div className="relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-6 max-w-sm w-full">
                <h3 className="text-lg font-bold mb-2 text-slate-900 dark:text-slate-100">Confirm Action</h3>
                <p className="text-slate-600 dark:text-slate-300 mb-6">{confirmModal.message}</p>
                <div className="flex justify-end gap-2">
                    <button 
                        onClick={() => setConfirmModal({ isOpen: false, message: '', onConfirm: () => {} })}
                        className="px-4 py-2 text-slate-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded transition-colors"
                    >
                        Cancel
                    </button>
                    <button 
                        onClick={confirmModal.onConfirm}
                        className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded transition-colors"
                    >
                        Confirm
                    </button>
                </div>
            </div>
        </div>
      )}

      {inputModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setInputModal({ isOpen: false, title: '', value: '', onConfirm: () => {} })}></div>
            <div className="relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-6 max-w-sm w-full">
                <h3 className="text-lg font-bold mb-4 text-slate-900 dark:text-slate-100">{inputModal.title}</h3>
                <input
                    autoFocus
                    type="text"
                    className="w-full bg-gray-100 dark:bg-slate-950 border border-gray-300 dark:border-slate-800 rounded p-2 mb-6 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                    value={inputModal.value}
                    onChange={(e) => setInputModal((prev: InputModalState) => ({ ...prev, value: e.target.value }))}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') inputModal.onConfirm(inputModal.value);
                        if (e.key === 'Escape') setInputModal({ isOpen: false, title: '', value: '', onConfirm: () => {} });
                    }}
                />
                <div className="flex justify-end gap-2">
                    <button 
                        onClick={() => setInputModal({ isOpen: false, title: '', value: '', onConfirm: () => {} })}
                        className="px-4 py-2 text-slate-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded transition-colors"
                    >
                        Cancel
                    </button>
                    <button 
                        onClick={() => inputModal.onConfirm(inputModal.value)}
                        className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded transition-colors"
                    >
                        Confirm
                    </button>
                </div>
            </div>
        </div>
      )}

    </div>
  );
}

const EmptyState = ({ onCreate }: { onCreate: () => void }) => (
    <div className="flex flex-col items-center justify-center h-full text-slate-500 dark:text-slate-500 gap-4">
        <div className="bg-gray-100 dark:bg-slate-900 p-4 rounded-full">
            <Columns size={32} className="opacity-50" />
        </div>
        <p>No note selected</p>
        <button 
            onClick={onCreate}
            className="px-4 py-2 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-sm transition-colors"
        >
            Create New Note (Ctrl/Cmd + Alt + N)
        </button>
    </div>
);

const ShortcutRow = ({ keys, description }: { keys: string[], description: string }) => (
    <div className="flex items-center justify-between">
        <span className="text-sm text-slate-600 dark:text-slate-400">{description}</span>
        <div className="flex gap-1">
            {keys.map(k => (
                <kbd key={k} className="px-2 py-1 bg-gray-100 dark:bg-slate-800 rounded border border-gray-200 dark:border-slate-700 text-xs font-mono text-slate-600 dark:text-slate-300">
                    {k}
                </kbd>
            ))}
        </div>
    </div>
);
