/* ==========================================================================
   MATH CLUB INVESTMENT CHALLENGE — FULL-STACK CLIENT CONTROLLER
   Preserves the exact frontend UI while connecting every action to the
   Node.js + Express + PostgreSQL + Socket.IO backend.
   ========================================================================== */

(function (global) {
  'use strict';

  const { AppAPI } = global;

  const FACTS = [
    'π has infinitely many digits and never repeats.',
    'The golden ratio φ ≈ 1.618 appears in nature and art.',
    'Euler’s identity: e^(iπ) + 1 = 0.',
    'A prime number has exactly two divisors.',
    'The Fibonacci numbers: 1, 1, 2, 3, 5, 8, 13 …',
    'There are infinitely many prime numbers.'
  ];
  const SY = ['∑', 'π', '√', '∞', '∫', 'θ', 'Δ', 'φ', 'λ', '≈'];
  const GR = [
    'linear-gradient(135deg,#6d4aff,#9b5cff)',
    'linear-gradient(135deg,#ff5fa2,#ff8a5f)',
    'linear-gradient(135deg,#00b4ff,#12d6a0)',
    'linear-gradient(135deg,#ffb347,#ff5f6d)',
    'linear-gradient(135deg,#12d6a0,#00b4ff)',
    'linear-gradient(135deg,#b45fff,#ff5fa2)'
  ];
  const CIRC = 326.7;

  const defaultMode = document.body?.dataset?.defaultMode === 'admin' ? 'admin' : 'team';

  const S = {
    authUser: null,
    game: null,
    lm: defaultMode,
    av: 'admin',
    viewTeamId: null,
    selectedNextTeamId: '',
    draftAmt: '',
    pending: null,
    isSubmittingInvest: false,
    msg: '',
    rc: false,
    cc: false,
    serverClockOffsetMs: 0,
    pendingRenderAfterEdit: false,
    autoCloseTriggeredForId: null
  };

  let socket = null;

  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${pad(s % 60)}`;
  };
  const esc = (t) =>
    String(t ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  const coin = (n) =>
    `<svg class="cn" width="${n}" height="${n}" viewBox="0 0 24 24"><defs><radialGradient id="cg${n}" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="#ffe27a"/><stop offset="1" stop-color="#f09a00"/></radialGradient></defs><circle cx="12" cy="12" r="11" fill="url(#cg${n})" stroke="#c98a00" stroke-width="1.5"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="#fff3b0" stroke-width="1.3"/></svg>`;
  const am = (v, sz = 20) => `<span class="am">${coin(sz)}<b>${esc(v)}</b></span>`;
  const dl = (s) => (s % 60 === 0 ? `${s / 60} min` : `${s} sec`);
  const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString() : '');

  function teamsList() {
    return S.game?.teams || [];
  }

  function findTeam(id) {
    return teamsList().find((t) => Number(t.id) === Number(id)) || null;
  }

  function teamIdx(id) {
    const i = teamsList().findIndex((t) => Number(t.id) === Number(id));
    return i >= 0 ? i : 0;
  }

  function av(id, z = 36) {
    const i = teamIdx(id);
    return `<span class="av" style="background:${GR[i % GR.length]};width:${z}px;height:${z}px">${SY[i % SY.length]}</span>`;
  }

  function getSettings() {
    return (
      S.game?.settings || {
        eventTitle: 'Math Club Investment Challenge',
        defaultDurationSeconds: 60,
        minInvestment: 100,
        minTeamsToBack: 4,
        startingCoins: 1000,
        registrationOpen: true,
        showLeaderboard: true,
        finalResultsPublished: false
      }
    );
  }

  function remMs() {
    const c = S.game?.current;
    if (!c || c.phase !== 'auction') return 0;
    if (c.paused) return Math.max(0, Number(c.remainingMs || 0));
    if (!c.endEpochMs) return 0;
    const serverNow = Date.now() + S.serverClockOffsetMs;
    return Math.max(0, c.endEpochMs - serverNow);
  }

  function isAuctionOpen() {
    const c = S.game?.current;
    return Boolean(c && c.phase === 'auction' && !c.paused && remMs() > 0);
  }

  function needCount(team) {
    const minTeams = Number(getSettings().minTeamsToBack ?? 4);
    return Math.max(0, minTeams - Number(team.investedCount || 0) - 1);
  }

  function reserveCap(team) {
    const cfg = getSettings();
    const minInv = Number(cfg.minInvestment ?? 100);
    const minTeams = Number(cfg.minTeamsToBack ?? 4);
    if (!minTeams) return team.balance;
    const need = Math.max(0, minTeams - Number(team.investedCount || 0) - 1);
    return Math.max(Math.min(team.balance, minInv), team.balance - need * minInv);
  }

  function validateLocalAmount(team, n) {
    const cfg = getSettings();
    const minInv = Number(cfg.minInvestment ?? 100);
    const c = S.game?.current;
    if (!team || !isAuctionOpen()) return 'The auction is not open right now.';
    if (Number(team.id) === Number(c.presenterUserId)) {
      return 'You are presenting, so you cannot invest in your own team.';
    }
    if (c.myInvestment && S.authUser?.role !== 'ADMIN') {
      return 'You already invested in this team.';
    }
    if (!Number.isInteger(n) || n < minInv) {
      return `Please enter at least ${minInv} coins.`;
    }
    if (n > team.balance) {
      return `You only have ${team.balance} coins.`;
    }
    const mx = reserveCap(team);
    if (n > mx) {
      const nd = needCount(team);
      return `The most you can invest now is ${mx} coins, so you can still back ${nd} more team${nd === 1 ? '' : 's'} with at least ${minInv} each.`;
    }
    return '';
  }

  function dots(team) {
    const minTeams = Number(getSettings().minTeamsToBack ?? 4);
    if (!minTeams) return '';
    return `<span class="dots" title="Teams backed">${Array.from(
      { length: minTeams },
      (_, k) => (k < team.investedCount ? '●' : '○')
    ).join('')}</span>`;
  }

  function pill(team) {
    if (team.stageStatus === 'PRESENTING' || team.stageStatus === 'AUCTION') {
      return '<span class="pl pr">🎤 Presenting now</span>';
    }
    if (team.stageStatus === 'DONE') return '<span class="pl ok">✅ Presented</span>';
    return '<span class="pl wt">⏳ Waiting</span>';
  }

  function lbHtml(list, myId) {
    const med = ['🥇', '🥈', '🥉'];
    const minTeams = Number(getSettings().minTeamsToBack ?? 4);
    if (!list || list.length === 0) return '<span class="mut">No teams yet.</span>';
    return list
      .map((row) => {
        const rankIdx = Number(row.rank) - 1;
        const icon = med[rankIdx] || row.rank;
        const isMe = Number(row.userId) === Number(myId);
        const remNeed = Math.max(0, minTeams - Number(row.investmentCount || 0));
        return `<div class="row ${isMe ? 'me' : ''}">
          <span class="medal">${icon}</span>
          ${av(row.userId, 32)}
          <span class="n">${esc(row.fullName)}${isMe ? ' (you)' : ''}</span>
          ${row.eligible ? '' : `<span class="pl no">needs ${remNeed} more</span>`}
          ${am(row.remainingBalance, 22)}
        </div>`;
      })
      .join('');
  }

  function teamsHtml(myId) {
    const list = teamsList();
    if (list.length === 0) return '<span class="mut">No teams have joined yet.</span>';
    return list
      .map((t) => {
        const isMe = Number(t.id) === Number(myId);
        return `<div class="row ${isMe ? 'me' : ''}">
          ${av(t.id)}
          <span class="n">${esc(t.name)}${isMe ? ' (you)' : ''}</span>
          ${pill(t)}
          ${dots(t)}
          ${am(t.balance, 20)}
        </div>`;
      })
      .join('');
  }

  function timerBlock() {
    const c = S.game?.current;
    if (!c) {
      return '<div class="st idle">⏳ Waiting for the next team to present</div>';
    }
    const w = esc(c.presenterName);
    if (c.phase === 'presenting') {
      return `<div class="st pres"><div class="mic">🎤</div>${w} is presenting<div class="mut" style="font-weight:400">Auction opens soon</div></div>`;
    }
    const r = remMs();
    const total = Math.max(1000, Number(c.totalMs || 60000));
    const fr = Math.min(1, Math.max(0, r / total));
    return `<div class="st ${c.paused ? 'pause' : 'open'}">
      ${c.paused ? '⏸ Auction paused' : '🔔 Auction is open'} — ${w}
      <div class="ringw">
        <svg viewBox="0 0 120 120">
          <defs>
            <linearGradient id="rg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#12d6a0" />
              <stop offset="1" stop-color="#6d4aff" />
            </linearGradient>
          </defs>
          <circle cx="60" cy="60" r="52" fill="none" stroke="var(--bd)" stroke-width="10" />
          <circle data-ring cx="60" cy="60" r="52" fill="none" stroke="url(#rg)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${CIRC}" stroke-dashoffset="${CIRC * (1 - fr)}" transform="rotate(-90 60 60)" />
        </svg>
        <div class="rt" data-t>${fmt(r)}</div>
      </div>
    </div>`;
  }

  function potHtml(isAdminView) {
    const c = S.game?.current;
    if (!c) return '<span class="mut">Nothing on stage right now.</span>';
    const t = Number(c.pot || 0);
    const inv = Math.floor(t * 0.25);
    const listHtml =
      isAdminView && Array.isArray(c.investments)
        ? c.investments
            .map(
              (i) =>
                `<div class="row">${av(i.investorUserId, 28)}<span class="n">${esc(i.investorName)}</span>${am(i.amount, 18)}</div>`
            )
            .join('')
        : '';

    return `<div style="font-size:18px">Pot: ${am(t, 28)} <span class="mut">from ${c.investorCount} team${c.investorCount === 1 ? '' : 's'}</span></div>
      <div class="note">Presenter ≈ ${am(t - inv, 16)} + Investors ≈ ${am(inv, 16)} = ${am(t, 16)}</div>
      ${listHtml}`;
  }

  function finHtml() {
    const done = S.game?.finished || [];
    if (done.length === 0) return '<span class="mut">None yet.</span>';
    return done
      .map(
        (d) =>
          `<div class="row">${av(d.presenterUserId, 28)}<span class="n">${esc(d.presenterName)}</span><span class="mut">${d.investorCount} investors</span>${am(d.totalPot, 18)}</div>`
      )
      .join('');
  }

  function loginView() {
    const eventName = getSettings().eventTitle || 'Math Club Investment Challenge';
    return `<div class="lg">
      <div class="lh">
        <div class="sy">∑ π ∫</div>
        <div style="font-size:22px;font-weight:800;margin-top:4px">${esc(eventName)}</div>
        <div class="mut">Sign in to join the game</div>
      </div>
      <div class="c a5">
        <div class="sw">
          <button type="button" class="${S.lm === 'team' ? 'on' : ''}" data-lm="team">👥 Team</button>
          <button type="button" class="${S.lm === 'admin' ? 'on' : ''}" data-lm="admin">🔐 Admin</button>
        </div>
        ${
          S.lm === 'team'
            ? `<form id="team-login-form" novalidate>
                <input id="tn" class="f" placeholder="Team name" />
                <input id="j1" class="f" placeholder="Member 1 JNTU number" />
                <input id="j2" class="f" placeholder="Member 2 JNTU number" />
                <button type="submit" class="b p big">Enter the game →</button>
               </form>
               <div class="note">New team? Fill this in to register. Coming back? Enter the same team name and JNTU numbers to rejoin. The same JNTU numbers cannot register a second team.</div>`
            : `<form id="admin-login-form" novalidate>
                <input id="pw" type="password" class="f" placeholder="Admin password" />
                <button type="submit" class="b p big">Sign in as admin</button>
               </form>`
        }
        ${S.msg ? `<div class="msg bad">${esc(S.msg)}</div>` : ''}
      </div>
    </div>`;
  }

  function adminView() {
    const g = S.game;
    const cfg = getSettings();
    const teams = teamsList();
    const doneIds = new Set((g.finished || []).map((d) => Number(d.presenterUserId)));
    const queue = teams.filter((t) => !doneIds.has(Number(t.id)));
    const c = g.current;
    const isAuc = c && c.phase === 'auction';
    const allDone = teams.length > 0 && queue.length === 0 && !c;
    const durSec = Number(cfg.defaultDurationSeconds || 60);

    let ctl = '';
    if (!c) {
      const selectedVal = queue.some((t) => String(t.id) === String(S.selectedNextTeamId))
        ? S.selectedNextTeamId
        : queue[0]?.id || '';
      ctl = `<div class="lab">
          <select id="nx" style="flex:1">${queue.map((p) => `<option value="${p.id}" ${String(p.id) === String(selectedVal) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        </div>
        <button type="button" class="b p big" ${queue.length ? '' : 'disabled'} data-action="start">▶ Step 1: Start presentation</button>`;
    } else if (c.phase === 'presenting') {
      ctl = `<button type="button" class="b g2 big" data-action="open">🔔 Step 2: Open ${dl(durSec)} auction</button>
             <button type="button" class="b d" data-action="skip">Skip this team</button>`;
    } else {
      ctl = `<div>
          ${
            c.paused
              ? '<button type="button" class="b g2" data-action="resume">▶ Resume</button>'
              : '<button type="button" class="b" data-action="pause">⏸ Pause</button>'
          }
          <button type="button" class="b" data-action="adj" data-val="10">+10 s</button>
          <button type="button" class="b" data-action="adj" data-val="-10">−10 s</button>
          <button type="button" class="b" data-action="restart">↺ Restart ${dl(durSec)}</button>
        </div>
        <button type="button" class="b d big" data-action="close">⏹ Step 3: Close auction now</button>
        <div class="note">At 0:00 the auction closes by itself and coins are shared out.</div>`;
    }

    const totalCoins = teams.reduce((x, p) => x + Number(p.balance || 0), 0);
    const ledger = g.allLedger || [];
    const audit = g.auditLogs || [];

    return `<div class="tiles">
      <div class="tile t1" data-s="∑"><b>${teams.length}</b><span>Teams joined</span></div>
      <div class="tile t2" data-s="π"><b>${g.finished.length}/${teams.length}</b><span>Presented</span></div>
      <div class="tile t3" data-s="∞"><b>${totalCoins}</b><span>Coins in play</span></div>
      <div class="tile t4" data-s="√"><b>${c ? (isAuc ? 'Auction' : 'On stage') : 'Idle'}</b><span>Status</span></div>
    </div>

    ${S.msg ? `<div class="msg bad" style="margin-bottom:14px">${esc(S.msg)}</div>` : ''}

    <div class="g">
      <div class="c a1">
        <h2><i>⏱</i>Control panel</h2>
        ${timerBlock()}
        <div style="margin-top:12px">${ctl}</div>
      </div>

      <div class="c a2">
        <h2><i>∑</i>Live investments</h2>
        ${potHtml(true)}
      </div>

      <div class="c a3">
        <h2><i>👥</i>Teams joined</h2>
        ${teamsHtml(null)}
      </div>

      <div class="c a4">
        <h2><i>🏆</i>Leaderboard</h2>
        ${lbHtml((g.leaderboard || []).slice(0, 10), null)}
        <label class="note" style="display:block">
          <input type="checkbox" data-toggle="showLB" ${cfg.showLeaderboard ? 'checked' : ''} /> Show leaderboard to participants
        </label>
        <div style="margin-top:10px">
          ${
            cfg.finalResultsPublished
              ? '<button type="button" class="b" data-action="unfinal">Hide final Top 10</button>'
              : `<button type="button" class="b p" ${allDone ? '' : 'disabled'} data-action="final">🎉 Publish final Top 10</button>`
          }
        </div>
        <div class="note">Available after every team has presented. Only teams that backed ${cfg.minTeamsToBack}+ teams are eligible. Ranked by coins &amp; total invested.</div>
      </div>

      <div class="c a5">
        <h2><i>✓</i>Finished (${g.finished.length}/${teams.length})</h2>
        ${finHtml()}
      </div>

      <div class="c a1">
        <h2><i>⚙</i>Settings</h2>
        <div class="lab">
          <label>Event name</label>
          <input value="${esc(cfg.eventTitle)}" style="flex:1" data-setting="eventTitle" />
        </div>
        <div class="lab"><label>Auction time (seconds)</label><input type="number" min="10" value="${cfg.defaultDurationSeconds}" style="width:90px" data-setting="dur" /></div>
        <div class="lab"><label>Minimum investment</label><input type="number" min="1" value="${cfg.minInvestment}" style="width:90px" data-setting="min" /></div>
        <div class="lab"><label>Teams each must back</label><input type="number" min="0" value="${cfg.minTeamsToBack}" style="width:90px" data-setting="minTeams" /></div>
        <div class="lab"><label>Starting coins (new teams)</label><input type="number" min="0" value="${cfg.startingCoins}" style="width:90px" data-setting="start" /></div>
        <label class="note" style="display:block">
          <input type="checkbox" data-toggle="regOpen" ${cfg.registrationOpen ? 'checked' : ''} /> New team registration open
        </label>
        <button type="button" class="b d" data-action="reset">${S.rc ? 'Click again to confirm' : 'Reset coins & results (keep teams)'}</button>
      </div>

      <div class="c a2 full">
        <h2><i>✎</i>Teams register themselves — correct details here (name · JNTU 1 · JNTU 2 · coins)</h2>
        ${teams
          .map(
            (p) => `<div class="row">
              ${av(p.id, 30)}
              <input class="n" value="${esc(p.name)}" data-team-edit="name" data-team-id="${p.id}" />
              <input value="${esc(p.member1Jntu || '')}" style="width:125px" data-team-edit="m1" data-team-id="${p.id}" />
              <input value="${esc(p.member2Jntu || '')}" style="width:125px" data-team-edit="m2" data-team-id="${p.id}" />
              <input type="number" value="${p.balance}" style="width:90px" data-team-edit="bal" data-team-id="${p.id}" />
              <button type="button" class="b d" style="margin:0;padding:4px 10px" data-action="del" data-id="${p.id}">✕</button>
            </div>`
          )
          .join('')}
        <button type="button" class="b d" data-action="clear">${S.cc ? 'Click again: remove ALL teams' : 'Remove all teams'}</button>
      </div>

      <div class="c a3 full">
        <details>
          <summary>📒 Coin ledger</summary>
          <div class="s">
            <table>
              ${ledger.map((x) => `<tr><td>${fmtTime(x.createdAt)}</td><td>${esc(x.teamName)}</td><td>${x.transactionType === 'INVESTMENT_DEBIT' ? '-' : '+'}${x.amount}</td><td>${esc(x.description)}</td></tr>`).join('')}
            </table>
          </div>
        </details>
        <details style="margin-top:10px">
          <summary>🧾 Admin action log</summary>
          <div class="s">
            <table>
              ${audit.map((x) => `<tr><td>${fmtTime(x.createdAt)}</td><td>${esc(x.action)} (${esc(x.adminName)})</td></tr>`).join('')}
            </table>
          </div>
        </details>
      </div>
    </div>`;
  }

  function partView() {
    const g = S.game;
    const cfg = getSettings();
    const teams = teamsList();
    const p = S.authUser?.role === 'ADMIN' ? findTeam(S.viewTeamId) : g.me;

    if (!p) {
      if (S.authUser?.role === 'ADMIN') {
        return '<div class="c">No teams have registered yet.</div>';
      }
      return '';
    }

    const c = g.current;
    const minInv = Number(cfg.minInvestment || 100);
    const minTeams = Number(cfg.minTeamsToBack ?? 4);

    const alreadyInvested =
      S.authUser?.role === 'ADMIN'
        ? c?.investments?.find((i) => Number(i.investorUserId) === Number(p.id))
        : c?.myInvestment;

    let f = '';
    if (c && c.phase === 'auction') {
      if (Number(p.id) === Number(c.presenterUserId)) {
        f = '<div class="msg warn">🎤 You are presenting. Other teams are investing in you!</div>';
      } else if (alreadyInvested) {
        f = `<div class="msg ok">✅ You invested ${alreadyInvested.amount} coins in this team. Good luck!</div>`;
      } else if (p.accountStatus && p.accountStatus !== 'ACTIVE') {
        f = '<div class="msg bad">Your team account is inactive and cannot invest.</div>';
      } else if (c.paused) {
        f = '<div class="msg warn">⏸ Auction is paused by the administrator. Investing resumes soon.</div>';
      } else if (remMs() <= 0) {
        f = '<div class="msg warn">⏱ Auction time has ended — investments are closing.</div>';
      } else if (Number(p.balance || 0) < minInv) {
        f = `<div class="msg bad">Minimum investment is ${minInv} coins. Your available balance is ${p.balance} coins.</div>`;
      } else if (S.pending) {
        f = `<div class="msg warn">Invest ${am(S.pending, 18)} in ${esc(c.presenterName)}?<br>Remaining balance after investment: ${am(Number(p.balance) - Number(S.pending), 16)}<br>You cannot change or withdraw it after this.</div>
          <button type="button" class="b g2" data-action="confirm" ${S.isSubmittingInvest ? 'disabled' : ''}>${S.isSubmittingInvest ? 'Submitting…' : 'Yes, invest'}</button>
          <button type="button" class="b" data-action="cancel" ${S.isSubmittingInvest ? 'disabled' : ''}>Go back</button>`;
      } else {
        const mx = reserveCap(p);
        const chips = [minInv, 200, 300, 500].filter((v, i, a) => a.indexOf(v) === i && v <= mx);
        f = `<h2 style="margin-top:14px"><i>∑</i>How many coins?</h2>
          <div class="chips">
            ${chips.map((v) => `<button type="button" data-chip="${v}">${v}</button>`).join('')}
            <button type="button" data-chip="${mx}">Max ${mx}</button>
          </div>
          <input id="amt" type="number" min="${minInv}" step="1" inputmode="numeric" value="${esc(S.draftAmt)}" placeholder="Type amount (min ${minInv})" class="f" style="font-size:20px" />
          <button type="button" class="b p big" data-action="pend">Invest</button>
          <div class="note">Available: ${p.balance} coins · Min ${minInv} coins · Max ${mx} now (keeps ${minInv} for remaining teams).</div>`;
      }
    } else if (c) {
      f = '<div class="note" style="text-align:center;margin-top:10px">Get ready — investing opens when the auction starts.</div>';
    }

    const left = Math.max(0, minTeams - Number(p.investedCount || 0));
    const pr = minTeams ? Math.min(100, (Number(p.investedCount || 0) / minTeams) * 100) : 100;
    const myRank =
      S.authUser?.role === 'ADMIN'
        ? (g.leaderboard || []).find((x) => Number(x.userId) === Number(p.id))?.rank || '—'
        : g.myRank || '—';

    const myHistory =
      S.authUser?.role === 'ADMIN'
        ? (g.allLedger || []).filter((l) => Number(l.userId) === Number(p.id))
        : g.myLedger || [];

    const finalList = g.finalTopTen || [];

    return `<div class="g">
      <div class="c hero full">
        <span class="sy">${SY[teamIdx(p.id) % SY.length]}</span>
        <div style="opacity:.92">Welcome, team</div>
        <div style="font-size:26px;font-weight:800">${esc(p.name)}</div>
        <div class="big">${coin(52)}${p.balance}</div>
        <div style="opacity:.92">your coins · just for fun, no cash value</div>
        <div style="margin-top:12px;font-weight:700">
          ${left ? `Back ${left} more team${left === 1 ? '' : 's'} to qualify for the Top 10` : '🎉 You qualify for the Top 10!'}
          <span style="opacity:.85">(${p.investedCount}/${minTeams})</span>
        </div>
        <div class="prog"><i style="width:${pr}%"></i></div>
      </div>

      <div class="tiles full" style="margin:0">
        <div class="tile t1" data-s="∑"><b>${teams.length}</b><span>Teams joined</span></div>
        <div class="tile t2" data-s="π"><b>${g.finished.length}/${teams.length}</b><span>Presented</span></div>
        <div class="tile t3" data-s="∞"><b>${p.investedCount}/${minTeams}</b><span>Teams you backed</span></div>
        <div class="tile t4" data-s="√"><b>${myRank}</b><span>Your rank</span></div>
      </div>

      <div class="c a1">
        <h2><i>🎤</i>Now on stage</h2>
        ${timerBlock()}
        ${f}
        ${S.msg && S.msg !== 'ok' ? `<div class="msg bad">${esc(S.msg)}</div>` : ''}
        ${!c ? `<div class="fact">✨ ${FACTS[g.finished.length % FACTS.length]}</div>` : ''}
      </div>

      <div class="c a3">
        <h2><i>👥</i>Teams joined (${teams.length})</h2>
        ${teamsHtml(p.id)}
      </div>

      <div class="c a2">
        <h2><i>∑</i>Current pot</h2>
        <div data-pot-box>${potHtml(false)}</div>
      </div>

      ${
        cfg.finalResultsPublished
          ? `<div class="c a4"><h2><i>🎉</i>Final Top 10</h2>${lbHtml(finalList, p.id)}</div>`
          : cfg.showLeaderboard
          ? `<div class="c a4"><h2><i>🏆</i>Leaderboard</h2>${lbHtml((g.leaderboard || []).slice(0, 10), p.id)}<div class="note">Live standings — can still change.</div></div>`
          : ''
      }

      <div class="c a5">
        <h2><i>✓</i>Finished teams</h2>
        ${finHtml()}
      </div>

      <div class="c a1">
        <h2><i>π</i>How it works</h2>
        1. Watch the presenting team.<br />
        2. When the auction opens, pick an amount and invest.<br />
        3. The presenter gets 75% of the pot; investors share the other 25%.<br />
        4. Back at least ${minTeams} teams to qualify for the Top 10.
      </div>

      <div class="c a2">
        <h2><i>📒</i>My coin history</h2>
        ${
          myHistory.length > 0
            ? myHistory
                .map((l) => {
                  const sign = l.transactionType === 'INVESTMENT_DEBIT' ? '-' : '+';
                  return `<div class="row"><span class="n">${esc(l.description)}</span><b>${sign}${l.amount}</b></div>`;
                })
                .join('')
            : '<span class="mut">Nothing yet.</span>'
        }
      </div>
    </div>`;
  }

  function adminBarHtml() {
    const teams = teamsList();
    return `<div class="c a5" style="margin-bottom:14px">
      👀 Viewing as team:
      <select id="admin-view-team-select">
        ${teams.map((p) => `<option value="${p.id}" ${Number(p.id) === Number(S.viewTeamId) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select>
      <div class="note">This is exactly what that team sees. As admin you can also invest on behalf of a team (for example if their phone fails).</div>
    </div>`;
  }

  function isUserEditingOrConfirming() {
    if (S.pending && S.game?.current?.phase === 'auction' && !S.game?.current?.paused && remMs() > 0) {
      return true;
    }
    const el = document.activeElement;
    if (!el || !document.getElementById('app')?.contains(el)) return false;
    return el.id === 'amt' || el.hasAttribute('data-setting') || el.hasAttribute('data-team-edit');
  }

  function render(force = false) {
    if (!force && isUserEditingOrConfirming()) {
      S.pendingRenderAfterEdit = true;
      return;
    }

    const cfg = getSettings();
    const title = cfg.eventTitle || 'Math Club Investment Challenge';
    document.getElementById('ttl').textContent = `🪙 ${title}`;
    document.title = title;

    const whoEl = document.getElementById('who');
    if (!S.authUser) {
      whoEl.innerHTML = '';
    } else if (S.authUser.role === 'ADMIN') {
      whoEl.innerHTML = `<button type="button" data-av="admin" class="${S.av === 'part' ? '' : 'active-pill'}">Admin</button><button type="button" data-av="part" class="${S.av === 'part' ? 'active-pill' : ''}">Participant view</button><button type="button" data-action="logout">Sign out</button>`;
    } else {
      whoEl.innerHTML = `<span class="eq">${esc(S.game?.me?.name || S.authUser.fullName)}</span><button type="button" data-action="logout">Sign out</button>`;
    }

    const appEl = document.getElementById('app');
    if (!S.authUser) {
      appEl.innerHTML = loginView();
    } else if (!S.game) {
      appEl.innerHTML = '';
    } else if (S.authUser.role === 'ADMIN') {
      if (S.av === 'part') {
        if (!findTeam(S.viewTeamId)) {
          S.viewTeamId = teamsList()[0]?.id || null;
        }
        appEl.innerHTML = adminBarHtml() + partView();
      } else {
        appEl.innerHTML = adminView();
      }
    } else {
      appEl.innerHTML = partView();
    }
  }

  async function fetchGameState(forceRender = false) {
    if (!S.authUser) return;
    try {
      const data = await AppAPI.apiRequest('/api/game/state');
      S.game = data;
      if (data.serverTimeEpochMs) {
        S.serverClockOffsetMs = data.serverTimeEpochMs - Date.now();
      }
      if (!data.current || data.current.phase !== 'auction' || data.current.paused) {
        S.pending = null;
      }
      if (!data.current || data.current.phase !== 'auction') {
        S.autoCloseTriggeredForId = null;
      }
      const auctionNotActive = !data.current || data.current.phase !== 'auction' || data.current.paused;
      render(forceRender || auctionNotActive);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        S.authUser = null;
        S.game = null;
        render(true);
      }
    }
  }

  function setupSocket() {
    if (socket) {
      socket.disconnect();
      socket = null;
    }

    socket = AppAPI.connectSocket({
      onConnect: () => fetchGameState(),
      onReconnect: () => fetchGameState()
    });

    if (!socket) return;

    socket.on('timer:tick', (tick) => {
      if (!S.game?.current || S.game.current.id !== tick.presentationId) return;
      if (tick.serverTimeEpochMs) {
        S.serverClockOffsetMs = tick.serverTimeEpochMs - Date.now();
      }
      S.game.current.endEpochMs = tick.deadlineEpochMs || null;
      S.game.current.totalMs = tick.totalMs || S.game.current.totalMs;
      S.game.current.remainingMs = (tick.remainingSeconds || 0) * 1000;
    });

    // Aggregate-only live pot update: updates pot card cleanly without disrupting active bid inputs
    socket.on('game:poolUpdated', (payload) => {
      if (!S.game?.current || Number(S.game.current.id) !== Number(payload?.presentationId)) return;
      S.game.current.pot = Number(payload.pot || 0);
      S.game.current.investorCount = Number(payload.investorCount || 0);
      document.querySelectorAll('[data-pot-box]').forEach((box) => {
        box.innerHTML = potHtml(false);
      });
    });

    socket.on('game:updated', () => fetchGameState(false));
    ['presentation:started', 'presentation:paused', 'presentation:resumed', 'presentation:completed', 'results:published'].forEach(
      (evt) => socket.on(evt, () => fetchGameState(true))
    );
  }

  async function checkSession() {
    try {
      const res = await AppAPI.apiRequest('/api/auth/me');
      if (res.user) {
        S.authUser = res.user;
        S.av = res.user.role === 'ADMIN' ? 'admin' : 'part';
        setupSocket();
        await fetchGameState(true);
        return;
      }
    } catch (_err) {
      // Not signed in
    }
    S.authUser = null;
    render(true);
  }

  async function handleAction(action, el) {
    S.msg = '';

    try {
      if (action === 'logout') {
        await AppAPI.apiRequest('/api/auth/logout', { method: 'POST' });
        if (socket) {
          socket.disconnect();
          socket = null;
        }
        S.authUser = null;
        S.game = null;
        S.pending = null;
        S.draftAmt = '';
        render(true);
        return;
      }

      if (action === 'start') {
        const selectEl = document.getElementById('nx');
        const presenterUserId = Number(selectEl?.value || S.selectedNextTeamId);
        await AppAPI.apiRequest('/api/game/presentations/start', {
          method: 'POST',
          body: { presenterUserId }
        });
      } else if (action === 'skip') {
        await AppAPI.apiRequest('/api/game/presentations/skip', { method: 'POST' });
      } else if (action === 'open') {
        await AppAPI.apiRequest('/api/game/presentations/open-auction', { method: 'POST' });
      } else if (action === 'pause') {
        await AppAPI.apiRequest('/api/game/presentations/pause', { method: 'POST' });
      } else if (action === 'resume') {
        await AppAPI.apiRequest('/api/game/presentations/resume', { method: 'POST' });
      } else if (action === 'adj') {
        const deltaSeconds = Number(el.getAttribute('data-val'));
        await AppAPI.apiRequest('/api/game/presentations/adjust', {
          method: 'POST',
          body: { deltaSeconds }
        });
      } else if (action === 'restart') {
        await AppAPI.apiRequest('/api/game/presentations/restart', { method: 'POST' });
      } else if (action === 'close') {
        await AppAPI.apiRequest('/api/game/presentations/close', { method: 'POST' });
      } else if (action === 'final') {
        await AppAPI.apiRequest('/api/game/results/publish', { method: 'POST' });
      } else if (action === 'unfinal') {
        await AppAPI.apiRequest('/api/game/results/unpublish', { method: 'POST' });
      } else if (action === 'del') {
        const id = Number(el.getAttribute('data-id'));
        await AppAPI.apiRequest(`/api/game/teams/${id}`, { method: 'DELETE' });
      } else if (action === 'reset') {
        if (!S.rc) {
          S.rc = true;
          render(true);
          return;
        }
        S.rc = false;
        await AppAPI.apiRequest('/api/game/reset', { method: 'POST', body: { mode: 'keep_teams' } });
      } else if (action === 'clear') {
        if (!S.cc) {
          S.cc = true;
          render(true);
          return;
        }
        S.cc = false;
        await AppAPI.apiRequest('/api/game/reset', { method: 'POST', body: { mode: 'clear_all' } });
      } else if (action === 'pend') {
        const raw = (document.getElementById('amt')?.value ?? S.draftAmt).trim();
        if (!/^\d+$/.test(raw)) {
          S.msg = 'Enter a whole number of coins.';
          render(true);
          return;
        }
        const n = Number.parseInt(raw, 10);
        const activeTeam = S.authUser?.role === 'ADMIN' ? findTeam(S.viewTeamId) : S.game?.me;
        const err = validateLocalAmount(activeTeam, n);
        if (err) {
          S.msg = err;
          render(true);
          return;
        }
        S.pending = n;
        render(true);
        return;
      } else if (action === 'cancel') {
        S.pending = null;
        render(true);
        return;
      } else if (action === 'confirm') {
        if (S.isSubmittingInvest || S.pending == null) return;
        const amount = S.pending;
        S.isSubmittingInvest = true;
        render(true);
        try {
          await AppAPI.apiRequest('/api/game/invest', {
            method: 'POST',
            body: {
              amount,
              ...(S.authUser?.role === 'ADMIN' && S.viewTeamId ? { onBehalfOfUserId: S.viewTeamId } : {})
            }
          });
          S.pending = null;
          S.draftAmt = '';
          S.msg = 'ok';
        } catch (investErr) {
          S.pending = null;
          S.isSubmittingInvest = false;
          S.msg = investErr.message;
          await fetchGameState(true);
          return;
        } finally {
          S.isSubmittingInvest = false;
        }
      }

      await fetchGameState(true);
    } catch (err) {
      S.msg = err.message;
      render(true);
    }
  }

  function bindGlobalEvents() {
    document.addEventListener('click', (e) => {
      const lmBtn = e.target.closest('[data-lm]');
      if (lmBtn) {
        S.lm = lmBtn.getAttribute('data-lm');
        S.msg = '';
        render(true);
        return;
      }

      const avBtn = e.target.closest('[data-av]');
      if (avBtn) {
        S.av = avBtn.getAttribute('data-av');
        S.pending = null;
        S.msg = '';
        if (S.av === 'part' && !findTeam(S.viewTeamId)) {
          S.viewTeamId = teamsList()[0]?.id || null;
        }
        render(true);
        return;
      }

      const chipBtn = e.target.closest('[data-chip]');
      if (chipBtn) {
        const val = chipBtn.getAttribute('data-chip');
        S.draftAmt = val;
        const amtInput = document.getElementById('amt');
        if (amtInput) amtInput.value = val;
        return;
      }

      const actEl = e.target.closest('[data-action]');
      if (actEl) {
        handleAction(actEl.getAttribute('data-action'), actEl);
      }
    });

    document.addEventListener('submit', async (e) => {
      if (e.target.id === 'team-login-form') {
        e.preventDefault();
        S.msg = '';
        const teamName = document.getElementById('tn')?.value?.trim() || '';
        const jntu1 = document.getElementById('j1')?.value?.trim().toUpperCase() || '';
        const jntu2 = document.getElementById('j2')?.value?.trim().toUpperCase() || '';
        try {
          const res = await AppAPI.apiRequest('/api/game/team-enter', {
            method: 'POST',
            body: { teamName, jntu1, jntu2 }
          });
          S.authUser = res.user;
          S.av = 'part';
          setupSocket();
          await fetchGameState(true);
        } catch (err) {
          S.msg = err.message;
          render(true);
        }
      } else if (e.target.id === 'admin-login-form') {
        e.preventDefault();
        S.msg = '';
        const password = document.getElementById('pw')?.value || '';
        try {
          const res = await AppAPI.apiRequest('/api/auth/login/admin', {
            method: 'POST',
            body: { password }
          });
          S.authUser = res.user;
          S.av = 'admin';
          setupSocket();
          await fetchGameState(true);
        } catch (err) {
          S.msg = err.message;
          render(true);
        }
      }
    });

    document.addEventListener('input', (e) => {
      if (e.target.id === 'amt') {
        S.draftAmt = e.target.value;
      }
    });

    document.addEventListener('change', async (e) => {
      const target = e.target;

      if (target.id === 'nx') {
        S.selectedNextTeamId = target.value;
        return;
      }
      if (target.id === 'admin-view-team-select') {
        S.viewTeamId = Number(target.value);
        S.pending = null;
        S.msg = '';
        S.draftAmt = '';
        render(true);
        return;
      }

      if (target.hasAttribute('data-toggle')) {
        const key = target.getAttribute('data-toggle');
        try {
          await AppAPI.apiRequest('/api/game/settings', {
            method: 'PUT',
            body: { [key]: target.checked }
          });
          await fetchGameState(true);
        } catch (err) {
          S.msg = err.message;
          render(true);
        }
        return;
      }

      if (target.hasAttribute('data-setting')) {
        const key = target.getAttribute('data-setting');
        const val = key === 'eventTitle' ? target.value.trim() : Number(target.value);
        try {
          await AppAPI.apiRequest('/api/game/settings', {
            method: 'PUT',
            body: { [key]: val }
          });
          S.pendingRenderAfterEdit = false;
          await fetchGameState(true);
        } catch (err) {
          S.msg = err.message;
          render(true);
        }
        return;
      }

      if (target.hasAttribute('data-team-edit')) {
        const field = target.getAttribute('data-team-edit');
        const teamId = Number(target.getAttribute('data-team-id'));
        const val = field === 'bal' ? Number(target.value) : target.value.trim();
        try {
          await AppAPI.apiRequest(`/api/game/teams/${teamId}`, {
            method: 'PATCH',
            body: { [field]: val }
          });
          S.pendingRenderAfterEdit = false;
          await fetchGameState(true);
        } catch (err) {
          S.msg = err.message;
          render(true);
        }
      }
    });

    document.addEventListener('focusout', () => {
      if (S.pendingRenderAfterEdit && !isUserEditingOrConfirming()) {
        S.pendingRenderAfterEdit = false;
        render(true);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && S.authUser) {
        fetchGameState();
      }
    });
    global.addEventListener('online', () => {
      if (S.authUser) fetchGameState();
    });
  }

  setInterval(() => {
    const c = S.game?.current;
    if (!c || c.phase !== 'auction') return;

    const r = remMs();
    if (!c.paused && r <= 0 && S.autoCloseTriggeredForId !== c.id) {
      S.autoCloseTriggeredForId = c.id;
      setTimeout(() => fetchGameState(), 500);
    }

    const hot = r <= 10000 && !c.paused;
    const total = Math.max(1000, Number(c.totalMs || 60000));
    const fr = Math.min(1, Math.max(0, r / total));

    document.querySelectorAll('[data-t]').forEach((el) => {
      el.textContent = fmt(r);
      el.classList.toggle('hot', hot);
    });
    document.querySelectorAll('[data-ring]').forEach((el) => {
      el.setAttribute('stroke-dashoffset', String(CIRC * (1 - fr)));
      el.classList.toggle('hot', hot);
    });
  }, 250);

  document.addEventListener('DOMContentLoaded', () => {
    bindGlobalEvents();
    checkSession();
  });
})(window);
