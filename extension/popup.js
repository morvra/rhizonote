const memoEl = document.getElementById('memo');
const targetEl = document.getElementById('target');
const sendEl = document.getElementById('send');
const statusEl = document.getElementById('status');
const pageLinkEl = document.getElementById('pageLink');
let currentTab = null;

const setStatus = (text, kind = '') => {
  statusEl.textContent = text;
  statusEl.className = kind;
};

(async () => {
  const status = await chrome.runtime.sendMessage({ type: 'status' });
  if (status?.settings?.defaultTarget) targetEl.value = status.settings.defaultTarget;
  if (status?.settings) pageLinkEl.checked = status.settings.includePageLink !== false;
  if (!status?.connected) {
    setStatus('Dropbox未接続です。設定から接続してください。', 'error');
  }
  // Prefill with the current selection, if any.
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab || null;
    if (tab?.id) {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => getSelection().toString(),
      });
      if (result?.result) memoEl.value = result.result;
    }
  } catch {
    // Selection unavailable on this page; leave the box empty.
  }
  memoEl.focus();
})();

const send = async () => {
  const text = memoEl.value.trim();
  const pageLink = pageLinkEl.checked && currentTab?.url
    ? { title: currentTab.title || currentTab.url, url: currentTab.url }
    : null;
  if (!text && !pageLink) return;
  sendEl.disabled = true;
  setStatus('送信中…');
  const res = await chrome.runtime.sendMessage({
    type: 'append',
    target: targetEl.value,
    text,
    pageLink,
  });
  if (res?.ok) {
    setStatus(`追記しました: ${res.line}`, 'ok');
    setTimeout(() => window.close(), 700);
  } else {
    setStatus(res?.error || '送信に失敗しました。', 'error');
    sendEl.disabled = false;
  }
};

sendEl.addEventListener('click', send);
memoEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) send();
});
document.getElementById('options').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
