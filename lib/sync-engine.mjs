const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function parseIstDateRange(fromDdMmYy, toDdMmYy) {
  const parsePart = (str, isEnd) => {
    const match = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(String(str || '').trim());
    if (!match) throw new Error(`Invalid DD/MM/YY date: ${str}`);
    const day = Number(match[1]);
    const month = Number(match[2]) - 1;
    const year = 2000 + Number(match[3]);
    const utcMidnight = Date.UTC(year, month, day, isEnd ? 23 : 0, isEnd ? 59 : 0, isEnd ? 59 : 0, isEnd ? 999 : 0);
    return Math.floor((utcMidnight - IST_OFFSET_MS) / 1000);
  };
  const oldest = parsePart(fromDdMmYy, false);
  const latest = parsePart(toDdMmYy, true);
  if (oldest > latest) throw new Error('From date must be before or equal to To date');
  return { oldest, latest };
}

export function parseSlackScanReply(text, messageTs) {
  if (!text || !text.includes('Slack ID:')) return null;
  const clean = (val) => (val ? val.replace(/:[a-z0-9_+-]+:/gi, '').replace(/<[^>]+>/g, '').trim() : null);
  const extract = (label) => {
    const re = new RegExp(`\\*?${label}:\\*?\\s*(.+)`, 'i');
    const m = text.match(re);
    return m ? clean(m[1]) : null;
  };

  const slackIdMatch = text.match(/Slack ID:\*?\s*`?([UW][A-Z0-9]+)`?/i);
  if (!slackIdMatch) return null;

  const emailMatch = text.match(/Email:\*?\s*(?:<mailto:([^|>]+)|([^\s\n]+))/i);
  const channelMatches = [...text.matchAll(/<#([C][A-Z0-9]+)\|([^>]+)>/g)].map((m) => ({
    id: m[1],
    name: m[2]
  }));

  return {
    slack_id: slackIdMatch[1].trim(),
    display_name: extract('Display Name'),
    real_name: extract('Real Name'),
    username: extract('Username'),
    email: emailMatch ? (emailMatch[1] || emailMatch[2]).trim() : null,
    hca_status: extract('HCA Status') || 'Uncategorised',
    hackatime_trust: extract('Hackatime Trust') || 'Uncategorised',
    nda_status: extract('NDA Status') || 'Uncategorised',
    channels_seen: channelMatches,
    source_updated_at: Math.floor(Number(messageTs) * 1000)
  };
}

export function upsertMemberSafe(db, record) {
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM members WHERE slack_id = ?').get(record.slack_id);

  const registerCategory = (field, raw) => {
    if (!raw) return;
    db.prepare(`
      INSERT OR IGNORE INTO status_categories (field_name, raw_value, category_name)
      VALUES (?, ?, 'Uncategorised')
    `).run(field, raw);
  };

  registerCategory('hca_status', record.hca_status);
  registerCategory('hackatime_trust', record.hackatime_trust);
  registerCategory('nda_status', record.nda_status);

  if (existing && existing.source_updated_at >= record.source_updated_at) {
    return { action: 'skipped', slack_id: record.slack_id };
  }

  if (!existing) {
    db.prepare(`
      INSERT INTO members (
        slack_id, username, display_name, real_name, email, avatar_url, bio,
        hca_status, hackatime_trust, nda_status, channels_seen_json,
        profile_links_json, social_accounts_json, github_username,
        source_updated_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.slack_id,
      record.username || null,
      record.display_name || null,
      record.real_name || null,
      record.email || null,
      record.avatar_url || null,
      record.bio || null,
      record.hca_status || 'Uncategorised',
      record.hackatime_trust || 'Uncategorised',
      record.nda_status || 'Uncategorised',
      JSON.stringify(record.channels_seen || []),
      JSON.stringify(record.profile_links || {}),
      JSON.stringify(record.social_accounts || {}),
      record.github_username || null,
      record.source_updated_at,
      now
    );
    return { action: 'inserted', slack_id: record.slack_id };
  }

  db.prepare(`
    UPDATE members SET
      username = COALESCE(?, username),
      display_name = COALESCE(?, display_name),
      real_name = COALESCE(?, real_name),
      email = COALESCE(?, email),
      avatar_url = COALESCE(?, avatar_url),
      bio = COALESCE(?, bio),
      hca_status = COALESCE(?, hca_status),
      hackatime_trust = COALESCE(?, hackatime_trust),
      nda_status = COALESCE(?, nda_status),
      channels_seen_json = CASE WHEN ? != '[]' THEN ? ELSE channels_seen_json END,
      profile_links_json = CASE WHEN ? != '{}' THEN ? ELSE profile_links_json END,
      github_username = COALESCE(?, github_username),
      source_updated_at = ?,
      updated_at = ?
    WHERE slack_id = ?
  `).run(
    record.username,
    record.display_name,
    record.real_name,
    record.email,
    record.avatar_url,
    record.bio,
    record.hca_status,
    record.hackatime_trust,
    record.nda_status,
    JSON.stringify(record.channels_seen || []),
    JSON.stringify(record.channels_seen || []),
    JSON.stringify(record.profile_links || {}),
    JSON.stringify(record.profile_links || {}),
    record.github_username,
    record.source_updated_at,
    now,
    record.slack_id
  );
  return { action: 'updated', slack_id: record.slack_id };
}

async function fetchWithRetry(url, options = {}, maxRetries = 4) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, options);
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after') || 2 ** attempt);
      await new Promise((r) => setTimeout(r, (retryAfter + 0.5) * 1000));
      continue;
    }
    if (!res.ok && attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, (2 ** attempt) * 1000));
      continue;
    }
    return res;
  }
  throw new Error(`Request failed after retries: ${url}`);
}

export async function syncShipsApi(db, apiKey) {
  const now = Date.now();
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const res = await fetchWithRetry('https://ships.hackclub.com/api/v1/ysws_entries?all=true', { headers });
  if (!res.ok) throw new Error(`Ships API error: ${res.status}`);
  const entries = await res.json();

  const stmt = db.prepare(`
    INSERT INTO ships_projects (
      entry_id, slack_id, github_username, ysws, description,
      code_url, demo_url, screenshot_url, hours, country, approved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(entry_id) DO UPDATE SET
      ysws = excluded.ysws,
      description = excluded.description,
      code_url = excluded.code_url,
      demo_url = excluded.demo_url,
      screenshot_url = excluded.screenshot_url,
      hours = excluded.hours,
      approved_at = excluded.approved_at
  `);

  const findSlack = db.prepare('SELECT slack_id FROM members WHERE lower(github_username) = lower(?)');
  const tx = db.transaction((rows) => {
    for (const item of rows) {
      const matched = item.github_username ? findSlack.get(item.github_username) : null;
      stmt.run(
        item.id,
        matched ? matched.slack_id : null,
        item.github_username || null,
        item.ysws || null,
        item.description || null,
        item.code_url || null,
        item.demo_url || null,
        item.screenshot_url || null,
        item.hours || 0,
        item.country || null,
        item.approved_at || null
      );
    }
  });

  tx(entries);
  db.prepare(`
    INSERT INTO sync_state (source, last_success_at, next_scheduled_at, pending_count, failed_count, last_error)
    VALUES ('ships', ?, ?, 0, 0, NULL)
    ON CONFLICT(source) DO UPDATE SET last_success_at = excluded.last_success_at, next_scheduled_at = excluded.next_scheduled_at, last_error = NULL
  `).run(now, now + 30 * 60 * 1000);

  return entries.length;
}

export async function syncGithubProfile(db, slackId, githubUsername, githubToken) {
  if (!githubUsername) return null;
  const headers = {
    'User-Agent': 'Vault-Directory',
    Accept: 'application/vnd.github+json',
    ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {})
  };

  const userRes = await fetchWithRetry(`https://api.github.com/users/${encodeURIComponent(githubUsername)}`, { headers });
  if (!userRes.ok) throw new Error(`GitHub user error: ${userRes.status}`);
  const user = await userRes.json();

  const reposRes = await fetchWithRetry(`https://api.github.com/users/${encodeURIComponent(githubUsername)}/repos?per_page=100&sort=updated`, { headers });
  const repos = reposRes.ok ? await reposRes.json() : [];

  const languages = {};
  let totalStars = 0;
  for (const repo of repos) {
    totalStars += repo.stargazers_count || 0;
    if (repo.language) languages[repo.language] = (languages[repo.language] || 0) + 1;
  }

  const stats = {
    login: user.login,
    avatar_url: user.avatar_url,
    public_repos: user.public_repos,
    followers: user.followers,
    total_stars: totalStars,
    languages,
    top_repos: repos.slice(0, 6).map((r) => ({
      name: r.name,
      url: r.html_url,
      stars: r.stargazers_count,
      language: r.language
    })),
    synced_at: Date.now()
  };

  db.prepare('UPDATE members SET github_stats_json = ?, updated_at = ? WHERE slack_id = ?')
    .run(JSON.stringify(stats), Date.now(), slackId);
  return stats;
}

export function buildFilterQuery(filters, mode = 'AND') {
  const allowed = new Set(['hca_status', 'hackatime_trust', 'nda_status', 'github_username']);
  const joiner = mode.toUpperCase() === 'OR' ? ' OR ' : ' AND ';
  const clauses = [];
  const params = [];

  for (const [field, values] of Object.entries(filters || {})) {
    if (!allowed.has(field) || !Array.isArray(values) || values.length === 0) continue;
    const placeholders = values.map(() => '?').join(', ');
    clauses.push(`${field} IN (${placeholders})`);
    params.push(...values);
  }

  const where = clauses.length ? `WHERE ${clauses.join(joiner)}` : '';
  return { sql: `SELECT * FROM members ${where} ORDER BY updated_at DESC`, params };
}

export function requireCloudflareAccess(req, res, next) {
  if (process.env.REQUIRE_CF_ACCESS !== 'true') return next();
  const cfJwt = req.headers['cf-access-jwt-assertion'];
  const cfEmail = req.headers['cf-access-authenticated-user-email'];
  if (!cfJwt || !cfEmail) {
    return res.status(403).send('ACCESS DENIED: CLEARANCE REQUIRED');
  }
  req.cfEmail = String(cfEmail).toLowerCase();
  next();
}
