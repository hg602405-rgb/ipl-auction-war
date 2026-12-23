// Versus IPL — Online Multiplayer Room Engine (PeerJS / WebRTC P2P)
// Zero backend required! Works on GitHub Pages, Cloudflare Pages, Netlify, and Localhost.
// Host is the single source of truth for bids, 10s timer, AI opponents, Skip, Wait, RTM, and Squads.

const MP_PREFIX = 'vipl26-';
const MP_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let mp = {
  role: 'LOCAL',        // 'LOCAL' | 'HOST' | 'GUEST'
  roomCode: '',
  myName: '',
  myTeam: '',           // Assigned team code for this device
  peer: null,
  conns: {},            // HOST: { peerId: DataConnection }
  hostConn: null,       // GUEST: DataConnection to Host
  players: [],          // [{ peerId, name, team, isHost }]
  status: 'DISCONNECTED', // 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'ERROR'
  statusMsg: '',
  lastBroadcastAt: 0,
};

function genRoomCode() {
  let out = '';
  for (let i = 0; i < 6; i++) out += MP_CHARS[Math.floor(Math.random() * MP_CHARS.length)];
  return out;
}

function isOnlineHost() { return mp.role === 'HOST' && mp.status === 'CONNECTED'; }
function isOnlineGuest() { return mp.role === 'GUEST' && mp.status === 'CONNECTED'; }
function isOnlineActive() { return isOnlineHost() || isOnlineGuest(); }

function isMySeat(code) {
  if (!isOnlineActive()) return true;
  if (isOnlineHost()) {
    // Host controls its own chosen team, plus any unclaimed human slot if nobody took it
    if (code === mp.myTeam) return true;
    const claimedByGuest = mp.players.some(p => !p.isHost && p.team === code);
    return !claimedByGuest && isHumanTeamCode(code);
  }
  // Guest controls ONLY their picked team!
  return code === mp.myTeam;
}

function updateMpBadge() {
  const btn = document.getElementById('mpStatusBtn');
  if (!btn) return;
  if (mp.role === 'LOCAL') {
    btn.textContent = '🌐 Play';
    btn.classList.remove('active');
    btn.title = 'Create or Join Online Room';
  } else if (mp.status === 'CONNECTING') {
    btn.textContent = '⏳ ...';
    btn.classList.remove('active');
  } else if (mp.status === 'CONNECTED') {
    btn.textContent = `🟢 ${mp.roomCode}`;
    btn.classList.add('active');
    btn.title = `Online Room ${mp.roomCode} (${mp.role})`;
  } else {
    btn.textContent = '🌐 Err';
    btn.classList.remove('active');
  }
}

function leaveOnlineRoom(silent = false) {
  try {
    if (mp.hostConn) mp.hostConn.close();
    Object.values(mp.conns).forEach(c => { try { c.close(); } catch (_) {} });
    if (mp.peer) mp.peer.destroy();
  } catch (_) {}
  mp = {
    role: 'LOCAL', roomCode: '', myName: '', myTeam: '',
    peer: null, conns: {}, hostConn: null, players: [],
    status: 'DISCONNECTED', statusMsg: '', lastBroadcastAt: 0,
  };
  updateMpBadge();
  if (!silent) {
    showToast('Left online room');
    renderMpModal();
  }
}

function buildSyncSnapshot() {
  return {
    purseCr: state.purseCr,
    activeTeams: state.activeTeams,
    auctionMode: state.auctionMode,
    humanTeams: state.humanTeams,
    aiDifficulty: state.aiDifficulty,
    seasonFilter: state.seasonFilter,
    capFilter: state.capFilter,
    roleFilter: state.roleFilter,
    orderMode: state.orderMode,
    slabMode: state.slabMode,
    teams: state.teams,
    results: state.results,
    queue: state.queue,
    queueIdx: state.queueIdx,
    skippedIds: state.skippedIds,
    unsoldIds: state.unsoldIds,
    acceleratedRound: state.acceleratedRound,
    currentBidL: state.currentBidL,
    currentLeader: state.currentLeader,
    auctionStarted: state.auctionStarted,
    customPlayers: state.customPlayers,
    tradeLog: state.tradeLog || [],
    timeLeft,
    timerPaused,
    passedTeams: Array.from(passedTeams || []),
    aiReasons,
    aiThinkingTeam,
    mpPlayers: mp.players,
    roomCode: mp.roomCode,
  };
}

function broadcastMp(msg) {
  if (!isOnlineHost()) return;
  Object.values(mp.conns).forEach(conn => {
    try { if (conn.open) conn.send(msg); } catch (_) {}
  });
}

function broadcastMpState(force = false) {
  if (!isOnlineHost()) return;
  const now = Date.now();
  if (!force && now - mp.lastBroadcastAt < 120) return;
  mp.lastBroadcastAt = now;
  broadcastMp({ type: 'STATE', payload: buildSyncSnapshot() });
}

function broadcastMpEvent(evtName, data = {}) {
  if (!isOnlineHost()) return;
  broadcastMp({ type: 'EVENT', evt: evtName, data });
}

function applyRemoteSnapshot(p) {
  if (!p) return;
  state.purseCr = p.purseCr;
  state.activeTeams = p.activeTeams || state.activeTeams;
  state.auctionMode = p.auctionMode || state.auctionMode;
  state.humanTeams = p.humanTeams || state.humanTeams;
  state.aiDifficulty = p.aiDifficulty || state.aiDifficulty;
  state.seasonFilter = p.seasonFilter || 'ALL';
  state.capFilter = p.capFilter || 'ALL';
  state.roleFilter = p.roleFilter || 'ALL';
  state.orderMode = p.orderMode || 'IPL_MIX';
  state.slabMode = p.slabMode || 'OFFICIAL';
  state.teams = p.teams || state.teams;
  state.results = p.results || {};
  state.queue = p.queue || [];
  state.queueIdx = p.queueIdx || 0;
  state.skippedIds = p.skippedIds || [];
  state.unsoldIds = p.unsoldIds || [];
  state.acceleratedRound = Boolean(p.acceleratedRound);
  state.currentBidL = p.currentBidL;
  state.currentLeader = p.currentLeader;
  state.auctionStarted = Boolean(p.auctionStarted);
  if (Array.isArray(p.customPlayers)) state.customPlayers = p.customPlayers;
  if (Array.isArray(p.tradeLog)) state.tradeLog = p.tradeLog;

  timeLeft = p.timeLeft ?? TIMER_SECONDS;
  timerPaused = Boolean(p.timerPaused);
  passedTeams = new Set(p.passedTeams || []);
  aiReasons = p.aiReasons || {};
  aiThinkingTeam = p.aiThinkingTeam || null;
  if (Array.isArray(p.mpPlayers)) mp.players = p.mpPlayers;

  const auctionActive = document.getElementById('view-auction')?.classList.contains('active');
  if (auctionActive) renderAuction();
  if (document.getElementById('mpModal')?.classList.contains('open')) renderMpModal();
  if (document.getElementById('view-squads')?.classList.contains('active')) renderSquads();
  if (document.getElementById('view-players')?.classList.contains('active')) renderDirectory();
}

function sendGuestAction(action) {
  if (!isOnlineGuest() || !mp.hostConn || !mp.hostConn.open) {
    showToast('Not connected to room host');
    return;
  }
  try { mp.hostConn.send({ type: 'ACTION', ...action }); } catch (_) {}
}

function handleHostIncomingAction(peerId, data) {
  if (!isOnlineHost() || !data) return;
  const sender = mp.players.find(p => p.peerId === peerId);

  if (data.type === 'HELLO') {
    if (!sender) {
      mp.players.push({ peerId, name: (data.name || 'Friend').slice(0, 16), team: '', isHost: false });
    }
    broadcastMpState(true);
    renderMpModal();
    showToast(`🟢 ${data.name || 'Friend'} joined the room!`);
    return;
  }

  if (data.type === 'PICK_TEAM') {
    const code = data.teamCode;
    if (!state.activeTeams.includes(code)) return;
    const taken = mp.players.some(p => p.peerId !== peerId && p.team === code);
    if (taken) {
      mp.conns[peerId]?.send({ type: 'TOAST', msg: `${code} already taken!` });
      return;
    }
    if (sender) sender.team = code;
    // Automatically mark picked team as human!
    if (!Array.isArray(state.humanTeams)) state.humanTeams = [];
    if (!state.humanTeams.includes(code)) state.humanTeams.push(code);
    saveState();
    broadcastMpState(true);
    renderMpModal();
    renderSetup();
    showToast(`${sender?.name || 'Friend'} picked ${code}!`);
    return;
  }

  if (data.type === 'ACTION') {
    if (data.act === 'BID') {
      if (!sender || sender.team !== data.teamCode) return;
      passedTeams.delete(data.teamCode);
      placeBid(data.teamCode, true); // executes on host & broadcasts!
    } else if (data.act === 'SKIP') {
      if (!sender || sender.team !== data.teamCode) return;
      teamSkipPlayer(data.teamCode);
    } else if (data.act === 'WAIT') {
      toggleTimerPause();
    } else if (data.act === 'FAST_FINAL') {
      if (typeof fastForwardToFinalBid === 'function') fastForwardToFinalBid();
    }
  }
}

// ---------- CREATE ROOM (HOST) ----------
function hostOnlineRoom(hostName) {
  if (typeof Peer === 'undefined') {
    showToast('Online mode needs internet (PeerJS failed to load)');
    return;
  }
  leaveOnlineRoom(true);
  const code = genRoomCode();
  mp.role = 'HOST';
  mp.roomCode = code;
  mp.myName = (hostName || 'Host').trim().slice(0, 16) || 'Host';
  mp.myTeam = state.activeTeams[state.activeTeams.length - 1] || 'CSK';
  mp.status = 'CONNECTING';
  mp.statusMsg = 'Creating room...';
  mp.players = [{ peerId: 'HOST', name: mp.myName, team: mp.myTeam, isHost: true }];

  // Ensure AI+Players mode is enabled cleanly so Host can configure Human slots vs AI
  if (state.auctionMode !== 'AI') {
    state.auctionMode = 'AI';
    state.humanTeams = [mp.myTeam];
    saveState();
  }
  updateMpBadge();
  renderMpModal();

  const peer = new Peer(MP_PREFIX + code);
  mp.peer = peer;

  peer.on('open', () => {
    mp.status = 'CONNECTED';
    mp.statusMsg = `Room live! Share code ${code}`;
    updateMpBadge();
    renderMpModal();
    showToast(`🟢 Room ${code} created!`);
  });

  peer.on('connection', conn => {
    mp.conns[conn.peer] = conn;
    conn.on('open', () => {
      conn.send({ type: 'STATE', payload: buildSyncSnapshot() });
    });
    conn.on('data', msg => handleHostIncomingAction(conn.peer, msg));
    conn.on('close', () => {
      delete mp.conns[conn.peer];
      const left = mp.players.find(p => p.peerId === conn.peer);
      mp.players = mp.players.filter(p => p.peerId !== conn.peer);
      if (left) showToast(`${left.name} left room`);
      broadcastMpState(true);
      renderMpModal();
    });
  });

  peer.on('error', err => {
    mp.status = 'ERROR';
    mp.statusMsg = `Connection error: ${err?.type || 'failed'}. Retry!`;
    updateMpBadge();
    renderMpModal();
  });
}

// ---------- JOIN ROOM (GUEST) ----------
function joinOnlineRoom(rawCode, guestName) {
  const code = (rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 4) { showToast('Enter valid Room Code!'); return; }
  if (typeof Peer === 'undefined') {
    showToast('Online mode needs internet (PeerJS failed to load)');
    return;
  }
  leaveOnlineRoom(true);
  mp.role = 'GUEST';
  mp.roomCode = code;
  mp.myName = (guestName || 'Player').trim().slice(0, 16) || 'Player';
  mp.myTeam = '';
  mp.status = 'CONNECTING';
  mp.statusMsg = `Joining ${code}...`;
  updateMpBadge();
  renderMpModal();

  const peer = new Peer();
  mp.peer = peer;

  peer.on('open', () => {
    const conn = peer.connect(MP_PREFIX + code, { reliable: true });
    mp.hostConn = conn;
    conn.on('open', () => {
      mp.status = 'CONNECTED';
      mp.statusMsg = `Connected to ${code}! Pick your team below.`;
      conn.send({ type: 'HELLO', name: mp.myName });
      updateMpBadge();
      renderMpModal();
      showToast(`🟢 Joined room ${code}!`);
    });
    conn.on('data', msg => {
      if (!msg) return;
      if (msg.type === 'STATE') applyRemoteSnapshot(msg.payload);
      else if (msg.type === 'TOAST') showToast(msg.msg);
      else if (msg.type === 'START_AUCTION') {
        closeMpModal();
        switchTab('auction');
        showToast('🔨 Host started the Live Auction!');
      } else if (msg.type === 'EVENT') {
        if (msg.evt === 'STAMP') {
          playSound(msg.data?.mode === 'SOLD' ? 'stamp' : 'unsold');
          showToast(msg.data?.msg || '');
        }
      }
    });
    conn.on('close', () => {
      mp.status = 'DISCONNECTED';
      mp.statusMsg = 'Host closed the room.';
      updateMpBadge();
      showToast('Room closed by host');
      renderMpModal();
    });
  });

  peer.on('error', err => {
    mp.status = 'ERROR';
    mp.statusMsg = err?.type === 'peer-unavailable'
      ? `Room "${code}" not found. Check code!`
      : `Error: ${err?.type || 'failed'}`;
    updateMpBadge();
    renderMpModal();
  });
}

function hostStartOnlineAuction() {
  if (!isOnlineHost()) return;
  const q = getFilteredQueue();
  if (!q.length) { showToast('No players match selected filters!'); return; }
  // Make sure every joined guest's team is marked as human & rest are AI (if mixed mode)
  startAuction(true);
  closeMpModal();
  switchTab('auction');
  broadcastMpState(true);
  broadcastMp({ type: 'START_AUCTION' });
  showToast(`🚀 Online Room ${mp.roomCode} LIVE!`);
}

function copyRoomText(txt, label) {
  navigator.clipboard?.writeText(txt)
    .then(() => showToast(`${label} copied!`))
    .catch(() => showToast(txt));
}

function openMpModal(prefillCode = '') {
  document.getElementById('mpModal').classList.add('open');
  renderMpModal(prefillCode);
}

function closeMpModal() {
  document.getElementById('mpModal').classList.remove('open');
}

function renderMpModal(prefillCode = '') {
  const body = document.getElementById('mpModalBody');
  if (!body) return;

  // Disconnected — show Create Room & Join Room
  if (mp.role === 'LOCAL' || mp.status === 'ERROR') {
    const savedName = mp.myName || '';
    const errHtml = mp.status === 'ERROR'
      ? `<div style="padding:8px 10px;border-radius:10px;background:rgba(244,63,94,0.18);border:1px solid var(--rose);color:#fda4af;font-size:11px;font-weight:700;">⚠️ ${mp.statusMsg}</div>`
      : '';
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <h3 style="font-size:16px;font-weight:900;">🌐 Online Multiplayer Rooms</h3>
          <div class="helper-note">Zero server setup — same Room Code se friends ke saath live khelo!</div>
        </div>
        <button class="icon-btn" onclick="closeMpModal()">✕</button>
      </div>
      ${errHtml}
      <div class="field-group">
        <label>Your Name</label>
        <input id="mpPlayerName" type="text" placeholder="e.g. Harsh" value="${savedName}" maxlength="16" />
      </div>
      <div class="card" style="padding:11px;border-color:rgba(251,191,36,0.4);">
        <div style="font-size:13px;font-weight:900;margin-bottom:4px;">👑 Create Room (Host)</div>
        <div class="helper-note" style="margin-bottom:8px;">Pehle Setup par kitni Teams + kitni AI rakhni hain woh choose karo (abhi: <strong>${state.activeTeams.length} teams • ₹${state.purseCr} Cr</strong>).</div>
        <button class="primary-cta" style="padding:11px;font-size:13px;" id="mpCreateBtn">🏠 Create Room &amp; Get Code</button>
      </div>
      <div class="card" style="padding:11px;border-color:rgba(56,189,248,0.4);">
        <div style="font-size:13px;font-weight:900;margin-bottom:6px;">🔗 Join Room (Friend Code)</div>
        <div style="display:flex;gap:6px;">
          <input id="mpJoinCodeInput" type="text" placeholder="Enter 6-letter code" value="${prefillCode}" maxlength="8" style="flex:1;text-transform:uppercase;font-weight:900;letter-spacing:0.12em;text-align:center;" />
          <button class="icon-btn active" style="padding:0 16px;font-size:12px;" id="mpJoinBtn">Join →</button>
        </div>
      </div>
    `;
    document.getElementById('mpCreateBtn').onclick = () => hostOnlineRoom(document.getElementById('mpPlayerName').value);
    document.getElementById('mpJoinBtn').onclick = () => joinOnlineRoom(document.getElementById('mpJoinCodeInput').value, document.getElementById('mpPlayerName').value);
    return;
  }

  // Host or Guest Lobby
  const inviteUrl = `${location.origin}${location.pathname}?room=${mp.roomCode}`;
  const isHost = mp.role === 'HOST';
  const mySeat = mp.myTeam || 'None';
  const humanCount = mp.players.length;
  const aiCount = Math.max(0, state.activeTeams.length - humanCount);

  body.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <div>
        <h3 style="font-size:16px;font-weight:900;">${isHost ? '👑 Host Lobby' : '🔗 Joined Room'} • ${mp.roomCode}</h3>
        <div class="helper-note" style="color:${mp.status === 'CONNECTED' ? '#6ee7b7' : 'var(--gold)'};">${mp.statusMsg}</div>
      </div>
      <button class="icon-btn" onclick="closeMpModal()">✕</button>
    </div>

    <div class="room-code-card">
      <div style="font-size:10px;font-weight:800;color:var(--text-muted);letter-spacing:0.12em;">JOINING CODE</div>
      <div class="room-code-big">${mp.roomCode}</div>
      <div style="display:flex;gap:6px;justify-content:center;margin-top:6px;">
        <button class="icon-btn active" onclick="copyRoomText('${mp.roomCode}','Room Code')">📋 Copy Code</button>
        <button class="icon-btn" onclick="copyRoomText('${inviteUrl}','Invite Link')">🔗 Copy Link</button>
      </div>
    </div>

    ${isHost ? `
      <div class="card" style="padding:10px;">
        <div class="section-label" style="margin-bottom:6px;">
          <span>Room Teams &amp; AI Mix</span>
          <span style="color:var(--gold);">${state.activeTeams.length} Teams (${humanCount} 👤 • ${aiCount} 🤖)</span>
        </div>
        <div class="helper-note" style="margin-bottom:6px;">Kitni teams chahiye: <strong>${state.activeTeams.length}</strong> • Purse: <strong>₹${state.purseCr} Cr</strong> • Setup tab mein +/- teams, AI difficulty &amp; purse kabhi bhi adjust kar sakte ho!</div>
        <div class="chip-row">
          ${state.activeTeams.map(c => {
            const p = mp.players.find(x => x.team === c);
            return `<button class="pill-btn ${c === mp.myTeam ? 'active' : ''}" onclick="mp.myTeam='${c}';mp.players[0].team='${c}';if(!state.humanTeams.includes('${c}'))state.humanTeams.push('${c}');broadcastMpState(true);renderMpModal();">${p ? (p.isHost ? '👑' : '👤') : '🤖'} ${c}</button>`;
          }).join('')}
        </div>
        <div class="helper-note" style="margin-top:5px;">Tap your own Host team above; unclaimed teams play as smart 🤖 AI!</div>
      </div>` : `
      <div class="card" style="padding:10px;">
        <div class="section-label" style="margin-bottom:6px;"><span>Pick Your IPL Team</span><span style="color:var(--emerald);">Seat: ${mySeat}</span></div>
        <div class="chip-row">
          ${state.activeTeams.map(c => {
            const takenByOther = mp.players.some(p => !p.isHost && p.team === c && p.name !== mp.myName) || mp.players.some(p => p.isHost && p.team === c);
            const isMine = mp.myTeam === c;
            return `<button class="pill-btn ${isMine ? 'active' : ''}" ${takenByOther ? 'disabled style="opacity:0.4;"' : ''} onclick="mp.myTeam='${c}';if(mp.hostConn?.open)mp.hostConn.send({type:'PICK_TEAM',teamCode:'${c}'});renderMpModal();">${isMine ? '✅' : takenByOther ? '🔒' : '○'} ${c}</button>`;
          }).join('')}
        </div>
      </div>`}

    <div class="card" style="padding:10px;">
      <div class="section-label" style="margin-bottom:6px;"><span>Connected Players</span><span>${mp.players.length}</span></div>
      ${mp.players.map(p => `<div class="helper-note" style="color:#fff;padding:3px 0;">${p.isHost ? '👑' : '👤'} <strong>${p.name}</strong> ${p.team ? `— <span style="color:var(--gold);font-weight:900;">${p.team}</span>` : '— picking team...'}</div>`).join('')}
    </div>

    <div style="display:flex;gap:8px;">
      ${isHost
        ? `<button class="primary-cta" style="padding:12px;flex:1;" onclick="hostStartOnlineAuction()">🚀 Start Online Auction</button>`
        : `<div class="helper-note" style="flex:1;text-align:center;padding:10px;">Waiting for Host to start auction...</div>`}
      <button class="secondary-cta" style="width:auto;padding:12px 14px;color:#fda4af;" onclick="leaveOnlineRoom(false)">Leave</button>
    </div>
  `;
}

// Auto-open Join Room modal if opened with ?room=CODE invite link!
window.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(location.search);
  const room = params.get('room');
  if (room) {
    setTimeout(() => openMpModal(room.toUpperCase()), 350);
  }
});
