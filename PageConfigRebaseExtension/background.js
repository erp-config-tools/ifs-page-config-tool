// Toolbar icon:
//  * on an IFS Cloud tab  -> show the "Page config health" panel in that tab, using the user's IFS session
//                            (activeTab gives temporary access to this tab only - no PKCE, no client ID)
//  * anywhere else        -> open the app tab (PKCE sign-in), or switch to it if it is already open
const APP_URL = chrome.runtime.getURL('app/index.html');
const isIfsTab = url => { try { const u = new URL(url); return u.protocol === 'https:' && u.pathname.startsWith('/main/ifsapplications'); } catch (e) { return false; } };

chrome.action.onClicked.addListener(async tab => {
  if (tab && tab.id >= 0 && isIfsTab(tab.url)) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['app/merge.js', 'content/ifs-panel.js'] });   // merge.js: the panel counts overridden items too
      return;
    } catch (e) { /* e.g. a page the extension may not script - fall back to the app tab */ }
  }
  const open = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const existing = open.find(c => c.documentUrl && c.documentUrl.startsWith(APP_URL) && !c.documentUrl.includes('via='));
  if (existing && existing.tabId >= 0) {
    await chrome.tabs.update(existing.tabId, { active: true });
    if (existing.windowId >= 0) await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: APP_URL });
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || sender.id !== chrome.runtime.id) return;
  // the panel compares the quick report's SQL with the one this version of the tool expects
  if (msg.type === 'pcr-report-sql') {
    fetch(chrome.runtime.getURL('app/report.sql')).then(r => r.text()).then(sql => reply({ sql }), () => reply({ sql: null }));
    return true;
  }
  // "Open full review" in the panel: the app tab works through the IFS tab's session (via=<tabId>)
  if (msg.type === 'pcr-open-app' && sender.tab && sender.tab.id >= 0) {
    chrome.tabs.create({ url: `${APP_URL}?via=${sender.tab.id}&ifs=${encodeURIComponent(msg.origin || '')}`, index: sender.tab.index + 1 });
  }
});
