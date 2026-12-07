const authBadge = document.getElementById('authBadge');
const authCard = document.getElementById('authCard');
const captureCard = document.getElementById('captureCard');
const apiBaseInput = document.getElementById('apiBase');
const loginEmailInput = document.getElementById('loginEmail');
const loginPasswordInput = document.getElementById('loginPassword');
const loginBtn = document.getElementById('loginBtn');
const syncTabBtn = document.getElementById('syncTabBtn');
const logoutBtn = document.getElementById('logoutBtn');
const authStatus = document.getElementById('authStatus');
const userEmailLabel = document.getElementById('userEmailLabel');

const modeJobsBtn = document.getElementById('modeJobsBtn');
const modeDomainBtn = document.getElementById('modeDomainBtn');
const modePeopleBtn = document.getElementById('modePeopleBtn');
const jobsPane = document.getElementById('jobsPane');
const domainPane = document.getElementById('domainPane');
const peoplePane = document.getElementById('peoplePane');

const jobSearchQueryInput = document.getElementById('jobSearchQuery');
const captureJobsBtn = document.getElementById('captureJobsBtn');

const domainCompanyNameInput = document.getElementById('domainCompanyName');
const captureDomainBtn = document.getElementById('captureDomainBtn');

const companyNameInput = document.getElementById('companyName');
const companyDomainInput = document.getElementById('companyDomain');
const jobTitleInput = document.getElementById('jobTitle');
const capturePeopleBtn = document.getElementById('capturePeopleBtn');
const captureStatus = document.getElementById('captureStatus');

function setStatus(el, msg, type = '') {
  el.textContent = msg;
  el.className = `status ${type}`.trim();
}

function setMode(mode) {
  modeJobsBtn.classList.toggle('active', mode === 'jobs');
  modeDomainBtn.classList.toggle('active', mode === 'domain');
  modePeopleBtn.classList.toggle('active', mode === 'people');
  jobsPane.classList.toggle('hidden', mode !== 'jobs');
  domainPane.classList.toggle('hidden', mode !== 'domain');
  peoplePane.classList.toggle('hidden', mode !== 'people');
  setStatus(captureStatus, '');
}

modeJobsBtn.addEventListener('click', () => setMode('jobs'));
modeDomainBtn.addEventListener('click', () => setMode('domain'));
modePeopleBtn.addEventListener('click', () => setMode('people'));

async function getConfig() {
  const data = await chrome.storage.local.get(['token', 'userEmail', 'apiBase', 'lastCompany', 'lastDomain', 'lastJobTitle']);
  return {
    token: data.token || null,
    userEmail: data.userEmail || '',
    apiBase: data.apiBase || 'http://localhost:5080',
    lastCompany: data.lastCompany || '',
    lastDomain: data.lastDomain || '',
    lastJobTitle: data.lastJobTitle || '',
  };
}

function inferCompanyFromTabUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const q = u.searchParams.get('q') || u.searchParams.get('keywords') || '';
    const quoted = q.match(/"([^"]+)"/);
    if (quoted && quoted[1]) return quoted[1].trim();
    const cleaned = q
      .replace(/site:linkedin\.com\/in/gi, '')
      .replace(/\b(OR|AND|Manager|Recruiter|HR|Engineer|Developer|official|website|contact|support|sales|email)\b/gi, '')
      .replace(/[()"]/g, ' ')
      .trim();
    if (cleaned) return cleaned.split(/\s+/).slice(0, 2).join(' ');
    // LinkedIn company page fallback
    const liMatch = u.pathname.match(/\/company\/([^/]+)/i);
    if (liMatch && liMatch[1]) return liMatch[1].replace(/-/g, ' ');
    // Corporate site host fallback
    if (!u.hostname.includes('google.') && !u.hostname.includes('linkedin.') && !u.hostname.includes('indeed.') && !u.hostname.includes('naukri.')) {
      return u.hostname.replace(/^www\./, '').split('.')[0];
    }
  } catch {}
  return '';
}

function detectPreferredMode(urlStr) {
  const u = (urlStr || '').toLowerCase();
  if (u.includes('linkedin.com/in') || u.includes('linkedin.com/search/results/people') || u.includes('linkedin.com%2fin')) {
    return 'people';
  }
  if (u.includes('official+website') || u.includes('official%20website') || u.includes('linkedin.com/company/')) {
    return 'domain';
  }
  if (u.includes('google.') || u.includes('linkedin.com/jobs') || u.includes('indeed.') || u.includes('naukri.')) {
    return 'jobs';
  }
  return 'domain';
}

async function refreshUi() {
  const cfg = await getConfig();
  apiBaseInput.value = cfg.apiBase;
  if (cfg.token) {
    authBadge.textContent = 'Connected';
    authBadge.className = 'badge ok';
    authCard.classList.add('hidden');
    captureCard.classList.remove('hidden');
    userEmailLabel.textContent = cfg.userEmail ? `Signed in as ${cfg.userEmail}` : 'Connected';

    if (cfg.lastDomain) companyDomainInput.value = cfg.lastDomain;
    if (cfg.lastJobTitle) jobTitleInput.value = cfg.lastJobTitle;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      setMode(detectPreferredMode(tab.url));
      const inferred = inferCompanyFromTabUrl(tab.url);
      const resolvedComp = inferred || cfg.lastCompany || '';
      companyNameInput.value = resolvedComp;
      domainCompanyNameInput.value = resolvedComp;
      try {
        const u = new URL(tab.url);
        const q = u.searchParams.get('q') || u.searchParams.get('keywords') || '';
        if (q) jobSearchQueryInput.value = q;
      } catch {}
    } else if (cfg.lastCompany) {
      companyNameInput.value = cfg.lastCompany;
      domainCompanyNameInput.value = cfg.lastCompany;
    }
  } else {
    authBadge.textContent = 'Not signed in';
    authBadge.className = 'badge';
    authCard.classList.remove('hidden');
    captureCard.classList.add('hidden');
  }
}

async function readJsonSafe(resp) {
  const raw = await resp.text();
  if (!raw || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return { message: raw.slice(0, 200) };
  }
}

async function findReferFlowTokenInTabs() {
  const tabs = await chrome.tabs.query({
    url: [
      'http://localhost:5173/*',
      'http://127.0.0.1:5173/*',
      'http://localhost:3000/*',
      'https://*.vercel.app/*',
      'https://*/*referflow*/*'
    ],
  });
  for (const t of tabs) {
    if (!t.id) continue;
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: t.id },
        func: () => localStorage.getItem('referflow_token'),
      });
      if (result) return result;
    } catch {
      // Ignore inaccessible tabs
    }
  }
  return null;
}

async function tryRefreshTokenFromTab(apiBase) {
  try {
    const freshToken = await findReferFlowTokenInTabs();
    if (!freshToken) return null;
    const meResp = await fetch(`${apiBase}/api/auth/me`, {
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    if (!meResp.ok) return null;
    const me = await readJsonSafe(meResp);
    await chrome.storage.local.set({ token: freshToken, userEmail: me?.email || '', apiBase });
    return freshToken;
  } catch {
    return null;
  }
}

async function apiPostWithAuth(cfg, path, bodyObj) {
  const send = async (token) =>
    fetch(`${cfg.apiBase}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(bodyObj),
    });

  let resp = await send(cfg.token);
  if (resp.status === 401) {
    const freshToken = await tryRefreshTokenFromTab(cfg.apiBase);
    if (freshToken) {
      resp = await send(freshToken);
    }
  }

  const data = await readJsonSafe(resp);
  if (resp.status === 401) {
    await chrome.storage.local.remove(['token', 'userEmail']);
    await refreshUi();
    throw new Error('Your ReferFlow session expired (401). Please sign in or click "Sync Login from Open ReferFlow Tab".');
  }
  if (!resp.ok) {
    throw new Error(data?.message || data?.title || `API error (${resp.status} ${resp.statusText})`);
  }
  return data;
}

loginBtn.addEventListener('click', async () => {
  const base = apiBaseInput.value.trim().replace(/\/$/, '');
  const email = loginEmailInput.value.trim();
  const password = loginPasswordInput.value;
  if (!email || !password) {
    setStatus(authStatus, 'Enter email and password.', 'err');
    return;
  }
  loginBtn.disabled = true;
  setStatus(authStatus, 'Signing in...');
  try {
    const resp = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await readJsonSafe(resp);
    if (!resp.ok) throw new Error(data?.message || `Login failed (${resp.status})`);
    await chrome.storage.local.set({ token: data.accessToken, userEmail: data.user?.email || email, apiBase: base });
    setStatus(authStatus, '');
    await refreshUi();
  } catch (err) {
    setStatus(authStatus, err.message, 'err');
  } finally {
    loginBtn.disabled = false;
  }
});

syncTabBtn.addEventListener('click', async () => {
  setStatus(authStatus, 'Looking for open ReferFlow tab...');
  try {
    const result = await findReferFlowTokenInTabs();
    if (!result) {
      setStatus(authStatus, 'Open ReferFlow web app and sign in first, or sign in above.', 'err');
      return;
    }
    const base = apiBaseInput.value.trim().replace(/\/$/, '');
    const meResp = await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${result}` } });
    if (!meResp.ok) throw new Error('Stored token is expired. Please sign in again.');
    const me = await readJsonSafe(meResp);
    await chrome.storage.local.set({ token: result, userEmail: me?.email || '', apiBase: base });
    setStatus(authStatus, '');
    await refreshUi();
  } catch (err) {
    setStatus(authStatus, err.message, 'err');
  }
});

logoutBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove(['token', 'userEmail']);
  await refreshUi();
});

// Injected DOM extractor for Jobs (Google Search, LinkedIn Jobs, Naukri, Indeed, Glassdoor, Greenhouse, Lever)
function extractVisibleJobsFromDom() {
  const jobs = [];
  const seen = new Set();
  const host = window.location.hostname.toLowerCase();

  const extractPostedFromText = (txt) => {
    if (!txt) return null;
    const m = txt.match(/\b(\d+\+?\s*(?:minute|min|hour|hr|day|week|month|year)s?\s+ago|just posted|active today|posted today|today|yesterday|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4})\b/i);
    return m ? m[0].trim() : null;
  };

  const addJob = (title, companyName, jobUrl, snippet, source, location, postedText = null, publishedAt = null) => {
    const cleanTitle = (title || '').replace(/\s+/g, ' ').trim();
    if (!cleanTitle || !jobUrl || !jobUrl.startsWith('http')) return;
    const key = jobUrl.split('?')[0].toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const cleanSnippet = (snippet || '').replace(/\s+/g, ' ').trim();
    const resolvedPosted = (postedText || '').replace(/\s+/g, ' ').trim() || extractPostedFromText(cleanSnippet) || extractPostedFromText(cleanTitle);
    jobs.push({
      title: cleanTitle,
      companyName: (companyName || '').replace(/\s+/g, ' ').trim() || null,
      jobUrl,
      snippet: cleanSnippet || null,
      source: source || null,
      location: (location || '').replace(/\s+/g, ' ').trim() || null,
      postedText: resolvedPosted || null,
      publishedAt: publishedAt || null,
    });
  };

  if (host.includes('google.')) {
    document.querySelectorAll('a h3').forEach((h3) => {
      const a = h3.closest('a');
      if (!a?.href) return;
      const href = a.href;
      if (href.includes('google.com/search')) return;
      const container = a.closest('div.g, div[data-sokoban-container], div.MjjYud') || a.parentElement?.parentElement;
      const snippetEl = container?.querySelector('.VwiC3b, [data-sncf="1"], span.st');
      const citeEl = container?.querySelector('.VuuXrf, .OSrXXb, .LEwnzc, cite');
      const dateEl = container?.querySelector('.LEwnzc span, .r0bn4c, span.f, .MUxGbd');
      const rawSnippet = snippetEl?.textContent || '';
      const extraMeta = [citeEl?.textContent, dateEl?.textContent].filter(Boolean).join(' · ');
      const fullSnippet = [rawSnippet, extraMeta].filter(Boolean).join(' · ');
      const posted = extractPostedFromText(fullSnippet) || extractPostedFromText(container?.textContent || '');
      addJob(h3.textContent, null, href, fullSnippet, null, null, posted, null);
    });
  } else if (host.includes('linkedin.com')) {
    document.querySelectorAll('a[href*="/jobs/view/"], a.job-card-list__title').forEach((a) => {
      const card = a.closest('li, div.job-card-container, div.base-card') || a.parentElement?.parentElement;
      const companyEl = card?.querySelector('.job-card-container__primary-description, .artdeco-entity-lockup__subtitle, .base-search-card__subtitle, h4');
      const locEl = card?.querySelector('.job-card-container__metadata-item, .artdeco-entity-lockup__caption, .job-search-card__location');
      const timeEl = card?.querySelector('time[datetime], time, .job-search-card__listdate, .job-search-card__listdate--new, .job-card-container__footer-item');
      const isoDate = timeEl?.getAttribute('datetime') || null;
      const postedTxt = timeEl?.textContent || extractPostedFromText(card?.textContent || '');
      addJob(a.textContent, companyEl?.textContent || '', a.href.split('?')[0], '', 'LinkedIn', locEl?.textContent || '', postedTxt, isoDate);
    });
  } else if (host.includes('indeed.')) {
    document.querySelectorAll('.job_seen_beacon, a[data-jk]').forEach((el) => {
      const a = el.matches('a') ? el : el.querySelector('a[data-jk], h2 a');
      if (!a?.href) return;
      const card = el.closest('.job_seen_beacon, li') || el;
      const comp = card.querySelector('[data-testid="company-name"], .companyName, span[data-testid="company-name"]');
      const loc = card.querySelector('[data-testid="text-location"], .companyLocation');
      const dateEl = card.querySelector('[data-testid="myJobsStateDate"], .date, span.date');
      const snipEl = card.querySelector('.job-snippet, [data-testid="jobsnippet_footer"]');
      const postedTxt = (dateEl?.textContent || '').replace(/^Posted\s*/i, '') || extractPostedFromText(card.textContent || '');
      addJob(a.textContent, comp?.textContent || '', a.href, snipEl?.textContent || '', 'Indeed', loc?.textContent || '', postedTxt, null);
    });
  } else if (host.includes('naukri.')) {
    document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, div.cust-job-tuple').forEach((card) => {
      const a = card.querySelector('a.title');
      if (!a?.href) return;
      const comp = card.querySelector('a.comp-name, .comp-dtls-wrap a, .subTitle');
      const loc = card.querySelector('.locWdth, .loc-wrap .loc, .location');
      const dateEl = card.querySelector('.job-post-day, span.job-post-day, .tuple-footer span');
      const descEl = card.querySelector('.job-desc');
      const postedTxt = dateEl?.textContent || extractPostedFromText(card.textContent || '');
      addJob(a.textContent, comp?.textContent || '', a.href, descEl?.textContent || '', 'Naukri', loc?.textContent || '', postedTxt, null);
    });
  } else if (host.includes('glassdoor.')) {
    document.querySelectorAll('a[data-test="job-link"], li[data-test="jobListing"] a').forEach((a) => {
      const card = a.closest('li, div.JobCard_jobCardContainer__') || a.parentElement?.parentElement;
      const comp = card?.querySelector('[data-test="employer-name"], .EmployerProfile_compactEmployerName__');
      const loc = card?.querySelector('[data-test="emp-location"], .JobCard_location__');
      const dateEl = card?.querySelector('[data-test="job-age"], .JobCard_listingAge__');
      addJob(a.textContent, comp?.textContent || '', a.href, '', 'Glassdoor', loc?.textContent || '', dateEl?.textContent || '', null);
    });
  } else {
    document.querySelectorAll('a[href*="/jobs/"], a[href*="/job/"], a[href*="greenhouse.io"], a[href*="lever.co"], a[href*="ashbyhq.com"]').forEach((a) => {
      const card = a.closest('div, li, tr, article');
      const postedTxt = extractPostedFromText(card?.textContent || '');
      addJob(a.textContent, null, a.href, card?.textContent?.slice(0, 180) || '', null, null, postedTxt, null);
    });
  }

  return jobs.slice(0, 30);
}

// Injected DOM extractor for Official Website Domain & Sales/Support/Contact Emails
function extractWebsiteDomainAndEmailsFromDom() {
  const host = window.location.hostname.toLowerCase();
  const emails = new Set();
  const candidateUrls = [];
  let websiteUrl = null;

  // Decode Cloudflare obfuscated emails if present
  document.querySelectorAll('[data-cfemail]').forEach((el) => {
    try {
      const hex = el.getAttribute('data-cfemail') || '';
      if (hex.length >= 4 && hex.length % 2 === 0) {
        const key = parseInt(hex.slice(0, 2), 16);
        let decoded = '';
        for (let i = 2; i < hex.length; i += 2) {
          decoded += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
        }
        if (decoded.includes('@')) emails.add(decoded.trim().toLowerCase());
      }
    } catch {}
  });

  document.querySelectorAll('a[href^="mailto:"]').forEach((a) => {
    const em = a.href.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
    if (em.includes('@')) emails.add(em);
  });

  const textMatches = (document.body?.innerText || '').match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}\b/g) || [];
  textMatches.forEach((em) => emails.add(em.trim().toLowerCase()));

  if (host.includes('google.')) {
    document.querySelectorAll('a h3').forEach((h3) => {
      const a = h3.closest('a');
      if (!a?.href) return;
      const href = a.href;
      if (href.includes('google.com/search') || href.includes('linkedin.com') || href.includes('wikipedia.org') || href.includes('glassdoor.')) return;
      candidateUrls.push(href);
    });
  } else if (host.includes('linkedin.com')) {
    document.querySelectorAll('a[href^="http"]').forEach((a) => {
      const h = a.href.toLowerCase();
      if (!h.includes('linkedin.com') && !h.includes('bing.com') && (a.textContent?.toLowerCase().includes('visit website') || a.getAttribute('aria-label')?.toLowerCase().includes('website'))) {
        candidateUrls.push(a.href);
      }
    });
  } else {
    websiteUrl = window.location.origin;
  }

  return {
    websiteUrl,
    candidateUrls: candidateUrls.slice(0, 6),
    capturedEmails: Array.from(emails).slice(0, 25),
  };
}

// Injected DOM extractor for People
function extractVisiblePeopleFromDom() {
  const people = [];
  const seen = new Set();
  const host = window.location.hostname.toLowerCase();

  const addPerson = (name, headline, profileUrl, email) => {
    const cleanName = (name || '').replace(/\s+/g, ' ').trim();
    if (!cleanName || cleanName.length < 3) return;
    const key = (profileUrl || cleanName).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    people.push({
      name: cleanName,
      headline: (headline || '').replace(/\s+/g, ' ').trim() || null,
      profileUrl: profileUrl || null,
      email: email || null,
    });
  };

  const extractOnlyName = (raw) => {
    const firstLine = (raw || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean) || '';
    let text = firstLine.replace(/\s+/g, ' ').trim();
    if (!text) return '';
    // Strip LinkedIn connection degree badges and profile action prefixes/suffixes
    text = text.replace(/^View\s+/i, '').replace(/['’]s profile$/i, '').trim();
    text = text.replace(/\s*[•·]\s*(1st|2nd|3rd\+?)\b.*$/i, '').trim();
    text = text.split(/\s*(?:\||–|—|·|•|\s-\s)\s*/)[0].trim();
    text = text.replace(/\s*\((?:he|she|they)\/[^)]+\)\s*$/i, '').trim();
    return text;
  };

  if (host.includes('google.')) {
    document.querySelectorAll('a[href*="linkedin.com/in"]').forEach((a) => {
      const h3 = a.querySelector('h3');
      if (!h3) return;
      const container = a.closest('div.g, div[data-sokoban-container], div.MjjYud') || a.parentElement?.parentElement;
      const snippetEl = container?.querySelector('.VwiC3b, [data-sncf="1"], span.st');
      addPerson(h3.textContent, snippetEl?.textContent || '', a.href, null);
    });
  } else if (host.includes('linkedin.com')) {
    document.querySelectorAll('a[href*="/in/"]').forEach((a) => {
      if (a.closest('.entity-result__summary, .pv-shared-text-with-see-more, .feed-shared-text, [data-view-name="profile-card-about"]')) {
        return;
      }
      const href = a.href.split('?')[0].replace(/\/$/, '');
      const titleSpan =
        a.querySelector('span[dir="ltr"] > span[aria-hidden="true"]') ||
        a.querySelector('.artdeco-entity-lockup__title span[aria-hidden="true"]') ||
        a.querySelector('span[aria-hidden="true"]');
      if (!titleSpan && a.querySelector('img')) return;
      const rawText = titleSpan ? titleSpan.textContent : a.textContent;
      if (!rawText || /linkedin member/i.test(rawText) || /^\s*view\b/i.test(rawText)) return;
      const cleanOnlyName = extractOnlyName(rawText);
      if (!cleanOnlyName || /linkedin member/i.test(cleanOnlyName)) return;
      addPerson(cleanOnlyName, null, href, null);
    });
  } else {
    document.querySelectorAll('a[href^="mailto:"]').forEach((a) => {
      const email = a.href.replace(/^mailto:/i, '').split('?')[0].trim();
      const card = a.closest('div, li, tr, section');
      const heading = card?.querySelector('h1, h2, h3, h4, strong');
      const name = heading?.textContent?.trim() || email.split('@')[0].replace(/[._-]/g, ' ');
      addPerson(name, card?.textContent?.slice(0, 100) || '', null, email);
    });
    document.querySelectorAll('a[href*="linkedin.com/in"]').forEach((a) => {
      const card = a.closest('div, li, article');
      const heading = card?.querySelector('h2, h3, h4, strong');
      addPerson(heading?.textContent || a.textContent, card?.textContent?.slice(0, 100) || '', a.href, null);
    });
  }

  return people.slice(0, 25);
}

captureJobsBtn.addEventListener('click', async () => {
  const cfg = await getConfig();
  captureJobsBtn.disabled = true;
  setStatus(captureStatus, 'Reading visible jobs from current tab...');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found.');

    const [{ result: jobs }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractVisibleJobsFromDom,
    });

    if (!jobs || jobs.length === 0) {
      setStatus(captureStatus, 'No visible job listings detected on this tab. Scroll to load results and try again.', 'err');
      return;
    }

    setStatus(captureStatus, `Sending ${jobs.length} captured job(s) to ReferFlow...`);
    const data = await apiPostWithAuth(cfg, '/api/jobs/import-captured', {
      searchQuery: jobSearchQueryInput.value.trim() || null,
      jobs,
    });

    setStatus(
      captureStatus,
      `Success! Imported ${data?.length ?? 0} job(s) to ReferFlow. Return to ReferFlow Jobs page to pick Referral Agent or Direct Apply.`,
      'ok'
    );
  } catch (err) {
    setStatus(captureStatus, err.message, 'err');
  } finally {
    captureJobsBtn.disabled = false;
  }
});

captureDomainBtn.addEventListener('click', async () => {
  const companyName = domainCompanyNameInput.value.trim() || companyNameInput.value.trim();
  if (!companyName) {
    setStatus(captureStatus, 'Please enter a Company Name.', 'err');
    return;
  }

  const cfg = await getConfig();
  captureDomainBtn.disabled = true;
  setStatus(captureStatus, 'Scanning tab for official website & sales/support emails...');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found.');

    const [{ result: siteInfo }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractWebsiteDomainAndEmailsFromDom,
    });

    const data = await apiPostWithAuth(cfg, '/api/contacts/import-domain', {
      companyName,
      websiteUrl: siteInfo?.websiteUrl || null,
      capturedEmails: siteInfo?.capturedEmails || [],
      candidateUrls: siteInfo?.candidateUrls || [],
    });

    if (data?.resolvedDomain) {
      await chrome.storage.local.set({ lastCompany: data.companyName || companyName, lastDomain: data.resolvedDomain });
      companyNameInput.value = data.companyName || companyName;
      companyDomainInput.value = data.resolvedDomain;
    }

    setStatus(
      captureStatus,
      data?.resolvedDomain
        ? `Confirmed domain: ${data.resolvedDomain} (${data.domainSource}). Auto-filled for People capture & sent to ReferFlow!`
        : 'Could not determine domain from this page. Open the company Contact/Support page and try again.',
      data?.resolvedDomain ? 'ok' : 'err'
    );
  } catch (err) {
    setStatus(captureStatus, err.message, 'err');
  } finally {
    captureDomainBtn.disabled = false;
  }
});

capturePeopleBtn.addEventListener('click', async () => {
  const companyName = companyNameInput.value.trim();
  const companyDomain = companyDomainInput.value.trim();
  const jobTitle = jobTitleInput.value.trim();

  if (!companyName) {
    setStatus(captureStatus, 'Please enter a Company Name.', 'err');
    return;
  }

  const cfg = await getConfig();
  await chrome.storage.local.set({ lastCompany: companyName, lastDomain: companyDomain, lastJobTitle: jobTitle });

  capturePeopleBtn.disabled = true;
  setStatus(captureStatus, 'Reading visible profiles from current tab...');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found.');

    const [{ result: people }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractVisiblePeopleFromDom,
    });

    if (!people || people.length === 0) {
      setStatus(captureStatus, 'No visible people/LinkedIn profiles detected on this tab. Scroll to load results and try again.', 'err');
      return;
    }

    setStatus(captureStatus, `Sending ${people.length} captured profile(s) to ReferFlow...`);
    const data = await apiPostWithAuth(cfg, '/api/contacts/import-captured', {
      companyName,
      companyDomain: companyDomain || null,
      jobTitle: jobTitle || null,
      people,
    });

    const count = data?.contacts?.length ?? people.length;
    const domainNote = data?.resolvedDomain ? ` (${data.resolvedDomain})` : '';
    setStatus(
      captureStatus,
      `Sent ${count} contact(s) for ${data?.companyName || companyName}${domainNote} to ReferFlow.`,
      count > 0 ? 'ok' : ''
    );
  } catch (err) {
    setStatus(captureStatus, err.message, 'err');
  } finally {
    capturePeopleBtn.disabled = false;
  }
});

refreshUi();
