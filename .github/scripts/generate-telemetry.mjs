import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "ADRIANHHALIM";
const TOKEN = process.env.GITHUB_TOKEN;
const YEAR = new Date().getUTCFullYear();

function escapeXML(value) {
  return String(value).replace(/[<>&'"]/g, (char) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;",
  })[char]);
}

async function fetchTelemetry() {
  if (!TOKEN) return { commits: 0, stars: 0, prs: 0, activeRepos: 0, languages: [] };

  const query = `
    query($login: String!, $from: DateTime!, $to: DateTime!, $after: String) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions
          totalPullRequestContributions
        }
        repositories(first: 100, after: $after, privacy: PUBLIC, isFork: false, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes {
            stargazerCount
            pushedAt
            languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }
    }
  `;
  const repos = [];
  let contributions;
  let after = null;
  let hasNextPage = true;
  while (hasNextPage) {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        variables: {
          login: USERNAME,
          from: `${YEAR}-01-01T00:00:00Z`,
          to: new Date().toISOString(),
          after,
        },
      }),
    });
    if (!response.ok) throw new Error(`GitHub GraphQL request failed: ${response.status} ${response.statusText}`);

    const json = await response.json();
    if (json.errors?.length) throw new Error(`GitHub GraphQL error: ${json.errors.map(({ message }) => message).join("; ")}`);
    const user = json?.data?.user;
    if (!user) throw new Error(`No GitHub profile returned for "${USERNAME}".`);
    contributions = user.contributionsCollection;
    repos.push(...(user.repositories?.nodes || []));
    hasNextPage = user.repositories?.pageInfo?.hasNextPage || false;
    after = user.repositories?.pageInfo?.endCursor || null;
  }

  const languageMap = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages?.edges || []) {
      const current = languageMap.get(edge.node.name) || { name: edge.node.name, color: edge.node.color || "#38bdf8", size: 0 };
      current.size += edge.size;
      languageMap.set(edge.node.name, current);
    }
  }
  const oneYearAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;
  return {
    commits: contributions.totalCommitContributions,
    stars: repos.reduce((sum, repo) => sum + repo.stargazerCount, 0),
    prs: contributions.totalPullRequestContributions,
    activeRepos: repos.filter((repo) => repo.pushedAt && Date.parse(repo.pushedAt) >= oneYearAgo).length,
    languages: [...languageMap.values()].sort((a, b) => b.size - a.size).slice(0, 5),
  };
}

function formatNumber(number) {
  return new Intl.NumberFormat("en-US").format(number || 0);
}

function generateSVG(telemetry) {
  const width = 960;
  const height = 276;
  const leftX = 28;
  const rightX = 634;
  const top = 24;
  const maxLanguageSize = Math.max(1, ...telemetry.languages.map(({ size }) => size));
  const metrics = [
    { label: "YEAR COMMITS", value: telemetry.commits },
    { label: "TOTAL STARS", value: telemetry.stars },
    { label: "PULL REQUESTS", value: telemetry.prs },
    { label: "ACTIVE REPOS", value: telemetry.activeRepos },
  ];
  const metricSVG = metrics.map((metric, index) => {
    const x = leftX + index * 143;
    return `<text class="label" x="${x}" y="62">${metric.label}</text>
      <text class="metric" x="${x}" y="91">${formatNumber(metric.value)}</text>`;
  }).join("\n");
  const chartY = 137;
  const languagesSVG = telemetry.languages.length
    ? telemetry.languages.map((language, index) => {
      const y = chartY + index * 24;
      const barWidth = Math.max(5, Math.round((language.size / maxLanguageSize) * 210));
      return `<text class="language" x="${leftX}" y="${y + 10}">${escapeXML(language.name)}</text>
        <rect class="bar-base" x="146" y="${y}" width="214" height="9" rx="4.5" />
        <rect class="bar bar-${index}" x="146" y="${y}" width="${barWidth}" height="9" rx="4.5" fill="${escapeXML(language.color)}" />`;
    }).join("\n")
    : `<text class="label" x="${leftX}" y="${chartY + 10}">LANGUAGE TELEMETRY UNAVAILABLE</text>`;
  const languageBarCSS = telemetry.languages.map((_, index) => `
    .bar-${index} { transform: scaleX(0); transform-origin: left center; animation: grow-${index} 1.1s cubic-bezier(.2,.8,.2,1) ${index * 0.12}s forwards; }
    @keyframes grow-${index} { to { transform: scaleX(1); } }
  `).join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <style>
    text { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .frame { fill: #0d1117; stroke: #30363d; stroke-width: 1; }
    .label { fill: #8b949e; font-size: 9px; font-weight: 600; letter-spacing: .8px; }
    .metric { fill: #38bdf8; font-size: 20px; font-weight: 700; }
    .heading { fill: #39d353; font-size: 11px; font-weight: 700; letter-spacing: 1px; }
    .language { fill: #c9d1d9; font-size: 9px; font-weight: 600; }
    .bar-base { fill: #21262d; }
    .status-key { fill: #8b949e; font-size: 9px; font-weight: 700; letter-spacing: .7px; }
    .status-value { fill: #c9d1d9; font-size: 10px; font-weight: 600; }
    .status-accent { fill: #38bdf8; }
    ${languageBarCSS}
  </style>
  <rect class="frame" x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="14" />
  <text class="heading" x="${leftX}" y="${top + 8}">${escapeXML(USERNAME.toUpperCase())} // PUBLIC REPOSITORY TELEMETRY</text>
  <line x1="${leftX}" y1="43" x2="599" y2="43" stroke="#30363d" />
  ${metricSVG}
  <text class="label" x="${leftX}" y="119">TOP LANGUAGES // REPOSITORY SIZE</text>
  ${languagesSVG}
  <line x1="615" y1="24" x2="615" y2="252" stroke="#30363d" />
  <text class="heading" x="${rightX}" y="34">SYSTEM STATUS</text>
  <circle cx="934" cy="30" r="4" fill="#39d353" />
  <text class="status-key" x="${rightX}" y="76">ROLE</text>
  <text class="status-value status-accent" x="${rightX + 80}" y="76">Full-Stack &amp; Enterprise AI Engineer</text>
  <text class="status-key" x="${rightX}" y="117">STACK</text>
  <text class="status-value" x="${rightX + 80}" y="117">Rails / Vue 3 / Node.js / Flutter / Python</text>
  <text class="status-key" x="${rightX}" y="158">FOCUS</text>
  <text class="status-value" x="${rightX + 80}" y="158">Banking CTI / n8n LLM/RAG / Edge IoT</text>
  <text class="status-key" x="${rightX}" y="199">UPTIME</text>
  <text class="status-value status-accent" x="${rightX + 80}" y="199">3+ YRS</text>
  <text class="label" x="${rightX}" y="239">DATA SOURCE: GITHUB GRAPHQL</text>
</svg>`.replace(/[ \t]+$/gm, "");
}

const telemetry = await fetchTelemetry();
const svg = generateSVG(telemetry);
const outputDirectory = path.resolve("assets");
fs.mkdirSync(outputDirectory, { recursive: true });
fs.writeFileSync(path.join(outputDirectory, "telemetry-card.svg"), svg, "utf8");
console.log(`Generated assets/telemetry-card.svg (${Buffer.byteLength(svg)} bytes).`);
