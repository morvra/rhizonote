import React, { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import { Note, Folder, SortField, SortDirection } from '../types';
import { Search, X, Clock, Calendar, ArrowDownAz, ArrowUp, ArrowDown, Globe, Bookmark, ChevronDown, Check, FolderOpen } from 'lucide-react';
import { findMatchingLines, highlightSegments, noteMatches } from '../utils/searchLines';
import { youtubeThumbnail } from '../utils/youtube';
import { usePullToSync } from './usePullToSync';

interface GridViewProps {
  notes: Note[];
  folders?: Folder[];
  onSelectNote: (id: string, query?: string, lineIndex?: number) => void;
  showPublishFeature?: boolean;
  paneIndex?: number;
  // Bumped when All Notes is opened explicitly (button/shortcut):
  // start at the top instead of restoring the saved position.
  scrollResetSeq?: number;
  // Committed search query, mirrored into the URL (#/all?q=...) by App
  // so searches can be linked and bookmarked.
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  onPullSync?: () => Promise<void> | void;
}

// Session-only All Notes scroll positions, per pane. Restored when
// returning from a note, but only for the same search/sort/filter view;
// not persisted across reloads.
const savedGridScroll = new Map<number, { viewKey: string; scrollTop: number }>();
const handledResetSeq = new Map<number, number>();

const getThumbnail = (content: string): string | null => {
  if (!content) return null;
  const match = content.match(/!\[.*?\]\((.*?)\)/);
  return match ? match[1] : youtubeThumbnail(content);
};

const getSnippet = (content: string): string => {
  if (!content) return '';
  return content
    .replace(/!\[.*?\]\(.*?\)/g, '') // Remove images
    .replace(/\[\[(.*?)\]\]/g, '$1') // Clean wiki links
    .replace(/#{1,6}\s/g, '') // Remove headers
    .replace(/(\*\*|__)(.*?)\1/g, '$2') // Remove bold
    .replace(/(\*|_)(.*?)\1/g, '$2') // Remove italic
    .replace(/`([^`]+)`/g, '$1') // Remove code
    .replace(/\n+/g, ' ') // Flatten newlines
    .trim()
    .slice(0, 150);
};

const NoteCard: React.FC<{
  note: Note;
  onSelect: () => void;
  searchQuery?: string;
  onSelectLine?: (lineIndex: number) => void;
}> = ({ note, onSelect, searchQuery, onSelectLine }) => {
  const thumbnail = getThumbnail(note.content);
  const snippet = getSnippet(note.content);
  const matchingLines = searchQuery ? findMatchingLines(note.content, searchQuery) : [];
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [titleTwoLines, setTitleTwoLines] = useState(false);

  // With a thumbnail, a two-line title leaves room for only one snippet
  // line; measure the rendered title so it adapts to card width.
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 21;
      setTitleTwoLines(el.scrollHeight > lineHeight * 1.5);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [note.title]);

  return (
    <div
        onClick={onSelect}
        className="note-grid-card group relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl overflow-hidden cursor-pointer hover:shadow-lg hover:border-indigo-300 dark:hover:border-indigo-700 transition-all duration-200 flex flex-col aspect-square"
    >
        <div className="pt-2 px-2 pb-3 flex flex-col flex-1 min-h-0 overflow-hidden">
            <h3 ref={titleRef} className={`font-bold text-slate-800 dark:text-slate-200 text-sm mb-2 line-clamp-2 leading-normal group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors break-words shrink-0`}>
                {note.isPublished && <Globe size={13} className="inline-block align-[-2px] mr-1 text-emerald-600 dark:text-emerald-400" />}
                {note.title || 'Untitled'}
            </h3>
            {matchingLines.length > 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {matchingLines.slice(0, thumbnail ? (titleTwoLines ? 1 : 2) : 3).map((line) => {
                  const segments = searchQuery ? highlightSegments(line.text, searchQuery) : null;
                  return (
                    <div
                      key={line.lineIndex}
                      className="truncate hover:text-indigo-600 dark:hover:text-indigo-400"
                      onClick={(e) => { e.stopPropagation(); onSelectLine?.(line.lineIndex); }}
                    >
                      {segments ? segments.map((seg, i) => seg.hit ? <mark key={i} className="bg-yellow-200 dark:bg-yellow-500/40 text-inherit rounded-sm px-px">{seg.text}</mark> : <span key={i}>{seg.text}</span>) : line.text}
                    </div>
                  );
                })}
                {matchingLines.length > (thumbnail ? (titleTwoLines ? 1 : 2) : 3) && (
                  <div className="text-[10px] text-slate-400 dark:text-slate-500">
                    他{matchingLines.length - (thumbnail ? (titleTwoLines ? 1 : 2) : 3)}件
                  </div>
                )}
              </div>
            ) : thumbnail ? null : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed break-words line-clamp-4 md:line-clamp-5">
                  {snippet || <span className="italic opacity-50">No content</span>}
              </p>
            )}
        </div>
        {thumbnail ? (
             <div className="aspect-video w-full bg-gray-100 dark:bg-slate-950 shrink-0 relative overflow-hidden mt-auto">
                <img
                    src={thumbnail}
                    alt="thumbnail"
                    className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-all duration-500"
                    loading="lazy"
                    onError={(e) => {
                        (e.target as HTMLImageElement).style.display = 'none';
                        (e.target as HTMLImageElement).parentElement?.classList.add('hidden');
                    }}
                />
             </div>
        ) : null}
    </div>
  );
};


const SearchResultRow: React.FC<{
  note: Note;
  query: string;
  onSelect: () => void;
  onSelectLine: (lineIndex: number) => void;
}> = ({ note, query, onSelect, onSelectLine }) => {
  const matchingLines = findMatchingLines(note.content, query);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? matchingLines : matchingLines.slice(0, 5);
  return (
    <div
      onClick={onSelect}
      className="note-grid-card relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl px-4 py-3 cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
    >
      {note.isPublished && (
        <span className="absolute top-3 right-3 text-emerald-600 dark:text-emerald-400" title="Published">
          <Globe size={14} />
        </span>
      )}
      <h3 className={`font-bold text-slate-800 dark:text-slate-200 text-sm mb-1 break-words`}>
        {note.title || 'Untitled'}
      </h3>
      {shown.map((line) => {
        const segments = highlightSegments(line.text, query);
        return (
          <div
            key={line.lineIndex}
            className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words hover:text-indigo-600 dark:hover:text-indigo-400"
            onClick={(e) => { e.stopPropagation(); onSelectLine(line.lineIndex); }}
          >
            {segments ? segments.map((seg, i) => seg.hit ? <mark key={i} className="bg-yellow-200 dark:bg-yellow-500/40 text-inherit rounded-sm px-px">{seg.text}</mark> : <span key={i}>{seg.text}</span>) : line.text}
          </div>
        );
      })}
      {matchingLines.length > 5 && (
        <button
          className="text-xs text-slate-400 dark:text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 mt-0.5"
          onClick={(e) => { e.stopPropagation(); setShowAll(!showAll); }}
        >
          {showAll ? '折りたたむ' : `他${matchingLines.length - 5}件`}
        </button>
      )}
    </div>
  );
};

const GridView: React.FC<GridViewProps> = ({ notes, folders = [], onSelectNote, showPublishFeature = false, paneIndex = 0, scrollResetSeq = 0, searchQuery, onSearchQueryChange, onPullSync }) => {
  // Search / sort / published filter persist across note navigation and
  // reloads (localStorage), restored on mount.
  const [savedView] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('rhizonote_grid_view') || '{}');
    } catch {
      return {};
    }
  });
  const [search, setSearch] = useState<string>(
    searchQuery !== undefined ? searchQuery
      : typeof savedView.search === 'string' ? savedView.search : ''
  );
  // Search runs on Enter (not while IME composition is confirming).
  // The committed query lives in App and is mirrored into the URL.
  const [localCommitted, setLocalCommitted] = useState(search);
  const committedSearch = searchQuery !== undefined ? searchQuery : localCommitted;
  const setCommittedSearch = (q: string) => {
    setLocalCommitted(q);
    onSearchQueryChange?.(q);
  };
  // Back/forward or a bookmarked link changes the query from outside.
  useEffect(() => {
    if (searchQuery !== undefined) setSearch(searchQuery);
  }, [searchQuery]);
  const [sortField, setSortField] = useState<SortField>(
    ['updated', 'created', 'name'].includes(savedView.sortField) ? savedView.sortField : 'updated'
  );
  const [sortDirection, setSortDirection] = useState<SortDirection>(
    savedView.sortDirection === 'asc' ? 'asc' : 'desc'
  );

  // 公開済みのみ表示するトグル用ステート
  const [showPublishedOnly, setShowPublishedOnly] = useState(savedView.showPublishedOnly === true);
  // Folder scope: 'all', 'root', or a folder id. Persisted like the rest.
  const [folderScope, setFolderScope] = useState<string>(
    typeof savedView.folderScope === 'string' ? savedView.folderScope : 'all'
  );
  const [openMenu, setOpenMenu] = useState<'folder' | 'sort' | null>(null);
  useEffect(() => {
    if (!openMenu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('[data-grid-menu]')) setOpenMenu(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenMenu(null); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [openMenu]);

  useEffect(() => {
    try {
      localStorage.setItem('rhizonote_grid_view', JSON.stringify({ search: committedSearch, sortField, sortDirection, showPublishedOnly, folderScope }));
    } catch {
      // storage unavailable; view state just won't persist
    }
  }, [committedSearch, sortField, sortDirection, showPublishedOnly, folderScope]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { indicator: pullIndicator } = usePullToSync(scrollRef, onPullSync);

  // Header tap/click scrolls back to the top (event from App toolbar).
  useEffect(() => {
    const handleScrollTop = () => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.addEventListener('rhizonote-scroll-top', handleScrollTop);
    return () => window.removeEventListener('rhizonote-scroll-top', handleScrollTop);
  }, []);

  const viewKey = JSON.stringify([committedSearch, sortField, sortDirection, showPublishedOnly, folderScope]);
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;

  // Restore the saved scroll position once on mount. Notes may still be
  // loading, so retry briefly; user scrolling cancels the retries.
  useEffect(() => {
    if (handledResetSeq.get(paneIndex) !== scrollResetSeq) {
      // Opened explicitly: top of the list, no restore.
      handledResetSeq.set(paneIndex, scrollResetSeq);
      savedGridScroll.delete(paneIndex);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      return;
    }
    const saved = savedGridScroll.get(paneIndex);
    const container = scrollRef.current;
    if (!saved || !container || saved.viewKey !== viewKeyRef.current || saved.scrollTop <= 0) return;
    let cancelled = false;
    const apply = () => {
      if (!cancelled && scrollRef.current) scrollRef.current.scrollTop = saved.scrollTop;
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
    };
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Explicit open while already showing All Notes: back to the top.
  const firstResetRef = useRef(true);
  useEffect(() => {
    if (firstResetRef.current) { firstResetRef.current = false; return; }
    handledResetSeq.set(paneIndex, scrollResetSeq);
    savedGridScroll.delete(paneIndex);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [scrollResetSeq, paneIndex]);

  const folderOptions = useMemo(() => {
    const active = folders.filter(f => !f.deletedAt);
    const byId = new Map(active.map(f => [f.id, f]));
    const pathOf = (f: Folder): string => {
      const parts = [f.name];
      let cur = f;
      while (cur.parentId && byId.has(cur.parentId)) {
        cur = byId.get(cur.parentId)!;
        parts.unshift(cur.name);
      }
      return parts.join(' / ');
    };
    return active
      .map(f => ({ id: f.id, label: pathOf(f) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [folders]);
  const scopeLabel = folderScope === 'all' ? 'All Notes'
    : folderScope === 'root' ? 'Root'
    : folderOptions.find(f => f.id === folderScope)?.label ?? 'All Notes';
  // A deleted/unknown folder scope falls back to all.
  const effectiveScope = folderScope === 'all' || folderScope === 'root'
    || folderOptions.some(f => f.id === folderScope) ? folderScope : 'all';

  const filteredNotes = useMemo(() => {
    // Active notes only
    let activeNotes = notes.filter(n => !n.deletedAt);
    if (effectiveScope === 'root') {
        activeNotes = activeNotes.filter(n => !n.folderId);
    } else if (effectiveScope !== 'all') {
        activeNotes = activeNotes.filter(n => n.folderId === effectiveScope);
    }
    
    // Filter by Published status (機能が有効かつトグルがオンの場合)
    if (showPublishFeature && showPublishedOnly) {
        activeNotes = activeNotes.filter(n => n.isPublished);
    }

    // Filter by Search
    if (committedSearch) {
        activeNotes = activeNotes.filter(n => noteMatches(n.title || '', n.content || '', committedSearch));
    }

    // Sort
    return activeNotes.sort((a, b) => {
        let result = 0;
        if (sortField === 'updated') {
            result = (a.updatedAt || 0) - (b.updatedAt || 0);
        } else if (sortField === 'created') {
             result = (a.createdAt || 0) - (b.createdAt || 0);
        } else if (sortField === 'name') {
            result = (a.title || '').localeCompare(b.title || '');
        }
        
        return sortDirection === 'asc' ? result : -result;
    });
  }, [notes, committedSearch, sortField, sortDirection, showPublishedOnly, showPublishFeature, effectiveScope]);

  // Bookmarked notes pin to the top, in bookmark order; the rest keep the
  // chosen sort. Pinned notes do not repeat in the main grid.
  const pinnedNotes = filteredNotes
    .filter(n => n.isBookmarked)
    .sort((a, b) => (a.bookmarkOrder || 0) - (b.bookmarkOrder || 0));
  const restNotes = filteredNotes.filter(n => !n.isBookmarked);

  const renderCard = (note: Note) => (
    <NoteCard
      key={note.id}
      note={note}
      onSelect={() => onSelectNote(note.id, committedSearch || undefined)}
      searchQuery={committedSearch || undefined}
      onSelectLine={(lineIndex) => onSelectNote(note.id, committedSearch || undefined, lineIndex)}
    />
  );

  const sortOptions: { field: SortField; icon: any; label: string }[] = [
    { field: 'updated', icon: Clock, label: 'Updated' },
    { field: 'created', icon: Calendar, label: 'Created' },
    { field: 'name', icon: ArrowDownAz, label: 'Name' },
  ];
  const currentSort = sortOptions.find(o => o.field === sortField) ?? sortOptions[0];
  const menuItemClass = (active: boolean) =>
    `flex items-center gap-2 w-full px-3 py-2 text-sm text-left transition-colors ${
      active
        ? 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/40'
        : 'text-slate-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800'
    }`;

  return (
    <div className="grid-view relative flex flex-col h-full bg-gray-50 dark:bg-slate-950">
        <div className="px-4 py-3 border-b border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 z-10 shrink-0">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 max-w-7xl mx-auto">
                 {/* Title & Count */}
                 <div className="flex items-center gap-3 shrink-0">
                    <div className="relative" data-grid-menu>
                      <button
                        onClick={() => setOpenMenu(openMenu === 'folder' ? null : 'folder')}
                        className="flex items-center gap-1 text-lg font-bold text-slate-800 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                        title="Select folder"
                      >
                        {scopeLabel}
                        <ChevronDown size={16} className={`transition-transform ${openMenu === 'folder' ? 'rotate-180' : ''}`} />
                      </button>
                      {openMenu === 'folder' && (
                        <div className="absolute left-0 top-full mt-1 min-w-52 max-h-80 overflow-y-auto bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-lg py-1 z-20">
                          {[{ id: 'all', label: 'All Notes' }, { id: 'root', label: 'Root' }, ...folderOptions].map(opt => (
                            <button
                              key={opt.id}
                              className={menuItemClass(effectiveScope === opt.id)}
                              onClick={() => { setFolderScope(opt.id); setOpenMenu(null); }}
                            >
                              <FolderOpen size={14} className="shrink-0 opacity-60" />
                              <span className="flex-1 truncate">{opt.label}</span>
                              {effectiveScope === opt.id && <Check size={14} className="shrink-0" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        {filteredNotes.length}
                    </span>
                 </div>

                 {/* Controls Group: Search & Sort */}
                 <div className="flex items-center gap-3 flex-1 md:justify-end w-full md:w-auto">
                    {/* Search */}
                    <div className="relative flex-1 md:max-w-sm">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                        <input
                            type="search"
                            enterKeyHint="search"
                            placeholder="Search notes (Enter)..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            setCommittedSearch(search);
                            (e.target as HTMLInputElement).blur();
                        }
                    }}
                            className="w-full pl-9 pr-9 py-1.5 bg-gray-100 dark:bg-slate-800 border-none rounded-md focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-200 placeholder-slate-400 text-sm"
                        />
                        {search && (
                            <button 
                                onClick={() => { setSearch(''); setCommittedSearch(''); }}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    {/* Published Filter Toggle (機能が有効な場合のみ表示) */}
                    {showPublishFeature && (
                        <button
                            onClick={() => setShowPublishedOnly(!showPublishedOnly)}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border ${
                                showPublishedOnly
                                    ? 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                    : 'bg-white dark:bg-slate-900 border-gray-200 dark:border-slate-800 text-slate-500 hover:bg-gray-50 dark:hover:bg-slate-800 dark:text-slate-400'
                            }`}
                            title={showPublishedOnly ? "Show All Notes" : "Show Published Only"}
                        >
                            <Globe size={14} />
                            <span className="hidden sm:inline">Published</span>
                        </button>
                    )}

                    {/* Sort dropdown */}
                    <div className="relative shrink-0" data-grid-menu>
                      <button
                        onClick={() => setOpenMenu(openMenu === 'sort' ? null : 'sort')}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors"
                        title="Sort"
                      >
                        <currentSort.icon size={14} />
                        <span className="hidden sm:inline">{currentSort.label}</span>
                        {sortDirection === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
                        <ChevronDown size={12} className={`transition-transform ${openMenu === 'sort' ? 'rotate-180' : ''}`} />
                      </button>
                      {openMenu === 'sort' && (
                        <div className="absolute right-0 top-full mt-1 min-w-44 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-lg py-1 z-20">
                          {sortOptions.map(opt => (
                            <button
                              key={opt.field}
                              className={menuItemClass(sortField === opt.field)}
                              onClick={() => {
                                if (sortField !== opt.field) {
                                  setSortField(opt.field);
                                  setSortDirection(opt.field === 'name' ? 'asc' : 'desc');
                                }
                                setOpenMenu(null);
                              }}
                            >
                              <opt.icon size={14} className="shrink-0 opacity-60" />
                              <span className="flex-1">{opt.label}</span>
                              {sortField === opt.field && <Check size={14} className="shrink-0" />}
                            </button>
                          ))}
                          <div className="border-t border-gray-100 dark:border-slate-800 mt-1 pt-1">
                            <button
                              className={menuItemClass(false)}
                              onClick={() => { setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc'); setOpenMenu(null); }}
                            >
                              {sortDirection === 'asc' ? <ArrowDown size={14} className="shrink-0 opacity-60" /> : <ArrowUp size={14} className="shrink-0 opacity-60" />}
                              <span className="flex-1">{sortDirection === 'asc' ? 'Descending' : 'Ascending'}</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                 </div>
            </div>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col">
        {pullIndicator}
        <div
            className="flex-1 overflow-y-auto p-6 pb-20 md:pb-6"
            ref={scrollRef}
            onScroll={(e) => {
                savedGridScroll.set(paneIndex, {
                    viewKey: viewKeyRef.current,
                    scrollTop: e.currentTarget.scrollTop,
                });
            }}
        >
            {pinnedNotes.length > 0 && (
                <div className="max-w-7xl mx-auto mb-8">
                    <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">
                        <Bookmark size={13} /> Bookmarks
                    </h3>
                    {committedSearch ? (
                        <div className="flex flex-col gap-2 max-w-3xl">
                            {pinnedNotes.map((note) => (
                                <SearchResultRow
                                    key={note.id}
                                    note={note}
                                    query={committedSearch}
                                    onSelect={() => onSelectNote(note.id, committedSearch)}
                                    onSelectLine={(lineIndex) => onSelectNote(note.id, committedSearch, lineIndex)}
                                />
                            ))}
                        </div>
                    ) : (
                        <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(160px,1fr))]">
                            {pinnedNotes.map(renderCard)}
                        </div>
                    )}
                </div>
            )}
            {committedSearch ? (
                <div className="flex flex-col gap-2 max-w-3xl mx-auto">
                    {restNotes.map((note) => (
                        <SearchResultRow
                            key={note.id}
                            note={note}
                            query={committedSearch}
                            onSelect={() => onSelectNote(note.id, committedSearch)}
                            onSelectLine={(lineIndex) => onSelectNote(note.id, committedSearch, lineIndex)}
                        />
                    ))}
                </div>
            ) : (
                <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(160px,1fr))] max-w-7xl mx-auto">
                    {restNotes.map(renderCard)}
                </div>
            )}
            {filteredNotes.length === 0 && (
                <div className="text-center text-slate-500 dark:text-slate-400 mt-20">
                    No notes found matching "{search}"
                </div>
            )}
        </div>
        </div>
    </div>
  );
};

export default GridView;