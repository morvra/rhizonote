import React, { useState, useRef } from 'react';
import { Note, Folder, SortField, SortDirection } from '../types';
import { Bookmark, Plus, Search, Trash2, Folder as FolderIcon, FolderOpen, ChevronRight, ChevronDown, Settings, Edit2, RotateCcw, AlertTriangle, X, LayoutGrid, Calendar } from 'lucide-react';
import { findMatchingLines, highlightSegments, noteMatches, MatchingLine } from '../utils/searchLines';

// HTML5 drag-and-drop is desktop-only; on touch it fights long-press.
const canDrag = () =>
  typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;

const noSelectStyle: React.CSSProperties = {
  WebkitTouchCallout: 'none',
  WebkitUserSelect: 'none',
  userSelect: 'none',
};

interface SidebarProps {
  isOpen: boolean;
  isVisible: boolean;
  onCloseMobile: () => void;
  notes: Note[];
  folders: Folder[];
  activeNoteId: string | null;
  onSelectNote: (id: string, query?: string, lineIndex?: number) => void;
  onCreateNote: () => void;
  onCreateFolder: (parentId: string | null) => void;
  onDeleteNote: (id: string) => void;
  onDeleteFolder: (id: string) => void;
  onRenameFolder: (id: string) => void;
  onRenameNote: (id: string) => void;
  onToggleBookmark: (id: string) => void;
  onReorderBookmark?: (draggedId: string, targetId: string) => void;
  onMoveNote: (noteId: string, folderId: string | null) => void;
  onMoveFolder: (folderId: string, parentId: string | null) => void;
  sortField: SortField;
  sortDirection: SortDirection;
  width?: number;
  onOpenSettings: () => void;
  expandedFolderIds: string[];
  onToggleFolderExpand: (folderId: string) => void;
  onRestoreNote: (id: string) => void;
  onRestoreFolder: (id: string) => void;
  onPermanentDeleteNote: (id: string) => void;
  onPermanentDeleteFolder: (id: string) => void;
  onTitleClick?: () => void;
  onOpenGrid?: () => void;
  onOpenDaily?: () => void;
  dragOffset?: number | null;
  backdropProgress?: number;
}

interface NoteItemProps {
  note: Note;
  activeNoteId: string | null;
  onSelect: (id: string, query?: string, lineIndex?: number) => void;
  onToggleBookmark: (id: string) => void;
  onDelete: (id: string) => void;
  onNoteDrop?: (sourceId: string, targetId: string) => void;
  isTrash?: boolean;
  onRestore?: (id: string) => void;
  onPermanentDelete?: (id: string) => void;
  searchLines?: MatchingLine[];
  searchQuery?: string;
  folders?: Folder[];
  onMoveNote?: (noteId: string, folderId: string | null) => void;
  onRenameNote?: (id: string) => void;
}

const NoteItem: React.FC<NoteItemProps> = ({
  note,
  activeNoteId,
  onSelect,
  onToggleBookmark,
  onDelete,
  onNoteDrop,
  isTrash,
  onRestore,
  onPermanentDelete,
  searchLines,
  searchQuery,
  folders,
  onMoveNote,
  onRenameNote
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showAllLines, setShowAllLines] = useState(false);
  const [showFolders, setShowFolders] = useState(false);
  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const cancelLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  const startLongPress = (x: number, y: number) => {
    if (isTrash) return;
    touchStart.current = { x, y };
    cancelLongPress();
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      setShowFolders(false);
      setMenuOpen(true);
    }, 500);
  };
  const moveLongPress = (x: number, y: number) => {
    if (!touchStart.current) return;
    if (Math.hypot(x - touchStart.current.x, y - touchStart.current.y) > 10) cancelLongPress();
  };
  const folderPath = (folder: Folder): string => {
    const names = [folder.name];
    let parent = folders?.find(f => f.id === folder.parentId);
    while (parent) {
      names.unshift(parent.name);
      parent = folders?.find(f => f.id === parent!.parentId);
    }
    return names.join(' / ');
  };

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation(); // Prevent parent folder from being dragged
    e.dataTransfer.setData('noteId', note.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (onNoteDrop && !isTrash) {
        e.preventDefault();
        setIsDragOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (onNoteDrop && !isTrash) {
        e.preventDefault();
        setIsDragOver(false);
        const sourceId = e.dataTransfer.getData('noteId');
        if (sourceId && sourceId !== note.id) {
            onNoteDrop(sourceId, note.id);
            e.stopPropagation(); // Only stop if we handled it
        }
    }
  };

  return (
    <div
      draggable={!isTrash && canDrag()}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`group relative flex items-center px-2 py-2 md:py-1.5 ml-2 mb-px cursor-pointer transition-colors select-none ${
        note.id === activeNoteId
          ? 'bg-indigo-100 dark:bg-indigo-600/20 text-indigo-700 dark:text-indigo-300 border-l-2 border-indigo-500'
          : 'text-slate-600 dark:text-slate-400 hover:bg-gray-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-200 border-l-2 border-transparent'
      } ${isDragOver ? 'ring-2 ring-indigo-400 dark:ring-indigo-500' : ''}`}
      onClick={() => {
        if (longPressFired.current) { longPressFired.current = false; return; }
        if (!isTrash) onSelect(note.id);
      }}
      onTouchStart={(e) => startLongPress(e.touches[0].clientX, e.touches[0].clientY)}
      onTouchMove={(e) => moveLongPress(e.touches[0].clientX, e.touches[0].clientY)}
      onTouchEnd={cancelLongPress}
      onTouchCancel={cancelLongPress}
      onContextMenu={(e) => {
        if (isTrash) return;
        e.preventDefault();
        setShowFolders(false);
        setMenuOpen(true);
      }}
      style={noSelectStyle}
    >
      <div className="flex flex-col w-full overflow-hidden">
        <div className="flex items-center gap-2 truncate w-full pl-[10px]">
            <span className={`text-sm md:text-xs truncate font-normal ${isTrash ? 'line-through text-slate-400' : ''}`}>{note.title || 'Untitled'}</span>
        </div>
        {searchLines && searchLines.length > 0 && (
            <div className="pl-[10px] w-full">
                {(showAllLines ? searchLines : searchLines.slice(0, 3)).map((line) => {
                    const segments = searchQuery ? highlightSegments(line.text, searchQuery) : null;
                    return (
                        <div
                            key={line.lineIndex}
                            className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 truncate w-full hover:text-indigo-600 dark:hover:text-indigo-400"
                            onClick={(e) => {
                                e.stopPropagation();
                                onSelect(note.id, searchQuery, line.lineIndex);
                            }}
                        >
                            {segments ? segments.map((seg, i) => seg.hit ? <mark key={i} className="bg-yellow-200 dark:bg-yellow-500/40 text-inherit rounded-sm px-px">{seg.text}</mark> : <span key={i}>{seg.text}</span>) : line.text}
                        </div>
                    );
                })}
                {searchLines.length > 3 && (
                    <button
                        className="text-[10px] text-slate-400 dark:text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400"
                        onClick={(e) => { e.stopPropagation(); setShowAllLines(!showAllLines); }}
                    >
                        {showAllLines ? '折りたたむ' : `他${searchLines.length - 3}件`}
                    </button>
                )}
            </div>
        )}
      </div>
      
      {/* Action Icons - Absolute Positioned to avoid taking up space when hidden */}
      <div className={`absolute right-1 top-1/2 -translate-y-1/2 items-center gap-1 transition-opacity bg-inherit ${isTrash ? "flex md:opacity-0 md:group-hover:opacity-100" : "hidden md:flex opacity-0 group-hover:opacity-100"}`}>
        {!isTrash ? (
            <>
                <button
                onClick={(e) => {
                    e.stopPropagation();
                    onToggleBookmark(note.id);
                }}
                onMouseDown={(e) => e.stopPropagation()} 
                className={`p-1 md:p-0.5 rounded hover:bg-gray-300 dark:hover:bg-slate-700 ${note.isBookmarked ? 'text-yellow-600 dark:text-yellow-500' : 'text-slate-400 dark:text-slate-500'}`}
                title={note.isBookmarked ? 'Remove Bookmark' : 'Bookmark'}
                >
                <Bookmark size={14} fill={note.isBookmarked ? 'currentColor' : 'none'} />
                </button>
                <button
                onClick={(e) => {
                    e.stopPropagation();
                    onDelete(note.id);
                }}
                onMouseDown={(e) => e.stopPropagation()} 
                className="p-1 md:p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/50 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                title="Move to Trash"
                >
                <Trash2 size={14} />
                </button>
            </>
        ) : (
            <>
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        onRestore && onRestore(note.id);
                    }}
                    className="p-1 md:p-0.5 rounded hover:bg-green-100 dark:hover:bg-green-900/50 text-slate-400 hover:text-green-600 dark:hover:text-green-400"
                    title="Restore Note"
                >
                    <RotateCcw size={14} />
                </button>
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        onPermanentDelete && onPermanentDelete(note.id);
                    }}
                    className="p-1 md:p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/50 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    title="Delete Permanently"
                >
                    <AlertTriangle size={14} />
                </button>
            </>
        )}
      </div>
      {menuOpen && !isTrash && (
        <div className="fixed inset-0 z-[80]" onClick={(e) => { e.stopPropagation(); setMenuOpen(false); }}>
          <div className="absolute inset-0 bg-black/40" />
          <div
            className="absolute inset-x-0 bottom-0 bg-white dark:bg-slate-900 rounded-t-2xl p-4 pb-8 shadow-2xl max-h-[75vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate mb-3 px-1">{note.title || 'Untitled'}</div>
            {!showFolders ? (
              <div className="space-y-1">
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => setShowFolders(true)}
                >
                  <FolderIcon size={16} /> フォルダへ移動
                </button>
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => { setMenuOpen(false); onRenameNote?.(note.id); }}
                >
                  <Edit2 size={16} /> リネーム
                </button>
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => { onToggleBookmark(note.id); setMenuOpen(false); }}
                >
                  <Bookmark size={16} fill={note.isBookmarked ? 'currentColor' : 'none'} />
                  {note.isBookmarked ? 'ブックマークを外す' : 'ブックマーク'}
                </button>
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center gap-3"
                  onClick={() => { onDelete(note.id); setMenuOpen(false); }}
                >
                  <Trash2 size={16} /> 削除
                </button>
                <button
                  className="w-full text-center px-3 py-3 rounded-lg text-sm text-slate-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800"
                  onClick={() => setMenuOpen(false)}
                >
                  キャンセル
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => { onMoveNote?.(note.id, null); setMenuOpen(false); }}
                >
                  <FolderIcon size={16} /> Root{!note.folderId ? '（現在）' : ''}
                </button>
                {(folders ?? []).map(folder => (
                  <button
                    key={folder.id}
                    className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                    onClick={() => { onMoveNote?.(note.id, folder.id); setMenuOpen(false); }}
                  >
                    <FolderIcon size={16} /> {folderPath(folder)}{note.folderId === folder.id ? '（現在）' : ''}
                  </button>
                ))}
                <button
                  className="w-full text-center px-3 py-3 rounded-lg text-sm text-slate-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800"
                  onClick={() => setShowFolders(false)}
                >
                  戻る
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const FolderItem: React.FC<{
  folder: Folder;
  allFolders: Folder[];
  allNotes: Note[];
  activeNoteId: string | null;
  onSelectNote: (id: string) => void;
  onToggleBookmark: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onCreateFolder: (parentId: string) => void;
  onDeleteFolder: (id: string) => void;
  onRenameFolder: (id: string) => void;
  onRenameNote: (id: string) => void;
  onMoveNote: (noteId: string, folderId: string | null) => void;
  onMoveFolder: (folderId: string, parentId: string | null) => void;
  sortField: SortField;
  sortDirection: SortDirection;
  expandedFolderIds: string[];
  onToggleExpand: (id: string) => void;
}> = ({ 
  folder, 
  allFolders, 
  allNotes, 
  activeNoteId, 
  onSelectNote, 
  onToggleBookmark, 
  onDeleteNote, 
  onCreateFolder, 
  onDeleteFolder, 
  onRenameFolder, 
  onRenameNote, 
  onMoveNote, 
  onMoveFolder, 
  sortField,
  sortDirection,
  expandedFolderIds,
  onToggleExpand
}) => {
  const isExpanded = expandedFolderIds.includes(folder.id);
  const [isDragOver, setIsDragOver] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showMoveTargets, setShowMoveTargets] = useState(false);
  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const cancelLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  const startLongPress = (x: number, y: number) => {
    touchStart.current = { x, y };
    cancelLongPress();
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      setShowMoveTargets(false);
      setMenuOpen(true);
    }, 500);
  };
  const moveLongPress = (x: number, y: number) => {
    if (!touchStart.current) return;
    if (Math.hypot(x - touchStart.current.x, y - touchStart.current.y) > 10) cancelLongPress();
  };
  const descendantIds = (id: string): string[] =>
    allFolders.filter(f => f.parentId === id).flatMap(f => [f.id, ...descendantIds(f.id)]);
  const moveTargets = allFolders.filter(
    f => f.id !== folder.id && !descendantIds(folder.id).includes(f.id)
  );
  const folderPath = (target: Folder): string => {
    const names = [target.name];
    let parent = allFolders.find(f => f.id === target.parentId);
    while (parent) {
      names.unshift(parent.name);
      parent = allFolders.find(f => f.id === parent!.parentId);
    }
    return names.join(' / ');
  };

  // Filter children
  const childFolders = allFolders.filter(f => f.parentId === folder.id);
  const childNotes = allNotes.filter(n => n.folderId === folder.id);

  // Sort children
  // Folders are always sorted by name (asc)
  const sortedFolders = sortItems(childFolders, 'name', 'asc') as Folder[];
  // Notes follow the user selection
  const sortedNotes = sortItems(childNotes, sortField, sortDirection) as Note[];

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    
    const noteId = e.dataTransfer.getData('noteId');
    const folderId = e.dataTransfer.getData('folderId');
    
    if (noteId) {
      onMoveNote(noteId, folder.id);
      e.stopPropagation(); // Stop bubbling if handled
      // Removed auto-expansion when dropping a note
    } else if (folderId && folderId !== folder.id) {
        onMoveFolder(folderId, folder.id);
        e.stopPropagation(); // Stop bubbling if handled
        // Do NOT force expand when moving a folder, preserving user state
    }
  };

  const handleDragStart = (e: React.DragEvent) => {
      e.stopPropagation(); // Prevent parent folder from being dragged (if nested)
      e.dataTransfer.setData('folderId', folder.id);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  return (
    <div 
      className={`mb-px transition-colors ${isDragOver ? 'bg-indigo-50 dark:bg-slate-800/50 ring-1 ring-indigo-500' : ''}`}
      draggable={canDrag()}
      onDragStart={handleDragStart}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      <div 
        className={`group relative flex items-center px-2 py-2 md:py-1.5 cursor-pointer select-none text-slate-500 dark:text-slate-400 transition-colors ${
          isDragOver 
            ? 'text-indigo-600 dark:text-indigo-200' 
            : 'hover:bg-gray-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
        onClick={() => {
          if (longPressFired.current) { longPressFired.current = false; return; }
          onToggleExpand(folder.id);
        }}
        onTouchStart={(e) => startLongPress(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchMove={(e) => moveLongPress(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchEnd={cancelLongPress}
        onTouchCancel={cancelLongPress}
        onContextMenu={(e) => {
          e.preventDefault();
          setShowMoveTargets(false);
          setMenuOpen(true);
        }}
        style={noSelectStyle}
      >
        <div className="flex items-center gap-1 font-normal text-sm md:text-xs pointer-events-none w-full">
          {isExpanded 
            ? <ChevronDown className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" /> 
            : <ChevronRight className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
          }
          {isExpanded 
            ? <FolderOpen className="text-indigo-500 dark:text-indigo-400 w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" /> 
            : <FolderIcon className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
          }
          <span className="ml-1 select-none truncate">{folder.name}</span>
        </div>
        
        {/* Action Icons - Absolute Positioned */}
        <div className={`absolute right-1 top-1/2 -translate-y-1/2 items-center gap-1 transition-opacity bg-inherit ${isTrash ? "flex md:opacity-0 md:group-hover:opacity-100" : "hidden md:flex opacity-0 group-hover:opacity-100"}`}>
            <button
                onClick={(e) => {
                    e.stopPropagation();
                    onRenameFolder(folder.id);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                className="p-1 md:p-0.5 hover:text-slate-800 dark:hover:text-white"
                title="Rename Folder"
            >
                <Edit2 size={14} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCreateFolder(folder.id);
                // Expand to show new subfolder
                if (!isExpanded) onToggleExpand(folder.id);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className="p-1 md:p-0.5 hover:text-slate-800 dark:hover:text-white"
              title="New Subfolder"
            >
               <Plus size={14} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDeleteFolder(folder.id);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className="p-1 md:p-0.5 hover:text-red-500 dark:hover:text-red-400"
              title="Move to Trash"
            >
               <Trash2 size={14} />
            </button>
        </div>
      </div>
      
      {menuOpen && (
        <div className="fixed inset-0 z-[80]" onClick={(e) => { e.stopPropagation(); setMenuOpen(false); }}>
          <div className="absolute inset-0 bg-black/40" />
          <div
            className="absolute inset-x-0 bottom-0 bg-white dark:bg-slate-900 rounded-t-2xl p-4 pb-8 shadow-2xl max-h-[75vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate mb-3 px-1">{folder.name}</div>
            {!showMoveTargets ? (
              <div className="space-y-1">
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => { setMenuOpen(false); onRenameFolder(folder.id); }}
                >
                  <Edit2 size={16} /> リネーム
                </button>
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => setShowMoveTargets(true)}
                >
                  <FolderIcon size={16} /> フォルダへ移動
                </button>
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => {
                    setMenuOpen(false);
                    onCreateFolder(folder.id);
                    if (!isExpanded) onToggleExpand(folder.id);
                  }}
                >
                  <Plus size={16} /> サブフォルダを作成
                </button>
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center gap-3"
                  onClick={() => { setMenuOpen(false); onDeleteFolder(folder.id); }}
                >
                  <Trash2 size={16} /> フォルダを削除
                </button>
                <button
                  className="w-full text-center px-3 py-3 rounded-lg text-sm text-slate-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800"
                  onClick={() => setMenuOpen(false)}
                >
                  キャンセル
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                <button
                  className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                  onClick={() => { onMoveFolder(folder.id, null); setMenuOpen(false); }}
                >
                  <FolderIcon size={16} /> Root{!folder.parentId ? '（現在）' : ''}
                </button>
                {moveTargets.map(target => (
                  <button
                    key={target.id}
                    className="w-full text-left px-3 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 flex items-center gap-3"
                    onClick={() => { onMoveFolder(folder.id, target.id); setMenuOpen(false); }}
                  >
                    <FolderIcon size={16} /> {folderPath(target)}{folder.parentId === target.id ? '（現在）' : ''}
                  </button>
                ))}
                <button
                  className="w-full text-center px-3 py-3 rounded-lg text-sm text-slate-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800"
                  onClick={() => setShowMoveTargets(false)}
                >
                  戻る
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {isExpanded && (
        <div className="border-l border-gray-300 dark:border-slate-800 ml-2 pl-1 mt-0.5 min-h-[2px]">
          {sortedFolders.map(subFolder => (
              <FolderItem
                  key={subFolder.id}
                  folder={subFolder}
                  allFolders={allFolders}
                  allNotes={allNotes}
                  activeNoteId={activeNoteId}
                  onSelectNote={onSelectNote}
                  onToggleBookmark={onToggleBookmark}
                  onDeleteNote={onDeleteNote}
                  onCreateFolder={onCreateFolder}
                  onDeleteFolder={onDeleteFolder}
                  onRenameFolder={onRenameFolder}
                  onRenameNote={onRenameNote}
                  onMoveNote={onMoveNote}
                  onMoveFolder={onMoveFolder}
                  sortField={sortField}
                  sortDirection={sortDirection}
                  expandedFolderIds={expandedFolderIds}
                  onToggleExpand={onToggleExpand}
              />
          ))}
          {sortedNotes.map(note => (
             <NoteItem
               key={note.id}
               note={note}
               activeNoteId={activeNoteId}
               onSelect={onSelectNote}
               onToggleBookmark={onToggleBookmark}
               onDelete={onDeleteNote}
               folders={allFolders}
               onMoveNote={onMoveNote}
               onRenameNote={onRenameNote}
             />
          ))}
          {sortedFolders.length === 0 && sortedNotes.length === 0 && (
             <div className="text-xs md:text-[10px] text-slate-400 dark:text-slate-600 px-4 py-0.5 italic pointer-events-none">Empty</div>
          )}
        </div>
      )}
    </div>
  );
};

// Helper for sorting
function sortItems(items: any[], field: SortField, direction: SortDirection) {
    return [...items].sort((a, b) => {
        let result = 0;
        if (field === 'updated') {
            result = (a.updatedAt || 0) - (b.updatedAt || 0);
        } else if (field === 'created') {
             result = (a.createdAt || 0) - (b.createdAt || 0);
        } else if (field === 'name') {
            result = (a.title || a.name || '').localeCompare(b.title || b.name || '');
        }
        
        return direction === 'asc' ? result : -result;
    });
}

const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  isVisible,
  onCloseMobile,
  notes,
  folders,
  activeNoteId,
  onSelectNote,
  onCreateNote,
  onCreateFolder,
  onDeleteNote,
  onDeleteFolder,
  onRenameFolder,
  onRenameNote,
  onToggleBookmark,
  onReorderBookmark,
  onMoveNote,
  onMoveFolder,
  sortField,
  sortDirection,
  width,
  onOpenSettings,
  expandedFolderIds,
  onToggleFolderExpand,
  onRestoreNote,
  onRestoreFolder,
  onPermanentDeleteNote,
  onPermanentDeleteFolder,
  onTitleClick,
  onOpenGrid,
  onOpenDaily, dragOffset, backdropProgress }) => {
  const [search, setSearch] = React.useState('');
  const [bookmarkHeight, setBookmarkHeight] = React.useState<number>(() => {
    const v = Number(localStorage.getItem('rhizonote_bookmark_height'));
    return v > 0 ? v : 0;
  });
  const bookmarkBoxRef = React.useRef<HTMLDivElement>(null);
  const startBookmarkResize = (clientY: number) => {
    const maxHeight = bookmarkBoxRef.current?.scrollHeight ?? window.innerHeight * 0.7;
    const startHeight = bookmarkHeight || Math.min(window.innerHeight * 0.3, 200);
    const move = (y: number) => {
      const h = Math.max(60, Math.min(maxHeight, window.innerHeight * 0.7, startHeight + (y - clientY)));
      setBookmarkHeight(h);
      localStorage.setItem('rhizonote_bookmark_height', String(h));
    };
    const mouseMove = (e: MouseEvent) => move(e.clientY);
    const touchMove = (e: TouchEvent) => move(e.touches[0].clientY);
    const up = () => {
      window.removeEventListener('mousemove', mouseMove);
      window.removeEventListener('touchmove', touchMove);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('touchend', up);
    };
    window.addEventListener('mousemove', mouseMove);
    window.addEventListener('touchmove', touchMove);
    window.addEventListener('mouseup', up);
    window.addEventListener('touchend', up);
  };
  // Search runs on Enter (not while IME composition is confirming).
  const [committedSearch, setCommittedSearch] = React.useState('');
  const [trashOpen, setTrashOpen] = React.useState(false);
  // Root notes can be folded away (recipes etc. make the list long);
  // open/closed persists across reloads.
  const [rootOpen, setRootOpen] = React.useState(() => {
    try { return localStorage.getItem('rhizonote_root_open') !== '0'; } catch { return true; }
  });
  const toggleRootOpen = () => {
    setRootOpen(prev => {
      try { localStorage.setItem('rhizonote_root_open', prev ? '0' : '1'); } catch {}
      return !prev;
    });
  };

  // Split Active and Trashed
  const activeNotes = notes.filter(n => !n.deletedAt);
  const trashedNotes = notes.filter(n => n.deletedAt);
  const activeFolders = folders.filter(f => !f.deletedAt);
  const trashedFolders = folders.filter(f => f.deletedAt);

  // Filter Logic handling 'is:published' command
  const isPublishedFilter = committedSearch.includes('is:published');
  const cleanSearch = committedSearch.replace('is:published', '').trim();

  const filteredNotes = activeNotes.filter((n) => {
      // 1. Filter by published if command is present
      if (isPublishedFilter && !n.isPublished) return false;

      // 2. Standard Search
      if (!cleanSearch) return true;
      return noteMatches(n.title, n.content, cleanSearch);
  });

  const bookmarkedNotes = filteredNotes
    .filter((n) => n.isBookmarked)
    .sort((a, b) => (a.bookmarkOrder || 0) - (b.bookmarkOrder || 0));
  
  // Force search mode if typing text OR using the filter command
  const isSearching = committedSearch.length > 0;

  const rootFolders = activeFolders.filter(f => f.parentId === null);
  const rootNotes = filteredNotes.filter(n => !n.folderId);
  
  // Folders are always sorted by name (asc)
  const sortedRootFolders = sortItems(rootFolders, 'name', 'asc') as Folder[];
  // Notes follow the user selection
  const sortedRootNotes = sortItems(rootNotes, sortField, sortDirection) as Note[];

  const handleRootDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const noteId = e.dataTransfer.getData('noteId');
    const folderId = e.dataTransfer.getData('folderId');
    if (noteId) {
       onMoveNote(noteId, null);
    } else if (folderId) {
       onMoveFolder(folderId, null);
    }
  };

  return (
    <>
      <div
        className={`fixed inset-0 z-40 md:hidden ${(backdropProgress ?? (isOpen ? 1 : 0)) > 0 ? 'pointer-events-auto' : 'pointer-events-none'}`}
        style={{
          backgroundColor: `rgba(0,0,0,${0.5 * (backdropProgress ?? (isOpen ? 1 : 0))})`,
          backdropFilter: `blur(${4 * (backdropProgress ?? (isOpen ? 1 : 0))}px)`,
          WebkitBackdropFilter: `blur(${4 * (backdropProgress ?? (isOpen ? 1 : 0))}px)`,
          transition: dragOffset !== null && dragOffset !== undefined ? 'none' : 'background-color 300ms, backdrop-filter 300ms',
        }}
        onClick={onCloseMobile}
      />

      <div 
        className={`
          fixed inset-y-0 left-0 z-50 bg-gray-50 dark:bg-slate-900 flex flex-col transition-all duration-300 ease-in-out shrink-0
          md:relative
          ${isOpen ? 'translate-x-0' : '-translate-x-full'}
          ${!isVisible ? 'md:!w-0 md:!min-w-0 md:overflow-hidden' : 'md:translate-x-0'}
        `}
        style={{ width: width ? `${width}px` : undefined,
          ...(dragOffset !== null && dragOffset !== undefined ? { transform: `translateX(${dragOffset}px)`, transition: 'none' } : {}) }}
      >
        <div className={`flex flex-col h-full w-full ${!width ? 'w-64' : ''}`}> 
            <div className="p-4 border-b border-gray-200 dark:border-slate-800 shrink-0">
            <div className="flex items-center justify-between mb-4">
                <h1 
                    onClick={onTitleClick}
                    className="font-bold text-xl md:text-lg text-slate-800 dark:text-slate-200 tracking-tight cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors select-none"
                    title="Go to All Notes (Grid View)"
                >
                    Rhizonote
                </h1>
                <div className="flex items-center gap-1">
                <button
                    onClick={onOpenSettings}
                    className="p-2 md:p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors"
                    title="Settings"
                >
                    <Settings size={18} className="md:w-4 md:h-4" />
                </button>
                <div className="w-px h-4 bg-gray-300 dark:bg-slate-700 mx-1"></div>
                <button
                    onClick={() => onCreateFolder(null)}
                    className="p-2 md:p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-colors"
                    title="New Root Folder"
                >
                    <FolderIcon size={18} className="md:w-4 md:h-4" />
                </button>
                </div>
            </div>
            <div className="relative">
                <Search size={16} className="absolute left-3 top-3 md:top-2.5 text-slate-500 dark:text-slate-500 md:w-[14px] md:h-[14px]" />
                <input
                    type="search"
                    enterKeyHint="search"
                    placeholder="Search (Enter)..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            setCommittedSearch(search);
                            (e.target as HTMLInputElement).blur();
                        }
                    }}
                    className="w-full bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 text-base md:text-sm rounded pl-10 md:pl-9 pr-10 md:pr-9 py-2 border border-gray-300 dark:border-slate-800 focus:border-indigo-500 focus:outline-none placeholder-slate-400 dark:placeholder-slate-600"
                />
                {search.length > 0 && (
                    <button
                        onClick={() => { setSearch(''); setCommittedSearch(''); }}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 rounded-full hover:bg-gray-200 dark:hover:bg-slate-800 transition-colors"
                        title="Clear search"
                        aria-label="Clear search"
                    >
                        <X size={16} className="md:w-[14px] md:h-[14px]" />
                    </button>
                )}
            </div>
            </div>

            {bookmarkedNotes.length > 0 && !isSearching && (
              <div ref={bookmarkBoxRef} className="shrink-0 overflow-y-auto border-b border-gray-200 dark:border-slate-800 p-2" style={bookmarkHeight ? { height: bookmarkHeight } : { maxHeight: '30vh' }}>
                <div className="px-3 py-1 text-xs md:text-[10px] font-mono font-normal text-slate-500 dark:text-slate-600 uppercase tracking-wider mb-1 flex items-center gap-1 sticky top-0 bg-gray-50 dark:bg-slate-900 z-10">
                    <Bookmark size={12} className="md:w-[10px] md:h-[10px]" /> Bookmarks
                </div>
                {bookmarkedNotes.map((note) => (
                    <NoteItem
                        key={note.id}
                        note={note}
                        activeNoteId={activeNoteId}
                        onSelect={onSelectNote}
                        onToggleBookmark={onToggleBookmark}
                        onDelete={onDeleteNote}
                        onNoteDrop={onReorderBookmark}
                        folders={activeFolders}
                        onMoveNote={onMoveNote}
                        onRenameNote={onRenameNote}
                    />
                ))}
              </div>
            )}
            {bookmarkedNotes.length > 0 && !isSearching && (
              <div
                className="h-2 shrink-0 cursor-row-resize touch-none hover:bg-emerald-500/40"
                onMouseDown={(e) => startBookmarkResize(e.clientY)}
                onTouchStart={(e) => startBookmarkResize(e.touches[0].clientY)}
              />
            )}

            <div
            className="flex-1 overflow-y-auto p-2" 
            onDragOver={(e) => e.preventDefault()} 
            onDrop={handleRootDrop}
            >

            {isSearching ? (
                /* Flat list for search results */
                <div>
                    <div className="px-3 py-1 text-xs md:text-[10px] font-semibold text-slate-500 dark:text-slate-600 uppercase tracking-wider mb-1">
                    {cleanSearch ? 'Search Results' : 'Filtered Notes'}
                    </div>
                    {filteredNotes.length === 0 && <div className="px-3 text-sm md:text-sm text-slate-500 dark:text-slate-500">No results found</div>}
                    {filteredNotes.map(note => (
                        <NoteItem
                            key={note.id}
                            note={note}
                            activeNoteId={activeNoteId}
                            onSelect={(id, query, lineIndex) => onSelectNote(id, query ?? cleanSearch, lineIndex)}
                            onToggleBookmark={onToggleBookmark}
                            onDelete={onDeleteNote}
                            searchLines={findMatchingLines(note.content, cleanSearch)}
                            searchQuery={cleanSearch}
                            folders={activeFolders}
                            onMoveNote={onMoveNote}
                            onRenameNote={onRenameNote}
                        />
                    ))}
                </div>
            ) : (
                /* Tree View */
                <div className="space-y-0.5 mb-2">
                    <div
                        className="flex items-center gap-1 px-3 py-1 text-xs md:text-[10px] font-mono font-normal text-slate-500 dark:text-slate-600 uppercase tracking-wider cursor-pointer select-none hover:text-slate-700 dark:hover:text-slate-300"
                        style={noSelectStyle}
                        onClick={toggleRootOpen}
                    >
                        {rootOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        <span>Notes</span>
                        <span className="ml-auto flex items-center gap-1">
                            {onOpenGrid && (
                                <button
                                    onClick={(e) => { e.stopPropagation(); onOpenGrid(); }}
                                    className="p-1 rounded hover:bg-gray-200 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                                    title="All Notes (Grid)"
                                >
                                    <LayoutGrid size={14} />
                                </button>
                            )}
                            {onOpenDaily && (
                                <button
                                    onClick={(e) => { e.stopPropagation(); onOpenDaily(); }}
                                    className="p-1 rounded hover:bg-gray-200 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                                    title="Daily Note"
                                >
                                    <Calendar size={14} />
                                </button>
                            )}
                        </span>
                    </div>
                    {rootOpen && (
                    <div className="space-y-0.5">
                    {sortedRootFolders.map(folder => (
                        <FolderItem
                            key={folder.id}
                            folder={folder}
                            allFolders={activeFolders} // Pass only active folders
                            allNotes={activeNotes} // Pass only active notes
                            activeNoteId={activeNoteId}
                            onSelectNote={onSelectNote}
                            onToggleBookmark={onToggleBookmark}
                            onDeleteNote={onDeleteNote}
                            onCreateFolder={onCreateFolder}
                            onDeleteFolder={onDeleteFolder}
                            onRenameFolder={onRenameFolder}
                  onRenameNote={onRenameNote}
                            onMoveNote={onMoveNote}
                            onMoveFolder={onMoveFolder}
                            sortField={sortField}
                            sortDirection={sortDirection}
                            expandedFolderIds={expandedFolderIds}
                            onToggleExpand={onToggleFolderExpand}
                        />
                    ))}

                    {sortedRootNotes.map(note => (
                        <NoteItem
                            key={note.id}
                            note={note}
                            activeNoteId={activeNoteId}
                            onSelect={onSelectNote}
                            onToggleBookmark={onToggleBookmark}
                            onDelete={onDeleteNote}
                            folders={activeFolders}
                            onMoveNote={onMoveNote}
                            onRenameNote={onRenameNote}
                        />
                    ))}
                    </div>
                    )}

                    {filteredNotes.length === 0 && activeFolders.length === 0 && (
                    <div className="px-3 py-4 text-center text-slate-500 dark:text-slate-600 text-sm">No notes found</div>
                    )}
                </div>
            )}
            </div>
            
            {/* Trash Section (Fixed at Bottom) */}
            {(trashedNotes.length > 0 || trashedFolders.length > 0) && (
                <div className="shrink-0 border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/50">
                    <div 
                        className="flex items-center gap-2 px-4 py-3 md:py-2.5 cursor-pointer text-slate-500 hover:text-slate-800 dark:hover:text-slate-300 transition-colors"
                        onClick={() => setTrashOpen(!trashOpen)}
                    >
                        <Trash2 size={14} className="md:w-[14px] md:h-[14px]" />
                        <span className="text-xs md:text-[10px] font-mono font-normal uppercase tracking-wider flex-1">Trash ({trashedNotes.length + trashedFolders.length})</span>
                        {trashOpen ? <ChevronDown size={14} className="md:w-[14px] md:h-[14px]" /> : <ChevronRight size={14} className="md:w-[14px] md:h-[14px]" />}
                    </div>
                    
                    {trashOpen && (
                        <div className="max-h-60 overflow-y-auto border-t border-gray-200 dark:border-slate-800 bg-gray-100/50 dark:bg-slate-950/50 p-2 shadow-inner">
                             <div className="mb-2 text-xs md:text-[10px] text-slate-400 px-2 italic text-center">Items are deleted after 30 days</div>
                            <button
                                onClick={() => { if (confirm('ゴミ箱を空にしますか？')) { trashedFolders.forEach(f => onPermanentDeleteFolder(f.id)); trashedNotes.forEach(n => onPermanentDeleteNote(n.id)); } }}
                                className="mb-2 w-full py-2 text-sm md:text-xs text-red-600 border border-red-200 dark:border-red-900 rounded"
                            >ゴミ箱を空にする</button>
                            {trashedFolders.map(folder => (
                                <div key={folder.id} className="group relative flex items-center px-2 py-2 md:py-1.5 text-slate-500 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-900/20 mb-0.5">
                                    <div className="flex items-center gap-2 truncate w-full">
                                        <FolderIcon size={14} className="md:w-[12px] md:h-[12px]" />
                                        <span className="text-sm md:text-xs line-through truncate">{folder.name}</span>
                                    </div>
                                    <div className="absolute right-1 top-1/2 -translate-y-1/2 flex gap-1 md:opacity-0 md:group-hover:opacity-100 bg-inherit">
                                        <button onClick={() => onRestoreFolder(folder.id)} title="Restore" className="p-0.5 hover:text-green-600"><RotateCcw size={14} className="md:w-[11px] md:h-[11px]"/></button>
                                        <button onClick={() => onPermanentDeleteFolder(folder.id)} title="Delete Forever" className="p-0.5 hover:text-red-600"><AlertTriangle size={14} className="md:w-[11px] md:h-[11px]"/></button>
                                    </div>
                                </div>
                            ))}
                            {trashedNotes.map(note => (
                                <NoteItem
                                    key={note.id}
                                    note={note}
                                    activeNoteId={null}
                                    onSelect={() => {}}
                                    onToggleBookmark={() => {}}
                                    onDelete={() => {}}
                                    isTrash={true}
                                    onRestore={onRestoreNote}
                                    onPermanentDelete={onPermanentDeleteNote}
                                />
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
      </div>
    </>
  );
};

export default Sidebar;