import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "ADRIANHHALIM";
const TOKEN = process.env.GITHUB_TOKEN;
const YEAR = new Date().getUTCFullYear();
const COLORS = {
  NONE: "#161b22",
  FIRST_QUARTILE: "#0e4429",
  SECOND_QUARTILE: "#006d32",
  THIRD_QUARTILE: "#26a641",
  FOURTH_QUARTILE: "#39d353",
};
const PALETTE = {
  cyan: "#38bdf8",
  purple: "#a855f7",
  green: "#39d353",
  amber: "#f97316",
  red: "#f43f5e",
  white: "#ffffff",
};
const SVG_WIDTH = 1000;
const SVG_HEIGHT = 340;
const GRID_Y = 88;
const CELL = 11;
const GAP = 5;
const STEP = CELL + GAP;
const SHIP_Y = 278;
const CYCLE_SECONDS = 32;

function escapeXML(value) {
  return String(value).replace(/[<>&'"]/g, (char) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;",
  })[char]);
}

async function fetchCalendar() {
  if (!TOKEN) return buildFallbackCalendar();

  const query = `
    query($login: String!, $yearFrom: DateTime!, $calendarFrom: DateTime!, $to: DateTime!) {
      user(login: $login) {
        yearly: contributionsCollection(from: $yearFrom, to: $to) {
          totalCommitContributions
          contributionCalendar {
            totalContributions
          }
        }
        activity: contributionsCollection(from: $calendarFrom, to: $to) {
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
        yearFrom: `${YEAR}-01-01T00:00:00Z`,
        calendarFrom: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString(),
        to: new Date().toISOString(),
      },
    }),
  });
  if (!response.ok) throw new Error(`GitHub GraphQL request failed: ${response.status} ${response.statusText}`);

  const json = await response.json();
  if (json.errors?.length) throw new Error(`GitHub GraphQL error: ${json.errors.map(({ message }) => message).join("; ")}`);
  const yearly = json?.data?.user?.yearly;
  const calendar = json?.data?.user?.activity?.contributionCalendar;
  if (!calendar || !Array.isArray(calendar.weeks) || calendar.weeks.length === 0) {
    throw new Error(`No contribution calendar returned for GitHub user "${USERNAME}".`);
  }
  return {
    ...calendar,
    totalCommitContributions: yearly?.totalCommitContributions || 0,
    yearlyTotalContributions: yearly?.contributionCalendar?.totalContributions || 0,
  };
}

function buildFallbackCalendar() {
  const weeks = [];
  for (let weekIndex = 0; weekIndex < 53; weekIndex++) {
    const contributionDays = [];
    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
      const active = (weekIndex * 3 + dayIndex * 5) % 9 === 0;
      const count = active ? ((weekIndex + dayIndex) % 3 === 0 ? 8 : 2) : 0;
      const levels = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];
      const levelIndex = count === 0 ? 0 : count >= 8 ? 4 : 1;
      contributionDays.push({
        contributionCount: count,
        contributionLevel: levels[levelIndex],
        date: new Date(Date.UTC(YEAR, 0, 1 + weekIndex * 7 + dayIndex)).toISOString().slice(0, 10),
      });
    }
    weeks.push({ contributionDays });
  }
  const totalContributions = weeks.flatMap(({ contributionDays }) => contributionDays)
    .reduce((sum, day) => sum + day.contributionCount, 0);
  return { totalContributions, yearlyTotalContributions: totalContributions, totalCommitContributions: 0, weeks };
}

function calendarMetrics(calendar) {
  const days = calendar.weeks.flatMap(({ contributionDays }) => contributionDays);
  const busiestWeek = Math.max(0, ...calendar.weeks.map(({ contributionDays }) =>
    contributionDays.reduce((sum, day) => sum + day.contributionCount, 0)));
  let longestStreak = 0;
  let streak = 0;
  for (const day of days) {
    streak = day.contributionCount > 0 ? streak + 1 : 0;
    longestStreak = Math.max(longestStreak, streak);
  }
  let currentStreak = 0;
  const today = new Date().toISOString().slice(0, 10);
  let latestIndex = days.length - 1;
  while (latestIndex > 0 && days[latestIndex].date > today) latestIndex--;
  if (days[latestIndex]?.contributionCount === 0 && days[latestIndex - 1]?.contributionCount > 0) latestIndex--;
  for (let index = latestIndex; index >= 0 && days[index].contributionCount > 0; index--) currentStreak++;
  return { currentStreak, longestStreak, busiestWeek };
}

function selectTargets(weeks) {
  const columns = weeks.map((week, colIdx) => ({
    colIdx,
    cells: week.contributionDays
      .map((day, rowIdx) => ({ ...day, colIdx, rowIdx }))
      .filter((day) => day.contributionCount > 0)
      .sort((a, b) => b.rowIdx - a.rowIdx),
  })).filter((column) => column.cells.length > 0);

  const targets = [];
  for (let depth = 0; targets.length < 32; depth++) {
    let found = false;
    for (const column of columns) {
      const cell = column.cells[depth];
      if (cell) {
        targets.push(cell);
        found = true;
        if (targets.length === 32) break;
      }
    }
    if (!found) break;
  }
  const eliteCells = weeks.flatMap((week, colIdx) =>
    week.contributionDays
      .map((day, rowIdx) => ({ ...day, colIdx, rowIdx }))
      .filter((day) => day.contributionLevel === "FOURTH_QUARTILE"))
    .sort((a, b) => b.contributionCount - a.contributionCount);
  for (const elite of eliteCells.slice(0, 5)) {
    if (targets.some((target) => target.colIdx === elite.colIdx && target.rowIdx === elite.rowIdx)) continue;
    const replaceIndex = targets.findLastIndex((target) => target.contributionLevel !== "FOURTH_QUARTILE");
    if (replaceIndex < 0) break;
    targets[replaceIndex] = elite;
  }
  if (targets.length === 0) {
    const fallback = weeks.flatMap((week, colIdx) =>
      week.contributionDays.map((day, rowIdx) => ({ ...day, colIdx, rowIdx })));
    return fallback.slice(0, 12);
  }
  return targets;
}

function percent(seconds) {
  return `${(seconds / CYCLE_SECONDS * 100).toFixed(3)}%`;
}

function generateSVG(calendar) {
  const weeks = calendar.weeks.slice(-53);
  const metrics = calendarMetrics(calendar);
  const targets = selectTargets(weeks);
  const interval = CYCLE_SECONDS / targets.length;
  const maxGridWidth = 53 * STEP - GAP;
  const gridX = Math.floor((SVG_WIDTH - maxGridWidth) / 2);
  const gridY = GRID_Y;
  const targetIndexByKey = new Map(targets.map((target, index) => [`${target.colIdx}:${target.rowIdx}`, index]));
  const eliteTargets = targets
    .filter((target) => target.contributionLevel === "FOURTH_QUARTILE")
    .slice(0, 5);
  const selectedEliteKeys = new Set(eliteTargets.map(({ colIdx, rowIdx }) => `${colIdx}:${rowIdx}`));

  let cellSVG = "";
  weeks.forEach((week, colIdx) => week.contributionDays.forEach((day, rowIdx) => {
    const x = gridX + colIdx * STEP;
    const y = gridY + rowIdx * STEP;
    const key = `${colIdx}:${rowIdx}`;
    const targetIndex = targetIndexByKey.get(key);
    const targetClass = targetIndex !== undefined ? ` class="target-${targetIndex}"` : "";
    cellSVG += `<rect${targetClass} x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2" fill="${COLORS[day.contributionLevel] || COLORS.NONE}" />\n`;
    if (targetIndex !== undefined) {
      cellSVG += `<rect class="destroy-${targetIndex}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2" fill="${PALETTE.white}" />\n`;
      cellSVG += `<rect class="crater-${targetIndex}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2" fill="#161b22" />\n`;
      const shards = [[-12, -12], [12, -12], [-12, 12], [12, 12]];
      shards.forEach(([dx, dy], shardIndex) => {
        const shardColor = shardIndex % 2 ? PALETTE.white : (COLORS[day.contributionLevel] || PALETTE.green);
        cellSVG += `<rect class="shard-${targetIndex}-${shardIndex}" x="${x + 3.5}" y="${y + 3.5}" width="4" height="4" fill="${shardColor}" />\n`;
      });
    }
  }));

  let animationCSS = "";
  let projectileSVG = "";
  let impactSVG = "";
  let scoreSVG = "";
  let weaponSVG = "";
  let enemySVG = "";
  let shieldSVG = "";
  let clearSVG = "";
  let muzzleKeyframes = "0%, 100% { opacity: 0; transform: scale(.3); }\n";
  let recoilKeyframes = "0%, 100% { transform: translateY(0); }\n";
  let shipKeyframes = `0% { transform: translateX(${gridX + targets[0].colIdx * STEP + CELL / 2}px); }\n`;
  let scoreTotal = 0;
  const firstHitAt = interval * 0.26
    + Math.max(0.12, (SHIP_Y - 15 - (gridY + targets[0].rowIdx * STEP + CELL / 2)) / 390);
  clearSVG += `<text class="clear-initial" x="970" y="319" text-anchor="end">00/${targets.length}</text>\n`;
  animationCSS += `
    .clear-initial { animation: clear-initial ${CYCLE_SECONDS}s steps(1, end) infinite; opacity: 1; }
    @keyframes clear-initial {
      0%, ${percent(firstHitAt)} { opacity: 1; }
      ${percent(firstHitAt + 0.01)}, 100% { opacity: 0; }
    }
  `;

  targets.forEach((target, index) => {
    const x = gridX + target.colIdx * STEP + CELL / 2;
    const y = gridY + target.rowIdx * STEP;
    const slotStart = index * interval;
    const fireAt = slotStart + interval * 0.26;
    const flightSeconds = Math.max(0.12, (SHIP_Y - 15 - (y + CELL / 2)) / 390);
    const hitAt = fireAt + flightSeconds;
    const resetAt = slotStart + interval * 0.98;
    const isTwin = target.contributionLevel === "THIRD_QUARTILE" || target.contributionLevel === "FOURTH_QUARTILE";
    const targetKey = `${target.colIdx}:${target.rowIdx}`;
    const elite = selectedEliteKeys.has(targetKey);
    const startPct = percent(fireAt);
    const hitPct = percent(hitAt);
    const endPct = percent(Math.min(hitAt + 0.16, slotStart + interval * 0.9));
    const hitOffset = y - (SHIP_Y - 18);

    shipKeyframes += `
      ${percent(slotStart)} { transform: translateX(${x}px); }
      ${percent(Math.max(slotStart, fireAt - 0.04))} { transform: translateX(${x}px); }
    `;
    muzzleKeyframes += `
      ${percent(fireAt)} { opacity: 1; transform: scale(1); }
      ${percent(fireAt + 0.08)} { opacity: 0; transform: scale(.3); }
    `;
    animationCSS += `
      .bolt-${index} { animation: bolt-${index} ${CYCLE_SECONDS}s linear infinite; opacity: 0; }
      @keyframes bolt-${index} {
        0%, ${startPct} { opacity: 0; transform: translateY(0); }
        ${startPct} { opacity: 1; transform: translateY(0); }
        ${hitPct} { opacity: 1; transform: translateY(${hitOffset}px); }
        ${endPct}, 100% { opacity: 0; transform: translateY(${hitOffset}px); }
      }
      .destroy-${index} { animation: destroy-${index} ${CYCLE_SECONDS}s steps(1, end) infinite; opacity: 0; }
      @keyframes destroy-${index} {
        0%, ${percent(hitAt - 0.02)} { opacity: 0; }
        ${percent(hitAt)} { opacity: 1; }
        ${percent(hitAt + 0.035)} { opacity: 0; }
        100% { opacity: 0; }
      }
      .target-${index} { animation: target-${index} ${CYCLE_SECONDS}s steps(1, end) infinite; opacity: 1; }
      @keyframes target-${index} {
        0%, ${percent(hitAt)} { opacity: 1; }
        ${percent(hitAt + 0.05)}, ${percent(CYCLE_SECONDS - 0.1)} { opacity: 0; }
        100% { opacity: 1; }
      }
      .crater-${index} { animation: crater-${index} ${CYCLE_SECONDS}s linear infinite; opacity: 0; }
      @keyframes crater-${index} {
        0%, ${percent(hitAt)} { opacity: 0; }
        ${percent(hitAt + 0.05)}, ${percent(CYCLE_SECONDS - 0.1)} { opacity: 0.25; }
        100% { opacity: 0; }
      }
    `;
    [[-12, -12], [12, -12], [-12, 12], [12, 12]].forEach(([dx, dy], shardIndex) => {
      const shardFlight = `translate(${dx}px, ${dy}px)`;
      animationCSS += `
        .shard-${index}-${shardIndex} { animation: shard-${index}-${shardIndex} ${CYCLE_SECONDS}s ease-out infinite; opacity: 0; }
        @keyframes shard-${index}-${shardIndex} {
          0%, ${percent(hitAt)} { opacity: 0; transform: translate(0, 0); }
          ${percent(hitAt + 0.04)} { opacity: 1; transform: ${shardFlight}; }
          ${percent(hitAt + 0.32)} { opacity: 0; transform: ${shardFlight}; }
          100% { opacity: 0; transform: ${shardFlight}; }
        }
      `;
    });

    const boltPositions = isTwin ? [x - 5, x + 5] : [x];
    boltPositions.forEach((boltX, boltIndex) => {
      projectileSVG += `<rect class="bolt-${index}" x="${(boltX - 1.5).toFixed(1)}" y="${SHIP_Y - 18}" width="3" height="11" rx="1.5" fill="${PALETTE.cyan}" />\n`;
      if (isTwin) projectileSVG += `<rect class="bolt-${index}" x="${(boltX - 0.7).toFixed(1)}" y="${SHIP_Y - 18}" width="1.4" height="11" rx=".7" fill="${PALETTE.purple}" />\n`;
    });
    impactSVG += `<circle class="impact-${index}" cx="${x}" cy="${y + CELL / 2}" r="8" fill="none" stroke="${isTwin ? PALETTE.purple : PALETTE.cyan}" stroke-width="2" />\n`;
    animationCSS += `
      .impact-${index} { animation: impact-${index} ${CYCLE_SECONDS}s ease-out infinite; transform-box: fill-box; transform-origin: center; opacity: 0; }
      @keyframes impact-${index} {
        0%, ${percent(hitAt)} { opacity: 0; transform: scale(0.2); }
        ${percent(hitAt + 0.04)} { opacity: 1; transform: scale(1); }
        ${percent(hitAt + 0.35)} { opacity: 0; transform: scale(2.4); }
        100% { opacity: 0; transform: scale(2.4); }
      }
    `;
    if (isTwin) {
      recoilKeyframes += `
        ${percent(hitAt)} { transform: translateY(2px); }
        ${percent(hitAt + 0.1)} { transform: translateY(0); }
      `;
      const popupText = target.contributionLevel === "FOURTH_QUARTILE" ? "CRIT!" : "+100";
      scoreSVG += `<text class="popup-${index}" x="${x}" y="${y - 5}" text-anchor="middle">${popupText}</text>\n`;
      animationCSS += `
        .popup-${index} { animation: popup-${index} ${CYCLE_SECONDS}s ease-out infinite; opacity: 0; }
        @keyframes popup-${index} {
          0%, ${percent(hitAt)} { opacity: 0; transform: translateY(0); }
          ${percent(hitAt + 0.05)} { opacity: 1; transform: translateY(0); }
          ${percent(hitAt + 0.48)} { opacity: 0; transform: translateY(-12px); }
          100% { opacity: 0; transform: translateY(-12px); }
        }
      `;
    }

    scoreTotal += target.contributionCount;
    scoreSVG += `<text class="score-frame-${index}" x="650" y="29" text-anchor="end">${String(scoreTotal).padStart(5, "0")}</text>\n`;
    animationCSS += `
      .score-frame-${index} { animation: score-frame-${index} ${CYCLE_SECONDS}s steps(1, end) infinite; opacity: 0; }
      @keyframes score-frame-${index} {
        0%, ${percent(index === 0 ? 0 : (index - 1) * interval + interval * 0.26)} { opacity: 0; }
        ${percent(index * interval + interval * 0.26)}, ${percent(Math.min((index + 1) * interval + interval * 0.26, CYCLE_SECONDS - 0.01))} { opacity: 1; }
        ${percent(Math.min((index + 1) * interval + interval * 0.26 + 0.01, CYCLE_SECONDS))}, 100% { opacity: 0; }
      }
    `;
    const nextTarget = targets[index + 1];
    const nextHitAt = nextTarget
      ? (index + 1) * interval + interval * 0.26
        + Math.max(0.12, (SHIP_Y - 15 - (gridY + nextTarget.rowIdx * STEP + CELL / 2)) / 390)
      : CYCLE_SECONDS - 0.01;
    clearSVG += `<text class="clear-frame-${index}" x="970" y="319" text-anchor="end">${String(index + 1).padStart(2, "0")}/${targets.length}</text>\n`;
    animationCSS += `
      .clear-frame-${index} { animation: clear-frame-${index} ${CYCLE_SECONDS}s steps(1, end) infinite; opacity: 0; }
      @keyframes clear-frame-${index} {
        0%, ${percent(hitAt)} { opacity: 0; }
        ${percent(hitAt + 0.01)}, ${percent(nextHitAt)} { opacity: 1; }
        ${percent(Math.min(nextHitAt + 0.01, CYCLE_SECONDS))}, 100% { opacity: 0; }
      }
    `;
    const weaponText = isTwin ? "TWIN PLASMA" : "LASER";
    weaponSVG += `<text class="weapon-frame-${index}" x="103" y="319">${weaponText}</text>\n`;
    animationCSS += `
      .weapon-frame-${index} { animation: weapon-frame-${index} ${CYCLE_SECONDS}s steps(1, end) infinite; opacity: 0; }
      @keyframes weapon-frame-${index} {
        0%, ${percent(index * interval)} { opacity: 0; }
        ${percent(index * interval + 0.01)}, ${percent(Math.min((index + 1) * interval, CYCLE_SECONDS - 0.01))} { opacity: 1; }
        ${percent(Math.min((index + 1) * interval + 0.01, CYCLE_SECONDS))}, 100% { opacity: 0; }
      }
    `;
    if (elite) {
      const enemyFlight = Math.max(0.15, (SHIP_Y - (y + CELL / 2)) / 260);
      const enemyFire = slotStart + Math.max(0.06, interval * 0.9 - enemyFlight);
      const enemyHit = enemyFire + enemyFlight;
      const enemyX = gridX + target.colIdx * STEP + CELL / 2;
      enemySVG += `<rect class="enemy-${index}" x="${enemyX - 1.5}" y="${y + CELL}" width="3" height="8" rx="1.5" fill="${PALETTE.red}" />\n`;
      animationCSS += `
        .enemy-${index} { animation: enemy-${index} ${CYCLE_SECONDS}s linear infinite; opacity: 0; }
        @keyframes enemy-${index} {
          0%, ${percent(enemyFire)} { opacity: 0; transform: translateY(0); }
          ${percent(enemyFire + 0.01)} { opacity: 1; transform: translateY(0); }
          ${percent(enemyHit)} { opacity: 1; transform: translateY(${SHIP_Y - y - 25}px); }
          ${percent(enemyHit + 0.04)}, 100% { opacity: 0; transform: translateY(${SHIP_Y - y - 25}px); }
        }
      `;
      shieldSVG += `<path class="shield-${index}" d="M ${enemyX - 16} ${SHIP_Y - 15} l 8 -17 h 16 l 8 17 l -8 17 h -16 z" fill="#38bdf8" fill-opacity="0.14" stroke="#38bdf8" stroke-opacity="0.6" stroke-width="1.5" />\n`;
      animationCSS += `
        .shield-${index} { animation: shield-${index} ${CYCLE_SECONDS}s ease-out infinite; opacity: 0; }
        @keyframes shield-${index} {
          0%, ${percent(enemyHit - 0.08)} { opacity: 0; }
          ${percent(enemyHit)} { opacity: 0.75; }
          ${percent(enemyHit + 0.24)} { opacity: 0; }
          100% { opacity: 0; }
        }
      `;
    }
    shipKeyframes += `${percent(resetAt)} { transform: translateX(${gridX + targets[(index + 1) % targets.length].colIdx * STEP + CELL / 2}px); }\n`;
  });

  const shipStartX = gridX + targets[0].colIdx * STEP + CELL / 2;
  shipKeyframes += `100% { transform: translateX(${shipStartX}px); }`;
  let gridSVG = "";
  for (let index = 0; index <= 53; index++) {
    const x = gridX + index * STEP - 2;
    gridSVG += `<line x1="${x}" y1="78" x2="${x}" y2="207" />\n`;
  }
  for (let index = 0; index <= 7; index++) {
    const y = gridY + index * STEP - 2;
    gridSVG += `<line x1="${gridX - 3}" y1="${y}" x2="${gridX + 53 * STEP - 3}" y2="${y}" />\n`;
  }
  const starLayers = [
    { className: "stars-slow", count: 28, radius: 0.8, opacity: 0.28 },
    { className: "stars-mid", count: 18, radius: 1.1, opacity: 0.48 },
    { className: "stars-fast", count: 12, radius: 1.4, opacity: 0.7 },
  ].map((layer, layerIndex) => {
    let circles = "";
    for (let index = 0; index < layer.count; index++) {
      const x = (index * 83 + layerIndex * 47 + 23) % SVG_WIDTH;
      const y = 52 + ((index * 31 + layerIndex * 19) % 205);
      circles += `<circle cx="${x}" cy="${y}" r="${layer.radius}" fill="${layerIndex === 2 ? PALETTE.cyan : "#8b949e"}" />`;
      if (layerIndex === 2 && index % 3 === 0) circles += `<path d="M ${x} ${y} l -5 9" stroke="${PALETTE.cyan}" stroke-opacity=".5" />`;
    }
    return `<g class="${layer.className}" opacity="${layer.opacity}"><g>${circles}</g><g transform="translate(0 -248)">${circles}</g></g>`;
  }).join("\n");
  const scanlines = Array.from({ length: 34 }, (_, index) =>
    `<line x1="0" y1="${50 + index * 8}" x2="${SVG_WIDTH}" y2="${50 + index * 8}" />`).join("\n");
  const scoreFrames = scoreSVG.match(/<text class="score-frame-[^>]+>[^<]+<\/text>/g)?.join("\n") || "";
  const scoreOverlay = `<text class="score-label" x="555" y="29">SCORE</text>\n${scoreFrames}`;
  const energySegments = Array.from({ length: 10 }, (_, index) =>
    `<rect x="${716 + index * 12}" y="309" width="8" height="8" rx="1" fill="${index < 7 ? PALETTE.cyan : "#30363d"}" />`).join("");
  const yearContributions = calendar.yearlyTotalContributions ?? calendar.totalContributions ?? 0;
  const busiestWeek = metrics.busiestWeek;
  const streak = metrics.currentStreak;
  const longestStreak = metrics.longestStreak;
  const totalCommits = calendar.totalCommitContributions || 0;
  const startX = shipStartX;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_WIDTH}" height="${SVG_HEIGHT}" viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}">
  <defs>
    <clipPath id="space"><rect x="1" y="1" width="${SVG_WIDTH - 2}" height="${SVG_HEIGHT - 2}" rx="14" /></clipPath>
  </defs>
  <style>
    text { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .frame { fill: #0d1117; stroke: #30363d; stroke-width: 1; }
    .cyan { fill: #38bdf8; }
    .muted { fill: #8b949e; }
    .green { fill: #39d353; }
    .hud { font-size: 11px; font-weight: 700; letter-spacing: 1px; }
    .small { font-size: 9px; font-weight: 600; letter-spacing: .7px; }
    .grid line { stroke: #38bdf8; stroke-opacity: .055; stroke-width: 1; }
    .scanlines line { stroke: #ffffff; stroke-opacity: .025; }
    .stars-slow { animation: starDrift 30s linear infinite; }
    .stars-mid { animation: starDrift 16s linear infinite; }
    .stars-fast { animation: starDrift 8s linear infinite; }
    @keyframes starDrift { from { transform: translateY(0); } to { transform: translateY(248px); } }
    .ship { animation: shipMove ${CYCLE_SECONDS}s linear infinite; }
    @keyframes shipMove { ${shipKeyframes} }
    .ship-core { animation: recoil ${CYCLE_SECONDS}s ease-out infinite; }
    @keyframes recoil { ${recoilKeyframes} }
    .flame { animation: flame .32s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: top; }
    .flame-alt { animation: flame .24s ease-in-out .1s infinite alternate; transform-box: fill-box; transform-origin: top; }
    @keyframes flame { from { transform: scaleY(.55); opacity: .65; } to { transform: scaleY(1.15); opacity: 1; } }
    .score-label { fill: #8b949e; font-size: 9px; letter-spacing: 1px; }
    [class^="score-frame-"] { fill: #39d353; font-size: 14px; font-weight: 700; }
    [class^="clear-"] { fill: #39d353; font-size: 9px; font-weight: 700; letter-spacing: .5px; }
    [class^="popup-"] { fill: #ffffff; font-size: 8px; font-weight: 800; filter: drop-shadow(0 0 3px #a855f7); }
    .muzzle { animation: muzzle ${CYCLE_SECONDS}s steps(1, end) infinite; transform-box: fill-box; transform-origin: center; }
    @keyframes muzzle { ${muzzleKeyframes} }
    ${animationCSS}
  </style>
  <rect class="frame" x=".5" y=".5" width="${SVG_WIDTH - 1}" height="${SVG_HEIGHT - 1}" rx="14" />
  <g clip-path="url(#space)">
    <rect x="1" y="1" width="${SVG_WIDTH - 2}" height="${SVG_HEIGHT - 2}" fill="#0d1117" />
    ${starLayers}
    <g class="grid">${gridSVG}</g>
    <g class="scanlines">${scanlines}</g>
    <text class="cyan hud" x="28" y="29">${escapeXML(USERNAME.toUpperCase())} // SECTOR-${YEAR}</text>
    <text class="muted small" x="390" y="29">YEAR: <tspan class="green">${yearContributions} CONTRIBUTIONS</tspan></text>
    ${scoreOverlay}
    <text class="muted small" x="786" y="29">STREAK <tspan class="cyan">${streak}/${longestStreak}</tspan></text>
    <text class="muted small" x="955" y="29" text-anchor="end">TARGETS <tspan class="green">${busiestWeek}</tspan></text>
    <line x1="28" y1="42" x2="972" y2="42" stroke="#30363d" />
    ${cellSVG}
    ${impactSVG}
    ${projectileSVG}
    ${enemySVG}
    ${shieldSVG}
    ${scoreSVG.replace(/<text class="score-frame-[^>]+>[^<]+<\/text>/g, "")}
    <g class="ship">
      <g class="ship-core">
        <path class="flame" d="M -8 271 L -4 271 L -6 291 Z" fill="#f97316" />
        <path class="flame-alt" d="M 4 271 L 8 271 L 6 291 Z" fill="#f43f5e" />
        <path d="M -20 267 L -9 254 L -5 264 L 5 264 L 9 254 L 20 267 L 11 275 L -11 275 Z" fill="#596579" stroke="#cbd5e1" stroke-width="1" />
        <path d="M -15 267 L -8 260 L -4 266 L 4 266 L 8 260 L 15 267 L 8 271 L -8 271 Z" fill="#38bdf8" />
        <path d="M -4 264 L -3 252 L 0 247 L 3 252 L 4 264 Z" fill="#bae6fd" stroke="#38bdf8" stroke-width="1" />
        <path d="M -2 254 L 0 250 L 2 254 L 1 260 L -1 260 Z" fill="#075985" />
        <rect x="-21" y="265" width="3" height="7" rx="1" fill="#38bdf8" />
        <rect x="18" y="265" width="3" height="7" rx="1" fill="#38bdf8" />
        <circle class="muzzle" cx="0" cy="247" r="4" fill="#ffffff" />
      </g>
    </g>
    <line x1="28" y1="299" x2="972" y2="299" stroke="#30363d" />
    <text class="muted small" x="30" y="319">WEAPON</text>
    <g class="cyan small">${weaponSVG}</g>
    <text class="muted small" x="260" y="319">COMMIT STREAK <tspan class="green">${streak}D</tspan></text>
    <text class="muted small" x="527" y="319">ENERGY</text>
    ${energySegments}
    <text class="muted small" x="842" y="319">DESTROYED</text>
    <g>${clearSVG}</g>
    <text class="muted" x="30" y="337" font-size="7">YEARLY COMMITS ${totalCommits} // LONGEST STREAK ${longestStreak}D</text>
  </g>
</svg>`.replace(/[ \t]+$/gm, "");
}

const calendar = await fetchCalendar();
const svg = generateSVG(calendar);
const outputDirectory = path.resolve("assets");
fs.mkdirSync(outputDirectory, { recursive: true });
fs.writeFileSync(path.join(outputDirectory, "contribution-blaster.svg"), svg, "utf8");
console.log(`Generated assets/contribution-blaster.svg (${Buffer.byteLength(svg)} bytes).`);
