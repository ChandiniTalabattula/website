'use strict';

/**
 * Lightweight in-memory PostgreSQL Pool adapter used ONLY inside tests/apiAndSocket.test.js
 * when verifying Express REST routes, JWT auth, RBAC, and Socket.IO broadcasts without a running PG daemon.
 */

function createInMemoryPgPool() {
  const state = {
    seq: {
      users: 1,
      wallets: 1,
      presentations: 1,
      presentation_sessions: 1,
      investments: 1,
      wallet_transactions: 1,
      presentation_distributions: 1,
      results: 1,
      audit_logs: 1
    },
    users: [],
    participant_profiles: [],
    wallets: [],
    presentations: [],
    presentation_sessions: [],
    investments: [],
    wallet_transactions: [],
    presentation_distributions: [],
    results: [],
    audit_logs: [],
    event_settings: {
      id: 1,
      event_title: 'Annual Innovation Pitch & Virtual Investment Showcase',
      event_description: 'Test event',
      event_status: 'UPCOMING',
      starting_coins: 1000,
      min_investment: 100,
      default_duration_seconds: 180,
      default_understanding_seconds: 30,
      invest_open_during_active: true,
      invest_open_during_understanding: true,
      auto_approve_registration: false,
      min_teams_to_back: 4,
      registration_open: true,
      show_leaderboard: true,
      active_presentation_id: null,
      final_results_published: false,
      final_results_published_at: null,
      final_results_published_by: null,
      updated_at: new Date()
    }
  };

  let txLock = Promise.resolve();

  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  async function executeQuery(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (q === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rows: [] };

    // event_settings queries
    if (
      q.startsWith('SELECT') &&
      q.includes('FROM event_settings WHERE id = 1') &&
      !q.includes('FROM presentations')
    ) {
      const s = state.event_settings;
      return {
        rows: [
          {
            ...s,
            eventTitle: s.event_title,
            eventDescription: s.event_description,
            eventStatus: s.event_status,
            startingCoins: s.starting_coins,
            minInvestment: s.min_investment,
            defaultDurationSeconds: s.default_duration_seconds,
            defaultUnderstandingSeconds: s.default_understanding_seconds,
            investOpenDuringActive: s.invest_open_during_active,
            investOpenDuringUnderstanding: s.invest_open_during_understanding,
            autoApproveRegistration: s.auto_approve_registration,
            minTeamsToBack: s.min_teams_to_back,
            registrationOpen: s.registration_open,
            showLeaderboard: s.show_leaderboard,
            activePresentationId: s.active_presentation_id,
            finalResultsPublished: s.final_results_published,
            finalResultsPublishedAt: s.final_results_published_at,
            updatedAt: s.updated_at
          }
        ]
      };
    }

    if (q.startsWith('UPDATE event_settings SET event_title = $1')) {
      Object.assign(state.event_settings, {
        event_title: params[0],
        event_description: params[1],
        auto_approve_registration: params[2],
        invest_open_during_active: params[3],
        invest_open_during_understanding: params[4],
        default_duration_seconds: params[5],
        default_understanding_seconds: params[6],
        updated_at: new Date()
      });
      return { rows: [] };
    }

    if (q.startsWith('UPDATE event_settings SET active_presentation_id = COALESCE')) {
      if (!state.event_settings.active_presentation_id) {
        state.event_settings.active_presentation_id = params[0];
      }
      return { rows: [] };
    }

    if (q.startsWith("UPDATE event_settings SET event_status = 'LIVE', active_presentation_id = $1")) {
      state.event_settings.event_status = 'LIVE';
      state.event_settings.active_presentation_id = params[0];
      return { rows: [] };
    }

    if (q.startsWith('UPDATE event_settings SET active_presentation_id = $1, event_status = $2')) {
      state.event_settings.active_presentation_id = params[0];
      state.event_settings.event_status = params[1];
      return { rows: [] };
    }

    if (q.startsWith("UPDATE event_settings SET event_status = 'COMPLETED', final_results_published = TRUE")) {
      state.event_settings.event_status = 'COMPLETED';
      state.event_settings.final_results_published = true;
      state.event_settings.final_results_published_at = new Date();
      state.event_settings.final_results_published_by = params[0];
      return { rows: [{ final_results_published_at: state.event_settings.final_results_published_at }] };
    }

    // Counts snapshot
    if (q.includes('AS "totalParticipants"') && q.includes('AS "completedPresentations"')) {
      const participants = state.users.filter((u) => u.role === 'PARTICIPANT');
      return {
        rows: [
          {
            totalParticipants: participants.length,
            activeParticipants: participants.filter((u) => u.account_status === 'ACTIVE').length,
            pendingParticipants: participants.filter((u) => u.account_status === 'PENDING').length,
            totalPresentations: state.presentations.length,
            completedPresentations: state.presentations.filter((p) => p.status === 'COMPLETED').length
          }
        ]
      };
    }

    // Users queries
    if (q.includes('FROM users u LEFT JOIN wallets w ON w.user_id = u.id') && q.includes('WHERE u.id = $1')) {
      const u = state.users.find((x) => x.id === params[0]);
      if (!u) return { rows: [] };
      const w = state.wallets.find((x) => x.user_id === u.id) || {};
      const pp = state.participant_profiles.find((x) => x.user_id === u.id) || {};
      return {
        rows: [
          {
            id: u.id,
            participantId: u.participant_id,
            fullName: u.full_name,
            email: u.email,
            role: u.role,
            accountStatus: u.account_status,
            createdAt: u.created_at,
            initialBalance: w.initial_balance ?? null,
            currentBalance: w.current_balance ?? null,
            department: pp.department || '',
            collegeRollNo: pp.college_roll_no || '',
            registrationSource: pp.registration_source || null
          }
        ]
      };
    }

    if (q.startsWith('SELECT id, participant_id, email FROM users WHERE UPPER(participant_id)')) {
      const pid = String(params[0]).toUpperCase();
      const email = String(params[1]).toLowerCase();
      const dup = state.users.find(
        (u) => (u.participant_id && u.participant_id.toUpperCase() === pid) || u.email.toLowerCase() === email
      );
      return { rows: dup ? [dup] : [] };
    }

    if (q.startsWith('INSERT INTO users (participant_id, full_name, email, password_hash, role, account_status)')) {
      const [participant_id, full_name, email, password_hash, role, account_status] = params;
      if (role === 'ADMIN' && state.users.filter((u) => u.role === 'ADMIN').length >= 2) {
        throw new Error('Maximum of 2 administrator accounts is allowed');
      }
      const user = {
        id: state.seq.users++,
        participant_id,
        full_name,
        email,
        password_hash,
        role,
        account_status,
        created_at: new Date(),
        updated_at: new Date()
      };
      state.users.push(user);
      return { rows: [{ id: user.id }] };
    }

    if (q.startsWith('INSERT INTO participant_profiles')) {
      state.participant_profiles.push({
        user_id: params[0],
        department: params[1] || '',
        college_roll_no: params[2] || '',
        phone: params[3] || '',
        registration_source: q.includes("'SELF'") ? 'SELF' : 'ADMIN',
        approved_by: q.includes("'ADMIN'") ? params[4] : null,
        approved_at: q.includes("'ADMIN'") ? params[5] : params[4]
      });
      return { rows: [] };
    }

    if (q.startsWith('INSERT INTO wallets (user_id, initial_balance, current_balance)')) {
      const wallet = {
        id: state.seq.wallets++,
        user_id: params[0],
        initial_balance: params[1],
        current_balance: params[1],
        updated_at: new Date()
      };
      state.wallets.push(wallet);
      return { rows: [{ id: wallet.id }] };
    }

    if (q.startsWith('INSERT INTO wallet_transactions')) {
      state.wallet_transactions.push({
        id: state.seq.wallet_transactions++,
        wallet_id: params[0],
        transaction_type: params[1],
        amount: params[2],
        balance_before: params[3],
        balance_after: params[4],
        reference_type: q.includes("'REGISTRATION'")
          ? 'REGISTRATION'
          : q.includes("'INVESTMENT'")
          ? 'INVESTMENT'
          : 'DISTRIBUTION',
        reference_id: params[5],
        description: params[6] || '',
        created_at: new Date()
      });
      return { rows: [] };
    }

    if (q.includes('FROM users WHERE role = $1 AND (UPPER(participant_id) = UPPER($2)')) {
      const ident = String(params[1]).trim();
      const u = state.users.find(
        (x) =>
          x.role === params[0] &&
          ((x.participant_id && x.participant_id.toUpperCase() === ident.toUpperCase()) ||
            x.email.toLowerCase() === ident.toLowerCase())
      );
      return {
        rows: u
          ? [
              {
                id: u.id,
                participantId: u.participant_id,
                fullName: u.full_name,
                email: u.email,
                passwordHash: u.password_hash,
                role: u.role,
                accountStatus: u.account_status
              }
            ]
          : []
      };
    }

    if (q.includes('FROM users WHERE role = $1 AND LOWER(email) = LOWER($2)')) {
      const email = String(params[1]).toLowerCase();
      const u = state.users.find((x) => x.role === params[0] && x.email.toLowerCase() === email);
      return {
        rows: u
          ? [
              {
                id: u.id,
                participantId: u.participant_id,
                fullName: u.full_name,
                email: u.email,
                passwordHash: u.password_hash,
                role: u.role,
                accountStatus: u.account_status
              }
            ]
          : []
      };
    }

    if (q.includes('FROM users WHERE role = $1 AND account_status = $2')) {
      const matches = state.users
        .filter((x) => x.role === params[0] && x.account_status === params[1])
        .sort((a, b) => a.id - b.id)
        .slice(0, 2)
        .map((u) => ({
          id: u.id,
          participantId: u.participant_id,
          fullName: u.full_name,
          email: u.email,
          passwordHash: u.password_hash,
          role: u.role,
          accountStatus: u.account_status
        }));
      return { rows: matches };
    }

    if (q === 'SELECT id, participant_id, role, account_status FROM users WHERE id = $1 FOR UPDATE') {
      const u = state.users.find((x) => x.id === params[0]);
      return { rows: u ? [u] : [] };
    }

    if (q === 'SELECT id, participant_id, full_name, role, account_status FROM users WHERE id = $1') {
      const u = state.users.find((x) => x.id === params[0]);
      return { rows: u ? [u] : [] };
    }

    if (q === 'SELECT id, participant_id, role, account_status FROM users WHERE id = $1') {
      const u = state.users.find((x) => x.id === params[0]);
      return { rows: u ? [u] : [] };
    }

    if (q === 'SELECT account_status FROM users WHERE id = $1') {
      const u = state.users.find((x) => x.id === params[0]);
      return { rows: u ? [u] : [] };
    }

    if (
      q === 'SELECT id, initial_balance, current_balance FROM wallets WHERE user_id = $1 FOR UPDATE' ||
      q === 'SELECT id, current_balance FROM wallets WHERE user_id = $1 FOR UPDATE'
    ) {
      const w = state.wallets.find((x) => x.user_id === params[0]);
      return { rows: w ? [w] : [] };
    }

    if (q.startsWith('UPDATE wallets SET initial_balance = $1, current_balance = $1')) {
      const w = state.wallets.find((x) => x.id === params[1]);
      if (w) {
        w.initial_balance = params[0];
        w.current_balance = params[0];
      }
      return { rows: [] };
    }

    if (q.startsWith('UPDATE users SET account_status = $1')) {
      const u = state.users.find((x) => x.id === params[1]);
      if (u) u.account_status = params[0];
      return { rows: [] };
    }

    if (q.startsWith('UPDATE participant_profiles SET approved_by = $1')) {
      const pp = state.participant_profiles.find((x) => x.user_id === params[1]);
      if (pp) {
        pp.approved_by = params[0];
        pp.approved_at = new Date();
      }
      return { rows: [] };
    }

    if (q.startsWith('INSERT INTO audit_logs')) {
      state.audit_logs.push({
        id: state.seq.audit_logs++,
        administrator_id: params[0],
        action: params[1],
        entity_type: params[2],
        entity_id: params[3],
        details: JSON.parse(params[4]),
        created_at: new Date()
      });
      return { rows: [] };
    }

    // Presentations CRUD & State Machine
    if (q.startsWith('INSERT INTO presentations')) {
      if (state.presentations.some((p) => p.presenter_id === params[0] || p.presentation_order === params[3])) {
        const err = new Error('duplicate');
        err.code = '23505';
        throw err;
      }
      const p = {
        id: state.seq.presentations++,
        presenter_id: params[0],
        title: params[1],
        description: params[2],
        presentation_order: params[3],
        duration_seconds: params[4],
        understanding_period_seconds: params[5],
        status: 'WAITING',
        paused_from_status: null,
        remaining_seconds_when_paused: null,
        created_at: new Date(),
        updated_at: new Date()
      };
      state.presentations.push(p);
      return { rows: [{ id: p.id }] };
    }

    if (q.startsWith("INSERT INTO presentation_sessions (presentation_id, status) VALUES ($1, 'WAITING')")) {
      state.presentation_sessions.push({
        id: state.seq.presentation_sessions++,
        presentation_id: params[0],
        started_at: null,
        understanding_started_at: null,
        paused_at: null,
        ended_at: null,
        deadline: null,
        status: 'WAITING',
        updated_at: new Date()
      });
      return { rows: [] };
    }

    if (q.includes('FROM presentations p JOIN users u ON u.id = p.presenter_id') && q.includes('WHERE p.id = $1')) {
      const p = state.presentations.find((x) => x.id === params[0]);
      if (!p) return { rows: [] };
      return { rows: [buildJoinedPresentation(p)] };
    }

    if (q.includes('FROM presentations p JOIN users u ON u.id = p.presenter_id') && q.includes("WHERE p.status IN ('ACTIVE'")) {
      const p = state.presentations.find((x) =>
        ['ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED'].includes(x.status) ||
        x.id === state.event_settings.active_presentation_id
      );
      return { rows: p ? [buildJoinedPresentation(p)] : [] };
    }

    if (q.includes('FROM presentations p JOIN users u ON u.id = p.presenter_id') && q.includes("WHERE p.status = 'WAITING'")) {
      const p = [...state.presentations]
        .filter((x) => x.status === 'WAITING')
        .sort((a, b) => a.presentation_order - b.presentation_order)[0];
      return { rows: p ? [buildJoinedPresentation(p)] : [] };
    }

    if (q.includes('FROM presentations p JOIN users u ON u.id = p.presenter_id') && q.includes('LEFT JOIN presentation_distributions pd')) {
      const rows = [...state.presentations]
        .sort((a, b) => a.presentation_order - b.presentation_order)
        .map((p) => {
          const invs = state.investments.filter((i) => i.presentation_id === p.id);
          const dist = state.presentation_distributions.find((d) => d.presentation_id === p.id);
          return {
            ...buildJoinedPresentation(p),
            totalInvested: invs.reduce((s, i) => s + i.amount, 0),
            investorCount: invs.length,
            presenterShare: dist ? dist.presenter_share : null,
            investorPool: dist ? dist.investor_pool : null,
            investorPoolDistributed: dist ? dist.investor_pool_distributed : null,
            settledAt: dist ? dist.settled_at : null
          };
        });
      return { rows };
    }

    if (q.startsWith("SELECT id, title, status FROM presentations WHERE status IN ('ACTIVE'")) {
      const found = state.presentations.filter((p) =>
        ['ACTIVE', 'UNDERSTANDING', 'PAUSED', 'INVESTMENT_CLOSED'].includes(p.status)
      );
      return { rows: found };
    }

    if (q === 'SELECT * FROM presentations WHERE id = $1 FOR UPDATE') {
      const p = state.presentations.find((x) => x.id === params[0]);
      return { rows: p ? [p] : [] };
    }

    if (q.includes('FROM presentations p LEFT JOIN presentation_sessions ps') && q.includes('WHERE p.id = $1')) {
      const p = state.presentations.find((x) => x.id === params[0]);
      if (!p) return { rows: [] };
      const ps = state.presentation_sessions.find((x) => x.presentation_id === p.id) || {};
      return { rows: [{ ...p, deadline: ps.deadline || null }] };
    }

    if (q.startsWith('SELECT id, title, presentation_order, status FROM presentations WHERE presentation_order < $1')) {
      const incomplete = state.presentations
        .filter((p) => p.presentation_order < params[0] && p.status !== 'COMPLETED')
        .sort((a, b) => a.presentation_order - b.presentation_order);
      return { rows: incomplete.slice(0, 1) };
    }

    if (q.startsWith("UPDATE presentations SET status = 'ACTIVE'")) {
      const p = state.presentations.find((x) => x.id === params[0]);
      if (p) {
        p.status = 'ACTIVE';
        p.paused_from_status = null;
        p.remaining_seconds_when_paused = null;
      }
      return { rows: [] };
    }

    if (q.startsWith('INSERT INTO presentation_sessions (presentation_id, started_at')) {
      const ps = state.presentation_sessions.find((x) => x.presentation_id === params[0]);
      const deadline = new Date(Date.now() + params[1] * 1000);
      if (ps) {
        ps.started_at = new Date();
        ps.deadline = deadline;
        ps.status = 'ACTIVE';
      }
      return { rows: [] };
    }

    if (q.startsWith("UPDATE presentations SET status = 'PAUSED'")) {
      const p = state.presentations.find((x) => x.id === params[2]);
      if (p) {
        p.status = 'PAUSED';
        p.paused_from_status = params[0];
        p.remaining_seconds_when_paused = params[1];
      }
      return { rows: [] };
    }

    if (q.startsWith("UPDATE presentation_sessions SET paused_at = NOW(), deadline = NULL, status = 'PAUSED'")) {
      const ps = state.presentation_sessions.find((x) => x.presentation_id === params[0]);
      if (ps) {
        ps.paused_at = new Date();
        ps.deadline = null;
        ps.status = 'PAUSED';
      }
      return { rows: [] };
    }

    if (q.startsWith('UPDATE presentations SET status = $1, paused_from_status = NULL')) {
      const p = state.presentations.find((x) => x.id === params[1]);
      if (p) {
        p.status = params[0];
        p.paused_from_status = null;
        p.remaining_seconds_when_paused = null;
      }
      return { rows: [] };
    }

    if (q.startsWith("UPDATE presentation_sessions SET paused_at = NULL, deadline = NOW() + ($1 * INTERVAL '1 second')")) {
      const ps = state.presentation_sessions.find((x) => x.presentation_id === params[2]);
      if (ps) {
        ps.paused_at = null;
        ps.deadline = new Date(Date.now() + params[0] * 1000);
        ps.status = params[1];
      }
      return { rows: [] };
    }

    if (q.startsWith("UPDATE presentations SET status = 'INVESTMENT_CLOSED'")) {
      const p = state.presentations.find((x) => x.id === params[0]);
      if (p) {
        p.status = 'INVESTMENT_CLOSED';
        p.paused_from_status = null;
        p.remaining_seconds_when_paused = null;
      }
      return { rows: [] };
    }

    if (q.startsWith("UPDATE presentation_sessions SET ended_at = NOW(), paused_at = NULL, deadline = NULL, status = 'INVESTMENT_CLOSED'")) {
      const ps = state.presentation_sessions.find((x) => x.presentation_id === params[0]);
      if (ps) {
        ps.ended_at = new Date();
        ps.deadline = null;
        ps.status = 'INVESTMENT_CLOSED';
      }
      return { rows: [] };
    }

    if (q.includes('FROM wallets w WHERE w.user_id = $1')) {
      const w = state.wallets.find((x) => x.user_id === params[0]);
      return {
        rows: w
          ? [
              {
                id: w.id,
                userId: w.user_id,
                initialBalance: w.initial_balance,
                currentBalance: w.current_balance,
                updatedAt: w.updated_at
              }
            ]
          : []
      };
    }

    if (q.includes('FROM wallet_transactions WHERE wallet_id = $1')) {
      return {
        rows: state.wallet_transactions
          .filter((t) => t.wallet_id === params[0])
          .reverse()
          .map((t) => ({
            id: t.id,
            transactionType: t.transaction_type,
            amount: t.amount,
            balanceBefore: t.balance_before,
            balanceAfter: t.balance_after,
            referenceType: t.reference_type,
            referenceId: t.reference_id,
            description: t.description,
            createdAt: t.created_at
          }))
      };
    }

    // Investment submission queries
    if (q.includes('FROM presentations p JOIN users pres ON pres.id = p.presenter_id') && q.includes('deadlineOpen')) {
      const p = q.includes("WHERE p.status IN ('ACTIVE', 'UNDERSTANDING')")
        ? state.presentations.find((x) => x.status === 'ACTIVE' || x.status === 'UNDERSTANDING')
        : state.presentations.find((x) => x.id === params[0]);
      if (!p) return { rows: [] };
      const presUser = state.users.find((u) => u.id === p.presenter_id);
      const ps = state.presentation_sessions.find((x) => x.presentation_id === p.id) || {};
      const deadlineOpen = ps.deadline ? new Date(ps.deadline).getTime() > Date.now() : false;
      return {
        rows: [
          {
            ...p,
            deadline: ps.deadline || null,
            deadlineOpen,
            presenterParticipantId: presUser.participant_id,
            presenterName: presUser.full_name
          }
        ]
      };
    }

    if (q === 'SELECT COUNT(*)::INTEGER AS cnt FROM investments WHERE participant_id = $1') {
      const cnt = state.investments.filter((i) => i.participant_id === params[0]).length;
      return { rows: [{ cnt }] };
    }

    if (q.startsWith('SELECT id FROM investments WHERE participant_id = $1')) {
      const inv = state.investments.find(
        (i) => i.participant_id === params[0] && (i.presentation_id === params[1] || i.presenter_id === params[2])
      );
      return { rows: inv ? [{ id: inv.id }] : [] };
    }

    if (q.startsWith('UPDATE wallets SET current_balance = $1, updated_at = NOW() WHERE id = $2')) {
      const w = state.wallets.find((x) => x.id === params[1]);
      if (w) w.current_balance = params[0];
      return { rows: [] };
    }

    if (q.startsWith('INSERT INTO investments (participant_id, presentation_id, presenter_id, amount, status)')) {
      if (params[0] === params[2]) {
        const err = new Error('chk_no_self_investment');
        err.code = '23514';
        throw err;
      }
      if (
        state.investments.some(
          (i) =>
            (i.participant_id === params[0] && i.presentation_id === params[1]) ||
            (i.participant_id === params[0] && i.presenter_id === params[2])
        )
      ) {
        const err = new Error('uq_investment_participant_presentation');
        err.code = '23505';
        throw err;
      }
      const inv = {
        id: state.seq.investments++,
        participant_id: params[0],
        presentation_id: params[1],
        presenter_id: params[2],
        amount: params[3],
        status: params[4],
        reward_amount: 0,
        created_at: new Date()
      };
      state.investments.push(inv);
      return { rows: [{ id: inv.id, amount: inv.amount, status: inv.status, createdAt: inv.created_at }] };
    }

    if (
      q.includes('WHERE presentation_id = $1') &&
      (q.includes('AS "totalInvested"') || q.includes('AS "pot"'))
    ) {
      const list = state.investments.filter((i) => i.presentation_id === params[0]);
      const sum = list.reduce((s, i) => s + i.amount, 0);
      return {
        rows: [{ totalInvested: sum, pot: sum, investorCount: list.length }]
      };
    }

    // Distribution settlement
    if (q === 'SELECT id FROM presentation_distributions WHERE presentation_id = $1') {
      const found = state.presentation_distributions.filter((d) => d.presentation_id === params[0]);
      return { rows: found };
    }

    if (q.includes('FROM investments i JOIN users u ON u.id = i.participant_id WHERE i.presentation_id = $1')) {
      const list = state.investments
        .filter((i) => i.presentation_id === params[0])
        .map((i) => {
          const u = state.users.find((x) => x.id === i.participant_id);
          return { ...i, participant_code: u.participant_id, full_name: u.full_name };
        });
      return { rows: list };
    }

    if (q.includes('FROM wallets WHERE user_id = ANY($1::INTEGER[])')) {
      const ids = new Set(params[0]);
      return { rows: state.wallets.filter((w) => ids.has(w.user_id)).sort((a, b) => a.id - b.id) };
    }

    if (q.startsWith('UPDATE investments SET status = $1, reward_amount = $2 WHERE id = $3')) {
      const inv = state.investments.find((i) => i.id === params[2]);
      if (inv) {
        inv.status = params[0];
        inv.reward_amount = params[1];
      }
      return { rows: [] };
    }

    if (q.startsWith('INSERT INTO presentation_distributions')) {
      state.presentation_distributions.push({
        id: state.seq.presentation_distributions++,
        presentation_id: params[0],
        presenter_id: params[1],
        total_invested: params[2],
        presenter_share: params[3],
        investor_pool: params[4],
        investor_pool_distributed: params[5],
        unallocated_dust: params[6],
        settled_by: params[7],
        settled_at: new Date()
      });
      return { rows: [] };
    }

    if (q.startsWith("UPDATE presentations SET status = 'COMPLETED'")) {
      const p = state.presentations.find((x) => x.id === params[0]);
      if (p) p.status = 'COMPLETED';
      return { rows: [] };
    }

    if (q.startsWith("UPDATE presentation_sessions SET status = 'COMPLETED'")) {
      const ps = state.presentation_sessions.find((x) => x.presentation_id === params[0]);
      if (ps) ps.status = 'COMPLETED';
      return { rows: [] };
    }

    if (q.startsWith("SELECT id FROM presentations WHERE status = 'WAITING'")) {
      const next = [...state.presentations]
        .filter((p) => p.status === 'WAITING')
        .sort((a, b) => a.presentation_order - b.presentation_order)[0];
      return { rows: next ? [{ id: next.id }] : [] };
    }

    // Dashboard & Results queries
    if (q.includes('FROM investments i JOIN presentations p ON p.id = i.presentation_id JOIN users inv')) {
      let list = [...state.investments];
      let pIdx = 0;
      if (q.includes('WHERE i.presentation_id = $1')) {
        const targetPresId = params[pIdx++];
        list = list.filter((i) => i.presentation_id === targetPresId);
      }
      if (q.includes('ILIKE')) {
        const needle = String(params[pIdx] || '').replace(/%/g, '').toLowerCase();
        list = list.filter((i) => {
          const invUser = state.users.find((x) => x.id === i.participant_id) || {};
          const presUser = state.users.find((x) => x.id === i.presenter_id) || {};
          return (
            (invUser.participant_id || '').toLowerCase().includes(needle) ||
            (invUser.full_name || '').toLowerCase().includes(needle) ||
            (presUser.participant_id || '').toLowerCase().includes(needle) ||
            (presUser.full_name || '').toLowerCase().includes(needle)
          );
        });
      }
      return {
        rows: list.reverse().map((i) => {
          const p = state.presentations.find((x) => x.id === i.presentation_id);
          const invUser = state.users.find((x) => x.id === i.participant_id);
          const presUser = state.users.find((x) => x.id === i.presenter_id);
          return {
            id: i.id,
            presentationId: i.presentation_id,
            presentationTitle: p.title,
            investorParticipantId: invUser.participant_id,
            investorName: invUser.full_name,
            presenterParticipantId: presUser.participant_id,
            presenterName: presUser.full_name,
            amount: i.amount,
            status: i.status,
            rewardAmount: i.reward_amount,
            createdAt: i.created_at
          };
        })
      };
    }

    if (q.includes('FROM investments i JOIN presentations p') && q.includes('WHERE i.participant_id = $1')) {
      return {
        rows: state.investments
          .filter((i) => i.participant_id === params[0])
          .map((i) => {
            const p = state.presentations.find((x) => x.id === i.presentation_id);
            const pres = state.users.find((x) => x.id === i.presenter_id);
            return {
              id: i.id,
              presentationId: i.presentation_id,
              presentationTitle: p.title,
              presentationOrder: p.presentation_order,
              presenterParticipantId: pres.participant_id,
              presenterName: pres.full_name,
              amount: i.amount,
              status: i.status,
              rewardAmount: i.reward_amount,
              createdAt: i.created_at
            };
          })
      };
    }

    if (q.includes('FROM wallet_transactions wt JOIN wallets w')) {
      const w = state.wallets.find((x) => x.user_id === params[0]);
      if (!w) return { rows: [] };
      return {
        rows: state.wallet_transactions
          .filter((t) => t.wallet_id === w.id)
          .reverse()
          .map((t) => ({
            id: t.id,
            transactionType: t.transaction_type,
            amount: t.amount,
            balanceBefore: t.balance_before,
            balanceAfter: t.balance_after,
            description: t.description,
            createdAt: t.created_at
          }))
      };
    }

    if (q.includes('COALESCE(SUM(reward_amount), 0)::INTEGER AS "totalRewards"')) {
      const list = state.investments.filter((i) => i.participant_id === params[0]);
      return {
        rows: [
          {
            totalInvested: list.reduce((s, i) => s + i.amount, 0),
            totalRewards: list.reduce((s, i) => s + i.reward_amount, 0),
            investmentCount: list.length
          }
        ]
      };
    }

    if (q.startsWith('SELECT COUNT(*)::INTEGER AS total, COUNT(*) FILTER')) {
      return {
        rows: [
          {
            total: state.presentations.length,
            completed: state.presentations.filter((p) => p.status === 'COMPLETED').length
          }
        ]
      };
    }

    if (q.includes('FROM users u LEFT JOIN wallets w ON w.user_id = u.id LEFT JOIN investments i')) {
      return {
        rows: state.users
          .filter((u) => u.role === 'PARTICIPANT')
          .map((u) => {
            const w = state.wallets.find((x) => x.user_id === u.id) || {};
            const invs = state.investments.filter((i) => i.participant_id === u.id);
            return {
              userId: u.id,
              participantId: u.participant_id,
              fullName: u.full_name,
              accountStatus: u.account_status,
              remainingBalance: w.current_balance || 0,
              totalInvested: invs.reduce((s, i) => s + i.amount, 0),
              investmentCount: invs.length
            };
          })
      };
    }

    if (q === 'DELETE FROM results') {
      state.results = [];
      return { rows: [] };
    }

    if (q.startsWith('INSERT INTO results')) {
      state.results.push({
        id: state.seq.results++,
        rank: params[0],
        user_id: params[1],
        participant_id: params[2],
        full_name: params[3],
        remaining_balance: params[4],
        total_invested: params[5],
        investment_count: params[6],
        published_at: new Date()
      });
      return { rows: [] };
    }

    if (q.includes('FROM results ORDER BY rank ASC')) {
      return {
        rows: state.results.map((r) => ({
          rank: r.rank,
          participantId: r.participant_id,
          fullName: r.full_name,
          remainingBalance: r.remaining_balance,
          totalInvested: r.total_invested,
          investmentCount: r.investment_count,
          publishedAt: r.published_at
        }))
      };
    }

    if (q.startsWith('SELECT final_results_published, final_results_published_at, event_status FROM event_settings')) {
      const s = state.event_settings;
      return { rows: [{ ...s }] };
    }

    throw new Error(`Unhandled test SQL query: ${q}`);
  }

  function buildJoinedPresentation(p) {
    const u = state.users.find((x) => x.id === p.presenter_id);
    const ps = state.presentation_sessions.find((x) => x.presentation_id === p.id) || {};
    return {
      id: p.id,
      presenterUserId: p.presenter_id,
      presenterParticipantId: u.participant_id,
      presenterName: u.full_name,
      presenterAccountStatus: u.account_status,
      title: p.title,
      description: p.description,
      presentationOrder: p.presentation_order,
      durationSeconds: p.duration_seconds,
      understandingPeriodSeconds: p.understanding_period_seconds,
      status: p.status,
      pausedFromStatus: p.paused_from_status,
      remainingSecondsWhenPaused: p.remaining_seconds_when_paused,
      startedAt: ps.started_at || null,
      understandingStartedAt: ps.understanding_started_at || null,
      pausedAt: ps.paused_at || null,
      endedAt: ps.ended_at || null,
      deadline: ps.deadline || null
    };
  }

  return {
    state,
    query: (sql, params) => executeQuery(sql, params),
    connect: async () => {
      // Serialize concurrent transactions cleanly just like PostgreSQL row-level locks!
      let releaseLock;
      const prevLock = txLock;
      txLock = new Promise((resolve) => {
        releaseLock = resolve;
      });
      await prevLock;

      let snapshot = null;
      return {
        query: async (sql, params) => {
          const trimmed = sql.trim().toUpperCase();
          if (trimmed === 'BEGIN') {
            snapshot = clone(state);
            return { rows: [] };
          }
          if (trimmed === 'ROLLBACK') {
            if (snapshot) {
              Object.keys(snapshot).forEach((k) => {
                state[k] = snapshot[k];
              });
            }
            return { rows: [] };
          }
          return executeQuery(sql, params);
        },
        release: () => {
          releaseLock();
        }
      };
    },
    end: async () => {}
  };
}

module.exports = { createInMemoryPgPool };
