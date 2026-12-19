import { Folder } from '../types';

export const sanitizeFilename = (name: string) => {
  return name.replace(/[/\\?%*:|"<>]/g, '-');
};

export const getFolderPath = (folderId: string | null, folders: Folder[]): string => {
    if (!folderId) return '';
    const folder = folders.find(f => f.id === folderId);
    if (!folder) return '';
    const parentPath = getFolderPath(folder.parentId, folders);
    return parentPath
        ? `${parentPath}/${sanitizeFilename(folder.name)}`
        : `/${sanitizeFilename(folder.name)}`;
};

export const getNotePath = (noteTitle: string, folderId: string | null, folders: Folder[]) => {
    const folderPath = getFolderPath(folderId, folders);
    const safeTitle = sanitizeFilename(noteTitle) || 'Untitled';
    return `${folderPath}/${safeTitle}.md`;
};
