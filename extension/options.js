const $ = (id) => document.getElementById(id);
const setStatus = (text, kind = '') => {
  $('status').textContent = text;
  $('status').className = kind;
};

const refresh = async () => {
  const res = await chrome.runtime.sendMessage({ type: 'status' });
  $('connection').textContent = res?.connected ? '接続済み' : '未接続';
  if (res?.settings) {
    $('dailyFolder').value = res.settings.dailyFolder;
    $('homePath').value = res.settings.homePath;
    $('defaultTarget').value = res.settings.defaultTarget;
    $('dailyTemplate').value = res.settings.dailyTemplate;
    $('linkPosition').value = res.settings.linkPosition || 'after';
    $('includePageLink').checked = res.settings.includePageLink !== false;
  }
};

$('connect').addEventListener('click', async () => {
  setStatus('Dropboxの認証画面を開いています…');
  const res = await chrome.runtime.sendMessage({ type: 'connect' });
  setStatus(res?.ok ? '接続しました。' : res?.error || '接続に失敗しました。', res?.ok ? 'ok' : 'error');
  refresh();
});

$('disconnect').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'disconnect' });
  setStatus('切断しました。');
  refresh();
});

$('save').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({
    type: 'save-settings',
    settings: {
      dailyFolder: $('dailyFolder').value.trim(),
      homePath: $('homePath').value.trim() || '/Home.md',
      defaultTarget: $('defaultTarget').value,
      dailyTemplate: $('dailyTemplate').value,
      linkPosition: $('linkPosition').value,
      includePageLink: $('includePageLink').checked,
    },
  });
  setStatus(res?.ok ? '保存しました。' : '保存に失敗しました。', res?.ok ? 'ok' : 'error');
});

refresh();
