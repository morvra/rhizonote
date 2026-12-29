// Markdown rendering and [[link]] extraction, moved out of Editor.tsx
// so they can be unit-tested (see markdown.test.ts).

// Helper to extract [[links]] from content, ignoring code blocks
export const extractLinks = (content: string): string[] => {
    const regex = /(?:```[\s\S]*?```|`[^`]*`)|\[\[(.*?)\]\]/g;
    const links: string[] = [];
    let match;
    while ((match = regex.exec(content)) !== null) {
        if (match[1]) {
            links.push(match[1]);
        }
    }
    return links;
};

// Escape text that must be shown literally (code spans, attribute values).
// Raw HTML elsewhere in a note is rendered on purpose and sanitized at
// display time (see utils/sanitize.ts).
import { youtubeIdFromLine, youtubeEmbedHtml } from './youtube';

const escapeHtml = (text: string) =>
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

// A line of only 2+ images (linked images included) renders as a
// horizontal row (.img-row in index.css): equal height, no cropping,
// wraps when it doesn't fit. Same detection as the editor's
// imageRowLine (utils/editorTokens.ts).
const IMAGE_ROW_ITEM = /\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\]\(([^)\s]+)\)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export const imageRowHtml = (line: string): string | null => {
    const items: { alt: string; src: string; href?: string }[] = [];
    let covered = '';
    let lastEnd = 0;
    IMAGE_ROW_ITEM.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IMAGE_ROW_ITEM.exec(line)) !== null) {
        covered += line.slice(lastEnd, match.index);
        lastEnd = match.index + match[0].length;
        if (match[3] !== undefined) items.push({ alt: match[1], src: match[2], href: match[3] });
        else items.push({ alt: match[4], src: match[5] });
    }
    covered += line.slice(lastEnd);
    if (items.length < 2 || covered.trim() !== '') return null;
    const imgs = items.map((item) => {
        const img = `<img src="${escapeHtml(item.src)}" alt="${escapeHtml(item.alt)}" loading="lazy" />`;
        return item.href
            ? `<a href="${escapeHtml(item.href)}" target="_blank" rel="noopener noreferrer">${img}</a>`
            : img;
    }).join('');
    return `<div class="img-row">${imgs}</div>`;
};

// Simple Markdown Parser for Preview Mode
export const parseInline = (text: string, existingTitles?: Set<string>) => {
    const placeholders: string[] = [];
    const addPlaceholder = (content: string) => {
        placeholders.push(content);
        return `__PH_${placeholders.length - 1}__`;
    };

    let processed = text
        .replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-slate-900 dark:text-white">$1</strong>')
        .replace(/\*(.*?)\*/g, '<em class="italic">$1</em>')
        .replace(/~~(.*?)~~/g, '<del class="line-through text-slate-400">$1</del>')
        .replace(/`([^`]+)`/g, (_match, code) => {
             return addPlaceholder(`<code class="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-sm font-mono text-indigo-600 dark:text-indigo-400">${escapeHtml(code)}</code>`);
        })
        .replace(/\[!\[([^\]]*)\]\(([^)]+)\)\]\(([^)]+)\)/g, (_match, alt, src, href) => {
            return addPlaceholder(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="max-w-full rounded-lg border border-gray-200 dark:border-slate-800 align-top" /></a>`);
        })
        .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt, src) => {
            return addPlaceholder(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="max-w-full rounded-lg border border-gray-200 dark:border-slate-800 align-top" />`);
        })
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, txt, href) => {
            const inApp = href.startsWith('#/') || /\/rhizonote\/#\//.test(href);
            const hashHref = href.startsWith('#/') ? href : href.match(/\/rhizonote\/(#\/.*)$/)?.[1] || href;
            return addPlaceholder(inApp
              ? `<a href="${escapeHtml(hashHref)}" class="text-blue-600 dark:text-blue-400 hover:underline">${escapeHtml(txt)}</a>`
              : `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline">${escapeHtml(txt)}</a>`);
        })
        .replace(/\[\[(.*?)\]\]/g, (_match, title) => {
            const exists = existingTitles ? existingTitles.has(title) : true;
            const className = exists
                ? "wiki-link text-indigo-600 dark:text-indigo-400 cursor-pointer underline decoration-dashed underline-offset-4"
                : "wiki-link text-red-600 dark:text-red-400 cursor-pointer underline decoration-dashed underline-offset-4";

            return addPlaceholder(`<span class="${className}" data-link="${escapeHtml(title)}">[[${escapeHtml(title)}]]</span>`);
        })
        .replace(/(https?:\/\/[^\s)]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline">$1</a>');

    // プレースホルダ同士が入れ子になる場合（リンク付き画像など）があるため、
    // 残らなくなるまで繰り返し展開する
    for (let round = 0; round <= placeholders.length; round++) {
        if (!/__PH_\d+__/.test(processed)) break;
        placeholders.forEach((content, i) => {
            processed = processed.replace(`__PH_${i}__`, content);
        });
    }

    return processed;
};

const renderTable = (lines: string[], existingTitles?: Set<string>) => {
    if (lines.length === 0) return '';

    // セルを分割するヘルパー
    const splitCells = (line: string) => {
        return line.split('|').map(c => c.trim()).filter((c, i, arr) => {
            // 先頭と末尾の空文字（|の前後の余白）を除外
            if (i === 0 && c === '') return false;
            if (i === arr.length - 1 && c === '') return false;
            return true;
        });
    };

    // 2行目がセパレーター行（例: |---| ）かどうかを判定
    const isSeparator = (line: string) => {
        // ハイフンを含み、かつ | - スペース 以外の文字が含まれていないか
        return line.includes('-') && /^[\s\-|]+$/.test(line);
    };

    // ヘッダーがあるかどうか判定
    const hasHeader = lines.length >= 2 && isSeparator(lines[1]);

    let html = '<div class="overflow-x-auto my-4 border border-gray-200 dark:border-slate-800 rounded-lg w-max max-w-full"><table class="border-collapse text-sm text-left">';
    
    if (hasHeader) {
        // --- 通常のヘッダー付きテーブル ---
        const headerLine = lines[0];
        // lines[1] (セパレーター行) はスキップ
        const bodyLines = lines.slice(2);

        const headers = splitCells(headerLine);
        
        // Header
        html += '<thead class="bg-gray-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 uppercase tracking-wider font-semibold"><tr>';
        headers.forEach((header) => {
            html += `<th class="px-4 py-3 border-b border-gray-200 dark:border-slate-800 whitespace-nowrap">${parseInline(header, existingTitles)}</th>`;
        });
        html += '</tr></thead>';

        // Body
        html += '<tbody class="divide-y divide-gray-200 dark:divide-slate-800 bg-white dark:bg-slate-950">';
        bodyLines.forEach(line => {
            const cells = splitCells(line);
            html += '<tr>';
            headers.forEach((_, i) => {
                const cellContent = cells[i] || '';
                html += `<td class="px-4 py-2 text-slate-600 dark:text-slate-400 border-r last:border-r-0 border-gray-100 dark:border-slate-800/50">${parseInline(cellContent, existingTitles)}</td>`;
            });
            html += '</tr>';
        });
        html += '</tbody>';

    } else {
        // --- ヘッダーなし（単純グリッド）モード ---
        // 1行目の列数を基準にする
        const firstRowCells = splitCells(lines[0]);
        const colCount = firstRowCells.length;

        html += '<tbody class="divide-y divide-gray-200 dark:divide-slate-800 bg-white dark:bg-slate-950">';
        lines.forEach(line => {
            const cells = splitCells(line);
            html += '<tr>';
            // 基準の列数分ループする（足りない場合は空セル）
            for (let i = 0; i < colCount; i++) {
                const cellContent = cells[i] || '';
                html += `<td class="px-4 py-2 text-slate-600 dark:text-slate-400 border-r last:border-r-0 border-gray-100 dark:border-slate-800/50">${parseInline(cellContent, existingTitles)}</td>`;
            }
            html += '</tr>';
        });
        html += '</tbody>';
    }

    html += '</table></div>';
    return html;
};

export const renderMarkdown = (content: string, existingTitles?: Set<string>) => {
    let html = '';
    let inCodeBlock = false;
    let taskIndex = 0;
    
    // テーブル処理用のバッファ
    let tableBuffer: string[] = [];

    // バッファに溜まったテーブルを出力してクリアする関数
    const flushTable = () => {
        if (tableBuffer.length > 0) {
            html += renderTable(tableBuffer, existingTitles);
            tableBuffer = [];
        }
    };

    const lines = content.split('\n');
    
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmedLine = line.trim();
        
        // --- 1. コードブロック処理 ---
        if (trimmedLine.startsWith('```')) {
            flushTable(); // コードブロックが始まったらテーブル終了とみなす
            inCodeBlock = !inCodeBlock;
            html += inCodeBlock 
                ? '<pre class="bg-gray-100 dark:bg-slate-800 p-4 rounded-lg overflow-x-auto my-4 font-mono text-sm text-slate-800 dark:text-slate-200"><code>' 
                : '</code></pre>';
            continue;
        }

        if (inCodeBlock) {
            html += line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + '\n';
            continue;
        }

        // --- 2. テーブル処理 ---
        // 行が '|' で始まり、かつ '|' で終わる場合（簡易判定）
        if (trimmedLine.startsWith('|') && (trimmedLine.endsWith('|') || trimmedLine.length > 2)) {
            tableBuffer.push(trimmedLine);
            // もしこれが最後の行なら、ループ終了後に出力する必要があるが、
            // 簡易的に次のループまたはループ外で処理される
            continue; 
        } else {
            // テーブル行でなければ、溜まっているテーブルを出力
            flushTable();
        }

        // --- 3. その他のMarkdown処理（既存のコード） ---

        const ytId = youtubeIdFromLine(line);
        if (ytId) {
            html += youtubeEmbedHtml(ytId);
            continue;
        }

        const imgRow = imageRowHtml(line);
        if (imgRow) {
            html += imgRow;
            continue;
        }

        if (line.startsWith('# ')) {
            html += `<h1 class="text-3xl font-bold mb-4 mt-2 text-slate-900 dark:text-white">${parseInline(line.slice(2), existingTitles)}</h1>`;
            continue;
        }
        if (line.startsWith('## ')) {
            html += `<h2 class="text-2xl font-bold mb-3 mt-6 text-slate-800 dark:text-slate-100 border-b border-gray-200 dark:border-slate-800 pb-2">${parseInline(line.slice(3), existingTitles)}</h2>`;
            continue;
        }
        if (line.startsWith('### ')) {
            html += `<h3 class="text-xl font-bold mb-2 mt-4 text-slate-800 dark:text-slate-100">${parseInline(line.slice(4), existingTitles)}</h3>`;
            continue;
        }
        
        if (line.startsWith('> ')) {
            html += `<blockquote class="border-l-4 border-gray-300 dark:border-slate-700 pl-4 italic my-4 text-slate-600 dark:text-slate-400">${parseInline(line.slice(2), existingTitles)}</blockquote>`;
            continue;
        }

        const taskMatch = line.match(/^(\s*)([-*]|\d+\.)\s+\[([ x])\]\s(.*)$/);
        if (taskMatch) {
            const indentSpace = taskMatch[1].length;
            const isChecked = taskMatch[3] === 'x';
            const text = taskMatch[4];
            const currentTaskIndex = taskIndex++;
            const marginLeft = indentSpace * 12;

            html += `<div class="flex items-start gap-2 my-1" style="margin-left: ${marginLeft}px">
                <input type="checkbox" ${isChecked ? 'checked' : ''} class="mt-1.5 cursor-pointer" data-task-index="${currentTaskIndex}">
                <span class="${isChecked ? 'line-through text-slate-400 dark:text-slate-500' : 'text-slate-700 dark:text-slate-300'}">${parseInline(text, existingTitles)}</span>
            </div>`;
            continue;
        }

        const ulMatch = line.match(/^(\s*)-\s(.*)$/);
        if (ulMatch) {
             const indentSpace = ulMatch[1].length;
             const marginLeft = 20 + (indentSpace * 12);
             html += `<li class="list-disc text-slate-700 dark:text-slate-300" style="margin-left: ${marginLeft}px">${parseInline(ulMatch[2], existingTitles)}</li>`;
             continue;
        }
        
        const olMatch = line.match(/^(\s*)\d+\.\s(.*)$/);
        if (olMatch) {
             const indentSpace = olMatch[1].length;
             const marginLeft = 20 + (indentSpace * 12);
             html += `<li class="list-decimal text-slate-700 dark:text-slate-300" style="margin-left: ${marginLeft}px">${parseInline(olMatch[2], existingTitles)}</li>`;
             continue;
        }

        if (line.trim() === '---' || line.trim() === '***') {
            html += '<hr class="my-6 border-gray-200 dark:border-slate-800" />';
            continue;
        }

        if (line.trim() === '') {
            // Blank lines only separate paragraphs. Around block elements
            // (headings, lists, quotes, images, hr, tables, code) the
            // blocks' own margins provide the spacing, matching Rhizoroji,
            // so no <br> is emitted there.
            const isBlockLine = (l: string) =>
                /^#{1,3} /.test(l) ||
                /^> /.test(l) ||
                /^\s*[-*]\s/.test(l) ||
                /^\s*\d+\.\s/.test(l) ||
                /^\s*!\[[^\]]*\]\([^)]+\)\s*$/.test(l) ||
                l.trim() === '---' || l.trim() === '***' ||
                l.trim().startsWith('```') ||
                (l.trim().startsWith('|') && (l.trim().endsWith('|') || l.trim().length > 2));
            let prev = i - 1;
            while (prev >= 0 && lines[prev].trim() === '') prev--;
            let next = i + 1;
            while (next < lines.length && lines[next].trim() === '') next++;
            const prevIsPara = prev >= 0 && !isBlockLine(lines[prev]);
            const nextIsPara = next < lines.length && !isBlockLine(lines[next]);
            if (prevIsPara && nextIsPara) {
                html += '<br>';
            }
            continue;
        }

        if (/^\s*!\[[^\]]*\]\([^)]+\)\s*$/.test(line)) {
            html += `<div class="leading-none">${parseInline(line.trim(), existingTitles)}</div>`;
            continue;
        }

        html += `<p class="mb-2 text-slate-700 dark:text-slate-300 leading-relaxed">${parseInline(line, existingTitles)}</p>`;
    }

    // ループ終了後にバッファに残っているテーブルがあれば出力
    flushTable();

    return { __html: html };
};
