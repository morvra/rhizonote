import {
  insertLineToNoteFile,
  buildNoteFile,
  expandDailyTemplate,
  formatDateTitle,
  memoLine,
  DEFAULT_DAILY_TEMPLATE,
} from './append.js';

// Same Dropbox app as Rhizonote itself, so the extension writes into the
// same app folder (/アプリ/Rhizonote/). PKCE flow, no client secret.
const CLIENT_ID = '2reog117jgm9gmw';

const DEFAULT_SETTINGS = {
  dailyFolder: 'Journal',
  homePath: '/Home.md',
  dailyTemplate: DEFAULT_DAILY_TEMPLATE,
  defaultTarget: 'daily',
  insertPosition: 'end',
  insertHeading: '',
  includePageLink: true,
};

const getSettings = async () => {
  const stored = await chrome.storage.local.get(['settings', 'refreshToken']);
  return {
    settings: { ...DEFAULT_SETTINGS, ...(stored.settings || {}) },
    refreshToken: stored.refreshToken || null,
  };
};

// --- Dropbox OAuth (PKCE) ---

const base64Url = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

const connectDropbox = async () => {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const challenge = base64Url(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  const redirectUri = chrome.identity.getRedirectURL();
  const authUrl =
    'https://www.dropbox.com/oauth2/authorize' +
    `?client_id=${CLIENT_ID}` +
    '&response_type=code' +
    '&token_access_type=offline' +
    `&code_challenge=${challenge}` +
    '&code_challenge_method=S256' +
    `&redirect_uri=${encodeURIComponent(redirectUri)}`;

  const responseUrl = await chrome.identity.launchWebAuthFlow({
    url: authUrl,
    interactive: true,
  });
  const code = new URL(responseUrl).searchParams.get('code');
  if (!code) throw new Error('Dropbox authorization was cancelled.');

  const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: CLIENT_ID,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
  });
  if (!res.ok) throw new Error(`Token exchange failed (${res.status}).`);
  const tokens = await res.json();
  await chrome.storage.local.set({ refreshToken: tokens.refresh_token });
  return true;
};

let cachedAccessToken = null;
let cachedAccessTokenExpiry = 0;

const getAccessToken = async () => {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiry) {
    return cachedAccessToken;
  }
  const { refreshToken } = await getSettings();
  if (!refreshToken) throw new Error('Not connected to Dropbox. Open the extension options.');
  const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: CLIENT_ID,
    }),
  });
  if (!res.ok) throw new Error(`Token refresh failed (${res.status}). Reconnect in options.`);
  const tokens = await res.json();
  cachedAccessToken = tokens.access_token;
  cachedAccessTokenExpiry = Date.now() + (tokens.expires_in - 60) * 1000;
  return cachedAccessToken;
};

// --- Dropbox file operations ---

const downloadFile = async (path) => {
  const token = await getAccessToken();
  const res = await fetch('https://content.dropboxapi.com/2/files/download', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Dropbox-API-Arg': JSON.stringify({ path }),
    },
  });
  if (res.status === 409) return null; // not found
  if (!res.ok) throw new Error(`Download failed (${res.status}).`);
  return res.text();
};

const uploadFile = async (path, content) => {
  const token = await getAccessToken();
  const res = await fetch('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Dropbox-API-Arg': JSON.stringify({ path, mode: 'overwrite' }),
      'Content-Type': 'application/octet-stream',
    },
    body: content,
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status}).`);
};

// --- Append a memo ---

const appendMemo = async (target, text, pageLink = null) => {
  const trimmed = (text || '').trim();
  if (!trimmed && !pageLink?.url) throw new Error('Memo is empty.');
  const { settings } = await getSettings();
  const now = new Date();
  const line = memoLine(trimmed, now, pageLink);

  let path;
  let title;
  if (target === 'home') {
    path = settings.homePath.startsWith('/') ? settings.homePath : `/${settings.homePath}`;
    title = path.split('/').pop().replace(/\.md$/, '');
  } else {
    title = formatDateTitle(now);
    const folder = settings.dailyFolder.replace(/^\/+|\/+$/g, '');
    path = folder ? `/${folder}/${title}.md` : `/${title}.md`;
  }

  const existing = await downloadFile(path);
  const content =
    existing === null
      ? buildNoteFile(
          title,
          `${target === 'daily' ? expandDailyTemplate(settings.dailyTemplate, now) : ''}${line}\n`,
        )
      : insertLineToNoteFile(existing, line, settings.insertPosition, settings.insertHeading);
  await uploadFile(path, content);
  return { path, line };
};

// --- Feedback ---

const flashBadge = async (text, color) => {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
};


// Draw the toolbar icon at runtime so no binary asset is needed in the repo.
const drawIcon = async () => {
  const size = 128;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#4f46e5';
  ctx.beginPath();
  ctx.roundRect(4, 4, 120, 120, 24);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  for (const [y, x2] of [[44, 94], [66, 94], [88, 70]]) {
    ctx.beginPath();
    ctx.moveTo(34, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
  }
  await chrome.action.setIcon({ imageData: ctx.getImageData(0, 0, size, size) });
};
drawIcon();

// --- Context menus ---

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'append-daily',
    title: 'Rhizonoteデイリーに追記',
    contexts: ['selection'],
  });
  chrome.contextMenus.create({
    id: 'append-home',
    title: 'Rhizonote Homeに追記',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const target = info.menuItemId === 'append-home' ? 'home' : 'daily';
  try {
    const { settings } = await getSettings();
    const pageLink = settings.includePageLink && info.pageUrl
      ? { title: tab?.title || info.pageUrl, url: info.pageUrl }
      : null;
    await appendMemo(target, info.selectionText || '', pageLink);
    await flashBadge('OK', '#16a34a');
  } catch (e) {
    console.error(e);
    await flashBadge('!', '#dc2626');
  }
});

// --- Messages from popup / options ---

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (message.type === 'append') {
        const result = await appendMemo(message.target, message.text, message.pageLink || null);
        sendResponse({ ok: true, ...result });
      } else if (message.type === 'connect') {
        await connectDropbox();
        sendResponse({ ok: true });
      } else if (message.type === 'disconnect') {
        await chrome.storage.local.remove('refreshToken');
        cachedAccessToken = null;
        sendResponse({ ok: true });
      } else if (message.type === 'status') {
        const { settings, refreshToken } = await getSettings();
        sendResponse({ ok: true, connected: !!refreshToken, settings });
      } else if (message.type === 'save-settings') {
        await chrome.storage.local.set({ settings: message.settings });
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: 'Unknown message.' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: e.message || String(e) });
    }
  })();
  return true; // async response
});
