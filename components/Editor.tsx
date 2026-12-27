import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Note, Folder } from '../types';
import type { CodeMirrorEditorHandle, SelectionMenuInfo } from './CodeMirrorEditor';
const CodeMirrorEditor = React.lazy(() => import('./CodeMirrorEditor'));

// Link extraction cache across Editor remounts (note flipping remounts
// the editor per note). Keyed by note id + updatedAt + content length;
// editing bumps updatedAt, so stale entries are simply not hit.
const linksCache = new Map<string, string[]>();
function cachedExtractLinks(note: Note, content: string): string[] {
  const key = `${note.id}:${note.updatedAt}:${content.length}`;
  let links = linksCache.get(key);
  if (!links) {
    if (linksCache.size > 2000) linksCache.clear();
    links = extractLinks(content);
    linksCache.set(key, links);
  }
  return links;
}
import { extractLinks, renderMarkdown } from '../utils/markdown';
import { getLinkIndex } from '../utils/linkIndex';
import { computeRelated } from '../utils/related';
import { parseOutline, moveOutlineBlock } from '../utils/outline';
import { youtubeThumbnail } from '../utils/youtube';
import { sanitizeNoteHtml } from '../utils/sanitize';
import { getEditorSession, saveEditorSessionScroll } from '../utils/editorSession';
import { Edit3, Eye, ExternalLink, RefreshCw, Bold, Italic, Strikethrough, Code, Link as LinkIcon, FilePlus, Link2, Info, AlertTriangle, Merge, Globe, Lock, MoreVertical, Trash2, Folder as FolderIcon, FolderOpen, ChevronDown, ArrowDownLeft, ArrowLeftRight, Bookmark, Search, ListTree, ChevronRight } from 'lucide-react';

// フォルダの階層構造をフラットなリスト（インデント情報付き）に変換するヘルパー
const getFolderOptions = (folders: Folder[], parentId: string | null = null, depth = 0): { id: string | null, name: string, depth: number }[] => {
    const result: { id: string | null, name: string, depth: number }[] = [];
    
    // Rootを追加 (初回のみ)
    if (parentId === null && depth === 0) {
        result.push({ id: null, name: 'Root (No Folder)', depth: 0 });
    }

    const children = folders
        .filter(f => f.parentId === parentId && !f.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name));

    for (const child of children) {
        result.push({ id: child.id, name: child.name, depth });
        // 再帰呼び出し
        result.push(...getFolderOptions(folders, child.id, depth + 1));
    }

    return result;
};

interface EditorProps {
  note: Note;
  allNotes: Note[];
  folders: Folder[];
  onUpdate: (id: string, updates: Partial<Note>) => void;
  onLinkClick: (title: string) => void;
  onRefactorLinks: (oldTitle: string, newTitle: string) => void;
  onCreateNoteWithContent?: (title: string, content: string) => void;
  onMergeNotes?: (sourceId: string, targetId: string, oldSourceTitle: string) => void;
  fontSize: number;
  isActive?: boolean;
  highlightedLine?: { noteId: string; lineIndex: number } | null;
  searchQuery?: string;
  showPublishFeature?: boolean;
  mode: 'edit' | 'preview' | 'outline';
  onModeChange: (mode: 'edit' | 'preview' | 'outline' | ((prev: 'edit' | 'preview' | 'outline') => 'edit' | 'preview' | 'outline')) => void;
  focusRequest?: { noteId: string; target: 'title' | 'body'; position?: 'start' | 'end'; seq: number } | null;
  publishSiteUrl?: string;
  onDeleteNote?: (id: string) => void;
  onToggleBookmark?: (id: string) => void;
  suppressAutoFocus?: boolean;
  onOutlineJump?: (line: number) => boolean;
  hideRelated?: boolean;
  zen?: boolean;
  onPullSync?: () => Promise<void> | void;
}

// Helper to format date
const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
};

// Helper to count characters excluding whitespace
const getCleanCharCount = (text: string) => {
    return text.replace(/\s/g, '').length;
};

type LinkDirection = 'out' | 'in' | 'mutual' | null;

interface NoteCardProps {
  note: Note;
  onLinkClick: (t: string) => void;
  direction?: LinkDirection; // 1hopのみ: out=無印 / in=バックリンク / mutual=相互。2hopはnull
  mentionTitle?: string; // in/mutualの場合、このタイトルへの言及箇所をスニペットにする
}

const getMentionSnippet = (content: string, target: string) => {
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = content.match(new RegExp(`(.{0,40}\\[\\[${escaped}\\]\\].{0,40})`, 'i'));
    return match ? match[1].replace(/\[\[(.*?)\]\]/g, '$1') : null;
};

export const NoteCard: React.FC<NoteCardProps> = ({ note, onLinkClick, direction = null, mentionTitle }) => {
    const snippet = note.isGhost
        ? null
        : (mentionTitle ? getMentionSnippet(note.content, mentionTitle) : null)
          ?? note.content.replace(/#/g, '').replace(/\[\[/g, '').replace(/\]\]/g, '');
    const thumbnail = note.isGhost ? null : note.content.match(/!\[.*?\]\((.*?)\)/)?.[1] ?? youtubeThumbnail(note.content);
    return (
        <div
            className={`
                related-card group relative bg-white dark:bg-slate-900 border rounded-xl shadow-sm hover:shadow-md transition-shadow cursor-pointer flex flex-col aspect-square overflow-hidden
                ${note.isGhost
                    ? 'border-dashed border-slate-300 dark:border-slate-700 opacity-90'
                    : 'border-gray-200 dark:border-slate-800'}
            `}
            onClick={() => onLinkClick(note.title)}
        >
            <div className="pt-2 px-2 pb-3 flex flex-col flex-1 min-h-0 overflow-hidden">
                <h3 className={`font-bold text-sm mb-2 line-clamp-2 leading-normal break-words shrink-0 ${note.isGhost ? 'text-slate-600 dark:text-slate-400 italic' : 'text-slate-800 dark:text-slate-200'}`}>
                    {note.isPublished && <Globe size={13} className="inline-block align-[-2px] mr-1 text-emerald-600 dark:text-emerald-400" />}
                    {note.title}
                </h3>
                {!thumbnail && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed break-words line-clamp-4 md:line-clamp-5 whitespace-pre-wrap">
                        {note.isGhost
                            ? <span className="opacity-50 italic">Click to create this note...</span>
                            : snippet
                        }
                    </p>
                )}
            </div>
            {thumbnail && (
                <div className="aspect-video w-full bg-gray-100 dark:bg-slate-950 shrink-0 relative overflow-hidden mt-auto">
                    <img src={thumbnail} alt="" loading="lazy" className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity" />
                </div>
            )}
            {(direction === 'in' || direction === 'mutual') && (
                <span
                    className="absolute bottom-1.5 left-1.5 text-slate-400 dark:text-slate-500 bg-white/90 dark:bg-slate-900/90 shadow-sm rounded-full p-0.5"
                    title={direction === 'in' ? 'Backlink' : 'Mutual link'}
                >
                    {direction === 'in' ? <ArrowDownLeft size={13} /> : <ArrowLeftRight size={13} />}
                </span>
            )}
        </div>
    );
};


const Editor: React.FC<EditorProps> = ({ note, allNotes, folders, onUpdate, onLinkClick, onRefactorLinks, onCreateNoteWithContent, onMergeNotes, fontSize, isActive = true, highlightedLine, searchQuery, showPublishFeature = false, mode, onModeChange, focusRequest, publishSiteUrl, onDeleteNote, onToggleBookmark, suppressAutoFocus, onOutlineJump, hideRelated, zen, onPullSync }) => {
  const cmRef = useRef<CodeMirrorEditorHandle>(null);
  const editorRootRef = useRef<HTMLDivElement>(null);
  const pendingNoteSearchRef = useRef<boolean | null>(null);
  // Ordinary opens restore the saved cursor/scroll for this note; opens via
  // search, task/link jump, or an explicit body-focus request win instead.
  const restoreSelectionRef = useRef(
    !(highlightedLine && highlightedLine.noteId === note.id) &&
      !searchQuery &&
      !(focusRequest && focusRequest.noteId === note.id && focusRequest.target === 'body'),
  );
  const lastScrollTopRef = useRef(0);
  // The body editor unmounts in preview mode, so keep its selection here
  // and hand it back when editing resumes (Ctrl+E round-trip).
  const savedBodySelectionRef = useRef<{
    anchor: number;
    head: number;
    direction?: 'forward' | 'backward' | 'none';
  } | null>(null);
  const captureBodySelection = () => {
      const selection = cmRef.current?.getSelection();
      if (selection) savedBodySelectionRef.current = selection;
  };
  // Mode lives in App (per pane) so it survives note switches, while this
  // component remounts per note (keyed in App) to avoid stale local state.
  const setMode = (next: 'edit' | 'preview' | 'outline' | ((prev: 'edit' | 'preview' | 'outline') => 'edit' | 'preview' | 'outline')) => {
      captureBodySelection();
      // Pass updater functions through so App resolves them against the
      // latest pane mode. Resolving here against `mode` breaks toggling
      // from long-lived listeners (e.g. Ctrl+E) whose closure is stale.
      onModeChange(next);
  };
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // Overlay scrollbar thumb (no gutter; floats over content like on phones).
  const [scrollThumb, setScrollThumb] = useState<{ top: number; height: number } | null>(null);
  const [scrollThumbActive, setScrollThumbActive] = useState(false);
  const scrollThumbTimerRef = useRef<number | null>(null);
  // Pull-to-sync (touch, from the very top of the editor scroll area).
  const [pullDist, setPullDist] = useState(0);
  const [pullSyncing, setPullSyncing] = useState(false);
  const pullRef = useRef<{ x: number; y: number; dist: number } | null>(null);
  const updateScrollThumb = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollHeight <= clientHeight + 1) { setScrollThumb(null); return; }
    const height = Math.max(32, (clientHeight * clientHeight) / scrollHeight);
    const top = (scrollTop / (scrollHeight - clientHeight)) * (clientHeight - height);
    setScrollThumb({ top, height });
  };
  const pokeScrollThumb = () => {
    setScrollThumbActive(true);
    if (scrollThumbTimerRef.current) window.clearTimeout(scrollThumbTimerRef.current);
    scrollThumbTimerRef.current = window.setTimeout(() => setScrollThumbActive(false), 900);
  };
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    updateScrollThumb();
    const ro = new ResizeObserver(updateScrollThumb);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, mode]);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 560);
  const [isCoarsePointer, setIsCoarsePointer] = useState(false);
  const [selectionBarBottom, setSelectionBarBottom] = useState(
    'calc(env(safe-area-inset-bottom, 0px) + 74px)',
  );
  const [isLgScreen, setIsLgScreen] = useState(false);
  const [expandedHubs, setExpandedHubs] = useState<Set<string>>(new Set());
  const [outlineCollapsed, setOutlineCollapsed] = useState<Set<number> | null>(null);
  const outlineDragRef = useRef<{ line: number; startX: number } | null>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsLgScreen(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const [showInfo, setShowInfo] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);

  const [selectionMenu, setSelectionMenu] = useState<{ top: number; left: number; text: string; start: number; end: number; showBelow: boolean } | null>(null);

  const isComposingRef = useRef(false);

  const currentFolder = folders.find(f => f.id === note.folderId);
  const folderOptions = useMemo(() => getFolderOptions(folders), [folders]);

  // Compact header when the pane itself is narrow (mobile, or a
  // narrow split pane): buttons fold into the dropdown menu.
  useEffect(() => {
    const el = editorRootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setIsMobile(el.clientWidth < 560));
    ro.observe(el);
    setIsMobile(el.clientWidth < 560);
    return () => ro.disconnect();
  }, []);

  // Touch devices get a selection bar fixed above the keyboard instead of
  // floating by the selection, where it collides with the OS toolbar
  // (whose position the web page cannot detect).
  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)');
    const update = () => setIsCoarsePointer(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!isCoarsePointer) return;
    const vv = window.visualViewport;
    let baselineWidth = vv?.width ?? window.innerWidth;
    let baselineHeight = vv?.height ?? window.innerHeight;
    const update = () => {
      const width = vv?.width ?? window.innerWidth;
      const height = vv?.height ?? window.innerHeight;
      if (width !== baselineWidth) {
        baselineWidth = width;
        baselineHeight = height;
      }
      baselineHeight = Math.max(baselineHeight, height);
      const keyboardHeight = Math.max(0, baselineHeight - height);
      const keyboardInset = vv
        ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height))
        : 0;
      // Keyboard closed: sit above the floating footer on phones.
      // Keyboard open: sit directly above it. On iOS the layout viewport
      // may shrink with the keyboard, making keyboardInset 0 while the
      // fixed bar already rests on the keyboard's top edge. iOS also
      // overlays its form accessory bar (prev/next/done) above the
      // keyboard without shrinking the visual viewport, so clear it too.
      const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const closedOffset = window.innerWidth < 768 ? 74 : 12;
      const next = keyboardHeight > 100
        ? `${keyboardInset + (isIOS ? 40 : 8)}px`
        : `calc(env(safe-area-inset-bottom, 0px) + ${closedOffset}px)`;
      setSelectionBarBottom((prev) => (prev === next ? prev : next));
    };
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [isCoarsePointer]);

  // -- Tracked ID for State Reset --
  const [trackedId, setTrackedId] = useState(note.id);

  // -- Content State Management --
  const [localContent, setLocalContent] = useState(note.content);
  const [localTitle, setLocalTitle] = useState(note.title);
  const [originalTitle, setOriginalTitle] = useState(note.title);
  
  // -- Debounced States for Heavy Computations --
  const [debouncedContent, setDebouncedContent] = useState(note.content);
  const [debouncedTitle, setDebouncedTitle] = useState(note.title);

  // Search Highlight State
  const [activeSearchQuery, setActiveSearchQuery] = useState(searchQuery || '');

  // Derived values for current render cycle
  const isSwitching = trackedId !== note.id;

  const displayTitle = isSwitching ? note.title : localTitle;
  const displayContent = isSwitching ? note.content : localContent;
  const displaySearchQuery = isSwitching ? (searchQuery || '') : activeSearchQuery;

  // Heavy-process values (for graph, analysis)
  const analysisTitle = isSwitching ? note.title : debouncedTitle;
  const analysisContent = isSwitching ? note.content : debouncedContent;
  const currentOriginalTitle = isSwitching ? note.title : originalTitle;

  if (isSwitching) {
      setTrackedId(note.id);
      
      setOriginalTitle(note.title);
      setLocalContent(note.content);
      setLocalTitle(note.title);
      
      setDebouncedContent(note.content);
      setDebouncedTitle(note.title);
      
      setActiveSearchQuery(searchQuery || '');
  }

  const lastEditTimeRef = useRef<number>(0);
  
  // -- Debounce Logic for Saving --
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestContentRef = useRef(note.content);
  const latestTitleRef = useRef(note.title);

  // Linked Notes Count
  const linkedNotesCount = useMemo(() => {
      if (currentOriginalTitle === displayTitle) return 0;
      const escaped = currentOriginalTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\[\\[${escaped}\\]\\]`);
      return allNotes.filter(n => n.id !== note.id && !n.deletedAt && regex.test(n.content)).length;
  }, [currentOriginalTitle, displayTitle, allNotes, note.id]);

  // Keep refs in sync for cleanup/save function
  useEffect(() => {
      latestContentRef.current = localContent;
  }, [localContent]);

  useEffect(() => {
      latestTitleRef.current = localTitle;
  }, [localTitle]);

  // Sync debounced state with local state (1 second delay for heavy tasks)
  useEffect(() => {
      const handler = setTimeout(() => {
          setDebouncedContent(localContent);
          setDebouncedTitle(localTitle);
      }, 1000);
      return () => clearTimeout(handler);
  }, [localContent, localTitle]);

  // Helper to save immediately (flush changes)
  const saveNow = () => {
      if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
      }
      
      // Only trigger update if content or title has actually changed from the props
      if (latestTitleRef.current !== note.title || latestContentRef.current !== note.content) {
          onUpdate(note.id, { 
              title: latestTitleRef.current,
              content: latestContentRef.current 
          });
      }
  };

  // Pull-to-sync: swipe down while scrolled to the top runs a sync,
  // like pull-to-refresh in SNS/browser apps. Native non-passive listeners
  // so the pull can preventDefault the scroll/bounce.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !onPullSync) return;
    const THRESHOLD = 64;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || el.scrollTop > 0) { pullRef.current = null; return; }
      pullRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dist: 0 };
    };
    const onMove = (e: TouchEvent) => {
      const pull = pullRef.current;
      if (!pull || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - pull.x;
      const dy = e.touches[0].clientY - pull.y;
      if (dy <= 0 || Math.abs(dx) > dy) {
        if (pull.dist > 0) { pull.dist = 0; setPullDist(0); }
        if (dy < -12 || Math.abs(dx) > 24) pullRef.current = null;
        return;
      }
      if (dy > 8) e.preventDefault();
      pull.dist = Math.min(88, dy * 0.5);
      setPullDist(pull.dist);
    };
    const onEnd = async () => {
      const pull = pullRef.current;
      pullRef.current = null;
      if (!pull) return;
      if (pull.dist >= THRESHOLD) {
        setPullDist(THRESHOLD);
        setPullSyncing(true);
        try {
          saveNow();
          await onPullSync();
        } finally {
          setPullSyncing(false);
          setPullDist(0);
        }
      } else {
        setPullDist(0);
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onPullSync, note.id]);

  // Helper to trigger debounced save
  const triggerDebouncedSave = () => {
      lastEditTimeRef.current = Date.now();
      if (isComposingRef.current) return;

      if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
      }
      saveTimeoutRef.current = setTimeout(saveNow, 1000); // 1 second debounce
  };

  // Cleanup: Save pending changes when note changes or component unmounts
  useEffect(() => {
      const currentNoteId = note.id;
      const contentToSave = latestContentRef;
      const titleToSave = latestTitleRef;
      
      return () => {
          if (saveTimeoutRef.current) {
              clearTimeout(saveTimeoutRef.current);
              onUpdate(currentNoteId, { 
                  title: titleToSave.current, 
                  content: contentToSave.current 
              });
          }
      };
  }, [note.id, onUpdate]);

  useEffect(() => {
    setActiveSearchQuery(searchQuery || '');
  }, [searchQuery, note.id]);

  // Handle external updates (e.g. Sync) to the *same* note
  useEffect(() => {
      if (note.id === trackedId) {
          const timeSinceEdit = Date.now() - lastEditTimeRef.current;
          if (note.content !== localContent && timeSinceEdit > 2000) {
              setLocalContent(note.content);
              setDebouncedContent(note.content);
              latestContentRef.current = note.content;
          }
          if (note.title !== localTitle && timeSinceEdit > 2000) {
              setLocalTitle(note.title);
              setDebouncedTitle(note.title);
              latestTitleRef.current = note.title;
          }
      }
  }, [note.content, note.title, note.id, localContent, localTitle, trackedId]);

  // Listen for template insert events
  useEffect(() => {
    if (!isActive) return;

    const handleInsertText = (e: CustomEvent<string>) => {
        cmRef.current?.insertText(e.detail);
    };

    window.addEventListener('rhizonote-insert-text', handleInsertText as EventListener);
    return () => window.removeEventListener('rhizonote-insert-text', handleInsertText as EventListener);
  }, [isActive]);

  // Listen for toggle preview events from App.tsx (Command Palette or Shortcut)
  useEffect(() => {
    if (!isActive) return;

    const handleToggle = () => {
        setMode(prev => prev === 'edit' ? 'preview' : 'edit');
    };

    window.addEventListener('rhizonote-toggle-preview', handleToggle);
    return () => window.removeEventListener('rhizonote-toggle-preview', handleToggle);
  }, [isActive]);

  const openNoteSearch = (replace = false) => {
    if (mode !== 'edit') {
      pendingNoteSearchRef.current = replace;
      setMode('edit');
      return;
    }
    requestAnimationFrame(() => cmRef.current?.openSearch(replace));
  };

  // Opening search from preview first switches to edit; the CodeMirror
  // chunk may still be loading, so retry briefly until the handle exists.
  useEffect(() => {
    if (mode !== 'edit' || pendingNoteSearchRef.current === null) return;
    const replace = pendingNoteSearchRef.current;
    pendingNoteSearchRef.current = null;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (cmRef.current) {
        cmRef.current.openSearch(replace);
        clearInterval(timer);
      } else if (tries > 40) {
        clearInterval(timer);
      }
    }, 50);
    return () => clearInterval(timer);
  }, [mode]);

  // Restore/save this note's scroll position for the app session.
  useEffect(() => {
    const noteId = note.id;
    let cancelled = false;
    const container = scrollContainerRef.current;
    if (restoreSelectionRef.current && container) {
      const session = getEditorSession(noteId, note.content);
      if (session?.scrollTop !== null && session?.scrollTop !== undefined) {
        const target = session.scrollTop;
        const apply = () => {
          if (!cancelled && scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = target;
          }
        };
        requestAnimationFrame(apply);
        const timers = [setTimeout(apply, 120), setTimeout(apply, 350)];
        const cancel = () => { cancelled = true; };
        container.addEventListener('pointerdown', cancel, { once: true });
        container.addEventListener('wheel', cancel, { once: true });
        return () => {
          timers.forEach(clearTimeout);
          container.removeEventListener('pointerdown', cancel);
          container.removeEventListener('wheel', cancel);
          saveEditorSessionScroll(noteId, latestContentRef.current, lastScrollTopRef.current);
        };
      }
    }
    return () => {
      saveEditorSessionScroll(noteId, latestContentRef.current, lastScrollTopRef.current);
    };
    // Mount/unmount only: Editor remounts per note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ctrl+F / Ctrl+H open in-note search when focus is inside this editor
  // (including preview and the title), instead of the browser's find.
  useEffect(() => {
    if (!isActive) return;
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'f' && key !== 'h') return;
      if (!editorRootRef.current?.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      openNoteSearch(key === 'h');
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  });

  // Update handlers
  const updateContent = (newContent: string) => {
      setLocalContent(newContent);
      triggerDebouncedSave();
  };

  const updateTitle = (newTitle: string) => {
      setLocalTitle(newTitle);
      triggerDebouncedSave();
  };
  
  const clearSearchHighlight = () => {
    if (activeSearchQuery) setActiveSearchQuery('');
  };

  // Memoize existing titles to prevent O(N) iteration on every keystroke
  const existingTitles = useMemo(() => new Set(allNotes.filter(n => !n.deletedAt).map(n => n.title)), [allNotes]);

  // Duplicate detection - Use derived variable (displayTitle)
  const duplicateNote = useMemo(() => {
    if (!displayTitle.trim()) return null;
    return allNotes.find(n => 
        n.id !== note.id && 
        !n.deletedAt && 
        n.title.trim().toLowerCase() === displayTitle.trim().toLowerCase()
    );
  }, [displayTitle, allNotes, note.id]);

  // Network/Graph Data calculation - Use derived variables (analysisContent)
  const networkData = useMemo(() => computeRelated(allNotes, note, analysisContent, analysisTitle), [analysisContent, analysisTitle, allNotes, note]);

  const linkCandidates = useMemo(() => {
    const candidates = [...allNotes];
    const existingTitles = new Set(allNotes.map(n => n.title));
    const seenGhostTitles = new Set<string>();

    allNotes.forEach(n => {
        if (n.deletedAt) return;

        const links = cachedExtractLinks(n, n.content);
        links.forEach(link => {
            if (!existingTitles.has(link) && !seenGhostTitles.has(link)) {
                seenGhostTitles.add(link);
                candidates.push({
                    id: `ghost-${link}`,
                    title: link,
                    content: '',
                    folderId: null,
                    isBookmarked: false,
                    updatedAt: 0,
                    createdAt: 0,
                    isGhost: true
                } as Note);
            }
        });
    });
    return candidates;
  }, [allNotes]);

  // Header tap/click scrolls the active editor to the top (event from App toolbar).
  useEffect(() => {
    const handleScrollTop = () => {
        if (isActive && scrollContainerRef.current) {
            scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
    };
    window.addEventListener('rhizonote-scroll-top', handleScrollTop);
    return () => window.removeEventListener('rhizonote-scroll-top', handleScrollTop);
  }, [isActive]);

  useEffect(() => {
      if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, [note.id]);

  useEffect(() => {
    if (mode === 'preview') {
        setSelectionMenu(null);
        return;
    }
    if (!isActive) return;
    // On mobile, don't autofocus when navigating between notes: the
    // on-screen keyboard would pop up on every random/link jump.
    // Explicit creation focus goes through focusRequest instead.
    // Selection is restored via initialSelection on mount; this covers
    // the already-mounted editor (pane switch back).
    if (window.innerWidth >= 768 && !suppressAutoFocus) cmRef.current?.focus();
  }, [mode, isActive, suppressAutoFocus]);

  // Explicit focus request from App (new note / ghost / daily note creation).
  // Runs after the generic focus effects above so it wins.
  useEffect(() => {
    if (!focusRequest || focusRequest.noteId !== note.id || !isActive) return;
    const timer = setTimeout(() => {
        if (focusRequest.target === 'title') {
            titleRef.current?.focus();
            titleRef.current?.setSelectionRange(titleRef.current.value.length, titleRef.current.value.length);
        }
        // Body focus goes through cmFocusSignal.
    }, 50);
    return () => clearTimeout(timer);
  }, [focusRequest, note.id, isActive]);

  const handleWrapText = (wrapper: string) => {
    if (!selectionMenu) return;
    const { start, end, text } = selectionMenu;
    const prefix = wrapper === '[[' ? '[[' : wrapper;
    const suffix = wrapper === '[[' ? ']]' : wrapper;
    cmRef.current?.replaceRange(start, end, prefix + text + suffix, start + prefix.length + text.length + suffix.length);
    setSelectionMenu(null);
  };

  const handleExtractNote = () => {
    if (!selectionMenu || !onCreateNoteWithContent) return;
    const { start, end, text } = selectionMenu;
    const lines = text.split('\n');
    const title = lines[0].trim();
    let content = lines.length > 1 ? lines.slice(1).join('\n').trim() : '';
    content += `\n\nfrom [[${note.title}]]`;
    if (!title) return;
    onCreateNoteWithContent(title, content);
    cmRef.current?.replaceRange(start, end, `[[${title}]]`, start + title.length + 4);
    setSelectionMenu(null);
  };

  const handlePreviewTaskToggle = (taskIndex: number) => {
    const lines = displayContent.split('\n');
    let currentTaskCount = 0;
    let inCodeBlock = false;
    const newLines = lines.map(line => {
        if (line.trim().startsWith('```')) {
            inCodeBlock = !inCodeBlock;
            return line;
        }
        if (inCodeBlock) return line;
        const taskRegex = /^(\s*)([-*]|\d+\.)\s+\[([ x])\]\s(.*)$/;
        const match = line.match(taskRegex);
        if (match) {
            const isTarget = currentTaskCount === taskIndex;
            currentTaskCount++;
            if (isTarget) {
                const isChecked = match[3] === 'x';
                const newStatus = isChecked ? ' ' : 'x';
                return `${match[1]}${match[2]} [${newStatus}] ${match[4]}`;
            }
        }
        return line;
    });
    updateContent(newLines.join('\n'));
  };

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.classList.contains('wiki-link')) {
      const link = target.getAttribute('data-link');
      if (link) onLinkClick(link);
      return;
    }
    if (target.tagName === 'INPUT' && target.getAttribute('type') === 'checkbox') {
        const indexStr = target.getAttribute('data-task-index');
        if (indexStr !== null) {
            const index = parseInt(indexStr, 10);
            handlePreviewTaskToggle(index);
        }
    }
  };


  // --- CodeMirror editor callbacks ---
  const handleCodeMirrorChange = (value: string) => {
    updateContent(value);
    clearSearchHighlight();
  };

  const handleCodeMirrorSelectionChange = (anchor: number, head: number) => {
    savedBodySelectionRef.current = { anchor, head };
  };

  const handleCodeMirrorSelectionMenu = (info: SelectionMenuInfo | null) => {
    if (!info || !containerRef.current) {
      setSelectionMenu((prev) => (prev === null ? prev : null));
      return;
    }
    const rect = containerRef.current.getBoundingClientRect();
    const top = info.clientTop - rect.top;
    setSelectionMenu({
      top,
      left: Math.max(90, Math.min(info.clientLeft - rect.left, rect.width - 90)),
      text: info.text,
      start: info.start,
      end: info.end,
      showBelow: top < 50,
    });
  };

  const handleCodeMirrorExtract = (text: string): string | null => {
    if (!onCreateNoteWithContent) return null;
    const lines = text.split('\n');
    const title = lines[0].trim();
    if (!title) return null;
    let content = lines.length > 1 ? lines.slice(1).join('\n').trim() : '';
    content += `\n\nfrom [[${note.title}]]`;
    onCreateNoteWithContent(title, content);
    return title;
  };

  const cmFocusSignal = useMemo(
    () =>
      focusRequest && focusRequest.noteId === note.id && focusRequest.target === 'body'
        ? { seq: focusRequest.seq, position: focusRequest.position || 'start' as const }
        : null,
    [focusRequest, note.id],
  );

  const cmHighlightedLine = useMemo(
    () =>
      highlightedLine && highlightedLine.noteId === note.id
        ? { lineIndex: highlightedLine.lineIndex }
        : null,
    [highlightedLine, note.id],
  );

  const hasRelatedNotes = networkData.direct.length > 0 || Object.keys(networkData.hubs).length > 0;

  return (
    <div ref={editorRootRef} className="editor-root flex flex-col h-full bg-white dark:bg-slate-950 relative group transition-colors duration-200">
      {/* Header */}
      <div className="editor-header flex flex-col px-6 py-3 border-b border-gray-200 dark:border-slate-800 bg-gray-50/50 dark:bg-slate-900/50 z-20">
        <div className="flex items-center justify-between">
            <textarea
                value={displayTitle}
                onChange={(e) => {
                    const newTitle = e.target.value;
                    updateTitle(newTitle);
                    e.target.style.height = 'auto';
                    e.target.style.height = e.target.scrollHeight + 'px';
                }}
                // IME入力開始：フラグを立てる
                onCompositionStart={() => {
                    isComposingRef.current = true;
                }}
                // IME入力確定：フラグを下ろし、確定した値で保存フローを回す
                onCompositionEnd={(e) => {
                    isComposingRef.current = false;
                    updateTitle(e.currentTarget.value);
                }}

                onBlur={saveNow}
                ref={(el) => {
                    titleRef.current = el;
                    if (el) {
                        el.style.height = 'auto';
                        el.style.height = el.scrollHeight + 'px';
                    }
                }}
                rows={1}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isComposingRef.current && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        // Confirm the title immediately (sidebar reflects it now)
                        // and move on to the body.
                        saveNow();
                        if (mode !== 'edit') setMode('edit');
                        setTimeout(() => cmRef.current?.focus(), 50);
                    }
                }}
                className="note-title-input bg-transparent text-xl font-bold text-slate-800 dark:text-slate-200 focus:outline-none w-full mr-4 placeholder-slate-400 dark:placeholder-slate-600 resize-none overflow-hidden"
                placeholder="Note Title"
            />
            {isMobile ? (
                /* === スマホ用: ドロップダウンメニュー === */
                <div className="relative shrink-0">
                    <button
                        onClick={() => setShowMobileMenu(!showMobileMenu)}
                        className="p-2 text-slate-500 dark:text-slate-400 hover:bg-gray-200 dark:hover:bg-slate-800 rounded-full transition-colors"
                    >
                        <MoreVertical size={20} />
                    </button>

                    {showMobileMenu && (
                        <>
                            {/* メニュー外クリックで閉じるための透明な背景 */}
                            <div 
                                className="fixed inset-0 z-40" 
                                onClick={() => setShowMobileMenu(false)}
                            />
                            
                            {/* ドロップダウンメニュー本体 */}
                            <div className="absolute right-0 top-full mt-1 w-64 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-2 z-50 flex flex-col gap-1 duration-100 origin-top-right">
                                
                                {/* プレビュー切り替え */}
                                <button
                                    onClick={() => {
                                        setMode(prev => prev === 'edit' ? 'preview' : 'edit');
                                        setShowMobileMenu(false);
                                    }}
                                    className="flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-md w-full text-left"
                                >
                                    {mode === 'edit' ? <Eye size={18} /> : <Edit3 size={18} />}
                                    <span>{mode === 'edit' ? 'Switch to Reading View' : 'Switch to Editing View'}</span>
                                </button>
                                <button
                                    onClick={() => {
                                        setMode(prev => prev === 'outline' ? 'edit' : 'outline');
                                        setShowMobileMenu(false);
                                    }}
                                    className="flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-md w-full text-left"
                                >
                                    <ListTree size={18} />
                                    <span>{mode === 'outline' ? 'Switch to Editing View' : 'Outline'}</span>
                                </button>

                                    <button
                                        onClick={() => {
                                            setShowMobileMenu(false);
                                            openNoteSearch(false);
                                        }}
                                        className="flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-md w-full text-left"
                                    >
                                        <Search size={18} />
                                        <span>Find / Replace in Note</span>
                                    </button>

                                {/* 公開設定 (有効な場合のみ) */}
                                {showPublishFeature && (
                                    <button
                                        onClick={() => {
                                            onUpdate(note.id, { isPublished: !note.isPublished });
                                        }}
                                        className="flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-md w-full text-left"
                                    >
                                        {note.isPublished ? <Globe size={18} className="text-indigo-500" /> : <Lock size={18} />}
                                        <div className="flex flex-col">
                                            <span>{note.isPublished ? 'Published (Public)' : 'Private Note'}</span>
                                            <span className="text-[10px] text-slate-400 font-normal">
                                                {note.isPublished ? 'Visible on your site' : 'Only visible to you'}
                                            </span>
                                        </div>
                                    </button>
                                )}

                                {/* 公開ページを開く */}
                                {showPublishFeature && note.isPublished && publishSiteUrl && (
                                    <a
                                        href={`${publishSiteUrl.replace(/\/+$/, '')}/${note.id}.html`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={() => setShowMobileMenu(false)}
                                        className="flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-md w-full text-left"
                                    >
                                        <ExternalLink size={18} />
                                        <span>Open Published Page</span>
                                    </a>
                                )}

                                {/* 情報セクション (メニュー内に埋め込み) */}
                                <div className="border-t border-gray-100 dark:border-slate-800 mt-1 pt-3 px-3 pb-2">
                                    <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1">
                                        <Info size={12} /> Note Info
                                    </div>
                                    <div className="mb-3">
                                         <div className="text-[10px] text-slate-400 mb-1 font-medium">Location</div>
                                         <div className="relative group/select">
                                            <div className="flex items-center justify-between w-full px-2 py-1.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded text-slate-700 dark:text-slate-300 text-xs">
                                                <div className="flex items-center gap-2 truncate">
                                                    {currentFolder ? <FolderOpen size={14} className="text-indigo-500" /> : <FolderIcon size={14} className="text-slate-400" />}
                                                    <span className="truncate font-medium">
                                                        {currentFolder ? currentFolder.name : 'Root (No Folder)'}
                                                    </span>
                                                </div>
                                                <ChevronDown size={12} className="text-slate-400" />
                                            </div>
                                            
                                            <select
                                                value={note.folderId || ''}
                                                onChange={(e) => {
                                                    const newFolderId = e.target.value === '' ? null : e.target.value;
                                                    onUpdate(note.id, { folderId: newFolderId });
                                                }}
                                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-200"
                                            >
                                                {folderOptions.map((opt, i) => (
                                                    <option 
                                                        key={i} 
                                                        value={opt.id || ''} 
                                                        className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-200"
                                                    >
                                                        {'\u00A0'.repeat(opt.depth * 2) + (opt.depth > 0 ? '└ ' : '') + opt.name}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                                         <span>Created</span>
                                         <span className="font-mono text-right">{formatDate(note.createdAt).split(',')[0]}</span>
                                         <span>Updated</span>
                                         <span className="font-mono text-right">{formatDate(note.updatedAt).split(',')[0]}</span>
                                         <span>Chars</span>
                                         <span className="font-mono text-right font-bold text-indigo-600 dark:text-indigo-400">
                                            {getCleanCharCount(displayContent).toLocaleString()}
                                         </span>
                                    </div>
                                    {onToggleBookmark && (
                                        <button
                                            onClick={() => onToggleBookmark(note.id)}
                                            className="flex items-center gap-2 w-full mt-3 px-2 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 rounded transition-colors"
                                        >
                                            <Bookmark size={16} className={note.isBookmarked ? 'fill-current text-indigo-500' : ''} />
                                            <span>{note.isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}</span>
                                        </button>
                                    )}
                                    {onDeleteNote && (
                                        <button
                                            onClick={() => { setShowMobileMenu(false); onDeleteNote(note.id); }}
                                            className="flex items-center gap-2 w-full mt-3 px-2 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors"
                                        >
                                            <Trash2 size={16} />
                                            <span>Delete Note</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    )}
                </div>
            ) : (
                /* === PC用: 既存の横並びボタン === */
                <div className="flex items-center gap-2">
                    <div 
                        className="relative"
                        onMouseEnter={() => setShowInfo(true)}
                        onMouseLeave={() => setShowInfo(false)}
                    >
                        <button
                            className={`p-1.5 rounded transition-colors ${showInfo ? 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'}`}
                            title="Note Info & Location"
                        >
                            <Info size={18} />
                        </button>

                        {showInfo && (
                            <div className="absolute right-0 top-full pt-2 z-50">
                                <div className="w-72 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-4 text-sm duration-100">
                                    <div className="space-y-4">
                                        
                                        <div>
                                            <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold mb-1 flex items-center gap-1">
                                                <FolderIcon size={10} /> Location
                                            </div>
                                            <div className="relative group/select">
                                                <div className="flex items-center justify-between w-full px-2 py-1.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded text-slate-700 dark:text-slate-300 text-xs">
                                                    <div className="flex items-center gap-2 truncate">
                                                        {currentFolder ? <FolderOpen size={14} className="text-indigo-500" /> : <FolderIcon size={14} className="text-slate-400" />}
                                                        <span className="truncate font-medium">
                                                            {currentFolder ? currentFolder.name : 'Root (No Folder)'}
                                                        </span>
                                                    </div>
                                                    <ChevronDown size={12} className="text-slate-400" />
                                                </div>
                                                
                                                {/* 透明なSelectを重ねて操作性を確保 */}
                                                <select
                                                    value={note.folderId || ''}
                                                    onChange={(e) => {
                                                        const newFolderId = e.target.value === '' ? null : e.target.value;
                                                        onUpdate(note.id, { folderId: newFolderId });
                                                    }}
                                                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-200"
                                                >
                                                    {folderOptions.map((opt, i) => (
                                                        <option 
                                                            key={i} 
                                                            value={opt.id || ''}
                                                            className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-200"
                                                        >
                                                            {/* 階層表現 */}
                                                            {'\u00A0'.repeat(opt.depth * 2) + (opt.depth > 0 ? '└ ' : '') + opt.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold mb-1">Created</div>
                                                <div className="text-slate-700 dark:text-slate-300 font-mono text-xs">
                                                    {formatDate(note.createdAt)}
                                                </div>
                                            </div>
                                            <div>
                                                <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold mb-1">Updated</div>
                                                <div className="text-slate-700 dark:text-slate-300 font-mono text-xs">
                                                    {formatDate(note.updatedAt)}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="pt-2 border-t border-gray-100 dark:border-slate-800">
                                            <div className="flex justify-between items-center">
                                                <span className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Characters</span>
                                                <span className="text-indigo-600 dark:text-indigo-400 font-bold font-mono">
                                                    {getCleanCharCount(displayContent).toLocaleString()}
                                                </span>
                                            </div>
                                        </div>

                                        {onToggleBookmark && (
                                            <div className="pt-2 border-t border-gray-100 dark:border-slate-800">
                                                <button
                                                    onClick={() => onToggleBookmark(note.id)}
                                                    className="flex items-center gap-2 w-full px-2 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 rounded transition-colors"
                                                >
                                                    <Bookmark size={14} className={note.isBookmarked ? 'fill-current text-indigo-500' : ''} />
                                                    <span>{note.isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}</span>
                                                </button>
                                            </div>
                                        )}
                                        {onDeleteNote && (
                                            <div className="pt-2 border-t border-gray-100 dark:border-slate-800">
                                                <button
                                                    onClick={() => { setShowInfo(false); onDeleteNote(note.id); }}
                                                    className="flex items-center gap-2 w-full px-2 py-1.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors"
                                                >
                                                    <Trash2 size={14} />
                                                    <span>Delete Note</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                        <button
                            onClick={() => openNoteSearch(false)}
                            className="p-1.5 rounded transition-colors text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-300"
                            title="Find / Replace in Note (Ctrl+F)"
                        >
                            <Search size={18} />
                        </button>

                    <button
                        onClick={() => setMode(prev => prev === 'outline' ? 'edit' : 'outline')}
                        className={`p-1.5 rounded transition-colors hover:text-slate-800 dark:hover:text-slate-300 ml-1 ${mode === 'outline' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}
                        title="Outline"
                    >
                        <ListTree size={18} />
                    </button>
                    {/* プレビュー切り替えボタン (PC) */}
                    <button
                        onClick={() => setMode(prev => prev === 'edit' ? 'preview' : 'edit')}
                        className="p-1.5 rounded transition-colors text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-300 ml-1"
                        title={mode === 'edit' ? "Switch to Reading View" : "Switch to Editing View"}
                    >
                        {mode === 'edit' ? <Eye size={18} /> : <Edit3 size={18} />}
                    </button>

                    {showPublishFeature && note.isPublished && publishSiteUrl && (
                        <a
                            href={`${publishSiteUrl.replace(/\/+$/, '')}/${note.id}.html`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded transition-colors text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-300"
                            title="Open Published Page"
                        >
                            <ExternalLink size={18} />
                        </a>
                    )}
                    {showPublishFeature && (
                        <button
                            onClick={() => {
                                onUpdate(note.id, { isPublished: !note.isPublished });
                            }}
                            className={`p-1.5 rounded transition-colors ${
                                note.isPublished 
                                    ? 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400' 
                                    : 'text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
                            }`}
                            title={note.isPublished ? "Published (Public)" : "Unpublished (Private)"}
                        >
                            {note.isPublished ? <Globe size={18} /> : <Lock size={18} />}
                        </button>
                    )}
                    
                </div>
            )}
            
        </div>

        {/* Duplicate Warning Banner */}
        {duplicateNote && (
            <div className="mt-2 flex items-center justify-between bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800/50 rounded-md px-3 py-2 duration-200">
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 text-sm">
                    <AlertTriangle size={16} className="shrink-0" />
                    <span>
                        Title already exists in <b>{duplicateNote.title}</b>
                    </span>
                </div>
                {onMergeNotes && (
                    <button
                        onClick={() => onMergeNotes(note.id, duplicateNote.id, originalTitle)}
                        className="flex items-center gap-1.5 px-3 py-1 bg-amber-100 dark:bg-amber-800/50 hover:bg-amber-200 dark:hover:bg-amber-800 text-amber-800 dark:text-amber-200 rounded text-xs font-semibold transition-colors"
                        title="Merge this note into the existing one and update links"
                    >
                        <Merge size={14} />
                        Merge
                    </button>
                )}
            </div>
        )}
        
        {linkedNotesCount > 0 && !duplicateNote && (
            <div className="mt-2 flex items-center duration-200">
                <button
                    onClick={() => {
                        onRefactorLinks(originalTitle, note.title);
                        setOriginalTitle(note.title);
                    }}
                    className="flex items-center gap-2 px-3 py-1.5 bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 rounded-md text-sm font-medium hover:bg-indigo-200 dark:hover:bg-indigo-900 transition-colors group"
                >
                    <RefreshCw size={14} className="group-hover:rotate-180 transition-transform duration-500" />
                    <span>Update links in {linkedNotesCount} other files</span>
                </button>
            </div>
        )}
      </div>

      {/* Editor / Preview Area */}
      <div className="relative flex-1 flex flex-col min-h-0">
      <div
        className="editor-scroll flex-1 overflow-y-auto"
        ref={scrollContainerRef}
        onScroll={(e) => { lastScrollTopRef.current = e.currentTarget.scrollTop; updateScrollThumb(); pokeScrollThumb(); }}
      >
        <div className="flex flex-col min-h-full">
            {mode === 'edit' ? (
            <div className="relative w-full flex-1 min-h-[200px]" ref={containerRef}>
                <React.Suspense fallback={<div className="px-6 pt-4 text-slate-400">Loading editor…</div>}>
                <CodeMirrorEditor
                    ref={cmRef}
                    value={displayContent}
                    onChange={handleCodeMirrorChange}
                    onBlur={saveNow}
                    onLinkClick={onLinkClick}
                    onExtractNote={handleCodeMirrorExtract}
                    onSelectionMenu={handleCodeMirrorSelectionMenu}
                    onSelectionChange={handleCodeMirrorSelectionChange}
                    onSearchOpen={() => setActiveSearchQuery('')}
                    initialSelection={savedBodySelectionRef.current}
                    restoreSelection={restoreSelectionRef.current && !savedBodySelectionRef.current}
                    autoFocus={isActive && window.innerWidth >= 768 && !suppressAutoFocus}
                    existingTitles={existingTitles}
                    currentNoteId={note.id}
                    linkCandidates={linkCandidates}
                    fontSize={fontSize}
                    searchQuery={displaySearchQuery}
                    highlightedLine={cmHighlightedLine}
                    focusSignal={cmFocusSignal}
                    isActive={isActive}
                zen={zen}
                />
                </React.Suspense>
                {selectionMenu && (
                    <div
                        className={`
                            flex items-center bg-white dark:bg-slate-800 shadow-xl border border-gray-200 dark:border-slate-700 ${isCoarsePointer ? 'gap-1' : 'gap-0.5'} duration-100
                            ${isCoarsePointer
                                ? 'fixed left-1/2 z-[60] rounded-full px-2.5 py-2 shadow-2xl -translate-x-1/2 bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl'
                                : selectionMenu.showBelow
                                    ? 'absolute z-50 rounded-md p-1 -translate-x-1/2 mt-8'
                                    : 'absolute z-50 rounded-md p-1 -translate-x-1/2 -translate-y-full mt-[-10px]'
                            }
                        `}
                        style={isCoarsePointer
                            ? { bottom: selectionBarBottom }
                            : { top: selectionMenu.top, left: selectionMenu.left }}
                        onMouseDown={(e) => e.preventDefault()}
                    >
                        {!selectionMenu.text.includes('\n') && (
                            <>
                                <button onClick={() => handleWrapText('**')} className={`${isCoarsePointer ? 'w-11 h-11 grid place-items-center' : 'p-1.5 md:p-1'} text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 rounded-full`} title="Bold"><Bold size={isCoarsePointer ? 18 : 14} /></button>
                                <button onClick={() => handleWrapText('*')} className={`${isCoarsePointer ? 'w-11 h-11 grid place-items-center' : 'p-1.5 md:p-1'} text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 rounded-full`} title="Italic"><Italic size={isCoarsePointer ? 18 : 14} /></button>
                                <button onClick={() => handleWrapText('~~')} className={`${isCoarsePointer ? 'w-11 h-11 grid place-items-center' : 'p-1.5 md:p-1'} text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 rounded-full`} title="Strikethrough"><Strikethrough size={isCoarsePointer ? 18 : 14} /></button>
                                <button onClick={() => handleWrapText('`')} className={`${isCoarsePointer ? 'w-11 h-11 grid place-items-center' : 'p-1.5 md:p-1'} text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 rounded-full`} title="Code"><Code size={isCoarsePointer ? 18 : 14} /></button>
                                <button onClick={() => handleWrapText('[[')} className={`${isCoarsePointer ? 'w-11 h-11 grid place-items-center' : 'p-1.5 md:p-1'} text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 rounded-full`} title="Link"><LinkIcon size={isCoarsePointer ? 18 : 14} /></button>
                            </>
                        )}
                        {selectionMenu.text.includes('\n') && (
                            <button onClick={handleExtractNote} className={`flex items-center gap-1.5 ${isCoarsePointer ? 'h-11 px-4 text-[15px]' : 'px-2 py-1.5 text-xs'} font-medium text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 rounded-full`} title="Extract to New Note (Cmd+Shift+E)"><FilePlus size={isCoarsePointer ? 18 : 14} /><span>Extract Note</span></button>
                        )}
                        {!isCoarsePointer && (
                            <div className={`
                                absolute left-1/2 w-2 h-2 bg-white dark:bg-slate-800 -translate-x-1/2 rotate-45
                                ${selectionMenu.showBelow
                                    ? 'top-0 -translate-y-1/2 border-l border-t border-gray-200 dark:border-slate-700'
                                    : 'bottom-0 translate-y-1/2 border-r border-b border-gray-200 dark:border-slate-700'
                                }
                            `}></div>
                        )}
                    </div>
                )}
            </div>
            ) : mode === 'outline' ? (
            <OutlineView
                existingTitles={existingTitles}
                content={displayContent}
                collapsed={outlineCollapsed}
                setCollapsed={setOutlineCollapsed}
                dragRef={outlineDragRef}
                onJump={(line) => { if (onOutlineJump?.(line)) return; setMode('edit'); setTimeout(() => cmRef.current?.jumpToLine?.(line), 80); }}
                onMove={(from, target, delta) => {
                    const next = moveOutlineBlock(displayContent, from, target, delta);
                    if (next !== displayContent) { updateContent(next); }
                }}
            />
            ) : (
            <div 
                className="reading-view w-full h-full px-6 pt-4 pb-12 prose prose-slate dark:prose-invert max-w-none transition-colors duration-200 flex-1 min-h-[200px] break-words"
                style={{ fontSize: `${fontSize}px` }}
                dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(renderMarkdown(
                    displayContent,
                    new Set(allNotes.filter(n => !n.deletedAt).map(n => n.title))
                ).__html) }}
                onClick={handlePreviewClick}
            />
            )}

            {/* Footer: Related Notes (Cosense-like Layout) */}
            {hasRelatedNotes && !hideRelated && (
                <div className="related-section border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950/50 p-4 lg:p-5 shrink-0 mt-auto">
                    
                    {/* 1. Direct References (Standard Grid) */}
                    {networkData.direct.length > 0 && (
                        <div className="mb-6">
                            <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">Direct References ({networkData.direct.length})</h3>
                            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
                                {networkData.direct.map(({ note: n, direction }) => (
                                    <NoteCard
                                        key={n.id}
                                        note={n}
                                        onLinkClick={onLinkClick}
                                        direction={direction}
                                        mentionTitle={direction === 'in' || direction === 'mutual' ? note.title : undefined}
                                    />
                                ))}
                            </div>
                        </div>
                    )}

                    {/* 2. Indirect (2-Hop) Links Grouped by Hub */}
                    {Object.keys(networkData.hubs).length > 0 && (
                        <div>
                             <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">Related via...</h3>
                             <div className="space-y-6">
                                {(Object.entries(networkData.hubs) as [string, Note[]][]).map(([hubTitle, connectedNotes]) => (
                                    <div key={hubTitle} className="">
                                        <div 
                                            className="inline-flex items-center gap-1.5 px-2 py-1 mb-1 rounded text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer hover:underline"
                                            onClick={() => onLinkClick(hubTitle)}
                                        >
                                            <Link2 size={14} className="text-indigo-400 dark:text-indigo-500" />
                                            {hubTitle}
                                        </div>
                                        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
                                            {(expandedHubs.has(hubTitle) ? connectedNotes : connectedNotes.slice(0, (isLgScreen ? 4 : 2) * 3)).map(n => (
                                                <NoteCard 
                                                    key={n.id} 
                                                    note={n} 
                                                    onLinkClick={onLinkClick} 
                                                />
                                            ))}
                                        </div>
                                        {connectedNotes.length > (isLgScreen ? 4 : 2) * 3 && (
                                            <button
                                                type="button"
                                                onClick={() => setExpandedHubs(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(hubTitle)) next.delete(hubTitle); else next.add(hubTitle);
                                                    return next;
                                                })}
                                                className="mt-2 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 underline"
                                            >
                                                {expandedHubs.has(hubTitle) ? '折りたたむ' : `すべて表示（あと${connectedNotes.length - (isLgScreen ? 4 : 2) * 3}件）`}
                                            </button>
                                        )}
                                    </div>
                                ))}
                             </div>
                        </div>
                    )}
                </div>
            )}
            {/* Clearance for the fixed mobile bottom toolbar */}
            <div className="related-section h-28 shrink-0 md:hidden" />
        </div>
      </div>
      {(pullDist > 0 || pullSyncing) && (
        <div
          className="pull-sync-indicator"
          style={{
            transform: `translate(-50%, ${pullDist - 44}px)`,
            opacity: Math.min(1, pullDist / 40),
          }}
        >
          <RefreshCw
            size={18}
            className={pullSyncing ? 'animate-spin' : ''}
            style={pullSyncing ? undefined : { transform: `rotate(${pullDist * 3}deg)` }}
          />
        </div>
      )}
      {scrollThumb && (
        <div
          className={`editor-scroll-thumb ${scrollThumbActive ? 'is-active' : ''}`}
          style={{ top: scrollThumb.top, height: scrollThumb.height }}
          onPointerDown={(e) => {
            const el = scrollContainerRef.current;
            if (!el) return;
            e.preventDefault();
            pokeScrollThumb();
            const startY = e.clientY;
            const startScroll = el.scrollTop;
            const range = el.scrollHeight - el.clientHeight;
            const track = el.clientHeight - scrollThumb.height;
            const move = (ev: PointerEvent) => {
              if (track > 0) el.scrollTop = startScroll + ((ev.clientY - startY) / track) * range;
              pokeScrollThumb();
            };
            const up = () => {
              window.removeEventListener('pointermove', move);
              window.removeEventListener('pointerup', up);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
          }}
        />
      )}
      </div>
    </div>
  );
};


function renderOutlineInline(text: string, existingTitles?: Set<string>): React.ReactNode {
  const parts: React.ReactNode[] = [];
  const re = /\[\[([^\]]+)\]\]|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const title = m[1].split('|')[0];
      const exists = !existingTitles || existingTitles.has(title);
      parts.push(
        <span key={key++} className={exists ? 'text-[#4c7036] dark:text-[#96c188]' : 'text-[#c0392b]'} style={{ borderBottom: `1px dashed ${exists ? 'var(--rz-accent-2, #96c188)' : '#c0392b'}` }}>
          [[{m[1]}]]
        </span>
      );
    } else if (m[2] !== undefined) {
      parts.push(<span key={key++} className="text-[#4c7036] dark:text-[#96c188] underline">{m[2]}</span>);
    } else if (m[4] !== undefined) {
      parts.push(<strong key={key++}>{m[4]}</strong>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function OutlineView({ content, collapsed, setCollapsed, dragRef, onJump, onMove, compact, existingTitles }: {
  content: string;
  collapsed: Set<number> | null;
  setCollapsed: (s: Set<number>) => void;
  dragRef: React.MutableRefObject<{ line: number; startX: number } | null>;
  onJump: (line: number) => void;
  onMove: (from: number, target: number, depthDelta: number) => void;
  compact?: boolean;
  existingTitles?: Set<string>;
}) {
  const items = parseOutline(content);
  const [dropHint, setDropHint] = React.useState<{ line: number; after: boolean; depthDelta: number } | null>(null);
  const [draggingLine, setDraggingLine] = React.useState<number | null>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const touchDragRef = React.useRef<{ line: number; startX: number; startY: number; active: boolean; timer: number } | null>(null);
  const suppressClickRef = React.useRef(false);
  const dragClientYRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (draggingLine === null) return;
    const container = containerRef.current;
    const prevent = (e: TouchEvent) => e.preventDefault();
    container?.addEventListener('touchmove', prevent, { passive: false });
    const id = window.setInterval(() => {
      const container = containerRef.current;
      const y = dragClientYRef.current;
      if (!container || y === null) return;
      const rect = container.getBoundingClientRect();
      const edge = 48;
      if (y < rect.top + edge) container.scrollTop -= Math.max(2, (rect.top + edge - y) / 4);
      else if (y > rect.bottom - edge) container.scrollTop += Math.max(2, (y - (rect.bottom - edge)) / 4);
    }, 16);
    return () => { window.clearInterval(id); container?.removeEventListener('touchmove', prevent); };
  }, [draggingLine]);
  const depthDeltaAt = (clientX: number, dragLine: number, startX?: number) => {
    // Relative horizontal movement: absolute position made depth jump
    // on narrow sidebars where the finger naturally sits far right.
    if (startX === undefined) return 0;
    const delta = Math.round((clientX - startX) / 36);
    return Math.max(-3, Math.min(2, delta));
  };
  // Initial state: list items with children start collapsed (first
  // level only); headings start open.
  const collapsedSet = collapsed ?? new Set(items.filter(i => i.kind === 'list' && i.hasChildren).map(i => i.line));
  const visible = items.filter(item => !items.some(parent =>
    parent.line < item.line && item.line < parent.endLine && collapsedSet.has(parent.line)));
  const toggle = (line: number) => {
    const next = new Set(collapsedSet);
    if (next.has(line)) next.delete(line); else next.add(line);
    setCollapsed(next);
  };
  return (
    <div ref={containerRef} style={{ touchAction: draggingLine !== null ? 'none' : undefined }} className={`w-full flex-1 min-h-[200px] py-2 overflow-y-auto ${compact ? 'px-0 text-sm' : 'px-1'}`}>
      {visible.length === 0 && <div className="text-slate-400 text-sm px-2">見出しもリストもありません</div>}
      {visible.map(item => (
        <React.Fragment key={item.line}>
        {dropHint?.line === item.line && !dropHint.after && (
          <div className="h-0.5 bg-emerald-500 rounded" style={{ marginLeft: `${Math.max(0, (item.kind === 'heading' ? item.level - 1 : item.level + 1) + dropHint.depthDelta) * 18}px` }} />
        )}
        <div
          data-outline-line={item.line}
          draggable
          onTouchStart={(e) => {
            const startX = e.touches[0].clientX;
            const startY = e.touches[0].clientY;
            const timer = window.setTimeout(() => {
              if (touchDragRef.current?.line === item.line) {
                touchDragRef.current.active = true;
                touchDragRef.current.startX = startX;
                touchDragRef.current.startY = startY;
                setDraggingLine(item.line);
              }
            }, 400);
            touchDragRef.current = { line: item.line, startX, startY, active: false, timer };
          }}
          onTouchMove={(e) => {
            const drag = touchDragRef.current;
            if (!drag) return;
            const dy = e.touches[0].clientY - drag.startY;
            if (!drag.active) {
              // Movement before long-press = scroll/tap, not drag.
              if (Math.abs(dy) > 10 || Math.abs(e.touches[0].clientX - drag.startX) > 10) {
                window.clearTimeout(drag.timer);
                touchDragRef.current = null;
              }
              return;
            }
            e.preventDefault();
            dragClientYRef.current = e.touches[0].clientY;
            const el = document.elementFromPoint(e.touches[0].clientX, e.touches[0].clientY)?.closest('[data-outline-line]') as HTMLElement | null;
            if (el) {
              const rect = el.getBoundingClientRect();
              setDropHint({
                line: Number(el.dataset.outlineLine),
                after: e.touches[0].clientY > rect.top + rect.height / 2,
                depthDelta: depthDeltaAt(e.touches[0].clientX, drag.line, drag.startX),
              });
            }
          }}
          onTouchEnd={(e) => {
            const drag = touchDragRef.current;
            if (drag) window.clearTimeout(drag.timer);
            setDraggingLine(null);
            dragClientYRef.current = null;
            touchDragRef.current = null;
            if (!drag?.active) return;
            suppressClickRef.current = true;
            setTimeout(() => { suppressClickRef.current = false; }, 300);
            const hint = dropHint;
            setDropHint(null);
            if (!hint) return;
            const target = items.find(i => i.line === hint.line);
            if (target) onMove(drag.line, hint.after ? target.endLine : target.line, hint.depthDelta);
          }}
          onDragStart={(e) => { dragRef.current = { line: item.line, startX: e.clientX }; }}
          onDragOver={(e) => {
            e.preventDefault();
            const drag = dragRef.current;
            if (!drag) return;
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setDropHint({
              line: item.line,
              after: e.clientY > rect.top + rect.height / 2,
              depthDelta: depthDeltaAt(e.clientX, drag.line, drag.startX),
            });
          }}
          onDragEnd={() => setDropHint(null)}
          onDrop={(e) => {
            e.preventDefault();
            const drag = dragRef.current;
            setDropHint(null);
            if (!drag) return;
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const after = e.clientY > rect.top + rect.height / 2;
            const depthDelta = depthDeltaAt(e.clientX, drag.line, drag.startX);
            onMove(drag.line, after ? item.endLine : item.line, depthDelta);
            dragRef.current = null;
          }}
          className={`flex items-center gap-1 py-1 px-2 rounded [@media(hover:hover)]:hover:bg-gray-100 [@media(hover:hover)]:dark:hover:bg-slate-800 cursor-pointer select-none ${draggingLine === item.line ? "bg-emerald-100 dark:bg-emerald-900/40 shadow-md scale-[1.02]" : ""}`}
          style={{ marginLeft: `${(item.kind === 'heading' ? (item.level - 1) : item.level + 1) * 18}px`, touchAction: draggingLine === item.line ? 'none' : 'pan-y' }}
          onClick={() => { if (!suppressClickRef.current) onJump(item.line); }}
        >
          {item.hasChildren ? (
            <button
              className="shrink-0 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              onClick={(e) => { e.stopPropagation(); toggle(item.line); }}
            >
              {collapsedSet.has(item.line) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            </button>
          ) : <span className="w-[14px] shrink-0" />}
          <span className={`truncate ${item.kind === 'heading' ? 'font-bold text-slate-800 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300'}`}>
            {item.kind === 'heading' ? '' : (item.marker || '-') + ' '}{renderOutlineInline(item.text, existingTitles)}
          </span>
          {dropHint?.line === item.line && dropHint.depthDelta !== 0 && (
            <span className="ml-2 text-xs text-emerald-600 dark:text-emerald-400 shrink-0">
              {item.kind === 'heading'
                ? '#'.repeat(Math.max(1, Math.min(6, item.level + dropHint.depthDelta)))
                : `階層${dropHint.depthDelta > 0 ? '+' : ''}${dropHint.depthDelta}`}
            </span>
          )}
        </div>
        {dropHint?.line === item.line && dropHint.after && (
          <div className="h-0.5 bg-emerald-500 rounded" style={{ marginLeft: `${Math.max(0, (item.kind === 'heading' ? item.level - 1 : item.level + 1) + dropHint.depthDelta) * 18}px` }} />
        )}
        </React.Fragment>
      ))}
    </div>
  );
}

export default Editor;