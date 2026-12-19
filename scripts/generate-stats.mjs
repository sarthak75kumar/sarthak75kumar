import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "sarthak75kumar";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUT_PATH = resolve(process.cwd(), "assets/github-stats.svg");

const LANG_PALETTE = [
  "#38bdf8",
  "#f472b6",
  "#fde68a",
  "#a855f7",
  "#34d399",
  "#fb923c",
];

function headers(extra = {}) {
  const h = {
    "User-Agent": `${USERNAME}-cosmic-stats`,
    Accept: "application/vnd.github+json",
    ...extra,
  };
  if (TOKEN) h.Authorization = `Bearer ${TOKEN}`;
  return h;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNumber(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString("en-US");
}

function formatMonthYear(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

function formatFullDate(d) {
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: headers() });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}: ${await res.text()}`);
  }
  return res.json();
}

async function fetchContributions(username) {
  if (TOKEN) {
    try {
      const query = `
        query($login: String!) {
          user(login: $login) {
            contributionsCollection {
              contributionCalendar {
                totalContributions
              }
            }
          }
        }
      `;
      const res = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ query, variables: { login: username } }),
      });
      if (res.ok) {
        const data = await res.json();
        const total = data?.data?.user?.contributionsCollection?.contributionCalendar?.totalContributions;
        if (typeof total === "number") return total;
      }
    } catch {
      // Fall back to public contributions page
    }
  }

  try {
    const res = await fetch(`https://github.com/users/${username}/contributions`, {
      headers: { "User-Agent": `${username}-cosmic-stats` },
    });
    if (res.ok) {
      const html = await res.text();
      const match = html.match(/([\d,]+)\s+contributions?\s+in\s+the\s+last\s+year/i);
      if (match) return Number.parseInt(match[1].replace(/,/g, ""), 10);
    }
  } catch {
    // Ignore fallback failure
  }
  return 0;
}

async function fetchStats(username) {
  const user = await fetchJson(`https://api.github.com/users/${username}`);
  const repos = await fetchJson(
    `https://api.github.com/users/${username}/repos?per_page=100&type=owner`
  );

  let totalStars = 0;
  let totalForks = 0;
  const langBytes = new Map();

  for (const repo of repos) {
    totalStars += repo.stargazers_count || 0;
    totalForks += repo.forks_count || 0;
    if (!repo.fork) {
      try {
        const langs = await fetchJson(repo.languages_url);
        for (const [lang, bytes] of Object.entries(langs)) {
          langBytes.set(lang, (langBytes.get(lang) || 0) + bytes);
        }
      } catch {
        if (repo.language) {
          langBytes.set(repo.language, (langBytes.get(repo.language) || 0) + 1);
        }
      }
    }
  }

  const totalBytes = Array.from(langBytes.values()).reduce((a, b) => a + b, 0);
  const topLanguages = Array.from(langBytes.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, bytes], idx) => ({
      name,
      pct: totalBytes > 0 ? (bytes / totalBytes) * 100 : 0,
      color: LANG_PALETTE[idx % LANG_PALETTE.length],
    }));

  const contributions = await fetchContributions(username);

  return {
    login: user.login,
    publicRepos: user.public_repos ?? repos.length,
    followers: user.followers ?? 0,
    following: user.following ?? 0,
    totalStars,
    totalForks,
    contributions,
    joined: formatMonthYear(user.created_at),
    synced: formatFullDate(new Date()),
    topLanguages,
  };
}

function renderLanguageSection(topLanguages) {
  if (topLanguages.length === 0) {
    return `
      <rect x="20" y="44" width="394" height="11" rx="5.5" fill="#1e293b"/>
      <rect x="20" y="44" width="394" height="11" rx="5.5" fill="url(#langShimmer)" opacity="0.9"/>
      <circle cx="26" cy="76" r="4.5" fill="#38bdf8"/>
      <text x="37" y="80" class="f-hint" fill="#e2e8f0">Markdown / Profile (100%)</text>
      <text x="414" y="80" text-anchor="end" class="f-hint">Ready for next repo launch</text>
    `;
  }

  const barWidth = 394;
  let cursorX = 20;
  const segments = topLanguages
    .map((lang, i) => {
      const isLast = i === topLanguages.length - 1;
      const w = isLast
        ? Math.max(0, 20 + barWidth - cursorX)
        : Math.max(6, Math.round((lang.pct / 100) * barWidth));
      const seg = `<rect x="${cursorX}" y="44" width="${w}" height="11" fill="${lang.color}"/>`;
      cursorX += w;
      return seg;
    })
    .join("\n      ");

  const legendItems = topLanguages
    .map((lang, idx) => {
      const x = 20 + idx * 99;
      return `
      <circle cx="${x + 5}" cy="76" r="4.2" fill="${lang.color}"/>
      <text x="${x + 14}" y="80" class="f-hint" fill="#e2e8f0">${escapeXml(lang.name)} ${lang.pct.toFixed(0)}%</text>`;
    })
    .join("");

  return `
      <defs>
        <clipPath id="langBarClip">
          <rect x="20" y="44" width="394" height="11" rx="5.5"/>
        </clipPath>
      </defs>
      <rect x="20" y="44" width="394" height="11" rx="5.5" fill="#1e293b"/>
      <g clip-path="url(#langBarClip)">
        ${segments}
      </g>
      ${legendItems}
    `;
}

function buildSvg(stats) {
  const login = escapeXml(stats.login);
  const stars = escapeXml(formatNumber(stats.totalStars));
  const repos = escapeXml(formatNumber(stats.publicRepos));
  const contribs = escapeXml(formatNumber(stats.contributions));
  const followers = escapeXml(formatNumber(stats.followers));
  const following = escapeXml(formatNumber(stats.following));
  const forks = escapeXml(formatNumber(stats.totalForks));
  const joined = escapeXml(stats.joined);
  const synced = escapeXml(stats.synced);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 360" width="960" height="360" role="img" aria-label="${login} Cosmic GitHub Stats">
  <defs>
    <!-- Matching Deep Space Background -->
    <radialGradient id="statsBg" cx="50%" cy="45%" r="72%">
      <stop offset="0%" stop-color="#171c56"/>
      <stop offset="40%" stop-color="#0b0e2e"/>
      <stop offset="78%" stop-color="#05071b"/>
      <stop offset="100%" stop-color="#02030d"/>
    </radialGradient>

    <radialGradient id="statsNebula" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#6366f1" stop-opacity="0.22"/>
      <stop offset="55%" stop-color="#e879f9" stop-opacity="0.1"/>
      <stop offset="100%" stop-color="#05071b" stop-opacity="0"/>
    </radialGradient>

    <!-- Matching Gradients -->
    <linearGradient id="borderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.65"/>
      <stop offset="50%" stop-color="#a855f7" stop-opacity="0.5"/>
      <stop offset="100%" stop-color="#f472b6" stop-opacity="0.65"/>
    </linearGradient>

    <linearGradient id="cardStrokeCyan" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#67e8f9" stop-opacity="0.7"/>
      <stop offset="100%" stop-color="#6366f1" stop-opacity="0.3"/>
    </linearGradient>

    <linearGradient id="cardStrokeGold" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fde68a" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#fb923c" stop-opacity="0.3"/>
    </linearGradient>

    <linearGradient id="cardStrokePink" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f472b6" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#a855f7" stop-opacity="0.3"/>
    </linearGradient>

    <linearGradient id="cardStrokeViolet" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#a5b4fc" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.3"/>
    </linearGradient>

    <linearGradient id="headGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#67e8f9"/>
      <stop offset="50%" stop-color="#a5b4fc"/>
      <stop offset="100%" stop-color="#f0abfc"/>
    </linearGradient>

    <linearGradient id="subHeadGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#f472b6"/>
      <stop offset="50%" stop-color="#c084fc"/>
      <stop offset="100%" stop-color="#7dd3fc"/>
    </linearGradient>

    <linearGradient id="langShimmer" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="50%" stop-color="#c084fc"/>
      <stop offset="100%" stop-color="#f472b6"/>
    </linearGradient>

    <radialGradient id="miniBluePlanet" cx="32%" cy="28%" r="72%">
      <stop offset="0%" stop-color="#7dd3fc"/>
      <stop offset="45%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </radialGradient>

    <linearGradient id="miniSaturn" x1="15%" y1="10%" x2="85%" y2="90%">
      <stop offset="0%" stop-color="#fef08a"/>
      <stop offset="55%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#78350f"/>
    </linearGradient>

    <filter id="softGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="4" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>

    <filter id="sparkleGlow" x="-80%" y="-80%" width="260%" height="260%">
      <feGaussianBlur stdDeviation="2" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>

    <path id="star4" d="M 0,-8 Q 1.1,-1.1 8,0 Q 1.1,1.1 0,8 Q -1.1,1.1 -8,0 Q -1.1,-1.1 0,-8 Z"/>

    <clipPath id="statsClip">
      <rect x="0" y="0" width="960" height="360" rx="18"/>
    </clipPath>
  </defs>

  <style>
    .tw-a { animation: tw 2.8s ease-in-out infinite; }
    .tw-b { animation: tw 3.8s ease-in-out infinite 0.9s; }
    .tw-c { animation: tw 4.6s ease-in-out infinite 1.7s; }
    .pulse-dot { animation: pulseDot 2.2s ease-in-out infinite; }
    .float-gentle { animation: floatG 4.8s ease-in-out infinite; }

    .f-header {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 800;
      font-size: 21px;
      letter-spacing: 1.4px;
    }
    .f-sub {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 500;
      font-size: 12.5px;
      fill: #94a3b8;
    }
    .f-pill {
      font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
      font-weight: 600;
      font-size: 11px;
      letter-spacing: 0.8px;
      fill: #bae6fd;
    }
    .f-label {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 700;
      font-size: 12px;
      letter-spacing: 1px;
      fill: #cbd5e1;
    }
    .f-num {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 800;
      font-size: 34px;
      fill: #f8fafc;
    }
    .f-hint {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 500;
      font-size: 12px;
      fill: #94a3b8;
    }
    .f-sec {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', 'Helvetica Neue', Arial, sans-serif;
      font-weight: 700;
      font-size: 13px;
      letter-spacing: 1.2px;
    }

    @keyframes tw {
      0%, 100% { opacity: 0.25; }
      50% { opacity: 0.95; }
    }
    @keyframes pulseDot {
      0%, 100% { opacity: 0.5; transform: scale(0.9); }
      50% { opacity: 1; transform: scale(1.15); }
    }
    @keyframes floatG {
      0%, 100% { transform: translateY(0px); }
      50% { transform: translateY(-4px); }
    }
  </style>

  <g clip-path="url(#statsClip)">
    <!-- Deep Space Base -->
    <rect width="960" height="360" fill="url(#statsBg)"/>
    <ellipse cx="480" cy="180" rx="460" ry="180" fill="url(#statsNebula)"/>

    <!-- Subtle Tilted Orbital Background Rings -->
    <g transform="translate(480, 180) rotate(-3) scale(1, 0.36)" opacity="0.22">
      <circle cx="0" cy="0" r="390" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="14 10">
        <animateTransform attributeName="transform" type="rotate" from="0 0 0" to="360 0 0" dur="60s" repeatCount="indefinite"/>
      </circle>
      <circle cx="0" cy="0" r="310" fill="none" stroke="#e879f9" stroke-width="1.5" stroke-dasharray="8 14">
        <animateTransform attributeName="transform" type="rotate" from="360 0 0" to="0 0 0" dur="48s" repeatCount="indefinite"/>
      </circle>
    </g>

    <!-- Starfield -->
    <g fill="#ffffff">
      <circle cx="38" cy="36" r="1.2" class="tw-a"/>
      <circle cx="156" cy="24" r="1.4" class="tw-b"/>
      <circle cx="290" cy="48" r="1.1" class="tw-c"/>
      <circle cx="435" cy="28" r="1.5" class="tw-a"/>
      <circle cx="585" cy="44" r="1.2" class="tw-b"/>
      <circle cx="712" cy="26" r="1.6" class="tw-c"/>
      <circle cx="912" cy="48" r="1.3" class="tw-a"/>
      <circle cx="52" cy="212" r="1.3" class="tw-b"/>
      <circle cx="924" cy="228" r="1.4" class="tw-c"/>
      <circle cx="120" cy="336" r="1.2" class="tw-a"/>
      <circle cx="485" cy="342" r="1.5" class="tw-b"/>
      <circle cx="842" cy="334" r="1.3" class="tw-c"/>
    </g>

    <!-- Header Section -->
    <g transform="translate(36, 28)">
      <!-- Mini Cosmic Octocat Emblem -->
      <g class="float-gentle" transform="translate(22, 22)">
        <circle cx="0" cy="0" r="21" fill="#11153a" stroke="#38bdf8" stroke-width="1.6" filter="url(#softGlow)"/>
        <path d="M -11,1 C -12,-5 -10,-11 -7,-12 L -4,-8 C -1,-9 1,-9 4,-8 L 7,-12 C 10,-11 12,-5 11,1 C 11,8 6,11 0,11 C -6,11 -11,8 -11,1 Z" fill="#1e1b4b" stroke="#7dd3fc" stroke-width="1.1"/>
        <ellipse cx="0" cy="2" rx="7.5" ry="5.5" fill="#cbd5ff"/>
        <ellipse cx="-2.8" cy="1.5" rx="1.4" ry="1.9" fill="#1e1b4b"/>
        <path d="M 1.5,2 Q 3.2,0 4.8,2" fill="none" stroke="#1e1b4b" stroke-width="1.2" stroke-linecap="round"/>
        <path d="M -1.8,4.6 Q 0,6.2 1.8,4.6" fill="none" stroke="#1e1b4b" stroke-width="1.1" stroke-linecap="round"/>
      </g>

      <text x="58" y="21" class="f-header" fill="url(#headGrad)">GITHUB COSMIC STATS</text>
      <text x="58" y="40" class="f-sub">@${login} · Exploring the Cosmos &amp; Building Open Source</text>

      <!-- Right Live Telemetry Pill -->
      <g transform="translate(690, 8)">
        <rect x="0" y="0" width="198" height="30" rx="15" fill="#0f172a" fill-opacity="0.75" stroke="#38bdf8" stroke-opacity="0.45" stroke-width="1.2"/>
        <circle cx="18" cy="15" r="4.5" fill="#38bdf8" class="pulse-dot" filter="url(#sparkleGlow)"/>
        <text x="32" y="19" class="f-pill">GITHUB LIVE TELEMETRY</text>
      </g>
    </g>

    <!-- 4 Cosmic Stat Pods -->
    <!-- Pod 1: GitHub Stars -->
    <g transform="translate(36, 98)">
      <rect x="0" y="0" width="208" height="114" rx="14" fill="#0d1238" fill-opacity="0.76" stroke="url(#cardStrokeGold)" stroke-width="1.4"/>
      <circle cx="176" cy="28" r="22" fill="#fbbf24" opacity="0.09"/>
      <g transform="translate(176, 28)" filter="url(#sparkleGlow)">
        <use href="#star4" transform="scale(1.45)" fill="#fde68a" class="tw-a"/>
      </g>
      <text x="20" y="32" class="f-label">GITHUB STARS</text>
      <text x="20" y="76" class="f-num">${stars}</text>
      <text x="20" y="98" class="f-hint">Starred across repositories</text>
    </g>

    <!-- Pod 2: Public Repositories -->
    <g transform="translate(262, 98)">
      <rect x="0" y="0" width="208" height="114" rx="14" fill="#0d1238" fill-opacity="0.76" stroke="url(#cardStrokeCyan)" stroke-width="1.4"/>
      <g transform="translate(176, 28)" class="float-gentle">
        <circle cx="0" cy="0" r="13" fill="url(#miniBluePlanet)" stroke="#7dd3fc" stroke-width="1"/>
        <ellipse cx="0" cy="0" rx="20" ry="6" fill="none" stroke="#38bdf8" stroke-width="1" opacity="0.55" transform="rotate(-18)"/>
      </g>
      <text x="20" y="32" class="f-label">REPOSITORIES</text>
      <text x="20" y="76" class="f-num">${repos}</text>
      <text x="20" y="98" class="f-hint">Public cosmic worlds</text>
    </g>

    <!-- Pod 3: Contributions -->
    <g transform="translate(488, 98)">
      <rect x="0" y="0" width="208" height="114" rx="14" fill="#0d1238" fill-opacity="0.76" stroke="url(#cardStrokePink)" stroke-width="1.4"/>
      <g transform="translate(176, 28)" filter="url(#sparkleGlow)">
        <circle cx="0" cy="0" r="14" fill="#e879f9" opacity="0.16"/>
        <use href="#star4" transform="scale(1.3)" fill="#f472b6" class="tw-b"/>
        <circle cx="0" cy="0" r="3" fill="#ffffff"/>
      </g>
      <text x="20" y="32" class="f-label">CONTRIBUTIONS</text>
      <text x="20" y="76" class="f-num">${contribs}</text>
      <text x="20" y="98" class="f-hint">Commits &amp; activity (1y)</text>
    </g>

    <!-- Pod 4: Network / Followers & Forks -->
    <g transform="translate(714, 98)">
      <rect x="0" y="0" width="210" height="114" rx="14" fill="#0d1238" fill-opacity="0.76" stroke="url(#cardStrokeViolet)" stroke-width="1.4"/>
      <g transform="translate(178, 28)">
        <path d="M -18,0 A 18,5.5 0 0,1 18,0" fill="none" stroke="#fde68a" stroke-width="2.5" opacity="0.6" transform="rotate(-18)"/>
        <circle cx="0" cy="0" r="10.5" fill="url(#miniSaturn)"/>
        <path d="M -18,0 A 18,5.5 0 0,0 18,0" fill="none" stroke="#fef08a" stroke-width="2.8" opacity="0.9" transform="rotate(-18)"/>
      </g>
      <text x="20" y="32" class="f-label">FOLLOWERS</text>
      <text x="20" y="76" class="f-num">${followers}</text>
      <text x="20" y="98" class="f-hint">${following} following · ${forks} forks</text>
    </g>

    <!-- Bottom Row: Languages & Mission Telemetry -->
    <!-- Left Panel: Open Source Languages -->
    <g transform="translate(36, 230)">
      <rect x="0" y="0" width="434" height="102" rx="14" fill="#0d1238" fill-opacity="0.74" stroke="url(#cardStrokeCyan)" stroke-width="1.3"/>
      <text x="20" y="29" class="f-sec" fill="url(#headGrad)">OPEN SOURCE CONSTELLATION</text>
      <text x="414" y="29" text-anchor="end" class="f-hint">Top Languages</text>
      ${renderLanguageSection(stats.topLanguages)}
    </g>

    <!-- Right Panel: Explorer Mission Status -->
    <g transform="translate(488, 230)">
      <rect x="0" y="0" width="436" height="102" rx="14" fill="#0d1238" fill-opacity="0.74" stroke="url(#cardStrokePink)" stroke-width="1.3"/>
      <text x="20" y="29" class="f-sec" fill="url(#subHeadGrad)">BUILDING THE FUTURE</text>
      <text x="416" y="29" text-anchor="end" class="f-hint">Mission Log</text>

      <!-- 3 Mini Telemetry Chips -->
      <g transform="translate(20, 44)">
        <rect x="0" y="0" width="124" height="42" rx="9" fill="#171e4b" fill-opacity="0.75" stroke="#6366f1" stroke-opacity="0.4"/>
        <text x="12" y="17" class="f-hint">Joined Orbit</text>
        <text x="12" y="34" font-family="'Segoe UI', Arial, sans-serif" font-size="13.5" font-weight="700" fill="#e0e7ff">${joined}</text>
      </g>

      <g transform="translate(156, 44)">
        <rect x="0" y="0" width="124" height="42" rx="9" fill="#171e4b" fill-opacity="0.75" stroke="#38bdf8" stroke-opacity="0.4"/>
        <text x="12" y="17" class="f-hint">Total Forks</text>
        <text x="12" y="34" font-family="'Segoe UI', Arial, sans-serif" font-size="13.5" font-weight="700" fill="#7dd3fc">${forks} Forks</text>
      </g>

      <g transform="translate(292, 44)">
        <rect x="0" y="0" width="124" height="42" rx="9" fill="#171e4b" fill-opacity="0.75" stroke="#f472b6" stroke-opacity="0.4"/>
        <text x="12" y="17" class="f-hint">Last Synced</text>
        <text x="12" y="34" font-family="'Segoe UI', Arial, sans-serif" font-size="13.5" font-weight="700" fill="#f9a8d4">${synced}</text>
      </g>
    </g>

    <!-- Outer Cosmic Border -->
    <rect x="1.5" y="1.5" width="957" height="357" rx="17" fill="none" stroke="url(#borderGrad)" stroke-width="1.5" opacity="0.55"/>
  </g>
</svg>
`;
}

async function main() {
  const stats = await fetchStats(USERNAME);
  const svg = buildSvg(stats);
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, svg, "utf8");
  console.log(`Updated ${OUT_PATH} for @${stats.login}`, stats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
