// IPL Trade Window Engine (v2 — Smart AI Trade Brain!)
// Supports BOTH Player-for-Player Swap AND All-Cash Trades between any 2 active teams.
// In Solo vs AI mode, AI teams actually THINK before accepting a trade — checking player ratings,
// career stats, role balance, overseas cap, and purse fairness (and can even counter-offer cash!).

let tradeState = {
  mode: 'SWAP', // 'SWAP' | 'CASH'
  teamA: null,
  teamB: null,
  playerA: null,
  playerB: null,
  cashPriceL: 0,
};

function openTradeWindow() {
  if (state.activeTeams.length < 2) {
    showToast('Need at least 2 active teams to trade');
    return;
  }
  if (!tradeState.teamA || !state.activeTeams.includes(tradeState.teamA)) {
    tradeState.teamA = state.auctionMode === 'AI' ? state.humanTeam : state.activeTeams[0];
  }
  if (!tradeState.teamB || !state.activeTeams.includes(tradeState.teamB) || tradeState.teamB === tradeState.teamA) {
    tradeState.teamB = state.activeTeams.find(c => c !== tradeState.teamA) || state.activeTeams[1];
  }
  syncDefaultTradePlayers();
  document.getElementById('tradeModal').classList.add('open');
  renderTradeWindow();
}

function closeTradeWindow() {
  document.getElementById('tradeModal').classList.remove('open');
}

function syncDefaultTradePlayers() {
  const sA = state.teams[tradeState.teamA]?.squad || [];
  const sB = state.teams[tradeState.teamB]?.squad || [];
  if (!sA.some(x => x.playerId === tradeState.playerA)) tradeState.playerA = sA[0]?.playerId || null;
  if (!sB.some(x => x.playerId === tradeState.playerB)) tradeState.playerB = sB[0]?.playerId || null;
  const pickedA = sA.find(x => x.playerId === tradeState.playerA);
  if (pickedA) tradeState.cashPriceL = pickedA.priceL;
}

// Smart AI fair-value price in Lakhs for a player based on stats + rating + purse scale
function aiFairValueL(player, boughtPriceL) {
  const rating = typeof computePlayerRating === 'function' ? computePlayerRating(player) : 55;
  const purseScale = Math.max(0.22, state.purseCr / 100);
  const statVal = Math.max(player.basePriceL, Math.pow(rating / 32, 2.45) * 95 * purseScale);
  return Math.round(((statVal * 0.65) + ((boughtPriceL || player.basePriceL) * 0.35)) / 5) * 5;
}

// Evaluate whether an AI team will ACCEPT, COUNTER, or REJECT this trade!
function evaluateAiTrade(check) {
  if (state.auctionMode !== 'AI') return { accepted: true, tag: 'Friends Mode', msg: 'Both players agree!' };

  const { mode, teamA, teamB } = tradeState;
  const isHumanA = typeof isHumanTeamCode === 'function' ? isHumanTeamCode(teamA) : (teamA === state.humanTeam);
  const isHumanB = typeof isHumanTeamCode === 'function' ? isHumanTeamCode(teamB) : (teamB === state.humanTeam);
  if (isHumanA && isHumanB) return { accepted: true, tag: 'Player vs Player', msg: 'Both human managers agree!' };
  if (!isHumanA && !isHumanB) return { accepted: true, tag: 'AI vs AI', msg: 'AI evaluates mutually' };

  const aiCode = isHumanA ? teamB : teamA;
  const aiCounts = typeof getTeamRoleCounts === 'function' ? getTeamRoleCounts(aiCode) : { BAT: 2, BOWL: 2, AR: 2, WK: 1 };

  if (mode === 'CASH') {
    const aiIsSelling = teamA === aiCode;
    const p = check.pA;
    const rating = typeof computePlayerRating === 'function' ? computePlayerRating(p) : 55;
    const fairL = aiFairValueL(p, check.itemA.priceL);
    const curCnt = aiCounts[p.role] || 0;

    if (aiIsSelling) {
      const loyaltyBonus = rating >= 80 ? 1.28 : 1.0;
      const minAccept = Math.round((fairL * loyaltyBonus) / 5) * 5;
      if (check.fee >= minAccept) {
        return { accepted: true, tag: '✅ AI Accepts', msg: `${aiCode} agrees — fair cash offer (${formatLakhs(check.fee)})!` };
      }
      return {
        accepted: false,
        suggestedCashL: minAccept,
        tag: '❌ AI Rejects',
        msg: `${aiCode} values ${p.name} (RTG ${rating}) at least ${formatLakhs(minAccept)}. Offer more cash!`,
      };
    } else {
      // AI is BUYING player A with cash
      const maxPay = Math.round((fairL * (curCnt === 0 ? 1.2 : curCnt >= 4 ? 0.65 : 0.98)) / 5) * 5;
      if (p.role === 'WK' && curCnt >= 2 && rating < 75) {
        return { accepted: false, tag: '❌ AI Rejects', msg: `${aiCode} already has ${curCnt} wicket-keepers — doesn't need ${p.name}.` };
      }
      if (check.fee <= maxPay) {
        return { accepted: true, tag: '✅ AI Accepts', msg: `${aiCode} happy to buy ${p.name} (RTG ${rating}) for ${formatLakhs(check.fee)}!` };
      }
      return {
        accepted: false,
        suggestedCashL: Math.max(20, maxPay),
        tag: '❌ Too Expensive',
        msg: `${aiCode} won't overpay! Max offer for ${p.name}: ${formatLakhs(maxPay)}.`,
      };
    }
  }

  // SWAP mode evaluation
  const aiGets = aiCode === teamA ? check.pB : check.pA;
  const aiGives = aiCode === teamA ? check.pA : check.pB;
  const aiGetsItem = aiCode === teamA ? check.itemB : check.itemA;
  const aiGivesItem = aiCode === teamA ? check.itemA : check.itemB;

  const rGet = typeof computePlayerRating === 'function' ? computePlayerRating(aiGets) : 55;
  const rGive = typeof computePlayerRating === 'function' ? computePlayerRating(aiGives) : 55;
  const vGet = aiFairValueL(aiGets, aiGetsItem.priceL);
  const vGive = aiFairValueL(aiGives, aiGivesItem.priceL);

  const getsRoleNeed = (aiCounts[aiGets.role] || 0) <= 1 ? 1.2 : ((aiCounts[aiGets.role] || 0) >= 5 ? 0.72 : 1.0);
  const netPurseGainForAi = aiCode === teamA ? check.diff : -check.diff;
  const effectiveGet = vGet * getsRoleNeed + netPurseGainForAi * 0.85;
  const threshold = vGive * (rGive >= 82 ? 1.08 : 0.9);

  if (effectiveGet >= threshold) {
    const why = getsRoleNeed > 1 ? `fills ${aiCode}'s ${aiGets.role} gap` : `fair RTG ${rGet} vs ${rGive} swap`;
    return { accepted: true, tag: '✅ AI Accepts', msg: `${aiCode} approves — ${why}!` };
  }
  const gap = Math.max(20, Math.round((threshold - effectiveGet) / 5) * 5);
  return {
    accepted: false,
    tag: '❌ AI Rejects',
    msg: `${aiCode} declines! ${aiGives.name} (RTG ${rGive}) is stronger than ${aiGets.name} (RTG ${rGet}) by ~${formatLakhs(gap)}.`,
  };
}

function validateTrade() {
  const { mode, teamA, teamB, playerA, playerB, cashPriceL } = tradeState;
  if (!teamA || !teamB || teamA === teamB) return { ok: false, reason: 'Pick 2 different teams' };
  const sA = state.teams[teamA].squad;
  const sB = state.teams[teamB].squad;
  const itemA = sA.find(x => x.playerId === playerA);
  if (!itemA) return { ok: false, reason: `${teamA} has no player selected` };
  const pA = getPlayerById(itemA.playerId);

  if (mode === 'CASH') {
    const fee = Math.max(20, Math.round(Number(cashPriceL) || 0));
    if (state.teams[teamB].purseL < fee) return { ok: false, reason: `${teamB} needs ${formatLakhs(fee)} purse` };
    if (pA.isOverseas && getOverseasCount(teamB) >= MAX_OVERSEAS) return { ok: false, reason: `${teamB} overseas cap (8/8) full` };
    if (sB.length >= MAX_SQUAD) return { ok: false, reason: `${teamB} squad full (25/25)` };
    const base = { ok: true, fee, pA, itemA, purseAAfter: state.teams[teamA].purseL + fee, purseBAfter: state.teams[teamB].purseL - fee };
    base.aiVerdict = evaluateAiTrade(base);
    return base;
  }

  const itemB = sB.find(x => x.playerId === playerB);
  if (!itemB) return { ok: false, reason: `${teamB} has no player selected` };
  const pB = getPlayerById(itemB.playerId);

  const diff = itemA.priceL - itemB.priceL;
  const purseAAfter = state.teams[teamA].purseL + diff;
  const purseBAfter = state.teams[teamB].purseL - diff;
  if (purseAAfter < 0) return { ok: false, reason: `${teamA} lacks ${formatLakhs(-purseAAfter)} purse` };
  if (purseBAfter < 0) return { ok: false, reason: `${teamB} lacks ${formatLakhs(-purseBAfter)} purse` };

  const osA = getOverseasCount(teamA) - (pA.isOverseas ? 1 : 0) + (pB.isOverseas ? 1 : 0);
  const osB = getOverseasCount(teamB) - (pB.isOverseas ? 1 : 0) + (pA.isOverseas ? 1 : 0);
  if (osA > MAX_OVERSEAS) return { ok: false, reason: `${teamA} would exceed 8 OS` };
  if (osB > MAX_OVERSEAS) return { ok: false, reason: `${teamB} would exceed 8 OS` };

  const base = { ok: true, diff, pA, pB, itemA, itemB, purseAAfter, purseBAfter };
  base.aiVerdict = evaluateAiTrade(base);
  return base;
}

function executeTrade() {
  const check = validateTrade();
  if (!check.ok) { showToast(check.reason); return; }
  if (check.aiVerdict && !check.aiVerdict.accepted) {
    playSound('unsold');
    showToast(check.aiVerdict.msg);
    return;
  }

  const { mode, teamA, teamB } = tradeState;
  if (!Array.isArray(state.tradeLog)) state.tradeLog = [];

  if (mode === 'CASH') {
    state.teams[teamA].squad = state.teams[teamA].squad.filter(x => x.playerId !== check.pA.id);
    state.teams[teamB].squad.push({ playerId: check.pA.id, priceL: check.fee });
    state.teams[teamA].purseL = check.purseAAfter;
    state.teams[teamB].purseL = check.purseBAfter;
    state.results[check.pA.id] = { status: 'SOLD', team: teamB, priceL: check.fee };
    state.tradeLog.unshift({ ts: Date.now(), type: 'CASH', teamA, teamB, text: `${check.pA.name}: ${teamA} → ${teamB} for ${formatLakhs(check.fee)}` });
    showToast(`✅ Traded! ${check.pA.name} → ${teamB} (${formatLakhs(check.fee)})`);
  } else {
    state.teams[teamA].squad = state.teams[teamA].squad.filter(x => x.playerId !== check.pA.id);
    state.teams[teamB].squad = state.teams[teamB].squad.filter(x => x.playerId !== check.pB.id);
    state.teams[teamA].squad.push({ playerId: check.pB.id, priceL: check.itemB.priceL });
    state.teams[teamB].squad.push({ playerId: check.pA.id, priceL: check.itemA.priceL });
    state.teams[teamA].purseL = check.purseAAfter;
    state.teams[teamB].purseL = check.purseBAfter;
    state.results[check.pA.id] = { status: 'SOLD', team: teamB, priceL: check.itemA.priceL };
    state.results[check.pB.id] = { status: 'SOLD', team: teamA, priceL: check.itemB.priceL };
    const diffText = check.diff === 0 ? 'even swap' : (check.diff > 0 ? `${teamB} pays ${formatLakhs(check.diff)}` : `${teamA} pays ${formatLakhs(-check.diff)}`);
    state.tradeLog.unshift({ ts: Date.now(), type: 'SWAP', teamA, teamB, text: `${check.pA.name} (${teamA}) ↔ ${check.pB.name} (${teamB}) • ${diffText}` });
    showToast(`🔄 Swap Complete! ${check.pA.name} ↔ ${check.pB.name}`);
  }

  playSound('stamp');
  saveState();
  syncDefaultTradePlayers();
  renderTradeWindow();
  renderSquads();
  if (document.getElementById('arenaSquadDrawer')?.classList.contains('open')) renderSquadDrawer();
}

function renderTradeWindow() {
  const body = document.getElementById('tradeModalBody');
  if (!body) return;
  const { mode, teamA, teamB } = tradeState;
  const tA = teamMap[teamA];
  const tB = teamMap[teamB];
  const sA = state.teams[teamA].squad;
  const sB = state.teams[teamB].squad;
  const check = validateTrade();
  const pAObj = sA.find(x => x.playerId === tradeState.playerA) ? getPlayerById(tradeState.playerA) : null;
  const pBObj = sB.find(x => x.playerId === tradeState.playerB) ? getPlayerById(tradeState.playerB) : null;
  const rA = pAObj && typeof computePlayerRating === 'function' ? computePlayerRating(pAObj) : null;
  const rB = pBObj && typeof computePlayerRating === 'function' ? computePlayerRating(pBObj) : null;

  const optsA = sA.map(it => {
    const p = getPlayerById(it.playerId);
    const rt = p && typeof computePlayerRating === 'function' ? ` RTG ${computePlayerRating(p)}` : '';
    return p ? `<option value="${p.id}" ${p.id === tradeState.playerA ? 'selected' : ''}>${p.name} (${p.role}${rt} • ${formatLakhs(it.priceL)})</option>` : '';
  }).join('') || '<option value="">No players in squad</option>';

  const optsB = sB.map(it => {
    const p = getPlayerById(it.playerId);
    const rt = p && typeof computePlayerRating === 'function' ? ` RTG ${computePlayerRating(p)}` : '';
    return p ? `<option value="${p.id}" ${p.id === tradeState.playerB ? 'selected' : ''}>${p.name} (${p.role}${rt} • ${formatLakhs(it.priceL)})</option>` : '';
  }).join('') || '<option value="">No players in squad</option>';

  const teamOptsA = state.activeTeams.map(c => `<option value="${c}" ${c === teamA ? 'selected' : ''}>${c} (${formatLakhs(state.teams[c].purseL)})</option>`).join('');
  const teamOptsB = state.activeTeams.map(c => `<option value="${c}" ${c === teamB ? 'selected' : ''}>${c} (${formatLakhs(state.teams[c].purseL)})</option>`).join('');
  const tradeLog = Array.isArray(state.tradeLog) ? state.tradeLog.slice(0, 8) : [];

  const verdictHtml = (check.ok && check.aiVerdict && state.auctionMode === 'AI') ? `
    <div style="padding:8px 10px;border-radius:11px;border:1px solid ${check.aiVerdict.accepted ? 'var(--emerald)' : 'var(--rose)'};background:${check.aiVerdict.accepted ? 'rgba(16,185,129,0.14)' : 'rgba(244,63,94,0.14)'};font-size:11px;text-align:center;">
      <strong style="color:${check.aiVerdict.accepted ? '#6ee7b7' : '#fda4af'};">🤖 ${check.aiVerdict.tag}:</strong> ${check.aiVerdict.msg}
      ${(!check.aiVerdict.accepted && check.aiVerdict.suggestedCashL) ? `<div style="margin-top:5px;"><button class="pill-btn active" onclick="tradeState.cashPriceL=${check.aiVerdict.suggestedCashL};renderTradeWindow();">Use AI Price (${formatLakhs(check.aiVerdict.suggestedCashL)})</button></div>` : ''}
    </div>` : '';

  const canConfirm = check.ok && (!check.aiVerdict || check.aiVerdict.accepted);

  body.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <div>
        <h3 style="font-size:16px;font-weight:900;">🔄 IPL Trade Window</h3>
        <div class="helper-note">${state.auctionMode === 'AI' ? '🤖 Smart AI evaluates rating, role need &amp; cash fairness!' : 'Player swap ya all-cash deal — purse &amp; OS limit auto-check'}</div>
      </div>
      <button class="icon-btn" onclick="closeTradeWindow()">✕</button>
    </div>

    <div class="chip-row">
      <button class="pill-btn ${mode === 'SWAP' ? 'active' : ''}" onclick="tradeState.mode='SWAP';renderTradeWindow();">↔ Player Swap</button>
      <button class="pill-btn ${mode === 'CASH' ? 'active' : ''}" onclick="tradeState.mode='CASH';renderTradeWindow();">💰 All-Cash Trade</button>
    </div>

    <div class="trade-card" style="background:linear-gradient(125deg,${tA.primary}55,rgba(9,14,26,0.92) 50%,${tB.primary}55);">
      <div class="trade-col">
        <div class="trade-team-head">
          <div class="team-logo-circle" style="width:26px;height:26px;background:linear-gradient(145deg,${tA.primary},${tA.dark});">${getTeamLogoSvg(teamA, 16)}</div>
          <select id="trTeamA" class="trade-select">${teamOptsA}</select>
        </div>
        ${pAObj ? `<div class="trade-avatar-wrap">${getPlayerAvatarHtml(pAObj, teamA, 48)}</div>` : ''}
        ${rA != null ? `<div style="text-align:center;font-size:9.5px;font-weight:900;color:var(--gold);">RTG ${rA} • ${pAObj.role}</div>` : ''}
        <select id="trPlayerA" class="trade-select">${optsA}</select>
        <div class="helper-note">Purse: <strong>${formatLakhs(state.teams[teamA].purseL)}</strong>${check.ok ? ` → <strong style="color:var(--gold);">${formatLakhs(check.purseAAfter)}</strong>` : ''}</div>
      </div>

      <div class="trade-arrow">${mode === 'SWAP' ? '⇄' : '→'}</div>

      <div class="trade-col">
        <div class="trade-team-head">
          <div class="team-logo-circle" style="width:26px;height:26px;background:linear-gradient(145deg,${tB.primary},${tB.dark});">${getTeamLogoSvg(teamB, 16)}</div>
          <select id="trTeamB" class="trade-select">${teamOptsB}</select>
        </div>
        ${mode === 'SWAP'
          ? `${pBObj ? `<div class="trade-avatar-wrap">${getPlayerAvatarHtml(pBObj, teamB, 48)}</div>` : ''}${rB != null ? `<div style="text-align:center;font-size:9.5px;font-weight:900;color:var(--gold);">RTG ${rB} • ${pBObj.role}</div>` : ''}<select id="trPlayerB" class="trade-select">${optsB}</select>`
          : `<div class="field-group" style="margin-top:6px;">
              <label>Cash Fee (Lakhs)</label>
              <input id="trCashInput" type="number" min="20" step="20" value="${tradeState.cashPriceL}" />
              <div class="helper-note" style="color:var(--gold);font-weight:800;">= ${formatLakhs(tradeState.cashPriceL)}</div>
            </div>`}
        <div class="helper-note">Purse: <strong>${formatLakhs(state.teams[teamB].purseL)}</strong>${check.ok ? ` → <strong style="color:var(--gold);">${formatLakhs(check.purseBAfter)}</strong>` : ''}</div>
      </div>
    </div>

    ${verdictHtml}
    ${check.ok && mode === 'SWAP' && state.auctionMode !== 'AI' ? `<div class="helper-note" style="text-align:center;color:var(--gold);font-weight:800;">${check.diff === 0 ? 'Even-value swap (₹0 difference)' : (check.diff > 0 ? `${teamB} pays ${formatLakhs(check.diff)} to ${teamA}` : `${teamA} pays ${formatLakhs(-check.diff)} to ${teamB}`)}</div>` : ''}
    ${!check.ok ? `<div class="helper-note" style="text-align:center;color:#fda4af;font-weight:800;">⚠️ ${check.reason}</div>` : ''}

    <button class="primary-cta" style="padding:12px;" ${!canConfirm ? 'disabled' : ''} onclick="executeTrade()">
      ${!canConfirm && check.aiVerdict ? '🤖 Blocked by AI (Adjust Offer)' : (mode === 'SWAP' ? '🔄 Confirm Swap Trade' : `💰 Confirm Cash Trade (${formatLakhs(tradeState.cashPriceL)})`)}
    </button>

    ${tradeLog.length ? `
      <div class="card" style="padding:10px;">
        <div class="section-label" style="margin-bottom:6px;"><span>Recent Trades</span><span>${tradeLog.length}</span></div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          ${tradeLog.map(tr => `<div class="helper-note" style="color:#e2e8f0;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.06);">${tr.type === 'SWAP' ? '⇄' : '💰'} ${tr.text}</div>`).join('')}
        </div>
      </div>` : ''}
  `;

  document.getElementById('trTeamA').onchange = e => {
    tradeState.teamA = e.target.value;
    if (tradeState.teamA === tradeState.teamB) tradeState.teamB = state.activeTeams.find(c => c !== tradeState.teamA) || tradeState.teamB;
    syncDefaultTradePlayers(); renderTradeWindow();
  };
  document.getElementById('trTeamB').onchange = e => {
    tradeState.teamB = e.target.value;
    if (tradeState.teamA === tradeState.teamB) tradeState.teamA = state.activeTeams.find(c => c !== tradeState.teamB) || tradeState.teamA;
    syncDefaultTradePlayers(); renderTradeWindow();
  };
  document.getElementById('trPlayerA').onchange = e => {
    tradeState.playerA = e.target.value;
    const picked = state.teams[tradeState.teamA].squad.find(x => x.playerId === tradeState.playerA);
    if (picked) tradeState.cashPriceL = picked.priceL;
    renderTradeWindow();
  };
  const pbEl = document.getElementById('trPlayerB');
  if (pbEl) pbEl.onchange = e => { tradeState.playerB = e.target.value; renderTradeWindow(); };
  const cashEl = document.getElementById('trCashInput');
  if (cashEl) cashEl.onchange = e => { tradeState.cashPriceL = Math.max(20, Number(e.target.value) || 20); renderTradeWindow(); };
}
