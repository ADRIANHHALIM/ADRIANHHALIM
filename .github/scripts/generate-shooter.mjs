import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "ADRIANHHALIM";
const TOKEN = process.env.GITHUB_TOKEN;

const COLORS = {
  NONE: "#161b22",
  FIRST_QUARTILE: "#0e4429",
  SECOND_QUARTILE: "#006d32",
  THIRD_QUARTILE: "#26a641",
  FOURTH_QUARTILE: "#39d353",
};

function escapeXML(value) {
  return String(value).replace(/[<>&'"]/g, (char) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;",
  })[char]);
}

async function fetchContributions() {
  const query = `
    query($login: String!) {
      user(login: $login) {
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                contributionCount
                contributionLevel
                date
              }
            }
          }
        }
      }
    }
  `;

  if (!TOKEN) return buildFallbackData();

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL request failed: ${response.status} ${response.statusText}`);
  }

  const json = await response.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${json.errors.map(({ message }) => message).join("; ")}`);
  }

  const calendar = json?.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar || !Array.isArray(calendar.weeks) || calendar.weeks.length === 0) {
    throw new Error(`No contribution calendar returned for GitHub user "${USERNAME}".`);
  }

  return calendar;
}

function buildFallbackData() {
  const levels = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];
  const weeks = [];
  let total = 0;
  for (let weekIndex = 0; weekIndex < 52; weekIndex++) {
    const days = [];
    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
      const levelIndex = (weekIndex * 3 + dayIndex * 5) % 9 === 0 ? 4 : (weekIndex + dayIndex) % 4 === 0 ? 2 : 0;
      if (levelIndex > 0) total += levelIndex * 2;
      days.push({ contributionCount: levelIndex * 2, contributionLevel: levels[levelIndex], date: "" });
    }
    weeks.push({ contributionDays: days });
  }
  return { totalContributions: total, weeks };
}

function generateSVG(calendar) {
  const weeks = calendar.weeks.slice(-53);
  const total = calendar.totalContributions;
  const width = 860;
  const height = 248;
  const cell = 11;
  const gap = 4;
  const step = cell + gap;
  const gridWidth = weeks.length * step - gap;
  const offsetX = Math.floor((width - gridWidth) / 2);
  const offsetY = 52;
  const shipY = 194;
  const duration = 18;

  const activeCols = [];
  weeks.forEach((week, colIdx) => {
    const activeRows = week.contributionDays
      .map((day, rowIdx) => day.contributionCount > 0 ? rowIdx : -1)
      .filter((rowIdx) => rowIdx >= 0);
    if (activeRows.length > 0) activeCols.push({ colIdx, topRow: Math.min(...activeRows) });
  });

  const maxTargets = 20;
  let targets = [];
  if (activeCols.length === 0) {
    for (let index = 0; index < 12; index++) {
      targets.push({ colIdx: Math.floor((index * weeks.length) / 12), topRow: 3 });
    }
  } else if (activeCols.length <= maxTargets) {
    targets = activeCols;
  } else {
    for (let index = 0; index < maxTargets; index++) {
      const targetIndex = Math.floor((index * (activeCols.length - 1)) / (maxTargets - 1));
      targets.push(activeCols[targetIndex]);
    }
  }

  const targetMap = new Map(targets.map((target, index) => [target.colIdx, index]));
  const stepPct = 90 / targets.length;
  const firstCx = offsetX + targets[0].colIdx * step + cell / 2;
  let shipKeyframes = `0% { transform: translateX(${firstCx}px); }\n`;
  let extraCSS = "";
  let lasersSVG = "";
  let boomsSVG = "";

  targets.forEach((target, index) => {
    const cx = offsetX + target.colIdx * step + cell / 2;
    const topY = offsetY + target.topRow * step;
    const impactY = topY + cell / 2;
    const tStart = index * stepPct;
    const tArrive = tStart + stepPct * 0.42;
    const tFire = tStart + stepPct * 0.48;
    const tHit = tStart + stepPct * 0.72;
    const tLeave = tStart + stepPct * 0.9;
    const tFadeDone = Math.min(tHit + 1.2, 91.5);

    shipKeyframes += `
      ${tArrive.toFixed(2)}% { transform: translateX(${cx}px); }
      ${tLeave.toFixed(2)}% { transform: translateX(${cx}px); }
    `;

    extraCSS += `
      .laser-${index} { animation: laserShot${index} ${duration}s linear infinite; opacity: 0; }
      @keyframes laserShot${index} {
        0%, ${(tFire - 0.1).toFixed(2)}% { opacity: 0; transform: translateY(${shipY - 18}px); }
        ${tFire.toFixed(2)}% { opacity: 1; transform: translateY(${shipY - 18}px); }
        ${tHit.toFixed(2)}% { opacity: 1; transform: translateY(${topY}px); }
        ${(tHit + 0.35).toFixed(2)}%, 100% { opacity: 0; transform: translateY(${topY}px); }
      }

      .boom-${index} { animation: boomRing${index} ${duration}s ease-out infinite; opacity: 0; }
      @keyframes boomRing${index} {
        0%, ${(tHit - 0.1).toFixed(2)}% { opacity: 0; transform: scale(0.2); }
        ${tHit.toFixed(2)}% { opacity: 1; transform: scale(0.9); }
        ${tFadeDone.toFixed(2)}% { opacity: 0; transform: scale(2.8); }
        100% { opacity: 0; transform: scale(2.8); }
      }

      .hit-col-${index} { animation: colHit${index} ${duration}s linear infinite; }
      @keyframes colHit${index} {
        0%, ${(tHit - 0.1).toFixed(2)}% { opacity: 1; }
        ${tHit.toFixed(2)}% { opacity: 1; fill: #38bdf8; }
        ${tFadeDone.toFixed(2)}%, 92% { opacity: 0.12; }
        97%, 100% { opacity: 1; }
      }
    `;

    lasersSVG += `<rect class="laser-${index}" x="${(cx - 1.5).toFixed(1)}" y="0" width="3" height="14" rx="1.5" fill="#38bdf8" filter="url(#glow)" />\n`;
    boomsSVG += `
      <g transform="translate(${cx.toFixed(1)}, ${impactY.toFixed(1)})">
        <circle class="boom-${index}" cx="0" cy="0" r="5" fill="none" stroke="#38bdf8" stroke-width="1.8" />
      </g>
    `;
  });

  shipKeyframes += `\n    96%, 100% { transform: translateX(${firstCx}px); }\n`;

  let cellsSVG = "";
  weeks.forEach((week, colIdx) => {
    const targetIndex = targetMap.get(colIdx);
    week.contributionDays.forEach((day, rowIdx) => {
      const x = offsetX + colIdx * step;
      const y = offsetY + rowIdx * step;
      const fill = COLORS[day.contributionLevel] || COLORS.NONE;
      const hitClass = targetIndex !== undefined && day.contributionCount > 0 ? ` class="hit-col-${targetIndex}"` : "";
      cellsSVG += `<rect${hitClass} x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${fill}" />\n`;
    });
  });

  const stars = [
    [44, 170], [118, 184], [195, 168], [280, 206], [360, 174],
    [455, 202], [540, 169], [630, 188], [712, 172], [798, 200],
    [82, 212], [238, 198], [410, 214], [585, 210], [755, 184],
  ];
  const starsSVG = stars
    .map(([sx, sy], index) => `<circle class="star-${index % 3}" cx="${sx}" cy="${sy}" r="1.2" fill="#8b949e" />`)
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="2.5" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
  <style>
    .hud-title { font: 700 12px 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; fill: #38bdf8; letter-spacing: 1px; }
    .hud-meta { font: 600 11px 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; fill: #8b949e; }
    .hud-num { font: 700 11px 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; fill: #39d353; }
    .hud-foot { font: 500 10px 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; fill: #484f58; letter-spacing: 0.8px; }
    .ship { animation: shipMove ${duration}s ease-in-out infinite; }
    @keyframes shipMove { ${shipKeyframes} }
    .thruster { animation: flicker 0.25s linear infinite; }
    @keyframes flicker {
      0%, 100% { opacity: 0.95; transform: scaleY(1); }
      50% { opacity: 0.45; transform: scaleY(0.65); }
    }
    .star-0 { animation: twinkle 2.8s ease-in-out infinite; }
    .star-1 { animation: twinkle 3.6s ease-in-out 0.9s infinite; }
    .star-2 { animation: twinkle 4.2s ease-in-out 1.7s infinite; }
    @keyframes twinkle {
      0%, 100% { opacity: 0.15; }
      50% { opacity: 0.65; }
    }
    ${extraCSS}
  </style>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="#0d1117" stroke="#30363d" stroke-width="1" />
  <text x="34" y="30" class="hud-title">${escapeXML(USERNAME.toUpperCase())} // CONTRIBUTION BLASTER</text>
  <text x="${width - 34}" y="30" text-anchor="end" class="hud-meta">YEARLY TARGETS: <tspan class="hud-num">${total} CONTRIBUTIONS</tspan></text>
  <line x1="34" y1="40" x2="${width - 34}" y2="40" stroke="#21262d" stroke-width="1" />
  ${starsSVG}
  ${cellsSVG}
  ${lasersSVG}
  ${boomsSVG}
  <g transform="translate(0, ${shipY})">
    <g class="ship">
      <polygon class="thruster" points="-4,4 4,4 0,13" fill="#f97316" />
      <rect x="-2" y="-12" width="4" height="4" fill="#38bdf8" />
      <rect x="-4" y="-8" width="8" height="4" fill="#e6edf3" />
      <rect x="-2" y="-6" width="4" height="4" fill="#38bdf8" />
      <rect x="-10" y="-4" width="20" height="4" fill="#e6edf3" />
      <rect x="-12" y="-6" width="2" height="7" fill="#38bdf8" />
      <rect x="10" y="-6" width="2" height="7" fill="#38bdf8" />
      <rect x="-6" y="0" width="12" height="4" fill="#8b949e" />
    </g>
  </g>
  <line x1="34" y1="222" x2="${width - 34}" y2="222" stroke="#21262d" stroke-width="1" />
  <text x="34" y="237" class="hud-foot">MODE: ARCADE // AUTO-SYNCED DAILY</text>
  <text x="${width - 34}" y="237" text-anchor="end" class="hud-foot">LIVE GITHUB GRAPHQL TELEMETRY</text>
</svg>`.replace(/[ \t]+$/gm, "");
}

const calendar = await fetchContributions();
const svg = generateSVG(calendar);
const outDir = path.resolve("assets");
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "contribution-blaster.svg"), svg, "utf8");
console.log(`Generated assets/contribution-blaster.svg (${calendar.totalContributions} contributions).`);
