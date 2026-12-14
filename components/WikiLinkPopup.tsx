import React, { useEffect, useState } from 'react';
import { Note } from '../types';

interface WikiLinkPopupProps {
  query: string;
  notes: Note[];
  onSelect: (noteTitle: string) => void;
  position: { top?: number; bottom?: number; left: number };
  onClose: () => void;
  currentNoteId?: string | null;
}

const WikiLinkPopup: React.FC<WikiLinkPopupProps> = ({ query, notes, onSelect, position, onClose, currentNoteId }) => {
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Filter and limit to top 5 results
  const filteredNotes = notes
    .filter((note) => note.title.toLowerCase().includes(query.toLowerCase()))
    .filter((note) => note.id !== currentNoteId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 5);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (filteredNotes.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev: number) => (prev + 1) % filteredNotes.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev: number) => (prev - 1 + filteredNotes.length) % filteredNotes.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        onSelect(filteredNotes[selectedIndex].title);
      } else if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filteredNotes, selectedIndex, onSelect, onClose]);

  if (filteredNotes.length === 0) {
    return null;
  }

  return (
    <div
      className="fixed z-50 w-64 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 rounded-lg shadow-xl overflow-hidden"
      style={{ 
        top: position.top, 
        bottom: position.bottom,
        left: position.left 
      }}
    >
      <div className="text-xs text-slate-500 dark:text-slate-400 px-3 py-1 bg-gray-50 dark:bg-slate-900 border-b border-gray-200 dark:border-slate-700">
        Link to...
      </div>
      <ul className="max-h-45 overflow-y-auto">
        {filteredNotes.map((note, index) => (
          <li
            key={note.id}
            className={`px-3 py-2 text-sm cursor-pointer flex items-center gap-2 ${
              index === selectedIndex ? 'bg-indigo-600 text-white' : 'text-slate-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700'
            }`}
            onPointerDown={(e) => { e.preventDefault(); onSelect(note.title); }}
          >
            <span className={`w-2 h-2 rounded-full ${note.isGhost ? 'border border-slate-400 dark:border-slate-500' : 'bg-slate-400 dark:bg-slate-500'} opacity-50`}></span>
            <span className={note.isGhost ? 'italic opacity-70' : ''}>
                {note.title}
            </span>
            {note.isGhost && <span className="text-[10px] ml-auto opacity-50 border border-slate-300 dark:border-slate-600 px-1 rounded">New</span>}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default WikiLinkPopup;