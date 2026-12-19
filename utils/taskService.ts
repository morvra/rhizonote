// utils/taskService.ts

import { db } from '../db';
import { Note, TaskItem } from '../types';

/**
 * ノート本文からタスクを抽出する。
 * 本文が空のチェックボックス行（テンプレートのプレースホルダ等）は
 * タスクとして扱わない。
 */
const extractTasks = (note: Note): TaskItem[] => {
  const tasks: TaskItem[] = [];

  note.content.split('\n').forEach((line, index) => {
    // タスク行のマッチング (インデント、マーカー、内容)
    const match = line.match(/^(\s*)(-\s\[([ x])\]\s)(.*)/);
    if (match && match[4].trim()) {
      tasks.push({
        noteId: note.id,
        lineIndex: index,
        isChecked: match[3] === 'x', // 'x' なら true
        content: match[4].trim(), // タスク本文
        rawContent: line // HTML表示用に元の行を保持
      });
    }
  });

  return tasks;
};

/**
 * ノートのコンテンツからタスクを抽出し、DBのtasksテーブルを更新する
 */
const taskSignatureCache = new Map<string, string>();

export const updateTasksForNote = async (note: Note) => {
  // Skip the DB rewrite when the task lines themselves are unchanged
  // (most edits touch prose, not checkboxes).
  const signature = note.deletedAt ? 'deleted'
    : note.content.split('\n').filter(l => /^\s*-\s\[[ x]\]\s/.test(l)).join('\n');
  if (taskSignatureCache.get(note.id) === signature) return;
  taskSignatureCache.set(note.id, signature);
  // ゴミ箱にあるノートのタスクは削除する
  if (note.deletedAt) {
    await db.tasks.where('noteId').equals(note.id).delete();
    return;
  }

  const tasks = extractTasks(note);

  // トランザクションで「既存の削除」と「新規追加」を一括実行
  await db.transaction('rw', db.tasks, async () => {
    // このノートに関連する古いタスクインデックスを削除
    await db.tasks.where('noteId').equals(note.id).delete();

    // 新しいタスクを一括登録
    if (tasks.length > 0) {
      await db.tasks.bulkPut(tasks);
    }
  });
};

/**
 * 全ノートを再スキャンしてタスクDBを構築する（マイグレーション用）
 */
export const reindexAllTasks = async (notes: Note[]) => {
  await db.transaction('rw', db.tasks, async () => {
    await db.tasks.clear();
    for (const note of notes) {
      if (!note.deletedAt) {
         const tasks = extractTasks(note);
         if (tasks.length > 0) await db.tasks.bulkPut(tasks);
      }
    }
  });
};

/**
 * ノート削除時の処理
 */
export const removeTasksForNote = async (noteId: string) => {
    await db.tasks.where('noteId').equals(noteId).delete();
};
