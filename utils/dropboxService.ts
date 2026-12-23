import { Dropbox, DropboxAuth } from 'dropbox';
import { Note, Folder } from '../types';
import { emptySide } from './syncMerge';
import { mergeLines } from './mergeLines';
import { getFolderPath, getNotePath, sanitizeFilename } from './paths';
export { getFolderPath, getNotePath, sanitizeFilename };

export interface SyncBaseEntry { rev: string; content: string; }
export type SyncBase = Record<string, SyncBaseEntry>;
export interface SyncState { cursor: string | null; entries: Record<string, any>; }

const CLIENT_ID = '2reog117jgm9gmw';

// Cache the Dropbox client so its access token is reused across syncs.
// The SDK refreshes the token internally when it expires, but only within
// one client instance; creating a new client per sync forced a token
// refresh request every time. Keyed by credential so reconnecting with a
// different account/token picks up a fresh client.
let cachedClient: Dropbox | null = null;
let cachedClientKey: string | null = null;

const getDropboxClient = (auth: { accessToken?: string | null, refreshToken?: string | null }): Dropbox => {
  const key = auth.refreshToken ? `refresh:${auth.refreshToken}` : `access:${auth.accessToken}`;
  if (cachedClient && cachedClientKey === key) return cachedClient;
  cachedClient = auth.refreshToken
    ? new Dropbox({ clientId: CLIENT_ID, refreshToken: auth.refreshToken })
    : new Dropbox({ accessToken: auth.accessToken! });
  cachedClientKey = key;
  return cachedClient;
};

export interface SyncData {
  notes: Note[];
  folders: Folder[];
  version: number;
  timestamp: number;
  syncLog: string[]; // For UI feedback
  syncBase: SyncBase;
  syncState: SyncState;
  timings: Record<string, number>;
}

export interface RenameOperation {
    from: string;
    to: string;
}

export interface DropboxAuthResult {
    result: {
        access_token: string;
        refresh_token: string;
        expires_in?: number;
        uid?: string;
    }
}


// Helper: Process requests in chunks to avoid hitting browser/API limits
const chunkArray = <T>(array: T[], size: number): T[][] => {
  return Array.from({ length: Math.ceil(array.length / size) }, (_, i) =>
    array.slice(i * size, i * size + size)
  );
};

// Updated to use PKCE flow (async)
// We manually handle the code verifier storage to ensure reliability across the redirect
export const getDropboxAuthUrl = async (): Promise<string> => {
  const dbxAuth = new DropboxAuth({ clientId: CLIENT_ID });
  const redirectUri = window.location.href.split('#')[0].split('?')[0];
  
  // Args: redirectUri, state, responseType, tokenAccessType, scope, includeGrantedScopes, usePkce
  const authUrl = await dbxAuth.getAuthenticationUrl(redirectUri, undefined, 'code', 'offline', undefined, undefined, true);
  
  // Explicitly save the code verifier to sessionStorage
  const codeVerifier = dbxAuth.getCodeVerifier();
  if (codeVerifier) {
      window.sessionStorage.setItem('rhizonote_dropbox_code_verifier', codeVerifier);
  }

  return authUrl as string;
};

// New helper to exchange authorization code for tokens
export const exchangeCodeForToken = async (code: string): Promise<DropboxAuthResult> => {
    const dbxAuth = new DropboxAuth({ clientId: CLIENT_ID });
    
    // Retrieve and set the code verifier
    const codeVerifier = window.sessionStorage.getItem('rhizonote_dropbox_code_verifier');
    if (codeVerifier) {
        dbxAuth.setCodeVerifier(codeVerifier);
    }

    const redirectUri = window.location.href.split('#')[0].split('?')[0];
    const response = await dbxAuth.getAccessTokenFromCode(redirectUri, code);
    
    // Clean up
    window.sessionStorage.removeItem('rhizonote_dropbox_code_verifier');
    
    return response as unknown as DropboxAuthResult;
};

// Parsing hash is no longer the primary method, but kept for legacy/cleanup if needed
export const parseAuthTokenFromUrl = (): string | null => {
  const hash = window.location.hash;
  if (!hash) return null;
  const params = new URLSearchParams(hash.substring(1));
  return params.get('access_token');
};

/**
 * Performs a smart two-way sync with proper conflict resolution.
 * Strategy:
 * 1. Process explicit deletions and renames first
 * 2. Download all remote files and build ID-based index
 * 3. For each local note, determine action: upload, download, or skip
 * 4. Clean up duplicate remote files
 * 5. Execute all operations
 */
export const syncDropboxData = async (
    auth: { accessToken?: string | null, refreshToken?: string | null },
    localNotes: Note[], 
    localFolders: Folder[], 
    pathsToDelete: string[] = [],
    renames: RenameOperation[] = [],
    unsyncedNoteIds: Set<string> = new Set(),
    showPublishFeature: boolean = false,
    syncBase: SyncBase = {},
    syncState: SyncState = { cursor: null, entries: {} }
): Promise<SyncData> => {
  
  if (!auth.refreshToken && !auth.accessToken) {
      throw new Error("No credentials provided for sync.");
  }
  const dbx = getDropboxClient(auth);

  const log: string[] = [];
  const timings: Record<string, number> = {};
  let phaseStart = performance.now();
  const markPhase = (name: string) => {
    const now = performance.now();
    timings[name] = Math.round(now - phaseStart);
    phaseStart = now;
  };

  try {
    // ==================== STEP 0: Process Explicit Operations ====================
    
    // 0a. Process Deletions First
    if (pathsToDelete.length > 0) {
        const uniquePaths = Array.from(new Set(pathsToDelete));
        const delChunks = chunkArray(uniquePaths, 10);
        for (const batch of delChunks) {
            await Promise.all(batch.map(async (path) => {
                try {
                    await dbx.filesDeleteV2({ path });
                    log.push(`Deleted remote: ${path}`);
                } catch (e: any) {
                    if (e?.error?.error_summary?.includes('path_lookup/not_found')) {
                        // already gone, fine
                        log.push(`Already deleted: ${path}`);
                    } else {
                        console.error(`Deletion failed for ${path}`, e);
                        log.push(`Failed delete: ${path}`);
                    }
                }
            }));
        }
    }

    // 0b. Process Renames (Moves)
    if (renames.length > 0) {
        for (const op of renames) {
            if (op.from === op.to) continue;
            try {
                await dbx.filesMoveV2({
                    from_path: op.from,
                    to_path: op.to,
                    autorename: false
                });
                log.push(`Renamed remote: ${op.from} -> ${op.to}`);
            } catch (e: any) {
                const errorSummary = e?.error?.error_summary || '';
                if (errorSummary.includes('from_lookup/not_found')) {
                    log.push(`Rename skipped (source not found): ${op.from}`);
                } else if (errorSummary.includes('to/conflict')) {
                    log.push(`Rename skipped (target exists): ${op.to}`);
                } else {
                    console.error(`Rename failed for ${op.from} -> ${op.to}`, e);
                    log.push(`Failed rename: ${op.from} -> ${op.to}`);
                }
            }
        }
    }

    markPhase('step0');
    // ==================== STEP 1: Fetch Remote State ====================
    // Delta fetch via cursor when we have one: only changed entries
    // come back, applied onto the cached entry map. Any cursor error
    // (expired/reset) falls back to a full listing.
    let entries: any[] = [];
    let nextCursor: string | null = null;
    const slim = (e: any) => ({
        '.tag': e['.tag'], name: e.name, path_lower: e.path_lower,
        path_display: e.path_display, rev: e.rev, client_modified: e.client_modified,
    });
    const fullList = async () => {
        let all: any[] = [];
        let hasMore = true;
        let cursor: string | null = null;
        while (hasMore) {
            const result: any = cursor
                ? await dbx.filesListFolderContinue({ cursor })
                : await dbx.filesListFolder({ path: '', recursive: true });
            all = [...all, ...result.result.entries];
            hasMore = result.result.has_more;
            cursor = result.result.cursor;
        }
        nextCursor = cursor;
        return all;
    };
    if (syncState.cursor && Object.keys(syncState.entries).length > 0) {
        try {
            const map = new Map(Object.entries(syncState.entries));
            let hasMore = true;
            let cursor: string | null = syncState.cursor;
            while (hasMore) {
                const result: any = await dbx.filesListFolderContinue({ cursor: cursor! });
                for (const e of result.result.entries) {
                    if (e['.tag'] === 'deleted') map.delete(e.path_lower);
                    else map.set(e.path_lower, slim(e));
                }
                hasMore = result.result.has_more;
                cursor = result.result.cursor;
            }
            nextCursor = cursor;
            entries = [...map.values()];
            log.push('Delta sync');
        } catch {
            entries = await fullList();
            log.push('Full sync (cursor reset)');
        }
    } else {
        entries = await fullList();
    }
    const nextSyncState: SyncState = {
        cursor: nextCursor,
        entries: Object.fromEntries(entries.map(e => [e.path_lower, slim(e)])),
    };

    const remoteFileEntries = entries.filter(e => e['.tag'] === 'file' && e.name.endsWith('.md'));
    const remoteFolderEntries = entries.filter(e => e['.tag'] === 'folder');

    markPhase('list');
    // ==================== STEP 2: Reconstruct Remote Folder Structure ====================
    const mergedFolders = [...localFolders];
    
    const localFolderPaths = new Map<string, string>();
    const mapLocalFolderPaths = (parentId: string | null, parentPath: string) => {
        const children = localFolders.filter(f => f.parentId === parentId && !f.deletedAt);
        children.forEach(c => {
            const myPath = parentPath === '' ? `/${sanitizeFilename(c.name).toLowerCase()}` : `${parentPath}/${sanitizeFilename(c.name).toLowerCase()}`;
            localFolderPaths.set(myPath, c.id);
            mapLocalFolderPaths(c.id, myPath);
        });
    };
    mapLocalFolderPaths(null, '');

    // Process Remote Folders
    remoteFolderEntries.sort((a, b) => a.path_lower.length - b.path_lower.length).forEach((entry: any) => {
        if (!localFolderPaths.has(entry.path_lower)) {
            const name = entry.name;
            const lastSlash = entry.path_lower.lastIndexOf('/');
            const parentPath = entry.path_lower.substring(0, lastSlash);
            
            const parentId = parentPath === '' ? null : (localFolderPaths.get(parentPath) || null);
            const newId = Math.random().toString(36).substr(2, 9);
            
            mergedFolders.push({
                id: newId,
                name: name,
                parentId: parentId,
                createdAt: Date.now()
            });
            localFolderPaths.set(entry.path_lower, newId);
            log.push(`Created local folder: ${entry.path_display}`);
        }
    });

    markPhase('folders');
    // ==================== STEP 3: Download and Index All Remote Files ====================
    
    interface RemoteNoteData {
        entry: any;
        noteId: string;
        note: Note;
    }
    
    const remoteNotesByIdMap = new Map<string, RemoteNoteData[]>();

    // 【修正・追加】最適化: ローカルのノートパスをインデックス化
    // ダウンロード前にパスと更新日時を比較するため、ローカルノートの予想パスをマップ化します
    const localNotePaths = new Map<string, Note>();
    localNotes.forEach(n => {
        const path = getNotePath(n.title, n.folderId, localFolders);
        if (!localNotePaths.has(path.toLowerCase()) || !n.deletedAt) {
            localNotePaths.set(path.toLowerCase(), n);
        }
    });
    
    // Download all remote files in chunks
    let dlCount = 0, skipCount = 0, noMatchCount = 0, emptyCount = 0;
    const downloadChunks = chunkArray(remoteFileEntries, 50);
    for (const batch of downloadChunks) {
        await Promise.all(batch.map(async (entry) => {
            try {
                // 【修正・追加】最適化: タイムスタンプ比較によるダウンロードスキップ
                const localMatch = localNotePaths.get(entry.path_lower);
                const remoteTime = new Date(entry.client_modified).getTime();

                // ローカルに同じパスのノートがあり、かつローカルの方が新しい（または同じ）場合
                // ※ Dropboxの時刻と数秒のズレを許容するために2秒のバッファを持たせる
                if (!localMatch) { noMatchCount++; log.push(`noMatch: ${entry.path_display}`); }
                else if (localMatch.content.trim() === '') emptyCount++;
                const baseEntry = localMatch ? syncBase[localMatch.id] : undefined;
                const revUnchanged = !!(baseEntry && entry.rev && baseEntry.rev === entry.rev);
                if (localMatch && (revUnchanged || (localMatch.content.trim() !== '' && !baseEntry && localMatch.updatedAt >= (remoteTime - 2000)))) {
                    // ダウンロードをスキップし、既存のローカル情報を「リモート情報」として仮登録
                    // これにより Step 5 のマージロジックで「リモートにファイルが存在する」ことを認識させます
                    const noteId = localMatch.id;
                    if (!remoteNotesByIdMap.has(noteId)) {
                        remoteNotesByIdMap.set(noteId, []);
                    }
                    remoteNotesByIdMap.get(noteId)!.push({
                        entry,
                        noteId,
                        note: { 
                            ...localMatch, 
                            updatedAt: remoteTime // 比較ロジックのためにリモート時刻を使用
                        }
                    });
                    skipCount++;
                    return;
                }

                // --- 変更があった場合のみダウンロード実行 ---
                dlCount++;
                const r = await dbx.filesDownload({ path: entry.path_lower });
                const blob = (r.result as any).fileBlob;
                const text = await blob.text();

                // Parse Metadata
                const match = text.match(/^---\n([\s\S]*?)\n---\n{0,2}([\s\S]*)?$/);
                let metadata: any = {};
                let content = text;

                if (match) {
                    const metaBlock = match[1];
                    content = match[2] || '';
                    metaBlock.split('\n').forEach((line: string) => {
                        const colonIndex = line.indexOf(':');
                        if (colonIndex > -1) {
                            const key = line.substring(0, colonIndex).trim();
                            const val = line.substring(colonIndex + 1).trim();
                            if (val === 'true') metadata[key] = true;
                            else if (val === 'false') metadata[key] = false;
                            else if (!isNaN(Number(val)) && key !== 'title' && key !== 'id') metadata[key] = Number(val);
                            else metadata[key] = val;
                        }
                    });
                }

                // Determine folder ID
                const lastSlash = entry.path_lower.lastIndexOf('/');
                const parentPathLower = entry.path_lower.substring(0, lastSlash);
                const folderId = localFolderPaths.get(parentPathLower) || null;

                const noteId = metadata.id || Math.random().toString(36).substr(2, 9);
                const noteTitle = metadata.title || entry.name.replace('.md', '');

                const remoteNote: Note = {
                    id: noteId,
                    title: noteTitle,
                    content: content,
                    folderId: folderId,
                    isBookmarked: !!metadata.isBookmarked,
                    isPublished: !!metadata.isPublished,
                    bookmarkOrder: metadata.bookmarkOrder,
                    createdAt: metadata.created || Date.now(),
                    updatedAt: new Date(entry.client_modified).getTime(),
                    deletedAt: metadata.deletedAt,
                };

                if (!remoteNotesByIdMap.has(noteId)) {
                    remoteNotesByIdMap.set(noteId, []);
                }
                remoteNotesByIdMap.get(noteId)!.push({
                    entry,
                    noteId,
                    note: remoteNote
                });

            } catch (e) {
                console.error(`Failed to download ${entry.path_display}`, e);
            }
        }));
    }

    timings.dl = dlCount; timings.skip = skipCount; timings.noMatch = noMatchCount; timings.empty = emptyCount;
    markPhase('download');
    // ==================== STEP 4: Detect and Clean Duplicates ====================
    
    const filesToDeleteFromRemote: string[] = [];
    const canonicalRemoteNotes = new Map<string, RemoteNoteData>();
    
    remoteNotesByIdMap.forEach((files, noteId) => {
        if (files.length > 1) {
            // Sort by modification time (newest first)
            files.sort((a, b) => {
                const emptyA = a.note.content.trim() === '' ? 1 : 0;
                const emptyB = b.note.content.trim() === '' ? 1 : 0;
                if (emptyA !== emptyB) return emptyA - emptyB;
                const timeA = new Date(a.entry.client_modified).getTime();
                const timeB = new Date(b.entry.client_modified).getTime();
                return timeB - timeA;
            });
            
            // Keep newest, mark rest for deletion
            canonicalRemoteNotes.set(noteId, files[0]);
            
            for (let i = 1; i < files.length; i++) {
                filesToDeleteFromRemote.push(files[i].entry.path_lower);
                log.push(`Marked duplicate for deletion: ${files[i].entry.path_display}`);
            }
        } else {
            canonicalRemoteNotes.set(noteId, files[0]);
        }
    });

    markPhase('dedup');
    // ==================== STEP 5: Three-Way Merge Decision ====================
    const notesToUpload: Note[] = [];
    const notesToDownload: RemoteNoteData[] = [];
    const staleRemotePaths: string[] = [];
    
    // Build final notes map (ID -> Note) to avoid duplicates
    const finalNotesMap = new Map<string, Note>();
    
    // First, add all local notes to the map as baseline
    localNotes.forEach(note => {
        finalNotesMap.set(note.id, note);
    });
    
    // Index local notes by ID for quick lookup
    const localNotesById = new Map<string, Note>();
    localNotes.forEach(note => localNotesById.set(note.id, note));

    const revById = new Map<string, string>();
    canonicalRemoteNotes.forEach((data, id) => { if (data.entry.rev) revById.set(id, data.entry.rev); });

    // Process each local note
    localNotes.forEach(localNote => {
        const remoteData = canonicalRemoteNotes.get(localNote.id);
        
        if (!remoteData) {
            if (syncBase[localNote.id] && !unsyncedNoteIds.has(localNote.id)) {
                // Was synced before and is gone remotely: permanently deleted elsewhere.
                log.push(`Permanently deleted elsewhere: ${localNote.title}`);
            } else {
                if (!localNote.deletedAt) {
                    notesToUpload.push(localNote);
                    log.push(`Will upload (new): ${localNote.title}`);
                }
                finalNotesMap.set(localNote.id, localNote);
            }
        } else {
            // Note exists both locally and remotely
            const remoteNote = remoteData.note;
            const remoteEntry = remoteData.entry;
            
            // CRITICAL: Check if this note has unsynced local changes
            const hasUnsyncedChanges = unsyncedNoteIds.has(localNote.id);
            
            // Calculate expected path for local note
            const localExpectedPath = getNotePath(localNote.title, localNote.folderId, mergedFolders);
            const actualRemotePath = remoteEntry.path_lower;
            const pathsMatch = localExpectedPath.toLowerCase() === actualRemotePath;
            
            // Determine which version is newer
            const localTime = localNote.updatedAt;
            const remoteTime = remoteNote.updatedAt;
            const timeDiff = Math.abs(localTime - remoteTime);
            
            const baseEntry = syncBase[localNote.id];
            const remoteAdvanced = !!(baseEntry && remoteEntry.rev && baseEntry.rev !== remoteEntry.rev);
            if (hasUnsyncedChanges && remoteAdvanced && localNote.content.trim() !== '' && remoteNote.content.trim() !== '') {
                const merged = mergeLines(baseEntry.content, localNote.content, remoteNote.content);
                const mergedNote = { ...localNote, content: merged, updatedAt: Date.now() };
                log.push(`Merged local and remote changes: ${localNote.title}`);
                notesToUpload.push(mergedNote);
                if (!pathsMatch) staleRemotePaths.push(actualRemotePath);
                finalNotesMap.set(localNote.id, mergedNote);
            } else if (!!localNote.deletedAt !== !!remoteNote.deletedAt && !hasUnsyncedChanges) {
                // Trash state differs: adopt whichever side changed it most recently.
                const localStamp = Math.max(localNote.deletedAt || 0, localNote.updatedAt);
                const remoteStamp = Math.max(remoteNote.deletedAt || 0, remoteTime);
                if (remoteStamp >= localStamp) {
                    finalNotesMap.set(localNote.id, remoteNote);
                    notesToDownload.push(remoteData);
                    log.push(`Adopted remote trash state: ${localNote.title}`);
                } else {
                    notesToUpload.push(localNote);
                    finalNotesMap.set(localNote.id, localNote);
                }
            } else {
            const empty = emptySide(localNote.content, remoteNote.content);
            if (empty === 'local') {
                // Local body is empty, remote has content: keep remote.
                log.push(`Empty local kept remote content: ${localNote.title}`);
                finalNotesMap.set(localNote.id, remoteNote);
                notesToDownload.push(remoteData);
            } else if (empty === 'remote') {
                log.push(`Empty remote kept local content: ${localNote.title}`);
                notesToUpload.push(localNote);
                if (!pathsMatch) staleRemotePaths.push(actualRemotePath);
                finalNotesMap.set(localNote.id, localNote);
            } else if (hasUnsyncedChanges) {
                // Local has unsynced changes - ALWAYS prioritize local
                notesToUpload.push(localNote);
                if (!pathsMatch) {
                    staleRemotePaths.push(actualRemotePath);
                }
                log.push(`Will upload (unsynced local changes): ${localNote.title}`);
                finalNotesMap.set(localNote.id, localNote);
            } else if (!pathsMatch) {
                // Path mismatch detected
                if (localTime > remoteTime + 2000) {
                    notesToUpload.push(localNote);
                    staleRemotePaths.push(actualRemotePath);
                    log.push(`Path mismatch (local newer): ${localNote.title} -> will upload to new path`);
                    finalNotesMap.set(localNote.id, localNote);
                } else {
                    log.push(`Path mismatch (remote newer): "${localNote.title}" -> "${remoteNote.title}" - will adopt remote`);
                    finalNotesMap.set(localNote.id, remoteNote);
                    notesToDownload.push(remoteData);
                }
            } else if (timeDiff <= 2000) {
                finalNotesMap.set(localNote.id, localNote);
            } else if (localTime > remoteTime) {
                notesToUpload.push(localNote);
                log.push(`Will upload (local newer): ${localNote.title}`);
                finalNotesMap.set(localNote.id, localNote);
            } else {
                notesToDownload.push(remoteData);
                log.push(`Will download (remote newer): ${localNote.title}`);
                finalNotesMap.set(localNote.id, remoteNote);
            }
            
            }
            // Mark as processed
            canonicalRemoteNotes.delete(localNote.id);
        }
    });
    
    // Process remaining remote notes (not in local)
    canonicalRemoteNotes.forEach((remoteData) => {
        notesToDownload.push(remoteData);
        log.push(`Will download (new from remote): ${remoteData.note.title}`);
        finalNotesMap.set(remoteData.note.id, remoteData.note);
    });
    
    // Convert map to array for return
    const finalNotes = Array.from(finalNotesMap.values());

    markPhase('merge');
    // ==================== STEP 6: Create Missing Remote Folders ====================
    
    const folderUploads: string[] = [];
    const remotePathSet = new Set(remoteFolderEntries.map(e => e.path_lower));

    for (const folder of localFolders) {
        if (folder.deletedAt) continue;
        const path = getFolderPath(folder.id, localFolders);
        if (!path || path === '/' || path === '') continue;
        
        if (!remotePathSet.has(path.toLowerCase())) {
            folderUploads.push(path);
        }
    }
    
    folderUploads.sort((a, b) => a.length - b.length);
    const uniqueFolderUploads = [...new Set(folderUploads)];

    const createFolderChunks = chunkArray(uniqueFolderUploads, 5);
    for (const batch of createFolderChunks) {
        await Promise.all(batch.map(async (path) => {
            try {
                await dbx.filesCreateFolderV2({ path, autorename: false });
                log.push(`Created remote folder: ${path}`);
            } catch (e: any) {
                const errorTag = e?.error?.['.tag'];
                const pathReason = e?.error?.path?.['.tag'];
                if (errorTag !== 'path' || pathReason !== 'conflict') {
                    console.warn(`Create folder warning: ${path}`, e);
                }
            }
        }));
    }

    markPhase('createFolders');
    // ==================== STEP 7: Execute Uploads ====================
    
    const ulChunks = chunkArray(notesToUpload, 5);
    for (const batch of ulChunks) {
        await Promise.all(batch.map(async (note) => {
            const path = getNotePath(note.title, note.folderId, mergedFolders);
            
            // Build frontmatter fields conditionally 
            const frontmatterLines: string[] = [
                `id: ${note.id}`,
                `title: ${note.title}`,
                `created: ${note.createdAt}`,
                `updated: ${note.updatedAt}`,
                `isBookmarked: ${note.isBookmarked || false}`,
            ];
            
            if (showPublishFeature) {
                frontmatterLines.push(`isPublished: ${note.isPublished || false}`);
            }
            
            if (note.bookmarkOrder !== undefined) {
                frontmatterLines.push(`bookmarkOrder: ${note.bookmarkOrder}`);
            }
            if (note.deletedAt !== undefined) {
                frontmatterLines.push(`deletedAt: ${note.deletedAt}`);
            }
            
            const fileContent = `---\n${frontmatterLines.join('\n')}\n---\n\n${note.content}`;

            const blob = new Blob([fileContent], { type: 'text/markdown' });

            try {
                const response = await dbx.filesUpload({
                    path: path,
                    contents: blob,
                    mode: { '.tag': 'overwrite' }
                });
                
                // Update timestamp to match server
                const serverTime = new Date(response.result.client_modified).getTime();
                if ((response.result as any).rev) revById.set(note.id, (response.result as any).rev);
                const targetNote = finalNotes.find(n => n.id === note.id);
                if (targetNote) {
                    targetNote.updatedAt = serverTime;
                }
                
                log.push(`Uploaded: ${note.title}`);
            } catch (e) {
                console.error(`Upload failed for ${path}`, e);
                log.push(`Upload failed: ${note.title}`);
            }
        }));
    }

    markPhase('upload');
    // ==================== STEP 8: Clean Up Stale Files ====================
    
    const allFilesToDelete = [...filesToDeleteFromRemote, ...staleRemotePaths];
    const uniqueFilesToDelete = Array.from(new Set(allFilesToDelete));
    
    if (uniqueFilesToDelete.length > 0) {
        const delChunks = chunkArray(uniqueFilesToDelete, 10);
        for (const batch of delChunks) {
            await Promise.all(batch.map(async (path) => {
                try {
                    await dbx.filesDeleteV2({ path });
                    log.push(`Deleted stale file: ${path}`);
                } catch (e: any) {
                    if (!e?.error?.error_summary?.includes('path_lookup/not_found')) {
                        console.error(`Deletion failed for ${path}`, e);
                    }
                }
            }));
        }
    }

    markPhase('cleanup');
    // ==================== STEP 9: Return Final State ====================
    
    const newSyncBase: SyncBase = {};
    finalNotes.forEach(n => {
        const rev = revById.get(n.id);
        if (rev) newSyncBase[n.id] = { rev, content: n.content };
    });

    return {
        notes: finalNotes,
        folders: mergedFolders,
        version: 1,
        timestamp: Date.now(),
        syncLog: log,
        syncBase: newSyncBase,
        syncState: nextSyncState,
        timings
    };

  } catch (error: any) {
    console.error("Dropbox Sync Error:", error);
    throw error;
  }
};