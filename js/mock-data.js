/* ==========================================================================
   MOCK DATA & LOCAL STORAGE STATE MANAGER
   IMPORTANT: localStorage is ONLY for frontend demonstration.
   Do NOT use localStorage for production balances, auth, or transactions.
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_KEY = 'venture_stage_demo_state_v1';
  const SESSION_KEY = 'venture_stage_demo_session_v1';

  const INITIAL_COINS = 1000;
  const MIN_INVESTMENT = 100;
  const ADDITIONAL_WINDOW_SECONDS = 30;

  // Exactly two planned administrator accounts (Mock demo credentials only)
  const MOCK_ADMINS = [
    {
      id: 'ADMIN-01',
      email: 'admin1@event.local',
      name: 'Elena Vance (Lead Coordinator)',
      password: 'Admin@123'
    },
    {
      id: 'ADMIN-02',
      email: 'admin2@event.local',
      name: 'Marcus Sterling (Event Auditor)',
      password: 'Admin@456'
    }
  ];

  // 20 realistic mock participants
  const PARTICIPANT_NAMES = [
    'Aarav Sharma', 'Priya Nair', 'Rohan Verma', 'Ananya Patel', 'Kabir Mehta',
    'Sneha Kulkarni', 'Vikram Joshi', 'Meera Iyer', 'Aditya Rao', 'Divya Menon',
    'Siddharth Kapoor', 'Kavya Reddy', 'Nikhil Bansal', 'Ishita Chatterjee', 'Arjun Malhotra',
    'Pooja Deshmukh', 'Rahul Saxena', 'Tanvi Bhat', 'Karan Singhania', 'Neha Agarwal'
  ];

  const PRESENTATION_STATUS = {
    WAITING: 'Waiting for Presentation',
    RUNNING: 'Presentation Running',
    ADDITIONAL_30S: 'Additional 30 Seconds',
    CLOSED: 'Investment Closed',
    PUBLISHED: 'Results Published'
  };

  function createInitialParticipants() {
    return PARTICIPANT_NAMES.map((name, index) => {
      const id = 'P' + String(index + 1).padStart(2, '0');
      return {
        id: id,
        name: name,
        password: 'demo123',
        initialCoins: INITIAL_COINS,
        currentBalance: INITIAL_COINS,
        totalInvested: 0,
        totalRewardsReceived: 0,
        totalPresenterEarnings: 0,
        investmentCount: 0,
        registrationStatus: 'Registered',
        status: 'Waiting' // 'Waiting' | 'Presenting' | 'Completed'
      };
    });
  }

  function createInitialState() {
    return {
      eventName: 'Annual Innovation Pitch & Investment Showcase',
      participants: createInitialParticipants(),
      presentation: {
        currentPresenterId: 'P01',
        status: PRESENTATION_STATUS.WAITING,
        startedAt: null,
        additionalWindowEndsAt: null,
        closedAt: null,
        lastDistribution: null
      },
      // Private/transactional record of all confirmed investments
      // Note: Once confirmed, investments cannot be edited or deleted.
      investments: [],
      // History of published presentation distributions
      distributions: [],
      finalResultsPublished: false,
      finalResultsPublishedAt: null
    };
  }

  function loadState() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const fresh = createInitialState();
        saveState(fresh);
        return fresh;
      }
      return JSON.parse(raw);
    } catch (err) {
      console.error('Failed to read mock state:', err);
      return createInitialState();
    }
  }

  function saveState(state) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('Failed to save mock state:', err);
    }
  }

  function resetState() {
    const fresh = createInitialState();
    saveState(fresh);
    return fresh;
  }

  function getSession() {
    try {
      const raw = global.sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function setSession(sessionObj) {
    try {
      global.sessionStorage.setItem(SESSION_KEY, JSON.stringify(sessionObj));
    } catch (err) {
      console.error('Failed to save demo session:', err);
    }
  }

  function clearSession() {
    try {
      global.sessionStorage.removeItem(SESSION_KEY);
    } catch (err) {
      console.error('Failed to clear demo session:', err);
    }
  }

  global.MockData = {
    STORAGE_KEY,
    INITIAL_COINS,
    MIN_INVESTMENT,
    ADDITIONAL_WINDOW_SECONDS,
    MOCK_ADMINS,
    PRESENTATION_STATUS,
    loadState,
    saveState,
    resetState,
    getSession,
    setSession,
    clearSession
  };
})(window);
