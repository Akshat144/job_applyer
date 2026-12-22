/**
 * ApplyDesk — Background Gmail Scanner (Google Apps Script)
 * ---------------------------------------------------------
 * Runs automatically inside your Google account (no browser open, no expiring
 * OAuth tokens, no server needed).
 *
 * It scans recent job/internship/research emails, classifies them in ONE batched
 * Gemini API call, and writes results to `gmail_updates.json` in your GitHub
 * repository (kept separate from `jobs.json` so it never conflicts with
 * `job_hunter.yml`). ApplyDesk automatically pulls `gmail_updates.json` from the
 * same repo folder on load, every 4 hours, and when you click "Scan Now".
 *
 * SETUP (takes ~3 minutes):
 * 1. Go to https://script.google.com -> New project -> paste this file -> Save.
 * 2. Click Project Settings (gear icon) -> Script Properties -> Add these 3 properties:
 *      - GEMINI_API_KEY : Your Gemini API key (from Google AI Studio)
 *      - GITHUB_TOKEN   : A fine-grained GitHub Personal Access Token with ONLY
 *                         "Contents: Read and write" access to your job-feed repo
 *      - GITHUB_REPO    : Your repo in "owner/repo-name" format (e.g. "yourname/job-feed")
 *    Optional properties:
 *      - GITHUB_BRANCH  : Defaults to "main"
 *      - LOOKBACK_DAYS  : Defaults to "14"
 *      - GEMINI_MODEL   : Defaults to "gemini-2.5-flash"
 * 3. Select `scanGmailAndPush` in the top toolbar and click Run once to grant Gmail
 *    and external-request permissions.
 * 4. Click Triggers (clock icon) -> Add Trigger:
 *      - Function: scanGmailAndPush
 *      - Event source: Time-driven
 *      - Type: Hour timer -> Every 4 hours (or Every hour)
 *    (Or simply run `setupFourHourTrigger` once from the editor.)
 */

var TARGET_PATH = 'gmail_updates.json';
var MAX_EMAILS_PER_RUN = 25;
var MAX_STORED_UPDATES = 200;
var MAX_PROCESSED_IDS = 400;

var SEARCH_QUERY_KEYWORDS =
  '("thank you for applying" OR "application received" OR "application status" OR ' +
  '"coding assessment" OR "online assessment" OR "hackerrank" OR "codesignal" OR ' +
  '"interview" OR "shortlisted" OR "next steps" OR "offer letter" OR "pleased to offer" OR ' +
  '"unfortunately" OR "not moving forward" OR "rejected" OR "internship" OR "fellowship")';

var VALID_STATUSES = {
  Applied: true,
  Assessment: true,
  Interview: true,
  Offer: true,
  Rejected: true,
};

function getConfig_() {
  var props = PropertiesService.getScriptProperties();
  var geminiKey = (props.getProperty('GEMINI_API_KEY') || '').trim();
  var githubToken = (props.getProperty('GITHUB_TOKEN') || '').trim();
  var githubRepo = (props.getProperty('GITHUB_REPO') || '').trim();
  var githubBranch = (props.getProperty('GITHUB_BRANCH') || 'main').trim();
  var lookbackDays = parseInt(props.getProperty('LOOKBACK_DAYS') || '14', 10);
  var model = (props.getProperty('GEMINI_MODEL') || 'gemini-2.5-flash').trim();

  if (!geminiKey) throw new Error('Missing Script Property: GEMINI_API_KEY');
  if (!githubToken) throw new Error('Missing Script Property: GITHUB_TOKEN');
  if (!githubRepo || githubRepo.indexOf('/') === -1) {
    throw new Error('Missing or invalid Script Property: GITHUB_REPO (expected "owner/repo")');
  }
  if (isNaN(lookbackDays) || lookbackDays < 1) lookbackDays = 14;

  return {
    geminiKey: geminiKey,
    githubToken: githubToken,
    githubRepo: githubRepo,
    githubBranch: githubBranch,
    lookbackDays: lookbackDays,
    model: model,
  };
}

function scanGmailAndPush() {
  var cfg = getConfig_();
  var existingFile = fetchGithubJson_(cfg, TARGET_PATH);
  var existingData = existingFile.data || {
    updatedAt: '',
    sourceLabel: 'Google Apps Script (Gmail)',
    scannedCount: 0,
    updates: [],
    processedIds: [],
  };

  var existingUpdates = Array.isArray(existingData.updates) ? existingData.updates : [];
  var processedIds = Array.isArray(existingData.processedIds) ? existingData.processedIds : [];
  var processedSet = {};
  for (var i = 0; i < processedIds.length; i++) {
    processedSet[processedIds[i]] = true;
  }

  var query = 'newer_than:' + cfg.lookbackDays + 'd ' + SEARCH_QUERY_KEYWORDS + ' -in:spam -in:trash';
  var threads = GmailApp.search(query, 0, 50);

  var candidates = [];
  var newlySeenIds = [];

  for (var t = 0; t < threads.length && candidates.length < MAX_EMAILS_PER_RUN; t++) {
    var messages = threads[t].getMessages();
    for (var m = messages.length - 1; m >= 0 && candidates.length < MAX_EMAILS_PER_RUN; m--) {
      var msg = messages[m];
      var msgId = msg.getId();
      if (processedSet[msgId]) continue;

      var subject = String(msg.getSubject() || '').trim();
      var from = String(msg.getFrom() || '').trim();
      var plain = String(msg.getPlainBody() || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);
      var dt = msg.getDate();
      var isoDate = Utilities.formatDate(dt, 'UTC', 'yyyy-MM-dd');

      // Skip obvious job-digest newsletters to save API calls
      var hay = (subject + ' ' + from).toLowerCase();
      if (
        hay.indexOf('job alert') !== -1 ||
        hay.indexOf('jobs you may like') !== -1 ||
        hay.indexOf('recommended jobs') !== -1 ||
        hay.indexOf('daily digest') !== -1 ||
        hay.indexOf('weekly digest') !== -1
      ) {
        processedSet[msgId] = true;
        newlySeenIds.push(msgId);
        continue;
      }

      candidates.push({
        id: msgId,
        from: from.slice(0, 120),
        subject: subject.slice(0, 160),
        date: isoDate,
        snippet: plain,
      });
      processedSet[msgId] = true;
      newlySeenIds.push(msgId);
    }
  }

  Logger.log('Gmail threads matched: ' + threads.length + ', new candidates: ' + candidates.length);

  if (candidates.length === 0) {
    Logger.log('No new matching job emails found.');
    return;
  }

  var results = classifyWithGemini_(cfg, candidates);
  var byId = {};
  for (var r = 0; r < results.length; r++) {
    var item = results[r];
    if (item && item.id) byId[item.id] = item;
  }

  var newUpdates = [];
  for (var c = 0; c < candidates.length; c++) {
    var email = candidates[c];
    var cls = byId[email.id];
    if (!cls || !VALID_STATUSES[cls.status]) continue;

    var company = String(cls.company || '').trim();
    var role = String(cls.role || '').trim();
    newUpdates.push({
      id: 'gm_' + email.id,
      source: 'Gmail',
      company: company || email.from.split('<')[0].trim().slice(0, 60) || 'Unknown',
      role: role || email.subject.slice(0, 90),
      dateApplied: email.date,
      status: cls.status,
      url: '',
      origin: 'gmail',
      lastEmailSubject: email.subject,
    });
  }

  var mergedUpdates = mergeUpdates_(existingUpdates, newUpdates).slice(0, MAX_STORED_UPDATES);
  var mergedIds = newlySeenIds.concat(processedIds).slice(0, MAX_PROCESSED_IDS);

  var payload = {
    updatedAt: new Date().toISOString(),
    sourceLabel: 'Google Apps Script (Gmail)',
    scannedCount: candidates.length,
    addedOrUpdated: newUpdates.length,
    updates: mergedUpdates,
    processedIds: mergedIds,
  };

  putGithubJson_(
    cfg,
    TARGET_PATH,
    payload,
    existingFile.sha,
    'chore(gmail): update gmail_updates.json [skip ci]'
  );

  Logger.log(
    'Saved ' + newUpdates.length + ' Gmail status update(s) to ' + cfg.githubRepo + '/' + TARGET_PATH
  );
}

function classifyWithGemini_(cfg, candidates) {
  var prompt = [
    'Classify each job/internship/research application email snippet into one status:',
    '"Applied", "Assessment", "Interview", "Offer", "Rejected", or "Ignore" (for digests, newsletters, promotions, unrelated).',
    'Return ONLY valid JSON: {"results": [{"id": string, "status": string, "company": string, "role": string}]}.',
    JSON.stringify(candidates),
  ].join('\n');

  var url =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(cfg.model) +
    ':generateContent?key=' +
    encodeURIComponent(cfg.geminiKey);

  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  var code = res.getResponseCode();
  var body = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Gemini API error HTTP ' + code + ': ' + body.slice(0, 300));
  }

  var parsed = JSON.parse(body);
  var text =
    parsed &&
    parsed.candidates &&
    parsed.candidates[0] &&
    parsed.candidates[0].content &&
    parsed.candidates[0].content.parts &&
    parsed.candidates[0].content.parts[0]
      ? parsed.candidates[0].content.parts[0].text
      : '{}';

  var out = JSON.parse(text);
  return Array.isArray(out.results) ? out.results : [];
}

function mergeUpdates_(existing, incoming) {
  var byId = {};
  var merged = [];
  for (var i = 0; i < incoming.length; i++) {
    byId[incoming[i].id] = true;
    merged.push(incoming[i]);
  }
  for (var j = 0; j < existing.length; j++) {
    if (existing[j] && existing[j].id && !byId[existing[j].id]) {
      merged.push(existing[j]);
    }
  }
  return merged;
}

function fetchGithubJson_(cfg, path) {
  var url =
    'https://api.github.com/repos/' +
    cfg.githubRepo +
    '/contents/' +
    path +
    '?ref=' +
    encodeURIComponent(cfg.githubBranch);

  var res = UrlFetchApp.fetch(url, {
    method: 'get',
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + cfg.githubToken,
      Accept: 'application/vnd.github+json',
    },
  });

  var code = res.getResponseCode();
  if (code === 404) return { sha: null, data: null };
  if (code < 200 || code >= 300) {
    throw new Error('GitHub GET failed HTTP ' + code + ': ' + res.getContentText().slice(0, 250));
  }

  var obj = JSON.parse(res.getContentText());
  var raw = Utilities.newBlob(Utilities.base64Decode(obj.content.replace(/\s+/g, ''))).getDataAsString();
  return {
    sha: obj.sha || null,
    data: raw ? JSON.parse(raw) : null,
  };
}

function putGithubJson_(cfg, path, data, sha, message) {
  var url = 'https://api.github.com/repos/' + cfg.githubRepo + '/contents/' + path;
  var contentStr = JSON.stringify(data, null, 2) + '\n';
  var payload = {
    message: message,
    content: Utilities.base64Encode(Utilities.newBlob(contentStr, 'application/json').getBytes()),
    branch: cfg.githubBranch,
  };
  if (sha) payload.sha = sha;

  var res = UrlFetchApp.fetch(url, {
    method: 'put',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + cfg.githubToken,
      Accept: 'application/vnd.github+json',
    },
    payload: JSON.stringify(payload),
  });

  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('GitHub PUT failed HTTP ' + code + ': ' + res.getContentText().slice(0, 250));
  }
}

/**
 * Run this function ONCE from the Apps Script editor to schedule automatic scans
 * every 4 hours (matching job_hunter.yml).
 */
function setupFourHourTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'scanGmailAndPush') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('scanGmailAndPush').timeBased().everyHours(4).create();
  Logger.log('Scheduled scanGmailAndPush to run every 4 hours.');
}
