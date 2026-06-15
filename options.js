// DownloadXBookmarks — Options Page Main Logic
// Orchestrates the full export workflow with state machine

import { VERSION, NAME } from './version.js';
import { getCredentials, getStoredQueryIds, getStoredFeatures, graphqlRequest, getFreshCt0 } from './lib/api.js';
import { fetchAllBookmarks, fetchWithRetry } from './lib/fetcher.js';
import { parseFolderList } from './lib/parser.js';
import { fetchAllFolders, fetchAllFolderContents } from './lib/folders.js';
import { clearAllData, clearExportState, getBookmarkCount, saveExportState, getExportState, getAllBookmarks } from './lib/db.js';
import { assembleExport, downloadJSON, downloadCSV, downloadMarkdown, getSuggestedFilename } from './lib/exporter.js';
import { sleep, jitteredDelay, BASE_DELAY_MS, formatElapsed, formatNumber } from './lib/utils.js';
import { getStoredQueryIds as getQueryIds, hasRequiredQueryIds, suggestVisitXdotCom } from './lib/query-ids.js';

// ---- State Machine ----
const State = {
  IDLE: 'idle',
  FETCHING_FOLDERS: 'fetching_folders',
  FETCHING_BOOKMARKS: 'fetching_bookmarks',
  FETCHING_FOLDER_CONTENTS: 'fetching_folder_contents',
  PAUSED: 'paused',
  STOPPED: 'stopped',
  COMPLETE: 'complete',
  ERROR: 'error',
};

let state = State.IDLE;
let abortController = null;
let startTime = null;
let exportData = null;
let statusCheckInterval = null;

// ---- DOM References ----
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const dom = {
  dotCreds: $('#dot-creds'),
  dotQueryIds: $('#dot-queryids'),
  dotUser: $('#dot-user'),
  credsStatus: $('#creds-status'),
  queryIdsStatus: $('#queryids-status'),
  userStatus: $('#user-status'),
  btnStart: $('#btn-start'),
  btnPause: $('#btn-pause'),
  btnStop: $('#btn-stop'),
  btnReset: $('#btn-reset'),
  btnRefreshStatus: $('#btn-refresh-status'),
  btnClearLog: $('#btn-clear-log'),
  btnDownloadJson: $('#btn-download-json'),
  btnDownloadCsv: $('#btn-download-csv'),
  btnDownloadMd: $('#btn-download-md'),
  phase: $('#phase'),
  bookmarkCount: $('#bookmark-count'),
  pageCount: $('#page-count'),
  speed: $('#speed'),
  elapsed: $('#elapsed'),
  rateLimit: $('#rate-limit'),
  progressPanel: $('#progress-panel'),
  progressBar: $('#progress-bar'),
  progressBarContainer: $('#progress-bar-container'),
  logContainer: $('#log-container'),
  resultsPanel: $('#results-panel'),
  resultsSummary: $('#results-summary'),
  promptPanel: $('#prompt-panel'),
  autoScroll: $('#auto-scroll'),
  exportFormat: $('#export-format'),
  includeFolders: $('#include-folders'),
};

// ---- Logging ----
function log(type, msg) {
  const time = new Date().toLocaleTimeString();
  const entry = document.createElement('div');
  entry.className = `log-entry log-${type}`;
  entry.innerHTML = `<span class="log-time">[${time}]</span>${msg}`;
  dom.logContainer.appendChild(entry);

  if (dom.autoScroll.checked) {
    dom.logContainer.scrollTop = dom.logContainer.scrollHeight;
  }
}

function logInfo(msg) { log('info', msg); }
function logSuccess(msg) { log('success', msg); }
function logWarn(msg) { log('warn', `⚠ ${msg}`); }
function logError(msg) { log('error', `✗ ${msg}`); }

// ---- Status Dots ----
function setDot(el, status) {
  el.className = 'status-dot ' + status;
}

function updateStatusDisplay(creds, queryIds, userId) {
  // Credentials
  if (creds?.authorization && creds['x-csrf-token']) {
    setDot(dom.dotCreds, 'green');
    dom.credsStatus.textContent = 'Ready';
    dom.credsStatus.title = `Auth: ${creds.authorization.substring(0, 30)}...`;
  } else if (creds) {
    setDot(dom.dotCreds, 'yellow');
    dom.credsStatus.textContent = 'Partial';
  } else {
    setDot(dom.dotCreds, 'red');
    dom.credsStatus.textContent = 'Missing — visit x.com';
  }

  // Query IDs
  const hasBookmarks = !!(queryIds?.['Bookmarks']?.queryId);
  const hasFolders = !!(queryIds?.['BookmarkFoldersSlice']?.queryId);
  if (hasBookmarks) {
    setDot(dom.dotQueryIds, 'green');
    dom.queryIdsStatus.textContent = 'Bookmarks ✓' + (hasFolders ? ' Folders ✓' : '');
  } else {
    setDot(dom.dotQueryIds, 'red');
    dom.queryIdsStatus.textContent = 'Missing — visit x.com';
  }

  // User
  if (userId) {
    setDot(dom.dotUser, 'green');
    dom.userStatus.textContent = `@${userId}`;
  } else {
    setDot(dom.dotUser, 'red');
    dom.userStatus.textContent = 'Unknown — visit x.com';
  }
}

// ---- Credential / Status Check ----
async function checkStatus() {
  try {
    const [creds, queryIds, userIdResult] = await Promise.all([
      getCredentials(),
      getQueryIds(),
      new Promise(resolve => chrome.runtime.sendMessage({ type: 'GET_USER_ID' }, resolve))
    ]);

    const userId = userIdResult?.userId || null;
    updateStatusDisplay(creds, queryIds, userId);

    // Show/hide prompt
    const hasEnough = creds?.authorization && creds['x-csrf-token'] && queryIds?.['Bookmarks']?.queryId;
    dom.promptPanel.style.display = hasEnough ? 'none' : 'block';

    return { creds, queryIds, userId };
  } catch (e) {
    logError('Status check failed: ' + e.message);
    return { creds: null, queryIds: null, userId: null };
  }
}

// ---- Export Workflow ----
async function startExport() {
  if (state !== State.IDLE && state !== State.STOPPED && state !== State.COMPLETE) return;

  const { creds, queryIds } = await checkStatus();
  if (!creds || !creds.authorization) {
    logError('Missing credentials. Please open x.com and log in.');
    return;
  }
  if (!queryIds?.['Bookmarks']?.queryId) {
    logError('Missing Bookmarks queryId. Please visit x.com first so we can capture it.');
    return;
  }

  // Reset state
  abortController = new AbortController();
  startTime = Date.now();
  state = State.FETCHING_BOOKMARKS;
  setUIState(state);
  dom.progressPanel.style.display = 'block';
  dom.resultsPanel.style.display = 'none';
  dom.progressBarContainer.style.display = 'none';
  dom.btnStart.disabled = true;
  dom.btnPause.disabled = false;
  dom.btnStop.disabled = false;

  let totalBookmarks = 0;
  let totalPages = 0;
  let folderStats = null;

  try {
    // Phase 1: Fetch all bookmarks (main timeline)
    logInfo('Starting export...');
    dom.phase.textContent = 'Phase 1/3: Bookmarks';

    const bookmarksFound = await fetchAllBookmarks({
      creds,
      queryIds,
      onProgress: (stats) => {
        totalBookmarks = stats.totalBookmarks;
        totalPages = stats.totalPages;
        updateProgress(stats);
      },
      signal: abortController.signal,
    });

    logSuccess(`Phase 1 complete: ${formatNumber(bookmarksFound)} bookmarks found across ${totalPages} pages`);

    // Check pause
    if (state === State.PAUSED) return;

    // Phase 2: Fetch folders (if available)
    dom.phase.textContent = 'Phase 2/3: Folders';
    const includeFolderInfo = dom.includeFolders.checked;

    if (includeFolderInfo && queryIds['BookmarkFoldersSlice']?.queryId) {
      try {
        logInfo('Fetching folder list...');

        const folders = await fetchAllFolders({ creds, queryIds, signal: abortController.signal });

        if (folders.length > 0) {
          logSuccess(`Found ${folders.length} folders`);
          dom.phase.textContent = 'Phase 2.5/3: Folder contents';

          // Check pause
          if (state === State.PAUSED) return;

          folderStats = await fetchAllFolderContents({
            creds,
            queryIds,
            onFolderProgress: (folderName, count) => {
              logInfo(`Folder "${folderName}": ${count} bookmarks`);
            },
            signal: abortController.signal,
          });

          logSuccess(`Folder contents: ${formatNumber(folderStats.totalBookmarks)} bookmarks in ${folderStats.totalFolders} folders`);
        } else {
          logInfo('No folders found (non-Premium account or no folders created)');
        }
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        logWarn(`Folder phase skipped: ${err.message}`);
        logInfo('Continuing with bookmarks export only');
      }
    } else {
      logInfo('Skipping folder fetching (feature disabled or unavailable)');
    }

    // Check pause
    if (state === State.PAUSED) return;

    // Phase 3: Assembly
    dom.phase.textContent = 'Phase 3/3: Assembling export';
    logInfo('Assembling export data from IndexedDB...');

    exportData = await assembleExport();
    state = State.COMPLETE;
    setUIState(state);

    // Show results
    showResults(exportData);

    logSuccess(`Export complete! ${formatNumber(exportData.bookmarks.length)} bookmarks exported.`);

  } catch (err) {
    if (err.name === 'AbortError') {
      if (state === State.STOPPED) {
        logWarn('Export stopped by user');
        await saveIntermediateExport();
      } else {
        logInfo('Export paused');
      }
      return;
    }

    logError(`Export failed: ${err.message}`);
    console.error('[DXB] Export error:', err);

    // Save whatever we have so far
    await saveIntermediateExport();

    // Try to assemble partial results from whatever is in IndexedDB
    const count = await getBookmarkCount();
    if (count > 0) {
      logInfo('Attempting to build partial export from saved bookmarks...');
      try {
        exportData = await assembleExport();
        state = State.COMPLETE;
        setUIState(state);
        showResults(exportData);
        logSuccess(`Partial export ready: ${formatNumber(count)} bookmarks`);
        dom.btnStart.disabled = false;
        dom.btnPause.disabled = true;
        dom.btnStop.disabled = true;
        return;
      } catch (assembleErr) {
        logError(`Could not assemble partial export: ${assembleErr.message}`);
      }
    }

    state = State.ERROR;
    setUIState(state);
  } finally {
    dom.btnStart.disabled = state === State.FETCHING_BOOKMARKS || state === State.FETCHING_FOLDERS || state === State.FETCHING_FOLDER_CONTENTS;
    dom.btnPause.disabled = true;
    dom.btnStop.disabled = true;
  }
}

async function saveIntermediateExport() {
  try {
    const count = await getBookmarkCount();
    if (count > 0) {
      logInfo(`Saved ${formatNumber(count)} bookmarks so far (can resume)`);
    }
  } catch {}
}

// ---- Pause / Resume ----
function pauseExport() {
  if (state !== State.FETCHING_BOOKMARKS && state !== State.FETCHING_FOLDERS && state !== State.FETCHING_FOLDER_CONTENTS) return;

  state = State.PAUSED;
  abortController?.abort();
  setUIState(state);
  logInfo('Export paused. Click Start to resume.');
  dom.btnStart.textContent = '▶ Resume';
  dom.btnStart.disabled = false;
}

function stopExport() {
  state = State.STOPPED;
  abortController?.abort();
  logWarn('Stopping export...');
  dom.btnPause.disabled = true;
  dom.btnStop.disabled = true;
}

// ---- Progress Update ----
function updateProgress(stats) {
  dom.bookmarkCount.textContent = formatNumber(stats.totalBookmarks);
  dom.pageCount.textContent = String(stats.totalPages);

  if (startTime) {
    const elapsed = Date.now() - startTime;
    dom.elapsed.textContent = formatElapsed(elapsed);

    if (stats.totalBookmarks > 0 && elapsed > 0) {
      const perSecond = (stats.totalBookmarks / (elapsed / 1000)).toFixed(1);
      dom.speed.textContent = `${perSecond}/s`;
    }
  }
}

// ---- Show Results ----
function showResults(exportData) {
  const stats = exportData.export_metadata.stats;
  const { bookmarks, folders } = exportData;

  dom.resultsPanel.style.display = 'block';

  let html = `<strong>${formatNumber(stats.total_bookmarks)}</strong> bookmarks exported`;
  if (stats.total_folders > 0) {
    html += ` across <strong>${stats.total_folders}</strong> folders`;
  }
  html += `<br>`;
  html += `📁 Bookmarks in folders: ${formatNumber(stats.bookmarks_in_folders)}<br>`;
  html += `🕐 Exported at: ${stats.exported_at}<br>`;
  html += `<br>Choose a format below to download.`;

  dom.resultsSummary.innerHTML = html;

  // Enable download buttons
  dom.btnDownloadJson.onclick = () => handleDownload('json');
  dom.btnDownloadCsv.onclick = () => handleDownload('csv');
  dom.btnDownloadMd.onclick = () => handleDownload('markdown');
}

function handleDownload(format) {
  if (!exportData) return;
  const stats = exportData.export_metadata.stats;
  const filename = getSuggestedFilename(format, stats);

  try {
    switch (format) {
      case 'json':
        downloadJSON(exportData, filename);
        logSuccess(`JSON download initiated: ${filename}`);
        break;
      case 'csv':
        downloadCSV(exportData, filename);
        logSuccess(`CSV download initiated: ${filename}`);
        break;
      case 'markdown':
        downloadMarkdown(exportData, filename);
        logSuccess(`Markdown download initiated: ${filename}`);
        break;
    }
  } catch (e) {
    logError(`Download failed (${format}): ${e.message}`);
  }
}

// ---- Reset Data ----
async function resetData() {
  if (!confirm('This will clear all exported data from IndexedDB. Continue?')) return;

  await clearAllData();
  await clearExportState();
  exportData = null;
  dom.resultsPanel.style.display = 'none';
  dom.progressPanel.style.display = 'none';
  dom.bookmarkCount.textContent = '0';
  dom.pageCount.textContent = '0';
  dom.speed.textContent = '-';
  dom.elapsed.textContent = '0s';
  dom.phase.textContent = 'Idle';

  // Clear backup storage from background
  try {
    chrome.runtime.sendMessage({ type: 'CLEAR_DATA' });
  } catch {}

  logInfo('All data cleared.');
}

// ---- UI State ----
function setUIState(s) {
  const isRunning = s === State.FETCHING_BOOKMARKS || s === State.FETCHING_FOLDERS || s === State.FETCHING_FOLDER_CONTENTS;

  dom.btnStart.textContent = s === State.PAUSED ? '▶ Resume' : '▶ Start Export';
  dom.btnStart.disabled = isRunning;
  dom.btnPause.disabled = !isRunning;
  dom.btnStop.disabled = !isRunning;

  if (s === State.PAUSED) dom.btnStart.disabled = false;

  dom.phase.textContent = s;
}

// ---- Clear Log ----
function clearLog() {
  dom.logContainer.innerHTML = '';
}

// ---- Refresh Status (periodic) ----
function startPeriodicStatusCheck() {
  if (statusCheckInterval) clearInterval(statusCheckInterval);
  statusCheckInterval = setInterval(checkStatus, 5000);
}

// ---- Init ----
async function init() {
  logInfo(`${NAME} v${VERSION} initialized`);

  // Check status
  const status = await checkStatus();
  if (status.creds && status.queryIds?.['Bookmarks']?.queryId) {
    logSuccess('Credentials and query IDs ready');
    const count = await getBookmarkCount();
    if (count > 0) {
      logInfo(`Found ${formatNumber(count)} bookmarks in local database from previous export`);
    }
  } else {
    logWarn('Please open x.com and log in to enable export');
  }

  // Check for existing export state (resume)
  const exportState = await getExportState();
  if (exportState && exportState.totalBookmarks > 0) {
    logInfo(`Previous export found: ${formatNumber(exportState.totalBookmarks)} bookmarks`);
  }

  // ---- Event Handlers ----
  dom.btnStart.addEventListener('click', startExport);
  dom.btnPause.addEventListener('click', pauseExport);
  dom.btnStop.addEventListener('click', stopExport);
  dom.btnReset.addEventListener('click', resetData);
  dom.btnRefreshStatus.addEventListener('click', async () => {
    await checkStatus();
    logInfo('Status refreshed');
  });
  dom.btnClearLog.addEventListener('click', clearLog);

  // Start periodic status check
  startPeriodicStatusCheck();
}

document.addEventListener('DOMContentLoaded', init);
