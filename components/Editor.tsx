import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { Note, Folder } from '../types';
import WikiLinkPopup from './WikiLinkPopup';
import type { CodeMirrorEditorHandle, SelectionMenuInfo } from './CodeMirrorEditor';
const CodeMirrorEditor = React.lazy(() => import('./CodeMirrorEditor'));
import { extractLinks, renderMarkdown } from '../utils/markdown';
import { sanitizeNoteHtml } from '../utils/sanitize';
import { cycleListMarker } from '../utils/editorTokens';
import { getEditorSession, saveEditorSessionScroll } from '../utils/editorSession';
import { Edit3, Eye, ExternalLink, RefreshCw, Bold, Italic, Strikethrough, Code, Link as LinkIcon, FilePlus, Link2, Info, AlertTriangle, Merge, Globe, Lock, MoreVertical, Trash2, Folder as FolderIcon, FolderOpen, ChevronDown, ArrowDownLeft, ArrowLeftRight, Bookmark, Search } from 'lucide-react';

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
  mode: 'edit' | 'preview';
  onModeChange: (mode: 'edit' | 'preview' | ((prev: 'edit' | 'preview') => 'edit' | 'preview')) => void;
  focusRequest?: { noteId: string; target: 'title' | 'body'; position?: 'start' | 'end'; seq: number } | null;
  editorEngine?: 'legacy' | 'codemirror';
  publishSiteUrl?: string;
  onDeleteNote?: (id: string) => void;
  onToggleBookmark?: (id: string) => void;
}

// Helper to highlight search terms
const highlightSearch = (text: string, query?: string) => {
    if (!query || !text) return text;
    const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escapedQuery})`, 'gi');
    const parts = text.split(regex);
    if (parts.length === 1) return text;
    
    return parts.map((part, i) => 
      regex.test(part) 
          ? <mark key={i} className="bg-yellow-400/50 dark:bg-yellow-500/50 text-inherit rounded-sm">{part}</mark> 
          : part
    );
};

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

// --- Memoized Backdrop Component ---
interface BackdropLineProps {
    line: string;
    index: number;
    isActive: boolean;
    activeSearchQuery: string;
    existingTitles: Set<string>;
    hoveredImageUrl: string | null;
}

const BackdropLine = React.memo(({ 
    line, 
    index, 
    isActive, 
    activeSearchQuery, 
    existingTitles, 
    hoveredImageUrl 
}: BackdropLineProps) => {
    
    // アクティブ行（カーソルがある行）は装飾をせず、検索ハイライトのみ行う
    if (isActive) {
        return (
            <div 
                className="whitespace-pre-wrap break-words bg-transparent min-h-[1.5em] w-full text-slate-800 dark:text-slate-300"
                data-line={index}
            >
                {line ? highlightSearch(line, activeSearchQuery) : <br/>}
            </div>
        );
    }

    let contentNode: React.ReactNode = highlightSearch(line, activeSearchQuery);
    const regex = /(`[^`]+`|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\[\[[^\]]+\]\]|https?:\/\/[^\s)]+)/g;
    const parts = line.split(regex);
    
    if (parts.length > 1) {
        contentNode = parts.map((part, i) => {
            if (part.startsWith('`')) {
                return <span key={i} className="text-amber-600 dark:text-amber-200">{highlightSearch(part, activeSearchQuery)}</span>;
            }
            if (part.startsWith('![') && part.includes('](') && part.endsWith(')')) {
                const match = part.match(/!\[([^\]]*)\]\(([^)]+)\)/);
                if (match) {
                    const alt = match[1];
                    const url = match[2];
                    return (
                        <span key={i} className="text-amber-600 dark:text-amber-500 relative">
                            {'!['}{highlightSearch(alt, activeSearchQuery)}{']('}
                            <span 
                                className="underline decoration-amber-500 cursor-pointer pointer-events-auto relative z-10"
                                data-url={url}
                                data-line-index={index}
                                data-image-preview={url}
                            >
                                {highlightSearch(url, activeSearchQuery)}
                            </span>
                            {')'}
                            <span 
                                className={`
                                    absolute left-0 top-full mt-2 z-50 pointer-events-none select-none px-2
                                    ${hoveredImageUrl === url ? 'block' : 'hidden'}
                                `}
                            >
                                <div className="bg-white dark:bg-slate-800 p-1 border border-gray-200 dark:border-slate-700 shadow-xl animate-in fade-in zoom-in-95 duration-150">
                                    <img 
                                        src={url} 
                                        alt={alt} 
                                        className="max-w-[360px] max-h-[300px] object-contain bg-gray-50 dark:bg-slate-900"
                                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                    />
                                </div>
                            </span>
                        </span>
                    );
                }
                return <span key={i} className="text-amber-600 dark:text-amber-500">{highlightSearch(part, activeSearchQuery)}</span>;
            }
            if (part.startsWith('[') && !part.startsWith('[[') && part.includes('](') && part.endsWith(')')) {
                const match = part.match(/\[([^\]]+)\]\(([^)]+)\)/);
                if (match) {
                    const text = match[1];
                    const url = match[2];
                    return (
                        <span key={i} className="text-blue-600 dark:text-blue-400">
                            {'['}
                            <span className="text-blue-600 dark:text-blue-400">{highlightSearch(text, activeSearchQuery)}</span>
                            {']('}
                            <span 
                                className="underline decoration-blue-500 cursor-pointer pointer-events-auto relative"
                                data-url={url}
                                data-line-index={index}
                            >
                                {highlightSearch(url, activeSearchQuery)}
                            </span>
                            {')'}
                        </span>
                    );
                }
                return <span key={i} className="text-blue-600 dark:text-blue-400">{highlightSearch(part, activeSearchQuery)}</span>;
            }
            if (part.startsWith('[[') && part.endsWith(']]')) {
                const title = part.slice(2, -2);
                const exists = existingTitles.has(title);
                return (
                    <span 
                        key={i} 
                        className={`
                            ${exists 
                                ? 'text-indigo-600 dark:text-indigo-400 underline decoration-indigo-500 pointer-events-auto'
                                : 'text-red-500 dark:text-red-400 hover:text-red-600 dark:hover:text-red-300 underline opacity-60 pointer-events-auto'
                            }
                            relative
                        `}
                        data-link-title={title}
                        data-line-index={index}
                    >
                        {highlightSearch(part, activeSearchQuery)}
                    </span>
                );
            }
            if (part.match(/^https?:\/\//)) {
                return (
                    <span 
                        key={i} 
                        className="text-blue-600 dark:text-blue-400 underline decoration-blue-500 pointer-events-auto relative"
                        data-url={part}
                        data-line-index={index}
                    >
                        {highlightSearch(part, activeSearchQuery)}
                    </span>
                );
            }
            return <span key={i}>{highlightSearch(part, activeSearchQuery)}</span>;
        });
    } else {
        if (line === '') contentNode = <br/>;
    }
    
    return (
        <div 
            className="whitespace-pre-wrap break-words bg-white dark:bg-slate-950 min-h-[1.5em] w-full" 
            data-line={index}
        >
            {contentNode}
        </div>
    );
});

interface BackdropProps {
    content: string;
    activeLineIndex: number;
    activeSearchQuery: string;
    existingTitles: Set<string>;
    hoveredImageUrl: string | null;
    fontSize: number;
}

const Backdrop = React.memo(React.forwardRef<HTMLDivElement, BackdropProps>(({ 
    content, 
    activeLineIndex, 
    activeSearchQuery, 
    existingTitles, 
    hoveredImageUrl,
    fontSize
}, ref) => {
    const lines = content.split('\n');

    return (
        <div 
            ref={ref}
            className="min-h-full px-6 pt-4 pb-12 font-sans text-slate-800 dark:text-slate-300 whitespace-pre-wrap break-words pointer-events-none z-0"
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.6 }}
            aria-hidden="true"
        >
            {lines.map((line, index) => (
                <BackdropLine
                    key={index}
                    line={line}
                    index={index}
                    isActive={index === activeLineIndex}
                    activeSearchQuery={activeSearchQuery}
                    existingTitles={existingTitles}
                    hoveredImageUrl={hoveredImageUrl}
                />
            ))}
        </div>
    );
}));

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

const NoteCard: React.FC<NoteCardProps> = ({ note, onLinkClick, direction = null, mentionTitle }) => {
    const snippet = note.isGhost
        ? null
        : (mentionTitle ? getMentionSnippet(note.content, mentionTitle) : null)
          ?? note.content.replace(/#/g, '').replace(/\[\[/g, '').replace(/\]\]/g, '');
    const thumbnail = note.isGhost ? null : note.content.match(/!\[.*?\]\((.*?)\)/)?.[1] ?? null;
    return (
        <div
            className={`
                related-card relative bg-white dark:bg-slate-900 border rounded-lg p-2.5 shadow-sm hover:shadow-md transition-shadow cursor-pointer flex flex-col h-[116px] overflow-hidden
                ${note.isGhost
                    ? 'border-dashed border-slate-300 dark:border-slate-700 opacity-90'
                    : 'border-gray-200 dark:border-slate-800'}
            `}
            onClick={() => onLinkClick(note.title)}
        >
            <div className="flex gap-2 flex-1 min-h-0">
                <div className={`flex flex-col flex-1 min-w-0 ${thumbnail ? 'pr-[82px]' : ''} ${(direction === 'in' || direction === 'mutual') ? 'pb-4' : ''}`}>
                    <h3 className={`font-bold mb-1 ${thumbnail ? 'line-clamp-2 break-all' : 'truncate'} text-[13px] leading-snug ${note.isGhost ? 'text-slate-600 dark:text-slate-400 italic' : 'text-slate-800 dark:text-slate-200'}`}>
                        {note.title}
                    </h3>
                    <p className={`text-[11px] text-slate-500 dark:text-slate-400 ${thumbnail ? 'line-clamp-2' : 'line-clamp-3'} mb-auto whitespace-pre-wrap leading-relaxed`}>
                        {note.isGhost
                            ? <span className="opacity-50 italic">Click to create this note...</span>
                            : snippet
                        }
                    </p>
                </div>
                {thumbnail && (
                    <img
                        src={thumbnail}
                        alt=""
                        loading="lazy"
                        className="absolute top-0 right-0 h-full w-[74px] rounded-r-lg object-cover"
                    />
                )}
            </div>
            {(direction === 'in' || direction === 'mutual') && (
                <span
                    className="absolute bottom-1.5 left-1.5 text-slate-400 dark:text-slate-500"
                    title={direction === 'in' ? 'Backlink' : 'Mutual link'}
                >
                    {direction === 'in' ? <ArrowDownLeft size={13} /> : <ArrowLeftRight size={13} />}
                </span>
            )}
        </div>
    );
};


const Editor: React.FC<EditorProps> = ({ note, allNotes, folders, onUpdate, onLinkClick, onRefactorLinks, onCreateNoteWithContent, onMergeNotes, fontSize, isActive = true, highlightedLine, searchQuery, showPublishFeature = false, mode, onModeChange, focusRequest, editorEngine = 'codemirror', publishSiteUrl, onDeleteNote, onToggleBookmark }) => {
  const useCodeMirror = editorEngine === 'codemirror';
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // The body editor unmounts in preview mode, so keep its selection here
  // and hand it back when editing resumes (Ctrl+E round-trip).
  const savedBodySelectionRef = useRef<{
    anchor: number;
    head: number;
    direction?: 'forward' | 'backward' | 'none';
  } | null>(null);
  const captureBodySelection = () => {
      if (useCodeMirror) {
          const selection = cmRef.current?.getSelection();
          if (selection) savedBodySelectionRef.current = selection;
      } else if (textareaRef.current) {
          savedBodySelectionRef.current = {
              anchor: textareaRef.current.selectionStart,
              head: textareaRef.current.selectionEnd,
              direction: textareaRef.current.selectionDirection,
          };
      }
  };
  // Mode lives in App (per pane) so it survives note switches, while this
  // component remounts per note (keyed in App) to avoid stale local state.
  const setMode = (next: 'edit' | 'preview' | ((prev: 'edit' | 'preview') => 'edit' | 'preview')) => {
      captureBodySelection();
      // Pass updater functions through so App resolves them against the
      // latest pane mode. Resolving here against `mode` breaks toggling
      // from long-lived listeners (e.g. Ctrl+E) whose closure is stale.
      onModeChange(next);
  };
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [isCoarsePointer, setIsCoarsePointer] = useState(false);
  const [selectionBarBottom, setSelectionBarBottom] = useState(
    'calc(env(safe-area-inset-bottom, 0px) + 74px)',
  );
  const [isLgScreen, setIsLgScreen] = useState(false);
  const [expandedHubs, setExpandedHubs] = useState<Set<string>>(new Set());
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsLgScreen(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const [showInfo, setShowInfo] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);

  const [currentLineIndex, setCurrentLineIndex] = useState<number>(-1);
  const [showPopup, setShowPopup] = useState(false);
  const [popupQuery, setPopupQuery] = useState('');
  const [popupPos, setPopupPos] = useState<{ top?: number; bottom?: number; left: number }>({ top: 0, left: 0 });
  const [cursorIndex, setCursorIndex] = useState(0);
  const [selectionMenu, setSelectionMenu] = useState<{ top: number; left: number; text: string; start: number; end: number; showBelow: boolean } | null>(null);
  const [hoveredImageUrl, setHoveredImageUrl] = useState<string | null>(null);

  const prevSelectionRef = useRef<number>(0);
  const pendingSelectionRef = useRef<{ start: number; end: number; scrollLineIndex?: number } | null>(null);
  const pendingCursorRef = useRef<number | null>(null);
  const isLinkClickRef = useRef(false);
  const touchCursorRef = useRef<{ startX: number; startY: number; startSelection: number; active: boolean } | null>(null);
  const isComposingRef = useRef(false);

  const currentFolder = folders.find(f => f.id === note.folderId);
  const folderOptions = useMemo(() => getFolderOptions(folders), [folders]);

  // Mobile detection
  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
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
    
    if (searchQuery) {
        const timer = setTimeout(() => {
            const content = displayContent;
            const lowerContent = content.toLowerCase();
            const lowerQuery = searchQuery.toLowerCase();
            const index = lowerContent.indexOf(lowerQuery);
            
            if (index !== -1) {
                const lineIndex = content.substring(0, index).split('\n').length - 1;
                if (backdropRef.current) {
                    const lineEl = backdropRef.current.querySelector(`[data-line="${lineIndex}"]`);
                    if (lineEl) {
                        lineEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
                    }
                }
            }
        }, 100);
        return () => clearTimeout(timer);
    }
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
        if (useCodeMirror) {
            cmRef.current?.insertText(e.detail);
            return;
        }
        if (!textareaRef.current) return;
        const textToInsert = e.detail;
        
        const start = textareaRef.current.selectionStart;
        const end = textareaRef.current.selectionEnd;
        const currentValue = textareaRef.current.value;
        
        const newValue = currentValue.substring(0, start) + textToInsert + currentValue.substring(end);
        
        setLocalContent(newValue);
        triggerDebouncedSave();
        
        // Restore cursor after insertion
        pendingCursorRef.current = start + textToInsert.length;
        textareaRef.current.focus();
    };

    window.addEventListener('rhizonote-insert-text', handleInsertText as EventListener);
    return () => window.removeEventListener('rhizonote-insert-text', handleInsertText as EventListener);
  }, [isActive, localContent, useCodeMirror]);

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
    if (!useCodeMirror) return;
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
    if (!useCodeMirror) return;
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
    if (!isActive || !useCodeMirror) return;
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

  // Optimization: Memoize existing titles for backdrop to prevent O(N) iteration on every keystroke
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
  const networkData = useMemo<{ direct: { note: Note; direction: LinkDirection }[]; hubs: Record<string, Note[]> }>(() => {
      const activeAllNotes = allNotes.filter(n => !n.deletedAt);
      const currentTitle = analysisTitle;
      const currentId = note.id;
      
      // OPTIMIZATION: Build a map of noteID -> links array ONCE for this calculation cycle
      const noteLinksMap = new Map<string, string[]>();
      activeAllNotes.forEach(n => {
          // For the current note, use the debounced content instead of the stale content in allNotes
          const content = n.id === currentId ? analysisContent : n.content;
          noteLinksMap.set(n.id, extractLinks(content));
      });

      const getLinksFromMap = (n: Note) => noteLinksMap.get(n.id) || [];

      // 1. Outgoing (using the debounced content of current note)
      const rawLinks = getLinksFromMap({ ...note, id: currentId, content: analysisContent } as Note);
      const outgoingNotes: Note[] = [];
      const seenIds = new Set<string>(); // 重復防止用
      seenIds.add(currentId); // 自分自身は除外

      rawLinks.forEach(linkTitle => {
          let target = activeAllNotes.find(n => n.title === linkTitle);
          
          if (target) {
              if (!seenIds.has(target.id)) {
                  outgoingNotes.push(target);
                  seenIds.add(target.id);
              }
          } else {
              // Ghost (まだ存在しないノート) の場合
              const alreadyAdded = outgoingNotes.some(n => n.title === linkTitle);
              if (!alreadyAdded) {
                  const ghost: Note = {
                      id: `ghost-${linkTitle}`,
                      folderId: null,
                      title: linkTitle,
                      content: 'Missing Note',
                      isGhost: true,
                      updatedAt: Date.now(),
                      createdAt: Date.now(),
                      isBookmarked: false
                  };
                  outgoingNotes.push(ghost);
                  seenIds.add(ghost.id);
              }
          }
      });

      // 2. Backlinks (using pre-calculated map)
      const backlinkAll = activeAllNotes.filter(n =>
          n.id !== currentId && getLinksFromMap(n).includes(currentTitle)
      );
      const backlinkTitles = new Set(backlinkAll.map(n => n.title));
      const backlinkNotes = backlinkAll
          .filter(n => !seenIds.has(n.id)) // 既にOutgoingにあるものは相互としてそちらで出す
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

      // 3. Direct References の完成（方向付き: out=無印 / in=バックリンク / mutual=相互）
      const sortedDirectNotes = [
          ...outgoingNotes.map(note => ({
              note,
              direction: (!note.isGhost && backlinkTitles.has(note.title) ? 'mutual' : 'out') as LinkDirection,
          })),
          ...backlinkNotes.map(note => ({ note, direction: 'in' as LinkDirection })),
      ];

      // 4. Hubs (Related Via) の計算
      const hubs: Record<string, Note[]> = {};

      const directTitles = new Set(sortedDirectNotes.map(d => d.note.title));
      const assignedTitles = new Set<string>();
      sortedDirectNotes.forEach(({ note: neighbor }) => {
          const relatedNotes: Note[] = [];

          if (neighbor.isGhost) {
              // Ghostの場合
              const siblings = activeAllNotes.filter(n => {
                  if (n.id === currentId) return false;
                  return getLinksFromMap(n).includes(neighbor.title);
              });
              relatedNotes.push(...siblings);

          } else {
              // 実在ノートの場合: 
              // A (Current) <-> B (Neighbor) <-> C (Related)
              
              // パターン1: Neighbor -> C
              const neighborLinks = getLinksFromMap(neighbor);
              neighborLinks.forEach(link => {
                  if (link === currentTitle) return; 
                  if (link === neighbor.title) return;

                  const target = activeAllNotes.find(n => n.title === link);
                  if (target && target.id !== currentId) {
                      relatedNotes.push(target);
                  }
              });

              // パターン2: C -> Neighbor
              const incoming = activeAllNotes.filter(n => {
                  if (n.id === currentId) return false;
                  if (n.id === neighbor.id) return false;
                  // Use cached links map
                  return getLinksFromMap(n).includes(neighbor.title);
              });
              relatedNotes.push(...incoming);
          }

          if (relatedNotes.length > 0) {
              // 同じノートは関連リンク全体で1回だけ出す。
              // Directと重なるもの・他グループに出たものは出さない（最初のグループだけ）。
              // ゴースト見出し（AとBが[[X]]を共有）でも同じで、Bがまだ
              // どこにも出ていなければvia Xに出る。
              const unique = relatedNotes
                  .filter(n => !n.isGhost && !directTitles.has(n.title) && !assignedTitles.has(n.title))
                  .filter((n, i, self) => i === self.findIndex(s2 => s2.title === n.title))
                  .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
              unique.forEach(n => assignedTitles.add(n.title));
              if (unique.length > 0) {
                  hubs[neighbor.title] = unique;
              }
          }
      });

      return {
          direct: sortedDirectNotes,
          hubs: hubs
      };
  }, [analysisContent, analysisTitle, allNotes, note.id]);

  const linkCandidates = useMemo(() => {
    const candidates = [...allNotes];
    const existingTitles = new Set(allNotes.map(n => n.title));
    const seenGhostTitles = new Set<string>();

    allNotes.forEach(n => {
        if (n.deletedAt) return;

        const links = extractLinks(n.content);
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
      if (textareaRef.current) {
          textareaRef.current.scrollTop = 0;
          textareaRef.current.setSelectionRange(0, 0);
          prevSelectionRef.current = 0;
          setCurrentLineIndex(-1);
          if (isActive && mode === 'edit' && !useCodeMirror) setTimeout(() => textareaRef.current?.focus(), 10);
      }
      if (backdropRef.current) backdropRef.current.scrollTop = 0;
      setShowPopup(false);
  }, [note.id]);

  useEffect(() => {
    if (mode === 'preview') {
        setSelectionMenu(null);
        setShowPopup(false);
        return;
    }
    if (!isActive) return;
    // On mobile, don't autofocus when navigating between notes: the
    // on-screen keyboard would pop up on every random/link jump.
    // Explicit creation focus goes through focusRequest instead.
    const shouldFocus = window.innerWidth >= 768;
    if (useCodeMirror) {
        // Selection is restored via initialSelection on mount; this covers
        // the already-mounted editor (pane switch back).
        if (shouldFocus) cmRef.current?.focus();
    } else if (textareaRef.current) {
        if (shouldFocus) textareaRef.current.focus();
        const saved = savedBodySelectionRef.current;
        if (saved) {
            const length = textareaRef.current.value.length;
            const anchor = Math.max(0, Math.min(saved.anchor, length));
            const head = Math.max(0, Math.min(saved.head, length));
            const direction = saved.direction ?? (anchor > head ? 'backward' : 'forward');
            textareaRef.current.setSelectionRange(
                Math.min(anchor, head),
                Math.max(anchor, head),
                direction,
            );
            setCursorIndex(head);
            prevSelectionRef.current = head;
            const line = textareaRef.current.value.substring(0, head).split('\n').length - 1;
            setCurrentLineIndex(line);
            backdropRef.current
                ?.querySelector(`[data-line="${line}"]`)
                ?.scrollIntoView({ block: 'nearest' });
        }
    }
  }, [mode, isActive, useCodeMirror]);

  // Explicit focus request from App (new note / ghost / daily note creation).
  // Runs after the generic focus effects above so it wins.
  useEffect(() => {
    if (!focusRequest || focusRequest.noteId !== note.id || !isActive) return;
    const timer = setTimeout(() => {
        if (focusRequest.target === 'title') {
            titleRef.current?.focus();
            titleRef.current?.setSelectionRange(titleRef.current.value.length, titleRef.current.value.length);
        } else if (!useCodeMirror && textareaRef.current) {
            textareaRef.current.focus();
            const pos = focusRequest.position === 'end' ? textareaRef.current.value.length : 0;
            textareaRef.current.setSelectionRange(pos, pos);
        }
    }, 50);
    return () => clearTimeout(timer);
  }, [focusRequest, note.id, isActive]);

  useEffect(() => {
    if (!useCodeMirror && highlightedLine && highlightedLine.noteId === note.id) {
        const timer = setTimeout(() => {
            const targetLine = highlightedLine.lineIndex;
            setCurrentLineIndex(targetLine);
            const lines = displayContent.split('\n');
            if (targetLine < lines.length) {
                // 対象行の前までの文字数を計算（各行の長さ + 改行コード1文字）
                const charIndex = lines.slice(0, targetLine).reduce((acc, line) => acc + line.length + 1, 0);
                
                if (textareaRef.current) {
                    textareaRef.current.focus();
                    textareaRef.current.setSelectionRange(charIndex, charIndex);
                    
                    // エディタの内部状態（カーソル位置管理）も更新
                    setCursorIndex(charIndex);
                    prevSelectionRef.current = charIndex;
                }
            }
            if (backdropRef.current) {
                const lineEl = backdropRef.current.querySelector(`[data-line="${targetLine}"]`);
                if (lineEl) {
                    lineEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
                }
            }
        }, 100);

        return () => clearTimeout(timer);
    }
  }, [highlightedLine, note.id]);

  useLayoutEffect(() => {
    if (textareaRef.current) {
        if (pendingSelectionRef.current) {
            const { start, end, scrollLineIndex } = pendingSelectionRef.current;
            textareaRef.current.setSelectionRange(start, end);
            if (scrollLineIndex !== undefined && backdropRef.current) {
                const lineEl = backdropRef.current.querySelector(`[data-line="${scrollLineIndex}"]`);
                if (lineEl) lineEl.scrollIntoView({ block: 'nearest' });
            }
            const line = displayContent.substring(0, start).split('\n').length - 1;
            setCurrentLineIndex(line);
            prevSelectionRef.current = start;
            savedBodySelectionRef.current = { anchor: start, head: end, direction: 'forward' };
            pendingSelectionRef.current = null;
            pendingCursorRef.current = null;
        } else if (pendingCursorRef.current !== null) {
            textareaRef.current.setSelectionRange(pendingCursorRef.current, pendingCursorRef.current);
            const pos = pendingCursorRef.current;
            prevSelectionRef.current = pos;
            savedBodySelectionRef.current = { anchor: pos, head: pos, direction: 'none' };
            const line = displayContent.substring(0, pos).split('\n').length - 1;
            setCurrentLineIndex(line);
            pendingCursorRef.current = null;
        }
    }
  });

  const updateLineTracking = () => {
      if (textareaRef.current) {
          const pos = textareaRef.current.selectionStart;
          prevSelectionRef.current = pos;
          const line = displayContent.substring(0, pos).split('\n').length - 1;
          setCurrentLineIndex(line);
      }
  };

  const checkAutocomplete = (currentCursor: number, text: string) => {
    const textBefore = text.slice(0, currentCursor);
    const lastOpen = textBefore.lastIndexOf('[[');
    const lastClose = textBefore.lastIndexOf(']]');
    if (lastOpen !== -1 && lastOpen > lastClose) {
        const query = textBefore.slice(lastOpen + 2);
        if (!query.includes('\n') && !query.includes('`')) {
            setPopupQuery(query);
            setShowPopup(true);
            const coords = measureSelection(currentCursor, currentCursor);
            if (coords && containerRef.current) {
                 const containerRect = containerRef.current.getBoundingClientRect();
                 const lineHeight = 24; 
                 const topPos = containerRect.top + coords.top + lineHeight; 
                 const left = containerRect.left + coords.left;
                 const POPUP_EST_HEIGHT = 240; 
                 const viewportHeight = window.innerHeight;
                 if (topPos + POPUP_EST_HEIGHT > viewportHeight) {
                    const bottom = viewportHeight - (containerRect.top + coords.top) - 4;
                    setPopupPos({ bottom, left });
                 } else {
                    setPopupPos({ top: topPos, left });
                 }
            }
            return;
        }
    }
    setShowPopup(false);
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newVal = e.target.value;
    const newCursorPos = e.target.selectionStart;
    
    updateContent(newVal);
    clearSearchHighlight(); // Clear highlight on typing
    
    setCursorIndex(newCursorPos);
    prevSelectionRef.current = newCursorPos;
    savedBodySelectionRef.current = {
        anchor: e.target.selectionStart,
        head: e.target.selectionEnd,
        direction: e.target.selectionDirection,
    };
    const line = newVal.substring(0, newCursorPos).split('\n').length - 1;
    setCurrentLineIndex(line);
    setSelectionMenu(null);
    checkAutocomplete(newCursorPos, newVal);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLTextAreaElement>) => {
      if (!textareaRef.current) return;
      
      textareaRef.current.style.pointerEvents = 'none';
      const el = document.elementFromPoint(e.clientX, e.clientY);
      textareaRef.current.style.pointerEvents = 'auto';
      
      let cursor = 'text';
      let newHoveredImage = null;

      if (el) {
          if (el.hasAttribute('data-link-title') || el.hasAttribute('data-url')) {
              cursor = 'pointer';
          }
          
          const imgUrl = el.getAttribute('data-image-preview');
          if (imgUrl) {
              newHoveredImage = imgUrl;
          }
      }
      
      if (textareaRef.current.style.cursor !== cursor) textareaRef.current.style.cursor = cursor;
      if (hoveredImageUrl !== newHoveredImage) {
          setHoveredImageUrl(newHoveredImage);
      }
  };
  
  const measureSelection = (start: number, end: number) => {
    if (!textareaRef.current) return null;
    const textarea = textareaRef.current;
    const div = document.createElement('div');
    const styles = window.getComputedStyle(textarea);
    const props = [
        'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'line-height', 
        'text-transform', 'word-spacing', 'text-indent', 'white-space', 'word-break', 'overflow-wrap',
        'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
        'border-width', 'box-sizing'
    ];
    props.forEach(prop => div.style.setProperty(prop, styles.getPropertyValue(prop)));
    div.style.position = 'fixed';
    div.style.top = '-9999px';
    div.style.left = '-9999px';
    div.style.width = styles.width;
    div.style.height = 'auto';
    div.style.visibility = 'hidden';
    const content = textarea.value;
    const before = content.substring(0, start);
    const selected = content.substring(start, end);
    const after = content.substring(end);
    div.textContent = before;
    const span = document.createElement('span');
    span.textContent = selected;
    div.appendChild(span);
    div.appendChild(document.createTextNode(after));
    document.body.appendChild(div);
    const spanRect = span.getBoundingClientRect();
    const divRect = div.getBoundingClientRect();
    const relativeTop = spanRect.top - divRect.top;
    const relativeLeft = spanRect.left - divRect.left;
    const width = spanRect.width;
    document.body.removeChild(div);
    return { top: relativeTop, left: relativeLeft + (width / 2) };
  };

  const updateSelectionMenu = () => {
    if (!textareaRef.current || !containerRef.current) return;
    const start = textareaRef.current.selectionStart;
    const end = textareaRef.current.selectionEnd;
    savedBodySelectionRef.current = {
        anchor: start,
        head: end,
        direction: textareaRef.current.selectionDirection,
    };
    if (start !== end) {
        const text = displayContent.substring(start, end);
        let top = 0;
        let left = 0;
        const coords = measureSelection(start, end);
        let showBelow = false; 
        if (coords) {
            top = coords.top;
            left = coords.left;
            if (top < 50) showBelow = true;
        }
        const containerWidth = containerRef.current.getBoundingClientRect().width;
        left = Math.max(90, Math.min(left, containerWidth - 90));
        setSelectionMenu({ top, left, text, start, end, showBelow });
    } else {
        setSelectionMenu(null);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLTextAreaElement>) => {
      clearSearchHighlight(); // Clear highlight on click
      if (textareaRef.current) {
          textareaRef.current.style.pointerEvents = 'none';
          const el = document.elementFromPoint(e.clientX, e.clientY);
          textareaRef.current.style.pointerEvents = 'auto';
          if (el) {
              const url = el.getAttribute('data-url');
              const wikiLink = el.getAttribute('data-link-title');
              if (url || wikiLink) {
                  e.preventDefault(); 
                  e.stopPropagation(); 
                  isLinkClickRef.current = true; 
                  if (url) window.open(url, '_blank');
                  if (wikiLink) onLinkClick(wikiLink);
                  return;
              }
          }
          prevSelectionRef.current = textareaRef.current.selectionStart;
      }
      isLinkClickRef.current = false;
  };

  const handleMouseUp = () => {
    if (isLinkClickRef.current) {
        isLinkClickRef.current = false;
        return; 
    }
    updateSelectionMenu();
    if (textareaRef.current) {
        const pos = textareaRef.current.selectionStart;
        const line = displayContent.substring(0, pos).split('\n').length - 1;
        setCurrentLineIndex(line);
        checkAutocomplete(pos, displayContent);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLTextAreaElement>) => {
    clearSearchHighlight(); // Clear highlight on touch
    if (e.touches.length !== 1 || !textareaRef.current) return;
    if (textareaRef.current.selectionStart !== textareaRef.current.selectionEnd) {
        return;
    }

    const touch = e.touches[0];
    touchCursorRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        startSelection: textareaRef.current.selectionStart,
        active: false 
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLTextAreaElement>) => {
    if (!touchCursorRef.current || !textareaRef.current) return;

    const touch = e.touches[0];
    const deltaX = touch.clientX - touchCursorRef.current.startX;
    const deltaY = touch.clientY - touchCursorRef.current.startY;

    if (!touchCursorRef.current.active) {
        if (Math.abs(deltaX) > 10 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
            touchCursorRef.current.active = true;
        } else if (Math.abs(deltaY) > 10) {
            touchCursorRef.current = null;
            return;
        }
    }

    if (touchCursorRef.current?.active) {
        if (e.cancelable) e.preventDefault();

        const charsMove = Math.round(deltaX / 12);
        const newPos = Math.max(0, Math.min(displayContent.length, touchCursorRef.current.startSelection + charsMove));

        if (textareaRef.current.selectionStart !== newPos) {
            textareaRef.current.setSelectionRange(newPos, newPos);
            
            const line = displayContent.substring(0, newPos).split('\n').length - 1;
            setCurrentLineIndex(line);
            setCursorIndex(newPos);
            
            setSelectionMenu(null);
        }
    }
  };

  const handleTouchEnd = () => {
    touchCursorRef.current = null;
    handleMouseUp(); 
  };
  
  const handleWrapText = (wrapper: string) => {
    if (!selectionMenu) return;
    const { start, end, text } = selectionMenu;
    const isWiki = wrapper === '[[';
    let prefix = wrapper;
    let suffix = wrapper;
    if (isWiki) {
        prefix = '[[';
        suffix = ']]';
    }
    if (useCodeMirror) {
        cmRef.current?.replaceRange(start, end, prefix + text + suffix, start + prefix.length + text.length + suffix.length);
        setSelectionMenu(null);
        return;
    }
    const newValue = displayContent.substring(0, start) + prefix + text + suffix + displayContent.substring(end);
    updateContent(newValue);
    setSelectionMenu(null);
    if(textareaRef.current) {
        textareaRef.current.focus();
        pendingCursorRef.current = start + prefix.length + text.length + suffix.length;
    }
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
    if (useCodeMirror) {
        cmRef.current?.replaceRange(start, end, `[[${title}]]`, start + title.length + 4);
        setSelectionMenu(null);
        return;
    }
    const newValue = displayContent.substring(0, start) + `[[${title}]]` + displayContent.substring(end);
    updateContent(newValue);
    setSelectionMenu(null);
    if(textareaRef.current) {
        textareaRef.current.focus();
        pendingCursorRef.current = start + title.length + 4; 
    }
  };

  const handleContentClick = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    updateSelectionMenu();
    const target = e.target as HTMLTextAreaElement;
    const currentClickIndex = target.selectionStart;
    const content = displayContent;
    const lineStart = content.lastIndexOf('\n', currentClickIndex - 1) + 1;
    let lineEnd = content.indexOf('\n', currentClickIndex);
    if (lineEnd === -1) lineEnd = content.length;
    const lineText = content.slice(lineStart, lineEnd);
    const taskRegex = /^(\s*)([-*]|\d+\.)\s+\[([ x])\]/;
    const match = lineText.match(taskRegex);
    if (match) {
        const fullPrefixLen = match[0].length;
        const openBracketPos = lineStart + fullPrefixLen - 3;
        const closeBracketPos = lineStart + fullPrefixLen - 1;
        if (currentClickIndex >= openBracketPos && currentClickIndex <= closeBracketPos + 1) {
            const isChecked = match[3] === 'x';
            const newState = isChecked ? ' ' : 'x';
            const charIndex = lineStart + fullPrefixLen - 2;
            const newContent = content.slice(0, charIndex) + newState + content.slice(charIndex + 1);
            pendingCursorRef.current = currentClickIndex;
            updateContent(newContent);
            updateLineTracking(); 
            return;
        }
    }
    updateLineTracking();
    checkAutocomplete(currentClickIndex, content);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const target = e.currentTarget as HTMLTextAreaElement;
    
    // Clear search highlight on any key press
    clearSearchHighlight();

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        const start = target.selectionStart;
        const end = target.selectionEnd;
        if (start !== end) {
            const text = target.value.substring(start, end);
            const wrapper = '**';
            const newValue = target.value.substring(0, start) + wrapper + text + wrapper + target.value.substring(end);
            updateContent(newValue);
            pendingSelectionRef.current = { start: start, end: end + 4 };
        }
        return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        const start = target.selectionStart;
        const end = target.selectionEnd;
        if (start !== end) {
            const text = target.value.substring(start, end);
            const wrapper = '*';
            const newValue = target.value.substring(0, start) + wrapper + text + wrapper + target.value.substring(end);
            updateContent(newValue);
            pendingSelectionRef.current = { start: start, end: end + 2 };
        }
        return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === '[') {
        const start = target.selectionStart;
        const end = target.selectionEnd;
        if (start !== end) {
            e.preventDefault();
            e.stopPropagation(); 
            const text = target.value.substring(start, end);
            const newValue = target.value.substring(0, start) + `[[${text}]]` + target.value.substring(end);
            updateContent(newValue);
            pendingCursorRef.current = end + 4; 
            return;
        }
    }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        const start = target.selectionStart;
        const end = target.selectionEnd;
        if (start !== end) {
            const text = displayContent.substring(start, end);
            if (!onCreateNoteWithContent) return;
            const lines = text.split('\n');
            const title = lines[0].trim();
            let content = lines.length > 1 ? lines.slice(1).join('\n').trim() : '';
            content += `\n\nfrom [[${note.title}]]`;
            if (title) {
                 onCreateNoteWithContent(title, content);
                 const newValue = displayContent.substring(0, start) + `[[${title}]]` + displayContent.substring(end);
                 pendingCursorRef.current = start + title.length + 4;
                 updateContent(newValue);
                 setSelectionMenu(null); 
            }
        }
        return;
    }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        const start = target.selectionStart;
        const value = target.value;
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        let lineEnd = value.indexOf('\n', start);
        if (lineEnd === -1) lineEnd = value.length;
        const currentLine = value.slice(lineStart, lineEnd);
        let newLine = currentLine;
        let newPos = start;
        const cycled = cycleListMarker(currentLine);
        newLine = cycled.line;
        const indentLength = currentLine.match(/^\s*/)![0].length;
        if (cycled.cursorShift > 0) {
            if (start >= lineStart + indentLength) newPos = start + cycled.cursorShift;
        } else if (cycled.cursorShift < 0) {
            if (start >= lineStart + indentLength - cycled.cursorShift) newPos = start + cycled.cursorShift;
            else if (start > lineStart + indentLength) newPos = lineStart + indentLength;
        }
        const newValue = value.slice(0, lineStart) + newLine + value.slice(lineEnd);
        updateContent(newValue);
        pendingCursorRef.current = newPos;
        return;
    }
    if ((e.metaKey || e.ctrlKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const start = target.selectionStart;
        const end = target.selectionEnd;
        const value = target.value;
        const lines = value.split('\n');
        const startLineIndex = value.substring(0, start).split('\n').length - 1;
        let endLineIndex = value.substring(0, end).split('\n').length - 1;
        if (end > start && value[end - 1] === '\n') {
             const linesUntilEnd = value.substring(0, end).split('\n');
             if (linesUntilEnd[linesUntilEnd.length - 1] === '') {
                 endLineIndex = Math.max(startLineIndex, endLineIndex - 1);
             }
        }
        if (e.key === 'ArrowUp' && startLineIndex > 0) {
            const lineToMoveDown = lines[startLineIndex - 1];
            const blockToMove = lines.slice(startLineIndex, endLineIndex + 1);
            lines.splice(startLineIndex, blockToMove.length);
            lines.splice(startLineIndex - 1, 0, ...blockToMove);
            const newContent = lines.join('\n');
            updateContent(newContent);
            const shiftAmount = -(lineToMoveDown.length + 1);
            pendingSelectionRef.current = { start: start + shiftAmount, end: end + shiftAmount, scrollLineIndex: startLineIndex - 1 };
        } 
        else if (e.key === 'ArrowDown' && endLineIndex < lines.length - 1) {
             const lineToMoveUp = lines[endLineIndex + 1];
             const blockToMove = lines.slice(startLineIndex, endLineIndex + 1);
             lines.splice(startLineIndex, blockToMove.length);
             lines.splice(startLineIndex + 1, 0, ...blockToMove);
             const newContent = lines.join('\n');
             updateContent(newContent);
             const shiftAmount = lineToMoveUp.length + 1;
             pendingSelectionRef.current = { start: start + shiftAmount, end: end + shiftAmount, scrollLineIndex: endLineIndex + 1 };
        }
        return;
    }
    if (e.key === 'Tab') {
        e.preventDefault();
        const start = target.selectionStart;
        const end = target.selectionEnd;
        const value = target.value;

        const startLineStart = value.lastIndexOf('\n', start - 1) + 1;
        let endLineEnd = value.indexOf('\n', end);
        if (endLineEnd === -1) endLineEnd = value.length;

        const activeLines = value.substring(startLineStart, endLineEnd).split('\n');

        if (e.shiftKey) {
            const newLines = activeLines.map(line => {
                if (line.startsWith('  ')) return line.substring(2);
                if (line.startsWith('\t')) return line.substring(1);
                return line;
            });
            const newBlock = newLines.join('\n');
            const newValue = value.substring(0, startLineStart) + newBlock + value.substring(endLineEnd);
            updateContent(newValue);
            if (start === end) {
                const deletedLength = activeLines[0].length - newLines[0].length;
                pendingCursorRef.current = Math.max(startLineStart, start - deletedLength);
            } else {
                pendingSelectionRef.current = {
                    start: startLineStart,
                    end: startLineStart + newBlock.length
                };
            }
        } else {
            if (start === end) {
                const newValue = value.substring(0, startLineStart) + '  ' + value.substring(startLineStart);
                updateContent(newValue);
                pendingCursorRef.current = start + 2;
                return;
            }
            const newLines = activeLines.map(line => '  ' + line);
            const newBlock = newLines.join('\n');
            const newValue = value.substring(0, startLineStart) + newBlock + value.substring(endLineEnd);
            updateContent(newValue);
            pendingSelectionRef.current = {
                start: startLineStart,
                end: startLineStart + newBlock.length
            };
        }
        return;
    }
    if (showPopup) {
       if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Enter') {
           if (e.key === 'Enter') e.preventDefault();
           return;
       }
    }
    if (e.key === 'Enter') {
      const target = e.target as HTMLTextAreaElement;
      const start = target.selectionStart;
      const value = target.value;
      const currentLineStart = value.lastIndexOf('\n', start - 1) + 1;
      const currentLineEnd = value.indexOf('\n', start);
      const currentLine = value.slice(currentLineStart, currentLineEnd === -1 ? undefined : currentLineEnd);
      const listMatch = currentLine.match(/^(\s*)([-*]|\d+\.)\s/);
      if (listMatch) {
        e.preventDefault();
        const basePrefix = listMatch[0];
        const taskRegex = /^(\s*)([-*]|\d+\.)\s+\[([ x])\]\s/;
        const taskMatch = currentLine.match(taskRegex);
        const fullPrefix = taskMatch ? taskMatch[0] : basePrefix;
        if (currentLine.trim() === fullPrefix.trim()) {
            const newValue = value.slice(0, currentLineStart) + value.slice(start);
            pendingCursorRef.current = currentLineStart;
            updateContent(newValue);
        } else if (start <= currentLineStart + fullPrefix.length) {
            // Cursor at or before the marker: plain newline, no new marker.
            const newValue = value.slice(0, start) + '\n' + value.slice(start);
            pendingCursorRef.current = start + 1;
            updateContent(newValue);
        } else {
            let nextPrefix = basePrefix;
            const numMatch = basePrefix.match(/^(\s*)(\d+)\.\s/);
            if (numMatch) {
                const num = parseInt(numMatch[2], 10);
                nextPrefix = `${numMatch[1]}${num + 1}. `;
            }
            if (taskMatch) nextPrefix = nextPrefix.trimEnd() + ' [ ] ';
            const newValue = value.slice(0, start) + '\n' + nextPrefix + value.slice(start);
            pendingCursorRef.current = start + 1 + nextPrefix.length;
            updateContent(newValue);
        }
      }
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    updateLineTracking();
    updateSelectionMenu();
    const target = e.target as HTMLTextAreaElement;
    checkAutocomplete(target.selectionStart, displayContent);
  };

  const insertWikiLink = (title: string) => {
    if (!textareaRef.current) return;
    const value = displayContent;
    const textBeforeCursor = value.slice(0, cursorIndex);
    const lastOpenBracket = textBeforeCursor.lastIndexOf('[[');
    if (lastOpenBracket !== -1) {
      const newValue = value.slice(0, lastOpenBracket) + `[[${title}]]` + value.slice(cursorIndex);
      pendingCursorRef.current = lastOpenBracket + 2 + title.length + 2;
      updateContent(newValue);
      setShowPopup(false);
    }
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
  const handleCodeMirrorChange = (value: string, cursor: number) => {
    updateContent(value);
    clearSearchHighlight();
    setCursorIndex(cursor);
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
                        setTimeout(() => textareaRef.current?.focus(), 0);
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
                            <div className="absolute right-0 top-full mt-1 w-64 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-2 z-50 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-100 origin-top-right">
                                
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

                                {useCodeMirror && (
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
                                )}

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
                                <div className="w-72 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-4 text-sm animate-in fade-in zoom-in-95 duration-100">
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

                    {useCodeMirror && (
                        <button
                            onClick={() => openNoteSearch(false)}
                            className="p-1.5 rounded transition-colors text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-300"
                            title="Find / Replace in Note (Ctrl+F)"
                        >
                            <Search size={18} />
                        </button>
                    )}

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
            <div className="mt-2 flex items-center justify-between bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800/50 rounded-md px-3 py-2 animate-in fade-in slide-in-from-top-1 duration-200">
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
            <div className="mt-2 flex items-center animate-in fade-in slide-in-from-top-1 duration-200">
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
      <div
        className="flex-1 overflow-y-auto"
        ref={scrollContainerRef}
        onScroll={(e) => { lastScrollTopRef.current = e.currentTarget.scrollTop; }}
      >
        <div className="flex flex-col min-h-full">
            {mode === 'edit' ? (
            <div className="relative w-full flex-1 min-h-[200px]" ref={containerRef}>
                {useCodeMirror ? (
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
                    autoFocus={isActive && window.innerWidth >= 768}
                    existingTitles={existingTitles}
                    currentNoteId={note.id}
                    linkCandidates={linkCandidates}
                    fontSize={fontSize}
                    searchQuery={displaySearchQuery}
                    highlightedLine={cmHighlightedLine}
                    focusSignal={cmFocusSignal}
                    isActive={isActive}
                />
                </React.Suspense>
                ) : (
                <>
                <Backdrop 
                    ref={backdropRef}
                    content={displayContent}
                    activeLineIndex={currentLineIndex}
                    activeSearchQuery={displaySearchQuery}
                    existingTitles={existingTitles}
                    hoveredImageUrl={hoveredImageUrl}
                    fontSize={fontSize}
                />

                <textarea
                ref={textareaRef}
                value={displayContent}
                onChange={handleChange}
                onClick={handleContentClick}
                onSelect={updateSelectionMenu}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseLeave={() => { if(textareaRef.current) textareaRef.current.style.cursor = 'text'; }}
                onMouseUp={handleMouseUp}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                onKeyDown={handleKeyDown}
                onKeyUp={handleKeyUp}
                onBlur={() => {
                    setSelectionMenu(null);
                    saveNow();
                }}
                className={`absolute inset-0 w-full h-full px-6 pt-4 pb-12 bg-transparent caret-indigo-600 dark:caret-slate-200 font-sans resize-none focus:outline-none overflow-hidden z-10 text-transparent`}
                style={{ fontSize: `${fontSize}px`, lineHeight: 1.6 }}
                placeholder="Start typing..."
                spellCheck={false}
                />
                
                {showPopup && (
                <WikiLinkPopup
                    query={popupQuery}
                    notes={linkCandidates}
                    onSelect={insertWikiLink}
                    position={popupPos}
                    onClose={() => setShowPopup(false)}
                    currentNoteId={note.id}
                />
                )}
                </>
                )}
                {selectionMenu && (
                    <div
                        className={`
                            flex items-center bg-white dark:bg-slate-800 shadow-xl border border-gray-200 dark:border-slate-700 ${isCoarsePointer ? 'gap-1' : 'gap-0.5'} animate-in fade-in duration-100
                            ${isCoarsePointer
                                ? 'fixed left-1/2 z-[60] rounded-full px-2.5 py-2 shadow-2xl -translate-x-1/2 bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl'
                                : selectionMenu.showBelow
                                    ? 'absolute z-50 rounded-md p-1 -translate-x-1/2 mt-8 zoom-in-95'
                                    : 'absolute z-50 rounded-md p-1 -translate-x-1/2 -translate-y-full mt-[-10px] zoom-in-95'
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
            {hasRelatedNotes && (
                <div className="related-section border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950/50 p-4 lg:p-5 shrink-0 mt-auto">
                    
                    {/* 1. Direct References (Standard Grid) */}
                    {networkData.direct.length > 0 && (
                        <div className="mb-6">
                            <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">Direct References ({networkData.direct.length})</h3>
                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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
                                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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
            <div className="h-28 shrink-0 md:hidden" />
        </div>
      </div>
    </div>
  );
};

export default Editor;